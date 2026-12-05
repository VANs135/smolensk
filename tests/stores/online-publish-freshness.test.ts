import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import type * as HashModule from '@/net/hash'
import {
  setPvpViewerLocked,
  useGameSessionStore,
  useHotseatStore,
  useOnlineStore,
  useSetupStore,
  useWorkbenchStore,
} from '@/stores'

/**
 * 发布包的新鲜度（2026-12-06 联机回退的回归钉）
 *
 * 现场：`publishNow` 先 `captureOnlineState`，再 await 整份局面的 SHA-256；
 * 这段时间里本地又推进一步时，旧包照样能写到“哈希之后才读”的 `expectedSeq` 上，
 * 把房间写回上一步。另一端 `acceptLatest` 收到后退回旧步，随后 `confirmCombatRetreats()`
 * 被 9.2 `notAtRetreatStep` 拒（`pvp-combat-retreat` 全量并行偶发失败的真实原因）。
 *
 * 这里把哈希卡住，制造“拍完快照再改本机”的窗口：
 *   · 旧包**不得**落盘（房间还停在建房那一包）；
 *   · 随后自动补发的一包必须是改动后的状态。
 */

const hashGate = vi.hoisted(() => {
  const waiting: (() => void)[] = []
  let armed = false
  return {
    arm(): void {
      armed = true
    },
    take(): Promise<void> | null {
      if (!armed) return null
      armed = false
      return new Promise<void>((resolve) => waiting.push(resolve))
    },
    releaseAll(): void {
      for (const resolve of waiting.splice(0)) resolve()
    },
    /** 已被拦住的哈希数（测试用来等“拍完快照、正在算哈希”这一刻） */
    held(): number {
      return waiting.length
    },
  }
})

vi.mock('@/net/hash', async (importOriginal) => {
  const actual = await importOriginal<typeof HashModule>()
  return {
    ...actual,
    async hashOnlineState(value: unknown): Promise<string> {
      const gate = hashGate.take()
      if (gate !== null) await gate
      return actual.hashOnlineState(value)
    },
  }
})

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>()

  get length(): number {
    return this.values.size
  }

  clear(): void {
    this.values.clear()
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null
  }

  removeItem(key: string): void {
    this.values.delete(key)
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

function freshStores() {
  setActivePinia(createPinia())
  return {
    session: useGameSessionStore(),
    workbench: useWorkbenchStore(),
    setup: useSetupStore(),
    hotseat: useHotseatStore(),
    online: useOnlineStore(),
  }
}

describe('联机发布：拍快照后被改动过的包不得写房', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: new MemoryStorage(),
    })
    hashGate.releaseAll()
  })

  afterEach(() => {
    hashGate.releaseAll()
    setPvpViewerLocked(false)
  })

  it('★ 过期包被丢弃，随后自动补发最新一手', async () => {
    const host = freshStores()
    expect(
      await host.online.createRoom({
        name: '新鲜度',
        password: 'pass1234',
        side: 'axis',
        playerId: '房主',
      }),
    ).toBe(true)
    host.session.$patch({ scenarioId: '1' })
    host.setup.$patch({
      applied: true,
      setupSideCursor: 'axis',
      setupSideConfirmed: {},
      finished: false,
    })
    const before = host.online.room?.seq ?? 0

    hashGate.arm()
    const publishing = host.online.publishNow()
    // 等它真的走到“已拍快照、正在算哈希”这一步
    for (let guard = 0; hashGate.held() === 0 && guard < 100; guard += 1)
      await new Promise((resolve) => setTimeout(resolve, 1))
    expect(hashGate.held()).toBe(1)
    // 拍快照之后的本地推进：改的是同一份被捕获的初设状态（另一方已确认）
    host.setup.$patch({ setupSideConfirmed: { soviet: true } })
    hashGate.releaseAll()
    await publishing

    // 旧包没抢到序号：房间仍停在建房/进初设前那一包
    expect(host.online.room?.seq ?? 0).toBe(before)

    // 被丢弃的那一包会自己补发最新状态（不是静默丢失）
    await new Promise((resolve) => setTimeout(resolve, 40))
    const state = host.online.room?.state
    expect(state?.stage).toBe('setup')
  })
})
