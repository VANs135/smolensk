import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick, reactive } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import { createMemoryStorage } from '@/shared'
import { useGameSessionStore } from '@/stores'
import { useAutosave } from '@/views/use-autosave'

describe('useAutosave', () => {
  it('只在回合/阶段切换时写一次，存档被阻塞时跳过', async () => {
    const workbench = reactive({
      turn: 1,
      phase: 'preTurn',
      saveBlockedReason: null as string | null,
    })
    const gameSession = {
      session: { marker: 'session' } as unknown,
      autoSaveNow: vi.fn(() => true),
    }

    const scope = effectScope()
    scope.run(() => useAutosave(gameSession as never, workbench as never))

    workbench.turn = 2
    await nextTick()
    expect(gameSession.autoSaveNow).toHaveBeenCalledTimes(1)

    // 同一回合同一阶段的普通变动不再触发。
    workbench.phase = 'preTurn'
    await nextTick()
    expect(gameSession.autoSaveNow).toHaveBeenCalledTimes(1)

    // 战斗未结算等阻塞态：边界到了也不写。
    workbench.saveBlockedReason = 'combat'
    workbench.phase = 'movement'
    await nextTick()
    expect(gameSession.autoSaveNow).toHaveBeenCalledTimes(1)

    scope.stop()
  })
})

describe('自动存档时间清理', () => {
  it('换局 / 读档 / 清档后不残留上一份自动存档时间', () => {
    setActivePinia(createPinia())
    const store = useGameSessionStore()
    store.setSaveStorage(createMemoryStorage())

    store.startGame()
    expect(store.autoSaveNow()).toBe(true)
    expect(store.lastAutoSaveAt).not.toBeNull()

    store.resetGame()
    expect(store.lastAutoSaveAt).toBeNull()

    store.startGame()
    expect(store.autoSaveNow()).toBe(true)
    expect(store.loadNow()).toBe(true)
    expect(store.lastAutoSaveAt).toBeNull()

    expect(store.autoSaveNow()).toBe(true)
    expect(store.clearSlotNow()).toBe(true)
    expect(store.lastAutoSaveAt).toBeNull()
  })
})
