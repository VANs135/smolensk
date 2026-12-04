import { defineStore } from 'pinia'
import { ref } from 'vue'

/**
 * ⑧ 对局记录（用户回报 BUG 用）— 2026-11-09
 *
 * **只记事实**：每一步的回合/阶段/环节/行动方 + 玩家动作/拒绝原因/warning + 关键结算提交。
 * 不做规则判断、不改对局行为、不写对局存档、不发网络请求；日志只缓存在本机 localStorage。
 *
 * 设计要点：
 * - `active` 是唯一响应式开关；事件缓冲放在**普通数组**里，避免 1 万多条记录全进 Vue 响应式系统；
 * - `note()` 全程 try/catch —— **记录失败绝不阻断游戏**；
 * - 事件按 200 条一段写进 localStorage：刷新 / 重开页面后自动恢复，不必先手动下载；
 * - 导出为 JSONL（首行 header、其后一行一条事件），不压缩、不上传。
 */

export interface RecorderMeta {
  /** 应用版本（package.json version） */
  appVersion: string
  /** 构建期注入的提交号；无 git 时为 'unknown' */
  appCommit: string
  scenarioId: string
  scenarioName: string
  /** 对局组织方式：solo / pvp / pve；未设置为 null */
  mode: string | null
  aiSide: string | null
  /** 开局种子（取会话 RNG 的 seed；读档后仍是原种子） */
  seed: number | null
  turn: number
  phase: string
}

export interface RecorderEventInput {
  turn: number
  phase: string
  side: string
  /** 当前环节 id（如 `movement.modeAndMovement`）；无环节为 null */
  step: string | null
  /** 事件类别：log / settle / state */
  kind: string
  /** 日志级别（log 事件才有） */
  level?: string
  text?: string
  rule?: string | null
  detail?: unknown
}

interface RecorderEntry extends RecorderEventInput {
  seq: number
  at: string
}

interface PersistedRecorderState {
  version: 1
  meta: RecorderMeta
  startedAt: string | null
  active: boolean
  lastSeq: number
}

const STORAGE_PREFIX = 'smolensk.recorder.v1'
const META_KEY = `${STORAGE_PREFIX}:meta`
const CHUNK_PREFIX = `${STORAGE_PREFIX}:chunk:`
/** 每次只重写最后这一段；200 条 ≈ 20KB，刷新前后都不会丢当前段 */
const CHUNK_SIZE = 200
/** 最多保留 100 段（2 万条）；超出只裁最老的持久化段，内存里的完整日志仍可下载 */
const MAX_CHUNKS = 100

function getStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function readRaw(key: string): string | null {
  try {
    return getStorage()?.getItem(key) ?? null
  } catch {
    return null
  }
}

function writeRaw(key: string, value: string): boolean {
  try {
    const storage = getStorage()
    if (storage === null) return false
    storage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

function removeRaw(key: string): void {
  try {
    getStorage()?.removeItem(key)
  } catch {
    // 清不掉也不阻断；下次写入会覆盖
  }
}

function keysWithPrefix(prefix: string): string[] {
  const storage = getStorage()
  if (storage === null) return []
  const keys: string[] = []
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (key !== null && key.startsWith(prefix)) keys.push(key)
    }
  } catch {
    return []
  }
  return keys
}

function chunkKey(index: number): string {
  return `${CHUNK_PREFIX}${String(index).padStart(4, '0')}`
}

function clearPersisted(): void {
  const keys = [META_KEY, ...keysWithPrefix(CHUNK_PREFIX)]
  for (const key of keys) removeRaw(key)
}

/** 超限时裁最老的段；持久化失败也只在刷新后影响旧段，内存日志不受影响 */
function trimChunks(): void {
  const keys = keysWithPrefix(CHUNK_PREFIX).sort()
  while (keys.length > MAX_CHUNKS) {
    const oldest = keys.shift()
    if (oldest !== undefined) removeRaw(oldest)
  }
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value)
  } catch {
    return '"detail(unserializable)"'
  }
}

/** 单条事件 → JSON 行；`detail` 单独序列化，坏字段只丢自己，不丢整条事件 */
function eventJson(entry: RecorderEntry): string {
  const { detail, ...rest } = entry
  const head = safeJson(rest)
  if (detail === undefined) return head
  return `${head.slice(0, -1)},"detail":${safeJson(detail)}}`
}

/** detail 里的循环引用只丢该字段，不丢整段 */
function chunkText(list: RecorderEntry[]): string {
  return list.map((entry) => eventJson(entry)).join('\n')
}

function stampOf(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

export const useRecorderStore = defineStore('recorder', () => {
  const active = ref(false)
  const count = ref(0)
  const startedAt = ref<string | null>(null)
  /** 是否已有一份日志（含刷新恢复出来的、已停止的）；下载入口据此显示 */
  const hasLog = ref(false)

  let meta: RecorderMeta | null = null
  let entries: RecorderEntry[] = []
  let seq = 0

  function persistState(): void {
    if (meta === null) return
    const state: PersistedRecorderState = {
      version: 1,
      meta,
      startedAt: startedAt.value,
      active: active.value,
      lastSeq: seq,
    }
    try {
      writeRaw(META_KEY, JSON.stringify(state))
    } catch {
      // 记录失败不阻断游戏
    }
  }

  function persistEntry(entry: RecorderEntry): void {
    const index = Math.floor((entry.seq - 1) / CHUNK_SIZE)
    const offset = (entry.seq - 1) % CHUNK_SIZE
    const list = entries.slice(Math.max(0, entries.length - offset - 1))
    const key = chunkKey(index)
    if (!writeRaw(key, chunkText(list))) {
      // 多半是容量满：先裁最老段，再重试当前段
      const old = keysWithPrefix(CHUNK_PREFIX)
        .filter((candidate) => candidate !== key)
        .sort()
      const drop = Math.max(1, Math.floor(old.length / 5))
      for (const candidate of old.slice(0, drop)) removeRaw(candidate)
      writeRaw(key, chunkText(list))
    }
    trimChunks()
  }

  /** 启动时从 localStorage 恢复；坏数据直接丢弃，不影响开局 */
  function restore(): void {
    const raw = readRaw(META_KEY)
    if (raw === null) return
    let state: Partial<Omit<PersistedRecorderState, 'meta'>> & { meta?: RecorderMeta | null }
    try {
      state = JSON.parse(raw) as typeof state
    } catch {
      clearPersisted()
      return
    }
    if (
      state.version !== 1 ||
      state.meta === null ||
      state.meta === undefined ||
      typeof state.meta.scenarioId !== 'string' ||
      typeof state.active !== 'boolean'
    ) {
      clearPersisted()
      return
    }

    const restored: RecorderEntry[] = []
    for (const key of keysWithPrefix(CHUNK_PREFIX)) {
      const text = readRaw(key)
      if (text === null) continue
      for (const line of text.split('\n')) {
        if (line.trim() === '') continue
        try {
          const value = JSON.parse(line) as RecorderEntry
          if (typeof value.seq === 'number' && typeof value.at === 'string') restored.push(value)
        } catch {
          // 单行坏掉只丢这一行
        }
      }
    }
    restored.sort((a, b) => a.seq - b.seq)
    meta = state.meta
    startedAt.value = typeof state.startedAt === 'string' ? state.startedAt : null
    entries = restored
    seq = Math.max(
      typeof state.lastSeq === 'number' ? state.lastSeq : 0,
      restored.length > 0 ? restored[restored.length - 1]!.seq : 0,
    )
    count.value = restored.length
    active.value = state.active
    hasLog.value = true
  }

  restore()

  function start(next: RecorderMeta): void {
    /*
     * 同日二次开启 = **续写同一会话**（用户 2026-11-09）：
     * 关闭记录只是停止写入、不生成新文件；再次开启沿用同一 header（开始的回合/阶段/时间）
     * 与既有事件，最终导出的仍是一份完整日志。只有剧本/模式/种子变了才开新会话。
     */
    const sameSession =
      meta !== null &&
      meta.scenarioId === next.scenarioId &&
      meta.mode === next.mode &&
      meta.seed === next.seed
    if (!sameSession) {
      clearPersisted()
      entries = []
      seq = 0
      count.value = 0
      startedAt.value = new Date().toISOString()
    }
    meta = { ...next }
    active.value = true
    hasLog.value = true
    persistState()
    if (sameSession && entries.length > 0) {
      // 留一条"续写"标记，方便交回日志时看清中间停过一段
      try {
        const marker: RecorderEntry = {
          seq: seq + 1,
          at: new Date().toISOString(),
          turn: next.turn,
          phase: next.phase,
          side: 'system',
          step: null,
          kind: 'marker',
          text: '记录继续（同一会话）',
        }
        entries.push(marker)
        seq += 1
        count.value = entries.length
        persistEntry(marker)
        persistState()
      } catch {
        // 记录失败不阻断游戏
      }
    }
  }

  /** 记一条事实；未开启记录时静默跳过，任何异常都吞掉（不得影响对局） */
  function note(input: RecorderEventInput): void {
    if (!active.value || meta === null) return
    try {
      const entry: RecorderEntry = { seq: seq + 1, at: new Date().toISOString(), ...input }
      entries.push(entry)
      seq += 1
      count.value = entries.length
      hasLog.value = true
      persistEntry(entry)
      persistState()
    } catch {
      // 记录失败不阻断游戏
    }
  }

  /**
   * 当前缓冲导出为可保存的文本（**不停止记录**，供玩家随时下载快照）。
   * 尚未开启过会话时返回 null。
   */
  function snapshot(): { filename: string; text: string } | null {
    if (meta === null) return null
    const now = new Date()
    const header = {
      type: 'header',
      appVersion: meta.appVersion,
      appCommit: meta.appCommit,
      scenarioId: meta.scenarioId,
      scenarioName: meta.scenarioName,
      mode: meta.mode,
      aiSide: meta.aiSide,
      seed: meta.seed,
      startedTurn: meta.turn,
      startedPhase: meta.phase,
      startedAt: startedAt.value,
      endedAt: now.toISOString(),
      entries: entries.length,
    }
    const lines = [safeJson(header), ...entries.map((entry) => eventJson(entry))]
    const safeMode = (meta.mode ?? 'unset').replace(/[^a-z0-9-]/gi, '')
    const filename = `smolensk-log-${safeMode}-${meta.scenarioId}-${stampOf(now)}.jsonl`
    const text = `${lines.join('\n')}\n`
    return { filename, text }
  }

  /**
   * 停止记录并返回可保存的文本；未开启时返回 null（调用方不做任何弹窗）。
   *
   * 停止只"暂停写入"：**不生成新文件、不清空会话**（再次 `start()` 续写同一份），
   * 因此关闭后再点导出不会凭空多出一份；
   * 真要丢弃整个会话用 `cancel()`。
   */
  function stop(): { filename: string; text: string } | null {
    if (!active.value || meta === null) return null
    const file = snapshot()
    active.value = false
    count.value = entries.length
    persistState()
    return file
  }

  /** 放弃本次记录（不生成文件） */
  function cancel(): void {
    active.value = false
    count.value = 0
    startedAt.value = null
    hasLog.value = false
    meta = null
    entries = []
    seq = 0
    clearPersisted()
  }

  return { active, hasLog, count, startedAt, start, note, snapshot, stop, cancel }
})
