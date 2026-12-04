import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import {
  clearLegacyRecorderArchive,
  clearRecorderArchive,
  loadLegacyRecorderArchive,
  loadPreviousRecorderArchive,
  loadRecorderArchive,
  saveRecorderArchive,
  type ArchivedRecorderSession,
  type PersistedRecorderState,
  type RecorderSessionSummary,
} from './recorder-archive'

export type { RecorderSessionSummary }

/**
 * ⑧ 对局记录（用户回报 BUG 用）— 2026-11-09
 *
 * **只记事实**：每一步的回合/阶段/环节/行动方 + 玩家动作/拒绝原因/warning + 关键结算提交。
 * 不做规则判断、不改对局行为、不写对局存档、不发网络请求；日志只归档在本机 IndexedDB。
 *
 * 设计要点：
 * - `active` 是唯一响应式开关；事件缓冲放在**普通数组**里，避免 1 万多条记录全进 Vue 响应式系统；
 * - `note()` 全程 try/catch —— **记录失败绝不阻断游戏**；
 * - 一条事件一条 IndexedDB 记录，异步续写；刷新 / 重开页面后由 store 自动恢复，不受 localStorage 5MB 上限；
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

export interface RecorderEntry extends RecorderEventInput {
  seq: number
  at: string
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

function stampOf(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

/** 一份会话 → JSONL（首行 header，其后一行一条事件） */
function buildSnapshot(
  meta: RecorderMeta,
  startedAt: string | null,
  entries: RecorderEntry[],
  endedAt: Date,
): { filename: string; text: string } {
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
    startedAt,
    endedAt: endedAt.toISOString(),
    entries: entries.length,
  }
  const lines = [safeJson(header), ...entries.map((entry) => eventJson(entry))]
  const safeMode = (meta.mode ?? 'unset').replace(/[^a-z0-9-]/gi, '')
  const filename = `smolensk-log-${safeMode}-${meta.scenarioId}-${stampOf(endedAt)}.jsonl`
  return { filename, text: `${lines.join('\n')}\n` }
}

export const useRecorderStore = defineStore('recorder', () => {
  const active = ref(false)
  const count = ref(0)
  const startedAt = ref<string | null>(null)
  /** 是否已有一份日志（含刷新恢复出来的、已停止的）；下载入口据此显示 */
  const hasLog = ref(false)
  /**
   * 上一份会话摘要（刷新后重开的那局；没有就是 null）。
   * 用户 2026-12-04：日志的价值在「能下载」，只留上一份，不做流水账。
   */
  const previous = ref<RecorderSessionSummary | null>(null)
  /**
   * 「最近一份」＝手里的当前会话优先，没有才退回上一份（首页用）。
   *
   * 刷新后落在首页时，刚打的那局还在 `current` 里而不是 `previous`——
   * 只读 previous 会整行不显示（只有一局时）或给出更早的一份。这里按最近优先取。
   */
  const latest = computed<RecorderSessionSummary | null>(() => {
    // 先无条件读 count / previous：short-circuit 会让 count 漏出依赖表，
    // hydrate 之后条数变了也不会重算（首页那行就永远不出现）。
    const total = count.value
    const archived = previous.value
    if (meta !== null && total > 0) {
      const last = entries[entries.length - 1]
      return {
        scenarioName: meta.scenarioName,
        mode: meta.mode,
        count: total,
        endedAt: last?.at ?? startedAt.value ?? new Date().toISOString(),
      }
    }
    return archived
  })

  let meta: RecorderMeta | null = null
  let entries: RecorderEntry[] = []
  let seq = 0
  /** 上一份会话正文（导出用）；与 `previous` 同源 */
  let previousArchive: ArchivedRecorderSession | null = null
  /** 启动恢复与新建会话共用：新建会话后，未完成的旧恢复不得覆盖内存 */
  let generation = 0
  /** IndexedDB 写入串行化，保证 reset → append 的顺序 */
  let writeTail: Promise<void> = Promise.resolve()

  function archiveState(): PersistedRecorderState | null {
    if (meta === null) return null
    return {
      version: 1,
      meta,
      startedAt: startedAt.value,
      active: active.value,
      lastSeq: seq,
    }
  }

  function queueArchive(task: () => Promise<void>): void {
    const next = writeTail.then(task).catch(() => {
      // 记录失败不阻断游戏
    })
    writeTail = next
  }

  function queueSave(entriesToSave: RecorderEntry[] = [], clear = false, rotate = false): void {
    const state = archiveState()
    if (state === null) return
    queueArchive(() => saveRecorderArchive(state, entriesToSave, { clear, rotate }))
  }

  /** 摘要：正文不进响应式，只有这几行字段 */
  function summaryOf(archive: ArchivedRecorderSession): RecorderSessionSummary {
    const last = archive.entries[archive.entries.length - 1]
    const endedAt =
      last?.at ?? archive.state.startedAt ?? new Date().toISOString()
    return {
      scenarioName: archive.state.meta.scenarioName,
      mode: archive.state.meta.mode,
      count: archive.entries.length,
      endedAt,
    }
  }

  /** 把一份会话登记为「上一份」（正文留内存导出用；空会话不算） */
  function adoptPrevious(archive: ArchivedRecorderSession): void {
    if (archive.entries.length === 0) return
    previousArchive = archive
    previous.value = summaryOf(archive)
  }

  function applyLoaded(state: PersistedRecorderState, loaded: RecorderEntry[]): void {
    const sorted = loaded.slice().sort((a, b) => a.seq - b.seq)
    meta = state.meta
    startedAt.value = state.startedAt
    entries = sorted
    seq = Math.max(
      typeof state.lastSeq === 'number' ? state.lastSeq : 0,
      sorted.length > 0 ? sorted[sorted.length - 1]!.seq : 0,
    )
    count.value = sorted.length
    active.value = state.active
    hasLog.value = true
  }

  /** 启动时从 IndexedDB 恢复；旧 localStorage 日志做一次性迁移 */
  async function hydrate(): Promise<void> {
    const generationAtLoad = generation
    let loaded: Awaited<ReturnType<typeof loadRecorderArchive>>
    try {
      loaded = await loadRecorderArchive()
    } catch {
      return
    }
    if (generationAtLoad !== generation) return

    // 上一份独立读：current 为空（刷新后重开、还没进棋桌）时也要能下载
    try {
      const archived = await loadPreviousRecorderArchive()
      if (generationAtLoad !== generation) return
      if (archived !== null) adoptPrevious(archived)
    } catch {
      // 上一份读不到不影响当前会话
    }

    if (loaded.state !== null) {
      applyLoaded(loaded.state, loaded.entries)
      return
    }

    const legacy = loadLegacyRecorderArchive()
    if (legacy === null || generationAtLoad !== generation) return
    applyLoaded(legacy.state, legacy.entries)
    const state = archiveState()
    if (state === null) return
    try {
      await saveRecorderArchive(state, legacy.entries, { clear: true })
      clearLegacyRecorderArchive()
    } catch {
      // 迁移失败时旧数据还在 localStorage，下次还能再试
    }
  }

  const readyPromise = hydrate()

  /** 等持久化恢复与当前写入队列落完；下载/测试前用 */
  async function whenReady(): Promise<void> {
    try {
      await readyPromise
    } catch {
      // 恢复失败不阻断下载当前内存
    }
    await writeTail
  }

  function start(next: RecorderMeta): void {
    /*
     * 同日二次开启 = **续写同一会话**（用户 2026-11-09）：
     * 关闭记录只是停止写入、不生成新文件；再次开启沿用同一 header（开始的回合/阶段/时间）
     * 与既有事件，最终导出的仍是一份完整日志。只有剧本/模式/种子变了才开新会话。
     */
    generation += 1
    const sameSession =
      meta !== null &&
      meta.scenarioId === next.scenarioId &&
      meta.mode === next.mode &&
      meta.seed === next.seed
    if (!sameSession) {
      // 开新会话前把上一局挪成「上一份」：刷新后重开同一剧本，旧日志仍可下载
      const oldState = archiveState()
      if (oldState !== null && entries.length > 0) {
        adoptPrevious({ state: oldState, entries: entries.slice() })
      }
      entries = []
      seq = 0
      count.value = 0
      startedAt.value = new Date().toISOString()
    }
    meta = { ...next }
    active.value = true
    hasLog.value = true

    let marker: RecorderEntry | null = null
    if (sameSession && entries.length > 0) {
      // 留一条"续写"标记，方便交回日志时看清中间停过一段
      try {
        marker = {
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
      } catch {
        // 记录失败不阻断游戏
      }
    }
    // 新会话：同一事务里把 current 轮换到 previous，再清空写新 header
    queueSave(marker === null ? [] : [marker], !sameSession, !sameSession)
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
      queueSave([entry])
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
    return buildSnapshot(meta, startedAt.value, entries, new Date())
  }

  /** 上一份会话导出；没有返回 null */
  function previousSnapshot(): { filename: string; text: string } | null {
    const archive = previousArchive
    if (archive === null) return null
    const endedAt = new Date(summaryOf(archive).endedAt)
    return buildSnapshot(
      archive.state.meta,
      archive.state.startedAt,
      archive.entries,
      Number.isNaN(endedAt.getTime()) ? new Date() : endedAt,
    )
  }

  /** 「最近一份」的导出：当前会话有内容就给当前，否则退回上一份（与 `latest` 同口径） */
  function latestSnapshot(): { filename: string; text: string } | null {
    if (meta !== null && count.value > 0) return snapshot()
    return previousSnapshot()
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
    queueSave()
    return file
  }

  /** 放弃本次记录（不生成文件） */
  function cancel(): void {
    generation += 1
    active.value = false
    count.value = 0
    startedAt.value = null
    hasLog.value = false
    meta = null
    entries = []
    seq = 0
    queueArchive(clearRecorderArchive)
    clearLegacyRecorderArchive()
  }

  return {
    active,
    hasLog,
    count,
    startedAt,
    previous,
    latest,
    start,
    note,
    snapshot,
    previousSnapshot,
    latestSnapshot,
    stop,
    cancel,
    whenReady,
  }
})
