import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'

import {
  toConsoleUnit,
  unitChoices,
  useContainersStore,
  useGameSessionStore,
  useWorkbenchStore,
} from '@/stores'
import { createMemoryStorage } from '@/shared'

/**
 * 专规 1.6c 第二项的**挑选**（store 端到端，真实单位库 + 真实会话日志）
 *
 * 规则原文：
 *   · 苏方 3–6「Division & **Alarm unit** (2.3a)」
 *   · 轴方 5–6「**Aufk/Krd battalion** (3.3a)」
 * 都是 `any one` —— 骰子只判"这一类有没有"，具体哪一枚**由玩家从死亡堆候选里挑**。
 * 修前 store 直接取 `pools.xxx[0]`（＝死亡堆数组序第一枚，"最早死的先返场"），规则里没有这条。
 *
 * 待挑状态从 `session.log` 反推（与 3.3c 的替补选择同一套写法）⇒ 存档往返后选择态不丢。
 */

const CORE_HEX = { col: 34, row: 17 } as const

function newStore() {
  setActivePinia(createPinia())
  const workbench = useWorkbenchStore()
  const containers = useContainersStore()
  const game = useGameSessionStore()
  game.setSaveStorage(createMemoryStorage())
  if (!game.startGame()) throw new Error('开局被拒')
  game.patchRecords({ activeSide: 'soviet', firstPlayer: 'soviet' })
  workbench.setActiveSide('soviet')
  workbench.setPhase('reinforcement')
  const index = workbench.playerSegmentSteps.findIndex(
    (step) => step.id === 'reinforcement.replRoll',
  )
  if (index < 0) throw new Error('B 段没有「掷骰与统一放置」这一环')
  if (!workbench.setSegmentStepIndex(index)) throw new Error('进入第二段失败')
  return { workbench, containers }
}

/** 苏方 12-2-2 步兵师（1.6c 免费重建的合格型别） */
function eligibleDivisionRecord() {
  const found = unitChoices('soviet').find(
    (record) =>
      record.factors?.combat?.attack === 12 &&
      record.factors?.combat?.ar === 2 &&
      record.factors?.combat?.ma === 2,
  )
  if (found === undefined) throw new Error('单位库里找不到 12-2-2 的苏方师（1.6c 合格池）')
  return found
}

/** 带 2.3a `alarmLimit` 的苏方 Alarm 算子 */
function alarmRecord() {
  const found = unitChoices('soviet').find(
    (record) => record.alarmLimit !== undefined && record.isCombat === true,
  )
  if (found === undefined) throw new Error('单位库里找不到带 alarmLimit 的苏方 Alarm 算子')
  return found
}

function sendToDeadPile(
  workbench: ReturnType<typeof useWorkbenchStore>,
  record: ReturnType<typeof alarmRecord>,
  instanceId: string,
): void {
  const unit = toConsoleUnit({ record, instanceId, hex: CORE_HEX, side: 'soviet' })
  workbench.units.push(unit)
  workbench.sendToDeadPileNow(unit.instanceId)
}

describe('专规 1.6c：第二项由玩家从死亡堆候选里挑（any one）', () => {
  it('候选 2 枚 ⇒ 先挂起（select），玩家挑定后才返场，且返场的是挑的那一枚', () => {
    const { workbench, containers } = newStore()
    sendToDeadPile(workbench, eligibleDivisionRecord(), 'd1')
    sendToDeadPile(workbench, alarmRecord(), 'a1')
    sendToDeadPile(workbench, alarmRecord(), 'a2')

    // 先掷 1.6b（第二段的前置），再用固定骰面掷 1.6c：落在「Division & Alarm unit」（3–6）
    expect(workbench.rollVariableReplNow()).toBe(true)
    expect(containers.drawSpecialRepl('soviet', 5)).toBe(true)
    const pending = workbench.specialReplSecondPending
    expect(pending, '候选多于 1 枚 ⇒ 必须等玩家挑').not.toBeNull()
    expect(pending?.candidates).toEqual(['a1', 'a2'])
    expect(pending?.secondKind).toBe('alarm')
    // 还没定：不算掷完、什么都没登记返场
    expect(workbench.hasSpecialReplDraw('soviet', workbench.turn)).toBe(false)
    expect(workbench.specialReplPending).toHaveLength(0)
    expect(workbench.rollPlacementOpen).toBe(false)
    expect(workbench.endRollSegmentNow(true)).toBe(false)
    expect(workbench.reinforcementError?.reason).toBe('specialReplSecondPending')
    expect(containers.specialReplRefusal('soviet') ?? '').toContain('挑定')
    // 不在候选清单里的一枚（同格死堆里的师）：规则上不可选
    expect(containers.confirmSpecialReplSecondNow('d1')).toBe(false)
    expect(workbench.specialReplSecondPending).not.toBeNull()
    // 候选点选清单：id 与名字直接指向死亡堆里的那两枚
    expect(containers.specialReplSecondPickItems.map((item) => item.id)).toEqual(['a1', 'a2'])

    // 玩家挑**第二枚**（不是死亡堆序第一枚）
    expect(containers.confirmSpecialReplSecondNow('a2')).toBe(true)
    expect(workbench.specialReplSecondPending).toBeNull()
    expect(workbench.hasSpecialReplDraw('soviet', workbench.turn)).toBe(true)
    const returned = workbench.specialReplPending.map((item) => item.instanceId)
    expect(returned).toContain('a2')
    expect(returned).not.toContain('a1')
    // 挑定后候选清单清空，且第二项只落一枚
    expect(containers.specialReplSecondPickItems).toEqual([])
    expect(returned.filter((id) => id === 'a1' || id === 'a2')).toHaveLength(1)
  })

  it('候选只有 1 枚 ⇒ 规则上只有一种挑法，掷完即落盘（不留选择态）', () => {
    const { workbench, containers } = newStore()
    sendToDeadPile(workbench, eligibleDivisionRecord(), 'd1')
    sendToDeadPile(workbench, alarmRecord(), 'a1')

    expect(containers.drawSpecialRepl('soviet', 5)).toBe(true)
    expect(workbench.specialReplSecondPending).toBeNull()
    expect(workbench.hasSpecialReplDraw('soviet', workbench.turn)).toBe(true)
    expect(workbench.specialReplPending.map((item) => item.instanceId)).toContain('a1')
  })
})
