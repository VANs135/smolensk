import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import type { HexRef } from '@/data'
import { scenarios } from '@/data'
import { actionGateOf, toConsoleUnit, unitChoices, useWorkbenchStore } from '@/stores'

/**
 * 批 F 切片 3：**到货 SP 的免费铁运落点**（专规 2.1 / 3.1 + 通规 13.3c）与 **3.6 补给列车**
 *
 * ## 原文
 *   - 专规 2.1/3.1（`rules.json → free_rail_cap_sp`）：「每个**可卸载城市格**可放 1 SP（免费铁运），
 *     其余 SP 放**图边补给源格**；须有 13.3e 的合法铁路移动路径」；
 *   - 通规 13.3c：可卸货格 = 有村庄/城市/港口/工程 HQ ＋ 免 EZOC 铁路路径回补给源；
 *     （2026-11-12 口径：铁路没有归属/控制/占领 ⇒ 不再要求 13.3h 受控）
 *   - 通规 13.3b：铁路运量每回合清零、只在移动阶段用 ⇒ 免费铁运**不扣**运量；
 *   - 专规 3.6：随机事件掷出 **Supply Train**（表 5–9）⇒ 轴方在**任一可卸货格**得 2 SP，不用 Rail Cap。
 *
 * ## 测法边界（如实交代）
 *   - 判据来自引擎（`tests/engine/free-rail-arrival.test.ts` 用合成格钉住）；
 *     本文件钉**数据面 + 接线 + 落账**：候选清单取自真实地图数据，运行时交集取自 `rail-supply` 的 13.3c；
 *   - **不覆盖界面**（仓库无组件渲染测试）：面板上的勾选按钮由 store 用例与源码守卫间接盯。
 */

const newStore = () => {
  setActivePinia(createPinia())
  return useWorkbenchStore()
}

const hex = (col: number, row: number): HexRef => ({ col, row })
const CITY_HEX = hex(2, 2) // 剧本 1 里轴方唯一能"免费铁运"落到的城市格（见用例②）

/** 剧本 1 的轴方图边补给源格（`scenarios.json` 的 `supplySources.axisLive`） */
const AXIS_SOURCES = ['1.03', '1.04', '1.07', '1.12', '1.19', '1.26', '4.00', '8.00']

/** 工程库 `detrainable_hexes.json → free_rail_cap_city=true` 的 9 格（逐格对照用） */
const DOCUMENTED_FREE_RAIL_CITIES = [
  '2.2 Bobruysk',
  '15.10 Mogilev',
  '18.18 Orsha',
  '19.27 Vitebsk',
  '19.28 Vitebsk',
  '34.18 Smolensk',
  '38.5 Roslavl',
  '56.20 Vyazma',
  '60.34 Rzhev',
]

/** 摆一套「轴方在剧本 1 的可用铁路状态」：初设换轨 + 声明边缘源 + 城里摆一个战斗单位 */
function armAxisRail(store: ReturnType<typeof newStore>, occupied: HexRef[] = [CITY_HEX]): void {
  store.setScenarioId('1')
  store.seedConvertedRailsNow()
  for (const text of AXIS_SOURCES) {
    const [col, row] = text.split('.').map(Number)
    store.supplySourceDecls.push({
      id: `src-${text}`,
      hex: hex(col!, row!),
      side: 'axis',
      kind: 'edgeRail',
    })
  }
  const record = unitChoices('axis').find(
    (item) => item.isCombat === true && item.attackCapable === true,
  )
  if (record === undefined) throw new Error('轴方单位库里没有战斗单位')
  occupied.forEach((item, index) => {
    store.units.push(
      toConsoleUnit({ record, instanceId: `u-${index}`, hex: { ...item }, side: 'axis' }),
    )
  })
}

/** 进 B 段里允许「到货 SP 落位」的环节（闸门表反查，不写死序号） */
function enterArrivalStep(store: ReturnType<typeof newStore>): void {
  store.setPhase('reinforcement')
  const allowed = actionGateOf('rein.supplyArrival')
    .where.filter((item) => item.phase === store.phase)
    .map((item) => item.segment)
  const index = store.playerSegmentSteps.findIndex((step) => allowed.includes(step.id))
  if (index < 0) throw new Error('B 段没有允许 rein.supplyArrival 的环节')
  expect(store.setSegmentStepIndex(index)).toBe(true)
}

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('批 F 切片 3：免费铁运候选（数据面 + 运行期 13.3c）', () => {
  it('★ 数据面：可卸载**城市**格（城市符号 ＋ 格内有铁路）＝工程库记的 9 格', () => {
    const store = newStore()
    const listed = store.freeRailCityHexes.map(
      (item) => `${item.hex.col}.${item.hex.row} ${item.name}`,
    )
    expect(listed).toEqual(DOCUMENTED_FREE_RAIL_CITIES)
    // 34.17 同是"Smolensk"却是**城格无铁路** ⇒ 按 13.3c 首句不是可卸货格，不得进清单
    expect(listed.some((text) => text.startsWith('34.17'))).toBe(false)
  })

  it('★ 运行期：候选＝城市格 ∩ 13.3c 可卸货格（铁路路径 + 三种阻断；控制不再参与）', () => {
    const store = newStore()
    armAxisRail(store, [])
    // 2026-11-12 铁路口径：铁路没有归属/控制/占领 ⇒ 空城同样是可卸货格
    expect(store.freeRailCityCandidates.map((item) => `${item.hex.col}.${item.hex.row}`)).toEqual([
      '2.2',
    ])
    // 候选恒是静态清单的子集（判据只有一处：rail-supply 的 13.3c）
    expect(store.detrainableHexes.map((item) => `${item.col}.${item.row}`)).toEqual(['2.2'])

    // 阻断②：2.2 被苏方单位占据 ⇒ 候选清空（不再看"城内有没有本方战斗单位"）
    const enemyRecord = unitChoices('soviet').find(
      (item) => item.isCombat === true && item.attackCapable === true,
    )
    if (enemyRecord === undefined) throw new Error('苏方单位库里没有战斗单位')
    store.units.push(
      toConsoleUnit({
        record: enemyRecord,
        instanceId: 'enemy-at-city',
        hex: CITY_HEX,
        side: 'soviet',
      }),
    )
    expect(store.freeRailCityCandidates).toEqual([])
  })

  it('★ 两侧都可用：换成苏方后候选改按苏方口径（宽轨 + 苏方图边源）重算', () => {
    const store = newStore()
    // 苏方：印刷轨距即宽轨（专规 1.2）⇒ 不需要换轨；把 9 座城市都摆上苏方战斗单位
    store.setScenarioId('1')
    const sovietSources =
      scenarios.scenarios.find((item) => item.id === '1')?.supplySources?.sovietLive ?? []
    expect(sovietSources.length).toBeGreaterThan(0)
    for (const text of sovietSources) {
      const [col, row] = text.split('.').map(Number)
      store.supplySourceDecls.push({
        id: `ssrc-${text}`,
        hex: hex(col!, row!),
        side: 'soviet',
        kind: 'edgeRail',
      })
    }
    const record = unitChoices('soviet').find(
      (item) => item.isCombat === true && item.attackCapable === true,
    )
    if (record === undefined) throw new Error('苏方单位库里没有战斗单位')
    const cities = store.freeRailCityHexes.map((item) => item.hex)
    cities.forEach((item, index) => {
      store.units.push(
        toConsoleUnit({ record, instanceId: `su-${index}`, hex: { ...item }, side: 'soviet' }),
      )
    })
    store.setActiveSide('soviet')
    expect(store.activeSide).toBe('soviet')

    const candidates = store.freeRailCityCandidates.map((item) => `${item.hex.col}.${item.hex.row}`)
    /*
     * 剧本 1 的苏方：9 座城市格里 8 座可免费铁运（**除 2.2 Bobruysk**）——
     * Bobruysk 在轴军推进方向上、铁路路径回不到苏方边缘源 ⇒ 13.3c 第三条不成立。
     * 这条与"轴方只有 2.2"正好相反，两侧都不是空集 ⇒ 功能对双方都可用。
     */
    expect(candidates).toEqual([
      '15.10',
      '18.18',
      '19.27',
      '19.28',
      '34.18',
      '38.5',
      '56.20',
      '60.34',
    ])
    // 至少有一处（宽轨图上铁路 + 苏方边缘源 ⇒ 城格可卸货）；且候选恒是 9 座城市格的子集
    expect(candidates.length).toBeGreaterThan(0)
    const cityKeys = new Set(cities.map((item) => `${item.col}.${item.row}`))
    for (const key of candidates) expect(cityKeys.has(key)).toBe(true)
  })

  it('★ 落账：1 SP 进城市格（免费）、余额进图边补给源格；落完即清空、再点一次无事可做', () => {
    const store = newStore()
    armAxisRail(store)
    enterArrivalStep(store)

    store.supplyArrivalSp = 7
    store.toggleFreeRailPick(CITY_HEX)
    store.pickFreeRailEdgeHex(hex(1, 3))
    expect(store.freeRailError).toBe(null)
    expect(store.freeRailPlan?.freeSp).toBe(1)
    expect(store.freeRailPlan?.edgeSp).toBe(6)
    expect(store.freeRailPlan?.railCapUsed).toBe(0)

    expect(store.applySupplyArrivalsNow()).toBe(true)
    const dumps = store.spDumps.map((dump) => `${dump.hex.col}.${dump.hex.row}:${dump.sp}`)
    expect(dumps).toContain('2.2:1')
    expect(dumps).toContain('1.3:6')
    expect(store.spDumps.reduce((sum, dump) => sum + dump.sp, 0)).toBe(7)
    expect(store.log.some((entry) => (entry.text ?? '').includes('免费铁运'))).toBe(true)
    // 13.3b：免费铁运**不扣**铁路运量（运量账本一动不动）
    expect(store.railCapUsedBy('axis')).toBe(0)
    // 落账后清空：勾选与 SP 数都归零，再点一次没有可落的 SP
    expect(store.freeRailPicked).toEqual([])
    expect(store.supplyArrivalSp).toBe(0)
    expect(store.applySupplyArrivalsNow()).toBe(false)
  })

  it('★ 闸门：C 移动段拒绝（到货 SP 落位属 B 段）', () => {
    const store = newStore()
    armAxisRail(store)
    enterArrivalStep(store)
    store.supplyArrivalSp = 2
    store.toggleFreeRailPick(CITY_HEX)

    store.setPhase('movement')
    expect(store.applySupplyArrivalsNow()).toBe(false)
    expect(store.actionRefusal).toMatchObject({ key: 'rein.supplyArrival' })
    expect(store.spDumps).toEqual([])
  })

  it('★ 拒绝面走引擎：勾了非候选格（未控制的城市格）即拒并给 13.3c', () => {
    const store = newStore()
    armAxisRail(store)
    enterArrivalStep(store)
    store.supplyArrivalSp = 3
    // 60.34（Rzhev）在静态清单里，但此刻不受控、铁路也不通 ⇒ 不是候选
    store.toggleFreeRailPick(hex(60, 34))
    expect(store.freeRailPlan).toBe(null)
    expect(store.freeRailError?.rule).toBe('13.3c')
    expect(store.applySupplyArrivalsNow()).toBe(false)
    expect(store.spDumps).toEqual([])
  })

  it('★ 拆出份走地图选格（用户 2026-11-30 第二口径）：选一份点数 → 点高亮的图边源格即落', () => {
    const store = newStore()
    armAxisRail(store)
    enterArrivalStep(store)

    store.supplyArrivalSp = 4
    store.toggleFreeRailPick(CITY_HEX)
    store.pickFreeRailEdgeHex(hex(1, 3))
    // 预算＝4 − 城市格 1 = 3；候选排除主落点 1.3 与（此刻还没有的）已拆出份
    expect(store.freeRailEdgeSplitPickable(2)).toContainEqual(hex(8, 0))
    expect(store.freeRailEdgeSplitPickable(2)).not.toContainEqual(hex(1, 3))
    expect(store.freeRailEdgeSplitPickable(4)).toEqual([]) // 预算不够 4 点

    // 点「2 SP」⇒ 进待点态（高亮候选由 store 给），点格即落这一份
    expect(store.beginFreeRailEdgeSplitPickNow(2)).toBe(true)
    expect(store.hexPickView?.candidates).toContainEqual(hex(8, 0))
    expect(store.pickHexFor(hex(8, 0))).toBe(true)
    expect(store.hexPickView).toBe(null)
    expect(
      store.freeRailEdgeSplit.map((item) => `${item.hex.col}.${item.hex.row}:${item.sp}`),
    ).toEqual(['8.0:2'])
    expect(
      store.freeRailPlan?.placements.map((item) => `${item.hex.col}.${item.hex.row}:${item.sp}`),
    ).toEqual(['2.2:1', '1.3:1', '8.0:2'])

    // 余量只剩 1 ⇒ 再选「2 SP」不进待点态（不可用项不出现），1 SP 还能点
    expect(store.beginFreeRailEdgeSplitPickNow(2)).toBe(false)
    expect(store.hexPickView).toBe(null)
    expect(store.beginFreeRailEdgeSplitPickNow(1)).toBe(true)
    // ★ 同一格再点一次 ⇒ 该格累加（用户 2026-11-30；原文对图边源格没有每格上限）
    expect(store.pickHexFor(hex(8, 0))).toBe(true)
    expect(
      store.freeRailEdgeSplit.map((item) => `${item.hex.col}.${item.hex.row}:${item.sp}`),
    ).toEqual(['8.0:3'])
    expect(store.applySupplyArrivalsNow()).toBe(true)
    expect(store.spDumps.map((dump) => `${dump.hex.col}.${dump.hex.row}:${dump.sp}`)).toEqual([
      '2.2:1',
      '8.0:3',
    ])
  })

  it('★ 余额可拆成多处（用户 2026-11-30）：主落点拿剩余，拆出份各落各格；单机/联机同一路径', () => {
    const store = newStore()
    armAxisRail(store)
    enterArrivalStep(store)

    store.supplyArrivalSp = 5
    expect(store.supplyTableUnplaced).toBe(5)
    store.toggleFreeRailPick(CITY_HEX)
    store.pickFreeRailEdgeHex(hex(1, 3))
    expect(store.freeRailEdgeSplit).toEqual([])
    // 有主落点后余额默认全落那里 ⇒ 未落数归零（拆出份只改分配、不改总数）
    expect(store.supplyTableUnplaced).toBe(0)

    // 拆 2 SP 到 8.0（另一处图边源格），主落点 1.3 只拿剩余 2
    store.setFreeRailEdgeSplitSp(hex(8, 0), 2)
    expect(store.freeRailEdgeSplitSp).toBe(2)
    expect(
      store.freeRailEdgeSplit.map((item) => `${item.hex.col}.${item.hex.row}:${item.sp}`),
    ).toEqual(['8.0:2'])
    expect(store.freeRailPlan?.edgeSp).toBe(4)
    expect(store.supplyTableUnplaced).toBe(0)
    expect(
      store.freeRailPlan?.placements.map((item) => `${item.hex.col}.${item.hex.row}:${item.sp}`),
    ).toEqual(['2.2:1', '1.3:2', '8.0:2'])

    // 拆分合计超过余额 ⇒ 写入端就截到上限（预算＝到货 5 − 城市格 1 − 其它份 0 ⇒ 4）
    store.setFreeRailEdgeSplitSp(hex(8, 0), 5)
    expect(store.freeRailEdgeSplitSp).toBe(4)
    expect(store.freeRailError).toBe(null)
    expect(
      store.freeRailPlan?.placements.map((item) => `${item.hex.col}.${item.hex.row}:${item.sp}`),
    ).toEqual(['2.2:1', '8.0:4'])

    // 改回 2 ⇒ 落账：三处各一条、总额 5
    store.setFreeRailEdgeSplitSp(hex(8, 0), 2)
    expect(store.applySupplyArrivalsNow()).toBe(true)
    const dumps = store.spDumps.map((dump) => `${dump.hex.col}.${dump.hex.row}:${dump.sp}`)
    expect(dumps).toEqual(['2.2:1', '1.3:2', '8.0:2'])
    expect(store.spDumps.reduce((sum, dump) => sum + dump.sp, 0)).toBe(5)
    // 落完清空：拆出份一并归零（下一轮掷骰不继承上一轮的拆分）
    expect(store.freeRailEdgeSplit).toEqual([])
    expect(store.freeRailEdgeHex).toBe(null)
  })

  it('★ 写入端闸（2026-11-30 复盘 P2）：余量落完/与主落点同格时不建拆出份，不把整笔落账卡死', () => {
    const store = newStore()
    armAxisRail(store)
    enterArrivalStep(store)

    // 到货 1 SP 全落城市格 ⇒ 余额 0：此时点「+ 拆到」不得写出拆出份（否则引擎整笔拒）
    store.supplyArrivalSp = 1
    store.toggleFreeRailPick(CITY_HEX)
    store.setFreeRailEdgeSplitSp(hex(8, 0), 1)
    expect(store.freeRailEdgeSplit).toEqual([])
    expect(store.freeRailError).toBe(null)
    expect(store.applySupplyArrivalsNow()).toBe(true)

    // 有余额时把主落点移到已拆出的格 ⇒ 那一份被收掉（同一格不许既是主落点又是拆出份）
    store.supplyArrivalSp = 4
    store.toggleFreeRailPick(CITY_HEX)
    store.pickFreeRailEdgeHex(hex(1, 3))
    store.setFreeRailEdgeSplitSp(hex(8, 0), 2)
    store.pickFreeRailEdgeHex(hex(8, 0))
    expect(store.freeRailEdgeSplit).toEqual([])
    expect(store.freeRailEdgeHex).toEqual(hex(8, 0))
    expect(store.freeRailError).toBe(null)
    expect(
      store.freeRailPlan?.placements.map((item) => `${item.hex.col}.${item.hex.row}:${item.sp}`),
    ).toEqual(['2.2:1', '8.0:3'])
  })

  it('★ 拆出份进存档（盘面 v12）：存档→读档后拆分与主落点都还在', () => {
    const store = newStore()
    armAxisRail(store)
    enterArrivalStep(store)
    store.supplyArrivalSp = 5
    store.toggleFreeRailPick(CITY_HEX)
    store.pickFreeRailEdgeHex(hex(1, 3))
    store.setFreeRailEdgeSplitSp(hex(8, 0), 2)

    const snapshot = store.snapshotBoard()
    const other = newStore()
    other.restoreBoard(snapshot, true)
    expect(other.freeRailPicked).toEqual([CITY_HEX])
    expect(other.freeRailEdgeHex).toEqual(hex(1, 3))
    expect(
      other.freeRailEdgeSplit.map((item) => `${item.hex.col}.${item.hex.row}:${item.sp}`),
    ).toEqual(['8.0:2'])
    // 读回来仍是可落账的同一状态（不因存档把拆分丢掉而"余量全挤回主格"）
    expect(
      other.freeRailPlan?.placements.map((item) => `${item.hex.col}.${item.hex.row}:${item.sp}`),
    ).toEqual(['2.2:1', '1.3:2', '8.0:2'])
  })
})

describe('批 F 切片 3：3.6 补给列车（2 SP，任一可卸货格，不用 Rail Cap）', () => {
  /** 进 B 段里允许「补给列车落点」的环节（闸门表反查，不写死序号） */
  function enterSupplyTrainStep(store: ReturnType<typeof newStore>): void {
    store.setPhase('reinforcement')
    const allowed = actionGateOf('rein.supplyTrain')
      .where.filter((item) => item.phase === store.phase)
      .map((item) => item.segment)
    const index = store.playerSegmentSteps.findIndex((step) => allowed.includes(step.id))
    if (index < 0) throw new Error('B 段没有允许 rein.supplyTrain 的环节')
    expect(store.setSegmentStepIndex(index)).toBe(true)
  }

  function rollSupplyTrain(store: ReturnType<typeof newStore>): void {
    store.setTurn(4)
    expect(store.date).toBe('1941-07-19')
    // 3.6 事件表：2 骰 5–9 ⇒ Supply Train（`arrivals-axis.json → randomEvents.table`）
    store.variableReplInputs.autoRoll = false
    store.variableReplInputs.supplyDice = 8
    store.variableReplInputs.replDice = 7
    store.variableReplInputs.randomEventDice = 7
    expect(store.rollVariableReplNow()).toBe(true)
    expect(store.lastVariableRepl?.randomEvent?.kind).toBe('supplyTrain')
    expect(store.supplyTrainSp).toBe(2)
  }

  it('★ 掷出 Supply Train ⇒ 点可卸货格落 2 SP（独立环节）；与免费铁运同格合并成一条', () => {
    const store = newStore()
    armAxisRail(store)
    rollSupplyTrain(store)

    // 用户 2026-11-11 口径：不做列车算子，高亮全部可卸货铁路格，点一格即落 2 SP
    expect(store.supplyTrainPending).toBe(true)
    expect(store.supplyTrainPlacementHexes.map((item) => `${item.col}.${item.row}`)).toContain(
      '2.2',
    )
    enterSupplyTrainStep(store)
    expect(store.placeSupplyTrainSpNow(CITY_HEX)).toBe(true)
    expect(store.spDumps.filter((dump) => dump.hex.col === 2 && dump.hex.row === 2)[0]?.sp).toBe(2)
    // 幂等：同一回合/段/方只落一次
    expect(store.supplyTrainPending).toBe(false)
    expect(store.placeSupplyTrainSpNow(CITY_HEX)).toBe(false)

    // 裁定 2 后 1.6b 的 SP 不再自动进落账池；此处按 2.1 手填回原值，继续验免费铁运与列车合并
    store.supplyArrivalSp = store.lastVariableRepl!.sp
    enterArrivalStep(store)
    store.toggleFreeRailPick(CITY_HEX)
    store.pickFreeRailEdgeHex(hex(1, 3))
    expect(store.applySupplyArrivalsNow()).toBe(true)

    // 2.2：补给列车 2 SP ＋ 免费铁运 1 SP ⇒ **同格合并成一条**（3 SP）
    const atCity = store.spDumps.filter((dump) => dump.hex.col === 2 && dump.hex.row === 2)
    expect(atCity).toHaveLength(1)
    expect(atCity[0]?.sp).toBe(3)
    const atEdge = store.spDumps.filter((dump) => dump.hex.col === 1 && dump.hex.row === 3)
    expect(atEdge).toHaveLength(1)
    expect(atEdge[0]?.sp).toBe(store.lastFreeRailPlan?.edgeSp ?? 0)
    expect(store.railCapUsedBy('axis')).toBe(0)
  })

  it('★ 非可卸货格 ⇒ 拒；未落列车不挡补给表落账（两条账分开）', () => {
    const store = newStore()
    armAxisRail(store)
    rollSupplyTrain(store)
    enterSupplyTrainStep(store)

    // 60.34 此刻不受控 / 铁路不通 ⇒ 不是 13.3c 可卸货格
    expect(store.placeSupplyTrainSpNow(hex(60, 34))).toBe(false)
    expect(store.spDumps).toEqual([])
    // 没落列车不影响补给表自己的落账
    enterArrivalStep(store)
    store.supplyArrivalSp = 1
    store.toggleFreeRailPick(CITY_HEX)
    expect(store.applySupplyArrivalsNow()).toBe(true)
    expect(store.spDumps.reduce((sum, dump) => sum + dump.sp, 0)).toBe(1)
  })
})
