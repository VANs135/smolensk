import { describe, expect, it } from 'vitest'

import { useMapViewStore } from '@/stores'

import { CORE_HEX, NEAR_HEX, groundRecord, newConsole, placeGround } from '../flows/sop-harness'
import type { Workbench } from '../flows/sop-harness'

/**
 * 13.5 / 13.5a：补员算子（Pax / EQ）可以开拔
 *
 * 用户 2026-12-11：「补员算子的两种，一个是履带移动力，一个是徒步移动力，都应该可以行动，
 * 然后按规则给地图上单位补员。」
 *
 * 规则链：
 *   · 13.5a：盘面打残单位要补回 step，所需补员必须**与它在同一格**（引擎 `planRebuild` 同判据）；
 *   · 专规 2.1：补员初次落点只在「能直接拖取追溯补给的 HQ 格」或图边补给源格；
 *   · 两者一旦不重合，补员算子若不能移动，就永远凑不到同格 ⇒ 玩家只剩"从死亡堆重建"这一条路。
 *
 * 故这里锁死三件事：
 *   ① 两族补员算子都进可开拔集（`movePickPoolAt`），但**不进默认集合**（`defaultMovePickIdsAt`）；
 *   ② 徒步（Pax）不需燃料即可开拔；履带（EQ）按 12.5a 先加油才放行；
 *   ③ 走到打残单位同格后，重建段真的出「盘面补步」入口并能补回 step、扣掉补员枚数。
 */

/** 本方补员算子（按族取；摆好后从盘面找） */
function replOn(store: Workbench, kind: 'pax' | 'eq') {
  const found = store.units.find((unit) => unit.side === 'axis' && unit.replKind === kind)
  if (found === undefined) throw new Error(`盘面上没有 ${kind} 补员算子`)
  return found
}

/** 一个可攻击的步行步兵师记录（被打残的补员对象） */
function infDivRecord() {
  return groundRecord(
    'axis',
    (record) =>
      record.branch !== 'replacement' &&
      record.isCombat === true &&
      record.classes?.movementClass === 'leg' &&
      (record.steps?.total ?? 1) >= 2,
  )
}

function hqRecord() {
  return groundRecord('axis', (record) => record.specialized?.includes('hq') === true)
}

describe('13.5：补员算子可开拔', () => {
  it('Pax（徒步 5）能进取子清单、不进默认集合，且不加油就能开拔走出一步', () => {
    const store = newConsole()
    store.setReplHoldingsNow({ pax: 1, eq: 0, ftr: 0, tac: 0 }, CORE_HEX)
    const pax = replOn(store, 'pax')
    placeGround(store, hqRecord(), CORE_HEX, 'axis', 'hq-1')

    store.setPhase('movement')
    // 默认集合仍是"战斗单位 + 编内卡车"的口径：补员算子要玩家显式点它才进集合
    store.clickHex(CORE_HEX)
    expect(store.movePick?.ids ?? []).not.toContain(pax.instanceId)

    // 12.5a：徒步单位用 MP 不需要燃料
    expect(pax.mobility).toBe('leg')
    expect(store.beginMoveFor([pax.instanceId])).toBe(true)
    expect(store.moveInteraction?.unitIds).toEqual([pax.instanceId])

    store.clickHex(NEAR_HEX)
    expect(store.moveInteraction?.steps.length).toBeGreaterThan(0)
    store.finishMove()
    expect(pax.hex.col === NEAR_HEX.col && pax.hex.row === NEAR_HEX.row).toBe(true)
  })

  it('EQ（履带 10）按 12.5a 先付燃料才放行，加油后可开拔', () => {
    const store = newConsole()
    store.setReplHoldingsNow({ pax: 0, eq: 1, ftr: 0, tac: 0 }, CORE_HEX)
    const eq = replOn(store, 'eq')
    placeGround(store, hqRecord(), CORE_HEX, 'axis', 'hq-1')
    store.setPhase('movement')

    expect(eq.mobility).toBe('track')
    store.clickHex(CORE_HEX)
    expect(store.movePick?.ids ?? []).not.toContain(eq.instanceId)

    expect(store.beginMoveFor([eq.instanceId])).toBe(false)
    expect(store.moveBlocked?.rule).toBe('12.5a')

    store.setUnitFuelled(eq.instanceId, true)
    expect(store.beginMoveFor([eq.instanceId])).toBe(true)
    expect(store.moveInteraction?.unitIds).toEqual([eq.instanceId])
  })
})

describe('13.5：堆叠窗列补员，但默认不选（用户 2026-12-12）', () => {
  it('整格只有补员 ⇒ 窗里列得出、池里有它，默认集为空；显式点它才起作业', () => {
    const store = newConsole()
    store.setReplHoldingsNow({ pax: 2, eq: 1, ftr: 0, tac: 0 }, CORE_HEX)
    const mapView = useMapViewStore()

    // ① 堆叠窗（左键小窗）列全：3 枚补员都在
    mapView.openPopup(CORE_HEX, 10, 10)
    const listed = (mapView.popupContent?.units ?? []).map((token) => token.id)
    expect(listed).toHaveLength(3)

    // ② 可开拔集里有它们（13.5a 要走到打残单位同格）——堆叠栏可点即同一份池；
    //    但默认集为空
    store.setPhase('movement')
    mapView.expandStackAt(CORE_HEX)
    expect(mapView.stackTraySelectableIds).toHaveLength(3)
    expect(store.defaultMovePickIdsAt(CORE_HEX)).toEqual([])

    // ③ 摊开这一格：默认不选、也不建作业（否则 beginMovePick 会顶上一枚补员）
    expect(store.movePick).toBeNull()
    expect(mapView.stackSelection).toEqual([])

    // ④ 显式点那一枚 ⇒ 才进集合、作业随之立起来
    const pax = replOn(store, 'pax')
    expect(mapView.selectStackChip(pax.instanceId)).toBe(true)
    expect(mapView.stackSelection).toContain(pax.instanceId)
    expect(store.movePick?.ids ?? []).toContain(pax.instanceId)
  })
})

describe('13.5a：补员算子走到同格 ⇒ 盘面补步出得来', () => {
  it('Pax / EQ 走到打残师所在格，下一回合重建段能补步而不是只能重建', () => {
    const store = newConsole()
    store.setTurn(2)
    placeGround(store, hqRecord(), CORE_HEX, 'axis', 'hq-1')
    const hurt = placeGround(store, infDivRecord(), NEAR_HEX, 'axis', 'hurt')
    hurt.steps = 1

    // 13.5：补员按 2.1 落在 HQ 格（这一格不是打残师所在格）；两族都给足，只验"入口通不通"
    store.setReplHoldingsNow({ pax: 6, eq: 6, ftr: 0, tac: 0 }, CORE_HEX)
    const replIds = store.units
      .filter((unit) => unit.side === 'axis' && unit.replKind !== null)
      .map((unit) => unit.instanceId)
    expect(replIds.length).toBe(12)

    // C 移动：把补员算子整组搬到打残师那一格（修前这一步点不动）
    store.setPhase('movement')
    // 12.5a：EQ 是履带单位，先付燃料；Pax 徒步不需燃料
    for (const unit of store.units)
      if (unit.replKind === 'eq') store.setUnitFuelled(unit.instanceId, true)
    expect(store.beginMoveFor(replIds)).toBe(true)
    store.clickHex(NEAR_HEX)
    store.finishMove()
    const before = store.replCountsAtHex(NEAR_HEX)
    expect(before.pax + before.eq).toBe(12)

    // 下一回合 B 增援 · 重建段：同格 + HQ 2 格内 + 无敌 ZOC ⇒ 出「盘面补步」
    store.setTurn(3)
    store.setPhase('reinforcement')
    goToRebuildStep(store)
    expect(store.canRebuildOnMapNow('hurt')).toBe(true)

    expect(store.rebuildOnMapUnitNow('hurt')).toBe(true)
    expect(hurt.steps).toBe(hurt.printedSteps)
    const after = store.replCountsAtHex(NEAR_HEX)
    expect(after.pax + after.eq).toBeLessThan(before.pax + before.eq)
  })
})

/** 进到「重建 / 整编」这一环（闸门 `rein.rebuild` 的唯一落点） */
function goToRebuildStep(store: Workbench): void {
  const index = store.playerSegmentSteps.findIndex((step) => step.id === 'reinforcement.rebuild')
  if (index < 0) throw new Error('本回合没有「重建 / 整编」环节')
  expect(store.setSegmentStepIndex(index)).toBe(true)
  expect(store.segmentStep?.id).toBe('reinforcement.rebuild')
}
