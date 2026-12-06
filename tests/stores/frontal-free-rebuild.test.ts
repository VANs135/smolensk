import { describe, expect, it } from 'vitest'

import { toConsoleAirUnit, toConsoleUnit, useContainersStore } from '@/stores'
import {
  airBaseRecord,
  aircraftRecord,
  groundRecord,
  newConsole,
  placeGround,
} from '../flows/sop-harness'
import type { Workbench } from '../flows/sop-harness'

/**
 * 专规 2.3c 的**两次免费重建**（store 端到端）
 *
 * 原文「…• **Two free rebuilds: an IL.2 air unit and either an HQ or an artillery unit**
 * (player's choice).」＋「These must be taken right away (no saving for later).」
 *
 * 口径（用户 2026-12-06）：两个槽各 1 次——`IL.2` 一次、`HQ/炮` 二选一一次（共 1 RE），
 * 不是 HQ 与炮各一次；不扣 Pax/Eq（1.6c 的「at no cost in Pax or Eq」同理），
 * 当期不用即作废、不结转。
 */
function goToSovietSegmentStep(store: Workbench, stepId: string): void {
  if (store.activeSide !== 'soviet') store.switchSide()
  store.setPhase('reinforcement')
  const index = store.playerSegmentSteps.findIndex((step) => step.id === stepId)
  if (index < 0) throw new Error(`苏方 B 段没有需要玩家过的环节 ${stepId}`)
  if (!store.setSegmentStepIndex(index)) throw new Error(`进入环节 ${stepId} 失败`)
}

function turnAt(store: Workbench, date: string): boolean {
  for (let turn = 1; turn <= 19; turn += 1) {
    store.setTurn(turn)
    if (store.date === date) return true
    if (store.date > date) return false
  }
  return false
}

/** 22 Jul 那批（第一批方面军预备队）＋ 放置阶段已开 */
function openFirstBatch() {
  const store = newConsole()
  const containers = useContainersStore()
  expect(turnAt(store, '1941-07-22')).toBe(true)
  goToSovietSegmentStep(store, 'reinforcement.replRoll')
  expect(store.claimFrontalReservesNow()).toBe(true)
  // 判定要掷完才开放置（1.6b 可变增援 + 1.6c 特殊补员）
  expect(store.rollVariableReplNow()).toBe(true)
  expect(containers.drawSpecialRepl('soviet', 5)).toBe(true)
  expect(store.rollPlacementOpen).toBe(true)
  return { store, containers }
}

/**
 * 摆重建圆心与机场：13.5a 要求落点在「战斗面友方 HQ 2 格内」，
 * 专规 2.1 要求飞机落在「trace supply 内的本方机场」——两者都锚在图边补给源格上。
 */
function placeRebuildCircle(store: Workbench): { col: number; row: number } {
  const anchor = store.replInitialPlacementHexesFor.pax[0]
  expect(anchor, '图边补给源格应存在（专规 2.1）').toBeDefined()
  if (anchor === undefined) return { col: 60, row: 34 }
  const hq = groundRecord('soviet', (record) => (record.specialized ?? []).includes('hq'))
  placeGround(store, hq, { ...anchor }, 'soviet', 'hq-circle', 'combat')
  return anchor
}

describe('专规 2.3c：两次免费重建（IL.2 一次 ＋ HQ/炮 一次）', () => {
  it('两个槽各 1 次：IL.2 与 HQ/炮（不是 HQ 与炮各一次）', () => {
    const { containers, store } = openFirstBatch()
    const hq = groundRecord('soviet', (record) => (record.specialized ?? []).includes('hq'))
    store.deadPile.push(
      toConsoleUnit({ record: hq, instanceId: 'hq-1', hex: { col: 60, row: 34 }, side: 'soviet' }),
    )

    expect(containers.frontalFreeOffers.map((offer) => offer.text)).toEqual(['IL.2', 'HQ/炮'])
    const hqSlot = containers.frontalFreeOffers.find((offer) => offer.label === 'HQ or artillery')!
    expect(hqSlot.used).toBe(false)
    expect(hqSlot.candidates).toBe(1)
    // 死亡堆里没有 IL.2 ⇒ 该槽 0 候选（界面不出现＝当期作废）
    const il2Slot = containers.frontalFreeOffers.find((offer) => offer.label === 'IL.2')!
    expect(il2Slot.candidates).toBe(0)
  })

  it('点候选即返场：满印军力、不扣 Pax/Eq、本批该槽只能用一次', () => {
    const { containers, store } = openFirstBatch()
    placeRebuildCircle(store)
    const hq = groundRecord('soviet', (record) => (record.specialized ?? []).includes('hq'))
    store.deadPile.push(
      toConsoleUnit({ record: hq, instanceId: 'hq-1', hex: { col: 60, row: 34 }, side: 'soviet' }),
    )
    const legal = store.rebuildReplPlacementHexes[0]
    expect(legal, '13.5a 至少要有一个合法落点（战斗面友方 HQ 2 格内、非敌 ZOC）').toBeDefined()
    if (legal === undefined) return

    const paxBefore = store.replPending.pax
    const eqBefore = store.replPending.eq
    expect(containers.pickFrontalFreeRebuildNow('HQ or artillery', 'hq-1')).toBe(true)
    expect(store.pickHexFor({ ...legal })).toBe(true)

    const returned = store.units.find((unit) => unit.instanceId === 'hq-1')
    expect(returned).toBeDefined()
    // 专规 2.3c 未写减损返场（1.6c 才明文 −1）⇒ 按满印值重建
    expect(returned!.steps).toBe(returned!.printedSteps)
    expect(store.deadPile.some((entry) => entry.instanceId === 'hq-1')).toBe(false)
    // 免费＝不扣补员
    expect(store.replPending.pax).toBe(paxBefore)
    expect(store.replPending.eq).toBe(eqBefore)
    // 该槽已用：再点同槽被拒
    expect(containers.pickFrontalFreeRebuildNow('HQ or artillery', 'hq-1')).toBe(false)
    const hqSlot = containers.frontalFreeOffers.find((offer) => offer.label === 'HQ or artillery')!
    expect(hqSlot.used).toBe(true)
    // IL.2 那个槽不受影响
    const il2Slot = containers.frontalFreeOffers.find((offer) => offer.label === 'IL.2')!
    expect(il2Slot.used).toBe(false)
  })

  it('IL.2 只能落本方在 trace supply 内的机场（专规 2.1）：非基地格被拒', () => {
    const { containers, store } = openFirstBatch()
    const anchor = placeRebuildCircle(store)
    const baseRecord = airBaseRecord(2)
    store.units.push(
      toConsoleUnit({
        record: baseRecord,
        instanceId: 'base-1',
        hex: { ...anchor },
        side: 'soviet',
      }),
    )
    const il2Record = aircraftRecord('soviet', (record) => /IL\.2/i.test(record.name ?? ''))
    store.deadPile.push(
      toConsoleAirUnit({
        aircraft: il2Record,
        instanceId: 'il2-1',
        hex: { ...anchor },
        side: 'soviet',
        airStatus: 'active',
      }),
    )

    const bases = store.ownAirBaseHexes
    expect(bases.length, '本方机场格由盘面基地算子给出，且须在 trace supply 内').toBeGreaterThan(0)
    expect(bases).toContainEqual(anchor)
    expect(containers.frontalFreeOffers.find((offer) => offer.label === 'IL.2')!.candidates).toBe(1)

    expect(containers.pickFrontalFreeRebuildNow('IL.2', 'il2-1')).toBe(true)
    // 非基地格：拒绝（不改盘面）
    expect(store.pickHexFor({ col: 20, row: 5 })).toBe(true)
    expect(store.airUnits.some((unit) => unit.instanceId === 'il2-1')).toBe(false)
    // 本方空军基地：激活返场
    expect(store.pickHexFor({ ...bases[0]! })).toBe(true)
    const air = store.airUnits.find((unit) => unit.instanceId === 'il2-1')
    expect(air).toBeDefined()
    expect(air!.airStatus).toBe('active')
    expect(air!.missionsFlownThisPhase).toBe(0)
    expect(containers.frontalFreeOffers.find((offer) => offer.label === 'IL.2')!.used).toBe(true)
  })

  it('地面重建走 13.5a：盘上没有战斗面友方 HQ ⇒ 无处可落，当期作废', () => {
    const { containers, store } = openFirstBatch()
    const hq = groundRecord('soviet', (record) => (record.specialized ?? []).includes('hq'))
    store.deadPile.push(
      toConsoleUnit({ record: hq, instanceId: 'hq-1', hex: { col: 60, row: 34 }, side: 'soviet' }),
    )
    // 13.5a 的重建圆心是「战斗面友方 HQ」，空盘没有 ⇒ 不含 2.1 的图边补给源格
    expect(store.rebuildReplPlacementHexes.length).toBe(0)
    expect(containers.pickFrontalFreeRebuildNow('HQ or artillery', 'hq-1')).toBe(false)
    expect(store.deadPile.some((entry) => entry.instanceId === 'hq-1')).toBe(true)
  })

  it('★ 已用账本进盘面快照：读档后同一槽仍是已用（不能靠读档白捡第二次）', () => {
    const { containers, store } = openFirstBatch()
    placeRebuildCircle(store)
    const hq = groundRecord('soviet', (record) => (record.specialized ?? []).includes('hq'))
    store.deadPile.push(
      toConsoleUnit({ record: hq, instanceId: 'hq-1', hex: { col: 60, row: 34 }, side: 'soviet' }),
    )
    const legal = store.rebuildReplPlacementHexes[0]
    expect(legal).toBeDefined()
    if (legal === undefined) return
    expect(containers.pickFrontalFreeRebuildNow('HQ or artillery', 'hq-1')).toBe(true)
    expect(store.pickHexFor({ ...legal })).toBe(true)

    const snapshot = store.snapshotBoard()
    // 账本必须真的躺在盘面快照里（不在 ⇒ 换台机器读档就能把同一槽再白用一次）
    expect(JSON.stringify(snapshot)).toContain('frontalFree:1941-07-22|HQ or artillery')
    store.restoreBoard(snapshot)

    // 读档后：该批仍算已领取、放置闸仍开 ⇒ 槽必须还显示"已用"
    expect(store.frontalReservesClaimed.includes('1941-07-22')).toBe(true)
    expect(
      containers.frontalFreeOffers.find((offer) => offer.label === 'HQ or artillery')!.used,
    ).toBe(true)
  })

  it('★ 重开一局：免费重建的已用键随盘面归零，下一局两个槽重新可用', () => {
    const { store } = openFirstBatch()
    placeRebuildCircle(store)
    const hq = groundRecord('soviet', (record) => (record.specialized ?? []).includes('hq'))
    store.deadPile.push(
      toConsoleUnit({ record: hq, instanceId: 'hq-1', hex: { col: 60, row: 34 }, side: 'soviet' }),
    )
    const legal = store.rebuildReplPlacementHexes[0]
    expect(legal).toBeDefined()
    if (legal === undefined) return
    expect(useContainersStore().pickFrontalFreeRebuildNow('HQ or artillery', 'hq-1')).toBe(true)
    expect(store.pickHexFor({ ...legal })).toBe(true)
    expect(store.automaticPhaseKeys.some((key) => key.startsWith('frontalFree:'))).toBe(true)

    store.resetBoardNow()

    expect(store.automaticPhaseKeys.some((key) => key.startsWith('frontalFree:'))).toBe(false)
  })
})
