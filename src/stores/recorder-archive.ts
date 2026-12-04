import type { RecorderEntry, RecorderMeta } from './recorder'

/**
 * ⑧ 对局记录归档（2026-12-04）
 *
 * IndexedDB 没有 localStorage 的 5MB 上限：一条事件一条记录、元信息一条，
 * 刷新/重开页面后由 recorder store 异步恢复。所有失败都在调用方吞掉，不能影响对局。
 *
 * 另留一次性的 localStorage → IndexedDB 迁移：7a5d081 写下的旧日志不丢。
 */

export interface PersistedRecorderState {
  version: 1
  meta: RecorderMeta
  startedAt: string | null
  active: boolean
  lastSeq: number
}

const DB_NAME = 'smolensk-recorder'
const DB_VERSION = 1
const META_STORE = 'meta'
const ENTRY_STORE = 'entries'
const META_KEY = 'current'
/**
 * 历史会话槽（键名沿用 `previous`，旧版本写的是**单份对象**，读时兼容成一份的列表）。
 * 用户 2026-12-04：连打几局不能把中间那局挤掉，所以这里存最近 N 份。
 */
const RECENT_KEY = 'previous'

/** 保留的历史会话份数上限 */
export const RECENT_LIMIT = 5

/** 一份完整会话（元信息 + 事件） */
export interface ArchivedRecorderSession {
  state: PersistedRecorderState
  entries: RecorderEntry[]
}

/** 一份会话摘要（列表渲染用，不含正文） */
export interface RecorderSessionSummary {
  scenarioName: string
  mode: string | null
  count: number
  endedAt: string
}

interface RecentSlot {
  sessions: ArchivedRecorderSession[]
}

/** 把槽里的原始值（列表 / 旧的单份对象 / 脏值）归一成按新旧排好的会话列表 */
function sessionsOf(raw: unknown): ArchivedRecorderSession[] {
  if (raw === null || typeof raw !== 'object') return []
  const value = raw as Partial<RecentSlot> & Partial<ArchivedRecorderSession>
  const list: unknown[] = Array.isArray(value.sessions)
    ? value.sessions
    : value.state !== undefined && Array.isArray(value.entries)
      ? [value]
      : []
  const out: ArchivedRecorderSession[] = []
  for (const item of list) {
    const session = item as Partial<ArchivedRecorderSession> | null
    if (session === null || session?.state === undefined || !Array.isArray(session.entries)) continue
    out.push({
      state: session.state,
      entries: session.entries.slice().sort((a, b) => a.seq - b.seq),
    })
  }
  return out.slice(0, RECENT_LIMIT)
}

const LEGACY_META_KEY = 'smolensk.recorder.v1:meta'
const LEGACY_CHUNK_PREFIX = 'smolensk.recorder.v1:chunk:'

let dbPromise: Promise<IDBDatabase> | null = null

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise !== null) return dbPromise
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('indexedDB unavailable'))
      return
    }
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION)
    } catch (error) {
      reject(error)
      return
    }
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE)
      if (!db.objectStoreNames.contains(ENTRY_STORE)) {
        db.createObjectStore(ENTRY_STORE, { keyPath: 'seq' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('indexedDB open failed'))
    request.onblocked = () => reject(new Error('indexedDB blocked'))
  })
  dbPromise = promise
  // 打开失败不要缓存坏 promise，下次还能重试
  void promise.catch(() => {
    if (dbPromise === promise) dbPromise = null
  })
  return promise
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('indexedDB transaction failed'))
    tx.onabort = () => reject(tx.error ?? new Error('indexedDB transaction aborted'))
  })
}

export async function loadRecorderArchive(): Promise<{
  state: PersistedRecorderState | null
  entries: RecorderEntry[]
}> {
  const db = await openDatabase()
  const tx = db.transaction([META_STORE, ENTRY_STORE], 'readonly')
  const metaRequest = tx.objectStore(META_STORE).get(META_KEY)
  const entriesRequest = tx.objectStore(ENTRY_STORE).getAll()
  await transactionDone(tx)
  const state = (metaRequest.result as PersistedRecorderState | undefined) ?? null
  const entries = (entriesRequest.result as RecorderEntry[]).slice().sort((a, b) => a.seq - b.seq)
  return { state, entries }
}

export async function saveRecorderArchive(
  state: PersistedRecorderState,
  entries: RecorderEntry[] = [],
  options: { clear?: boolean; rotate?: boolean } = {},
): Promise<void> {
  const clear = options.clear === true
  const db = await openDatabase()
  const tx = db.transaction([META_STORE, ENTRY_STORE], 'readwrite')
  const metaStore = tx.objectStore(META_STORE)
  const entryStore = tx.objectStore(ENTRY_STORE)
  const writeNew = (): void => {
    entryStore.clear()
    for (const entry of entries) entryStore.put(entry)
    metaStore.put(state, META_KEY)
  }
  if (options.rotate === true) {
    /*
     * 轮换必须和「清空 current」在**同一个事务**里做完：
     * 页面刚刷新时 hydrate 还没回来，内存里没有旧会话，若先清后读就永久丢了。
     * getAll / get 都在事务内存活期间排队，回调里再发 clear / put，事务仍闭合。
     */
    const previousMeta = metaStore.get(META_KEY)
    const currentEntries = entryStore.getAll()
    const recentSlot = metaStore.get(RECENT_KEY)
    let waiting = 3
    const rotate = (): void => {
      waiting -= 1
      if (waiting > 0) return
      const oldState = previousMeta.result as PersistedRecorderState | undefined
      const oldEntries = ((currentEntries.result as RecorderEntry[] | undefined) ?? [])
        .slice()
        .sort((a, b) => a.seq - b.seq)
      if (oldState !== undefined && oldEntries.length > 0) {
        const next: RecentSlot = {
          sessions: [
            { state: oldState, entries: oldEntries },
            ...sessionsOf(recentSlot.result),
          ].slice(0, RECENT_LIMIT),
        }
        metaStore.put(next, RECENT_KEY)
      }
      writeNew()
    }
    previousMeta.onsuccess = rotate
    currentEntries.onsuccess = rotate
    recentSlot.onsuccess = rotate
    await transactionDone(tx)
    return
  }
  if (clear) entryStore.clear()
  for (const entry of entries) entryStore.put(entry)
  metaStore.put(state, META_KEY)
  await transactionDone(tx)
}

/** 读历史会话（新 → 旧，最多 `RECENT_LIMIT` 份；空会话不返回） */
export async function loadRecentRecorderArchives(): Promise<ArchivedRecorderSession[]> {
  const db = await openDatabase()
  const tx = db.transaction(META_STORE, 'readonly')
  const request = tx.objectStore(META_STORE).get(RECENT_KEY)
  await transactionDone(tx)
  return sessionsOf(request.result).filter((item) => item.entries.length > 0)
}

/** 清掉历史会话（只在测试与「彻底重来」时用；正常对局不该抹历史） */
export async function clearRecentRecorderArchives(): Promise<void> {
  const db = await openDatabase()
  const tx = db.transaction(META_STORE, 'readwrite')
  tx.objectStore(META_STORE).delete(RECENT_KEY)
  await transactionDone(tx)
}


/** 清掉「当前」会话；「上一份」保留（放弃本局不等于抹掉历史） */
export async function clearRecorderArchive(): Promise<void> {
  const db = await openDatabase()
  const tx = db.transaction([META_STORE, ENTRY_STORE], 'readwrite')
  tx.objectStore(META_STORE).delete(META_KEY)
  tx.objectStore(ENTRY_STORE).clear()
  await transactionDone(tx)
}

function legacyStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function legacyKeys(storage: Storage): string[] {
  const keys: string[] = []
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (key !== null && key.startsWith(LEGACY_CHUNK_PREFIX)) keys.push(key)
    }
  } catch {
    return []
  }
  return keys
}

/** 读 7a5d081 的 localStorage 旧日志；坏数据返回 null */
export function loadLegacyRecorderArchive(): {
  state: PersistedRecorderState
  entries: RecorderEntry[]
} | null {
  const storage = legacyStorage()
  if (storage === null) return null
  let raw: string | null = null
  try {
    raw = storage.getItem(LEGACY_META_KEY)
  } catch {
    return null
  }
  if (raw === null) return null

  let state: Partial<PersistedRecorderState> & { meta?: RecorderMeta | null }
  try {
    state = JSON.parse(raw) as typeof state
  } catch {
    return null
  }
  if (
    state.version !== 1 ||
    state.meta === null ||
    state.meta === undefined ||
    typeof state.meta.scenarioId !== 'string' ||
    typeof state.active !== 'boolean'
  ) {
    return null
  }

  const entries: RecorderEntry[] = []
  for (const key of legacyKeys(storage)) {
    let text: string | null = null
    try {
      text = storage.getItem(key)
    } catch {
      continue
    }
    if (text === null) continue
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue
      try {
        const value = JSON.parse(line) as RecorderEntry
        if (typeof value.seq === 'number' && typeof value.at === 'string') entries.push(value)
      } catch {
        // 单行坏掉只丢这一行
      }
    }
  }
  entries.sort((a, b) => a.seq - b.seq)
  return {
    state: {
      version: 1,
      meta: state.meta,
      startedAt: typeof state.startedAt === 'string' ? state.startedAt : null,
      active: state.active,
      lastSeq: typeof state.lastSeq === 'number' ? state.lastSeq : 0,
    },
    entries,
  }
}

export function clearLegacyRecorderArchive(): void {
  const storage = legacyStorage()
  if (storage === null) return
  try {
    const keys = [LEGACY_META_KEY, ...legacyKeys(storage)]
    for (const key of keys) storage.removeItem(key)
  } catch {
    // 迁移失败也不阻断
  }
}
