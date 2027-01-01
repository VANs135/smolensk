import { defineStore } from 'pinia'
import { computed, ref, toRef, watch } from 'vue'

import {
  auxCards,
  mapLayers,
  markers,
  rulesConstants,
  scenarioSetup,
  scenarios,
  unitsAxis,
  unitsSoviet,
} from '@/data'
import type { HexRef, Side } from '@/data'
import { HEX_BOUNDS, hexsideOf, sameHex } from '@/engine/hex-geometry'
import { pickIndex, roll1d6 } from '@/engine/rng'
import { SetupDrawSnapshotSchema } from '@/engine/setup-draw-snapshot'
import { MARKER_TEXTURES, markerTextureUrl } from '@/render/token-images'
import { createId } from '@/shared'
import {
  ALARM_MIX_RULE,
  activeStackingRefusal,
  airBaseAt,
  alarmMixRows,
  allBoxViews,
  applyModeSwitch,
  assessSetupDrawProgress,
  validateSetupDrawCommit,
  validateSetupShiftCommit,
  axisDrawPool,
  boxOfRegion,
  planAirBoxActivate,
  planOffMapAirBoxFlight,
  planOffMapAirBoxFlightFromHex,
  planBreakdownTake,
  planEdgeBoxMove,
  edgeBoxConnectsHex,
  validateRailMovement,
  type RailCargoView,
  planFormationBoxHide,
  planFormationBoxReveal,
  deriveDrawComposition,
  planScenarioDraw,
  planSpecialReplDraw,
  isSpecialReplAvailable,
  shiftWestDestination,
  STACKING_LIMIT_RE,
  planTurnMarkerAdvance,
  railCapPositionValid,
  railCapTrackView,
  scenarioDrawBoxView,
  setupSourceOf,
  turnTrackView,
  weatherTrackView,
  type BoxHolding,
  type BoxKind,
  type BoxUnitView,
  type BoxView,
  type BreakdownPoolSlot,
  type EdgeBoxId,
  type ScenarioDrawBoxView,
  type ScenarioDrawGroup,
} from '@/engine/rules'
import type { BreakdownCreateRequest, SpecialReplDrawPlan } from '@/engine/rules'
import type { SetupEffectPlacement } from '@/engine/rules/setup-effects'

import { useGameSessionStore, type BoardCodec } from './session'
import { movementPhaseOf, useWorkbenchStore } from './workbench'
import { tutorialFixedReinforcement } from './tutorial-settings'
import { useHotseatStore } from './hotseat'
import {
  counterImageUrlOf,
  availableMaOf,
  needsFuelOf,
  toConsoleUnit,
  unitChoices,
  isAirDeadPileEntry,
  matchesFreeRebuildLabel,
  airPrintedStepsOf,
  currentReOf,
  deadPileDispositionOf,
} from './workbench-model'
import type { ConsoleAirUnit, ConsoleUnit, DeadPileEntry } from './workbench-model'

/**
 * 记录轨与容器管理（W7 C12）的操作台
 *
 * ## 分工（与其它 store 的边界）
 *   · **引擎**（`engine/rules/containers.ts`）判规则、出名册与计划，不写状态、不掷骰；
 *   · **本 store** 持「盒的账本」与记录轨标记，负责**掷骰（走 rng.ts，种子化可重放）**、
 *     把计划落到盘面（调用操作台的既有动作），并把结论写进操作台日志；
 *   · **操作台**（`workbench.ts`）才拥有算子本体（图上的 `units` / `deadPile` / `airUnits`）。
 *
 * ## 权威值来自哪里
 *   · 回合 / 天气 / 铁路容量：有会话时取**会话记录**（整局流程的权威值），否则退回本 store 的标记账本；
 *   · 死亡堆：直接读操作台的 `deadPile`（C12 不另立一份）；
 *   · 拆分单位盒：盒内存量优先取操作台的 `breakdownPool` 账本（专规 1.8a / 20.0g），
 *     没有账本时才退回「专规 1.8a 上限 − 图上枚数」；
 *   · 抽取盒的**候选池**由引擎按数据给（专规 1.6c 的 12-2-2/11-1-1/10-0-1、剧本抽签的池成员）。
 *
 * ## 数据缺口（如实暴露，不猜）
 *   · 单位库未标注 专规 2.3a 的 Alarm 单位（3× 2-1-3 / 5× 3-1-1 / 7× (2)-2-2）⇒
 *     面板提供 `alarmUnitIds` 手输口，空即按规则「该项作废」；
 *   · `formations.json` 的下属标签与单位库命名不同口径 ⇒ 编队组成（哪个单位是某师的
 *     Mtr 团 / Aufk 营）由面板按算子选择注入。
 */

/** 6.4：本作地面条件恒为 good（专规 1.5） */
const GROUND_ALWAYS_GOOD = 'good' as const

/**
 * ch10 西移用的**道路类 ∪ 铁路格边索引**（`map-layers.json` 的 `edges[].road` 或 `edges[].rail`）
 *
 * 用户 2026-11-10 裁定「铁路和道路都算路」：判据为两者并集（`road` 的二级路/土路与 `rail: true`）。
 * 键用 `hexsideOf` 的规范化格边键（两端无序，与数据里 a/b 的存放顺序无关）。
 * 引擎只收谓词，不读文件；"没路就不走"由 `shiftWestDestination` 判定，这里不补任何边。
 */
const ROAD_OR_RAIL_SIDES: ReadonlySet<string> = new Set(
  mapLayers.edges
    .filter((edge) => edge.road !== undefined || edge.rail === true)
    .map((edge) => hexsideOf(edge.a, edge.b)?.key)
    .filter((key): key is string => key !== undefined),
)

/** 两格之间是否有道路类或铁路边（都没有即 false，绝不"视为有路"） */
function hasRoadOrRailEdge(a: HexRef, b: HexRef): boolean {
  const side = hexsideOf(a, b)
  return side !== null && ROAD_OR_RAIL_SIDES.has(side.key)
}

/**
 * B31：盒内一枚（＝引擎的 `BoxHolding` ＋ 贴图 URL）
 *
 * 为什么要带图：用户口径 #12「盒里的算子要显示**贴图**」——而组件拿 `unitId` 拼文件名是错的
 * （那是**实例 id**，不是图档名），故由投影这一层用 `counterImageUrlOf` 算好（与地图同一条选图实现）。
 */
export interface BoxHoldingView extends BoxHolding {
  /** 贴图 URL（null ＝ 取不到图 ⇒ 组件退回一个空位，不臆造文件名） */
  imageUrl: string | null
  /**
   * 2026-11-18：卡面上的**存量角标**（如「×14」）
   *
   * 用于**标记盒**的成组贴图：预备标记按 5.4a 有 5–14 枚额度，逐个铺贴图会溢出分区；
   * 这里只铺一枚官方贴图 + 角标写剩余数，消耗时角标随派生值即时变化。
   */
  badge?: string | null
}

/** 卡上一个分区（含该分区里摆着的算子） */
export interface AuxCardRegionView {
  id: string
  label: string
  /** 分区类型（数据侧 `aux-cards.json` 的 `boxKind`） */
  kind: string
  /** 卡面像素矩形（渲染侧按显示尺寸等比缩放） */
  rect: { x: number; y: number; w: number; h: number }
  /** 规则出处（来自 `REGION_OF_BOX`） */
  rule: string
  /** 该分区里摆着的算子（引擎名册的 `BoxHolding`＋B31 算好的贴图 URL） */
  units: readonly BoxHoldingView[]
  /**
   * B31c：该分区此刻是否**被标记**（运力记录轨：当前容量所在的那一格）
   *
   * 只给"记录轨"类分区用；盒类分区恒缺省（false）。
   */
  active?: boolean
  /** 留空的原因（null = 正常铺开） */
  note: string | null
}

/** 一张辅助卡（卡面 + 分区 + 区内容物） */
export interface AuxCardView {
  id: string
  side: Side | null
  name: string
  boxKind: string
  /** 卡面图档名（URL 由渲染侧编码） */
  image: string
  imageSize: { w: number; h: number }
  regions: readonly AuxCardRegionView[]
}

/**
 * 玩家态的盒列表：只留**当前视角方**的盒（用户 2026-11-18）
 *
 * 缺陷：面板直接取全量 `containers.boxes`，苏联玩家看到的仍是排在前面的轴心盒，
 * 自己的苏军盒被挤到后面/裁掉。共用盒（`side === null`）恒在；裁判 / 验证页不调用本函数（看全）。
 * 纯函数、按传入 side 重算 ⇒ 热座切方 / 双 AI 换边后无需重开窗口。
 */
export function boxesForViewer(boxes: readonly BoxView[], side: Side): readonly BoxView[] {
  return boxes.filter((box) => box.side === null || box.side === side)
}

export const useContainersStore = defineStore('containers', () => {
  const workbench = useWorkbenchStore()
  const session = useGameSessionStore()
  const hotseat = useHotseatStore()

  /* ────────────────────────────── 账本（引擎不写状态） ────────────────────────────── */

  /**
   * 当前剧本（剧本抽取盒用）
   *
   * ★ 联调（**单一权威**）：剧本号的唯一权威是**会话 store**（`session.scenarioId`）；
   * 本处只做投影 ⇒ 换剧本 / 读档后抽取盒自动跟随（与 turn / weather / railCapacity 同一读法）。
   */
  const scenarioId = computed<string>(() => session.scenarioId)

  /** 回合标记账本（无会话时由本 store 持；2.2 Turn End 推进） */
  const markerTurn = ref<number>(1)

  /**
   * 按**当前剧本**取首回合空中条件（专规 1.5）
   *
   * ★ 联调：此前这里写死 `scenarios.scenarios[0]`（第一本剧本），选到别的剧本时会拿错天气。
   * 剧本号的唯一权威是会话 store，本处按它查表；查不到才退回「正常飞行」。
   */
  function initialWeatherAir(): 'normal' | 'limited' {
    const found = scenarios.scenarios.find((scenario) => scenario.id === session.scenarioId)
    return found?.firstWeather === 'restricted' ? 'limited' : 'normal'
  }

  /** 天气标记账本（无会话时由本 store 持；专规 1.5） */
  const weatherMarker = ref<'normal' | 'limited'>(initialWeatherAir())

  /** 铁路容量账本（无会话时由本 store 持；专规 1.2 的初始值） */
  const railCapacityLedger = ref<Record<Side, number>>({
    axis: markers.railCap.initial.axis,
    soviet: markers.railCap.initial.soviet,
  })

  /*
   * 专规 1.4a：**盒成员账本已迁到操作台**（`workbench.airBoxMembers`）。
   * 它决定任务航程（从对应列入场、先扣 20/30 格），并必须随盘面存档；
   * 记在这里时既读不到任务侧、也不进任何快照字段表。本 store 只读投影、写走操作台的入口。
   */
  const airBoxMembers = computed<readonly string[]>(() => workbench.airBoxMembers)

  /**
   * 边缘盒内的单位（专规 1.4b）
   *
   * 单位在盒内即**不在图上**，故这里存**算子本体**（进入时从操作台 `units` 取出、离开时放回），
   * 与操作台的死亡堆同一思路：操作台只持盘面，盒内容由本 store 持。
   */
  const edgeBoxHeld = toRef(workbench, 'edgeBoxHoldings')

  /** 编队收纳盒（编队 id → 归属方 + 全部成员 + 仍在图上的成员；13.7 / 3.6f） */
  const formationBoxes = ref<
    Record<string, { side: Side; memberIds: string[]; onMapIds: string[] }>
  >({})

  /** 剧本抽签结果（剧本 id → 各组抽中名单；由本 store 用 rng 抽定） */
  const drawResults = ref<
    Record<string, { kind: string; formationIds: string[]; detail: string }[]>
  >({})

  /**
   * ch10/ch11：本次抽签各编队的**西移落点**（编队 id → `列.行` 文本）
   *
   * 规则原文：「抽中的师必须沿道路向**所列位置**西移三格（例 11.03 → 9.01）」——
   * "所列位置"在**剧本卡**上，数据里没有 ⇒ 由玩家**点地图**给出（B27 通用待点格），
   * 引擎的 `planScenarioDraw` 收这个值当 `shiftHex`（缺它就按 `shiftWestDestinationMissing` 拒）。
   * ★ 修前面板**没有这个输入** ⇒ 剧本 1/2 的 A 组**永远落不了盘**（用户 9.17③a 的一部分）。
   */
  const drawShiftHexText = ref<Record<string, string>>({})

  /**
   * 抽签**落盘后的结果台账**（用户 9.17③a：「抽取的编队变化**自动列入初设**」）
   *
   * 每落一盘记一条：抽中的编队、本组处置、以及（西移组的）落点。
   * `setup` 只读它（`stores/setup.ts` 已 import 本 store ⇒ 不反向 import，避免成环），
   * 初设面板据此显示"这次抽签改了什么"。
   */
  const formationDrawOutcomes = ref<
    {
      groupKind: string
      groupLabel: string
      formationIds: readonly string[]
      detail: string
      /** shiftWest 组：编队 → 落点 `列.行` */
      destinations: readonly { formationId: string; hexText: string }[]
    }[]
  >([])

  /**
   * 专规 2.3a 的警戒（Alarm）单位**配额**（来自单位库 `alarmLimit`：3 / 5 / 7）
   *
   * 2026-09-16 起数据已标注（此前是「单位库未标注 ⇒ 由裁判手输」的缺口）⇒ 这里从数据自动取，
   * 面板不再需要手输 id 清单。
   */
  const alarmQuotas = computed(() =>
    [...unitsAxis.units, ...unitsSoviet.units]
      .filter((record) => record.alarmLimit !== undefined)
      .map((record) => ({ unitId: record.id, limit: record.alarmLimit! })),
  )

  /**
   * 专规 2.3a Alarm 单位清单（自动取自数据；保留可写是为了兼容裁判的临时覆盖）
   *
   * 空数组 = 「本局无可用 Alarm 单位」⇒ 按表 1-3 脚注第二项**作废**。
   */
  const alarmUnitIds = ref<string[] | null>(null)

  /** 生效的 Alarm id 清单（未手输时用数据里的配额表） */
  const effectiveAlarmUnitIds = computed<readonly string[]>(
    () => alarmUnitIds.value ?? alarmQuotas.value.map((quota) => quota.unitId),
  )

  /**
   * 专规 2.3a 各型 Alarm 单位**目前的在场枚数**（地图 + 死亡堆；同型可多枚，故按实例计数）
   *
   * 「在场」取盘面事实：算子在地图上、或在死亡堆里，都算这局里已经用掉的那一枚配额。
   * （专规 2.3a 的三种来源：开局在图上 / 开局在死亡堆 / 按到货表入场。）
   */
  const alarmInPlay = computed<Record<string, number>>(() => {
    const counts: Record<string, number> = {}
    const ids = new Set(effectiveAlarmUnitIds.value)
    for (const unit of workbench.units)
      if (ids.has(unit.unitId)) counts[unit.unitId] = (counts[unit.unitId] ?? 0) + 1
    for (const entry of workbench.deadPile) {
      const unitId = (entry as { unitId?: string }).unitId
      if (unitId !== undefined && ids.has(unitId)) counts[unitId] = (counts[unitId] ?? 0) + 1
    }
    return counts
  })

  /** 专规 2.3a 混编核算（每型的上限 / 在场 / 余量 / 是否超编）——面板显示与测试断言用 */
  const alarmMix = computed(() =>
    alarmMixRows({ quotas: alarmQuotas.value, inPlay: alarmInPlay.value }),
  )

  /** 专规 2.3a 的规则号（与引擎唯一出处同源；面板把它显示在混编核算旁，便于复核） */
  const alarmMixRule = ALARM_MIX_RULE

  /** 最近一次操作结论（面板显示；带规则号） */
  const lastAction = ref<{ ok: boolean; rule: string; detail: string; scope: string } | null>(null)

  /**
   * 专规 1.6c 特殊补员的**骰面与查表结果**（用户 Q4：必须出骰面与结果）
   *
   * `die` 是真实掷出的 1d6 面；`detail` 是 Special Repl Table 命中项与落位结论。
   * 拒绝时也留骰面（骰已掷出，只是结果不合法），骰面为 `null` 表示连掷骰都没发生
   * （例如 19 Aug 后 / 本回合已掷过——表不再开）。
   */
  const specialReplLast = ref<{
    side: Side
    die: number | null
    ok: boolean
    detail: string
    /** 本次第二项**实际**落到什么（void = 表指的单位死亡堆里没有，作废） */
    grant?: 'supplyCache' | 'unit' | 'void' | 'pending'
    /** 苏方固定项「免费重建一个师」本次是否真的有返场单位 */
    divisionGranted?: boolean
  } | null>(null)

  /* ────────────────────────────── 盘面事实 → 盒内单位视图 ────────────────────────────── */

  /** 全部地面单位记录（按 id 索引；取 13.5c 的可重建性与兵种） */
  const recordsById = computed(() => {
    const map = new Map<string, (typeof unitsAxis.units)[number]>()
    for (const record of [...unitsAxis.units, ...unitsSoviet.units]) map.set(record.id, record)
    return map
  })

  /** 操作台的一枚地面算子 → 盒内单位视图（只读；引擎判定所需的字段都在这里） */
  function toBoxUnit(unit: ConsoleUnit): BoxUnitView {
    const record = recordsById.value.get(unit.unitId)
    return {
      id: unit.instanceId,
      // 专规 2.3a 按**算子类型**计上限（记录 id）；实例 id 只用于返场登记与落盘
      unitId: unit.unitId,
      name: unit.name,
      side: unit.side,
      kind: 'ground',
      ...(record?.branch === undefined ? {} : { branch: record.branch }),
      steps: unit.steps,
      printedSteps: unit.printedSteps,
      // 专规 1.6c 的免费重建资格按**战斗面印值**判定（12-2-2 之类即战斗面的 A-AR-MA）
      attack: unit.faces.combat.attack,
      ar: unit.faces.combat.ar,
      ma: unit.faces.combat.ma,
      ...(record?.rebuildable === undefined ? {} : { rebuildable: record.rebuildable }),
      // 专规 1.6c：轴方「任一 Aufk / Krd 营」与苏方 Alarm 单位是两批，按数据标记分
      specialReplRebuild: record?.specialAbilities?.includes('special_repl_to_rebuild') === true,
      isBreakdown: unit.specialized.includes('breakdown'),
    }
  }

  /** 拆分单位算子库（某方）：`branch: 'breakdown'` 的算子（专规 1.8a / 20.0g） */
  function breakdownLibOf(side: Side): BoxUnitView[] {
    const records = side === 'axis' ? unitsAxis.units : unitsSoviet.units
    return records
      .filter((record) => record.branch === 'breakdown')
      .map((record) => {
        const ar = record.factors?.combat?.ar
        return {
          id: record.id,
          name: record.vassalName,
          side,
          kind: 'ground' as const,
          branch: record.branch,
          re: record.reSize,
          ...(typeof ar === 'number' ? { ar } : {}),
        }
      })
  }

  /** 操作台的飞机 → 盒内单位视图（专规 1.4a 的分栏用 airStatus） */
  function toBoxAirUnit(air: ConsoleAirUnit): BoxUnitView {
    return {
      id: air.instanceId,
      name: air.name,
      side: air.side,
      kind: 'air',
      airStatus: air.airStatus,
      aircraftType: air.aircraftType,
    }
  }

  /** 死亡堆（按方） */
  const deadPileUnits = computed<Record<Side, BoxUnitView[]>>(() => {
    /*
     * 死亡堆**地面与空军共用**（用户裁定）：按条目判别字段分派到各自的视图转换，
     * 否则空军条目会被 `toBoxUnit` 当地面算子读取（它要读 `faces.combat` / `specialized` 等地面字段）。
     */
    const toEntryBox = (entry: DeadPileEntry): BoxUnitView =>
      isAirDeadPileEntry(entry) ? toBoxAirUnit(entry) : toBoxUnit(entry)
    /*
     * 13.5 / 13.5b / 13.5c：旧存档里可能已有"设施/标记"或拆分单位被错打进死亡堆。
     * 展示层按同一判据再滤一次（不改写老存档）：空军条目照常；地面只显示确实该在死亡堆的。
     */
    const viewable = (entry: DeadPileEntry): boolean =>
      isAirDeadPileEntry(entry) || deadPileDispositionOf(entry) === 'deadPile'
    return {
      axis: workbench.deadPile
        .filter((unit) => unit.side === 'axis' && viewable(unit))
        .map(toEntryBox),
      soviet: workbench.deadPile
        .filter((unit) => unit.side === 'soviet' && viewable(unit))
        .map(toEntryBox),
    }
  })

  /** 专规 2.3a：死亡堆里的 Alarm 单位（第二项抽取池；按单位库 `alarmLimit` 标注） */
  const alarmDeadPileUnits = computed<Record<Side, BoxUnitView[]>>(() => {
    const ids = new Set(effectiveAlarmUnitIds.value)
    const pick = (side: Side): BoxUnitView[] =>
      workbench.deadPile
        .filter(
          (unit): unit is ConsoleUnit =>
            unit.side === side &&
            !isAirDeadPileEntry(unit) &&
            ids.has(unit.unitId) &&
            deadPileDispositionOf(unit) === 'deadPile',
        )
        .map(toBoxUnit)
    return { axis: pick('axis'), soviet: pick('soviet') }
  })

  /** 拆分单位算子库（双方；`branch: 'breakdown'`，专规 1.8a / 20.0g） */
  const breakdownUnits = computed<Record<Side, BoxUnitView[]>>(() => ({
    axis: breakdownLibOf('axis'),
    soviet: breakdownLibOf('soviet'),
  }))

  /** 图上的拆分单位（按 AR 分档计数用） */
  const breakdownOnMap = computed<Record<Side, BoxUnitView[]>>(() => ({
    axis: workbench.units
      .filter((unit) => unit.side === 'axis' && unit.specialized.includes('breakdown'))
      .map(toBoxUnit),
    soviet: workbench.units
      .filter((unit) => unit.side === 'soviet' && unit.specialized.includes('breakdown'))
      .map(toBoxUnit),
  }))

  /** 拆分单位盒的账本（把操作台的 `breakdownPool` 总数按 专规 1.8a 分档摊开；键 = 国籍前缀） */
  const breakdownLedger = computed<Record<Side, { ar: number; count: number }[]>>(() => {
    const prefix: Record<Side, string> = { axis: 'ax', soviet: 'su' }
    const build = (side: Side): { ar: number; count: number }[] => {
      const total = workbench.breakdownPool[prefix[side]] ?? 0
      const limits =
        rulesConstants.smolensk.counterLimits[side === 'axis' ? 'axisBreakdown' : 'sovietBreakdown']
      // 账本只有总数（操作台的 `breakdownPool` 以国籍为键）⇒ 按 专规 1.8a 各档上限**依次灌满**，
      // 余数落在最后一档；这是账本口径下的如实摊派（面板上同时显示 专规 1.8a 上限供核对）。
      let rest = total
      return limits.map((entry) => {
        const count = Math.max(0, Math.min(entry.count, rest))
        rest -= count
        return { ar: entry.ar, count }
      })
    }
    return { axis: build('axis'), soviet: build('soviet') }
  })

  /** 地图外空军盒成员（专规 1.4a） */
  const aircraftInBox = computed<Record<Side, BoxUnitView[]>>(() => {
    const members = workbench.airUnits.filter((air) =>
      workbench.airBoxMembers.includes(air.instanceId),
    )
    return {
      axis: members.filter((air) => air.side === 'axis').map(toBoxAirUnit),
      soviet: members.filter((air) => air.side === 'soviet').map(toBoxAirUnit),
    }
  })

  /** 边缘盒成员（专规 1.4b；仅苏方地面单位） */
  const edgeBoxUnits = computed<Record<EdgeBoxId, BoxUnitView[]>>(() => ({
    northeast: edgeBoxHeld.value.northeast.map(toBoxUnit),
    southeast: edgeBoxHeld.value.southeast.map(toBoxUnit),
  }))

  /** 编队收纳盒的成员（按操作台盘面回填名字） */
  const formationBoxInputs = computed(() =>
    Object.entries(formationBoxes.value).map(([formationId, box]) => ({
      formationId,
      side: box.side,
      members: box.memberIds
        .map(
          (id) =>
            workbench.units.find((unit) => unit.instanceId === id) ??
            workbench.deadPile.find((unit) => unit.instanceId === id),
        )
        .filter((unit): unit is ConsoleUnit => unit !== undefined)
        .map(toBoxUnit),
      onMapIds: box.onMapIds,
    })),
  )

  /* ────────────────────────────── 记录轨（查看 + 操作） ────────────────────────────── */

  /** 权威回合：有会话取会话，否则取本 store 的标记 */
  const turn = computed(() => session.records?.turn ?? markerTurn.value)
  /** 权威天气：有会话取会话，否则取本 store 的标记 */
  const weather = computed(
    () => session.records?.weather ?? { air: weatherMarker.value, ground: GROUND_ALWAYS_GOOD },
  )
  /** 权威铁路容量：有会话取会话，否则取本 store 的账本 */
  const railCapacity = computed<Record<Side, number>>(
    () => session.records?.railCapacity ?? railCapacityLedger.value,
  )
  /** 当日日期（回合轨给出；超出轨范围取首/末） */
  const date = computed(() => {
    const slot = markers.turnTrack.find((item) => item.turn === turn.value)
    return slot?.date ?? markers.turnTrack[markers.turnTrack.length - 1]?.date ?? ''
  })

  /** 记录轨事实（引擎视图的输入） */
  const trackFacts = computed(() => ({
    turn: turn.value,
    weather: weather.value,
    railCapacity: railCapacity.value,
  }))

  const turnTrack = computed(() => turnTrackView(trackFacts.value))
  const weatherTrack = computed(() => weatherTrackView(trackFacts.value))
  const railCapTrack = computed(() => railCapTrackView(trackFacts.value, date.value))

  /** 2.2 Turn End：推进回合标记（有会话时不越权改流程，只做计划核对） */
  function advanceTurnMarker(): boolean {
    const next = turn.value + 1
    const plan = planTurnMarkerAdvance(trackFacts.value, next)
    if (!plan.ok) {
      lastAction.value = { ok: false, rule: plan.rule, detail: plan.reason, scope: '记录轨·回合轨' }
      workbench.pushLog('danger', `回合标记无法推进：${plan.reason}（${plan.rule}）`, plan.rule)
      return false
    }
    if (session.records === null) markerTurn.value = next
    lastAction.value = {
      ok: true,
      rule: plan.rule,
      detail: plan.data.detail,
      scope: '记录轨·回合轨',
    }
    workbench.pushLog('info', plan.data.detail, plan.rule)
    return true
  }

  /** 专规 1.5：设定天气标记（受限 / 正常飞行） */
  function setWeatherMarker(air: 'normal' | 'limited'): void {
    weatherMarker.value = air
    const view = weatherTrackView({
      ...trackFacts.value,
      weather: { air, ground: GROUND_ALWAYS_GOOD },
    })
    lastAction.value = { ok: true, rule: view.rule, detail: view.note, scope: '记录轨·天气轨' }
    workbench.pushLog(
      'info',
      `天气标记 → ${air === 'normal' ? '正常飞行' : '受限飞行'}（${view.rule}）`,
      view.rule,
    )
  }

  /** 13.3b：设铁路容量标记（主轨 1–maxMain + 副轨 0–maxSub） */
  function setRailCapacity(side: Side, value: number): boolean {
    if (!railCapPositionValid(value)) {
      const reason = `railCapPositionOutOfTrack:${value}`
      lastAction.value = { ok: false, rule: '13.3b', detail: reason, scope: '记录轨·铁路容量轨' }
      workbench.pushLog('danger', `铁路容量轨位非法：${value}（13.3b）`, '13.3b')
      return false
    }
    if (session.records === null) {
      railCapacityLedger.value = { ...railCapacityLedger.value, [side]: value }
    }
    const expected = railCapTrack.value.sides.find((entry) => entry.side === side)?.onDate ?? value
    const detail =
      `${side === 'axis' ? '轴心国' : '苏联'}铁路容量标记 → ${value}（13.3b）；按日期（${date.value}）应为 ${expected}` +
      (expected === value ? '' : ' ⚠ 与日期不符（专规 1.2 的升级日）')
    lastAction.value = { ok: true, rule: '13.3b', detail, scope: '记录轨·铁路容量轨' }
    workbench.pushLog(expected === value ? 'info' : 'warning', detail, '13.3b')
    return true
  }

  /** 专规 1.2：按当日日期把双方容量设到表 1-1 的值（升级日前后各一套） */
  function applyRailCapacityForDate(): void {
    const view = railCapTrack.value
    for (const entry of view.sides) {
      if (session.records === null) {
        railCapacityLedger.value = { ...railCapacityLedger.value, [entry.side]: entry.onDate }
      }
    }
    const detail =
      `按 ${date.value} 重算：轴 ${view.sides[0]?.onDate ?? 0} / 苏 ${view.sides[1]?.onDate ?? 0}` +
      `（专规 1.2 表 1-1；升级日 ${view.boostDate}${view.boosted ? '，已生效' : '，未到'}）`
    lastAction.value = { ok: true, rule: '13.3b', detail, scope: '记录轨·铁路容量轨' }
    workbench.pushLog('info', detail, '13.3b')
  }

  /* ────────────────────────────── 容器名册（引擎视图） ────────────────────────────── */

  /** 全部盒的名册（与面板展示顺序一致） */
  const boxes = computed<readonly BoxView[]>(() =>
    allBoxViews({
      scenarioId: scenarioId.value,
      deadPile: deadPileUnits.value,
      alarmUnits: alarmDeadPileUnits.value,
      breakdownUnits: breakdownUnits.value,
      breakdownOnMap: breakdownOnMap.value,
      aircraftInBox: aircraftInBox.value,
      edgeBoxUnits: edgeBoxUnits.value,
      formationBoxes: formationBoxInputs.value,
      date: date.value,
    }),
  )

  /** 取某个盒（kind + 归属方；剧本抽取盒与边缘盒用 id 取） */
  function boxOf(kind: BoxKind, side?: Side): BoxView | null {
    return (
      boxes.value.find(
        (view) => view.kind === kind && (side === undefined || view.side === side),
      ) ?? null
    )
  }

  /** 取某个盒（按 id） */
  function boxById(id: string): BoxView | null {
    return boxes.value.find((view) => view.id === id) ?? null
  }

  /* ────────────────────────────── 辅助卡卡面（B12） ────────────────────────────── */

  /**
   * 一张辅助卡的**投影**：卡面图 + 每个分区里摆着哪些算子
   *
   * 数据侧只有"分区矩形"（`aux-cards.json`），引擎侧只有"盒名册"（`boxes`）——
   * 本投影把两者按 `REGION_OF_BOX` 对接：**分区 → 盒/栏 → 该栏的算子**。
   * 于是 `BoxCard.vue` 只画被给的东西（卡面 + 矩形 + 每格里的算子），不自己解释规则。
   *
   * 三件事如实标注、不臆造：
   *   · 分区**没有对应盒/栏**（如"标记存放"装的是标记不是单位）⇒ `units: []` + `note` 说明；
   *   · 对应到盒但**该盒栏位取不到**（剧本未提供）⇒ 同样留空并给 `note`；
   *   · 每张卡的图档名照抄数据（URL 由渲染侧 `encodeURI` 编码）。
   */
  /** 当前展开的那一张辅助卡（用户口径④：**同时只展开一张**）*/
  const cardOpenId = ref<string | null>(null)

  /**
   * 用户 2026-11-18（地图外盒）：**是否由贴图上的按钮显式请求「盒内动作」窗**
   *
   * 地图外盒的拆分池需要「选母单位 + AR + 数量（+ 初设落点）」这套多字段批量动作，
   * 贴图上无法用"点一枚算子"完成。改造前是**展开卡就自动顶窗**，看起来像贴图的重复弹窗；
   * 现在展开只开卡面，卡面上的「拆分取用…」按钮显式请求时才开窗（唯一入口）。
   */
  const cardWindowRequested = ref(false)

  /* ────────────────── C-2：盒卡**浮窗**（2026-11-26：托盘删除后，浮窗就是"展开"） ────────────────── */

  /**
   * 正在**浮窗**里看的那张卡（null＝没有浮窗）
   *
   * 用户 2026-11-26（v5 左栏）：底部托盘整条删除后，桌面端已经没有"点卡头展开"这条路
   * （`BoxCard` 全挂在 `display:none` 的 `.gt__box-anchors` 里）⇒ 浮窗就是新的"展开"：
   * 它一亮，等价于旧语义里"我在对这张盒做点什么"，盒内批量动作与拆分取用必须跟着它走。
   */
  const popupCardId = ref<string | null>(null)

  /** 打开 / 收起某张卡的浮窗（与 `cardOpenId` 互斥：同时只看一张） */
  function setPopupCard(id: string | null): void {
    popupCardId.value = id
    // 无论开还是关，上一次的显式请求都作废（关窗后再开，不该"记得"上次要开动作窗）
    cardWindowRequested.value = false
    if (id === null) return
    cardOpenId.value = null
  }

  /**
   * **当前焦点卡**（＝"展开"的那一张）
   *
   * 浮窗优先；没有浮窗时才认遗留的 `cardOpenId`（安卓盒面浮层仍会用它）。
   * 下面所有"这张卡管哪些盒 / 要不要开盒内动作窗 / 能不能拆分取用"一律以它为准，
   * 免得换了入口之后这些能力被悄悄带走。
   */
  const focusedCardId = computed<string | null>(() => popupCardId.value ?? cardOpenId.value)

  /** 展开/收起某一张卡（同时只展开一张） */
  function toggleCardOpen(id: string): void {
    cardOpenId.value = cardOpenId.value === id ? null : id
    popupCardId.value = null
    // 换卡 / 收起 ⇒ 上一次的显式请求作废（否则再展开会莫名其妙弹窗）
    cardWindowRequested.value = false
  }

  /** 贴图按钮显式请求打开当前卡的动作窗（只对需要多字段批量动作的卡有效） */
  function requestCardWindow(): boolean {
    const id = focusedCardId.value
    if (id === null) return false
    const card = cardViews.value.find((item) => item.id === id)
    // p47：死亡堆也允许由贴图上的「盒内动作…」按钮显式请求 430 动作窗
    if (card === undefined || (card.boxKind !== 'offboard' && card.boxKind !== 'dead_pile'))
      return false
    cardWindowRequested.value = true
    return true
  }

  /**
   * C-1：**当前展开的盒卡"管"哪些盒**（`boxKind` 集合；没展开卡 ⇒ `null`＝不过滤）
   *
   * 判据只来自数据（该卡的 `regions[].boxKind`）：展开"轴心死人堆"就只给死亡堆的动作，
   * 展开"轴心空军地图外盒"就只给空军盒的动作 —— 解决"展开任意卡都开同一套动作"的老毛病。
   * 没展开卡时返回 `null`（验证页/右栏那两份面板照旧全给，那是核对场景）。
   */
  const openCardBoxKinds = computed<readonly string[] | null>(() => {
    const id = focusedCardId.value
    if (id === null) return null
    const card = cardViews.value.find((item) => item.id === id)
    if (card === undefined) return null
    /*
     * ★ 修（2026-10-30）：这里原先直接返回 `region.kind`，而它是**数据侧的分区名**
     *   （`aux-cards.json` 的 `boxKind`：`dead_pile` / `air_box_active` / …）。
     *   面板 `showsBoxActions(kind)` 传的却是**引擎的盒名**（`BoxKind`：`deadPile` / `airBox` / …）
     *   ⇒ `['dead_pile'].includes('deadPile') === false`，**永不命中**。
     *   而对局台打开盒卡会话的唯一触发条件就是"展开着一张卡"（`map-view` 的 `containers` 会话），
     *   于是展开任何盒卡后**所有盒内动作都不渲染**：专规 1.4a 移出盒与免费整备、专规 1.4b 边缘盒进出、
     *   专规 1.6c 特殊补员掷骰、13.7 收纳、20.0a 拆分取用、死亡堆返场——整个会话只剩只读清单。
     *
     * 口径：**两种键都收**——归一后的引擎盒名（给 `showsBoxActions('deadPile')` 这类调用），
     *   以及原始分区名（给 `showsBoxActions('markers')` 这类"按分区"的调用；
     *   注意 `markers` 在 `REGION_OF_BOX` 里映射到 `deadPile`，直接取引擎名会认错）。
     */
    const keys = new Set<string>()
    for (const region of card.regions) {
      keys.add(region.kind)
      const mapped = boxOfRegion(region.kind)
      if (mapped !== null) keys.add(mapped.boxKind)
    }
    return [...keys]
  })

  /** C-1：当前展开卡的名字（会话框标题用；没展开 ⇒ `null`） */
  const openCardName = computed<string | null>(() => {
    const id = focusedCardId.value
    if (id === null) return null
    return cardViews.value.find((item) => item.id === id)?.name ?? null
  })
  const openCardSide = computed(
    () => cardViews.value.find((card) => card.id === focusedCardId.value)?.side ?? null,
  )

  const cardViews = computed<readonly AuxCardView[]>(() =>
    auxCards.cards.map((card) => {
      const side = card.side === 'axis' || card.side === 'soviet' ? card.side : null
      return {
        id: card.id,
        side,
        name: card.name,
        boxKind: card.boxKind,
        image: card.image,
        imageSize: card.imageSize,
        regions: card.regions.map((region) => {
          const target = boxOfRegion(region.boxKind)
          /*
           * B31c：运力记录轨的分区（不属于任何盒）——按**当前容量**点灯
           * （"1SP"…"10SP" 与 railCapCell 相同者 active；副轨 0T–3T 暂无事实来源 ⇒ 不点灯）
           */
          if (region.boxKind === 'capacity_track') {
            const num = region.label.replace(/[^0-9]/g, '')
            return {
              id: region.id,
              label: region.label,
              kind: region.boxKind,
              rect: region.rect,
              rule: '专规 1.2',
              units: [],
              note: null,
              // 只有**主轨**（1SP–10SP）能对当前容量点灯：副轨 0T–3T 本作暂无"剩余吨位"这一事实
              active: region.label.endsWith('SP') && num !== '' && num === railCapCell.value,
            }
          }
          if (target === null) {
            return {
              id: region.id,
              label: region.label,
              kind: region.boxKind,
              rect: region.rect,
              rule: '—',
              units: [],
              note: '该分区装的是标记 / 非名册内容，暂不铺算子',
            }
          }
          if (target.sectionId === null) {
            /*
             * ★ 批 D 切片 2（用户 9.16 #15）：**标记存放盒不再是空的** ——
             *   专规 3.5 的建造标记（剧本 1/2 各 3 枚）就存在这个盒里，放置时才二选一（桥 / 简易机场）。
             *   修前这里一律给空数组 + 一句"不对应盒的栏"，于是"标记盒确实是空的"（族⑤ 的原话）。
             *   口径：**未放置的**才是盒里的内容（已放置的在图上，由 `constructionMarkerPieces` 渲染）；
             *   苏方卡如实说明"建造标记是轴方专规 3.5"。
             */
            if (region.boxKind === 'markers') {
              const viewerSide = side ?? workbench.activeSide
              const axisSide = viewerSide === 'axis'
              const remaining = axisSide ? workbench.constructionMarkers : 0
              /*
               * 用户 2026-11-18（范围更正）：标记盒**只显示存量，不加按钮**。
               *   · 建造标记：使用入口在地图上（对有可用单位的格右键，专规 3.5），盒里只列未放置的枚数；
               *   · 预备标记：5.4a 的额度是**派生值**（`reservedHexes` 的格数），消耗即随单位模式变化；
               *     这里铺一枚官方贴图 + `badge` 写剩余数（5–14 枚逐个铺会溢出分区）。
               */
              const reserve = workbench.reserveMarkerStatusOf(viewerSide)
              const units = [
                ...Array.from({ length: remaining }, (_, index) => ({
                  unitId: `construction-marker:${index + 1}`,
                  name: '建造标记（放置时二选一：桥 13.8b / 简易机场 15.2）',
                  side: 'axis' as const,
                  sectionId: 'markers',
                  imageUrl: null,
                })),
                ...(reserve.cap > 0
                  ? [
                      {
                        unitId: `reserve-marker:${viewerSide}`,
                        name:
                          `预备标记 剩余 ${String(reserve.remaining)}/${String(reserve.cap)} 枚` +
                          '（5.4a：一格预备单位占 1 枚，同格堆叠不重复占）',
                        side: viewerSide,
                        sectionId: 'markers',
                        imageUrl: markerTextureUrl(MARKER_TEXTURES.reserve[viewerSide]),
                        badge: `×${String(reserve.remaining)}`,
                      },
                    ]
                  : []),
              ]
              return {
                id: region.id,
                label: region.label,
                kind: region.boxKind,
                rect: region.rect,
                rule: target.rule,
                units,
                note: axisSide
                  ? remaining === 0
                    ? '本剧本没有建造标记（专规 3.5：剧本 1/2 各 3 枚，其余 0 枚）'
                    : '建造标记在地图上对可用单位右键放置（专规 3.5）；盒里只显示未放置的枚数'
                  : '建造标记是轴方专规 3.5 的内容 ⇒ 苏方此盒无此项',
              }
            }
            return {
              id: region.id,
              label: region.label,
              kind: region.boxKind,
              rect: region.rect,
              rule: target.rule,
              units: [],
              note: '该分区不对应盒的栏（见 §4.7 的分区说明）',
            }
          }
          const box = boxOf(target.boxKind, side ?? undefined)
          const units = (box?.holdings ?? [])
            .filter((holding) => holding.sectionId === target.sectionId)
            // B31：每枚带好贴图 URL（组件不再自己拼文件名）
            .map((holding) => ({ ...holding, imageUrl: holdingImageUrlOf(holding) }))
          return {
            id: region.id,
            label: region.label,
            kind: region.boxKind,
            rect: region.rect,
            rule: target.rule,
            units,
            note: box === null ? '本剧本没有这一个盒（或该方不适用）' : null,
          }
        }),
      }
    }),
  )

  /**
   * 用户 2026-11-18：**展开这张卡还需不需要另开「盒内动作」窗**
   *
   * 死亡堆 / 空军盒的日常动作已经落在**盒贴图上**（左键选中、右键菜单）；
   * p47 起死亡堆另给「盒内动作…」显式入口：贴图按钮请求时才开 430 动作窗，
   * 展开本身仍不弹窗，避免同一件事有两个自动入口。
   * 地图外盒（`offboard`）：贴图已承载"选谁/看什么"，但拆分池的「母单位 + AR + 数量」
   * 多字段动作贴图做不到 ⇒ **只在贴图按钮显式请求时**开窗，展开本身不再弹。
   * 运力记录轨（`capacity_track`）：卡面就是**两条轨的当前格**，动作是"推标记 / 改容量"，
   * 由裁判面板与引擎按事件自动推，不是盒内批量动作 ⇒ **2026-11-26 起也不再开窗**
   * （否则左栏点"共"那一枚就会顶出一个几乎空的会话框）。
   * 其余盒（边缘盒 / 编队收纳 / 剧本抽取）仍有多字段批量动作 ⇒ 保留展开即开窗。
   */
  const openCardNeedsWindow = computed<boolean>(() => {
    const id = focusedCardId.value
    if (id === null) return false
    const card = cardViews.value.find((item) => item.id === id)
    if (card === undefined) return false
    if (card.boxKind === 'dead_pile') return cardWindowRequested.value
    if (card.boxKind === 'air_box') return false
    if (card.boxKind === 'capacity_track') return false
    if (card.boxKind === 'offboard') return cardWindowRequested.value
    return true
  })

  /**
   * 地图外盒贴图上的「拆分取用…」按钮是否该出现
   *
   * 判据：当前展开的是带拆分池分区的地图外盒，且此刻真有可拆的母单位（20.0 / 20.0a / 20.0b / 20.0g
   * 全部由 `canCreateBreakdownNow` 一处判）。不可用项不出现。
   */
  const breakdownFaceAvailable = computed<boolean>(() => {
    const id = focusedCardId.value
    if (id === null) return false
    const card = cardViews.value.find((item) => item.id === id)
    if (card === undefined || card.boxKind !== 'offboard') return false
    if (!card.regions.some((region) => region.kind === 'breakdown_pool')) return false
    return workbench.units.some((unit) => workbench.canCreateBreakdownNow(unit.instanceId))
  })

  /**
   * B31：盒内一枚算子的**贴图 URL**（用户口径 #12「盒里的算子要显示贴图」）
   *
   * 修前组件拿 `holding.unitId` 当图档名拼文件名 —— 而死亡堆 / 空军盒 / 边缘盒里那是**实例 id**，
   * 于是永远取不到图、只剩名字。这里按 **id 空间**逐个试：
   *   · 地面实例 → `counterImageUrlOf(unit)`（与地图同一条选图实现，自动选面）；
   *   · 飞机实例 → 同上（空军盒里的是飞机实例）；
   *   · 都不是（如拆分单位池的**库 id**）→ null（组件退回只写名字，不臆造文件名）。
   */
  function holdingImageUrlOf(holding: { unitId: string }): string | null {
    const ground = workbench.units.find((unit) => unit.instanceId === holding.unitId)
    if (ground !== undefined) return counterImageUrlOf(ground)
    const air = workbench.airUnits.find((item) => item.instanceId === holding.unitId)
    if (air !== undefined) return counterImageUrlOf(air)
    /*
     * ⑤（用户 2026-11-09）：**死亡堆的条目不在 `units` 里**（它们在 `workbench.deadPile`）。
     * 修前这里只查图上单位与飞机 ⇒ 死亡堆每一枚都取不到图（`imageUrl` 为 null），
     * 卡面只好画空占位 —— 这正是"死亡堆等盒显示为空框、里面有单位却看不到"的根因。
     */
    const dead = workbench.deadPile.find((entry) => entry.instanceId === holding.unitId)
    if (dead !== undefined) return counterImageUrlOf(dead)
    return null
  }

  /**
   * B31c：**双方共用**的卡（`side === null`，如运力记录轨）
   *
   * 与两侧的三张方别卡分开列：它的内容是"一条轨"，不属于任何一方。
   */
  const sharedCardViews = computed<readonly AuxCardView[]>(() =>
    cardViews.value.filter((card) => card.side === null),
  )

  /**
   * 用户 2026-11-18 阵营隔离：**切到对方视角时，原先展开/浮窗的对方盒立即收起**
   *
   * 只按列表过滤还不够——旧展开态（`cardOpenId` / `popupCardId`）仍会把对方盒的内容与
   * 右键菜单留在界面上，也可能让"盒内动作"会话继续挂着。共用盒（`side === null`）不受影响。
   */
  watch(
    () => hotseat.viewerSide,
    (side) => {
      const id = cardOpenId.value
      if (id !== null) {
        const card = cardViews.value.find((item) => item.id === id)
        if (card !== undefined && card.side !== null && card.side !== side) {
          cardOpenId.value = null
          cardWindowRequested.value = false
        }
      }
      const popup = popupCardId.value
      if (popup !== null) {
        const card = cardViews.value.find((item) => item.id === popup)
        if (card !== undefined && card.side !== null && card.side !== side) {
          popupCardId.value = null
        }
      }
    },
  )

  /**
   * B31c：**运力记录轨的当前格**（专规 1.2 / 13.3b）
   *
   * 用户 2026-09-16：「运力标记显示在这上面，**会根据当前使用情况自动推格子**」。
   * 判据只有一处：引擎的 `railCapTrackView` 给出的**当前容量**（`current`，随日期与专规 1.2 的
   * 升级日变化），不是界面自己算的。
   * 主轨（`1SP`–`10SP`）＝铁路容量；副轨（`0T`–`3T`）本作暂无"剩余吨位"这一事实 ⇒ 不点灯（如实）。
   */
  const railCapCell = computed<string | null>(() => {
    const side = workbench.activeSide
    const row = railCapTrack.value.sides.find((item) => item.side === side)
    return row === undefined ? null : String(row.current)
  })

  /** 该方的卡（界面按方分组显示） */
  function cardViewsOf(side: Side): readonly AuxCardView[] {
    return cardViews.value.filter((card) => card.side === side)
  }

  /* ────────────────────────────── 掷骰（唯一入口 rng.ts） ────────────────────────────── */

  /** 在 `[0, size)` 中均匀抽一个下标（抽取盒用；无取模偏差） */
  function pickFrom(size: number): number {
    const draw = pickIndex(workbench.rng, size)
    workbench.rng = draw.rng
    workbench.drawCount += 1
    return draw.value
  }

  /* ────────────────────────────── 专规 1.6c 特殊补员抽取 ────────────────────────────── */

  function specialReplRefusal(side: Side): string | null {
    // 1.6c 第二项（任一 Alarm / Aufk·Krd）要玩家从死亡堆候选里挑；没挑定之前不许再掷
    if (workbench.specialReplSecondPending !== null) return '1.6c 第二项还没从死亡堆里挑定'
    if (!workbench.actionAllowedNow('rein.specialRepl')) return '在增援的特殊补员环节掷表'
    if (side !== workbench.activeSide) return '只能掷本方的特殊补员表'
    if (!isSpecialReplAvailable(workbench.date)) return '8 月 19 日起停止特殊补员'
    if (workbench.hasSpecialReplDraw(side, workbench.turn)) return '本回合已掷表'
    return null
  }

  /**
   * 1.6c 第二项的**死亡堆候选**（玩家挑的那一格）
   *
   * 规则原文「…or **any one** Alarm unit (2.3a)」/「…any one Aufk/Krd battalion (3.3a)」：
   * 骰面只判「有这项」，具体哪一枚由玩家点选。候选清单来自掷表时落下的 `select` 台账，
   * 图与名字取当前死亡堆实例（与盒面同一套 `counterImageUrlOf`）。
   */
  const specialReplSecondPickItems = computed<
    { id: string; imageUrl: string | null; name: string; selected: boolean }[]
  >(() => {
    const pending = workbench.specialReplSecondPending
    if (pending === null) return []
    const views = deadPileUnits.value[pending.side]
    return pending.candidates.map((id) => {
      const view = views.find((item) => item.id === id)
      const unit = workbench.deadPile.find(
        (item): item is ConsoleUnit => !isAirDeadPileEntry(item) && item.instanceId === id,
      )
      return {
        id,
        imageUrl: unit === undefined ? null : counterImageUrlOf(unit),
        name: view?.name ?? unit?.name ?? id,
        selected: false,
      }
    })
  })

  /**
   * 专规 1.6c：结算一次特殊补员（苏方两项 / 轴方一项）
   *
   * 掷 1 骰 → 查特殊补员表 → 固定项「师随机重建」（在死亡堆的合格池里**用 rng 抽定**）
   * → 第二项（Supply Cache / 特种营）；无可用 ⇒ 作废。
   */
  function drawSpecialRepl(side: Side, fixedDie?: number): boolean {
    /*
     * 教学局（用户 2026-11-19 改口径）：**不掷 专规 1.6c 特殊补员**，也不给免费重建 ——
     * 重建演示改为「增援补员表发 Pax/Eq → 玩家在重建阶段花补员从死人堆重建」（13.5a）。
     * 只记一笔日志说明，不消耗骰子、不改任何状态。
     */
    if (fixedDie === undefined && tutorialFixedReinforcement.value) {
      // 记「本回合已掷」把 专规 1.6c 闸门清掉（不掷骰、不发任何东西），否则段落收束会卡住
      workbench.markSpecialReplDraw(side, workbench.turn)
      workbench.pushLog(
        'info',
        '教学：本局不掷特殊补员；重建用增援补员表发放的 Pax/Eq（13.5a）',
        '1.6c',
      )
      return true
    }
    const die0 = fixedDie
    /*
     * ★ 专规 1.6c 的**时机**（用户 2026-10-25「注意该操作时机」）：
     *   原文「Each turn **before 19 August**, the players also get to roll a die on their
     *   **Special Repl Table**…」——它发在**本方 B 增援段**的「特殊补员抽取」这一环
     *   （`ACTION_GATES['rein.specialRepl']` 的 `where` 只有
     *   `{ phase: 'reinforcement', segment: 'reinforcement.replRoll' }`，且**双方都有**：
     *   「the players」＋ 13.6b 的掷表也在本方增援阶段）。
     *   「19 August 起停止」是**第二道**闸门，由引擎按日期判（`isSpecialReplAvailable` /
     *   `planSpecialReplDraw` 的 `specialReplStoppedFrom`）——两道闸门各管一件事，不互相替代。
     */
    if (!workbench.requireAction('rein.specialRepl', '特殊补员抽取')) return false
    const refusal = specialReplRefusal(side)
    if (refusal !== null) {
      lastAction.value = {
        ok: false,
        rule: '1.6c',
        detail: refusal,
        scope: '1.6c 特殊补员',
      }
      specialReplLast.value = { side, die: null, ok: false, detail: refusal }
      workbench.pushLog('warning', refusal, '1.6c')
      return false
    }
    /*
     * 专规 1.6c 自掷自己的骰（原文「also get to roll a die on their Special Repl Table」）；
     * 专规 1.6b 的骰只归 专规 1.6b。`fixedDie` 仅供测试/AI 复现，正常路径不传。
     */
    const roll = die0 === undefined ? roll1d6(workbench.rng) : null
    const die = die0 ?? roll!.value.total
    const afterDie = roll === null ? workbench.rng : roll.rng
    /*
     * 1.6c 的两项：
     *   ① 苏方固定项「随机重建一个师」——候选池由引擎给，抽哪一枚用 rng（规则原文 random）；
     *   ② 第二项「Supply Cache 或 **any one** Alarm / Aufk·Krd」——单位**由玩家挑**：
     *      引擎在没拿到 `chosenSecondUnitId` 时只回候选（`choiceRequired`），不替玩家挑第一枚。
     */
    const base = {
      side,
      date: workbench.date,
      die,
      deadPile: deadPileUnits.value[side],
      alarmUnitIds: effectiveAlarmUnitIds.value,
      alarmQuotas: alarmQuotas.value,
      alarmInPlay: alarmInPlay.value,
    }
    // 先按「两项都未定」求一次：只为拿候选池（固定项的师池）
    const probe = planSpecialReplDraw(base)
    if (!probe.ok) return rejectSpecialRepl(probe.rule, probe.reason, die)
    const divisionPool = probe.data.pools.divisionCandidates
    const picked =
      side === 'soviet' && divisionPool.length > 0 ? pickIndex(afterDie, divisionPool.length) : null
    const divisionId = picked === null ? null : (divisionPool[picked.value] ?? null)
    // 骰与选师都吃 rng：两颗各记一次，顺序照旧（否则存档重放会错位）
    workbench.rng = afterDie
    if (roll !== null) workbench.drawCount += 1
    if (picked !== null && picked.rng !== afterDie) {
      workbench.rng = picked.rng
      workbench.drawCount += 1
    }
    // 专规 1.6c 自己的骰：留痕（专规 1.6b 的 variableRepl 条目不再携带它）
    workbench.variableReplSpecialDie = die

    // 再带上抽定的师求一次：第二项此时要么是 Cache / 作废，要么回候选清单
    const withDivision = planSpecialReplDraw({
      ...base,
      ...(divisionId === null ? {} : { chosenDivisionId: divisionId }),
    })
    if (!withDivision.ok) return rejectSpecialRepl(withDivision.rule, withDivision.reason, die)
    const second = withDivision.data.second
    if (second.kind === 'choiceRequired' && second.candidates.length > 1) {
      /*
       * 候选多于 1 枚 ⇒ 规则给的是「any one」，必须由玩家挑。这里只落一条 `select` 台账
       * （骰面 + 抽定的师 + 候选），**不登记任何返场、不记「已掷」**：
       * 玩家挑定后由 `confirmSpecialReplSecondNow` 带着这一枚一次性落盘。
       */
      workbench.recordSettlement({
        action: 'specialRepl',
        rule: '1.6c',
        side,
        data: {
          mode: 'select',
          die,
          divisionId,
          secondKind: side === 'axis' ? 'recon' : 'alarm',
          candidates: [...second.candidates],
        },
      })
      const detail =
        `1.6c：1 骰 ${die} ⇒ ${withDivision.data.table.label}；第二项由玩家从死亡堆 ` +
        `${String(second.candidates.length)} 枚候选里挑 1 枚（1.6c「any one」）`
      lastAction.value = { ok: true, rule: '1.6c', detail, scope: '1.6c 特殊补员' }
      specialReplLast.value = { side, die, ok: true, detail, grant: 'pending' }
      workbench.pushLog('info', detail, '1.6c')
      return true
    }
    // 候选 0 或 1 枚：规则上只有一种挑法（作废 / 就那一枚），直接落盘
    const autoSecond = second.kind === 'choiceRequired' ? second.candidates[0] : undefined
    const planned =
      autoSecond === undefined
        ? withDivision
        : planSpecialReplDraw({
            ...base,
            ...(divisionId === null ? {} : { chosenDivisionId: divisionId }),
            chosenSecondUnitId: autoSecond,
          })
    if (!planned.ok) return rejectSpecialRepl(planned.rule, planned.reason, die)
    return commitSpecialRepl({ side, die, plan: planned.data, mode: 'roll' })
  }

  /** 专规 1.6c：拒绝一次抽取（回执 / 留存 / 日志三处同源，避免各写一份） */
  function rejectSpecialRepl(rule: string, reason: string, die: number | null): false {
    lastAction.value = { ok: false, rule, detail: reason, scope: '1.6c 特殊补员' }
    specialReplLast.value = { side: workbench.activeSide, die, ok: false, detail: reason }
    workbench.pushLog('danger', `特殊补员被拒：${reason}（${rule}）`, rule)
    return false
  }

  /**
   * 专规 1.6c：把一份**已定**的抽取计划落盘（返场登记 + Cache 入账 + 标记已掷 + 台账）
   *
   * `mode: 'roll'`＝候选 ≤1 枚（规则上只有一种挑法）；`mode: 'confirm'`＝玩家从多枚候选里挑定。
   * 两条路径共用这一段落盘，免得"掷完"与"挑完"各写一份记账。
   */
  function commitSpecialRepl(input: {
    side: Side
    die: number
    plan: SpecialReplDrawPlan
    mode: 'roll' | 'confirm'
    chosenSecond?: string
  }): boolean {
    const { side, die, plan, mode } = input
    const returns = plan.patches
      .filter((patch) => patch.to === null)
      .map((patch) => ({
        instanceId: patch.unitId,
        ...(patch.steps === undefined ? {} : { steps: patch.steps }),
      }))
    if (returns.length > 0 && !workbench.registerSpecialReplReturns(returns)) {
      return rejectSpecialRepl('1.6c', '返场单位登记失败（死亡堆里已找不到）', die)
    }
    if (plan.second.kind === 'supplyCache') workbench.addSupplyCacheNow(side)
    workbench.markSpecialReplDraw(side, workbench.turn)
    const grant =
      plan.second.kind === 'supplyCache'
        ? 'supplyCache'
        : plan.second.kind === 'void'
          ? 'void'
          : 'unit'
    const divisionGranted = plan.division !== null
    workbench.recordSettlement({
      action: 'specialRepl',
      rule: '1.6c',
      side,
      // `roll`：吃掉 rng setter 记下的真实掷骰（1.6c 的 1 骰 + 苏方选师那 1 颗）。
      // `confirm`：没有新骰，显式给空表，免得把别人的 pending 骰记到这一笔上。
      ...(mode === 'confirm' ? { rolls: [] } : {}),
      data: {
        mode,
        die,
        grant,
        divisionGranted,
        returns: returns.map((item) => item.instanceId),
        ...(input.chosenSecond === undefined ? {} : { chosenSecond: input.chosenSecond }),
      },
    })
    // 判定阶段只出回执：返场单位已进"统一手牌"，落点在放置阶段点格给出
    const detail =
      returns.length === 0
        ? plan.detail
        : `${plan.detail}；${String(returns.length)} 枚返场单位已进手牌（放置阶段点格落位）`
    lastAction.value = { ok: true, rule: plan.rule, detail, scope: '1.6c 特殊补员' }
    specialReplLast.value = { side, die, ok: true, detail, grant, divisionGranted }
    workbench.pushLog('success', detail, plan.rule)
    return true
  }

  /**
   * 专规 1.6c：玩家从死亡堆候选里挑定第二项的那一枚（原文 `any one`）
   *
   * 只接受掷表时落下的 `select` 台账里列出的候选（不在清单内＝规则上不可选，直接拒）；
   * 挑定后与「掷完」走同一段落盘，并把返场单位立刻点亮第一枚的落点。
   */
  function confirmSpecialReplSecondNow(instanceId: string): boolean {
    const pending = workbench.specialReplSecondPending
    if (pending === null) return false
    if (pending.side !== workbench.activeSide) {
      workbench.pushLog('warning', '1.6c：只能由掷表的一方挑定第二项', '1.6c')
      return false
    }
    if (!pending.candidates.includes(instanceId)) {
      lastAction.value = {
        ok: false,
        rule: '1.6c',
        detail: '该单位不在死亡堆候选清单内（1.6c「any one」只限候选那一批）',
        scope: '1.6c 特殊补员',
      }
      workbench.pushLog('warning', '1.6c：这一枚不在死亡堆候选清单内', '1.6c')
      return false
    }
    const planned = planSpecialReplDraw({
      side: pending.side,
      date: workbench.date,
      die: pending.die,
      deadPile: deadPileUnits.value[pending.side],
      alarmUnitIds: effectiveAlarmUnitIds.value,
      alarmQuotas: alarmQuotas.value,
      alarmInPlay: alarmInPlay.value,
      ...(pending.divisionId === null ? {} : { chosenDivisionId: pending.divisionId }),
      chosenSecondUnitId: instanceId,
    })
    if (!planned.ok) return rejectSpecialRepl(planned.rule, planned.reason, pending.die)
    const ok = commitSpecialRepl({
      side: pending.side,
      die: pending.die,
      plan: planned.data,
      mode: 'confirm',
      chosenSecond: instanceId,
    })
    if (ok && workbench.rollPlacementOpen && workbench.specialReplPending.length > 0) {
      workbench.beginSpecialReplPlaceHexPickNow(0)
    }
    return ok
  }

  /* ───────────────────────── 专规 2.3c 两次免费重建 ───────────────────────── */

  /** 数据侧标签 → 界面短标（`IL.2` / `HQ/炮`） */
  function frontalFreeSlotText(label: string): string {
    return /^IL\.2$/i.test(label) ? 'IL.2' : 'HQ/炮'
  }

  /**
   * 本批某槽是否已用过——**键存进 workbench 的 `automaticPhaseKeys`**（与 1.6c 掷表键同源）
   *
   * 不能在本 store 里另起一个 `ref`：这份账本必须随盘面存档、并在「重开/换剧本」时一起归零，
   * 否则读档后同一批的两个槽会重新变成可点（凭空多一次免费重建），换剧本后又会永久显示已用。
   */
  function frontalFreeUsedKey(date: string, label: string): string {
    return `frontalFree:${date}|${label}`
  }

  function frontalFreeUsedNow(date: string, label: string): boolean {
    return workbench.automaticPhaseKeys.includes(frontalFreeUsedKey(date, label))
  }

  /** 当前展开的槽（点一下虚线格才展开死亡堆候选；`null`＝都收起） */
  const frontalFreeSlotOpen = ref<string | null>(null)

  /**
   * 某槽此刻可挑的死亡堆单位（图与名字与盒面同源：`counterImageUrlOf`）
   *
   * 判据只有一处：共享层的 `matchesFreeRebuildLabel`（与领取时列候选同一份）。
   * 另按 13.5c 排除不可重建的条目（补员算子 / 拆分单位池 / 永久移出 / 设施）。
   */
  function frontalFreeCandidatesOf(
    label: string,
  ): { id: string; name: string; imageUrl: string | null; isAir: boolean }[] {
    const batch = workbench.frontalReservesToday
    if (batch === null) return []
    return workbench.deadPile
      .filter(
        (entry) =>
          entry.side === 'soviet' &&
          matchesFreeRebuildLabel(entry, label) &&
          (isAirDeadPileEntry(entry) || deadPileDispositionOf(entry) === 'deadPile'),
      )
      .map((entry) => ({
        id: entry.instanceId,
        name: entry.name,
        imageUrl: counterImageUrlOf(entry),
        isAir: isAirDeadPileEntry(entry),
      }))
  }

  /**
   * 专规 2.3c 的两次免费重建：`IL.2` 一次 ＋（`HQ` 或火炮）一次（玩家挑，共 1 RE）
   *
   * 原文「Two free rebuilds: an IL.2 air unit and either an HQ or an artillery unit (player's
   * choice)」⇒ 两个槽各 1 次；`HQ/炮` 那槽是**二选一**，不是 HQ 与炮各一次。
   * 只在当日这批已领取时存在；死亡堆里没有合格单位 ⇒ 当期作废（与 1.6c「no rebuild！」同）。
   */
  const frontalFreeOffers = computed<
    { label: string; text: string; used: boolean; candidates: number }[]
  >(() => {
    const batch = workbench.frontalReservesToday
    if (batch === null || !workbench.rollPlacementOpen) return []
    if (!workbench.frontalReservesClaimed.includes(batch.date)) return []
    return batch.freeRebuilds.map((label) => ({
      label,
      text: frontalFreeSlotText(label),
      used: frontalFreeUsedNow(batch.date, label),
      candidates: frontalFreeCandidatesOf(label).length,
    }))
  })

  /** 点虚线格：展开 / 收起该槽的死亡堆候选 */
  function openFrontalFreeSlotNow(label: string | null): void {
    frontalFreeSlotOpen.value = label !== null && frontalFreeSlotOpen.value === label ? null : label
  }

  /** 免费重建被拒（回执 / 日志两处同源） */
  function refuseFrontalFree(reason: string): false {
    lastAction.value = { ok: false, rule: '2.3c', detail: reason, scope: '2.3c 免费重建' }
    workbench.pushLog('warning', `免费重建被拒：${reason}（专规 2.3c）`, '2.3c')
    return false
  }

  /**
   * 挑定某槽里的某一枚 → 立刻点地图选落点
   *
   * 落点按专规 2.1 的两句原文（Errata 只把「SP」与「换装单位」指到 2.1 的两条 bullet，
   * 免费重建本身是 special repl，落点就是 bullet 2）：
   * · 飞机：`New and rebuilt air units appear Active at any airfield in trace supply`
   *   ⇒ `ownAirBaseHexes`（本方机场＋trace supply）；
   * · 地面：`Pax, Eq, special repls, and breakout returns arrive at any HQs able to get trace
   *   supply by direct draw, or else in any map-edge supply source hexes`
   *   ⇒ `replInitialPlacementHexesFor.pax`（与 1.6c 特殊补员返场同一处判据）。
   * 通规 13.5a 的「HQ 2 格内」是**付补员**的常规重建，不付补员的 special repl 不走那条。
   */
  function pickFrontalFreeRebuildNow(label: string, instanceId: string): boolean {
    const batch = workbench.frontalReservesToday
    if (batch === null || !batch.freeRebuilds.includes(label)) {
      return refuseFrontalFree('此刻没有这一批方面军预备队免费重建')
    }
    if (!workbench.frontalReservesClaimed.includes(batch.date)) {
      return refuseFrontalFree(`本批 ${batch.date} 还没领取`)
    }
    if (!workbench.rollPlacementOpen) {
      return refuseFrontalFree('放置阶段未开（判定没走完）')
    }
    if (frontalFreeUsedNow(batch.date, label)) {
      return refuseFrontalFree(
        `本批 ${batch.date} 的「${frontalFreeSlotText(label)}」已经重建过（每槽只 1 次）`,
      )
    }
    const unit = workbench.deadPile.find((entry) => entry.instanceId === instanceId)
    if (unit === undefined || !matchesFreeRebuildLabel(unit, label)) {
      return refuseFrontalFree('死亡堆里没有这一枚合格单位（当期作废）')
    }
    const isAir = isAirDeadPileEntry(unit)
    const candidates = isAir
      ? workbench.ownAirBaseHexes
      : workbench.replInitialPlacementHexesFor.pax
    if (candidates.length === 0) {
      return refuseFrontalFree(
        isAir
          ? '没有在 trace supply 内的本方机场（专规 2.1）'
          : '没有可落位的格（专规 2.1：能直接拖取追溯补给的 HQ，否则图边补给源格）',
      )
    }
    workbench.beginHexPick({
      label: `2.3c 免费重建 · ${unit.name}`,
      rule: '2.3c',
      candidates: candidates.map((hex) => ({ ...hex })),
      apply: (hex) => placeFrontalFreeRebuildNow(batch.date, label, instanceId, hex),
    })
    frontalFreeSlotOpen.value = null
    return true
  }

  /**
   * 落图：从死亡堆返场（**不扣 Pax/Eq**，满印军力）
   *
   * 专规 2.3c 未写"减损返场"（1.6c 才明文 −1 军力）⇒ 按满印值重建；
   * 落位后本批该槽记为已用，当期不再出现。
   */
  function placeFrontalFreeRebuildNow(
    date: string,
    label: string,
    instanceId: string,
    hex: HexRef,
  ): boolean {
    const unit = workbench.deadPile.find((entry) => entry.instanceId === instanceId)
    if (unit === undefined) return refuseFrontalFree('死亡堆里已找不到这一枚')
    const ok = workbench.returnFromDeadPileNow({
      instanceId,
      hexText: `${hex.col}.${hex.row}`,
      steps: isAirDeadPileEntry(unit) ? airPrintedStepsOf(unit) : unit.printedSteps,
      rule: '2.3c',
    })
    if (!ok) return false
    workbench.automaticPhaseKeys = [
      ...workbench.automaticPhaseKeys,
      frontalFreeUsedKey(date, label),
    ]
    const detail = `${unit.name} 免费重建（${frontalFreeSlotText(label)}，不扣 Pax/Eq，满印军力）`
    lastAction.value = { ok: true, rule: '2.3c', detail, scope: '2.3c 免费重建' }
    return true
  }

  /*
   * 段末清账：本批免费重建没用尽 ⇒ 当期作废、不结转（专规 2.3c「must be taken right away
   * (no saving for later)」）。只记一笔日志，不挡「结束本段」——原文禁的是"留到以后"。
   */
  watch(
    () => workbench.segmentStep?.id ?? null,
    (next, prior) => {
      frontalFreeSlotOpen.value = null
      if (prior !== 'reinforcement.replRoll' || next === 'reinforcement.replRoll') return
      const batch = workbench.frontalReservesToday
      if (batch === null) return
      const unused = batch.freeRebuilds.filter((label) => !frontalFreeUsedNow(batch.date, label))
      if (unused.length === 0) return
      workbench.pushLog(
        'warning',
        `${batch.date} 的免费重建没用尽（${unused.map(frontalFreeSlotText).join('、')}）` +
          `⇒ 当期作废，不结转（专规 2.3c）`,
        '2.3c',
      )
    },
  )

  /**
   * 增援段「一次检定」：专规 1.6b 掷表 + 专规 1.6c 结算登记（单入口，专规 1.6c 一笔事务）
   *
   * 次序照原文：专规 1.6b 先掷（它带着 专规 1.6c 那颗骰），再在同一颗骰上结算 专规 1.6c。
   * 专规 1.6c 的骰、抽取、返场登记、Cache 入账在 `drawSpecialRepl` 内是全有或全无：
   * 登记失败时 rng / drawCount / 死亡堆 / 待落位 / Cache 都不动，只留一条明确原因。
   */
  function runReinforcementCheckNow(): boolean {
    if (!workbench.variableReplRolled && !workbench.rollVariableReplNow()) return false
    // 专规 1.6c 独立一掷：不传 专规 1.6b 的骰面
    const drew = drawSpecialRepl(workbench.activeSide)
    if (!drew) return false
    /*
     * 专规 1.6c 掷完即落位：登记完成后若已在放置态且有返场单位，直接把地图点亮（第一枚），
     * 不再要求玩家先点手牌或点「开始放置」。Cache 只入账，不进手牌，因此不会走到这里。
     * 专规 2.3c 尚未领取等闸门未开时保持手牌，闸门一开就按原手牌流程点格。
     */
    if (workbench.rollPlacementOpen && workbench.specialReplPending.length > 0) {
      workbench.beginSpecialReplPlaceHexPickNow(0)
    }
    return true
  }

  /** 返场落点：优先取操作台当前选中的格（没有则让裁判手工摆） */
  function newHexForReturn(): string | null {
    const selected = workbench.selectedUnit?.hex
    return selected === undefined ? null : `${selected.col}.${selected.row}`
  }

  /* ────────────────────────────── 拆分单位盒取用 ────────────────────────────── */

  /**
   * 20.0 / 20.0a–g：从盒里取一枚拆分单位给指定母单位（创建拆分单位）
   *
   * ★ 修（2026-10-30）：这里原先由**调用方**传 `timing`（面板写死 `'startMove'`），
   *   等于让界面替规则宣称"此刻正是开始移动"，引擎那道 20.0a 判据（`BREAKDOWN_CREATE_TIMINGS`
   *   只做枚举校验）就永远通过 ⇒ **任何环节**都能从盒里取拆分单位。
   *   20.0a 原文：「多军力单位在**开始移动、战后推进或战后撤退**时，可以创建一个或多个拆分单位。
   *   **只有在这些时机**才能创建拆分单位。」
   *   现在两件事都改由**事实**决定：
   *     ① 环节闸 `move.breakdown`（与 `createBreakdownNow` 同一道）；
   *     ② 时机取 store 的事件账本 `breakdownTimingOf`（由真实事件开窗），不在账本里即拒。
   */
  function takeBreakdown(input: {
    parentInstanceId: string
    breakdownAr: number
    /** 20.0：「一个或多个」——一次取几枚（缺省 1）；上限由引擎按军力/池量判 */
    count?: number
    /**
     * 专规 4.3（可选）A：初设拆团的落点（须在母师两格内）
     *
     * 只在 `timing === 'setupWiggle'` 时接受；未传（或其它时机）⇒ 摆到母单位所在格（20.0 原行为）。
     */
    targetHex?: HexRef
  }): boolean {
    const parentUnit = workbench.units.find((unit) => unit.instanceId === input.parentInstanceId)
    if (parentUnit === undefined) {
      lastAction.value = { ok: false, rule: '20.0', detail: '母单位不在图上', scope: '拆分单位盒' }
      return false
    }
    const timing = workbench.breakdownTimingOf(parentUnit.instanceId)
    if (timing === null) {
      const detail =
        `${parentUnit.name} 此刻不在 20.0a 的创建时机里` +
        '（只有「开始移动 / 战后推进 / 战后撤退」这三个时机能创建拆分单位）'
      lastAction.value = { ok: false, rule: '20.0a', detail, scope: '拆分单位盒' }
      workbench.pushLog('warning', detail, '20.0a')
      return false
    }
    /*
     * 专规 4.3（可选）A：初设拆团与 20.0a 的三个时机不同——
     *   · 不走 `move.breakdown` 环节闸（初设不是移动环节）；
     *   · 落点由玩家在地图上选，须在母师**两格内**；
     *   · 每个母师只能拆一个团（本函数一次只接 1 枚）。
     * 未勾定 4.3 时 `breakdownTimingOf` 不会给出 `setupWiggle` ⇒ 本段不可达。
     */
    const setupWiggle = timing === 'setupWiggle'
    if (setupWiggle) {
      if (!workbench.initialSetupInProgress) {
        lastAction.value = {
          ok: false,
          rule: '4.3',
          detail: '初设已结束，不能再用 4.3 拆团',
          scope: '拆分单位盒',
        }
        return false
      }
      if (input.count !== undefined && input.count !== 1) {
        const detail = '专规 4.3：每个师只能拆一个团（一次 1 枚）'
        lastAction.value = { ok: false, rule: '4.3', detail, scope: '拆分单位盒' }
        workbench.pushLog('warning', detail, '4.3')
        return false
      }
      const target = input.targetHex
      const legal =
        target !== undefined &&
        workbench
          .setupBreakdownCandidates(parentUnit.instanceId)
          .some((hex) => sameHex(hex, target))
      if (!legal) {
        const detail = '专规 4.3：拆分团的落点须在母师两格内（先在地图上选落点）'
        lastAction.value = { ok: false, rule: '4.3', detail, scope: '拆分单位盒' }
        workbench.pushLog('warning', detail, '4.3')
        return false
      }
    } else if (!workbench.requireAction('move.breakdown', '取用拆分单位')) {
      return false
    }
    const box = boxOf('breakdownBox', parentUnit.side)
    const slots = (box as { slots?: readonly BreakdownPoolSlot[] } | null)?.slots ?? []
    const parent: BreakdownCreateRequest['parent'] = {
      id: parentUnit.instanceId,
      side: parentUnit.side,
      nationality: parentUnit.side === 'axis' ? 'german' : 'soviet',
      classKind: parentUnit.combatClass,
      ar: parentUnit.faces.combat.ar,
      steps: parentUnit.steps,
      printedSteps: parentUnit.printedSteps,
      dg: parentUnit.mode.dg,
      internalStocks: parentUnit.internalStocks,
      // 20.0c：子算子必须与母单位**同模式** ⇒ 取母单位当前的模式（修前写死 'combat'，
      //        在移动模式的母单位上拆出来的子算子会变成战斗模式，违反 20.0c）
      mode: parentUnit.mode.mode,
    }
    const breakdown: BreakdownCreateRequest['breakdown'] = {
      id: `breakdown-ar${input.breakdownAr}`,
      side: parentUnit.side,
      nationality: parent.nationality,
      classKind: 'other',
      ar: input.breakdownAr,
      steps: rulesConstants.breakdown.breakdownSteps,
      printedSteps: rulesConstants.breakdown.breakdownSteps,
      dg: parent.dg,
      internalStocks: parent.internalStocks,
      mode: parent.mode,
    }
    const plan = planBreakdownTake({
      side: parentUnit.side,
      parent,
      breakdown,
      // 时机来自事件账本（见函数开头的说明），不再由调用方自报
      timing,
      slots,
      ...(input.count === undefined ? {} : { count: input.count }),
    })
    if (!plan.ok) {
      lastAction.value = { ok: false, rule: plan.rule, detail: plan.reason, scope: '拆分单位盒' }
      workbench.pushLog('danger', `拆分单位取用被拒：${plan.reason}（${plan.rule}）`, plan.rule)
      return false
    }
    /*
     * 20.0：取用 = **从盒里拿一枚算子摆到母单位所在格**。
     *
     * ★ 原先这里只做「母单位 −1 军力、池 −1」并打一句「拆出 1 个拆分单位」，
     *   盘面上却根本不出现算子（`units` 没变）——账扣了、子没出。
     * ★ 先在**扣账之前**确认算子库里有对应 AR 的拆分单位：否则会留下
     *   「账已扣、子落不下」的半截状态。
     */
    const record = unitChoices(parentUnit.side).find(
      (item) => item.branch === 'breakdown' && item.factors?.combat?.ar === input.breakdownAr,
    )
    if (record === undefined) {
      const detail = `算子库中没有 AR${input.breakdownAr} 的拆分单位（20.0g：同国籍池）`
      lastAction.value = { ok: false, rule: '20.0g', detail, scope: '拆分单位盒' }
      workbench.pushLog('danger', detail, '20.0g')
      return false
    }
    // 落盘：母单位 −N 军力、池 −N（20.0：如同战斗损失、不耗 MP），并**摆出 N 枚拆分单位算子**
    parentUnit.steps = plan.data.parentStepsAfter
    const prefix = parentUnit.side === 'axis' ? 'ax' : 'su'
    workbench.breakdownPool = {
      ...workbench.breakdownPool,
      [prefix]: Math.max(0, (workbench.breakdownPool[prefix] ?? 0) - plan.data.count),
    }
    for (let index = 0; index < plan.data.count; index += 1) {
      const child = toConsoleUnit({
        record,
        instanceId: createId('brk'),
        // 专规 4.3：初设拆团落在玩家选的格（已验在母师两格内）；其余时机仍落母单位格
        hex: {
          ...(setupWiggle && input.targetHex !== undefined ? input.targetHex : parentUnit.hex),
        },
        side: parentUnit.side,
        face: parentUnit.mode.mode === 'move' ? 'move' : 'combat',
      })
      // 20.0c：标记与模式同母单位（DG / 进击 / 朝向），部队储备也照抄
      child.mode = {
        ...child.mode,
        orientation: parentUnit.mode.orientation,
        dg: parentUnit.mode.dg,
        exploit: parentUnit.mode.exploit,
      }
      child.internalStocks = parentUnit.internalStocks
      workbench.units.push(child)
    }
    if (setupWiggle) {
      // 4.3 A：本师已用掉一个拆团名额（上限 6 个师，见 workbench.setupWiggleRemaining）
      workbench.setupWiggleParents = [...workbench.setupWiggleParents, parentUnit.instanceId]
    }
    const wiggleTarget = setupWiggle ? input.targetHex : undefined
    lastAction.value = {
      ok: true,
      rule: plan.rule,
      detail:
        wiggleTarget === undefined
          ? plan.data.detail
          : `${plan.data.detail}；专规 4.3：落点 ${wiggleTarget.col}.${wiggleTarget.row}（母师两格内）`,
      scope: '拆分单位盒',
    }
    workbench.pushLog('success', lastAction.value.detail, plan.rule)
    return true
  }

  /* ────────────────────────────── 剧本抽取盒（编队抽签） ────────────────────────────── */

  /** 该剧本的抽取盒视图（`BoxView` 是平铺接口，富字段取回 `ScenarioDrawBoxView`） */
  const scenarioDrawBox = computed<ScenarioDrawBoxView | null>(() => {
    const view = boxes.value.find((box) => box.kind === 'scenarioDrawBox')
    return (view as ScenarioDrawBoxView | undefined) ?? null
  })

  /**
   * 抽签：在池内用 rng 均匀抽 `count` 个编队（不重复）
   *
   * 规则原文只给「入杯名单＝池成员」与「抽几个」，未逐条列出抽中者 ⇒ 由本次抽签决定。
   *
   * ★ `poolScenarioId`（第六批 §6-A）：池**按初设源剧本**取（1–2 / 3–4 / 5–6 共用初设，
   *   而 `formations.json` 的 `sources` 只标在源剧本上 ⇒ 剧本 2 直接取池会是空的）；
   *   结果仍记在**当前剧本**名下（界面与 `pendingShiftWestPlacements` 都按当前剧本读）。
   */
  /**
   * ch10「4 **others**」/ ch11「5 **others**」：本剧本**其它组**已抽中的编队
   *
   * 原文是「抽 4 个…；**另**抽 4 个…」⇒ 一个师不能同时进两组（同一个师既西移三格又做
   * Mtr↔Aufk 互换是规则没写的效果）。修前各组各自从**整池**抽 ⇒ 实测 A/B 两组都抽到了
   * `29 Mtr Div`（重叠期望 ≈ 4×4/12 ≈ 1.3 个）。
   */
  function drawnByOtherGroups(kind: string): readonly string[] {
    const rows = drawResults.value[scenarioId.value] ?? []
    return rows.filter((row) => row.kind !== kind).flatMap((row) => row.formationIds)
  }

  function drawFormations(
    group: ScenarioDrawGroup,
    reduced = false,
    poolScenarioId?: string,
    /** 附加排除（调用方已知"这些不该再被抽到"） */
    exclude: readonly string[] = [],
  ): string[] {
    const excluded = new Set([...drawnByOtherGroups(group.kind), ...exclude])
    const pool = axisDrawPool(poolScenarioId ?? scenarioId.value)
      .map((entry) => entry.formationId)
      .filter((formationId) => !excluded.has(formationId))
    const count = reduced
      ? pool.length > 0
        ? Math.min(pool.length, Math.ceil(group.count / 2))
        : 0
      : group.count
    const remaining = [...pool]
    const drawn: string[] = []
    for (let index = 0; index < count && remaining.length > 0; index += 1) {
      const picked = pickFrom(remaining.length)
      const [formationId] = remaining.splice(picked, 1)
      if (formationId !== undefined) drawn.push(formationId)
    }
    const record = drawResults.value[scenarioId.value] ?? []
    drawResults.value = {
      ...drawResults.value,
      [scenarioId.value]: [
        ...record.filter((item) => item.kind !== group.kind),
        {
          kind: group.kind,
          formationIds: drawn,
          detail: `${group.label}：抽中 ${drawn.join('、')}`,
        },
      ],
    }
    const detail = `${scenarioId.value} 号剧本 ${group.label}：从 ${pool.length} 个入杯编队中抽中 ${drawn.join('、')}（${group.rule}）`
    lastAction.value = { ok: true, rule: group.rule, detail, scope: '剧本抽取盒' }
    workbench.pushLog('info', detail, '剧本页·编队抽签')
    return drawn
  }

  /** 该剧本某组已抽中的名单 */
  function drawnOf(group: ScenarioDrawGroup): string[] {
    return (
      drawResults.value[scenarioId.value]?.find((item) => item.kind === group.kind)?.formationIds ??
      []
    )
  }

  /** ch10/ch11：本局是否**已经抽过签**（抽签只在初设确认后执行一次，之后永久收起） */
  const setupDrawsExecuted = computed(
    () =>
      setupDrawGroups.value.length === 0 || (drawResults.value[scenarioId.value] ?? []).length > 0,
  )

  /** ch10/ch11：当前新局的抽签与处置共同决定初设是否完成。 */
  const setupDrawProgress = computed(() =>
    assessSetupDrawProgress({
      groups: setupDrawGroups.value,
      draws: drawResults.value[scenarioId.value] ?? [],
      outcomes: formationDrawOutcomes.value,
      shiftHexes: drawShiftHexText.value,
    }),
  )

  /**
   * ch10：**点地图选某个抽中编队的西移落点**（B27 通用待点格）
   *
   * 历史入口（B27 通用待点格）：仅当台账里缺落点（旧存档/旧流程）时兜底。
   *   ch10 的正常路径已由引擎按 `edges.road` 自动算落点（`runSetupDrawsNow`）；
   *   无合法道路落点 ⇒ 该师留在锚点并记 `roadGaps`，**不再需要玩家点地图**。
   */
  function beginDrawShiftHexPickNow(formationId: string): void {
    workbench.beginHexPick({
      label: `西移落点（${formationId}）`,
      rule: 'ch10 Formation Chit Draw',
      candidates: 'any',
      apply: (hex) => {
        drawShiftHexText.value = {
          ...drawShiftHexText.value,
          [formationId]: `${hex.col}.${hex.row}`,
        }
        return true
      },
    })
  }

  /** 该编队已选的西移落点（无则 null） */
  function drawShiftHexOf(formationId: string): string | null {
    return drawShiftHexText.value[formationId] ?? null
  }

  /**
   * I②：该编队的**组成**一句人话（面板只读显示；判据在引擎 `deriveDrawComposition`）
   *
   * 推不出来时如实给"（组成推不出来：<原因>）"——不静默留空，也不替它猜。
   */
  function drawCompositionNoteOf(formationId: string): string {
    const derived = deriveFactsFor(formationId)
    return derived === null ? '（组成推不出来：见日志）' : derived.note
  }

  /**
   * 落盘抽签结果（三项处置）
   *
   * ★ 用户 2026-09-18 报告第 5 条起，`facts` **不再要求调用方注入**：缺哪个编队的组成就用
   *   `deriveFactsFor` 从**初设索引**自动推（判据在引擎 `deriveDrawComposition`）；
   *   传入的 facts 仍是**覆盖**（验证页/裁判用）。
   *   · shiftWest：按已选落点实际移动抽中师，所有成员和落点核对后才写处置回执；
   *   · moveMode：把抽中师的**战斗**单位转为 Move Mode；
   *   · mtrAufkSwap / deadPileKrd / deadPileAufk：把指定单位送进死亡堆 / 从死亡堆返场
   *     （返场落点＝该编队初设行里的图上格号，不再写死）。
   */
  function applyDraw(
    group: ScenarioDrawGroup,
    facts: Record<
      string,
      {
        mtrRegimentUnitId?: string
        aufkBattalionUnitId?: string
        krdBattalionUnitId?: string
        combatUnitIds?: readonly string[]
        /** 调用方直接给的西移落点（`列.行`） */
        shiftHexText?: string
        /** 自动推出的图上落点（`列.行`；初设行的固定格号） */
        anchorHexText?: string
      }
    > = {},
  ): boolean {
    const drawn = drawnOf(group)
    if (drawn.length === 0) {
      lastAction.value = {
        ok: false,
        rule: group.rule,
        detail: '尚未抽签（请先抽签）',
        scope: '剧本抽取盒',
      }
      return false
    }
    // ch10：旧的应用入口也必须实际移动，不能仅凭抽签计划记成已摆位。
    if (group.kind === 'shiftWest') {
      const placements = drawn.map((formationId) => {
        const hexText = facts[formationId]?.shiftHexText ?? drawShiftHexText.value[formationId]
        return {
          formationId,
          unitIds: deriveFactsFor(formationId, 'shiftWest')?.onMapInstanceIds ?? [],
          hex: parseHexOf(hexText ?? ''),
          hexText,
        }
      })
      const valid = validateSetupShiftCommit({
        placements,
        onMapIds: workbench.units.map((unit) => unit.instanceId),
      })
      if (!valid.ok) {
        lastAction.value = {
          ok: false,
          rule: valid.rule,
          detail: valid.reason,
          scope: '剧本抽取盒',
        }
        return false
      }
      for (const item of placements) {
        if (!applyShiftWestAtNow(item.formationId, item.hexText!)) return false
      }
      return true
    }
    // 已提交的非西移处置不能重复移入/返场；西移的改点仍走专用摆位入口。
    if (
      assessSetupDrawProgress({
        groups: [{ ...group, count: drawn.length }],
        draws: [{ kind: group.kind, formationIds: drawn }],
        outcomes: formationDrawOutcomes.value,
        shiftHexes: drawShiftHexText.value,
      }).complete
    ) {
      lastAction.value = {
        ok: true,
        rule: group.rule,
        detail: `${group.label}：已完成处置，保留原结果`,
        scope: '剧本抽取盒',
      }
      return true
    }
    /*
     * ★ 用户 2026-09-18 报告第 5 条：**组成不再要求调用方（玩家）注入** ——
     *   调用方没给某个编队的组成事实时，就从**初设索引**自动推出（`deriveFactsFor`；
     *   判据在引擎 `deriveDrawComposition`）。这样"抽签 → 落盘"是**一步到位**的动作，
     *   玩家不需要知道任何 unit id。
     */
    const factsOf = (formationId: string) =>
      facts[formationId] ?? deriveFactsFor(formationId, group.kind)?.facts ?? null
    const derivedNotes: string[] = []
    /** 该编队图上落点（`列.行`）——返场单位就放回这里（用户第 5 条：落点按数据，不写死） */
    const anchorByUnitId = new Map<string, string>()
    const composed: Record<
      string,
      {
        mtrRegimentUnitId?: string
        aufkBattalionUnitId?: string
        krdBattalionUnitId?: string
        combatUnitIds?: readonly string[]
      }
    > = {}
    for (const formationId of drawn) {
      const fact = factsOf(formationId)
      if (fact === null) return false // deriveFactsFor 已写过 lastAction/日志
      /*
       * 返场落点：**无论组成是谁给的**，都先问一次初设索引（落点是初设行的属性，与"哪一枚单位"
       * 无关）——自动路径与"调用方注入组成"的验证路径都能拿到同一个落点；
       * 索引里没有（或该剧本没摆这个师）时退回调用方给的返场格（`newHexForReturn`），
       * 两者都没有就**不猜**（下面循环里如实报"请在初设里手动放置"）。
       */
      const derivedForAnchor = deriveFactsFor(formationId, group.kind)
      if (derivedForAnchor !== null) {
        if (facts[formationId] === undefined) derivedNotes.push(derivedForAnchor.note)
        const anchorHexText = derivedForAnchor.facts.anchorHexText
        if (anchorHexText !== undefined) {
          for (const unitId of [
            fact.mtrRegimentUnitId,
            fact.aufkBattalionUnitId,
            fact.krdBattalionUnitId,
          ]) {
            if (unitId !== undefined) anchorByUnitId.set(unitId, anchorHexText)
          }
        }
      }
      composed[formationId] = {
        ...(fact.mtrRegimentUnitId === undefined
          ? {}
          : { mtrRegimentUnitId: fact.mtrRegimentUnitId }),
        ...(fact.aufkBattalionUnitId === undefined
          ? {}
          : { aufkBattalionUnitId: fact.aufkBattalionUnitId }),
        ...(fact.krdBattalionUnitId === undefined
          ? {}
          : { krdBattalionUnitId: fact.krdBattalionUnitId }),
        ...(fact.combatUnitIds === undefined ? {} : { combatUnitIds: fact.combatUnitIds }),
      }
    }
    const plan = planScenarioDraw({
      scenarioId: scenarioId.value,
      group: { ...group, count: drawn.length },
      drawnFormationIds: drawn,
      facts: Object.fromEntries(
        drawn.map((formationId) => {
          const fact = composed[formationId] ?? {}
          return [
            formationId,
            {
              ...(fact.mtrRegimentUnitId === undefined
                ? {}
                : { mtrRegimentUnitId: fact.mtrRegimentUnitId }),
              ...(fact.aufkBattalionUnitId === undefined
                ? {}
                : { aufkBattalionUnitId: fact.aufkBattalionUnitId }),
              ...(fact.krdBattalionUnitId === undefined
                ? {}
                : { krdBattalionUnitId: fact.krdBattalionUnitId }),
              ...(fact.combatUnitIds === undefined ? {} : { combatUnitIds: fact.combatUnitIds }),
            },
          ]
        }),
      ),
    })
    if (!plan.ok) {
      lastAction.value = { ok: false, rule: plan.rule, detail: plan.reason, scope: '剧本抽取盒' }
      workbench.pushLog('danger', `编队抽签落盘被拒：${plan.reason}（${plan.rule}）`, plan.rule)
      return false
    }
    const returnHexes = Object.fromEntries(
      plan.data.returns.map((patch) => [
        patch.unitId,
        anchorByUnitId.get(patch.unitId) ?? newHexForReturn() ?? '',
      ]),
    )
    const commit = validateSetupDrawCommit({
      plan: plan.data,
      onMapIds: workbench.units.map((unit) => unit.instanceId),
      groundDeadPileIds: workbench.deadPile
        .filter((unit) => !isAirDeadPileEntry(unit))
        .map((unit) => unit.instanceId),
      returnHexes: Object.fromEntries(
        Object.entries(returnHexes).map(([id, text]) => [id, parseHexOf(text)]),
      ),
    })
    if (!commit.ok) {
      lastAction.value = {
        ok: false,
        rule: commit.rule,
        detail: commit.reason,
        scope: '剧本抽取盒',
      }
      workbench.pushLog('warning', `编队抽签未提交：${commit.reason}`, commit.rule)
      return false
    }
    for (const patch of new Map(plan.data.deposits.map((item) => [item.unitId, item])).values()) {
      if (patch.to === 'deadPile') workbench.sendToDeadPileNow(patch.unitId)
      if (patch.mode === 'move') setUnitMoveMode(patch.unitId)
    }
    for (const unitId of new Set(plan.data.returns.map((patch) => patch.unitId))) {
      workbench.returnFromDeadPileNow({ instanceId: unitId, hexText: returnHexes[unitId]! })
    }
    for (const note of derivedNotes)
      workbench.pushLog('info', `编队组成（自动推）：${note}`, 'ch10')
    /*
     * ★ 用户 9.17③a：把本次抽签的**变化**记进台账（初设面板据此显示；`setup` 只读它）——
     *   修前"抽取的编队变化没自动列入初设"：落盘只改了盘面，初设那边看不见发生了什么。
     */
    formationDrawOutcomes.value = [
      ...formationDrawOutcomes.value.filter((row) => row.groupKind !== group.kind),
      {
        groupKind: group.kind,
        groupLabel: group.label,
        formationIds: [...drawn],
        detail: plan.data.detail,
        destinations: plan.data.destinations.map((item) => ({
          formationId: item.formationId,
          hexText: `${item.hex.col}.${item.hex.row}`,
        })),
      },
    ]
    lastAction.value = { ok: true, rule: plan.rule, detail: plan.data.detail, scope: '剧本抽取盒' }
    workbench.pushLog('success', plan.data.detail, '剧本页·编队抽签')
    return true
  }

  /**
   * ch10 / ch11：**初设源剧本的编队抽签组**
   *
   * 池成员只挂在源剧本上（`formations.json` 的 `sources` 只标 `S1·axis` / `S3·axis` / `S5·axis`），
   * 而剧本 2 / 4 / 6 是「与 1 / 3 / 5 共用初设」⇒ 抽签必须按**初设源**取池（否则池为空、抽不出来）。
   * 口径与 `setup.ts` 的初设源解析同一处（`setupSourceOf`）。
   */
  const setupDrawGroups = computed<readonly ScenarioDrawGroup[]>(() => {
    const sourceId = setupSourceOf(scenarioId.value).source
    return scenarioDrawBoxView(sourceId).groups
  })

  /**
   * 初设时的**自动抽签**（用户 2026-10-25：「初设里的德军抽取编队放置或替换单位，
   * 应该放在初设时自动抽取后给玩家初设」）
   *
   * 规则依据：ch10「Formation Chit Draw」/ ch11「Scenario 3–6 随机化」——这两处都是**开局前**
   * 的剧本随机化（抽中的师西移 / 以 Move Mode 初设 / 与死亡堆互换），属**初设**而非 B 增援段。
   * 故抽签在「选剧本 ⇒ 自动初设落盘」之后**自动**跑一次（骰走种子化 `rng`，与 B28「随机数一律
   * 自动结算」同一口径），随后：
   *   · **不依赖玩家落点**的组（moveMode / mtrAufkSwap / deadPileKrd / deadPileAufk）⇒ 当场落盘；
   *   · **西移组**（shiftWest）⇒ 沿 `edges.road` 自动摆位；无合法道路落点则该师留在所列位置。
   *
   * 幂等：已抽过的组不重抽，已有匹配回执的处置不重做；清盘新建才重置三份账本。
   */
  function runSetupDrawsNow(options: { allowAfterSessionStart?: boolean } = {}): {
    ok: boolean
    /** 本次抽了几个组 / 落盘了几个组 */
    drawnGroups: number
    appliedGroups: number
    /** 抽中、但**仍在等玩家给落点**的西移编队（推不出所列位置） */
    pendingShift: readonly string[]
    /** 无西向 road 边 ⇒ 留在原格的西移编队（不移动、不阻塞初设） */
    roadGaps: readonly { formationId: string; fromHex: string; missing: 'SW|NW' }[]
    /** 抽中的编队逐条去向（§4.6 只读清单；`toHex === null` ⇒ 本组不改位置） */
    placements: readonly SetupEffectPlacement[]
    detail: string
  } {
    if (session.session !== null && options.allowAfterSessionStart !== true)
      return {
        ok: false,
        drawnGroups: 0,
        appliedGroups: 0,
        pendingShift: [],
        roadGaps: [],
        placements: [],
        detail: '对局已开局，不能重新执行初设编队抽取；读档沿用已保存的盘面与记录',
      }
    const groups = setupDrawGroups.value
    if (groups.length === 0) {
      return {
        ok: true,
        drawnGroups: 0,
        appliedGroups: 0,
        pendingShift: [],
        roadGaps: [],
        placements: [],
        detail: `剧本 ${scenarioId.value}（初设源 ${setupSourceOf(scenarioId.value).source}）的剧本页没有编队抽签条目 ⇒ 该步不适用`,
      }
    }
    const sourceId = setupSourceOf(scenarioId.value).source
    let drawnGroups = 0
    let appliedGroups = 0
    const pendingShift: string[] = []
    /** 已沿道路自动摆位的西移师（`原格 → 落点（沿道路 …）`） */
    const placedShift: string[] = []
    /** 无西向 road 边、留在原格的西移师 */
    const roadGaps: { formationId: string; fromHex: string; missing: 'SW|NW' }[] = []
    const placements: SetupEffectPlacement[] = []
    const failures: string[] = []

    for (const group of groups) {
      const existing = drawResults.value[scenarioId.value]?.find((row) => row.kind === group.kind)
      const drawn = existing?.formationIds ?? drawFormations(group, false, sourceId)
      const progress = setupDrawProgress.value.groups.find((row) => row.kind === group.kind)!
      if (!progress.drawn) {
        failures.push(progress.reason!)
        continue
      }
      drawnGroups += 1
      /*
       * 西移组：**沿地图的道路类/铁路边**算落点并摆位（用户 2026-11-10 裁定：铁路也算路）
       *
       * 引擎每步只走 SW / NW 且须该格边为 road 或 rail（`hasRoadOrRailEdge` 查
       * `map-layers.edges[].road` / `[].rail`）；走不满 N 格即 `exact=false` ⇒ **不移动**：
       * 落点写回所列位置、台账记同一格、不进 `pendingShift`（不阻塞初设），
       * 只在 `roadGaps` 登记缺口并写一条 warning。
       */
      if (group.kind === 'shiftWest') {
        for (const formationId of drawn) {
          const chosen = drawShiftHexText.value[formationId]
          const placed = formationDrawOutcomes.value
            .find((row) => row.groupKind === group.kind)
            ?.destinations.some(
              (item) => item.formationId === formationId && item.hexText === chosen,
            )
          if (chosen !== undefined && placed) {
            placements.push({ formationId, toHex: chosen, placed: true })
            continue
          }
          // 玩家已选择但尚未提交的落点应沿用，不能重新套用自动落点。
          if (chosen !== undefined) {
            if (applyShiftWestOneNow(formationId))
              placements.push({ formationId, toHex: chosen, placed: true })
            else {
              // 裁定 1：落点摆不出去（如该师不在图上）⇒ 抹掉落点，让初设栏露出该项
              clearDrawShiftHexNow(formationId)
              pendingShift.push(formationId)
              placements.push({ formationId, toHex: chosen, placed: false })
            }
            continue
          }
          const derived = deriveFactsFor(formationId, 'shiftWest')
          const anchorText = derived?.facts.anchorHexText
          const anchor = anchorText === undefined ? undefined : parseHexOf(anchorText)
          const steps = group.shiftHexes ?? 0
          if (anchorText === undefined || anchor === undefined || steps <= 0) {
            pendingShift.push(formationId)
            placements.push({ formationId, toHex: null, placed: false })
            continue
          }
          const target = shiftWestDestination(anchor, steps, hasRoadOrRailEdge)
          if (!target.exact) {
            /*
             * 无合法道路/铁路落点 ⇒ **留在原格**：不移动任何算子。
             * 落点写回所列位置、台账同值 —— 否则抽签进度会判"尚未处置"而卡住初设收束。
             */
            roadGaps.push({ formationId, fromHex: anchorText, missing: 'SW|NW' })
            workbench.pushLog(
              'warning',
              `ch10 西移：${formationId} ${anchorText} 无西向道路/铁路边 ⇒ 留在原格（13.2g 无关，ch10）`,
              'ch10',
            )
            setDrawShiftHexNow(formationId, anchorText)
            noteShiftWestDestinations([{ formationId, hexText: anchorText }])
            // 留在原格也属「已落位」（不移动，但该师已在所列位置）
            placements.push({ formationId, toHex: anchorText, placed: true })
            continue
          }
          if (
            !setDrawShiftHexNow(formationId, `${target.hex.col}.${target.hex.row}`) ||
            !applyShiftWestOneNow(formationId)
          ) {
            // 裁定 1：自动落点摆不出去 ⇒ 抹掉落点，回到「待玩家给落点」名单
            clearDrawShiftHexNow(formationId)
            pendingShift.push(formationId)
            placements.push({
              formationId,
              toHex: `${target.hex.col}.${target.hex.row}`,
              placed: false,
            })
            continue
          }
          placements.push({
            formationId,
            toHex: `${target.hex.col}.${target.hex.row}`,
            placed: true,
          })
          placedShift.push(
            `${formationId} ${anchorText} → ${target.hex.col}.${target.hex.row}（沿道路 ${target.path.map((hex) => `${hex.col}.${hex.row}`).join('–')}）`,
          )
        }
        continue
      }
      const appliedNow = progress.applied || applyDraw(group)
      if (appliedNow) appliedGroups += 1
      else failures.push(`${group.label}：${lastAction.value?.detail ?? '落盘被拒'}`)
      // 其它组不换位置（改模式 / 进出死亡堆）：落点记 `null`，落位＝处置已落盘
      for (const formationId of drawn)
        placements.push({ formationId, toHex: null, placed: appliedNow })
    }

    const detail =
      `编队抽签（ch10 / ch11，初设自动）：${drawnGroups} 组已抽` +
      `（初设源 ${sourceId}）⇒ 落盘 ${appliedGroups} 组` +
      (placedShift.length > 0 ? `；西移组沿道路自动摆位：${placedShift.join('、')}` : '') +
      (roadGaps.length > 0
        ? `；无西向 road 边 ⇒ 留在原格：${roadGaps.map((gap) => `${gap.formationId} ${gap.fromHex}`).join('、')}`
        : '') +
      (pendingShift.length > 0
        ? `；西移组 ${String(pendingShift.length)} 个师算不出落点，待玩家给：${pendingShift.join('、')}`
        : '') +
      (failures.length > 0 ? `；未成：${failures.join('；')}` : '')
    lastAction.value = {
      ok: failures.length === 0,
      rule: groups[0]?.rule ?? 'ch10',
      detail,
      scope: '初设·编队抽取',
    }
    workbench.pushLog(failures.length === 0 ? 'success' : 'warning', detail, 'ch10 / ch11')
    // 用户 2026-11-18：抽签也是掷骰判定 ⇒ 本段之后的落位撤回入口直接不可用
    if (drawnGroups > 0) workbench.sealUndoNow('编队抽签已掷骰（ch10 / ch11），本段不能撤回')
    return {
      ok: failures.length === 0,
      drawnGroups,
      appliedGroups,
      pendingShift,
      roadGaps,
      placements,
      detail,
    }
  }

  /**
   * 用户 2026-09-18 报告第 5 条：**编队组成由初设索引自动推出**（不再让玩家手输 unit id）
   *
   * `scenario-setup.json` 的编队行里，每个下属都直接带单位库 `unitId` 与落点 ⇒
   * 「哪个单位是这个师的 Mtr 团 / 死亡堆里的 Aufk 营 / Krd 营」是**可推的**（判据在引擎
   * `deriveDrawComposition`，本函数只负责取行 + 把结论折成 `DrawCompositionFacts`）。
   * `combatUnitIds`（S3 的 Move Mode）取该编队**图上**的下属，且只收**战斗单位**
   * （非战斗的 Truck / 补给不转模式；判据用操作台算子自己的 `isCombat`）。
   */
  function deriveFactsFor(
    formationId: string,
    kind?: ScenarioDrawGroup['kind'],
  ): {
    facts: {
      mtrRegimentUnitId?: string
      aufkBattalionUnitId?: string
      krdBattalionUnitId?: string
      combatUnitIds?: readonly string[]
      anchorHexText?: string
    }
    note: string
    /** 该编队**图上**的单位（盘上实例 id；初设摆位要用全部，不筛战斗单位） */
    onMapInstanceIds: readonly string[]
  } | null {
    /*
     * ★ 第六批 §6-A：初设行按**初设源**取（1–2 / 3–4 / 5–6 共用初设，`scenario-setup.json` 的
     *   `scenarioId` 只标在源剧本上）⇒ 剧本 2 / 4 / 6 原先会"组成推不出来"（rows 为空）。
     */
    const rows = scenarioSetup.entries.filter(
      (entry) => entry.scenarioId === setupSourceOf(scenarioId.value).source,
    )
    const outcome = deriveDrawComposition({
      rows,
      formationId,
      aufkLocation: kind === 'deadPileAufk' ? 'hex' : 'dead_pile',
    })
    if (!outcome.ok) {
      lastAction.value = {
        ok: false,
        rule: outcome.rule,
        detail: outcome.reason,
        scope: '剧本抽取盒',
      }
      workbench.pushLog(
        'warning',
        `编队抽签：${formationId} 的组成推不出来（${outcome.reason}）—— 请核对初设索引（scenario-setup.json）`,
        outcome.rule,
      )
      return null
    }
    const data = outcome.data
    /*
     * ★ 库 id → **盘上实例 id**：初设落盘时每枚算子拿的是 `createId('u')` 生成的实例 id
     *   （`setup.ts`），而初设索引里记的是**单位库 id**（`ax-…`）。抽签的补丁（进/出死亡堆、
     *   转 Move Mode）走的都是**盘上实例 id** ⇒ 这里必须翻译一次；翻译不到的（该剧本没有摆上它）
     *   就如实剔掉，并写进 note（不猜、也不静默）。
     */
    const boardIdOf = (libraryId: string): string | null => {
      const onMap = workbench.units.find((unit) => unit.unitId === libraryId)
      if (onMap !== undefined) return onMap.instanceId
      // 死亡堆是**地面与空军共用**的（用户裁定）⇒ 只按地面条目比 `unitId`
      const dead = workbench.deadPile.find(
        (entry) => !isAirDeadPileEntry(entry) && entry.unitId === libraryId,
      )
      return dead === undefined ? null : dead.instanceId
    }
    const missing: string[] = []
    const translate = (libraryId: string | null): string | undefined => {
      if (libraryId === null) return undefined
      const boardId = boardIdOf(libraryId)
      if (boardId === null) missing.push(libraryId)
      return boardId ?? undefined
    }
    const mtrRegimentUnitId = translate(data.mtrRegimentUnitId)
    const aufkBattalionUnitId = translate(data.aufkBattalionUnitId)
    const krdBattalionUnitId = translate(data.krdBattalionUnitId)
    /** 该编队**图上**的单位（盘上实例 id；西移摆位要用全部，不筛战斗单位） */
    const onMapInstanceIds = data.onMapUnitIds
      .map(
        (libraryId) =>
          workbench.units.find((unit) => unit.unitId === libraryId)?.instanceId ?? null,
      )
      .filter((unitId): unitId is string => unitId !== null)
    if (
      (kind === 'shiftWest' || kind === 'moveMode') &&
      onMapInstanceIds.length !== data.onMapUnitIds.length
    ) {
      lastAction.value = {
        ok: false,
        rule: 'ch10 / ch11',
        detail: `${formationId} 的初设图上成员不齐，未提交编队处置`,
        scope: '剧本抽取盒',
      }
      return null
    }
    const combatUnitIds = onMapInstanceIds.filter(
      (unitId) => workbench.units.find((unit) => unit.instanceId === unitId)?.isCombat === true,
    )
    return {
      facts: {
        ...(mtrRegimentUnitId === undefined ? {} : { mtrRegimentUnitId }),
        ...(aufkBattalionUnitId === undefined ? {} : { aufkBattalionUnitId }),
        ...(krdBattalionUnitId === undefined ? {} : { krdBattalionUnitId }),
        ...(combatUnitIds.length === 0 ? {} : { combatUnitIds }),
        // ch10 的西移：引擎按 `edges.road ∪ edges.rail` 从锚点连续西移 3 格（见 `shiftWestDestination`）；
        // 无合法道路/铁路落点即留在锚点，落点不再由玩家点地图给（缺口另有 roadGaps 台账）
        ...(data.anchorHex === null
          ? {}
          : { anchorHexText: `${data.anchorHex.col}.${data.anchorHex.row}` }),
      },
      note:
        missing.length === 0
          ? data.note
          : `${data.note}；⚠ ${String(missing.length)} 枚未在盘上（${missing.join('、')}）⇒ 未纳入`,
      onMapInstanceIds,
    }
  }

  /**
   * I② 切片 2（用户 2026-09-18 报告第 5 条后半）：
   * **待玩家在初设里摆位**的编队抽取条目（ch10 的西移组）
   *
   * 「**应该调整位置的编队应该放入初设里让玩家设置位置**」⇒ B 段抽中"沿道路西移"的那些师，
   * 落点由玩家在**初设**里逐条给 `列.行`；给完就照此把该师**图上**的单位摆过去。
   * 落点存的是**同一份** `drawShiftHexText`（与"点地图选西移落点"共用）⇒ 两条入口不会各存一份。
   */
  const pendingShiftWestPlacements = computed<
    readonly {
      formationId: string
      /** 玩家给的落点（`列.行`；未给为 null） */
      hexText: string | null
      /** 该编队**图上**的单位（盘上实例 id） */
      unitIds: readonly string[]
      /** 该编队初设行的图上格号（给落点时的参照） */
      fromHexText: string | null
      /** 该组要求西移的格数（`shiftHexes`；ch10 写 3） */
      shiftHexes: number
    }[]
  >(() => {
    /*
     * ★ 数据源是**抽签结果**（不是"已落盘台账"）：西移组的落点必须**先给、后落盘**
     *   （引擎的 `planScenarioDraw` 缺落点就按 `shiftWestDestinationMissing` 拒）⇒
     *   若读台账，这个清单永远是空的（先有鸡还是先有蛋）。
     */
    const record = drawResults.value[scenarioId.value]?.find((item) => item.kind === 'shiftWest')
    if (record === undefined) return []
    const group = scenarioDrawBox.value?.groups.find((item) => item.kind === 'shiftWest')
    const shiftHexes = group?.shiftHexes ?? 0
    return record.formationIds.map((formationId) => {
      const derived = deriveFactsFor(formationId, 'shiftWest')
      return {
        formationId,
        hexText: drawShiftHexText.value[formationId] ?? null,
        unitIds: derived?.onMapInstanceIds ?? [],
        fromHexText: derived?.facts.anchorHexText ?? null,
        shiftHexes,
      }
    })
  })

  /** 玩家在初设里给某个西移编队写落点（`列.行`；格式非法即拒） */
  function setDrawShiftHexNow(formationId: string, hexText: string): boolean {
    if (parseHexOf(hexText) === undefined) {
      lastAction.value = {
        ok: false,
        rule: 'ch10',
        detail: `落点“${hexText}”不是“列.行”格式`,
        scope: '初设·编队抽取摆位',
      }
      return false
    }
    drawShiftHexText.value = { ...drawShiftHexText.value, [formationId]: hexText }
    lastAction.value = {
      ok: true,
      rule: 'ch10',
      detail: `${formationId} 的西移落点记为 ${hexText}`,
      scope: '初设·编队抽取摆位',
    }
    return true
  }

  /**
   * 照玩家给定的落点把西移编队的**图上单位**摆过去（初设里点「照此摆位」）
   *
   * 缺任一落点即**整笔拒绝**（用户口径的"不猜"）；落点与原初设格的**列差**若与 ch10 的
   * 「沿道路西移 3 格」不符，只**如实记一行提示**（落点由 `shiftWestDestination` 沿道路/铁路边算出，引擎不替它判对错）。
   */
  function applyShiftWestPlacementsNow(): boolean {
    const pending = pendingShiftWestPlacements.value
    if (pending.length === 0) {
      lastAction.value = {
        ok: false,
        rule: 'ch10',
        detail: '没有待摆位的编队（抽签在选剧本时已自动执行；本剧本可能没有西移组）',
        scope: '初设·编队抽取摆位',
      }
      return false
    }
    const missing = pending.filter((item) => item.hexText === null)
    if (missing.length > 0) {
      lastAction.value = {
        ok: false,
        rule: 'ch10',
        detail: `还缺 ${String(missing.length)} 个落点：${missing.map((item) => item.formationId).join('、')}`,
        scope: '初设·编队抽取摆位',
      }
      workbench.pushLog(
        'warning',
        `编队抽取摆位：缺落点（${missing.map((item) => item.formationId).join('、')}）⇒ 本次不改动任何算子`,
        'ch10',
      )
      return false
    }
    const valid = validateSetupShiftCommit({
      placements: pending.map((item) => ({
        formationId: item.formationId,
        unitIds: item.unitIds,
        hex: parseHexOf(item.hexText ?? ''),
      })),
      onMapIds: workbench.units.map((unit) => unit.instanceId),
    })
    if (!valid.ok) {
      lastAction.value = {
        ok: false,
        rule: valid.rule,
        detail: valid.reason,
        scope: '初设·编队抽取摆位',
      }
      return false
    }
    /*
     * IV-F：整批先判 10 RE（9.11d 当前 RE）。任一条放不下就整笔拒绝，
     * 与「缺任一落点即整笔拒绝」一致，不出现搬了一半再回滚。
     */
    const plannedRe = new Map<string, number>()
    for (const item of pending) {
      const hex = parseHexOf(item.hexText ?? '')
      if (hex === undefined) continue
      const key = `${hex.col}.${hex.row}`
      const issue = shiftStackingIssue({
        formationId: item.formationId,
        unitIds: item.unitIds,
        hex,
        plannedRe: plannedRe.get(key) ?? 0,
      })
      if (issue !== null) {
        lastAction.value = {
          ok: false,
          rule: 'IV-F / 4.8',
          detail: issue,
          scope: '初设·编队抽取摆位',
        }
        workbench.pushLog('warning', issue, 'IV-F')
        return false
      }
      const moving = new Set(item.unitIds)
      const movingRe = workbench.units
        .filter((unit) => moving.has(unit.instanceId) && unit.isCombat)
        .reduce((sum, unit) => sum + currentReOf(unit), 0)
      plannedRe.set(key, (plannedRe.get(key) ?? 0) + movingRe)
    }
    let moved = 0
    const notes: string[] = []
    for (const item of pending) {
      const placed = placeShiftWestItem(item)
      if (placed === null) continue
      moved += placed.moved
      if (placed.note !== null) notes.push(placed.note)
    }
    /*
     * 台账**补记/更新**西移组的落点（初设面板读它即可显示"抽中谁、摆到哪"）——
     * 走的是"先给落点、再落盘"的顺序，故这里可能是**第一次**写下该组（用 upsert，不假设已有行）。
     */
    noteShiftWestDestinations(
      pending.map((item) => ({ formationId: item.formationId, hexText: item.hexText! })),
    )
    lastAction.value = {
      ok: true,
      rule: 'ch10',
      detail: `照落点摆位：${String(pending.length)} 个师、${String(moved)} 枚算子`,
      scope: '初设·编队抽取摆位',
    }
    workbench.pushLog(
      'success',
      `编队抽取摆位（ch10）：${pending.map((item) => `${item.formationId} → ${item.hexText!}`).join('、')}；共 ${String(moved)} 枚`,
      'ch10',
    )
    for (const note of notes) workbench.pushLog('info', `编队抽取摆位提示：${note}`, 'ch10')
    return true
  }

  /**
   * IV-F：初设落位不得超过 4.8 的 10 RE 上限（按 9.11d 当前 RE 计）。
   *
   * 西移属初设落位：自动落点与玩家补写的落点都要过这一关；
   * 放得下返回 null，否则返回可直接展示的拒绝原因。
   */
  function shiftStackingIssue(item: {
    formationId: string
    unitIds: readonly string[]
    hex: HexRef
    /** 同一批里已排到该格的其它西移编队 RE（整批校验用） */
    plannedRe?: number
  }): string | null {
    const moving = new Set(item.unitIds)
    const movingRe = workbench.units
      .filter((unit) => moving.has(unit.instanceId) && unit.isCombat)
      .reduce((sum, unit) => sum + currentReOf(unit), 0)
    const existingRe = workbench.units
      .filter(
        (unit) => unit.isCombat && !moving.has(unit.instanceId) && sameHex(unit.hex, item.hex),
      )
      .reduce((sum, unit) => sum + currentReOf(unit), 0)
    const total = existingRe + movingRe + (item.plannedRe ?? 0)
    if (total <= STACKING_LIMIT_RE) return null
    return (
      `${item.formationId} 西移落位 ${item.hex.col}.${item.hex.row} 会超堆叠：` +
      `既在 ${existingRe} RE + 本编队 ${movingRe} RE` +
      (item.plannedRe === undefined || item.plannedRe === 0 ? '' : ` + 同批 ${item.plannedRe} RE`) +
      ` = ${total} RE > ${STACKING_LIMIT_RE} RE（IV-F / 4.8）`
    )
  }

  function placeShiftWestItem(item: {
    formationId: string
    hexText: string | null
    unitIds: readonly string[]
    fromHexText: string | null
    shiftHexes: number
  }): { moved: number; note: string | null } | null {
    if (item.hexText === null) return null
    const hex = parseHexOf(item.hexText)
    if (hex === undefined) return null
    let moved = 0
    for (const instanceId of item.unitIds) {
      const unit = workbench.units.find((entry) => entry.instanceId === instanceId)
      if (unit === undefined) continue
      unit.hex = { ...hex }
      moved += 1
    }
    const from = item.fromHexText === null ? undefined : parseHexOf(item.fromHexText)
    const note =
      from !== undefined && from.col - hex.col !== item.shiftHexes
        ? `${item.formationId}：${item.fromHexText ?? '—'} → ${item.hexText} 的列差 ${String(from.col - hex.col)} ≠ ch10 的西移 ${String(item.shiftHexes)} 格（与剧本卡不符就改一下落点）`
        : null
    return { moved, note }
  }

  /** 台账 upsert：西移组的落点（同编队覆盖、其余保留 ⇒ 单条摆位不会抹掉已摆的） */
  function noteShiftWestDestinations(
    destinations: readonly { formationId: string; hexText: string }[],
  ): void {
    const existing = formationDrawOutcomes.value.find((row) => row.groupKind === 'shiftWest')
    if (existing === undefined) {
      formationDrawOutcomes.value = [
        ...formationDrawOutcomes.value,
        {
          groupKind: 'shiftWest',
          groupLabel:
            setupDrawGroups.value.find((group) => group.kind === 'shiftWest')?.label ??
            'A 组：沿道路西移',
          formationIds: pendingShiftWestPlacements.value.map((item) => item.formationId),
          detail: `沿道路西移 ${String(pendingShiftWestPlacements.value[0]?.shiftHexes ?? 0)} 格（落点由玩家在初设里给定）`,
          destinations: destinations.map((item) => ({ ...item })),
        },
      ]
      return
    }
    const merged = existing.destinations.map((item) => ({ ...item }))
    for (const entry of destinations) {
      const at = merged.findIndex((item) => item.formationId === entry.formationId)
      if (at === -1) merged.push({ ...entry })
      else merged[at] = { ...entry }
    }
    formationDrawOutcomes.value = formationDrawOutcomes.value.map((row) =>
      row.groupKind === 'shiftWest' ? { ...row, destinations: merged } : row,
    )
  }

  /**
   * 用户 2026-11-14 裁定 1：抽签时**算出了落点但摆位失败**（如该师不在图上）⇒ 抹掉落点，
   * 让该师回到「待玩家给落点」名单里（初设栏露出西移项）。
   * 留着落点会让 `pendingShiftWestPlacements` 显示 hexText≠null、初设栏不列该项，而
   * `canFinishSetup` 又按 pendingShift 拒绝 ⇒ 玩家既看不到项也开不了局。
   */
  function clearDrawShiftHexNow(formationId: string): void {
    const next = { ...drawShiftHexText.value }
    delete next[formationId]
    drawShiftHexText.value = next
  }

  /**
   * 第六批 §6-A：**单条**西移摆位（初设 box 里点一格即用这个）
   *
   * 先记落点，再按它摆位并 upsert 台账；ch10 的正常落点由引擎沿 road 边自动算出，
   * 本入口只用于旧台账/人工改落点（无 road 边时引擎让该师留在锚点，不需要玩家补点）。
   * 修前只有「整笔」入口（缺任一落点即整笔拒绝）⇒ 玩家在初设里给一个落点也摆不了一个师。
   */
  function applyShiftWestAtNow(formationId: string, hexText: string): boolean {
    if (!setDrawShiftHexNow(formationId, hexText)) return false
    return applyShiftWestOneNow(formationId)
  }

  /**
   * 把**一个**西移编队按已记的落点摆过去（整笔与单条共用这一段）
   *
   * 落点与原初设格的**列差**若与 ch10 的「沿道路西移 3 格」不符，只**如实记一行提示**
   * （落点由 `shiftWestDestination` 沿道路/铁路边算出，引擎不替它判对错）。
   */
  function applyShiftWestOneNow(formationId: string): boolean {
    const item = pendingShiftWestPlacements.value.find((entry) => entry.formationId === formationId)
    if (item === undefined) {
      lastAction.value = {
        ok: false,
        rule: 'ch10',
        detail: `${formationId} 不在待摆位名单里（本组没抽中它）`,
        scope: '初设·编队抽取摆位',
      }
      return false
    }
    if (item.hexText === null) {
      lastAction.value = {
        ok: false,
        rule: 'ch10',
        detail: `${formationId} 还没给西移落点`,
        scope: '初设·编队抽取摆位',
      }
      return false
    }
    const valid = validateSetupShiftCommit({
      placements: [{ ...item, hex: parseHexOf(item.hexText) }],
      onMapIds: workbench.units.map((unit) => unit.instanceId),
    })
    if (!valid.ok) {
      lastAction.value = {
        ok: false,
        rule: valid.rule,
        detail: valid.reason,
        scope: '初设·编队抽取摆位',
      }
      return false
    }
    const targetHex = parseHexOf(item.hexText)
    if (targetHex !== undefined) {
      // IV-F：初设落位不得超 10 RE（自动落点走同一函数）
      const issue = shiftStackingIssue({ formationId, unitIds: item.unitIds, hex: targetHex })
      if (issue !== null) {
        lastAction.value = {
          ok: false,
          rule: 'IV-F / 4.8',
          detail: issue,
          scope: '初设·编队抽取摆位',
        }
        workbench.pushLog('warning', issue, 'IV-F')
        return false
      }
    }
    const placed = placeShiftWestItem(item)
    if (placed === null) {
      lastAction.value = {
        ok: false,
        rule: 'ch10',
        detail: `${formationId} 的落点“${item.hexText}”不是“列.行”格式`,
        scope: '初设·编队抽取摆位',
      }
      return false
    }
    noteShiftWestDestinations([{ formationId, hexText: item.hexText }])
    lastAction.value = {
      ok: true,
      rule: 'ch10',
      detail: `${formationId} → ${item.hexText}：${String(placed.moved)} 枚算子`,
      scope: '初设·编队抽取摆位',
    }
    workbench.pushLog(
      'success',
      `编队抽取摆位（ch10）：${formationId} → ${item.hexText}；共 ${String(placed.moved)} 枚`,
      'ch10',
    )
    if (placed.note !== null) workbench.pushLog('info', `编队抽取摆位提示：${placed.note}`, 'ch10')
    return true
  }

  /** `列.行` → 对象坐标（非法即 undefined） */
  function parseHexOf(text: string): { col: number; row: number } | undefined {
    const match = text.trim().match(/^(\d+)\s*[.,]\s*(\d+)$/)
    if (match === null) return undefined
    return { col: Number(match[1]), row: Number(match[2]) }
  }

  /** 5.4 / 剧本初设：把单位换成 Move Mode（S3/S4 的 A 组处置；初设期由剧本直接指定，不走 5.4 的移动阶段校验） */
  function setUnitMoveMode(instanceId: string): void {
    const unit = workbench.units.find((item) => item.instanceId === instanceId)
    if (unit === undefined) return
    unit.mode = applyModeSwitch(unit.mode, 'move', 'move')
    unit.raw = unit.faces[unit.mode.orientation]
    workbench.pushLog('info', `${unit.name} → Move Mode（剧本 Move-Mode 抽签）`, '5.4')
  }

  /* ────────────────────────────── 地图外空军盒（专规 1.4a） ────────────────────────────── */

  /**
   * 专规 1.4a：盒内免费整备（Inactive → Active）
   *
   * ★ 修（2026-12-07，用户）：**时机与图上基地整备同口径**（A 整备段的「整备」环节）。
   *   修前这条函数不做任何闸门判定 ⇒ 移动段也能把盒里 20 架免费转激活，与 15.1 的
   *   「整备阶段」自相矛盾。1.4a 免的是费用与 15.1C 的 ZOC 限制（盒不在图上），
   *   不豁免「何时可整备」——闸门键仍用 `air.refit`（其 `entry` 早已含「盒区」）。
   */
  function activateAirBox(side: Side): boolean {
    if (!workbench.requireAction('air.refit', '盒内整备（地图外空军盒）')) {
      lastAction.value = {
        ok: false,
        rule: '1.4a',
        detail: workbench.actionRefusal?.reason ?? '盒内整备只能在整备环节进行',
        scope: '地图外空军盒',
      }
      return false
    }
    const inBox = workbench.airUnits.filter(
      (air) => air.side === side && workbench.airBoxMembers.includes(air.instanceId),
    )
    const plan = planAirBoxActivate({ side, aircraft: inBox.map(toBoxAirUnit) })
    if (!plan.ok) {
      lastAction.value = { ok: false, rule: plan.rule, detail: plan.reason, scope: '地图外空军盒' }
      return false
    }
    for (const id of plan.data.activations) {
      const air = workbench.airUnits.find((item) => item.instanceId === id)
      if (air !== undefined) air.airStatus = 'active'
    }
    lastAction.value = {
      ok: true,
      rule: plan.rule,
      detail: plan.data.detail,
      scope: '地图外空军盒',
    }
    workbench.pushLog('info', plan.data.detail, plan.rule)
    return true
  }

  /** 专规 1.4a：把飞机移入 / 移出地图外空军盒 */
  /**
   * 专规 1.4a：飞机进出**地图外空军盒**
   *
   * ★ 修（2026-10-30）：修前只改盒成员、再打一句"（航程 20/30 格）"——**没有任何裁断**，
   *   等于免费瞬移，而且文案还假装费用已扣。原文给的是固定航程代价：
   *   苏方 Red Air Force Box ↔ 62.xx 行 = 20 格；轴方 Luftwaffe Box ↔ 01.xx 行 = 30 格
   *   ⇒ 印刷射程不足这个数就飞不进去（数据里的真实反例：`Ru I.153` 射程 15）。
   *   现在先按机型射程裁断，再改成员；不满足即拒并给规则号。
   */
  function setAirInBox(instanceId: string, inBox: boolean): boolean {
    const air = workbench.airUnits.find((item) => item.instanceId === instanceId)
    if (air === undefined) {
      lastAction.value = {
        ok: false,
        rule: '1.4a',
        detail: `图上找不到飞机 ${instanceId}`,
        scope: '地图外空军盒',
      }
      return false
    }
    const flight = planOffMapAirBoxFlight({ side: air.side, rangeHexes: air.rangeHexes })
    if (!flight.ok) {
      lastAction.value = {
        ok: false,
        rule: flight.rule,
        detail: flight.reason,
        scope: '地图外空军盒',
      }
      workbench.pushLog(
        'danger',
        `${air.name} ${inBox ? '飞入' : '飞出'}地图外空军盒被拒：${flight.reason}（专规 1.4a）`,
        flight.rule,
      )
      return false
    }
    if (!inBox && air.airStatus === 'active' && workbench.airBoxMembers.includes(instanceId)) {
      const base = airBaseAt(workbench.airBases, air.hex)
      if (base !== null) {
        const reason = activeStackingRefusal(base, workbench.allAirViews)
        if (reason !== null) {
          lastAction.value = { ok: false, rule: '14.2a', detail: reason, scope: '地图外空军盒' }
          workbench.pushLog('warning', reason, '14.2a')
          return false
        }
      }
    }
    workbench.setAirInBoxMembership(instanceId, inBox)
    lastAction.value = {
      ok: true,
      rule: '1.4a',
      detail: `${air.name} ${inBox ? '进入' : '离开'}地图外空军盒（1.4a：往返航程 ${flight.data.rangeCost} 格；盒内免费整备）`,
      scope: '地图外空军盒',
    }
    workbench.pushLog('info', lastAction.value.detail, '1.4a')
    return true
  }

  /**
   * 14.11 + 专规 1.4a：**转场（基地 → 图外空军盒）**
   *
   * 盒按空军基地计（用户口径）⇒ 基地转移距离可增加一倍（14.11），
   * 代价仍按 专规 1.4a＝连接列 20/30 + 该基地到连接列的列差。
   * 战斗机在正常航程内保持激活；超出正常航程（≤ 双倍）转非激活（14.11）。
   */
  function transferAirToBox(instanceId: string): boolean {
    if (!workbench.requireAction('air.transfer', '转场进入地图外空军盒（14.11）')) {
      lastAction.value = {
        ok: false,
        rule: '14.11',
        detail: '转场只在移动环节执行（14.2e / 14.11）',
        scope: '地图外空军盒',
      }
      return false
    }
    const air = workbench.airUnits.find((item) => item.instanceId === instanceId)
    if (air === undefined) return false
    const flight = planOffMapAirBoxFlightFromHex({
      side: air.side,
      rangeHexes: air.rangeHexes * 2,
      fromHex: air.hex,
    })
    if (!flight.ok) {
      lastAction.value = {
        ok: false,
        rule: flight.rule,
        detail: `${air.name} 转场进盒超出航程：${flight.reason}`,
        scope: '地图外空军盒',
      }
      workbench.pushLog('danger', lastAction.value.detail, flight.rule)
      return false
    }
    workbench.setAirInBoxMembership(instanceId, true)
    if (!(
      air.airStatus === 'active' &&
      air.aircraftType === 'F' &&
      flight.data.rangeCost <= air.rangeHexes
    ))
      air.airStatus = 'inactive'
    lastAction.value = {
      ok: true,
      rule: '14.11',
      detail: `${air.name} 转场进入地图外空军盒（14.11：航程 ${flight.data.rangeCost} 格；1.4a 盒）`,
      scope: '地图外空军盒',
    }
    workbench.pushLog('info', lastAction.value.detail, '14.11')
    return true
  }

  /**
   * 条 14（用户实机）：「飞出盒」不是一按就消失
   *
   * 规则上等同 14.11 基地转移：先选本方空军基地 → 按 14.11 判距离/激活态并落位 →
   * 再退出盒成员；落点写进 `lastAction`，界面据此回显"已落位 X.Y，可继续选任务"。
   * 不新造判据：距离/基地/激活态全部由 `transferAircraftNow` → `planBaseTransfer` 裁。
   */
  function flyOutOfBox(instanceId: string, toHexText: string): boolean {
    // 14.2e：飞出盒等同 14.11 基地转移 ⇒ 同样只在该环节（store 内再判一次，防绕过面板）
    if (!workbench.requireAction('air.transfer', '飞出盒（14.11）')) {
      lastAction.value = {
        ok: false,
        rule: '14.11',
        detail: '飞出盒只在移动环节执行（14.2e / 14.11）',
        scope: '地图外空军盒',
      }
      return false
    }
    const air = workbench.airUnits.find((item) => item.instanceId === instanceId)
    if (air === undefined) return false
    if (!workbench.airBoxMembers.includes(instanceId)) {
      lastAction.value = {
        ok: false,
        rule: '1.4a',
        detail: `${air.name} 不在图外空军盒内`,
        scope: '地图外空军盒',
      }
      return false
    }
    if (!workbench.transferAircraftNow(instanceId, toHexText)) {
      lastAction.value = {
        ok: false,
        rule: '14.11',
        detail: `${air.name} 未能落位 ${toHexText}（14.11：目的地须为本方空军基地）`,
        scope: '地图外空军盒',
      }
      return false
    }
    workbench.setAirInBoxMembership(instanceId, false)
    lastAction.value = {
      ok: true,
      rule: '14.11',
      detail: `${air.name} 飞出盒并落位 ${toHexText}（14.11），可去该基地格选任务`,
      scope: '地图外空军盒',
    }
    workbench.pushLog('info', lastAction.value.detail, '14.11')
    return true
  }

  /* ────────────────────────────── 边缘盒（专规 1.4b） ────────────────────────────── */

  interface EdgeTransfer {
    box: EdgeBoxId
    instanceId: string
    direction: 'enter' | 'exit'
    useRailCap?: boolean
  }

  /**
   * 1.4b 入盒带的一段（一格一段）
   *
   * · `side`：带长在这格的哪条边上 —— 东北盒接**北缘**、东南盒接**南缘**，两者都接**东缘**；
   *   东缘优先（`col === HEX_BOUNDS.colEnd`）。
   * · `units`：此刻站在该格且判得过的苏军地面算子（空 ⇒ 带只画灰虚线）。
   */
  interface EdgeBoxBandSeat {
    box: EdgeBoxId
    hex: HexRef
    side: 'north' | 'south' | 'east'
    units: readonly string[]
  }

  const canUseEdgeBoxes = computed(
    () =>
      workbench.activeSide === 'soviet' &&
      workbench.phase === 'movement' &&
      workbench.actionAllowedNow('move.order'),
  )

  function edgeBoxSources(box: EdgeBoxId): readonly HexRef[] {
    if (workbench.activeSide !== 'soviet' || workbench.phase !== 'movement') return []
    return workbench.openSupplySourceHexes.filter((hex) => edgeBoxConnectsHex(box, hex))
  }

  /** 专规 1.4b：候选预览和提交走同一判定；玩家只选单位、方式与出盒格。 */
  function edgeTransferPlan(input: EdgeTransfer, target?: HexRef) {
    const reject = (reason: string, rule = '1.4b') => ({ ok: false as const, reason, rule })
    const entering = input.direction === 'enter'
    const unit = (entering ? workbench.units : edgeBoxHeld.value[input.box]).find(
      (item) => item.instanceId === input.instanceId,
    )
    if (!unit) return reject(entering ? '单位不在图上' : '该单位不在这个边缘盒内')
    if (unit.side !== 'soviet') return reject('edgeBoxSovietOnly')
    const hex = entering ? unit.hex : target
    const plan = planEdgeBoxMove({
      side: unit.side,
      phase: workbench.phase,
      unitKind: 'ground',
      direction: input.direction,
      fromSupplySourceHex:
        hex !== undefined && edgeBoxSources(input.box).some((source) => sameHex(source, hex)),
      ...(input.useRailCap === undefined ? {} : { useRailCap: input.useRailCap }),
    })
    if (!plan.ok) return plan
    if (!hex || !workbench.actionAllowedNow('move.order')) return reject('当前环节不能进出边缘盒')
    if (workbench.settlementInProgress !== null) return reject('请先完成当前待决')
    if ((unit.noncombatKind != null && unit.noncombatTransport <= 0) || unit.locked)
      return reject('该单位不能移动')
    const moving = workbench.moveInteraction
    if (
      moving !== null &&
      !moving.finished &&
      (!entering || !moving.unitIds.includes(unit.instanceId))
    )
      return reject('请先完成当前移动', '6.1g')
    if (entering && unit.movementEnded) return reject('本阶段已停止移动', '6.1')
    if (!entering && workbench.edgeBoxEnteredOn[unit.instanceId] === workbench.turn)
      return reject('本阶段入盒后须停止移动')
    const spent = entering ? unit.mpSpent : 0
    const ma = availableMaOf(
      unit,
      movementPhaseOf(workbench.phase),
      workbench.sovietFirstTurnMaFactor(unit),
    )
    let railCost = 0
    let railStops = false
    if (input.useRailCap === true) {
      const facts = workbench.railMoveFacts
      const cargo: RailCargoView | null =
        unit.noncombatTransport > 0
          ? {
              kind: 'transportPoint',
              id: unit.instanceId,
              side: unit.side,
              size: unit.noncombatTransport,
            }
          : unit.isCombat
            ? {
                kind: 'unit',
                id: unit.instanceId,
                side: unit.side,
                re: unit.re,
                moveMa: unit.faces.move.ma,
                mobility: unit.faces.move.mobility,
                mode: unit.mode.mode,
                dg: unit.mode.dg,
                currentMa: unit.raw.ma,
                preLoadMp: spent,
              }
            : null
      if (!cargo) return reject('该单位不能铁路运输', '13.3a')
      // 专规 1.4b 已指定唯一图内端点为本方开放源格；此格不另要求聚落或驻军。
      // 路径没有图内轨段，只按该格的轨距、EZOC 与运输破坏区判铁路规则。
      const rail = validateRailMovement({
        phase: 'movement',
        cargo,
        from: hex,
        to: hex,
        path: [hex],
        facts: {
          ...facts,
          enemyOccupies: () => false,
          isDetrainable: () => true,
          isRailRepairUnit: () => unit.specialized.includes('rail_repair'),
        },
      })
      if (!rail.ok) return rail
      railCost = rail.data.cost
      railStops = rail.data.postDetrainMp <= 0
      if (railCost > workbench.railCapRemaining[unit.side])
        return reject('本回合铁路容量不足', '13.3b')
    } else {
      if (spent + plan.data.entryMp > ma) return reject('剩余 MP 不足', '6.1')
      if (entering && needsFuelOf(unit) && !unit.fuelled) return reject('先加注燃料', '12.5a')
    }
    return { ok: true as const, unit, hex, spent, railCost, railStops, plan: plan.data }
  }

  function edgeBoxEnterCandidates(box: EdgeBoxId, useRailCap: boolean) {
    return workbench.units.flatMap((unit) => {
      const result = edgeTransferPlan({
        box,
        instanceId: unit.instanceId,
        direction: 'enter',
        useRailCap,
      })
      return result.ok
        ? [{ id: unit.instanceId, label: `${unit.name} · ${result.hex.col}.${result.hex.row}` }]
        : []
    })
  }

  function canEnterEdgeBoxNow(box: EdgeBoxId, instanceId: string): boolean {
    return canUseEdgeBoxes.value && edgeTransferPlan({ box, instanceId, direction: 'enter' }).ok
  }

  /**
   * **1.4b 入盒带**（2026-11-26 用户第 2 条：边缘盒改走地图外侧的带）
   *
   * 判据＝`edgeBoxConnectsHex(box, hex)` ∩ `workbench.openSupplySourceHexes`：
   * 东北盒接**北缘＋东缘**、东南盒接**南缘＋东缘**（`edgeBoxConnection()`）。
   * 带只长在合法格上；一格一段；段内只画方向箭头，不写字。
   *
   * `units` 是**此刻站在该格、且真能入盒**的苏军地面算子：空 ⇒ 带只画灰虚线，
   * 不做"灰着不让点"以外的任何判据（点击仍会被 `moveEdgeBox` 用同一判定拒掉）。
   */
  const edgeBoxBandSeats = computed<readonly EdgeBoxBandSeat[]>(() => {
    if (!canUseEdgeBoxes.value) return []
    const seats: EdgeBoxBandSeat[] = []
    for (const box of ['northeast', 'southeast'] as const) {
      for (const hex of edgeBoxSources(box)) {
        const side =
          hex.col === HEX_BOUNDS.colEnd ? 'east' : box === 'northeast' ? 'north' : 'south'
        const units = workbench.units
          .filter(
            (unit) =>
              sameHex(unit.hex, hex) &&
              edgeTransferPlan({ box, instanceId: unit.instanceId, direction: 'enter' }).ok,
          )
          .map((unit) => unit.instanceId)
        seats.push({ box, hex: { ...hex }, side, units })
      }
    }
    return seats
  })

  /**
   * 点带入盒：把**站在该格的那一枚**送进盒，费用二选一（1 MP 默认 / 1 铁路运力）。
   * 一格多枚时按实例 id 点名；没给 id 就取第一枚（带的状态已保证它们都判得过）。
   */
  function enterEdgeBoxAtHex(input: {
    box: EdgeBoxId
    hex: HexRef
    instanceId?: string
    useRailCap: boolean
  }): boolean {
    const seat = edgeBoxBandSeats.value.find(
      (item) => item.box === input.box && sameHex(item.hex, input.hex),
    )
    if (seat === undefined) {
      lastAction.value = { ok: false, rule: '1.4b', detail: '该格不接这个边缘盒', scope: '边缘盒' }
      return false
    }
    const instanceId = input.instanceId ?? seat.units[0]
    if (instanceId === undefined) {
      lastAction.value = {
        ok: false,
        rule: '1.4b',
        detail: '该格没有可入盒的单位',
        scope: '边缘盒',
      }
      return false
    }
    return moveEdgeBox({
      box: input.box,
      instanceId,
      direction: 'enter',
      useRailCap: input.useRailCap,
    })
  }

  function edgeBoxExitCandidates(box: EdgeBoxId, instanceId: string, useRailCap: boolean) {
    return edgeBoxSources(box).filter(
      (hex) => edgeTransferPlan({ box, instanceId, direction: 'exit', useRailCap }, hex).ok,
    )
  }

  function beginEdgeBoxExitHexPickNow(
    box: EdgeBoxId,
    instanceId: string,
    useRailCap: boolean,
  ): void {
    const candidates = edgeBoxExitCandidates(box, instanceId, useRailCap)
    if (candidates.length === 0) return
    workbench.beginHexPick({
      label: '边缘盒出盒格',
      rule: '1.4b',
      candidates,
      apply: (hex) =>
        moveEdgeBox({ box, instanceId, direction: 'exit', useRailCap, targetHex: hex }),
    })
  }

  function moveEdgeBox(input: EdgeTransfer & { targetHex?: HexRef }): boolean {
    const result = edgeTransferPlan(input, input.targetHex)
    if (!result.ok) {
      lastAction.value = { ok: false, rule: result.rule, detail: result.reason, scope: '边缘盒' }
      workbench.pushLog(
        'warning',
        `边缘盒进出被拒：${result.reason}（${result.rule}）`,
        result.rule,
      )
      return false
    }
    const { unit, hex, spent, railCost, railStops, plan } = result
    const current = edgeBoxHeld.value[input.box]
    if (railCost > 0) workbench.spendRailCapacity(unit.side, railCost)
    unit.mpSpent = spent + plan.entryMp
    if (input.direction === 'enter') {
      unit.movementEnded = true
      workbench.units = workbench.units.filter((item) => item.instanceId !== unit.instanceId)
      edgeBoxHeld.value = { ...edgeBoxHeld.value, [input.box]: [...current, unit] }
      workbench.edgeBoxEnteredOn = {
        ...workbench.edgeBoxEnteredOn,
        [unit.instanceId]: workbench.turn,
      }
      if (workbench.selectedId === unit.instanceId) workbench.selectedId = null
    } else {
      edgeBoxHeld.value = {
        ...edgeBoxHeld.value,
        [input.box]: current.filter((item) => item.instanceId !== unit.instanceId),
      }
      const entryTurns = { ...workbench.edgeBoxEnteredOn }
      delete entryTurns[unit.instanceId]
      workbench.edgeBoxEnteredOn = entryTurns
      unit.hex = { ...hex }
      unit.movementEnded = railStops
      if (plan.exitFuelsFree) {
        unit.fuelled = true
        unit.fuelMethod = 'singleUnit'
      }
      workbench.units = [...workbench.units, unit]
    }
    workbench.sealEdgeBoxTransferNow(unit.instanceId)
    const payment = railCost > 0 ? ` · 铁路容量 -${railCost}` : ''
    lastAction.value = { ok: true, rule: plan.rule, detail: plan.detail, scope: '边缘盒' }
    workbench.pushLog(
      'info',
      `${unit.name} · ${hex.col}.${hex.row} · ${plan.detail}${payment}`,
      plan.rule,
    )
    return true
  }
  /* ────────────────────────────── 编队收纳盒（13.7 / 3.6f） ────────────────────────────── */

  /** 13.7：把编队下属收纳进盒（图上只留标记，构成迷雾） */
  function hideInFormationBox(input: {
    formationId: string
    side: Side
    memberIds: readonly string[]
    onMapIds: readonly string[]
    markerHexText: string
    hideUnitIds: readonly string[]
  }): boolean {
    const markerHex = parseHexOf(input.markerHexText)
    if (markerHex === undefined) {
      lastAction.value = {
        ok: false,
        rule: '13.7',
        detail: '标记格格式应为「列.行」',
        scope: '编队收纳盒',
      }
      return false
    }
    const remaining = input.onMapIds
      .filter((id) => !input.hideUnitIds.includes(id))
      .map((id) => {
        const unit = workbench.units.find((item) => item.instanceId === id)
        return { unitId: id, hex: unit?.hex ?? { col: -1, row: -1 } }
      })
    const plan = planFormationBoxHide({
      formationId: input.formationId,
      markerHex,
      remainingOnMap: remaining,
      hideUnitIds: [...input.hideUnitIds],
    })
    if (!plan.ok) {
      lastAction.value = { ok: false, rule: plan.rule, detail: plan.reason, scope: '编队收纳盒' }
      workbench.pushLog('danger', `编队收纳被拒：${plan.reason}（${plan.rule}）`, plan.rule)
      return false
    }
    formationBoxes.value = {
      ...formationBoxes.value,
      [input.formationId]: {
        side: input.side,
        memberIds: [...input.memberIds],
        onMapIds: remaining.map((item) => item.unitId),
      },
    }
    lastAction.value = { ok: true, rule: plan.rule, detail: plan.data.detail, scope: '编队收纳盒' }
    workbench.pushLog('info', plan.data.detail, plan.rule)
    return true
  }

  /** 13.7：把盒内单位放回图上 */
  function revealFromFormationBox(formationId: string, releaseUnitIds: readonly string[]): boolean {
    const plan = planFormationBoxReveal({ formationId, releaseUnitIds })
    if (!plan.ok) {
      lastAction.value = { ok: false, rule: plan.rule, detail: plan.reason, scope: '编队收纳盒' }
      return false
    }
    const box = formationBoxes.value[formationId]
    if (box !== undefined) {
      formationBoxes.value = {
        ...formationBoxes.value,
        [formationId]: {
          ...box,
          onMapIds: [...new Set([...box.onMapIds, ...releaseUnitIds])],
        },
      }
    }
    lastAction.value = { ok: true, rule: plan.rule, detail: plan.data.detail, scope: '编队收纳盒' }
    workbench.pushLog('info', plan.data.detail, plan.rule)
    return true
  }

  /* ────────────────────────────── 剧本与重置 ────────────────────────────── */

  /**
   * 换剧本（重置抽签结果与标记账本）
   *
   * ★ 联调：剧本号写在**会话 store**（唯一权威）；被会话锁定（已开局）即整体拒绝，
   * 不做「剧本号没变、天气标记却按新剧本改」的半更新。
   */
  function setScenario(next: string): boolean {
    const found = scenarios.scenarios.find((scenario) => scenario.id === next)
    if (found === undefined) return false
    if (!session.setScenarioId(next)) return false
    weatherMarker.value = found.firstWeather === 'restricted' ? 'limited' : 'normal'
    lastAction.value = null
    return true
  }

  /** 重置本 store 的全部账本（不动操作台盘面） */
  function resetContainers(): void {
    markerTurn.value = 1
    weatherMarker.value = initialWeatherAir()
    railCapacityLedger.value = {
      axis: markers.railCap.initial.axis,
      soviet: markers.railCap.initial.soviet,
    }
    workbench.clearAirBoxMembers()
    edgeBoxHeld.value = { northeast: [], southeast: [] }
    workbench.edgeBoxEnteredOn = {}
    formationBoxes.value = {}
    resetSetupDraws()
    lastAction.value = null
  }

  /** ch10/ch11：清盘新建时，名单、落点及处置回执必须一起重置。 */
  function resetSetupDraws(): void {
    drawResults.value = {}
    drawShiftHexText.value = {}
    formationDrawOutcomes.value = []
  }

  /** 初设快照仅委托容器所有者捕获和还原，setup不直接改写容器账本。 */
  const setupDrawCodec: BoardCodec = {
    capture: () =>
      SetupDrawSnapshotSchema.parse({
        scenarioId: scenarioId.value,
        drawResults: drawResults.value,
        shiftHexes: drawShiftHexText.value,
        outcomes: formationDrawOutcomes.value,
      }),
    accepts(value, expectedScenario) {
      const result = SetupDrawSnapshotSchema.safeParse(value)
      return (
        result.success &&
        (expectedScenario === undefined || result.data.scenarioId === expectedScenario)
      )
    },
    restore(value) {
      if (value === undefined) resetSetupDraws()
      else {
        const loaded = SetupDrawSnapshotSchema.parse(value)
        drawResults.value = loaded.drawResults
        drawShiftHexText.value = loaded.shiftHexes
        formationDrawOutcomes.value = loaded.outcomes
      }
      lastAction.value = null
    },
  }

  return {
    // 账本
    scenarioId,
    markerTurn,
    weatherMarker,
    railCapacityLedger,
    airBoxMembers,
    edgeBoxHeld,
    formationBoxes,
    drawResults,
    setupDrawProgress,
    setupDrawsExecuted,
    resetSetupDraws,
    setupDrawCodec,
    // 批 E 切片 2：抽签的西移落点（点地图写回）与"落盘后的变化"台账（`setup` 只读它回写初设）
    drawShiftHexText,
    drawShiftHexOf,
    drawCompositionNoteOf,
    pendingShiftWestPlacements,
    setDrawShiftHexNow,
    applyShiftWestPlacementsNow,
    // 第六批 §6-A：初设自动抽签 + 单条西移摆位（初设 box 里点一格即摆一个师）
    setupDrawGroups,
    runSetupDrawsNow,
    applyShiftWestAtNow,
    applyShiftWestOneNow,
    beginDrawShiftHexPickNow,
    formationDrawOutcomes,
    alarmUnitIds,
    effectiveAlarmUnitIds,
    alarmQuotas,
    alarmInPlay,
    alarmMix,
    alarmMixRule,
    lastAction,
    specialReplLast,
    // 记录轨
    turn,
    weather,
    railCapacity,
    date,
    turnTrack,
    weatherTrack,
    railCapTrack,
    advanceTurnMarker,
    setWeatherMarker,
    setRailCapacity,
    applyRailCapacityForDate,
    // 容器
    // B12：辅助卡卡面（分区 + 区内容物）
    sharedCardViews,
    railCapCell,
    cardViews,
    cardViewsOf,
    openCardNeedsWindow,
    breakdownFaceAvailable,
    requestCardWindow,
    openCardBoxKinds,
    openCardName,
    openCardSide,
    popupCardId,
    setPopupCard,
    cardOpenId,
    toggleCardOpen,
    boxes,
    boxOf,
    boxById,
    deadPileUnits,
    breakdownUnits,
    breakdownOnMap,
    breakdownLedger,
    aircraftInBox,
    edgeBoxUnits,
    scenarioDrawBox,
    // 操作
    runReinforcementCheckNow,
    drawSpecialRepl,
    confirmSpecialReplSecondNow,
    specialReplSecondPickItems,
    specialReplRefusal,
    frontalFreeOffers,
    frontalFreeCandidatesOf,
    frontalFreeSlotOpen,
    openFrontalFreeSlotNow,
    pickFrontalFreeRebuildNow,
    takeBreakdown,
    drawFormations,
    drawnOf,
    applyDraw,
    activateAirBox,
    setAirInBox,
    transferAirToBox,
    flyOutOfBox,
    moveEdgeBox,
    canUseEdgeBoxes,
    edgeBoxEnterCandidates,
    canEnterEdgeBoxNow,
    edgeBoxBandSeats,
    enterEdgeBoxAtHex,
    edgeBoxExitCandidates,
    beginEdgeBoxExitHexPickNow,
    hideInFormationBox,
    revealFromFormationBox,
    setScenario,
    resetContainers,
    // 供面板复用的纯工具
    parseHexOf,
  }
})
