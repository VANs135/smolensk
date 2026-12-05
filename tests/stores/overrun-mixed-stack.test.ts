import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import type { HexRef } from '@/data'
import { areAdjacent, neighbor } from '@/engine/hex-geometry'
import {
  toConsoleUnit,
  unitChoices,
  useMapViewStore,
  useWorkbenchStore,
  type ConsoleUnit,
} from '@/stores'

/**
 * 混合堆叠进入敌方 ZOC 后的突袭参与范围（8.1 / 8.1g / 8.1h；4.5a-A）
 *
 * 原文（`_ocs_v43_clean.txt` 8.1 / 8.1g / 8.1h；4.5a-A）：
 *   - 8.1：参与突袭的单位须在**阶段开始时同格堆叠**、可攻击、处于战斗/移动/进击模式；
 *     **没有按移动力类型（轮式/履带/徒步）限制参与**；
 *   - 4.5a-A：「拥有轮式 MP 类型的单位，在进入一个敌方 ZOC 后，要么必须在此处结束移动，
 *     要么必须进行突袭」——**被强制停车的只有轮式单位**，同行的其它单位仍可继续走；
 *   - 8.1g/h：进行突袭的单位随堆叠移动；**不参与突袭的友方单位可以留在格内**（仍计 4.8a）。
 *
 * 用户裁定（交互简化）：轮式进 EZOC 的停车是**规则既定后果**，不再弹
 * 「进入并突袭 / 进入停下」确认面板；进格直接落账，突袭走与其它单位相同的
 * `overrunTargets` / `overrunNow` 一条路（8.1g 决定谁是参突者）。
 */

const START: HexRef = { col: 36, row: 13 }

type Store = ReturnType<typeof newStore>
type UnitRecord = ReturnType<typeof unitChoices>[number]

function newStore() {
  setActivePinia(createPinia())
  return useWorkbenchStore()
}

function pick(side: 'axis' | 'soviet', predicate: (record: UnitRecord) => boolean): UnitRecord {
  const found = unitChoices(side).find(predicate)
  if (found === undefined) throw new Error(`单位库中没有满足条件的 ${side} 记录`)
  return found
}

function place(
  store: Store,
  record: UnitRecord,
  hex: HexRef,
  side: 'axis' | 'soviet',
  instanceId: string,
  face: 'combat' | 'move' = 'combat',
): ConsoleUnit {
  const unit = toConsoleUnit({ record, instanceId, hex, side, face })
  store.units.push(unit)
  return unit
}

/** 轮式合格者：轮式移动面 + 可攻击战斗单位 */
const wheeled = (): UnitRecord =>
  pick(
    'axis',
    (record) =>
      record.mobilityByFace?.move === 'truck' &&
      record.isCombat === true &&
      record.attackCapable === true &&
      (record.noncombatKind ?? null) === null,
  )

/** 非轮式合格者：徒步/履带 + 可攻击战斗单位（8.1 未按移动力类型限制参与） */
const tracked = (): UnitRecord =>
  pick(
    'axis',
    (record) =>
      (record.mobilityByFace?.move === 'tracked' || record.mobilityByFace?.move === 'leg') &&
      record.isCombat === true &&
      record.attackCapable === true &&
      (record.noncombatKind ?? null) === null,
  )

const zocSource = (): UnitRecord => pick('soviet', (record) => record.attackCapable === true)

const keyOf = (hex: HexRef) => `${hex.col}.${hex.row}`
const same = (a: HexRef, b: HexRef) => keyOf(a) === keyOf(b)

const adjacentReachable = (store: Store, start: HexRef) =>
  store.groupReachable.hexes.find((node) => areAdjacent(start, node.hex))

function findFreeNeighborOf(store: Store, target: HexRef, avoid: HexRef): HexRef | null {
  const occupied = new Set(store.units.map((unit) => keyOf(unit.hex)))
  for (const direction of ['N', 'NE', 'SE', 'S', 'SW', 'NW'] as const) {
    const candidate = neighbor(target, direction)
    if (same(candidate, avoid)) continue
    if (occupied.has(keyOf(candidate))) continue
    return candidate
  }
  return null
}

/** 摆到「混合堆叠已进入未抵消敌方 ZOC」的一刻（4.5a-A 直接停车，无确认框） */
function setupMixedZocEnter(
  store: Store,
  opts: { dgIdle?: boolean } = {},
): { truck: ConsoleUnit; walker: ConsoleUnit; dg: ConsoleUnit | null; enemyHex: HexRef } {
  const truck = place(store, wheeled(), START, 'axis', 'a1', 'move')
  const walker = place(store, tracked(), START, 'axis', 'a2', 'move')
  truck.fuelled = true
  walker.fuelled = true
  const dg = opts.dgIdle === true ? place(store, tracked(), START, 'axis', 'a3', 'move') : null
  if (dg !== null) {
    // 5.10：DG 不可突袭 ⇒ 应被排除，但不得阻塞其它单位（状态位在 `mode.dg`）
    dg.mode = { ...dg.mode, dg: true }
    dg.fuelled = true
  }

  store.clickHex(START)
  // 6.1：整堆叠一起开拔（三名单位都在交互里）
  store.stackSelect = true
  store.clickHex(START)
  expect(store.confirmMovePick()).toBe(true)
  expect(store.moveInteraction?.unitIds.slice().sort()).toEqual(
    (dg === null ? ['a1', 'a2'] : ['a1', 'a2', 'a3']).sort(),
  )

  const target = adjacentReachable(store, START)
  expect(target).toBeDefined()
  const enemyHex = findFreeNeighborOf(store, target!.hex, truck.hex)
  expect(enemyHex).not.toBeNull()
  place(store, zocSource(), enemyHex!, 'soviet', 'e1')
  store.clickHex(START)
  store.clickHex(target!.hex)
  // 无确认框：这一击直接落账，轮式单位停在目标格
  expect('pendingZocConfirm' in store).toBe(false)
  expect(keyOf(truck.hex)).toBe(keyOf(target!.hex))
  return { truck, walker, dg, enemyHex: enemyHex! }
}

describe('混合堆叠进入 ZOC：突袭参与范围按 8.1（不按移动力类型）', () => {
  let store: Store

  beforeEach(() => {
    store = newStore()
  })

  it('★ 进 ZOC 后无确认框；突袭候选含轮式与非轮式**两者**（修前只有轮式）', () => {
    const { truck, walker, enemyHex } = setupMixedZocEnter(store)
    expect(store.overrunCandidateUnits.map((unit) => unit.instanceId).sort()).toEqual([
      truck.instanceId,
      walker.instanceId,
    ])
    expect(store.overrunTargetHexes.some((hex) => same(hex, enemyHex))).toBe(true)
    // 4.5a-A 只管轮式停车 —— 这不等于只有轮式能突袭
    expect(truck.movementEnded).toBe(true)
  })

  it('★ 一点即成：`overrunNow` 按 8.1g 取参突者（两枚合格单位同格）', () => {
    const { enemyHex, walker } = setupMixedZocEnter(store)
    expect(store.overrunNow(enemyHex)).toBe(true)
    expect(keyOf(walker.hex)).toBe(keyOf(store.overrunStackHex!))
    expect([...store.overrunContext!.participantIds].sort()).toEqual(['a1', 'a2'])
    store.cancelCombat()
  })

  it('★ 不可突袭者（DG）不参与，也不阻塞其余单位（8.1h 留驻）', () => {
    const { enemyHex } = setupMixedZocEnter(store, { dgIdle: true })
    expect(store.overrunTargetHexes.some((hex) => same(hex, enemyHex))).toBe(true)
    expect(store.overrunNow(enemyHex)).toBe(true)
    expect([...store.overrunContext!.participantIds].sort()).toEqual(['a1', 'a2'])
    expect(store.overrunContext!.participantIds).not.toContain('a3')
    store.cancelCombat()
  })

  it('★ 移动力不足 ⇒ 该敌格不在突袭候选里（8.1a：剩余 MP 不足 3）', () => {
    const { enemyHex } = setupMixedZocEnter(store)
    // 把已耗 MP 推高来制造该局面
    for (const unit of store.units.filter((item) => item.side === 'axis')) unit.mpSpent += 99
    expect(store.overrunTargetHexes.some((hex) => same(hex, enemyHex))).toBe(false)
  })

  it('★ 栏里点掉 ZOC 停车的轮式单位 ⇒ 该枚按 4.5a-A 结束移动、退出候选；其余单位照常突袭', () => {
    const { truck, walker, enemyHex } = setupMixedZocEnter(store)
    const mapView = useMapViewStore()
    // 停车 ≠ 失去突袭资格（4.5a-A 后一半）⇒ 它此刻仍列在候选与堆叠栏里
    expect(mapView.stackTrayMovingIds.map((id) => id)).toContain(truck.instanceId)

    // 玩家点它＝选「结束移动」这一支（不参突），修前这里是"点了没反应"
    expect(mapView.selectStackChip(truck.instanceId)).toBe(true)
    expect(truck.movementEnded).toBe(true)
    expect(store.overrunCandidateUnits.map((unit) => unit.instanceId)).toEqual([walker.instanceId])
    // 同格其余单位照常走、照常突袭（8.1h 留驻）；本场移动不收束
    expect(store.moveInteraction?.finished).toBe(false)
    expect(store.overrunTargetHexes.some((hex) => same(hex, enemyHex))).toBe(true)
    expect(store.overrunNow(enemyHex)).toBe(true)
    expect([...store.overrunContext!.participantIds]).toEqual([walker.instanceId])
    store.cancelCombat()
  })

  it('★ 发起突袭时 MP 不足的同行者留原格、本次移动结束（8.1h/6.1f）；轮式参突者照常突袭', () => {
    const { truck, walker, enemyHex } = setupMixedZocEnter(store)
    walker.mpSpent += 99 // 剩余不足 3 MP ⇒ 8.1a 不能参突，只能留驻
    expect(store.overrunNow(enemyHex)).toBe(true)
    expect([...store.overrunContext!.participantIds]).toEqual([truck.instanceId])
    // 修前：留驻者仍挂在「移动中」，突袭后还能把它拉去再走（8.1g 只许参突者随堆叠移动）
    expect(walker.movementEnded).toBe(true)
    expect(store.overrunCandidateUnits.map((unit) => unit.instanceId)).not.toContain(
      walker.instanceId,
    )
    store.cancelCombat()
  })

  it('★ 放下最后一个可走者后，ZOC 停车者仍可突袭 ⇒ 本次移动不收束', () => {
    const { truck, walker, enemyHex } = setupMixedZocEnter(store)
    expect(store.dropUnitFromMove(walker.instanceId)).toBe(true)
    expect(store.activeMoveUnits).toHaveLength(0)
    // 修前只按「没有仍在移动者」收束 ⇒ 把卡车 4.5a-A 的突袭一支提前关死
    expect(store.moveInteraction?.finished).toBe(false)
    expect(store.overrunCandidateUnits.map((unit) => unit.instanceId)).toEqual([truck.instanceId])
    expect(store.overrunNow(enemyHex)).toBe(true)
    expect([...store.overrunContext!.participantIds]).toEqual([truck.instanceId])
    store.cancelCombat()
  })

  it('★ 非 ZOC 路径（`overrunTargets`）同样按合格者取参突集，DG 不阻塞', () => {
    const truck = place(store, wheeled(), START, 'axis', 'a1', 'move')
    const walker = place(store, tracked(), START, 'axis', 'a2', 'move')
    const dg = place(store, tracked(), START, 'axis', 'a3', 'move')
    void truck
    void walker
    for (const unit of store.units.filter((item) => item.side === 'axis')) unit.fuelled = true
    dg.mode = { ...dg.mode, dg: true }
    store.stackSelect = true
    store.clickHex(START)
    expect(store.confirmMovePick()).toBe(true)

    const enemyHex = neighbor(START, 'N')
    place(store, zocSource(), enemyHex, 'soviet', 'e1')
    expect(store.overrunTargetHexes.some((hex) => same(hex, enemyHex))).toBe(true)

    expect(store.overrunNow(enemyHex)).toBe(true)
    // 未显式勾选 ⇒ 默认参突集＝合格者（`overrunParticipantIds` 为空表示"全部合格者"）
    expect([...store.overrunContext!.participantIds].sort()).toEqual(['a1', 'a2'])
    expect(store.overrunContext!.participantIds).not.toContain('a3')
    store.cancelCombat()
  })
})
