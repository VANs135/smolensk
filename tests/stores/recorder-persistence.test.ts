import 'fake-indexeddb/auto'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useRecorderStore, type RecorderMeta } from '@/stores/recorder'
import { clearRecentRecorderArchives } from '@/stores/recorder-archive'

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
  // cancel 只丢「当前」，历史会话是账本（产品口径）；测试之间要各自干净
  await clearRecentRecorderArchives()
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

  it('换剧本 / 刷新重开：上一局挪进历史列表，刷新后仍能下载', async () => {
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
    expect(second.recent).toHaveLength(1)
    expect(second.recent[0]?.count).toBe(1)
    const prev = second.previousSnapshot()
    expect(prev).not.toBeNull()
    expect(textsOf(prev!)).toContain('旧局的事实')
    expect(prev!.filename).toContain('smolensk-log-pvp-1-')
  })

  it('连打三局不下载也不丢中间那局：当前是第三局，前两局都在历史里', async () => {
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
    expect(listed.recent).toHaveLength(2)
    expect(textsOf(listed.recentSnapshot(0)!)).toContain('第二局')
    expect(textsOf(listed.recentSnapshot(1)!)).toContain('第一局')
    expect(listed.recentSnapshot(2)).toBeNull()
  })

  it('历史会话超过上限时只留最近 5 份', async () => {
    for (let index = 1; index <= 8; index += 1) {
      const store = useRecorderStore()
      store.start(metaOf({ seed: 100 + index }))
      store.note({
        kind: 'log',
        turn: 1,
        phase: 'movement',
        side: 'axis',
        step: null,
        text: `第 ${index} 局`,
      })
      await store.whenReady()
    }

    const listed = reload()
    await listed.whenReady()
    expect(textsOf(listed.snapshot()!)).toContain('第 8 局')
    expect(listed.recent).toHaveLength(5)
    expect(textsOf(listed.recentSnapshot(0)!)).toContain('第 7 局')
    expect(textsOf(listed.recentSnapshot(4)!)).toContain('第 3 局')
    expect(listed.recentSnapshot(5)).toBeNull()
  })

  it('只刷新不重开时，历史会话也能从 IndexedDB 读回来', async () => {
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
    expect(third.recent[0]?.count).toBe(1)
    expect(textsOf(third.recentSnapshot(0)!)).toContain('第一局')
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
