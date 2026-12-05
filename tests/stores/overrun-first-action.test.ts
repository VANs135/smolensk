import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { mapLayers } from '@/data'
import type { HexRef } from '@/data'
import { HEX_DIRECTIONS, hexDistance, isOnMap, neighbor } from '@/engine/hex-geometry'
import { toConsoleUnit, unitChoices, useWorkbenchStore } from '@/stores'

/**
 * 用户 2026-12-05 口径：**开拔不是独立一步，突袭可以作为本次移动的第一个操作。**
 *
 * 「选中单位后点目的地」与「选中单位后点敌方单位」都包含开拔，不需要「开始移动」按钮。
 *
 * 修前症状（本文件即回归）：待开拔（`movePick` 已建、`moveInteraction` 仍为 null）时，
 * `overrunCandidateUnits` 只认已开拔的 `moveUnits` ⇒ 候选恒空 ⇒ `overrunTargets` 恒空
 * ⇒ 地图不铺紫环；而敌方格又不在可落点里，点下去被"走不到"分支静默吞掉
 * ⇒ 4 MP 徒步单位明明合 8.1a/8.1b，却无处发起原地突袭。
 *
 * 用真实地图与真实单位库（43 工兵营 = 战斗面 2-5-4，leg 4 MP）。
 */

type Store = ReturnType<typeof useWorkbenchStore>

const ENGINEER_ID = 'ax-engineer-ge-43-pioneer-bn'

function engineerRecord() {
  const record = unitChoices('axis').find((item) => item.id === ENGINEER_ID)
  if (record === undefined) throw new Error(`单位库里没有 ${ENGINEER_ID}`)
  return record
}

function weakDefenderRecord() {
  const record = unitChoices('soviet').find(
    (item) => item.isCombat === true && (item.factors?.combat?.attack ?? 0) <= 3,
  )
  if (record === undefined) throw new Error('单位库里没有弱守方')
  return record
}

/** 起点：六邻皆在图内的格（保证有地方摆守方） */
const ATTACKER_HEX: HexRef = (() => {
  for (const hex of mapLayers.hexes) {
    const onMapNeighbors = HEX_DIRECTIONS.filter((direction) => {
      const adjacent = neighbor({ col: hex.col, row: hex.row }, direction)
      return (
        isOnMap(adjacent) &&
        mapLayers.hexes.some((item) => item.col === adjacent.col && item.row === adjacent.row)
      )
    })
    if (onMapNeighbors.length === 6) return { col: hex.col, row: hex.row }
  }
  throw new Error('地图上找不到「六邻皆图内」的格')
})()

function goToMovementStep(store: Store): void {
  const index = store.playerSegmentSteps.findIndex((step) => step.id === 'movement.modeAndMovement')
  if (index < 0) throw new Error('移动段没有 movement.modeAndMovement 环节')
  expect(store.setSegmentStepIndex(index)).toBe(true)
}

describe('8.1a / 8.1b：突袭可以是本次移动的第一个操作（待开拔即可发起）', () => {
  let store: Store

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useWorkbenchStore()
    store.resetAll(11)
  })

  /** 摆工兵营（leg 4 MP）+ 相邻弱守方；返回守方格 */
  function placeEngineerNextToDefender(): HexRef {
    store.setPhase('movement')
    goToMovementStep(store)
    store.setTool('move')
    store.setFuelPool(0, 60)

    store.units.push(
      toConsoleUnit({
        record: engineerRecord(),
        instanceId: 'eng1',
        hex: { ...ATTACKER_HEX },
        side: 'axis',
      }),
    )

    for (const direction of HEX_DIRECTIONS) {
      const candidate = neighbor(ATTACKER_HEX, direction)
      if (
        !isOnMap(candidate) ||
        !mapLayers.hexes.some((h) => h.col === candidate.col && h.row === candidate.row)
      ) {
        continue
      }
      // 8.1b：守方格对 leg 的进入格 MP 必须 ≤3（沼泽正是 3，山水/主河这类 all 不行）
      const defender = toConsoleUnit({
        record: weakDefenderRecord(),
        instanceId: 'def1',
        hex: { ...candidate },
        side: 'soviet',
      })
      store.units.push(defender)

      // 先待开拔，看引擎给不给紫环
      store.clickHex(ATTACKER_HEX)
      const isTarget = store.overrunTargets.some((hint) => hexDistance(hint.hex, candidate) === 0)
      if (isTarget) return { col: candidate.col, row: candidate.row }
      store.units = store.units.filter((unit) => unit.instanceId !== defender.instanceId)
    }
    throw new Error('起点周围找不到对 leg 进入格 ≤3 MP 的突袭目标')
  }

  it('待开拔（尚未开始移动）就会铺紫环：overrunTargets 含相邻敌方格', () => {
    const target = placeEngineerNextToDefender()

    // 前提：此刻确实只是"待开拔"——取子清单在、移动交互还没建
    expect(store.movePick).not.toBeNull()
    expect(store.moveInteraction).toBeNull()

    expect(store.overrunTargets.map((hint) => hint.hex)).toContainEqual(target)
  })

  it('待开拔直接突袭：overrunNow 就地开拔并进入 9.2，且取子清单被收掉（8.1a 3 MP）', () => {
    const target = placeEngineerNextToDefender()
    expect(store.moveInteraction).toBeNull()

    expect(store.overrunNow(target)).toBe(true)

    // 开拔与突袭是同一件事：交互建起来了，取子清单不再留着
    expect(store.moveInteraction).not.toBeNull()
    expect(store.movePick).toBeNull()
    expect(store.combatState?.attackType).toBe('overrun')
    // 8.1a：3 MP 不在此刻扣——突袭要等推进步由 `settleOverrunMove` 记账（8.0 末句）
    expect(store.overrunContext).not.toBeNull()
    expect(store.overrunContext?.mpRemainingBefore).toBe(4)
  })

  it('待开拔但 8.1a/8.1b 判不过：不得先开拔（不留 0 步移动），拒绝原因照旧给条款', () => {
    const target = placeEngineerNextToDefender()
    const engineer = store.units.find((unit) => unit.instanceId === 'eng1')
    if (engineer === undefined) throw new Error('工兵营没摆上')
    // 4 MP 花掉 1.5 ⇒ 剩 2.5，不足 8.1a 的 3 MP
    engineer.mpSpent = 1.5

    expect(store.overrunNow(target)).toBe(false)

    // ★ 关键：资格判完才开拔——拒绝时移动交互不建、取子清单不被收走
    expect(store.moveInteraction).toBeNull()
    expect(store.movePick).not.toBeNull()
    expect(store.combatState).toBeNull()
    expect(store.log.some((entry) => entry.rule === '8.1a' && entry.text.includes('8.1a'))).toBe(
      true,
    )
  })

  it('8.1g：参突名单＝此刻仍在移动的那一批（没有单独的勾选面，停下即退出）', () => {
    const target = placeEngineerNextToDefender()
    expect(store.overrunNow(target)).toBe(true)
    expect(store.overrunParticipantIds).toEqual(['eng1'])

    // 4.5a-A / 6.1f：不再移动的那一枚不再是参突者（界面上＝在堆叠栏点掉它）
    store.units.find((unit) => unit.instanceId === 'eng1')!.movementEnded = true
    expect(store.overrunParticipantIds).toEqual([])
  })

  it('对照：非移动环节的取子（战斗参战集）不得长出紫环', () => {
    const target = placeEngineerNextToDefender()
    expect(store.overrunTargets.length).toBeGreaterThan(0)

    // 切到战斗段的环节：同一个 movePick 也不再当成"待开拔"
    store.setPhase('combat')
    const index = store.playerSegmentSteps.findIndex((step) => step.id === 'combat.declare')
    if (index >= 0) store.setSegmentStepIndex(index)
    expect(store.overrunTargets).toHaveLength(0)
    expect(target).toBeDefined()
  })
})
