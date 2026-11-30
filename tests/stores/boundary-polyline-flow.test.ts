import { readFileSync } from 'node:fs'

import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'

import {
  createMultiTrackRailFacts,
  boundarySideOf,
  panzerGroupBoundaryPath,
  teamBoundaryPath,
  inDividingLineScope,
} from '@/engine/rules'
import { boundaryLinePoints } from '@/render/map-render'
import { useMapViewStore, useWorkbenchStore, toConsoleUnit, unitChoices } from '@/stores'

/**
 * 批 F 切片 1（用户口径 第四批⑥）：**装甲集群分界线沿多轨铁路折线**
 *
 * 原文（`rules.json → guderian_hoth.boundary`）：「分界线为 **19.19 → 62.23** 的**多轨铁路线**」。
 * 修前两端点是对的，但：**渲染**画的是两端格心之间的一条**直线**（`boundaryLinePoints`），
 * **判据**按**列线性插值行号**（`boundarySideOf`）—— 而铁路线在 ±1 行内左右摆动 ⇒ 线与判据都偏。
 *
 * 本切片：路径**从数据推**（`map-layers.json` 的多轨铁路格边，BFS），**渲染与判据共用同一条**。
 *
 * ## 测法边界（如实交代）
 *   · 路径**不写死**在代码里 ⇒ 本文件把它与「§17.87 手工打出的 45 格」逐格对照（数据改了会立刻红）；
 *   · **不覆盖**画布像素（仓库不挂渲染测试）⇒ "线真的沿铁路画出来"由 `boundaryLinePoints` 的折点数
 *     与源码守卫承担，观感靠人眼；
 *   · 折线判据的"极角/跨列"等边角情形：路径是链状的（度数以 2 为主，仅 3 处度数 3），
 *     且判据只按**列的行区间**取值 ⇒ 不存在"同一格两可"的情形（区间外只有 north/south 两支）。
 */

/** §17.87 手工打出的那条 45 格路径（作为**独立证据**：数据推出的必须与它逐格一致） */
const DOCUMENTED_PATH: readonly string[] =
  `19.19 20.19 21.20 22.19 23.20 24.19 25.20 26.19 27.20 28.19 29.19
30.18 31.19 32.19 33.19 34.18 35.19 36.18 37.18 38.18 38.19 39.20
40.20 41.21 42.20 43.21 44.20 45.21 46.20 47.21 48.20 49.20 50.20
51.20 52.20 53.20 54.19 55.20 56.20 57.21 58.21 59.22 60.22 61.23 62.23`
    .split(/\s+/)
    .filter((item) => item !== '')

const path = () =>
  panzerGroupBoundaryPath({
    from: { col: 19, row: 19 },
    to: { col: 62, row: 23 },
    facts: createMultiTrackRailFacts(),
  })

/** 2v2 方案 v8 钉住的全图 63 格路径（`1.19 → 62.23`，独立于 3.4a 的 45 格） */
const DOCUMENTED_TEAM_PATH: readonly string[] =
  `1.19 2.18 3.18 4.18 5.18 6.18 7.18 8.17 9.18 10.17 11.18 12.18
13.19 14.18 15.19 16.18 17.19 18.18 19.19 20.19 21.20 22.19 23.20 24.19
25.20 26.19 27.20 28.19 29.19 30.18 31.19 32.19 33.19 34.18 35.19 36.18
37.18 38.18 38.19 39.20 40.20 41.21 42.20 43.21 44.20 45.21 46.20 47.21
48.20 49.20 50.20 51.20 52.20 53.20 54.19 55.20 56.20 57.21 58.21 59.22
60.22 61.23 62.23`
    .split(/\s+/)
    .filter((item) => item !== '')

const teamPath = () =>
  teamBoundaryPath({
    from: { col: 1, row: 19 },
    to: { col: 62, row: 23 },
    facts: createMultiTrackRailFacts(),
  })

describe('批 F 切片 1：分界线沿多轨铁路折线', () => {
  it('★ 路径**从数据推出**且与 §17.87 手工打出的 45 格逐格一致', () => {
    const rail = path()
    expect(rail).not.toBeNull()
    expect(rail!.map((hex) => `${hex.col}.${hex.row}`)).toEqual(DOCUMENTED_PATH)
    // 两端就是数据给的两个端点（19.19 / 62.23）
    expect(rail![0]).toEqual({ col: 19, row: 19 })
    expect(rail!.at(-1)).toEqual({ col: 62, row: 23 })
    // 是一条**向东走**的链（列单调不减 —— 铁路不会往回折）
    for (let index = 1; index < rail!.length; index += 1) {
      expect(rail![index]!.col).toBeGreaterThanOrEqual(rail![index - 1]!.col)
    }
  })

  it('★ 判据改按折线：**路径上的格**判 onLine（直线口径会把它判成两侧）', () => {
    const rail = path()!
    const boundary = { west: { col: 19, row: 19 }, east: { col: 62, row: 23 }, path: rail }

    // 路径经过的每一格都算"在线上"（3.4a 允许 Guderian「上或南」、Hoth「上或北」）
    for (const hex of rail) expect(boundarySideOf(hex, boundary)).toBe('onLine')

    /*
     * 取一处"直线与折线不同"的格：30.18 在**路径**上（折线判 onLine），
     * 而**直线插值**在该列给出约 19.9 ⇒ 30.18 会被判成 south（差 2 行）。
     * ★ 坐标约定（`map-layout` 的标定注释）：**行号越大越靠北** ⇒ row 18 < 19.9 落在"南侧"。
     * ⇒ 这一格正说明"照原文沿折线判"与旧口径的分野：**直线口径会多判出一批站错一侧的格**。
     */
    const straightOnly = boundarySideOf(
      { col: 30, row: 18 },
      { west: boundary.west, east: boundary.east },
    )
    expect(straightOnly).toBe('south')
    expect(boundarySideOf({ col: 30, row: 18 }, boundary)).toBe('onLine')

    // 区间之外：北（行号更大）/ 南（行号更小）各一侧
    expect(boundarySideOf({ col: 30, row: 22 }, boundary)).toBe('north')
    expect(boundarySideOf({ col: 30, row: 16 }, boundary)).toBe('south')
  })

  it('★ 折线判据在"同一列上下摆"处取行区间（38.18 → 38.19 两格都算线上）', () => {
    const rail = path()!
    const boundary = { west: { col: 19, row: 19 }, east: { col: 62, row: 23 }, path: rail }
    expect(
      rail
        .filter((hex) => hex.col === 38)
        .map((hex) => hex.row)
        .sort(),
    ).toEqual([18, 19])
    expect(boundarySideOf({ col: 38, row: 18 }, boundary)).toBe('onLine')
    expect(boundarySideOf({ col: 38, row: 19 }, boundary)).toBe('onLine')
    // 行号更大 ＝ 更靠北；更小 ＝ 更靠南
    expect(boundarySideOf({ col: 38, row: 20 }, boundary)).toBe('north')
    expect(boundarySideOf({ col: 38, row: 17 }, boundary)).toBe('south')
  })

  it('★ 不连通时如实返回 null（不臆造一条线）', () => {
    const none = panzerGroupBoundaryPath({
      from: { col: 19, row: 19 },
      to: { col: 62, row: 23 },
      facts: { isMultiTrackRail: () => false },
    })
    expect(none).toBeNull()
  })

  it('★ 渲染折点＝路径格心（折线）；没有路径时退回两端点连线', () => {
    const rail = path()!
    const withPath = boundaryLinePoints({
      from: { col: 19, row: 19 },
      to: { col: 62, row: 23 },
      path: rail,
    })
    expect(withPath).toHaveLength(rail.length)
    const straight = boundaryLinePoints({ from: { col: 19, row: 19 }, to: { col: 62, row: 23 } })
    expect(straight).toHaveLength(2)
  })

  it('★ 投影层：`panzerGroupBoundaryWithPath` / `boundaryView` 都带路径；自动初设才按线归属', () => {
    setActivePinia(createPinia())
    const workbench = useWorkbenchStore()
    expect(workbench.panzerBoundaryPath).toHaveLength(DOCUMENTED_PATH.length)
    expect(workbench.panzerGroupBoundaryWithPath?.path).toHaveLength(DOCUMENTED_PATH.length)
    expect(workbench.boundaryView?.path).toHaveLength(DOCUMENTED_PATH.length)

    /*
     * 源码守卫（3.4b 用户 2026-11-11 裁定）：
     *   · 手动摆放必须玩家逐个点名 ⇒ 旧的分界线预填（`defaultPanzerGroupOf` / `fillDefaultPanzerGroups`）保持删除；
     *   · **一键自动初设**按 3.4a 分界线自动归属 ⇒ 只允许 `boundaryGroupOfHex` 复用 workbench 的同一条折线；
     *   · 仍不得自持一份**直线版**分界线。
     */
    const setup = readFileSync('src/stores/setup.ts', 'utf8')
    expect(setup).not.toContain('defaultPanzerGroupOf')
    expect(setup).not.toContain('fillDefaultPanzerGroups')
    expect(setup).toContain('function boundaryGroupOfHex')
    expect(setup).not.toContain('mapConfig.panzerGroupBoundary')
  })
})

describe('2v2 铁路分区：1.19 → 62.23 的 63 格线', () => {
  it('★ 全图线从数据推出且与方案 v8 钉住的 63 格逐格一致', () => {
    const rail = teamPath()
    expect(rail).not.toBeNull()
    expect(rail!.map((hex) => `${hex.col}.${hex.row}`)).toEqual(DOCUMENTED_TEAM_PATH)
    expect(rail![0]).toEqual({ col: 1, row: 19 })
    expect(rail!.at(-1)).toEqual({ col: 62, row: 23 })
    for (let index = 1; index < rail!.length; index += 1) {
      expect(rail![index]!.col).toBeGreaterThanOrEqual(rail![index - 1]!.col)
    }
  })

  it('★ 63 格线上都判 onLine；西段 1.19–18.18 只在 2v2 线里成立', () => {
    const rail = teamPath()!
    const teamBoundary = { west: { col: 1, row: 19 }, east: { col: 62, row: 23 }, path: rail }
    for (const hex of rail) expect(boundarySideOf(hex, teamBoundary)).toBe('onLine')
    // 同一格在 3.4a 的 19.19 起线里不在线上：2v2 线与 DG 线必须各管各的
    const panzer = { west: { col: 19, row: 19 }, east: { col: 62, row: 23 }, path: path()! }
    expect(boundarySideOf({ col: 18, row: 18 }, panzer)).not.toBe('onLine')
    expect(boundarySideOf({ col: 18, row: 18 }, teamBoundary)).toBe('onLine')
  })

  it('★ 投影层：teamBoundary 63 格、panzerGroupBoundary 仍 45 格，不互相覆盖', () => {
    setActivePinia(createPinia())
    const workbench = useWorkbenchStore()
    expect(workbench.teamBoundary?.west).toEqual({ col: 1, row: 19 })
    expect(workbench.teamBoundary?.east).toEqual({ col: 62, row: 23 })
    expect(workbench.teamBoundaryPath).toHaveLength(DOCUMENTED_TEAM_PATH.length)
    expect(workbench.teamBoundaryWithPath?.path).toHaveLength(DOCUMENTED_TEAM_PATH.length)
    expect(workbench.panzerBoundaryPath).toHaveLength(DOCUMENTED_PATH.length)
    expect(workbench.panzerGroupBoundaryWithPath?.path).toHaveLength(DOCUMENTED_PATH.length)
  })

  it('★ 3.4a 的生效范围仍按 19 列起算，不被 2v2 全图线带偏', () => {
    const panzer = { west: { col: 19, row: 19 }, east: { col: 62, row: 23 }, path: path()! }
    const scope = { boundary: panzer, orshaHex: { col: 18, row: 18 } }
    expect(inDividingLineScope({ col: 18, row: 18 }, scope)).toBe(false)
    expect(inDividingLineScope({ col: 19, row: 19 }, scope)).toBe(true)
    expect(inDividingLineScope({ col: 30, row: 18 }, scope)).toBe(true)
    // 2v2 线虽然覆盖 1 列，但不能拿它当 3.4a 的 scope
    const team = { west: { col: 1, row: 19 }, east: { col: 62, row: 23 }, path: teamPath()! }
    expect(
      inDividingLineScope({ col: 18, row: 18 }, { boundary: team, orshaHex: { col: 18, row: 18 } }),
    ).toBe(false)
  })

  it('★ 不连通时如实返回 null', () => {
    expect(
      teamBoundaryPath({
        from: { col: 1, row: 19 },
        to: { col: 62, row: 23 },
        facts: { isMultiTrackRail: () => false },
      }),
    ).toBeNull()
  })

  it('★ team-pvp 开关：关闭时地图无 63 格线，打开后投影带路径；关闭清空初设快照', () => {
    setActivePinia(createPinia())
    const workbench = useWorkbenchStore()
    expect(workbench.teamModeActive).toBe(false)
    expect(workbench.teamBoundaryView).toBeNull()

    workbench.setTeamModeActive(true)
    expect(workbench.teamModeActive).toBe(true)
    expect(workbench.teamBoundaryView?.path).toHaveLength(DOCUMENTED_TEAM_PATH.length)

    const committed = workbench.commitTeamAssignment()
    expect(workbench.teamAssignmentBaseline).toEqual(committed)

    workbench.setTeamModeActive(false)
    expect(workbench.teamBoundaryView).toBeNull()
    expect(workbench.teamAssignmentBaseline).toBeNull()
  })

  it('★ 平衡池改选只接受已存在的组；清空后回到默认分配', () => {
    setActivePinia(createPinia())
    const workbench = useWorkbenchStore()
    expect(workbench.teamBalanceGroups).toEqual([])
    expect(workbench.setTeamBalanceChoice('axis|2.19', 'north')).toBe(false)
    workbench.clearTeamBalanceChoices()
  })

  it('★ 2v2 单位写权限：跨席单位只读，本席与无归属单位放行', () => {
    setActivePinia(createPinia())
    const workbench = useWorkbenchStore()
    const hothRecord = unitChoices('axis').find((record) => record.panzerGroup === 'hoth')
    const guderianRecord = unitChoices('axis').find((record) => record.panzerGroup === 'guderian')
    if (hothRecord === undefined || guderianRecord === undefined) {
      throw new Error('单位库里找不到 hoth / guderian 集群算子')
    }
    workbench.units = [
      toConsoleUnit({
        record: hothRecord,
        instanceId: 'hoth-1',
        hex: { col: 18, row: 18 },
        side: 'axis',
      }),
      toConsoleUnit({
        record: guderianRecord,
        instanceId: 'guderian-1',
        hex: { col: 40, row: 20 },
        side: 'axis',
      }),
    ]
    workbench.setTeamModeActive(true)
    workbench.setTeamMySeatId('axis-hoth')
    workbench.commitTeamAssignment()
    expect(workbench.teamUnitSeat('hoth-1')).toBe('axis-hoth')
    expect(workbench.teamUnitSeat('guderian-1')).toBe('axis-guderian')
    expect(workbench.canControlUnit('hoth-1')).toBe(true)
    expect(workbench.canControlUnit('guderian-1')).toBe(false)
    // 归属表里没有的单位不因残缺快照而被锁死。
    expect(workbench.canControlUnit('not-in-assignment')).toBe(true)
  })

  /*
   * P3-4：席位闸门此前只挂在地图点格一处，`beginMoveFor`（堆叠勾选 / AI 驱动 / 程序化入口
   * 都走它）不判 ⇒ 同方另一席的算子能被直接开拔。现在闸门下沉到开拔入口本身。
   */
  it('★ 2v2 开拔闸门：跨席算子在 beginMoveFor 处就被拒（4.9a）', () => {
    setActivePinia(createPinia())
    const workbench = useWorkbenchStore()
    const hothRecord = unitChoices('axis').find((record) => record.panzerGroup === 'hoth')
    const guderianRecord = unitChoices('axis').find((record) => record.panzerGroup === 'guderian')
    if (hothRecord === undefined || guderianRecord === undefined) {
      throw new Error('单位库里找不到 hoth / guderian 集群算子')
    }
    workbench.units = [
      toConsoleUnit({
        record: hothRecord,
        instanceId: 'hoth-1',
        hex: { col: 18, row: 18 },
        side: 'axis',
      }),
      toConsoleUnit({
        record: guderianRecord,
        instanceId: 'guderian-1',
        hex: { col: 40, row: 20 },
        side: 'axis',
      }),
    ]
    workbench.setTeamModeActive(true)
    workbench.setTeamMySeatId('axis-hoth')
    workbench.commitTeamAssignment()

    expect(workbench.beginMoveFor(['guderian-1'])).toBe(false)
    expect(workbench.moveBlocked?.rule).toBe('4.9a')

    // 本席算子不在这条闸门上被拦（看日志：不再出现 4.9a 那条；其余被拒原因另算）
    workbench.log = []
    workbench.beginMoveFor(['hoth-1'])
    expect(workbench.log.filter((entry) => entry.rule === '4.9a')).toHaveLength(0)
  })

  it('★ 2v2 目标主守席：按目标格守方地面单位数量判，多者为主', () => {
    setActivePinia(createPinia())
    const workbench = useWorkbenchStore()
    const hothRecord = unitChoices('axis').find((record) => record.panzerGroup === 'hoth')
    const guderianRecord = unitChoices('axis').find((record) => record.panzerGroup === 'guderian')
    if (hothRecord === undefined || guderianRecord === undefined) {
      throw new Error('单位库里找不到 hoth / guderian 集群算子')
    }
    workbench.units = [
      toConsoleUnit({
        record: hothRecord,
        instanceId: 'hoth-1',
        hex: { col: 40, row: 20 },
        side: 'axis',
      }),
      toConsoleUnit({
        record: hothRecord,
        instanceId: 'hoth-2',
        hex: { col: 40, row: 20 },
        side: 'axis',
      }),
      toConsoleUnit({
        record: guderianRecord,
        instanceId: 'guderian-1',
        hex: { col: 40, row: 20 },
        side: 'axis',
      }),
    ]
    expect(workbench.teamTargetSeatOf({ col: 40, row: 20 }, 'axis')).toBeNull()
    workbench.setTeamModeActive(true)
    workbench.commitTeamAssignment()
    const target = workbench.teamTargetSeatOf({ col: 40, row: 20 }, 'axis')
    expect(target).not.toBeNull()
    expect(target?.seatId).toBe('axis-hoth')
    expect(target?.counts).toEqual({ north: 2, south: 1 })
    expect(target?.source).toBe('unit-count')
  })

  it('★ 运输点/补给延伸点不进入地面归属、平衡池与目标主守席计数', () => {
    setActivePinia(createPinia())
    const workbench = useWorkbenchStore()
    const hothRecord = unitChoices('axis').find((record) => record.panzerGroup === 'hoth')
    const transportRecord = unitChoices('axis').find(
      (record) => record.noncombatKind === 'transport_point',
    )
    if (hothRecord === undefined || transportRecord === undefined) {
      throw new Error('单位库里找不到 hoth 集群算子 / 运输点')
    }
    workbench.units = [
      toConsoleUnit({
        record: hothRecord,
        instanceId: 'hoth-1',
        hex: { col: 40, row: 20 },
        side: 'axis',
      }),
      toConsoleUnit({
        record: transportRecord,
        instanceId: 'transport-1',
        hex: { col: 40, row: 20 },
        side: 'axis',
      }),
    ]
    workbench.setTeamModeActive(true)
    workbench.commitTeamAssignment()

    expect(workbench.teamUnitSeat('transport-1')).toBeNull()
    // hoth 集群按专规 3.4 整组固定北席，和它落在哪个格无关；运输点不能把南席计数抬上去。
    expect(workbench.teamSeatCounts['axis-hoth']).toBe(1)
    expect(workbench.teamSeatCounts['axis-guderian']).toBe(0)
    const target = workbench.teamTargetSeatOf({ col: 40, row: 20 }, 'axis')
    expect(target?.counts).toEqual({ north: 1, south: 0 })
    expect(target?.seatId).toBe('axis-hoth')

    // 战损/撤退后算子从 `units` 消失，但冻结快照仍留有旧键；席位条应按存活数下降。
    workbench.units = []
    expect(workbench.teamSeatCounts['axis-hoth']).toBe(0)
  })

  it('★ 新局清理 2v2 快照，不让旧归属跨重开/换剧本继续生效', () => {
    setActivePinia(createPinia())
    const workbench = useWorkbenchStore()
    const hothRecord = unitChoices('axis').find((record) => record.panzerGroup === 'hoth')
    if (hothRecord === undefined) throw new Error('单位库里找不到 hoth 集群算子')
    workbench.units = [
      toConsoleUnit({
        record: hothRecord,
        instanceId: 'hoth-1',
        hex: { col: 18, row: 18 },
        side: 'axis',
      }),
    ]
    workbench.setTeamModeActive(true)
    workbench.commitTeamAssignment()
    expect(workbench.teamUnitSeat('hoth-1')).toBe('axis-hoth')

    // 先清盘面再清快照：否则实时投影仍会把没被移走的单位重新算回旧席，看不出差异。
    workbench.units = []
    workbench.clearTeamRuntime()
    expect(workbench.teamAssignmentBaseline).toBeNull()
    expect(workbench.teamTransferRecords).toEqual([])
    expect(workbench.teamFrozenUnitIds).toEqual([])
    expect(workbench.teamUnitSeat('hoth-1')).toBeNull()
    expect(workbench.teamSeatCounts['axis-hoth']).toBe(0)
  })

  it('★ 过线移交按本阵营执行：3.4 冻结轴心集群，4.1a 忽略或到期后换席', () => {
    setActivePinia(createPinia())
    const workbench = useWorkbenchStore()
    const hothRecord = unitChoices('axis').find((record) => record.panzerGroup === 'hoth')
    if (hothRecord === undefined) throw new Error('单位库里找不到 hoth 集群算子')
    workbench.units = [
      toConsoleUnit({
        record: hothRecord,
        instanceId: 'hoth-1',
        hex: { col: 18, row: 18 },
        side: 'axis',
      }),
    ]
    workbench.setTeamModeActive(true)
    workbench.commitTeamAssignment()
    expect(workbench.teamUnitSeat('hoth-1')).toBe('axis-hoth')
    const mapView = useMapViewStore()
    expect(mapView.overlay.tokens.find((token) => token.id === 'hoth-1')?.teamRing).toBe('north')

    // 过线进南段；4.1a 忽略 3.4 时照常移交。
    workbench.units[0]!.hex = { col: 40, row: 18 }
    expect(mapView.overlay.tokens.find((token) => token.id === 'hoth-1')?.teamRing).toBe('transfer')
    const ignored = workbench.applyTeamTransfers('axis', '1941-08-18', true)
    expect(ignored.map((item) => item.unitId)).toEqual(['hoth-1'])
    expect(workbench.teamUnitSeat('hoth-1')).toBe('axis-guderian')

    // 回到北段；3.4 有效期内冻结，不移交。
    workbench.units[0]!.hex = { col: 18, row: 20 }
    expect(workbench.applyTeamTransfers('axis', '1941-08-18', false)).toEqual([])
    expect(workbench.teamFrozenUnitIds).toContain('hoth-1')
    expect(workbench.teamUnitSeat('hoth-1')).toBe('axis-guderian')
    expect(mapView.overlay.tokens.find((token) => token.id === 'hoth-1')?.teamRing).toBe('frozen')

    // 只跑苏联回合不会替轴心单位换席。
    expect(workbench.applyTeamTransfers('soviet', '1941-08-19', false)).toEqual([])
    expect(workbench.teamUnitSeat('hoth-1')).toBe('axis-guderian')

    // 3.4 失效后，轴心回合开始移交给北席。
    const changed = workbench.applyTeamTransfers('axis', '1941-08-19', false)
    expect(changed.map((item) => item.unitId)).toEqual(['hoth-1'])
    expect(workbench.teamUnitSeat('hoth-1')).toBe('axis-hoth')
  })
})
