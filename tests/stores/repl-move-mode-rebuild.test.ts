import { describe, expect, it } from 'vitest'

import { CORE_HEX, groundRecord, newConsole, placeGround } from '../flows/sop-harness'
import type { Workbench } from '../flows/sop-harness'

/**
 * 13.5 / 13.5a：补员只有移动面、可进其他模式，但**只有移动模式**的补员能用于补充损失
 *
 * 用户 2026-12-12：「补员单位本身只有移动面，然后能进入其它模式，但是只有移动模式才能补员，就按这个改。」
 *
 * 规则链：
 *   · 13.5：补员永不能进入战斗模式，但可以进入**所有其他模式**（移动/预备/战略/DG）；
 *   · 13.5a 首句：「用于补充损失的补员**必须处于移动模式**」；
 *   ⇒ 判据取**生效模式**（5.4a：预备/战略/DG 标记会替代基础模式），
 *     `replCountsAtHex` 与 `removeReplCounters` 同用一条判据，避免"数得到扣不掉"。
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

/** 进到「重建 / 整编」这一环（闸门 `rein.rebuild` 的唯一落点） */
function goToRebuildStep(store: Workbench): void {
  const index = store.playerSegmentSteps.findIndex((step) => step.id === 'reinforcement.rebuild')
  if (index < 0) throw new Error('本回合没有「重建 / 整编」环节')
  expect(store.setSegmentStepIndex(index)).toBe(true)
  expect(store.segmentStep?.id).toBe('reinforcement.rebuild')
}

/**
 * 摆好「HQ + 打残师 + Pax 补员同格」的场，进到下一回合重建段。
 * 4 步师打剩 1 步，补满 3 步按重建表 2 Pax/step 计 6 点，故摆 8 枚留余量。
 */
function scenario(): { store: Workbench; hurtId: string; paxId: string } {
  const store = newConsole()
  store.setTurn(2)
  placeGround(store, hqRecord(), CORE_HEX, 'axis', 'hq-1')
  const hurt = placeGround(store, infDivRecord(), CORE_HEX, 'axis', 'hurt')
  hurt.steps = 1
  store.setReplHoldingsNow({ pax: 8, eq: 0, ftr: 0, tac: 0 }, CORE_HEX)
  store.setTurn(3)
  store.setPhase('reinforcement')
  goToRebuildStep(store)
  return { store, hurtId: hurt.instanceId, paxId: replOn(store, 'pax').instanceId }
}

describe('13.5a：只有移动模式的补员能用于补充损失', () => {
  it('补员在移动模式 ⇒ 计入重建，盘面补步可用，且只扣 6 点', () => {
    const { store, hurtId } = scenario()
    expect(store.replCountsAtHex(CORE_HEX).pax).toBe(8)
    expect(store.canRebuildOnMapNow(hurtId)).toBe(true)

    expect(store.rebuildOnMapUnitNow(hurtId)).toBe(true)
    expect(store.units.find((unit) => unit.instanceId === hurtId)?.steps).toBe(4)
    expect(store.replCountsAtHex(CORE_HEX).pax).toBe(2)
  })

  it('补员可进入其他模式（战略），但进了战略就不再计入重建、补步入口关闭', () => {
    const store = newConsole()
    store.setTurn(2)
    placeGround(store, hqRecord(), CORE_HEX, 'axis', 'hq-1')
    const hurt = placeGround(store, infDivRecord(), CORE_HEX, 'axis', 'hurt')
    hurt.steps = 1
    store.setReplHoldingsNow({ pax: 8, eq: 0, ftr: 0, tac: 0 }, CORE_HEX)
    const paxIds = store.units
      .filter((unit) => unit.side === 'axis' && unit.replKind === 'pax')
      .map((unit) => unit.instanceId)

    // 13.5：补员可进其他模式 ⇒ 战略模式切换放行（5.8 要求朝向移动面，补员只有移动面）
    store.setPhase('movement')
    store.switchUnitMode('strat', 'move', paxIds)
    for (const unit of store.units)
      if (paxIds.includes(unit.instanceId)) expect(unit.mode.mode).toBe('strat')
    // 13.5a：战略模式下不得用于补充损失
    expect(store.replCountsAtHex(CORE_HEX).pax).toBe(0)

    store.setTurn(3)
    store.setPhase('reinforcement')
    goToRebuildStep(store)
    expect(store.canRebuildOnMapNow(hurt.instanceId)).toBe(false)
    expect(store.rebuildOnMapUnitNow(hurt.instanceId)).toBe(false)
  })

  it('补员在 DG（混乱）⇒ 那一枚不计入，其余移动模式的仍可补步', () => {
    const { store, hurtId, paxId } = scenario()
    const pax = store.units.find((unit) => unit.instanceId === paxId)
    if (pax === undefined) throw new Error('找不到 Pax 补员算子')
    pax.mode = { ...pax.mode, dg: true }

    expect(store.replCountsAtHex(CORE_HEX).pax).toBe(7)
    expect(store.canRebuildOnMapNow(hurtId)).toBe(true)

    // 扣点只摘移动模式的那几枚：DG 的那枚留在盘面，7 − 6 = 1 枚移动模式
    expect(store.rebuildOnMapUnitNow(hurtId)).toBe(true)
    expect(store.replCountsAtHex(CORE_HEX).pax).toBe(1)
    expect(
      store.units.filter((unit) => unit.replKind === 'pax' && unit.mode.dg === true),
    ).toHaveLength(1)
  })

  it('全格补员都不在移动模式 ⇒ 补步入口关闭（13.5a 首句）', () => {
    const { store, hurtId } = scenario()
    for (const unit of store.units)
      if (unit.replKind === 'pax')
        unit.mode = { ...unit.mode, mode: 'reserve', orientation: 'move' }

    expect(store.replCountsAtHex(CORE_HEX).pax).toBe(0)
    expect(store.canRebuildOnMapNow(hurtId)).toBe(false)
    expect(store.rebuildOnMapUnitNow(hurtId)).toBe(false)
  })

  it('补员只有移动面：换任何模式都强制朝移动面（5.6b）', () => {
    const store = newConsole()
    store.setTurn(2)
    store.setReplHoldingsNow({ pax: 1, eq: 0, ftr: 0, tac: 0 }, CORE_HEX)
    const pax = replOn(store, 'pax')
    store.setPhase('movement')

    // 显式要求战斗面 → 补员只有移动面 ⇒ 实际落到移动面
    store.switchUnitMode('strat', 'combat', [pax.instanceId])
    expect(pax.mode.mode).toBe('strat')
    expect(pax.mode.orientation).toBe('move')
  })
})
