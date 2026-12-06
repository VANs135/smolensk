import { readFileSync } from 'node:fs'

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import type { ConsolePhase } from '@/stores'
import type { HexRef } from '@/data'
import {
  toConsoleUnit,
  unitChoices,
  useMapViewStore,
  useSetupStore,
  useWorkbenchStore,
} from '@/stores'

import { fighterRecord, placeAir } from '../flows/sop-harness'

/**
 * 用户 2026-10-25：**「不同环节每个单位\设施能做的事情不一样，比如移动环节点击补给站可以销毁，
 * 其它时候点击补给站都是单位指定消耗时有用，单点补给站能不能有操作得看规则书的规定」**
 *
 * 逐条对原文（`_ocs_v43_clean.txt`）：
 *   · **12.11a 销毁补给站**：「……这只能在**该玩家的移动、反应和进击阶段中的移动环节**进行」
 *     ⇒ 补给站"对它自己"的操作**只有销毁**，且只在 C/E/G 的**移动环节**。
 *   · **13.2f 装卸**（运输点）／**12.7c 转延补队或崩溃** ⇒ 移动环节。
 *   · **15.1 整备**：「在飞机整备阶段中，空军基地可整备一次」⇒ **A 段**。
 *   · **15.3 修建与改进**／**15.4 缩减**：「只能在**移动阶段**中」⇒ C 段。
 *   · **16.0b 工事修建与改进**：「只能在移动阶段中」⇒ C 段。
 *
 * 于是：A 段点补给站是"整备付款"、D 段点补给站是"选它当补给源"、F 段的战斗补给同理——
 * 那些都不是"对补给站操作" ⇒ 不该给操作入口；点开一个空的会话比不给更糟。
 */

const HEX: HexRef = { col: 36, row: 13 }

function stores() {
  setActivePinia(createPinia())
  useSetupStore().finished = true
  return { workbench: useWorkbenchStore(), mapView: useMapViewStore() }
}

function recordOfKind(kind: string) {
  const found = unitChoices('axis').find((record) => record.noncombatKind === kind)
  if (found === undefined) throw new Error(`单位库中没有 noncombatKind='${kind}' 的记录`)
  return found
}

function place(
  workbench: ReturnType<typeof stores>['workbench'],
  kind: string,
  instanceId: string,
): void {
  workbench.units.push(
    toConsoleUnit({ record: recordOfKind(kind), instanceId, hex: HEX, side: 'axis' }),
  )
}

/**
 * 13.2c（2026-12-07）：按**点数与型号**精确摆一枚运输点数
 *
 * 菜单里"合并 / 拆分"两项目前有事实前提（同格同型凑得出两枚、单枚 2 点以上才拆得开），
 * 故这里的用例不能沿用"库里第一条运输点记录"（那是 1 点，单项都做不了）。
 */
function placeTransport(
  workbench: ReturnType<typeof stores>['workbench'],
  size: number,
  kind: 'truck' | 'wagon',
  instanceId: string,
): void {
  const record = unitChoices('axis').find(
    (item) =>
      item.noncombatDetails?.transport === size &&
      (item.noncombatDetails?.transportKind ?? null) === kind,
  )
  if (record === undefined) throw new Error(`单位库中没有 ${kind} ${size} 点的运输点数`)
  workbench.units.push(toConsoleUnit({ record, instanceId, hex: HEX, side: 'axis' }))
}

/** 把操作台切到"某阶段的某个环节"（环节 id 由 SOP 表给，不在这里猜） */
function enter(
  workbench: ReturnType<typeof stores>['workbench'],
  phase: ConsolePhase,
  stepId: string,
): void {
  workbench.setPhase(phase)
  const index = workbench.playerSegmentSteps.findIndex((step) => step.id === stepId)
  expect(index, `本阶段没有 ${stepId} 环节`).toBeGreaterThanOrEqual(0)
  expect(workbench.setSegmentStepIndex(index)).toBe(true)
}

describe('设施 × 环节：能不能"对它操作"由规则书定', () => {
  let s: ReturnType<typeof stores>

  beforeEach(() => {
    s = stores()
  })

  it('★ C 段移动环节：补给站**有**操作（12.11a 销毁），进的是补给面板', () => {
    const { workbench, mapView } = s
    place(workbench, 'sp', 'sp-1')
    enter(workbench, 'movement', 'movement.modeAndMovement')
    expect(mapView.unitActionAvailableAt('sp-1')).toBe(true)
    expect(mapView.openUnitActionAt(HEX, 'sp-1')).toBe(true)
    expect(mapView.unitActionFamily).toBe('supply')
  })

  it('★ D 段补给：补给站**没有**操作（那里只是"选它当补给源"，不是对站操作）', () => {
    const { workbench, mapView } = s
    place(workbench, 'sp', 'sp-1')
    enter(workbench, 'supply', 'supply.check')
    expect(mapView.unitActionAvailableAt('sp-1')).toBe(false)
    expect(mapView.openUnitActionAt(HEX, 'sp-1')).toBe(false)
    expect(mapView.unitActionFamily).toBeNull()
  })

  it('★ A 段整备：补给站没有操作；空军基地也不再单开（整备走堆叠窗基地卡）', () => {
    const { workbench, mapView } = s
    place(workbench, 'sp', 'sp-1')
    place(workbench, 'air_base', 'base-1')
    // 15.1 要真能整备：格内有非激活机 + 能拖到 1T（12.3a）
    workbench.setAirActive(true)
    placeAir(workbench, fighterRecord('axis'), HEX, 'axis', 'air-a', 'inactive')
    workbench.spDumps.push({ id: 'd-base', hex: { ...HEX }, side: 'axis', sp: 1, t: 0 })
    enter(workbench, 'aircraftRefit', 'aircraftRefit.refit')
    expect(mapView.unitActionAvailableAt('sp-1')).toBe(false)
    expect(mapView.unitActionAvailableAt('base-1')).toBe(false)
    expect(mapView.openUnitActionAt(HEX, 'base-1')).toBe(false)
    expect(mapView.unitActionFamily).toBeNull()
  })

  it('★ C 段移动环节：基地 / 工事**设施本身**不再有操作（入口改挂执行单位，2026-11-26）', () => {
    const { workbench, mapView } = s
    place(workbench, 'air_base', 'base-1')
    place(workbench, 'hedgehog', 'hog-1')
    enter(workbench, 'movement', 'movement.modeAndMovement')
    expect(mapView.unitActionAvailableAt('base-1')).toBe(false)
    expect(mapView.unitActionAvailableAt('hog-1')).toBe(false)
  })

  it('★ C 段：工程项挂在**单位**右键——HQ 出「15.3 / 15.2A」与「16.0b/16.0c」各一项', () => {
    const { workbench, mapView } = s
    const hq = unitChoices('axis').find((record) => (record.specialized ?? []).includes('hq'))
    if (hq === undefined) throw new Error('单位库里没有 HQ（13.8a 的工程能力单位）')
    workbench.units.push(toConsoleUnit({ record: hq, instanceId: 'hq-1', hex: HEX, side: 'axis' }))
    enter(workbench, 'movement', 'movement.modeAndMovement')
    expect(mapView.openUnitContext(HEX, 'hq-1', { x: 0, y: 0 })).toBe(true)
    const keys = mapView.contextOptions.flatMap((option) =>
      option.actions.filter((action) => action.disabledReason === null).map((action) => action.key),
    )
    // 2026-11-26 用户口径「一个操作一个窗口」：不再合并成「修建 / 简易机场」两项
    expect(keys).toContain('move.construction.baseBuild')
    expect(keys).toContain('move.construction.airstripBuild')
    expect(keys).toContain('move.hedgehog.build')
    expect(keys).toContain('move.hedgehog.reduce')
    // 15.4 缩减不在这份菜单里：本局 HQ 周围没有可缩基地（有基地时另见下一条用例）
    const only = mapView.contextOptions
      .flatMap((option) => option.actions)
      .filter((action) => action.key.startsWith('move.construction.'))
      .map((action) => action.only)
    expect(only.every((item) => item === 'airstrip')).toBe(true)
  })

  it('★ C 段：HQ 2 格内有可缩基地 ⇒ 工程组出现「缩减 X 基地（15.4）」入口', () => {
    const { workbench, mapView } = s
    const hq = unitChoices('axis').find((record) => (record.specialized ?? []).includes('hq'))
    if (hq === undefined) throw new Error('单位库里没有 HQ（13.8a 的工程能力单位）')
    workbench.units.push(toConsoleUnit({ record: hq, instanceId: 'hq-1', hex: HEX, side: 'axis' }))
    const base = toConsoleUnit({
      record: recordOfKind('air_base'),
      instanceId: 'base-reduce',
      hex: { col: HEX.col + 1, row: HEX.row },
      side: 'axis',
    })
    base.noncombatLevel = 2
    workbench.units.push(base)
    enter(workbench, 'movement', 'movement.modeAndMovement')
    expect(mapView.openUnitContext(HEX, 'hq-1', { x: 0, y: 0 })).toBe(true)
    const keys = mapView.contextOptions
      .flatMap((option) => option.actions)
      .filter((action) => action.disabledReason === null)
      .map((action) => action.key)
    expect(keys).toContain(`air.baseReduce:${base.instanceId}`)
  })

  it('★ C 段：轴方战斗单位右键出「建造标记：桥 / 简易机场」两项（专规 3.5）', () => {
    const { workbench, mapView } = s
    const combat = unitChoices('axis').find((record) => record.isCombat === true)
    if (combat === undefined) throw new Error('单位库里没有轴方战斗单位')
    workbench.units.push(
      toConsoleUnit({ record: combat, instanceId: 'ax-combat', hex: HEX, side: 'axis' }),
    )
    enter(workbench, 'movement', 'movement.modeAndMovement')
    expect(mapView.openUnitContext(HEX, 'ax-combat', { x: 0, y: 0 })).toBe(true)
    const keys = mapView.contextOptions
      .flatMap((option) => option.actions)
      .filter((action) => action.disabledReason === null)
      .map((action) => action.key)
    // 2026-11-26 用户口径：3.5 也一操作一窗；修前只有整块标记盒，没有这两项
    expect(keys).toContain('move.marker.bridge')
    expect(keys).toContain('move.marker.airStrip')
    const markers = mapView.contextOptions
      .flatMap((option) => option.actions)
      .filter((action) => action.key.startsWith('move.marker.'))
    expect(markers.every((action) => action.only === 'marker')).toBe(true)
  })

  it('★ F 段战斗：补给站没有操作（战斗补给是"从它付款"，不是对它操作）', () => {
    const { workbench, mapView } = s
    place(workbench, 'sp', 'sp-1')
    enter(workbench, 'combat', 'combat.combat')
    expect(mapView.unitActionAvailableAt('sp-1')).toBe(false)
  })

  it('★ 运输点：C 段四项（13.2c 合并 / 拆分 / 13.2f 装卸 / 12.7a·d 转延补队），A 段没有', () => {
    const { workbench, mapView } = s
    // 同格同型两枚（3 点 + 2 点）：合并（两枚同型）与拆分（3 点可拆）都成立
    placeTransport(workbench, 3, 'truck', 'tp-1')
    placeTransport(workbench, 2, 'truck', 'tp-2')
    // 2026-11-09 用户口径：13.2f **只列当前真正可用的项** ⇒ 同格要有货可装/可卸才给这一项
    workbench.spDumps.push({ id: 'd-tp', hex: { ...HEX }, side: 'axis', sp: 4, t: 0 })
    enter(workbench, 'movement', 'movement.modeAndMovement')
    expect(mapView.unitActionAvailableAt('tp-1')).toBe(true)
    expect(mapView.unitActionOptions('tp-1').map((item) => item.key)).toEqual([
      'move.transportMerge',
      'move.transportSplit',
      'move.loadUnload',
      'move.extenderConvert',
    ])
    enter(workbench, 'aircraftRefit', 'aircraftRefit.refit')
    expect(mapView.unitActionAvailableAt('tp-1')).toBe(false)
  })

  it('★ 2026-12-07：格内只有一枚运输点数 ⇒ **不出合并**（拆分照常，2 点以上才拆得开）', () => {
    const { workbench, mapView } = s
    placeTransport(workbench, 3, 'truck', 'tp-1')
    enter(workbench, 'movement', 'movement.modeAndMovement')
    const keys = mapView.unitActionOptions('tp-1').map((item) => item.key)
    expect(keys).not.toContain('move.transportMerge')
    expect(keys).toContain('move.transportSplit')

    // 1 点的连拆分也不出现（各份都得是 1–5 的面额）
    workbench.units.length = 0
    placeTransport(workbench, 1, 'truck', 'tp-solo')
    expect(mapView.unitActionOptions('tp-solo').map((item) => item.key)).not.toContain(
      'move.transportSplit',
    )
  })

  it('★ 2026-12-07：格内两种**不同型号**（卡车 + 马车）⇒ 同型各一枚 ⇒ 不出合并', () => {
    const { workbench, mapView } = s
    placeTransport(workbench, 3, 'truck', 'tp-truck')
    placeTransport(workbench, 3, 'wagon', 'tp-wagon')
    enter(workbench, 'movement', 'movement.modeAndMovement')
    for (const id of ['tp-truck', 'tp-wagon']) {
      const keys = mapView.unitActionOptions(id).map((item) => item.key)
      expect(keys, `${id} 不该有合并项`).not.toContain('move.transportMerge')
      expect(keys, `${id} 仍可拆分`).toContain('move.transportSplit')
    }
  })

  it('★ 13.2c 末句：编内卡车不是可拆并的点数面额 ⇒ 不出合并/拆分，也不出转延补队（13.2g）', () => {
    const { workbench, mapView } = s
    place(workbench, 'organic_truck', 'ot-1')
    enter(workbench, 'movement', 'movement.modeAndMovement')
    const keys = mapView.unitActionOptions('ot-1').map((item) => item.key)
    // 13.2c：不同类型永不可合并，"这一限制也包括编内卡车"
    expect(keys).not.toContain('move.transportMerge')
    // 13.2g：编内卡车不能合并为延补队
    expect(keys).not.toContain('move.extenderConvert')
  })

  it('★ 运输点：同格没货、车也空 ⇒ 13.2f 不列（13.2c 两项照常）', () => {
    const { workbench, mapView } = s
    placeTransport(workbench, 3, 'truck', 'tp-1')
    placeTransport(workbench, 2, 'truck', 'tp-2')
    enter(workbench, 'movement', 'movement.modeAndMovement')
    const keys = mapView.unitActionOptions('tp-1').map((item) => item.key)
    expect(keys).not.toContain('move.loadUnload')
    expect(keys).toContain('move.transportMerge')
    expect(keys).toContain('move.transportSplit')
  })

  it('★ 运输点：G 进击段只剩「转延补队」——13.2c 只许**移动阶段**、13.2f 只在 C 段', () => {
    const { workbench, mapView } = s
    place(workbench, 'transport_point', 'tp-1')
    enter(workbench, 'exploitation', 'exploitation.movement')
    // 12.7a·d 的转换在三个移动环节都放行；13.2c 原文是"只能在友方**移动阶段**" ⇒ 不在 G 段
    expect(mapView.unitActionOptions('tp-1').map((item) => item.key)).toEqual([
      'move.extenderConvert',
    ])
  })

  it('★ 延补队：只有「翻回运输点数 / 崩溃」一项（13.2c 不适用于延补队）', () => {
    const { workbench, mapView } = s
    place(workbench, 'supply_extender', 'ext-1')
    enter(workbench, 'movement', 'movement.modeAndMovement')
    expect(mapView.unitActionOptions('ext-1').map((item) => item.key)).toEqual([
      'move.extenderConvert',
    ])
    expect(mapView.unitActionOptions('ext-1').map((item) => item.only)).toEqual(['extender'])
  })

  it('★ 补给站：C 段只有「销毁」一项，段名是 dumpBlow（不是整本账本）', () => {
    const { workbench, mapView } = s
    place(workbench, 'sp', 'sp-1')
    enter(workbench, 'movement', 'movement.modeAndMovement')
    const options = mapView.unitActionOptions('sp-1')
    expect(options.map((item) => item.key)).toEqual(['move.dumpBlow'])
    expect(options[0]?.only).toBe('dumpBlow')
    expect(options[0]?.rule).toBe('12.11a')
  })

  it('★ 工事格自身不再出菜单项（16.0b/c 的执行者是单位，不是工事格）', () => {
    const { workbench, mapView } = s
    place(workbench, 'hedgehog', 'hog-1')
    enter(workbench, 'movement', 'movement.modeAndMovement')
    expect(mapView.unitActionOptions('hog-1')).toEqual([])
  })

  it('★ 操作菜单：基地不再出「修建 / 缩减」（15.3 / 15.4 的执行者在单位侧）', () => {
    const { workbench, mapView } = s
    place(workbench, 'air_base', 'base-1')
    enter(workbench, 'movement', 'movement.modeAndMovement')
    expect(mapView.unitActionOptions('base-1')).toEqual([])
  })

  it('★ 操作菜单：A 段基地右键不再单开「整备」（15.1 只从堆叠窗的基地卡进）', () => {
    const { workbench, mapView } = s
    place(workbench, 'air_base', 'base-1')
    // 可整备判据（15.1B/15.1C/14.2a/12.3a）全满足，但整备不再是右键项
    workbench.setAirActive(true)
    placeAir(workbench, fighterRecord('axis'), HEX, 'axis', 'air-a', 'inactive')
    workbench.spDumps.push({ id: 'd-base', hex: { ...HEX }, side: 'axis', sp: 1, t: 0 })
    enter(workbench, 'aircraftRefit', 'aircraftRefit.refit')
    expect(mapView.unitActionOptions('base-1')).toEqual([])
  })

  it('★ 界面按"一个操作一个面板"落地（源码守卫）', () => {
    const unitPanel = readFileSync('src/components/game/UnitPanel.vue', 'utf8')
    // 只有一项时省掉菜单：判据仍取 unitActionOptions；左键不再有操作菜单（动作从右键菜单挑）
    expect(unitPanel).toContain('unitActionOptions')
    expect(unitPanel).not.toContain('picked')
    expect(unitPanel).toContain('activeOnly !== null')
    // 三个面板的段名都由菜单项挑出来后传进去（写死就等于"永远铺开整块"）
    for (const binding of [':only="airOnly"', ':only="supplyOnly"', ':only="fortOnly"']) {
      expect(unitPanel, `UnitPanel 缺 ${binding}`).toContain(binding)
    }
    const airPanel = readFileSync('src/components/air/AirPanel.vue', 'utf8')
    for (const flag of [
      'showsRefit',
      'showsAirstrip',
      'showsReduce',
      'showsCapture',
      'showsPlace',
    ]) {
      expect(airPanel, `AirPanel 缺 ${flag} 分段`).toContain(flag)
    }
  })

  /**
   * ★ 用户 2026-10-25：**「在什么环节，点什么单位才出现什么菜单」**
   *
   * 这张表就是答案（左边＝环节，上面＝单位类型，格子里＝点它会看到的菜单）。
   * 每格都从 store 实测（`unitActionOptions`），不是抄注释；`—` 表示**没有操作、连入口都不给**。
   * 改闸门表 / 改 `facilityActionKeys` 都会让这张表红，逼着一起改（有意识的改动）。
   */
  it('★ 菜单矩阵：环节 × 单位类型 → 菜单项（这就是"点什么单位出什么菜单"）', () => {
    const { workbench, mapView } = s
    const KINDS = {
      sp: 'sp',
      tp: 'transport_point',
      ext: 'supply_extender',
      base: 'air_base',
      hog: 'hedgehog',
    } as const
    for (const [id, kind] of Object.entries(KINDS)) {
      if (id === 'tp') continue // 运输点按点数精确摆（见下两行）
      place(workbench, kind, id)
    }
    // 2026-12-07：运输点同格同型两枚（3 点 + 2 点）⇒ 合并 / 拆分两段都该出现在菜单里
    placeTransport(workbench, 3, 'truck', 'tp')
    placeTransport(workbench, 2, 'truck', 'tp2')
    // 2026-11-09 用户口径：13.2f 装卸**只列真正可用的项** ⇒ 给运输点同格一座有货的站
    workbench.spDumps.push({ id: 'd-menu', hex: { ...HEX }, side: 'axis', sp: 4, t: 0 })
    // A 段整备同理：要有非激活机（15.1B），同一座站兼作付款来源（12.3a）
    workbench.setAirActive(true)
    placeAir(workbench, fighterRecord('axis'), HEX, 'axis', 'air-menu', 'inactive')

    /** 某环节下，各设施类型的菜单（`only` 段名），`—` ＝无操作 */
    const menuOf = (step: { phase: ConsolePhase; id: string }) => {
      enter(workbench, step.phase, step.id)
      const row: Record<string, string[]> = {}
      for (const id of Object.keys(KINDS)) {
        row[id] = mapView.unitActionOptions(id).map((item) => item.only ?? '（整块）')
      }
      return row
    }

    const C = { phase: 'movement' as ConsolePhase, id: 'movement.modeAndMovement' }
    const A = { phase: 'aircraftRefit' as ConsolePhase, id: 'aircraftRefit.refit' }
    const D = { phase: 'supply' as ConsolePhase, id: 'supply.check' }
    const F = { phase: 'combat' as ConsolePhase, id: 'combat.combat' }
    const G = { phase: 'exploitation' as ConsolePhase, id: 'exploitation.movement' }

    expect(menuOf(C)).toEqual({
      sp: ['dumpBlow'],
      tp: ['transportMerge', 'transportSplit', 'loadUnload', 'extender'],
      ext: ['extender'],
      // 2026-11-26：基地 / 工事的工程项移到**单位**菜单 ⇒ 设施格不再出项
      base: [],
      hog: [],
    })
    expect(menuOf(A)).toEqual({
      sp: [],
      tp: [],
      ext: [],
      // 15.1 单入口：整备不再作为基地右键项出现（从堆叠窗的基地卡进）
      base: [],
      hog: [],
    })
    expect(menuOf(D)).toEqual({ sp: [], tp: [], ext: [], base: [], hog: [] })
    expect(menuOf(F)).toEqual({ sp: [], tp: [], ext: [], base: [], hog: [] })
    // G 进击段：12.7a·d 与 12.11a 在"进击阶段的移动环节"照常，13.2c/13.2f 不在
    expect(menuOf(G)).toEqual({
      sp: ['dumpBlow'],
      tp: ['extender'],
      ext: ['extender'],
      // 2026-11-10：任务入口收敛到 0 步（右键敌方目标）⇒ 基地格不再出任务项
      base: [],
      hog: [],
    })
  })

  it('★ 16.0b/c：**印刷工事格**不再出「修 / 缩」死入口（专规 1.3a；2026-11-26 修 P2）', () => {
    const { workbench, mapView } = s
    const printed = workbench.printedHedgehogPositions[0]
    if (printed === undefined) throw new Error('地图数据没有印刷工事')
    const combat = unitChoices('axis').find((record) => record.isCombat === true)
    if (combat === undefined) throw new Error('单位库里没有战斗单位')
    workbench.units.push(
      toConsoleUnit({ record: combat, instanceId: 'c-printed', hex: printed, side: 'axis' }),
    )
    enter(workbench, 'movement', 'movement.modeAndMovement')
    expect(mapView.openUnitContext(printed, 'c-printed', { x: 0, y: 0 })).toBe(true)
    const keys = mapView.contextOptions.flatMap((option) =>
      option.actions.map((action) => action.key),
    )
    expect(keys).not.toContain('move.hedgehog.build')
    expect(keys).not.toContain('move.hedgehog.reduce')
  })

  it('★ 专规 3.5：建造标记右键是**开窗**（only=marker），不再是 arm 后把确认留在侧栏', () => {
    const { workbench, mapView } = s
    const combat = unitChoices('axis').find((record) => record.isCombat === true)
    if (combat === undefined) throw new Error('单位库里没有战斗单位')
    workbench.units.push(
      toConsoleUnit({ record: combat, instanceId: 'c-marker', hex: HEX, side: 'axis' }),
    )
    workbench.constructionMarkers = 3
    enter(workbench, 'movement', 'movement.modeAndMovement')
    expect(mapView.openUnitContext(HEX, 'c-marker', { x: 0, y: 0 })).toBe(true)
    const markerOptions = mapView.contextOptions
      .flatMap((option) => option.actions)
      .filter((action) => action.key.startsWith('move.marker.'))
    expect(markerOptions.map((action) => action.key)).toEqual([
      'move.marker.bridge',
      'move.marker.airStrip',
    ])
    expect(markerOptions.every((action) => action.only === 'marker')).toBe(true)
    expect(mapView.openContextAction('c-marker', 'move.marker.bridge')).toBe(true)
    expect(mapView.unitActionIntent?.only).toBe('marker')
    expect(mapView.unitActionFamily).toBe('fort')
    expect(workbench.constructionMarkerKind).toBe('bridge')
    expect(workbench.constructionMarkerHexText).toBe('')
  })

  it('★ 15.3 / 15.2A：开窗时清掉上一轮的目标格与付款站（实机「付款站在、目标格空」）', () => {
    const { workbench, mapView } = s
    const hq = unitChoices('axis').find((record) => (record.specialized ?? []).includes('hq'))
    if (hq === undefined) throw new Error('单位库里没有 HQ')
    workbench.units.push(toConsoleUnit({ record: hq, instanceId: 'hq-2', hex: HEX, side: 'axis' }))
    enter(workbench, 'movement', 'movement.modeAndMovement')
    expect(mapView.openUnitContext(HEX, 'hq-2', { x: 0, y: 0 })).toBe(true)
    workbench.constructionInputs = { hexText: '36.13', engineerId: 'old', payDumpId: 'd-old' }
    expect(mapView.openContextAction('hq-2', 'move.construction.baseBuild')).toBe(true)
    expect(workbench.airConstructionTask).toBe('baseBuild')
    expect(workbench.constructionInputs).toEqual({
      hexText: '',
      engineerId: 'hq-2',
      payDumpId: null,
    })
    expect(mapView.unitActionIntent?.only).toBe('airstrip')
  })

  it('★ 单节窗只画自己那一节：1.7 补给缓存 / 2.2 空军限制不得跟着夹带', () => {
    const panel = readFileSync('src/components/exclusive/ExclusiveRulesPanel.vue', 'utf8')
    // 这两段没有分节枚举，修前在任何 only='hedgehog'|'marker' 窗里都会渲染（实机：标记窗尾部挂 1.7）
    expect(panel).toContain('const showsLoose = computed')
    expect(panel.match(/v-if="showsLoose"/g)).toHaveLength(2)
  })

  it('★ 同类窗 UI 一致：工事窗与空军建造窗都用工程兵算子图阵列（不再是下拉）', () => {
    const panel = readFileSync('src/components/exclusive/ExclusiveRulesPanel.vue', 'utf8')
    const air = readFileSync('src/components/air/AirConstructionSection.vue', 'utf8')
    expect(panel).toContain('const hedgehogEngineerItems')
    expect(panel).toContain('@pick="pickHedgehogEngineer($event)"')
    expect(panel).not.toContain('v-model="workbench.hedgehogEngineerId"')
    expect(air).toContain('@pick="pickEngineer($event)"')
  })

  it('★ 设施动作表本身就是"规则书清单"（键与环节由闸门表给，不在这里另写一套）', () => {
    const { mapView } = s
    expect(mapView.facilityActionKeys('sp')).toEqual(['move.dumpBlow'])
    // 2026-11-26：工程项从设施表移除（15.3/15.2A 由工程单位、16.0b/c 与 15.4 由格内单位发起）
    expect(mapView.facilityActionKeys('air_base')).toEqual([])
    expect(mapView.facilityActionKeys('hedgehog')).toEqual([])
    expect(mapView.facilityActionKeys('transport_point')).toEqual([
      'move.transportMerge',
      'move.transportSplit',
      'move.loadUnload',
      'move.extenderConvert',
    ])
    expect(mapView.facilityActionKeys('supply_extender')).toEqual(['move.extenderConvert'])
    // 没有"对它操作"的种类（纯标记类）⇒ 空表
    expect(mapView.facilityActionKeys('marker')).toEqual([])
  })
})
