import 'fake-indexeddb/auto'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useRecorderStore, type RecorderMeta } from '@/stores/recorder'
import { clearPreviousRecorderArchive } from '@/stores/recorder-archive'

/**
 * ⑧ 记录持久化（2026-12-04）
 *
 * 刷新页面不能把日志清空：事件逐条落 IndexedDB，重建 store 后自动恢复，
 * 仍在记录中的会话继续写；停止后日志仍可下载；显式 cancel 才清空。
 * 另测 7a5d081 的 localStorage 旧日志能一次性迁移过来。
 */

class MemoryStorage implements Storage {
  private readonly data = new Map<string, string>()

  get length(): number {
    return this.data.size
  }

  clear(): void {
    this.data.clear()
  }

  getItem(key: string): string | null {
    return this.data.get(key) ?? null
  }

  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null
  }

  removeItem(key: string): void {
    this.data.delete(key)
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value)
  }
}

const metaOf = (overrides: Partial<RecorderMeta> = {}): RecorderMeta => ({
  appVersion: '0.1.0',
  appCommit: 'abc1234',
  scenarioId: '1',
  scenarioName: 'Smolensk Campaign',
  mode: 'pvp',
  aiSide: null,
  seed: 20260913,
  turn: 1,
  phase: 'movement',
  ...overrides,
})

function reload() {
  setActivePinia(createPinia())
  return useRecorderStore()
}

function textsOf(file: { text: string }): string[] {
  return file.text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .map((line) => String(line.text ?? ''))
}

beforeEach(async () => {
  setActivePinia(createPinia())
  const recorder = useRecorderStore()
  await recorder.whenReady()
  recorder.cancel()
  await recorder.whenReady()
  // cancel 只丢「当前」，上一份是历史（产品口径）；测试之间要各自干净
  await clearPreviousRecorderArchive()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('⑧ 记录持久化', () => {
  it('刷新后自动恢复，仍在记录中的会话继续写', async () => {
    const first = useRecorderStore()
    first.start(metaOf())
    first.note({
      kind: 'log',
      turn: 1,
      phase: 'movement',
      side: 'axis',
      step: null,
      text: '刷新前',
    })
    await first.whenReady()

    const second = reload()
    await second.whenReady()
    expect(second.active).toBe(true)
    expect(second.hasLog).toBe(true)
    expect(second.count).toBe(1)
    expect(textsOf(second.snapshot()!)).toContain('刷新前')

    second.note({
      kind: 'log',
      turn: 1,
      phase: 'movement',
      side: 'axis',
      step: null,
      text: '刷新后',
    })
    await second.whenReady()

    const third = reload()
    await third.whenReady()
    const texts = textsOf(third.snapshot()!)
    expect(third.count).toBe(2)
    expect(texts).toContain('刷新前')
    expect(texts).toContain('刷新后')
  })

  it('大量事件也完整恢复（不再有 localStorage 段数上限）', async () => {
    const first = useRecorderStore()
    first.start(metaOf())
    for (let index = 1; index <= 250; index += 1) {
      first.note({
        kind: 'log',
        turn: 1,
        phase: 'movement',
        side: 'axis',
        step: null,
        text: `第 ${index} 条`,
      })
    }
    await first.whenReady()

    const second = reload()
    await second.whenReady()
    expect(second.count).toBe(250)
    const texts = textsOf(second.snapshot()!)
    expect(texts).toContain('第 1 条')
    expect(texts).toContain('第 250 条')
  })

  it('停止后刷新仍保留，可继续下载；cancel 才清空', async () => {
    const first = useRecorderStore()
    first.start(metaOf())
    first.note({
      kind: 'log',
      turn: 1,
      phase: 'movement',
      side: 'axis',
      step: null,
      text: '已停止的日志',
    })
    first.stop()
    await first.whenReady()

    const second = reload()
    await second.whenReady()
    expect(second.active).toBe(false)
    expect(second.hasLog).toBe(true)
    expect(textsOf(second.snapshot()!)).toContain('已停止的日志')

    second.cancel()
    await second.whenReady()
    const third = reload()
    await third.whenReady()
    expect(third.active).toBe(false)
    expect(third.hasLog).toBe(false)
    expect(third.count).toBe(0)
    expect(third.snapshot()).toBeNull()
  })

  it('换剧本 / 刷新重开：上一局挪进「上一份」，刷新后仍能下载', async () => {
    const first = useRecorderStore()
    first.start(metaOf({ seed: 111 }))
    first.note({
      kind: 'log',
      turn: 1,
      phase: 'movement',
      side: 'axis',
      step: null,
      text: '旧局的事实',
    })
    await first.whenReady()

    // 刷新：种子变了 ⇒ start() 判定新会话，旧的一份必须轮换而不是丢弃
    const second = reload()
    await second.whenReady()
    second.start(metaOf({ seed: 222 }))
    second.note({
      kind: 'log',
      turn: 1,
      phase: 'movement',
      side: 'axis',
      step: null,
      text: '新局的事实',
    })
    await second.whenReady()

    expect(second.count).toBe(1)
    expect(textsOf(second.snapshot()!)).toContain('新局的事实')
    expect(second.previous?.count).toBe(1)
    const prev = second.previousSnapshot()
    expect(prev).not.toBeNull()
    expect(textsOf(prev!)).toContain('旧局的事实')
    expect(prev!.filename).toContain('smolensk-log-pvp-1-')
  })

  it('连打三局只留上一局，不攒流水账', async () => {
    for (const [seed, text] of [
      [10, '第一局'],
      [11, '第二局'],
      [12, '第三局'],
    ] as const) {
      const store = useRecorderStore()
      store.start(metaOf({ seed }))
      store.note({ kind: 'log', turn: 1, phase: 'movement', side: 'axis', step: null, text })
      await store.whenReady()
    }

    const listed = reload()
    await listed.whenReady()
    expect(textsOf(listed.snapshot()!)).toContain('第三局')
    // 只留最近那份：第二局盖掉第一局
    expect(textsOf(listed.previousSnapshot()!)).toContain('第二局')
    expect(textsOf(listed.previousSnapshot()!)).not.toContain('第一局')
  })

  it('首页取最近一份：当前会话优先，放弃本局后才退回上一份', async () => {
    const first = useRecorderStore()
    first.start(metaOf({ seed: 1 }))
    first.note({ kind: 'log', turn: 1, phase: 'movement', side: 'axis', step: null, text: '旧局' })
    await first.whenReady()

    const second = reload()
    await second.whenReady()
    second.start(metaOf({ seed: 2 }))
    second.note({ kind: 'log', turn: 1, phase: 'movement', side: 'axis', step: null, text: '新局' })
    await second.whenReady()

    // 两局都在：最近一份是当前这局，上一份仍在
    expect(second.latest?.count).toBe(1)
    expect(textsOf(second.latestSnapshot()!)).toContain('新局')
    expect(textsOf(second.previousSnapshot()!)).toContain('旧局')

    // 刷新：刚打的那局还落在 current 里，首页也必须给这一份
    const third = reload()
    await third.whenReady()
    expect(textsOf(third.latestSnapshot()!)).toContain('新局')
    expect(textsOf(third.latestSnapshot()!)).not.toContain('旧局')

    // 放弃本局（cancel 清 current）后才回落上一份
    third.cancel()
    await third.whenReady()
    const fourth = reload()
    await fourth.whenReady()
    expect(fourth.latest?.count).toBe(1)
    expect(textsOf(fourth.latestSnapshot()!)).toContain('旧局')
  })

  it('hydrate 落定前先读到 null，条数到了必须重算（短路依赖回归）', async () => {
    const first = useRecorderStore()
    first.start(metaOf({ seed: 51 }))
    first.note({
      kind: 'log',
      turn: 1,
      phase: 'movement',
      side: 'axis',
      step: null,
      text: '恢复之前',
    })
    await first.whenReady()

    // 刷新：建店这一刻 hydrate 还没落定，首页那个 computed 会先读到一次 null。
    // 若 count 因短路没进依赖表，后面条数从 0 变成 1 也不会重算，首页那行就永远不出现
    // （2026-12-04 实测现场：单测全绿、浏览器首页 0 行）。
    const second = reload()
    expect(second.latest).toBeNull()

    await second.whenReady()
    expect(second.latest?.count).toBe(1)
    expect(textsOf(second.latestSnapshot()!)).toContain('恢复之前')
  })

  it('只刷新不重开时，上一份也能从 IndexedDB 读回来', async () => {
    const first = useRecorderStore()
    first.start(metaOf({ seed: 333 }))
    first.note({
      kind: 'log',
      turn: 1,
      phase: 'movement',
      side: 'axis',
      step: null,
      text: '第一局',
    })
    await first.whenReady()

    const second = reload()
    await second.whenReady()
    second.start(metaOf({ seed: 444 }))
    await second.whenReady()

    const third = reload()
    await third.whenReady()
    expect(third.previous?.count).toBe(1)
    expect(textsOf(third.previousSnapshot()!)).toContain('第一局')
  })

  it('旧 localStorage 日志迁移进 IndexedDB，迁移后清掉旧键', async () => {
    const storage = new MemoryStorage()
    vi.stubGlobal('localStorage', storage)
    const state = {
      version: 1,
      meta: metaOf(),
      startedAt: '2026-12-04T00:00:00.000Z',
      active: true,
      lastSeq: 1,
    }
    storage.setItem('smolensk.recorder.v1:meta', JSON.stringify(state))
    storage.setItem(
      'smolensk.recorder.v1:chunk:0000',
      JSON.stringify({
        seq: 1,
        at: '2026-12-04T00:00:01.000Z',
        turn: 1,
        phase: 'movement',
        side: 'axis',
        step: null,
        kind: 'log',
        text: '旧日志',
      }),
    )

    const migrated = reload()
    await migrated.whenReady()
    expect(migrated.hasLog).toBe(true)
    expect(textsOf(migrated.snapshot()!)).toContain('旧日志')
    expect(storage.getItem('smolensk.recorder.v1:meta')).toBeNull()
  })
})
