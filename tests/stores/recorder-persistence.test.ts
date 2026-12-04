import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useRecorderStore, type RecorderMeta } from '@/stores/recorder'

/**
 * ⑧ 记录持久化（2026-12-04）
 *
 * 刷新页面不能把日志清空：事件按段落 localStorage，重建 store 后自动恢复，
 * 仍在记录中的会话继续写；停止后日志仍可下载；显式 cancel 才清空。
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

let storage: MemoryStorage

beforeEach(() => {
  storage = new MemoryStorage()
  vi.stubGlobal('localStorage', storage)
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('⑧ 记录持久化', () => {
  it('刷新后自动恢复，仍在记录中的会话继续写', () => {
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

    const second = reload()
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
    const third = reload()
    const texts = textsOf(third.snapshot()!)
    expect(third.count).toBe(2)
    expect(texts).toContain('刷新前')
    expect(texts).toContain('刷新后')
  })

  it('跨段（>200 条）也完整恢复', () => {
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

    const second = reload()
    expect(second.count).toBe(250)
    const texts = textsOf(second.snapshot()!)
    expect(texts).toContain('第 1 条')
    expect(texts).toContain('第 250 条')
  })

  it('停止后刷新仍保留，可继续下载；cancel 才清空', () => {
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

    const second = reload()
    expect(second.active).toBe(false)
    expect(second.hasLog).toBe(true)
    expect(textsOf(second.snapshot()!)).toContain('已停止的日志')

    second.cancel()
    const third = reload()
    expect(third.active).toBe(false)
    expect(third.hasLog).toBe(false)
    expect(third.count).toBe(0)
    expect(third.snapshot()).toBeNull()
  })
})
