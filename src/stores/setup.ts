import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { SetupSnapshotSchema } from '@/engine/board-validation'

import { aircraft, scenarios, unitsAxis, unitsSoviet } from '@/data'
import type { HexRef, Side } from '@/data'
import {
  AIR_BASE_SITE_RULE,
  activeStackingRefusal,
  airBaseAt,
  airBoxEdgeColumn,
  assessSetupTruckLoad,
  assessSetupSpOwnership,
  canEnterSetupTerrain,
  createMapFacts,
  isSetupWiggleMotEntry,
  SETUP_WIGGLE_MOT_ANCHOR,
  SETUP_WIGGLE_MOT_RADIUS,
  boundarySideOf,
  breakdownCounterValues,
  SETUP_RULE,
  STACKING_RULE,
  WITHIN_RULE,
  isWithinStackingLimit,
  findAircraftRecord,
  findUnitRecord,
  parseSetupHexText,
  planAirSetup,
  planAutoSetup,
  planSetupPlacement,
  planSupplyOwnership,
  pendingSetupObligations,
  planTruckFullLoad,
  requiresPanzerGroupSpAssignment,
  scenarioTurnRange,
  // B50（用户 2026-09-17）：专规 3.4b 是 专规 4.1a 的**可选项** ⇒ 初设的点名要求与默认归属都看共识
  panzerGroupRulesActive,
  PANZER_GROUP_OPTION_ITEM,
  SP_TO_T,
  // IV-B：初设即指定的模式（`setupMode: 'reserve'`）与右键「初设模式」用同一条模式构造
  applyModeSwitch,
  setupEntryViews,
  setupCandidates,
  setupFlowFor,
  setupAirbaseLevelOf,
  setupHexLabel,
  setupTransportKindOf,
  validateRequiredSetupPlacements,
  type AirSetupPlan,
  type AirSetupPlacement,
  type SetupCandidateFacts,
  type SetupEntryView,
  type SetupFlowStep,
  type SetupPanzerGroup,
  type SetupPieceRef,
  type SetupPlan,
  type SupplyDumpRef,
} from '@/engine/rules'
import type { AirStatus } from '@/engine/state-types'
import {
  buildSetupEffectLedger,
  collectSetupGaps,
  runSetupEffects,
  setupEffectsExecuted as setupEffectsAreExecuted,
  setupEffectsOf,
  setupGapText,
  type RunSetupEffectsResult,
  type SetupEffectLedger,
  type SetupEffectPlacement,
  type SetupGap,
} from '@/engine/rules/setup-effects'
import { hexDistance, hexesWithin, isOnMap, onMapNeighbors, sameHex } from '@/engine/hex-geometry'
import { createId } from '@/shared'
import { counterDirOfSide, counterImageUrl } from '@/render/token-images'

import { useContainersStore } from './containers'
import { useGameSessionStore } from './session'
import { useAppStore } from './app'
import { useRecorderStore } from './recorder'
import { useHotseatStore } from './hotseat'
import { useWorkbenchStore } from './workbench'
import { tutorialAirAllInactive } from './tutorial-settings'
import {
  counterImageUrlOf,
  currentReOf,
  isHqUnit,
  mobilityOf,
  terrainsAt,
  toConsoleAirUnit,
  toConsoleUnit,
  type DeadPileEntry,
  type ConsoleUnit,
} from './workbench-model'

/**
 * 初设与开局流程（W7 C14）的操作台
 *
 * ## 分工（与其它 store 的边界）
 *   · **引擎**（`engine/rules/setup.ts`）按剧本页清单判规则、出计划（自动落位 / 自由项 / 计数账本），
 *     不写状态、不掷骰；
 *   · **本 store** 持开局流程的进度与玩家输入（自由项落位、卡车满载名单、SP 装甲集群归属），
 *     把引擎计划**落到盘面**（调用操作台既有动作），并把结论写进操作台日志；
 *   · **操作台**（`workbench.ts`）才拥有算子本体（图上的 `units` / `deadPile` / `airUnits`）。
 *
 * ## 开局顺序（数据驱动，见 `setupFlowFor`）
 *   剧本选择 → 编制抽取（在 C12 的剧本抽取盒里抽） → 卡车满载指定 → SP 归属划分 →
 *   **自动初设**（把剧本页里已定格的战斗单位与非战斗单位逐条摆好） →
 *   飞机初设（位置 + 激活态 + `*` 减损） → 玩家自定义初设（`w/i X` / 任一指挥部 / 任意空军基地）。
 *
 * ## 盘面事实（引擎不持盘面，一律由本层注入）
 *   · `hqHexes`：本方 HQ 格（`Stacked with any … HQs` 的候选）；
 *   · `airBaseHexes`：本方空军基地格（14.1a：飞机与基地同格）；
 *   · 超堆叠与可进入性：暂按「在图上」处理（IV-F / IV-I 的完整判定要等 4.8 的 RE 与地形 TEC 接入，
 *     故本层只注入地图存在性；未接的部分如实不在日志里声称已校验）。
 */

/** 单条自由项的落位输入（entryIndex → 目标格文本） */
export type SetupChoiceInput = Record<number, string>

/** 一键预设初设的结果（B2；失败一律留空并如实带出） */
export interface PresetSetupResult {
  placed: number
  remaining: number
  failures: { entryIndex: number; label: string; reason: string; tried: number }[]
  airPlaced: number
}

/**
 * 剧本选择项（B10 前置视图的一行）
 *
 * 全部字段**照抄** `scenarios.json`（不解释、不改写）；`selected` 是唯一的投影字段。
 */
export interface ScenarioChoice {
  id: string
  name: string
  /** 本剧本的回合数（回合轨上的跨度） */
  turns: number
  /** 首回合日期（原文写法，如 `8 Jul 41`） */
  firstTurn: string
  /** 末回合日期 */
  lastTurn: string
  /** 首回合先手（2.3：首回合由剧本指定，不掷骰） */
  firstPlayer: Side
  /** 与哪个剧本共用初设（空数组＝本剧本自带初设页） */
  sharedSetupWith: readonly string[]
  /** 本剧本页是否自带初设 */
  hasSetup: boolean
  /** 是否就是当前选中的剧本 */
  selected: boolean
}

/**
 * 「初设单位 box」里的分类（用户口径：飞机一类、SP/运输点一类、地面战斗单位与基地一类）
 */
export type SetupPlacingCategory = 'air' | 'supply' | 'ground'

/**
 * `requestEnterSetup` 的三种结果（用户 2026-11-18 第 1 条）
 *
 * `blocked` 模式未选齐 / 进初设被拒；`briefing` 目标窗已挂起待确认；`setup` 直接进初设。
 */
export type SetupEntryKind = 'blocked' | 'briefing' | 'setup'

/**
 * 初设里**待在地图上落位**的一项
 *
 * 四类：`self` = 剧本页只给了条件（`w/i N` / 任一指挥部）的地面项；`air` = 某一型飞机
 * （候选＝本方空军基地格）；`truck` = 需指定**满载 / 空载**的编内卡车（13.2h，不在图上落位，
 * 故 `candidates` 为空）；`shift` = ch10 抽中西移的那个师（落点按原文算法（沿道路西移 3 格）得出，道路数据不全 ⇒ 由玩家点地图给，
 * 候选＝原格 N 格半径内的图上格）。
 * 候选格一律来自引擎，故界面高亮的格一定合法。
 */
export interface SetupPlacing {
  offMapAllowed?: boolean
  kind: 'self' | 'air' | 'truck' | 'shift'
  entryIndex: number
  /**
   * ch10 西移项的**编队 id**（`kind === 'shift'` 时有值；该组抽中的师）
   *
   * ★ 为什么不用 `entryIndex`：西移的不是「剧本页某条初设项」，而是**抽签抽中的一个师**
   * （初设清单里没有这一条 ⇒ 没有 entryIndex 可指）。
   */
  formationId?: string
  /** 卡车的实例 id（`kind === 'truck'` 时有值） */
  instanceId?: string
  side: Side
  label: string
  /** 原文（自选格项用剧本页原文，飞机用机型 id） */
  raw: string
  /**
   * 批 H（用户 2026-11-16）：**地面单位的番号**（编队 / 师属标识，取自单位库 `formation`）
   *
   * 只给地面单位（`kind === 'self'`）；飞机 / SP / 运输点 / 编队西移没有这一项 ⇒ 不显示。
   * 卡面只补这一个标识，**不加**任何描述文字。
   */
  formation?: string | null
  /** 该条目的总枚数（**数量角标的分母**） */
  count: number
  /** 本项要落几枚（棋子类＝`count`，计数类与编队＝一次落完故为 1） */
  total: number
  /** 已落几枚（B11：同型多枚可**分放不同格** ⇒ 逐枚落位） */
  placed: number
  /** 还差几枚（`total - placed`；递减到 0 才关卡片） */
  remaining: number
  /**
   * 第六批条 26（S4）：**本次点地图要落多少**（仅 SP / 运输点有意义）
   *
   * · 计数类条目可分多次落在不同格 ⇒ 每次由玩家指定「这一下放几」（默认＝剩余量，即一次点完）；
   * · 棋子 / 飞机类恒为 1（一枚一枚落），此字段仅作信息。
   */
  chunk: number
  candidates: readonly HexRef[]
  /** 初设 box 的分类（仅用于分组显示） */
  category: SetupPlacingCategory
  /**
   * 第六批条 1（S1）：该项的**算子图档**（正面；无图即 null ⇒ 界面退回文字卡）
   *
   * 用户口径：初设队列要"**算子图阵列**"，不再是逐行文字（同名同图的一长串列表认不出谁是谁）。
   * 图档一律取自**数据**（单位库 / 飞机库 / 标记库）的 `images.front`，与地图渲染同一份来源；
   * 本 store 只做"这一项对应哪张图"的投影，不复制第二份图档表。
   */
  imageUrl: string | null
  /**
   * 飞机（`kind === 'air'`）：**减损面（背面）**图档；无背面图即 null
   *
   * 剧本页 `"*" = one unit begins reduced`：减损那枚翻到背面初设，界面上用背面算子图 + 「减」角标，
   * 与激活 / 未激活分栏并存（两个维度，不互相顶替）。
   */
  imageUrlBack?: string | null
  /**
   * 该格/该型此刻**不能落位的原因**（null = 可以）
   *
   * 例：飞机条目在本方还没有空军基地时无处可放 ⇒ 提示"先落空军基地（14.1a）"，
   * 而不是让玩家点了一个没有候选的卡片、再看到一个"调用方未提供 airBaseHexes"的引擎缺口。
   */
  blockedReason: string | null
  /**
   * 飞机（`kind === 'air'`）：**下一枚**是否以减损面初设
   *
   * 原文口径是剧本页 `"*" = one unit begins reduced`（不是 Damaged）：该型有一枚翻到背面，
   * 空战 / 轰炸取背面印值。仅作展示，判定仍由 `planAirSetup` 的 `reduced[]` 给出。
   */
  airReduced?: boolean
  /** 飞机：本型**尚未落位**的枚里还有几枚是减损（含下一枚）；无减损即 0 */
  airReducedRemaining?: number
  /**
   * 飞机：**下一枚**在 `planAirSetup` 三条并列数组里的下标（`statuses` / `reduced` / `steps`）
   *
   * 界面四栏点选与「入盒」按钮都把它原样交回 store；同一下标才能保证状态与军力不串。
   */
  faceIndex?: number
}

/**
 * P4 / UI1-b：**已完成项**（初设队列第三组的只读投影）
 *
 * ★ 只供展示：来源全是既有事实 —— `completed` 台账（自选 / 飞机项的落满标记）与
 *   `containers.pendingShiftWestPlacements`（抽签已自动摆位＝盘面既成事实）。
 *   本投影**不新增任何 UI 完成标记**，也**不参与任何判定** ——
 *   `pendingPlacement` / `requiredSetupIssues` / `canFinishSetup` 都不读它。
 */
export interface CompletedPlacement {
  /** 稳定 key（self:条目下标 / air:方:条目下标 / shift:编队 id） */
  key: string
  kind: 'self' | 'air' | 'shift'
  side: Side
  label: string
  placed: number
  total: number
  imageUrl: string | null
  category: SetupPlacingCategory
}

/** 条目类别 → 初设 box 分类（飞机 / SP 与运输点 / 地面与基地） */
function categoryOfEntry(kind: string): SetupPlacingCategory {
  if (kind === 'aircraft') return 'air'
  if (kind === 'sp' || kind === 'transport_point') return 'supply'
  return 'ground'
}

/**
 * 第六批条 1（S1）：**单位库记录 → 算子正面图档**
 *
 * 只用**数据**里已有的 `images.front`（与 `render/token-images` 同源），不另建图档表；
 * 查不到即 `null`（界面退回文字卡），绝不猜一个文件名。
 */
function imageUrlOfRecordId(unitId: string | null | undefined): string | null {
  if (unitId === null || unitId === undefined || unitId === '') return null
  const hit = [...unitsAxis.units, ...unitsSoviet.units].find((record) => record.id === unitId)
  return hit?.images?.front ? counterImageUrl(counterDirOfSide(hit.side), hit.images.front) : null
}

/** 批 H：单位库记录 → **番号**（编队 / 师属标识；查不到就不显示，不猜） */
function formationOfUnitId(unitId: string | null | undefined): string | null {
  if (unitId === null || unitId === undefined || unitId === '') return null
  const hit = [...unitsAxis.units, ...unitsSoviet.units].find((record) => record.id === unitId)
  return hit?.formation ?? null
}

/** 飞机库记录 → 算子正面图档（`air` 项用机型 id） */
function imageUrlOfAircraftId(aircraftId: string | null | undefined): string | null {
  if (aircraftId === null || aircraftId === undefined || aircraftId === '') return null
  const hit = aircraft.aircraft.find((record) => record.aircraftId === aircraftId)
  return hit?.images?.front ? counterImageUrl(counterDirOfSide(hit.side), hit.images.front) : null
}

/** 飞机库记录 → **减损面（背面）**图档；无背面图即 null（界面回退正面，不猜文件名） */
function imageUrlBackOfAircraftId(aircraftId: string | null | undefined): string | null {
  if (aircraftId === null || aircraftId === undefined || aircraftId === '') return null
  const hit = aircraft.aircraft.find((record) => record.aircraftId === aircraftId)
  return hit?.images?.back ? counterImageUrl(counterDirOfSide(hit.side), hit.images.back) : null
}

/** 决策队列的一堆叠（用户口径：地面 / 非战斗 / 飞机 / 卡车各一堆） */
export interface DecisionStack {
  key: SetupPlacingCategory | 'truck'
  label: string
  /** 这堆里**还剩多少枚**（数量角标之和；卡车按辆计） */
  count: number
  /** 这堆里的卡片（每项一张） */
  items: readonly SetupPlacing[]
}

/** 卡车装载决定（13.2h：编内卡车只有剧本页明示才满载） */
export interface TruckDecision {
  instanceId: string
  unitId: string
  name: string
  /** 当前是否标为满载（满载＝载 1 SP） */
  full: boolean
  /** 剧本要求的满载辆数（null = 本剧本无此项） */
  requiredFull: number | null
}

export const useSetupStore = defineStore('setup', () => {
  const workbench = useWorkbenchStore()
  const containers = useContainersStore()
  const game = useGameSessionStore()
  const hotseat = useHotseatStore()
  const app = useAppStore()
  const recorder = useRecorderStore()

  /* ────────────────────────────── 状态（本 store 的账本） ────────────────────────────── */

  /**
   * 当前剧本（开局流程第一步）
   *
   * ★ 联调（**单一权威**）：剧本号的唯一权威是**会话 store**（`session.scenarioId`，未开局也存在）；
   * 本处只做投影 ⇒ 换剧本 / 读档后本面板、操作台、容器抽取盒同时跟随，不可能各存一份。
   */
  const scenarioId = computed<string>(() => game.scenarioId)

  /** 自动初设是否已落盘 */
  const applied = ref(false)

  /** 玩家自定义初设的落位选择：条目下标 → 格号文本 */
  const selfChoices = ref<SetupChoiceInput>({})

  /** 卡车满载指定（建制内卡车的实例 id） */
  const truckFullIds = ref<string[]>([])

  /** SP 装甲集群归属：dumpId → 集群（Setup Note F） */
  const spAssignments = ref<Record<string, SetupPanzerGroup>>({})

  /** SP dump 台账（自动初设落盘时从账本生成） */
  const spDumps = ref<SupplyDumpRef[]>([])

  /**
   * 专规 3.4b：**已点格、尚未选集群**的一次 SP 落位
   *
   * 「摆一个确认一个」——地图上放下德军 SP 后不立即落账，先把本次落位暂存在这里，
   * 玩家在常驻的 Guderian / Hoth 二选一里选定后才真正落盘（未选不算摆完）。
   */
  const pendingSpPlacement = ref<{ entryIndex: number; hex: HexRef; amount: number } | null>(null)

  /** 专规 3.4b：地图上点中的**已预摆、尚未归属**的德军 SP（等待本次指定集群） */
  const pendingSpOwnershipDumpId = ref<string | null>(null)

  /** 飞机落位：条目下标 → 基地格文本（14.1a） */
  const airChoices = ref<SetupChoiceInput>({})

  /** 各步骤是否已完成（开局流程进度） */
  const completed = ref<Record<string, boolean>>({})

  /** 最近一次动作结论（失败如实显示原因码） */
  const lastAction = ref<{ ok: boolean; rule: string; detail: string } | null>(null)

  /** 落盘时的数据缺口与提示（如实带出，不静默） */
  const notes = ref<string[]>([])

  /**
   * G3：**加载期**初设数据缺口（`setupGaps`）
   *
   * 规格 §3.4：字段缺失 ⇒ 跳过该限制/效果 + 在加载与首局日志各登记一次。
   * 只登记真正缺的字段（见 `collectSetupGaps`），不猜剧本意图；换剧本时整体重算。
   */
  const setupGaps = ref<SetupGap[]>([])

  /* ────────────────────────────── 派生（引擎结论） ────────────────────────────── */

  /** 初设条目视图（当前剧本；含初设源解析） */
  const entries = computed<readonly SetupEntryView[]>(() => setupEntryViews(scenarioId.value))

  /** 开盘流程步骤清单（哪一步适用本剧本，由引擎给；专规 3.4b 未启用时不带归属说明） */
  const flow = computed<readonly SetupFlowStep[]>(() => {
    const steps = setupFlowFor(scenarioId.value)
    if (panzerGroupRulesOn()) return steps
    return steps.map((step) =>
      step.id === 'spOwnership' ? { ...step, detail: 'SP 归带上图的一方（12.1d）' } : step,
    )
  })

  /** 本方 HQ 格（4.8b D 的「指挥部」同义；由盘面推出） */
  function hqHexesOf(side: Side): HexRef[] {
    return workbench.units
      .filter((unit) => unit.side === side && isHqUnit(unit))
      .map((unit) => unit.hex)
  }

  /** 本方空军基地格（14.1a） */
  function airBaseHexesOf(side: Side): HexRef[] {
    return workbench.units
      .filter((unit) => unit.side === side && unit.noncombatKind === 'air_base')
      .map((unit) => unit.hex)
  }

  /**
   * IV-F：该格当前已有的 RE 合计（4.8：一格最多 10 RE）
   *
   * 只统计**已落盘**的算子；初设放置时由 `planSetupPlacement` 加上本条目的 RE 再比上限。
   */
  function existingReAt(hex: HexRef): number {
    return workbench.units
      .filter((unit) => sameHex(unit.hex, hex))
      .reduce((sum, unit) => sum + (unit.re === undefined ? 0 : currentReOf(unit)), 0)
  }

  /**
   * IV-I：该格对这一枚棋子是否可按常规移动进入
   *
   * 「常规移动」= **移动面**（3.1a 逐面机动类型；`mobilityOf(record, 'move')`）。
   * 判据只取地形禁止表（6.2d 的 `prohibited`），不看 MA——印刷 MA=0 的静态单位仍可初设。
   * 6.2a / 9.1f：轮式/履带对沼泽等格是 P，但**该格边有可走的路/铁时可沿路进入** ⇒
   * 逐条相邻格边再试一次；无路沼泽仍拒绝（不是对所有沼泽无条件放行）。
   * 库中找不到该记录 ⇒ 不拦（缺数据不伪造结论；缺口另有 `dataGaps` 记账）。
   */
  const mapFacts = createMapFacts()
  function canEnterAt(hex: HexRef, piece: SetupPieceRef | null): boolean {
    if (piece === null || piece.unitId === null) return true
    const record = findUnitRecord(piece.unitId)
    if (record === undefined) return true
    return canEnterSetupTerrain({
      terrainsPresent: terrainsAt(hex),
      mobility: mobilityOf(record, 'move'),
      crossings: onMapNeighbors(hex).map(({ hex: from }) => mapFacts.crossingBetween(from, hex)),
    })
  }

  /** 注入给引擎的盘面事实（可指定按哪一方取 HQ / 空军基地） */
  function factsFor(side: Side | null = null): SetupCandidateFacts {
    if (side === null) return {}
    return {
      hqHexes: hqHexesOf(side),
      airBaseHexes: airBaseHexesOf(side),
      // IV-F（4.8）：初设不得超堆叠；IV-I：按棋子移动面判地形禁止（原文逐"单位"）
      existingRe: existingReAt,
      canEnter: canEnterAt,
    }
  }

  /** 自动初设计划（双方；盘面事实取双方的） */
  const plan = computed<SetupPlan | null>(() => {
    const facts: SetupCandidateFacts = {
      hqHexes: [...hqHexesOf('axis'), ...hqHexesOf('soviet')],
      airBaseHexes: [...airBaseHexesOf('axis'), ...airBaseHexesOf('soviet')],
      canEnter: canEnterAt,
    }
    const outcome = planAutoSetup({ scenarioId: scenarioId.value, facts })
    return outcome.ok ? outcome.data : null
  })

  /** 引擎在计划里记下的数据缺口（缺链接 / 缺事实 / 未识别放置方式） */
  const dataGaps = computed<readonly string[]>(() => plan.value?.dataGaps ?? [])

  /** 该方的飞机初设计划 */
  function airPlanOf(side: Side): AirSetupPlan | null {
    const outcome = planAirSetup({
      scenarioId: scenarioId.value,
      side,
      facts: factsFor(side),
      // 教学开局：盒子里的飞机以未激活开始，整备（14.1a）才有对象；判定仍走原路
      policyOverride: tutorialAirAllInactive.value ? 'all_inactive' : undefined,
    })
    return outcome.ok ? outcome.data : null
  }

  /**
   * 初设里的建制内卡车（来源＝编队的 `isOrganicTruck` 下属）
   *
   * ★ B11 修正（13.2h 的"落子即记 `loadedSpT`"此前**根本没落到盘上**）：
   *   修前这里把 `piece.unitId`（**单位库记录 id**）同时当成 `instanceId` 用，
   *   而 `designateTrucks` 是按**盘上实例 id** 找算子的 ⇒ `find` 永远返回 undefined，
   *   满载标记一次都没写进 `loadedSpT`（测试还真绿，因为失败被 `if (unit !== undefined)` 吞掉了）。
   *   现在改成：先在盘上找出**单位记录属于计划里那些卡车**的算子，再取它们的**真实实例 id**。
   */
  const setupTrucks = computed(() => {
    /*
     * 编内卡车来自**全部初设条目**（含 `w/i` 这些玩家选格项）。† 现在整堆落原文格，
     * 但条目仍全部扫描，避免后续任何落位方式变化后卡车名单漏读。
     */
    const truckRecordIds = new Set(
      entries.value
        .flatMap((entry) => entry.pieces)
        .filter((piece) => piece.isOrganicTruck && piece.unitId !== null)
        .map((piece) => piece.unitId as string),
    )
    return workbench.units
      .filter((unit) => truckRecordIds.has(unit.unitId))
      .map((unit) => ({ instanceId: unit.instanceId, unitId: unit.unitId }))
  })

  /**
   * 须玩家定夺的**非飞机**自由项
   *
   * 飞机条目（`At any air bases`，14.1a）虽也属自由放置，但它的位置还要配**激活态与减损**，
   * 由「飞机初设」那一步专门处理 ⇒ 这里排除，避免同一件事在两处各说一遍。
   */
  const selfChoiceEntries = computed<readonly SetupEntryView[]>(() =>
    entries.value.filter((entry) => !entry.automatic && entry.kind !== 'aircraft'),
  )

  /** 该方须玩家定夺的自由项（不含飞机） */
  function choicesOf(side: Side): readonly SetupEntryView[] {
    return selfChoiceEntries.value.filter((entry) => entry.side === side)
  }

  /**
   * 专规 4.3（可选）B：1.Mot Div 的额外落点 —— 18.17 一格内
   *
   * 未启用 / 本条不是 1.Mot Div ⇒ 空数组（调用方据此保持原候选范围与原始校验）。
   */
  function wiggleMotExtraCandidates(entry: SetupEntryView): readonly HexRef[] {
    if (!game.rule4On('setupWiggle')) return []
    if (!isSetupWiggleMotEntry(entry)) return []
    return hexesWithin(SETUP_WIGGLE_MOT_ANCHOR, SETUP_WIGGLE_MOT_RADIUS, { onMapOnly: true })
  }

  /**
   * 某条自由项的候选格（按**该条目的所属方**注入盘面事实）
   *
   * 与引擎同一条路（`setupCandidates` + IV-I 过滤），故界面给出的选项一定落在合法范围内。
   * 专规 4.3 启用时，1.Mot Div 额外并入「18.17 一格内」。
   */
  function candidatesOf(entryIndex: number): readonly HexRef[] {
    const entry = entries.value.find((view) => view.index === entryIndex)
    if (entry === undefined) return []
    const base = setupCandidates(entry, factsFor(entry.side))
    const extra = wiggleMotExtraCandidates(entry)
    if (extra.length === 0) return base
    return [...base, ...extra.filter((hex) => !base.some((item) => sameHex(item, hex)))]
  }

  /* ────────────────────────────── 地图点选放置（初设重做） ────────────────────────────── */

  /**
   * 当前正在地图上选落点的那一项（null = 不在放置中）
   *
   * 初设里**不能直接落位**的项都走这一条路：在「初设单位 box」里点一项 ⇒
   * 该项的候选格在地图上高亮 ⇒ 点其中一格即落位。候选格一律由引擎给
   * （`setupCandidates` / `planAirSetup` 的 `candidates`），本 store 只做校验与落盘。
   */
  const placing = ref<SetupPlacing | null>(null)
  /**
   * B1（用户 2026-11-17）：初设落位的**撤回栈**
   *
   * 初设的落位会同时改算子 / 飞机 / 补给账 / 进度账；撤回时必须一并还原，
   * 不能让"算子回去了、进度还记着"这种半截状态出现。故用整体快照，不逐字段反推。
   *
   * 栈而不是单步：撤完最近一次后，按钮要指向真正的上一步；没有才收起。
   * 每条都带"落位前"的绝对快照 ⇒ 连续撤回不会把更早的落位回滚两次。
   */
  type PlacementUndoEntry = {
    label: string
    snapshot: ReturnType<typeof capturePlacementState>
  }
  const placementUndoStack: PlacementUndoEntry[] = []
  const lastPlacement = ref<{ label: string } | null>(null)

  /*
   * ── 逐枚落位的进度账本（B11，修备忘 #2）─────────────────────────────
   *
   * 用户口径⑨/备忘 #2：「同种单位有多个会**一起放进地图**，不能分开放不同格」——
   * 要求「点堆叠 ▸ 选一项 ▸ **逐个落子**，数量角标递减到 0 才关卡片」。
   * 故按条目（飞机按"某方某型"）记**已落几枚**，落位时只落一枚、进度 +1。
   */
  const placedSelfInstances = ref<Record<number, number>>({})
  /**
   * † 条目（`fixedTolerant`）的**盘面散开**状态
   *
   * 初设开始时引擎把整堆落进原文格（可超 10 RE）；玩家在地图堆叠里点一枚 ⇒
   * 本状态给出该条目 ±1 的候选格（地图高亮），拖/点到其中一格即散开。
   * 不占 `placing`（初期栏自由项），也不算“未落位”；只在盘面操作。
   */
  interface StackDisperse {
    instanceId: string
    entryIndex: number
    side: Side
    candidates: HexRef[]
  }
  const stackDisperse = ref<StackDisperse | null>(null)
  const placedAirInstances = ref<Record<string, number>>({})
  /**
   * 批 G / 2026-11-19：该型飞机的**落位顺序**（存计划下标，不存状态）
   *
   * 计划里每型的 `statuses` / `reduced` / `steps` 是三条并列数组，同一个下标才是同一枚飞机的
   * 完整“面”。旧实现只置换 `statuses`，会把「激活」贴到减损那枚的军力上——状态与印值错位。
   * 现在置换**下标**，三条数组始终一起走：玩家在四栏里点哪一枚，就先把那一枚换到待落位位。
   *
   * 只置换同型内等价的飞机，不改变任何规则数值，也不凭空增减枚数。
   */
  const airFaceOrder = ref<Record<string, number[]>>({})

  /** 飞机进度键（同一型在两方都可能出现 ⇒ 带上阵营） */
  function airProgressKey(side: Side, entryIndex: number): string {
    return `${side}:${entryIndex}`
  }

  /**
   * 该条目要落**几枚 / 几点**
   *
   * · **SP / 运输点**（条 26 / S4）：以**实际量**计（`entry.count` 就是 SP 数 / 运输点数），
   *   且可分多次落在不同格（每次由 `placing.chunk` 决定这一下放多少）；
   * · **空军基地**：一座，返回 1；
   * · **编队**：一次落完整条，返回 1；
   * · **棋子类**（unit / hq / extender）且 `count > 1`：逐枚落，返回 `count`。
   */
  function selfInstanceTotalOf(entry: SetupEntryView): number {
    if (entry.kind === 'sp' || entry.kind === 'transport_point') return Math.max(1, entry.count)
    if (entry.kind === 'airbase' || entry.kind === 'formation') return 1
    return Math.max(1, entry.count)
  }

  /** 该条目已落几枚 */
  function selfPlacedOf(entryIndex: number): number {
    return placedSelfInstances.value[entryIndex] ?? 0
  }

  /**
   * † 单位记录 → 条目（盘面实例反查“这一枚能不能散开”）
   *
   * 不另存实例账：读档/撤回后仍按单位库 id 反查，避免“映射丢了就不能拖”。
   * 同一单位 id 在一个剧本里只属一个 † 条目（死亡堆同名条目不在盘上）。
   */
  const tolerantEntryByUnitId = computed(() => {
    const map = new Map<string, SetupEntryView>()
    for (const entry of entries.value) {
      if (entry.placement !== 'fixedTolerant') continue
      for (const piece of entry.pieces) {
        if (piece.unitId !== null) map.set(piece.unitId, entry)
      }
    }
    return map
  })

  function tolerantEntryOfUnit(unit: { unitId: string }): SetupEntryView | undefined {
    return tolerantEntryByUnitId.value.get(unit.unitId)
  }

  /** 这一枚是否属于 † 条目（＝可从盘面堆叠里拖出散开；换手期间只动当前布设方） */
  /**
   * 该算子是否属于「初设 † 条目、可散开」
   *
   * ★ 收束即失效：初设结束后这套判据只剩副作用——移动阶段点堆叠会把它当成
   *   「初设多选散开」，`mapView` 于是把 † 条的**初设 ±1 范围**（青柠虚线环 +
   *   「初设可放置」字样）重新铺到地图上，等于泄露初设落位范围（用户 2026-11-26）。
   */
  function isStackDisperseUnit(instanceId: string): boolean {
    if (finished.value) return false
    const unit = workbench.units.find((item) => item.instanceId === instanceId)
    if (unit === undefined) return false
    if (tolerantEntryOfUnit(unit) === undefined) return false
    return setupSideCursor.value === null || setupSideCursor.value === unit.side
  }

  /**
   * 当前**超 10 RE**（4.8 / IV-F）的格
   *
   * † 整堆默认落原文格，故这些格是**必做散开**；其余 † 格能塞下就不回填、只作可选。
   * `movableIds` 只列本格内属于 † 条目的算子（固定格算子不能动）。
   */
  const overStackedHexes = computed<
    readonly {
      hex: HexRef
      label: string
      re: number
      side: Side
      movableIds: string[]
    }[]
  >(() => {
    const groups = new Map<string, { hex: HexRef; side: Side; units: typeof workbench.units }>()
    for (const unit of workbench.units) {
      const key = `${unit.hex.col}.${unit.hex.row}:${unit.side}`
      const group = groups.get(key)
      if (group === undefined) {
        groups.set(key, { hex: { ...unit.hex }, side: unit.side, units: [unit] })
      } else group.units.push(unit)
    }
    const rows: { hex: HexRef; label: string; re: number; side: Side; movableIds: string[] }[] = []
    for (const group of groups.values()) {
      const re = group.units.reduce((sum, unit) => sum + currentReOf(unit), 0)
      if (isWithinStackingLimit(re)) continue
      rows.push({
        hex: group.hex,
        label: setupHexLabel(group.hex),
        re,
        side: group.side,
        movableIds: group.units
          .filter((unit) => tolerantEntryOfUnit(unit) !== undefined)
          .map((unit) => unit.instanceId),
      })
    }
    return rows.sort((a, b) => a.hex.col - b.hex.col || a.hex.row - b.hex.row)
  })

  /** 选中盘面堆叠里的某一枚 † 算子 ⇒ 铺出它所在条目的 ±1 候选（地图高亮） */
  function beginStackDisperse(instanceId: string): boolean {
    if (finished.value) return false
    const unit = workbench.units.find((item) => item.instanceId === instanceId)
    if (unit === undefined) return false
    if (setupSideCursor.value !== null && setupSideCursor.value !== unit.side) return false
    const entry = tolerantEntryOfUnit(unit)
    if (entry === undefined) return false
    const candidates = candidatesOf(entry.index)
    if (candidates.length === 0) return false
    stackDisperse.value = {
      instanceId,
      entryIndex: entry.index,
      side: entry.side,
      candidates: candidates.map((hex) => ({ col: hex.col, row: hex.row })),
    }
    return true
  }

  function cancelStackDisperse(): void {
    stackDisperse.value = null
  }

  /**
   * † 算子散开的一条校验（不落盘、不记日志）
   *
   * 与普通初设落位**共用** `planSetupPlacement`：IV-A 范围（±1）+ IV-I 可进入 +
   * IV-F 10 RE（按**该枚当前 RE**，9.11d）。分组散开时逐枚独立校验，
   * 已落位的同伴计入目标格的既有 RE。
   */
  function stackMoveOutcomeOf(
    unit: (typeof workbench.units)[number],
    entry: SetupEntryView,
    target: HexRef,
  ) {
    const extraCandidates = wiggleMotExtraCandidates(entry)
    const facts: SetupCandidateFacts = {
      ...factsFor(unit.side),
      // 目标格的“既有 RE”不含这一枚自己（9.11d 当前 RE）
      existingRe: (hex) =>
        workbench.units
          .filter((item) => sameHex(item.hex, hex) && item.instanceId !== unit.instanceId)
          .reduce((sum, item) => sum + (item.re === undefined ? 0 : currentReOf(item)), 0),
    }
    return planSetupPlacement({
      entry,
      targetHex: target,
      facts,
      re: currentReOf(unit),
      ...(extraCandidates.length === 0 ? {} : { extraCandidates }),
    })
  }

  /** 当前布设方、且属于 † 条目的实例（多选拖动只带这些） */
  function dispersableIdsAmong(ids: readonly string[]): string[] {
    return ids.filter((id) => isStackDisperseUnit(id))
  }

  /**
   * 这些 † 单位**各自允许落位**的格并集（初设多选时地图高亮）
   *
   * 与落位判据同源：候选一律由 `candidatesOf`（引擎 `setupCandidates` + IV-A 过滤）给出，
   * 本函数只做并集去重，不扩大范围。
   */
  function disperseCandidatesFor(ids: readonly string[]): HexRef[] {
    const out: HexRef[] = []
    for (const id of ids) {
      const unit = workbench.units.find((item) => item.instanceId === id)
      if (unit === undefined || !isStackDisperseUnit(id)) continue
      const entry = tolerantEntryOfUnit(unit)
      if (entry === undefined) continue
      for (const hex of candidatesOf(entry.index)) {
        if (!out.some((item) => sameHex(item, hex))) out.push({ col: hex.col, row: hex.row })
      }
    }
    return out
  }

  /**
   * 当前布设方 † 条目的**常亮范围**（各条目 ±N 候选格的并集）
   *
   * 用户 2026-11-18：范围高亮不再依赖"点中某一枚"——轮到该方初设时，这些格一直铺在
   * 地图上（由 `map-view` 的 `setupCandidates` 投影，渲染层照旧画青柠环）。
   * 只收 `fixedTolerant`；其它放置方式仍按既有初设规则处理，不并入这里。
   */
  const rangeCandidatesOfSetupSide = computed<readonly HexRef[]>(() => {
    if (finished.value) return []
    const side = setupSideCursor.value
    if (side === null) return []
    const out: HexRef[] = []
    for (const entry of entries.value) {
      if (entry.side !== side || entry.placement !== 'fixedTolerant') continue
      for (const hex of candidatesOf(entry.index)) {
        if (!out.some((item) => sameHex(item, hex))) out.push({ col: hex.col, row: hex.row })
      }
    }
    return out
  })

  /**
   * 把一枚 † 算子散到目标格
   *
   * 移动只改 `hex`、不改实例 id，故卡车满载标记与 `loadedSpT` 原样保留（13.2h）。
   */
  function moveStackUnit(instanceId: string, target: HexRef): boolean {
    if (finished.value) return record({ ok: false, rule: SETUP_RULE, reason: 'setupFinished' })
    const unit = workbench.units.find((item) => item.instanceId === instanceId)
    if (unit === undefined) return record({ ok: false, rule: SETUP_RULE, reason: 'unitNotFound' })
    if (setupSideCursor.value !== null && setupSideCursor.value !== unit.side)
      return record({ ok: false, rule: SETUP_RULE, reason: 'notCurrentSetupSide' })
    const entry = tolerantEntryOfUnit(unit)
    if (entry === undefined)
      return record({ ok: false, rule: SETUP_RULE, reason: 'notTolerantUnit' })
    if (sameHex(unit.hex, target))
      return record({ ok: false, rule: SETUP_RULE, reason: 'stackSameHex' })
    const outcome = stackMoveOutcomeOf(unit, entry, target)
    if (!outcome.ok) return record(outcome)
    const snapshot = capturePlacementState()
    const from = setupHexLabel(unit.hex)
    unit.hex = { ...target }
    recordPlacementUndo(`† ${unit.unitId} ${from} → ${setupHexLabel(target)}`, snapshot)
    // 保持高亮：同一枚可继续换格，直到玩家点别的堆叠
    const candidates = candidatesOf(entry.index)
    stackDisperse.value = {
      instanceId,
      entryIndex: entry.index,
      side: entry.side,
      candidates: candidates.map((hex) => ({ col: hex.col, row: hex.row })),
    }
    return record({
      ok: true,
      rule: WITHIN_RULE,
      data: {
        detail: `† 散开：${entry.raw} ⇒ ${setupHexLabel(target)}（${entry.anchors.map(setupHexLabel).join(' / ')} ±${String(entry.radius ?? 1)} 格，IV-A / IV-F）`,
      },
    })
  }

  /**
   * 一次拖动把**选中的多枚** † 算子一起散到同一格（用户 2026-11-18）
   *
   * 逐枚独立过 `stackMoveOutcomeOf`（IV-A / IV-I / IV-F 同一套判据）：先到的先占 RE，
   * 后面的若把格塞过 10 RE 就留在原格并记原因——不因一枚失败把已经能走的同伴退回。
   * 整组只记**一条**撤回快照（一次拖动＝一步）。
   */
  function moveStackUnits(ids: readonly string[], target: HexRef): boolean {
    if (finished.value) return record({ ok: false, rule: SETUP_RULE, reason: 'setupFinished' })
    const movable = ids
      .map((id) => ({ unit: workbench.units.find((item) => item.instanceId === id), id }))
      .filter(
        (item): item is { unit: (typeof workbench.units)[number]; id: string } =>
          item.unit !== undefined &&
          (setupSideCursor.value === null || setupSideCursor.value === item.unit.side) &&
          tolerantEntryOfUnit(item.unit) !== undefined,
      )
    if (movable.length === 0)
      return record({ ok: false, rule: SETUP_RULE, reason: 'notTolerantUnit' })
    const snapshot = capturePlacementState()
    let moved = 0
    let failure: ReturnType<typeof planSetupPlacement> | null = null
    for (const item of movable) {
      if (sameHex(item.unit.hex, target)) continue
      const entry = tolerantEntryOfUnit(item.unit)
      if (entry === undefined) continue
      const outcome = stackMoveOutcomeOf(item.unit, entry, target)
      if (!outcome.ok) {
        failure ??= outcome
        continue
      }
      item.unit.hex = { ...target }
      moved += 1
    }
    if (moved === 0) {
      return record(failure ?? { ok: false, rule: SETUP_RULE, reason: 'stackSameHex' })
    }
    recordPlacementUndo(`† 散开 ×${String(moved)} → ${setupHexLabel(target)}`, snapshot)
    // 高亮由选中集驱动（`disperseCandidatesFor`），这里不再挂单枚候选
    stackDisperse.value = null
    const failed = movable.length - moved
    const failNote =
      failure !== null && !failure.ok
        ? `；其余 ${String(failed)} 枚未动（${failure.rule}）`
        : failed > 0
          ? `；其余 ${String(failed)} 枚未动`
          : ''
    return record({
      ok: true,
      rule: WITHIN_RULE,
      data: {
        detail: `† 散开：${String(moved)} 枚 ⇒ ${setupHexLabel(target)}${failNote}（IV-A / IV-F）`,
      },
    })
  }

  /**
   * 地图点了一格且处于 † 散开选中态 ⇒ 当作“把这一枚散到该格”
   *
   * 用户 2026-11-18：**只接管范围内的格**。范围外的一击必须交回常规初设分派
   * （选别的单位 / 落 box 里的项），否则玩家会被"散开这一枚"困住，没法先去布别的单位。
   */
  function moveStackUnitAtHex(hex: HexRef): boolean {
    const current = stackDisperse.value
    if (current === null) return false
    if (!current.candidates.some((item) => sameHex(item, hex))) return false
    moveStackUnit(current.instanceId, hex)
    return true
  }

  /** 开始在地图上放置一条**自选格**初设项（地面单位 / HQ / 运输点…） */
  function beginSelfPlacement(entryIndex: number): boolean {
    const entry = selfChoiceEntries.value.find((view) => view.index === entryIndex)
    if (entry === undefined) {
      return record({ ok: false, rule: SETUP_RULE, reason: `selfEntryNotFound:${entryIndex}` })
    }
    if (!setupTurnAllows(entry.side)) return setupTurnFailure(entry.side)
    const candidates = candidatesOf(entryIndex)
    if (candidates.length === 0) {
      return record({ ok: false, rule: SETUP_RULE, reason: `noCandidates:${entryIndex}` })
    }
    const total = selfInstanceTotalOf(entry)
    const placed = selfPlacedOf(entryIndex)
    if (placed >= total || completed.value[`self:${entryIndex}`]) {
      placing.value = null
      return record({ ok: false, rule: 'IV', reason: 'nothingToPlace' })
    }
    // 用户 2026-11-18：开始布别的项 ⇒ 收起上一枚的 ±1 选中态（不拿旧选中吞这一轮点击）
    stackDisperse.value = null
    placing.value = {
      kind: 'self',
      entryIndex,
      side: entry.side,
      label: entry.name ?? entry.raw,
      raw: entry.raw,
      count: entry.count,
      total,
      placed,
      remaining: Math.max(0, total - placed),
      // 第六批条 26（S4）：计数类默认一次点完（chunk＝剩余）；棋子类恒 1
      chunk:
        entry.kind === 'sp' || entry.kind === 'transport_point' ? Math.max(0, total - placed) : 1,
      candidates: candidates.map((hex) => ({ col: hex.col, row: hex.row })),
      category: categoryOfEntry(entry.kind),
      // 第六批条 1（S1）：算子图阵列
      imageUrl: imageUrlOfEntry(entry),
      // 批 H：地面单位 + 番号（编队 / 师属标识；非地面类为 null，界面不显示）
      formation: formationOfEntry(entry),
      blockedReason: null,
    }
    lastAction.value = null
    return true
  }

  /** 该型飞机**当前**的落位顺序（计划下标；玩家四栏点选后可能已局部置换） */
  function airFaceOrderOf(side: Side, entryIndex: number, count: number): number[] {
    const key = airProgressKey(side, entryIndex)
    const existing = airFaceOrder.value[key]
    if (existing !== undefined && existing.length === count) return [...existing]
    return Array.from({ length: count }, (_item, index) => index)
  }

  /**
   * 把玩家点中的那一枚（计划下标 `faceIndex`）换到**待落位位**（`placed`）
   *
   * 返回 false ＝ 该枚已落位 / 下标越界，调用方据此如实拒绝，不静默换一枚。
   */
  function selectAirFace(side: Side, entryIndex: number, faceIndex: number): boolean {
    const row = airPlanOf(side)?.placements.find((item) => item.entryIndex === entryIndex)
    if (row === undefined) return false
    const key = airProgressKey(side, entryIndex)
    const placed = placedAirInstances.value[key] ?? 0
    if (placed >= row.count) return false
    const order = airFaceOrderOf(side, entryIndex, row.count)
    const at = order.indexOf(faceIndex, 0)
    if (at < placed) return false
    ;[order[placed], order[at]] = [order[at]!, order[placed]!]
    airFaceOrder.value = { ...airFaceOrder.value, [key]: order }
    return true
  }

  /**
   * 批 G（用户 2026-11-16）：该型飞机**剩余**各激活态的枚数（分栏栏头的数）
   *
   * 只读计划与落位顺序；不在界面侧自己拼规则。
   */
  function airStatusCounts(side: Side, entryIndex: number): { active: number; inactive: number } {
    const row = airPlanOf(side)?.placements.find((item) => item.entryIndex === entryIndex)
    if (row === undefined) return { active: 0, inactive: 0 }
    const placed = placedAirInstances.value[airProgressKey(side, entryIndex)] ?? 0
    const rest = airFaceOrderOf(side, entryIndex, row.count)
      .slice(placed)
      .map((faceIndex) => row.statuses[faceIndex] ?? 'inactive')
    return {
      active: rest.filter((status) => status === 'active').length,
      inactive: rest.filter((status) => status === 'inactive').length,
    }
  }

  /**
   * 飞机剩余各“面”的投影（四栏：激活/未激活 × 完好/减损）
   *
   * 每项带**计划下标** `faceIndex`：界面点哪一枚，就把它交给 `beginAirPlacement` /
   * `placeAirInOffMapBoxNow`，由 store 换到待落位位。图档按减损面取背面。
   */
  function pendingAirFaces(
    side: Side,
    entryIndex: number,
  ): readonly {
    faceIndex: number
    status: AirStatus
    reduced: boolean
    imageUrl: string | null
  }[] {
    const row = airPlanOf(side)?.placements.find((item) => item.entryIndex === entryIndex)
    if (row === undefined) return []
    const placed = placedAirInstances.value[airProgressKey(side, entryIndex)] ?? 0
    const front = imageUrlOfAircraftId(row.aircraftId)
    const back = imageUrlBackOfAircraftId(row.aircraftId)
    return airFaceOrderOf(side, entryIndex, row.count)
      .slice(placed)
      .map((faceIndex) => {
        const reduced = row.reduced[faceIndex] === true
        return {
          faceIndex,
          status: row.statuses[faceIndex] ?? 'inactive',
          reduced,
          imageUrl: reduced ? (back ?? front) : front,
        }
      })
  }

  /** 14.2a 只限制选中的激活面。非激活面和专规 1.4a 的入盒操作仍可选。 */
  function airTargets(row: AirSetupPlacement, face: number | undefined): HexRef[] {
    if (face === undefined || row.statuses[face] !== 'active') return [...row.candidates]
    return row.candidates.filter((hex) => {
      const base = airBaseAt(workbench.airBases, hex)
      return base !== null && activeStackingRefusal(base, workbench.allAirViews) === null
    })
  }

  /** 同型连放或换型后，用下一枚的激活状态重新计算高亮。 */
  function armAirRow(side: Side, entryIndex: number): boolean {
    const row = airPlanOf(side)?.placements.find((item) => item.entryIndex === entryIndex)
    if (row === undefined) return false
    const placed = placedAirInstances.value[airProgressKey(side, entryIndex)] ?? 0
    if (placed >= row.count) return false
    const faceOrder = airFaceOrderOf(side, entryIndex, row.count)
    placing.value = {
      kind: 'air',
      entryIndex,
      faceIndex: faceOrder[placed],
      side,
      label: row.name,
      raw: row.aircraftId,
      count: row.count,
      total: row.count,
      placed,
      remaining: Math.max(0, row.count - placed),
      chunk: 1,
      candidates: airTargets(row, faceOrder[placed]),
      category: 'air',
      // 第六批条 1（S1）：机型图档
      imageUrl: imageUrlOfAircraftId(row.aircraftId),
      blockedReason: null,
    }
    return true
  }

  /**
   * 同型落满后**自动握下一型**
   *
   * 从刚落的这一型之后按计划顺序环形找第一型「还有剩余、且当下真能落」的：
   * 有基地格，或允许入盒。两者都没有的（基地未落且不能入盒）跳过，
   * 免得杆指到一个点不动的型。都找不到才松开选中。
   */
  function armNextAirRow(side: Side, fromEntryIndex: number): void {
    const rows = airPlanOf(side)?.placements ?? []
    if (rows.length === 0) {
      placing.value = null
      return
    }
    const found = rows.findIndex((item) => item.entryIndex === fromEntryIndex)
    const start = found < 0 ? 0 : found
    for (let step = 1; step <= rows.length; step += 1) {
      const row = rows[(start + step) % rows.length]
      if (row === undefined) continue
      const placed = placedAirInstances.value[airProgressKey(side, row.entryIndex)] ?? 0
      if (placed >= row.count) continue
      if (row.candidates.length === 0 && !row.offMapAllowed) continue
      if (armAirRow(side, row.entryIndex)) return
    }
    placing.value = null
  }

  /** 开始在地图上放置**某一型飞机**（候选＝本方空军基地格；`wanted`＝从哪一栏点的） */
  function beginAirPlacement(
    side: Side,
    entryIndex: number,
    wanted?: AirStatus,
    reduced?: boolean,
  ): boolean {
    if (!setupTurnAllows(side)) return setupTurnFailure(side)
    const airPlan = airPlanOf(side)
    const row = airPlan?.placements.find((item) => item.entryIndex === entryIndex)
    if (airPlan === null || row === undefined) {
      return record({ ok: false, rule: AIR_BASE_SITE_RULE, reason: `airRowNotFound:${entryIndex}` })
    }
    /*
     * ★ B11（修备忘 #1 的半个根因）：候选为空时**说清该怎么才能有候选**——
     *   飞机的候选＝**本方空军基地格**（14.1a），初设里基地本身也是一项；
     *   若基地还没落位，先前的提示会变成引擎的"调用方未提供 airBaseHexes"，把玩家引到数据问题上。
     * 2026-11-19：允许入盒的机型即使没有基地格也**不拒绝选中**——选中后卡片上方才有「入盒」，
     *   否则“基地未落位 ⇒ 连盒也进不去”，与 专规 1.4a 的容量无限盒相悖。
     */
    if (row.candidates.length === 0 && !row.offMapAllowed) {
      const reason =
        airBaseHexesOf(side).length === 0
          ? `先落本方空军基地，再放飞机（14.1a：飞机停在其空军基地格）`
          : `没有可用的空军基地格（14.1a）`
      return record({ ok: false, rule: AIR_BASE_SITE_RULE, reason })
    }
    const key = airProgressKey(side, entryIndex)
    const placed = placedAirInstances.value[key] ?? 0
    /*
     * 批 G：从四栏某一栏点算子 ⇒ 把**那一枚**换到待落位位。
     * 同型等价飞机只在落位次序上互换；该状态/面已落满则如实拒绝。
     */
    if (wanted !== undefined && placed < row.count) {
      const order = airFaceOrderOf(side, entryIndex, row.count)
      const at = order.findIndex((faceIndex, index) => {
        if (index < placed) return false
        if (row.statuses[faceIndex] !== wanted) return false
        return reduced === undefined || row.reduced[faceIndex] === reduced
      })
      if (at < 0) {
        const faceLabel = `${wanted === 'active' ? '激活' : '未激活'}${reduced === true ? '·减损' : reduced === false ? '·完好' : ''}`
        return record({
          ok: false,
          rule: AIR_BASE_SITE_RULE,
          reason: `该型已没有未落位的${faceLabel}飞机`,
        })
      }
      ;[order[placed], order[at]] = [order[at]!, order[placed]!]
      airFaceOrder.value = { ...airFaceOrder.value, [key]: order }
    }
    // 用户 2026-11-18：开始布别的项 ⇒ 收起上一枚的 ±1 选中态
    stackDisperse.value = null
    const armed = armAirRow(side, entryIndex)
    if (armed) lastAction.value = null
    return armed
  }

  /** 取消地图点选（不改任何已落盘的东西） */
  /**
   * 第六批 §6-A：开始在地图上给**某个抽中西移的师**定落点（ch10）
   *
   * 与 `beginSelfPlacement` 不同：这一项的来源不是剧本页条目，而是**抽签结果**
   * （`containers.pendingShiftWestPlacements`）⇒ 以 `formationId` 为主键，没有 `entryIndex`。
   */
  function beginShiftPlacement(formationId: string): boolean {
    if (!setupTurnAllows('axis')) return setupTurnFailure('axis')
    const item = containers.pendingShiftWestPlacements.find(
      (entry) => entry.formationId === formationId,
    )
    if (item === undefined) {
      return record({ ok: false, rule: SETUP_RULE, reason: `shiftEntryNotFound:${formationId}` })
    }
    const from = item.fromHexText === null ? null : parseSetupHexText(item.fromHexText)
    const candidates =
      from === null
        ? []
        : hexesWithin(from, Math.max(item.shiftHexes, 0), { onMapOnly: true }).filter(
            (hex) => hex.col <= from.col,
          )
    // 用户 2026-11-18：开始布别的项 ⇒ 收起上一枚的 ±1 选中态
    stackDisperse.value = null
    placing.value = {
      kind: 'shift',
      formationId,
      entryIndex: -1,
      side: 'axis',
      label: `${formationId}（ch10 西移 ${String(item.shiftHexes)} 格）`,
      raw: formationId,
      count: 1,
      total: 1,
      placed: 0,
      remaining: 1,
      chunk: 1,
      candidates,
      category: 'ground',
      imageUrl: item.unitIds[0] === undefined ? null : counterImageUrlOfUnit(item.unitIds[0]),
      blockedReason: null,
    }
    lastAction.value = null
    return true
  }

  /** ch10：把抽中西移的那个师摆到玩家点定的格（落点由玩家给，摆位由容器 store 落盘） */
  function placeShiftFormation(formationId: string | undefined, hex: HexRef): boolean {
    if (formationId === undefined) {
      return record({ ok: false, rule: SETUP_RULE, reason: 'shiftFormationIdMissing' })
    }
    if (!containers.applyShiftWestAtNow(formationId, setupHexLabel(hex))) {
      return record({
        ok: false,
        rule: 'ch10',
        reason: containers.lastAction?.detail ?? 'shiftPlacementRejected',
      })
    }
    completed.value = { ...completed.value, [`shift:${formationId}`]: true }
    placing.value = null
    return record({
      ok: true,
      rule: 'ch10',
      data: { detail: containers.lastAction?.detail ?? `${formationId} → ${setupHexLabel(hex)}` },
    })
  }

  function cancelPlacement(): void {
    placing.value = null
    // 专规 3.4b：取消摆放 ⇒ 未选集群的暂存落位一并放弃（未选不算摆完）
    pendingSpPlacement.value = null
    pendingSpOwnershipDumpId.value = null
  }

  /**
   * H5：落位前抓一张快照（算子 / 飞机 / 补给账 / 进度账 / 当前卡片）
   *
   * 只由两个落位入口调用：地图点格（`placeAtHex`）与 专规 3.4b 选完集群后的确认。
   */
  function capturePlacementState() {
    // 盘面对象是 Pinia 响应式代理，`structuredClone` 会抛 DataCloneError ⇒ 走 JSON 还原成纯数据
    const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
    return {
      units: clone(workbench.units),
      airUnits: clone(workbench.airUnits),
      airBoxMembers: [...workbench.airBoxMembers],
      spDumps: clone(spDumps.value),
      placedSelf: { ...placedSelfInstances.value },
      truckFullIds: [...truckFullIds.value],
      placedAir: { ...placedAirInstances.value },
      // 2026-11-19：飞机“面”的落位顺序也必须回滚；否则撤回后状态/减损会错位
      airFace: Object.fromEntries(
        Object.entries(airFaceOrder.value).map(([key, order]) => [key, [...order]]),
      ),
      completed: { ...completed.value },
      selfChoices: { ...selfChoices.value },
      airChoices: { ...airChoices.value },
      notes: [...notes.value],
      placing: placing.value,
      pendingSpPlacement:
        pendingSpPlacement.value === null ? null : { ...pendingSpPlacement.value },
      pendingSpOwnershipDumpId: pendingSpOwnershipDumpId.value,
      lastAction: lastAction.value,
      // ch10 西移：落位会写「西移落点」与「编队抽取台账」两本账（在 containers 里）
      shiftHexText: { ...containers.drawShiftHexText },
      formationDrawOutcomes: clone(containers.formationDrawOutcomes),
    }
  }

  function recordPlacementUndo(
    label: string,
    snapshot: ReturnType<typeof capturePlacementState>,
  ): void {
    placementUndoStack.push({ label, snapshot })
    lastPlacement.value = { label }
    // 用户 2026-11-20：初设落位也进全局撤销账（与其它动作共用「最近一笔」语义）
    workbench.noteUndoable('setup', label)
  }

  /**
   * B1：**撤回上一步落位**（真正的栈；撤完指向上一步，没有才收起）
   *
   * 整体还原快照：算子与飞机、补给账（setup 与 workbench 两份）、进度、当前卡片、
   * ch10 西移台账。撤回后玩家仍停在同一项上，可立刻改落另一格（连续操作不被打断）。
   */
  function undoLastPlacementNow(): boolean {
    // 用户 2026-11-18：本段掷过骰（编队抽签/特殊补员等）⇒ 撤回入口直接不可用
    const sealed = workbench.undoSealedReason
    if (sealed !== null) {
      record({ ok: false, rule: 'IV', reason: sealed })
      return false
    }
    const entry = placementUndoStack.pop()
    if (entry === undefined) {
      lastPlacement.value = null
      return false
    }
    const { label, snapshot } = entry
    workbench.units = snapshot.units
    workbench.airUnits = snapshot.airUnits
    workbench.airBoxMembers = snapshot.airBoxMembers
    spDumps.value = snapshot.spDumps
    placedSelfInstances.value = snapshot.placedSelf
    truckFullIds.value = snapshot.truckFullIds
    placedAirInstances.value = snapshot.placedAir
    airFaceOrder.value = Object.fromEntries(
      Object.entries(snapshot.airFace).map(([key, order]) => [key, [...order]]),
    )
    completed.value = snapshot.completed
    selfChoices.value = snapshot.selfChoices
    airChoices.value = snapshot.airChoices
    notes.value = snapshot.notes
    placing.value = snapshot.placing
    pendingSpPlacement.value = snapshot.pendingSpPlacement
    pendingSpOwnershipDumpId.value = snapshot.pendingSpOwnershipDumpId
    lastAction.value = snapshot.lastAction
    containers.drawShiftHexText = { ...snapshot.shiftHexText }
    containers.formationDrawOutcomes = snapshot.formationDrawOutcomes.map((row) => ({
      ...row,
      formationIds: [...row.formationIds],
      destinations: row.destinations.map((item) => ({ ...item })),
    }))
    // 12.1b：初设 SP 账同步回 workbench —— 付款 / 追溯读的是那一份
    workbench.landSetupSpDumps(spDumps.value)
    const previous = placementUndoStack[placementUndoStack.length - 1]
    lastPlacement.value = previous === undefined ? null : { label: previous.label }
    workbench.dropUndoOf('setup')
    return record({
      ok: true,
      rule: 'IV',
      data: { detail: `已撤回上一步落位：${label}` },
    })
  }

  /** 用户 2026-11-18：撤回入口只在「有上一步且本段未掷骰」时出现 */
  const canUndoPlacement = computed(
    () => lastPlacement.value !== null && workbench.undoSealedReason === null,
  )

  /**
   * 在地图上点了一格：若它在当前待放项的候选格内 ⇒ **落一枚**
   *
   * B11：同型多枚时**逐个落**（可落在不同格）——进度没到总数就**保持卡片打开**，
   * 数量角标递减到 0 才收起（用户口径⑨）。
   *
   * @returns 该次点击是否被初设流程消费（false ⇒ 交回常规的地图点击分派）
   */
  function placeAtHex(hex: HexRef): boolean {
    const current = placing.value
    if (current === null) return false
    // 专规 3.4b：刚落下的德军 SP 尚未选集群 ⇒ 「未选不算摆完」，先完成二选一
    if (pendingSpPlacement.value !== null) {
      record({
        ok: false,
        rule: '3.4b',
        reason: `${setupHexLabel(pendingSpPlacement.value.hex)} 的 SP 尚未选装甲集群（Guderian / Hoth）`,
      })
      return true
    }
    /*
     * ★ ch10 西移项**不按候选校验**：正常落点由引擎沿道路/铁路边自动算出（`shiftWestDestination`）；
     *   只有旧台账缺落点的兜底入口才由玩家给格，候选只是提示范围。
     *   真正的口径是"玩家给一个格"（与 `containers.beginDrawShiftHexPickNow` 的 `candidates: 'any'`
     *   同一口径）⇒ 这里只校验在图上（IV-I 的一半），不给玩家添一层会被拒的框。
     */
    // 飞机在 placeAirRowNow 按最新盘面校验基地与容量，满员时报告 14.2a。
    if (current.kind !== 'shift' && current.kind !== 'air') {
      const hit = current.candidates.some(
        (candidate) => candidate.col === hex.col && candidate.row === hex.row,
      )
      if (!hit) {
        record({
          ok: false,
          rule: SETUP_RULE,
          reason: `notSetupCandidate:${hex.col}.${hex.row}`,
        })
        return true
      }
    } else if (current.kind === 'shift' && !isOnMap(hex)) {
      record({ ok: false, rule: SETUP_RULE, reason: `setupHexOffMap:${hex.col}.${hex.row}` })
      return true
    }
    // B1：落位前抓快照（含 ch10 西移项；撤回栈只回滚最近一次）
    const undoSnapshot = capturePlacementState()
    const ok =
      current.kind === 'self'
        ? placeSelfOneInstance(current.entryIndex, hex, current.chunk)
        : current.kind === 'air'
          ? placeAirRowNow(current.entryIndex, hex, current.side)
          : placeShiftFormation(current.formationId, hex)
    if (!ok) return true
    // 专规 3.4b：德军 SP 还在等选集群 ⇒ 这一步尚未真正落盘，不记撤回
    if (pendingSpPlacement.value === null) {
      recordPlacementUndo(`${current.label} → ${setupHexLabel(hex)}`, undoSnapshot)
    }
    // 还差就继续开着（换到别的格去落剩下的），落满即收
    const key =
      current.kind === 'air'
        ? (placedAirInstances.value[airProgressKey(current.side, current.entryIndex)] ?? 0)
        : selfPlacedOf(current.entryIndex)
    // 飞机落一枚后，卡片要指向**下一枚**的面；否则「入盒」会仍停在已落位的那一枚上。
    // 同型落满 ⇒ 直接握下一型，玩家不必回栏重选。
    if (current.kind === 'air') {
      if (key >= current.total) armNextAirRow(current.side, current.entryIndex)
      else armAirRow(current.side, current.entryIndex)
      return true
    }
    placing.value =
      key >= current.total
        ? null
        : {
            ...current,
            placed: key,
            remaining: current.total - key,
            // 下次默认点完剩余（玩家可再改 chunk）
            chunk: Math.max(0, current.total - key),
          }
    return true
  }

  /**
   * 第六批条 26（S4）：设定本次点地图要落的计数类量（SP / 运输点）
   *
   * 钳到 `[1, remaining]`；棋子类 / 飞机类无效（它们一枚一枚落，本函数不接）。
   */
  function setPlacingChunk(n: number): void {
    const current = placing.value
    if (current === null || current.kind !== 'self') return
    const clamped = Math.max(1, Math.min(Math.trunc(n), current.remaining))
    placing.value = { ...current, chunk: clamped }
  }

  /**
   * 当前计数类放置项的**可用面额**（≤ 剩余量）＋剩余量本身，供 UI 选择「这一下放几」
   *
   * · SP：取自算子库的全部 SP 面额（`spDenominations`）；
   * · 运输点：取自该方该类运输点的面额（`transportDenominations`）。
   * 两者都拼上 `remaining`，保证「一次点完」永远可选。
   */
  const placingChunkChoices = computed<number[]>(() => {
    const current = placing.value
    if (current === null || current.kind !== 'self') return []
    const entry = entries.value.find((view) => view.index === current.entryIndex)
    if (entry === undefined) return []
    if (entry.kind !== 'sp' && entry.kind !== 'transport_point') return []
    const denoms =
      entry.kind === 'sp'
        ? spDenominations()
        : transportDenominations(entry.side, setupTransportKindOf(entry.raw) ?? 'truck')
    const all = new Set<number>([...denoms, current.remaining])
    return [...all].filter((value) => value > 0 && value <= current.remaining).sort((a, b) => a - b)
  })

  /**
   * 14.1a：把某一型的**一枚**飞机落位到指定空军基地格（地图点选用）
   *
   * B11 两处修正：
   *   ① `side` 由调用方给出（**不再依赖 `placing.value`**）——先前从放置态里读，
   *      一旦直接调用（非地图点选路径）就静默 `return false`，正是备忘 #1「放进机场后数量不减」的一半；
   *   ② 每次只落**一枚**（按该型已落枚数取 `statuses`/`steps`），落满 `row.count` 才记完成。
   */
  function placeAirRowNow(entryIndex: number, target: HexRef | 'offMap', side: Side): boolean {
    const airPlan = airPlanOf(side)
    const row = airPlan?.placements.find((item) => item.entryIndex === entryIndex)
    const recordAir = row === undefined ? undefined : findAircraftRecord(row.aircraftId)
    if (row === undefined || recordAir === undefined) {
      return record({ ok: false, rule: AIR_BASE_SITE_RULE, reason: `airRowNotFound:${entryIndex}` })
    }
    const inBox = target === 'offMap'
    if (!inBox && !row.candidates.some((hex) => sameHex(hex, target))) {
      return record({ ok: false, rule: AIR_BASE_SITE_RULE, reason: '请选择本方空军基地格' })
    }
    if (inBox && (!row.offMapAllowed || !canEditAirSetup(side))) {
      return record({ ok: false, rule: '1.4a', reason: '这枚飞机现在不能放入地图外空军盒' })
    }
    const key = airProgressKey(side, entryIndex)
    const index = placedAirInstances.value[key] ?? 0
    if (index >= row.count) {
      return record({
        ok: false,
        rule: AIR_BASE_SITE_RULE,
        reason: `airRowAlreadyPlaced:${entryIndex}`,
      })
    }
    const faceOrder = airFaceOrderOf(side, entryIndex, row.count)
    const faceIndex = faceOrder[index] ?? index
    const airStatus = row.statuses[faceIndex] ?? 'inactive'
    if (!inBox && airStatus === 'active') {
      const base = airBaseAt(workbench.airBases, target)
      if (base === null)
        return record({ ok: false, rule: AIR_BASE_SITE_RULE, reason: '请选择本方空军基地格' })
      const reason = activeStackingRefusal(base, workbench.allAirViews)
      if (reason !== null) return record({ ok: false, rule: '14.2a', reason })
    }
    const air = toConsoleAirUnit({
      aircraft: recordAir,
      instanceId: createId('a'),
      // 盒内飞机的位置由成员账本决定。这里的格号仅保持存档实体形状。
      hex: inBox ? { col: airBoxEdgeColumn(side), row: 1 } : { ...target },
      side,
      // 批 G：四栏点选可能已置换过顺序（只换同型等价飞机的落位次序）
      airStatus,
    })
    // IV-E / 剧本明示的减损：同一下标的三条数组一起取，状态与军力不错位
    air.steps = row.steps[faceIndex] ?? air.steps
    if (inBox) workbench.setAirInBoxMembership(air.instanceId, true)
    workbench.airUnits.push(air)
    const placedNow = index + 1
    placedAirInstances.value = { ...placedAirInstances.value, [key]: placedNow }
    if (!inBox) airChoices.value = { ...airChoices.value, [entryIndex]: setupHexLabel(target) }
    if (placedNow >= row.count) {
      completed.value = { ...completed.value, [`air:${side}:${entryIndex}`]: true }
    }
    return record({
      ok: true,
      rule: inBox ? '1.4a' : AIR_BASE_SITE_RULE,
      data: {
        detail: `${row.name} ${placedNow}/${row.count} → ${inBox ? '地图外空军盒' : setupHexLabel(target)}`,
      },
    })
  }

  function canEditAirSetup(side: Side): boolean {
    return applied.value && !finished.value && setupSideCursor.value === side
  }

  function canPlaceAirInOffMapBox(side: Side, entryIndex: number): boolean {
    if (!canEditAirSetup(side)) return false
    const row = airPlanOf(side)?.placements.find((item) => item.entryIndex === entryIndex)
    return (
      row?.offMapAllowed === true &&
      (placedAirInstances.value[airProgressKey(side, entryIndex)] ?? 0) < row.count
    )
  }

  /**
   * 专规 1.4a：把某一型的**一枚**飞机直接放入地图外空军盒
   *
   * `faceIndex` 给出时先把它换到待落位位——界面在某一枚算子上点「入盒」时，
   * 放进去的必须就是**玩家点的那一枚**（激活/未激活、完好/减损不能串）。
   */
  function placeAirInOffMapBoxNow(side: Side, entryIndex: number, faceIndex?: number): boolean {
    const row = airPlanOf(side)?.placements.find((item) => item.entryIndex === entryIndex)
    const undoSnapshot = capturePlacementState()
    if (faceIndex !== undefined && !selectAirFace(side, entryIndex, faceIndex)) {
      return record({ ok: false, rule: '1.4a', reason: '该枚飞机已落位或已不在待落位列' })
    }
    if (!placeAirRowNow(entryIndex, 'offMap', side)) return false
    const current = placing.value
    if (current?.kind === 'air' && current.side === side && current.entryIndex === entryIndex) {
      const placed = placedAirInstances.value[airProgressKey(side, entryIndex)] ?? 0
      if (placed >= current.total) {
        // 同型入盒落满 ⇒ 自动握下一型，下一枚不必回栏重选
        armNextAirRow(side, entryIndex)
      } else {
        armAirRow(side, entryIndex)
      }
    }
    // B1：飞机进盒与地面落位同一撤回栈
    recordPlacementUndo(`${row?.name ?? `飞机${String(entryIndex)}`} → 地图外盒`, undoSnapshot)
    return true
  }

  function canMoveSetupAirToBox(instanceId: string): boolean {
    const air = workbench.onMapAirUnits.find((item) => item.instanceId === instanceId)
    return (
      air !== undefined &&
      canEditAirSetup(air.side) &&
      airPlanOf(air.side)?.placements.some(
        (row) => row.offMapAllowed && row.aircraftId === air.aircraftId,
      ) === true
    )
  }

  function moveSetupAirToBoxNow(instanceId: string): boolean {
    if (!canMoveSetupAirToBox(instanceId)) return false
    const air = workbench.onMapAirUnits.find((item) => item.instanceId === instanceId)
    const undoSnapshot = capturePlacementState()
    workbench.setAirInBoxMembership(instanceId, true)
    if (placing.value?.kind === 'air') armAirRow(placing.value.side, placing.value.entryIndex)
    // B1：图上飞机移入盒也是可撤回的落位
    recordPlacementUndo(`${air?.name ?? instanceId} → 地图外盒`, undoSnapshot)
    return record({ ok: true, rule: '1.4a', data: { detail: '飞机已放入地图外空军盒' } })
  }

  /** 还剩几项没在地图上落位（飞机按「型」计；自选格项按「条」计） */
  const pendingPlacement = computed<readonly SetupPlacing[]>(() => {
    const items: SetupPlacing[] = []
    for (const entry of selfChoiceEntries.value) {
      if (completed.value[`self:${entry.index}`] === true) continue
      const total = selfInstanceTotalOf(entry)
      const placed = selfPlacedOf(entry.index)
      const candidates = candidatesOf(entry.index)
      items.push({
        kind: 'self',
        entryIndex: entry.index,
        side: entry.side,
        label: entry.name ?? entry.raw,
        raw: entry.raw,
        count: entry.count,
        total,
        placed,
        remaining: Math.max(0, total - placed),
        // 第六批条 26（S4）：计数类默认一次点完；棋子类恒 1
        chunk:
          entry.kind === 'sp' || entry.kind === 'transport_point' ? Math.max(0, total - placed) : 1,
        candidates,
        category: categoryOfEntry(entry.kind),
        // 第六批条 1（S1）：算子图阵列（查不到图 ⇒ null，界面退回文字卡）
        imageUrl: imageUrlOfEntry(entry),
        // 批 H：地面单位 + 番号（编队 / 师属标识；非地面类为 null，界面不显示）
        formation: formationOfEntry(entry),
        blockedReason:
          candidates.length === 0 ? '该条目的候选格暂不可解（缺锚格 / 半径 / 地图事实）' : null,
      })
    }
    for (const side of ['axis', 'soviet'] as const) {
      const planSide = airPlanOf(side)
      if (planSide === null) continue
      for (const row of planSide.placements) {
        if (completed.value[`air:${side}:${row.entryIndex}`] === true) continue
        const placed = placedAirInstances.value[airProgressKey(side, row.entryIndex)] ?? 0
        const faceOrder = airFaceOrderOf(side, row.entryIndex, row.count)
        const nextFace = faceOrder[placed]
        items.push({
          kind: 'air',
          entryIndex: row.entryIndex,
          faceIndex: nextFace,
          side,
          label: row.name,
          raw: row.aircraftId,
          count: row.count,
          total: row.count,
          placed,
          remaining: Math.max(0, row.count - placed),
          chunk: 1,
          candidates: airTargets(row, nextFace),
          category: 'air',
          offMapAllowed: row.offMapAllowed && canEditAirSetup(side),
          // 第六批条 1（S1）：机型图档
          imageUrl: imageUrlOfAircraftId(row.aircraftId),
          // 减损面（背面）图档：界面据此把减损那枚画成背面
          imageUrlBack: imageUrlBackOfAircraftId(row.aircraftId),
          // ★ 备忘 #1：基地未落位时**说清前置**（14.1a 的候选＝本方空军基地格）
          blockedReason:
            row.candidates.length === 0
              ? airBaseHexesOf(side).length === 0
                ? '先落本方空军基地再放飞机（14.1a）'
                : '没有可用的空军基地格（14.1a）'
              : null,
          // 剧本页 `"*" = one unit begins reduced`：逐枚标记，界面上单列/标记
          airReduced: nextFace === undefined ? false : row.reduced[nextFace] === true,
          airReducedRemaining: faceOrder.slice(placed).filter((index) => row.reduced[index]).length,
        })
      }
    }
    /*
     * 第六批 §6-A：**ch10 西移组抽中的师**
     *
     * 抽签时已按「视为有道路」**自动算出落点并摆位**（`containers.runSetupDrawsNow`）
     * ⇒ 这里**只列自动摆不出来的**（该师没有图上格号 / 西边到图边了）—— 玩家不点任何东西，
     * 抽签带来的位置调整也已经落到盘上（修前：只在折叠明细里给个小输入框、还写着"先在 B 段抽签"）。
     * 自动摆好的那些仍可在「开局流程明细」里照剧本卡改（`containers.setDrawShiftHexNow`）。
     *
     * 候选＝**原格 N 格半径内且不更靠东**（ch10 是"沿道路西移 N 格"，路径长 N ⇒ 落点必在半径 N 内；
     * 这是从规则推得的**必要条件**，不是猜）。原格推不出（初设行没给图上格号）⇒ 候选为空并说清原因。
     */
    for (const item of containers.pendingShiftWestPlacements) {
      if (completed.value[`shift:${item.formationId}`] === true) continue
      // 已自动摆位（有落点）⇒ 不占待办；只有算不出来的才要玩家给
      if (item.hexText !== null) continue
      const from = item.fromHexText === null ? null : parseSetupHexText(item.fromHexText)
      const candidates =
        from === null
          ? []
          : hexesWithin(from, Math.max(item.shiftHexes, 0), { onMapOnly: true }).filter(
              (hex) => hex.col <= from.col,
            )
      items.push({
        kind: 'shift',
        formationId: item.formationId,
        entryIndex: -1,
        side: 'axis',
        label: `${item.formationId}（ch10 西移 ${String(item.shiftHexes)} 格）`,
        raw: item.formationId,
        count: 1,
        total: 1,
        placed: 0,
        remaining: 1,
        chunk: 1,
        candidates,
        category: 'ground',
        // 条 1（S1）：该师第一枚图上的算子作缩略图（与地图同一条选图实现）
        imageUrl: item.unitIds[0] === undefined ? null : counterImageUrlOfUnit(item.unitIds[0]),
        blockedReason:
          candidates.length === 0
            ? `该师的初设行没有图上格号 ⇒ 推不出候选范围（原格 ${item.fromHexText ?? '—'}）`
            : null,
      })
    }
    return items
  })

  /**
   * P4 / UI1-b：**已完成项**（初设队列第三组）
   *
   * 只读投影，不新增状态、不写完成标记：
   *   · self：`completed['self:条目下标']` 为真（落满即由 `placeSelfInternal` 记）；
   *   · air：`completed['air:方:条目下标']` 为真（落满即由 `placeAirRowNow` 记）；
   *   · shift：`completed['shift:编队 id']` 为真，**或** 抽签时已自动摆位（`hexText !== null`，盘面既成事实）。
   *
   * ★ 本投影**只供展示**，不参与任何判定（见接口注释）。
   */
  const completedPlacements = computed<readonly CompletedPlacement[]>(() => {
    const rows: CompletedPlacement[] = []
    for (const entry of selfChoiceEntries.value) {
      if (completed.value[`self:${entry.index}`] !== true) continue
      const total = selfInstanceTotalOf(entry)
      rows.push({
        key: `self:${entry.index}`,
        kind: 'self',
        side: entry.side,
        label: entry.name ?? entry.raw,
        placed: total,
        total,
        imageUrl: imageUrlOfEntry(entry),
        category: categoryOfEntry(entry.kind),
      })
    }
    for (const side of ['axis', 'soviet'] as const) {
      const planSide = airPlanOf(side)
      if (planSide === null) continue
      for (const row of planSide.placements) {
        if (completed.value[`air:${side}:${row.entryIndex}`] !== true) continue
        rows.push({
          key: `air:${side}:${row.entryIndex}`,
          kind: 'air',
          side,
          label: row.name,
          placed: row.count,
          total: row.count,
          imageUrl: imageUrlOfAircraftId(row.aircraftId),
          category: 'air',
        })
      }
    }
    for (const item of containers.pendingShiftWestPlacements) {
      // 已自动摆位（有落点）＝盘面既成事实；玩家点图落盘的由 completed 台账确认
      if (completed.value[`shift:${item.formationId}`] !== true && item.hexText === null) continue
      rows.push({
        key: `shift:${item.formationId}`,
        kind: 'shift',
        side: 'axis',
        label: `${item.formationId}（ch10 西移 ${String(item.shiftHexes)} 格）`,
        placed: 1,
        total: 1,
        imageUrl: item.unitIds[0] === undefined ? null : counterImageUrlOfUnit(item.unitIds[0]),
        category: 'ground',
      })
    }
    return rows
  })

  /**
   * 本剧本要求的**满载卡车辆数**（`setup.organicTrucks`：13.2h / 专规 Setup Note C）
   *
   * `null` ＝ 本剧本没有这一项（不列进决策队列）；`0` ＝ 明示"全部空载"。
   * ★ 原先这条算法只在 `SetupPanel.vue` 里有一份（视图层），B11 把它搬进 store：
   *   决策队列与面板读同一份，不再两处各算一遍（面板那份待 B14/B17 收口时删）。
   */
  const requiredFullTrucks = computed<number | null>(() => {
    const spec = scenarios.scenarios.find((item) => item.id === scenarioId.value)?.setup
      .organicTrucks
    if (spec === undefined) return null
    if (spec.mode === 'all_loaded') return setupTrucks.value.length
    if (spec.mode === 'all_unloaded') return 0
    return spec.count ?? 0
  })

  /**
   * 卡车装载决定（13.2h / 专规 Setup Note C）
   *
   * 编内卡车**只有剧本页明示才满载**；满载＝载 1 SP（`loadedSpT`），空载＝0。
   * 与"在地图上落位"是两类决定，故单列一堆。
   */
  /**
   * B38（用户口径 #8）：**本剧本的卡车装载模式**（剧本页明示；数据缺省视为不适用）
   *
   *   · `all_loaded` / `all_unloaded` ⇒ **不由玩家决定**（脚本说了算）⇒ 不进决策队列、自动落盘；
   *   · `choose_loaded` ⇒ 玩家自选 N 辆满载（引擎核名单）。
   */
  const truckLoadMode = computed<'all_loaded' | 'all_unloaded' | 'choose_loaded' | null>(() => {
    const spec = scenarios.scenarios.find((item) => item.id === scenarioId.value)?.setup
      .organicTrucks
    return spec === undefined ? null : spec.mode
  })

  /**
   * B38：**实际要按满载记的卡车**（"生效名单"）
   *
   * 脚本明示全满载/全空载时**不看玩家的勾选**（玩家也没被问过）；只有 `choose_loaded` 才用
   * `truckFullIds`。落盘与引擎核对**都读这一份** ⇒ 界面上的勾选与盘上的 `loadedSpT` 不会两说。
   */
  const effectiveFullTruckIds = computed<readonly string[]>(() => {
    if (truckLoadMode.value === 'all_loaded')
      return setupTrucks.value.map((truck) => truck.instanceId)
    if (truckLoadMode.value === 'all_unloaded') return []
    return truckFullIds.value
  })

  /**
   * 13.2h / IV-D：**卡车装载的界面口径**（一处给全，组件不自己拼）
   *
   * `automatic` ＝ 剧本页明示（全满载 / 全空载）⇒ **不由玩家决定**：初设已自动落账，
   * 界面只给只读回执；只有 `choose_loaded` 才该出现勾选框与"核验"按钮。
   */
  const truckLoadSummary = computed<{
    mode: 'all_loaded' | 'all_unloaded' | 'choose_loaded' | null
    automatic: boolean
    /** 本剧本的建制内卡车总数 */
    total: number
    /** 按剧本（或按玩家勾选）应满载的辆数 */
    fullCount: number
    /** 剧本页原文（照录，不改写） */
    raw: string
    /** 13.2h 的装载名单是否已落账（`loadedSpT` 已写） */
    done: boolean
  }>(() => ({
    mode: truckLoadMode.value,
    automatic: truckLoadMode.value === 'all_loaded' || truckLoadMode.value === 'all_unloaded',
    total: setupTrucks.value.length,
    fullCount: effectiveFullTruckIds.value.length,
    raw:
      scenarios.scenarios.find((item) => item.id === scenarioId.value)?.setup.organicTrucks.raw ??
      '—',
    done: truckLoadReadiness.value.complete,
  }))

  const truckLoadReadiness = computed(() =>
    assessSetupTruckLoad(
      {
        scenarioId: scenarioId.value,
        trucks: setupTrucks.value,
        fullInstanceIds: effectiveFullTruckIds.value,
      },
      setupTrucks.value.map((truck) => ({
        instanceId: truck.instanceId,
        loadedSpT:
          workbench.units.find((unit) => unit.instanceId === truck.instanceId)?.loadedSpT ?? null,
      })),
    ),
  )

  const truckDecisions = computed<readonly TruckDecision[]>(() => {
    const required = requiredFullTrucks.value
    return setupTrucks.value.map((truck) => {
      const unit = workbench.units.find((item) => item.instanceId === truck.instanceId)
      return {
        instanceId: truck.instanceId,
        unitId: truck.unitId,
        name: unit?.name ?? truck.unitId,
        full: truckFullIds.value.includes(truck.instanceId),
        requiredFull: required,
      }
    })
  })

  /**
   * **待你决定的队列**（B11；用户口径⑨：地图左上「待你决定」，四堆叠）
   *
   * 四堆：**地面**（战斗单位与基地）/ **非战斗**（SP 与运输点）/ **飞机** / **卡车**（满载决定）。
   * 每堆给"还剩多少枚"（数量角标之和），每个卡片带 `remaining/total` 与阻塞原因——
   * 界面因此不必自己算任何东西（分层纪律：结论出自 store）。
   */
  const decisionQueue = computed<readonly DecisionStack[]>(() => {
    const pending = pendingPlacement.value
    const stackOf = (
      key: DecisionStack['key'],
      label: string,
      items: readonly SetupPlacing[],
    ): DecisionStack => ({
      key,
      label,
      count: items.reduce((total, item) => total + item.remaining, 0),
      items,
    })
    return [
      stackOf(
        'ground',
        '地面',
        pending.filter((item) => item.category === 'ground'),
      ),
      stackOf(
        'supply',
        '非战斗',
        pending.filter((item) => item.category === 'supply'),
      ),
      stackOf(
        'air',
        '飞机',
        pending.filter((item) => item.category === 'air'),
      ),
      stackOf(
        'truck',
        '卡车',
        truckDecisions.value
          /*
           * B38（用户口径 #8）：**只有 `choose_loaded` 才进队列** ——
           * 剧本明示"全满载/全空载"时不需要玩家做任何决定（原先一律列出，玩家被白问一遍）。
           */
          .filter((truck) => truck.requiredFull !== null && truckLoadMode.value === 'choose_loaded')
          .map((truck) => ({
            kind: 'truck' as const,
            entryIndex: -1,
            instanceId: truck.instanceId,
            side: activeSideForTruck(truck.instanceId),
            label: truck.name,
            raw: truck.unitId,
            count: 1,
            total: 1,
            placed: truck.full ? 1 : 0,
            remaining: truck.full || truckLoadReadiness.value.complete ? 0 : 1,
            chunk: 1,
            candidates: [],
            category: 'ground' as const,
            blockedReason: null,
            // 第六批条 1（S1）：卡车按**实例**取图（与地图同一枚算子）
            imageUrl: counterImageUrlOfUnit(truck.instanceId),
          })),
      ),
    ]
  })

  /** 该卡车所属阵营（凡查不到就当轴心，仅用于界面着色；本项不参与任何判定） */
  function activeSideForTruck(instanceId: string): Side {
    return workbench.units.find((item) => item.instanceId === instanceId)?.side ?? 'axis'
  }

  /** 第六批条 1（S1）：盘面上某实例的算子图（与地图同一条选图实现） */
  function counterImageUrlOfUnit(instanceId: string): string | null {
    const unit = workbench.units.find((item) => item.instanceId === instanceId)
    return unit === undefined ? null : counterImageUrlOf(unit)
  }

  /* ────────────── 第六批条 1（S1）：初设的**分方游标**（先布设方在前） ────────────── */

  /**
   * 剧本规定的**先布设方**（`scenarios.json` 的 `setup.setupFirst`）
   *
   * ★ 它与 `firstPlayer`（**先行动方**）是两回事 —— 剧本 1 正是两者不同的那一局
   *   （先布设 ≠ 先走）⇒ 游标取 `setupFirst`，绝不拿 `firstPlayer` 顶替。
   */
  const setupFirstSide = computed<Side | null>(() => {
    const scenario = scenarios.scenarios.find((item) => item.id === scenarioId.value)
    // ★ `setupFirst` 在**剧本级**（与"先行动方"并列），不在 `setup` 子对象里
    return scenario?.setupFirst ?? null
  })

  /** 当前轮到哪一方布设（null = 不分方，队列仍是全量） */
  const setupSideCursor = ref<Side | null>(null)

  /** 各方是否已「确认布设完毕」 */
  const setupSideConfirmed = ref<Record<string, boolean>>({})

  /**
   * 2026-11-18（用户第 5 条）：落位入口按游标归属放行。
   *
   * 游标归位（null＝双方都确认）时不再限制；否则只接受**当前布设方**的条目。
   * 这是 UI 过滤之外的兜底：残留卡片、错误点击、旧会话都不会替对方布设。
   */
  function setupTurnAllows(side: Side): boolean {
    const current = setupSideCursor.value
    if (current === null || current === side) return true
    // 只冻结**已确认**的那一方：交棒后对手已落完的条目不能再被操作；
    // 同一屏逐项摆放（solo / 自动布置 / 测试）时对手尚未确认，仍按旧口径放行。
    return setupSideConfirmed.value[side] !== true
  }

  function setupTurnFailure(side: Side) {
    const current = setupSideCursor.value
    return record({
      ok: false,
      rule: SETUP_RULE,
      reason: `当前轮到${current === 'axis' ? '轴心国' : '苏联'}布设，不能操作${side === 'axis' ? '轴心国' : '苏联'}的条目`,
    })
  }

  /** 按剧本的先布设方**起游标**（换剧本时重开） */
  function armSetupSideCursor(): void {
    setupSideConfirmed.value = {}
    const first = setupFirstSide.value
    setupSideCursor.value = first ?? null
  }

  /**
   * 当前布设方尚未满足的必做项（null＝可以换手）
   *
   * 与 `confirmSideSetup` 同一判据：本方的 `shift:` / `truckLoad` / `spOwnership` 未完成即挡；
   * `sideConfirmation` 自身与 `draw:`（抽签是双方确认后的一次性动作）不算。
   * UI 据此决定「确认本方布设」是否出现（不可用不摆出来，避免点了只报错）。
   */
  const currentSideSetupBlocker = computed(() => {
    const current = setupSideCursor.value
    if (current === null) return null
    return (
      requiredSetupIssues.value.find(
        (issue) =>
          issue.side === current &&
          issue.id !== 'sideConfirmation' &&
          // ch10：编队抽取是**双方布设确认之后**的一次性动作，不是某一方的"布设未完成"，
          // 故不参与换手确认的判据（否则会与"先摆完再抽签"形成死锁）。
          !issue.id.startsWith('draw:'),
      ) ?? null
    )
  })

  /**
   * 确认**当前方**布设完毕 ⇒ 游标移到还没确认的那一方；两方都确认 ⇒ 游标归位（队列恢复全量）
   *
   * 未落位的项**照旧按既有口径处理**（`finishSetup` 时才记为"本局移除"）——
   * 这里的"确认"只是**换手**，不是替玩家把剩下的项一笔勾销。
   */
  function confirmSideSetup(): boolean {
    const current = setupSideCursor.value
    if (current === null) {
      return record({ ok: false, rule: SETUP_RULE, reason: 'sideCursorNotArmed' })
    }
    /*
     * 联机：只能确认**本方**（用户 2026-12-05）
     *
     * 「确认」确认的是**游标当前方**。联机里游标可能因远端同步停在对方身上，此时任何
     * 无参调用都等于替对方签字 —— 双方被一路标成"已确认"，就出现"房主先初设、对方后完成
     * 却立即开局"的假象。闸口由 `online` 注册（solo / 热座返回 null，不限制）。
     */
    const ownSide = setupConfirmSideGuard.value?.() ?? null
    if (ownSide !== null && current !== ownSide) {
      return record({
        ok: false,
        rule: SETUP_RULE,
        reason: '只能确认本方布设：对方那一侧由对方自己确认',
      })
    }
    const required = currentSideSetupBlocker.value
    if (required !== null)
      return record({ ok: false, rule: required.rule, reason: required.detail })
    // 换手后不再接受上一方留下的地图点选。
    placing.value = null
    cancelTruckPick()
    setupSideConfirmed.value = { ...setupSideConfirmed.value, [current]: true }
    const other: Side = current === 'axis' ? 'soviet' : 'axis'
    const otherDone = setupSideConfirmed.value[other] === true
    setupSideCursor.value = otherDone ? null : other
    return record({
      ok: true,
      rule: SETUP_RULE,
      data: {
        detail: otherDone
          ? `双方布设均已确认（先布设方：${setupFirstSide.value === 'soviet' ? '苏联' : '轴心'}）`
          : `${current === 'axis' ? '轴心' : '苏联'}布设确认 ⇒ 轮到${other === 'axis' ? '轴心' : '苏联'}`,
      },
    })
  }

  /** 该方**还有**几项待定（含已方卡车；用于"这一方能不能确认"） */
  function sidePendingCount(side: Side): number {
    return decisionQueue.value.reduce(
      (total, stack) =>
        total +
        stack.items.filter(
          (item) =>
            item.remaining > 0 &&
            (item.instanceId ? activeSideForTruck(item.instanceId) : item.side) === side,
        ).length,
      0,
    )
  }

  /**
   * **按当前方过滤**的队列（条 1：队列按方过滤）
   *
   * ★ 游标未起（或两方都已确认）⇒ 返回**全量** `decisionQueue`：
   *   既有夹具与验证页都在读 `decisionQueue`，分方只是**界面的一层视图**，不改变那份数据。
   */
  const sideQueue = computed<readonly DecisionStack[]>(() => {
    const cursor = setupSideCursor.value
    if (cursor === null) return decisionQueue.value
    return decisionQueue.value.map((stack) => {
      const items = stack.items.filter((item) =>
        item.instanceId !== undefined
          ? activeSideForTruck(item.instanceId) === cursor
          : item.side === cursor,
      )
      return { ...stack, items, count: items.reduce((total, item) => total + item.remaining, 0) }
    })
  })

  /**
   * 第六批条 1（S1）：**初设条目 → 算子图档**
   *
   * 计数类（SP / 运输点）按**面额**取对应那一枚（它们本来就是"面额不同图不同"的算子）；
   * 其余按条目解析出的 `unitId`（取不到就用展开棋子的第一枚、再没有即 null）。
   */
  function imageUrlOfEntry(entry: SetupEntryView): string | null {
    if (entry.kind === 'sp') {
      const hit = findSpRecord(entry.count)
      return hit?.images?.front
        ? counterImageUrl(counterDirOfSide(hit.side), hit.images.front)
        : null
    }
    if (entry.kind === 'transport_point') {
      const byTruck = findTransportRecord(entry.side, 'truck', entry.count)
      const hit = byTruck ?? findTransportRecord(entry.side, 'wagon', entry.count)
      return hit?.images?.front
        ? counterImageUrl(counterDirOfSide(hit.side), hit.images.front)
        : null
    }
    return imageUrlOfRecordId(entry.unitId ?? entry.pieces[0]?.unitId ?? null)
  }

  /** 批 H：初设条目 → 地面单位番号（非地面类一律 null ⇒ 界面不显示） */
  function formationOfEntry(entry: SetupEntryView): string | null {
    if (entry.kind === 'sp' || entry.kind === 'transport_point' || entry.kind === 'aircraft') {
      return null
    }
    // 首选剧本页印的**番号**（'IRGD' / '152'）；没有才退到单位库的编队标识（'3PZ'）
    return entry.designation ?? formationOfUnitId(entry.unitId ?? entry.pieces[0]?.unitId ?? null)
  }

  /* ────────────────── 第六批条 2（S2）：卡车装载改**地图点选** ────────────────── */

  /**
   * 是否正在"点地图上的卡车指定满载"（13.2h / 专规 Setup Note C）
   *
   * 用户口径（第六批条 2）：「**地图上高亮可装载卡车，点击即装载**，去掉核验按钮」。
   * 修前是"卡车卡片上一个勾选框 + 一个核验按钮"——卡片上那张表里几十辆卡车长得一样
   * （同名同图），玩家只能靠行号认车；而他要问的其实是"**这辆**（图上的那辆）装不装"。
   */
  const truckPickActive = ref(false)

  /** 可点选的卡车（只有 `choose_loaded` 才由玩家决定；另两种模式已自动落账） */
  const truckPickRows = computed<readonly { instanceId: string; hex: HexRef; full: boolean }[]>(
    () => {
      if (truckLoadMode.value !== 'choose_loaded') return []
      const rows: { instanceId: string; hex: HexRef; full: boolean }[] = []
      for (const truck of setupTrucks.value) {
        const unit = workbench.units.find((item) => item.instanceId === truck.instanceId)
        if (unit === undefined) continue
        rows.push({
          instanceId: truck.instanceId,
          hex: { col: unit.hex.col, row: unit.hex.row },
          full: truckFullIds.value.includes(truck.instanceId),
        })
      }
      return rows
    },
  )

  /** 地图上要高亮的卡车所在格（供 `map-view` 的 `setupCandidates` 覆盖层） */
  const truckPickHexes = computed<readonly HexRef[]>(() =>
    truckPickRows.value.map((row) => ({ col: row.hex.col, row: row.hex.row })),
  )

  /**
   * ★ 用户 2026-11-10：**满载名单已达剧本要求** ⇒ 界面整行隐藏、`beginTruckPick()` 同步拒绝。
   *   同一判据两处用，避免「按钮点了没反应」与「灰按钮还得点一下」两种观感。
   */
  const truckFullDone = computed<boolean>(() => {
    const required = requiredFullTrucks.value
    return required !== null && required > 0 && effectiveFullTruckIds.value.length >= required
  })

  /**
   * ★ 用户 2026-11-10：**同格多辆编内卡车**时点格不猜第一辆，先把该格几辆按实例 id 列出来。
   *   `null` ＝ 没有待选的同格组（单辆直接切换）。
   */
  const truckPickPending = ref<{
    hex: HexRef
    rows: readonly { instanceId: string; name: string; full: boolean }[]
  } | null>(null)

  /** 开启地图点选（没有可点卡车 ⇒ 明确拒绝并说清原因，不让界面开一个空模式） */
  function beginTruckPick(): boolean {
    // 13.2h 的满载选择是轴心专属义务；苏联窗口里不给入口。
    if (!setupTurnAllows('axis')) return setupTurnFailure('axis')
    if (truckLoadMode.value !== 'choose_loaded') {
      return record({
        ok: false,
        rule: SETUP_RULE,
        reason: `truckPickNotApplicable:${truckLoadMode.value ?? 'none'}`,
      })
    }
    if (truckPickRows.value.length === 0) {
      return record({ ok: false, rule: SETUP_RULE, reason: 'noTruckToPick' })
    }
    // ★ 用户 2026-11-10：满载名单已够 ⇒ 与「整行隐藏」同一判据，直接拒绝开空模式
    if (truckFullDone.value) {
      return record({ ok: false, rule: SETUP_RULE, reason: 'truckFullAlreadyComplete' })
    }
    placing.value = null
    truckPickActive.value = true
    truckPickPending.value = null
    lastAction.value = null
    return true
  }

  function cancelTruckPick(): void {
    truckPickActive.value = false
    truckPickPending.value = null
  }

  /**
   * 在地图上点了一格 ⇒ 该格有编内卡车就**切换**它的满载标记
   *
   * 满载＝载 1 SP（用户 2026-09-15 裁定）；点**已满载**的那一辆＝卸下（再点又装上），
   * 故不需要"取消"入口。选够剧本页要求的辆数时**自动落账**（`designateTrucks`），
   * 于是"核验按钮"这一层被去掉——玩家点完就完事。
   *
   * @returns 该次点击是否被卡车点选消费（false ⇒ 交回常规地图分派）
   */
  function pickTruckAtHex(hex: HexRef): boolean {
    if (!truckPickActive.value) return false
    const hits = truckPickRows.value.filter(
      (row) => row.hex.col === hex.col && row.hex.row === hex.row,
    )
    if (hits.length === 0) {
      record({
        ok: false,
        rule: SETUP_RULE,
        reason: `notATruckHex:${hex.col}.${hex.row}`,
      })
      return true
    }
    /*
     * ★ 用户 2026-11-10：同格两辆编内卡车时**不猜第一辆**（原先 `find` 永远命中列表里靠前的那辆，
     *   玩家点第二辆其实一直在改第一辆）。同格多辆先按实例 id 摆候选，再点具体一辆。
     */
    truckPickPending.value = null
    if (hits.length > 1) {
      truckPickPending.value = {
        hex: { col: hex.col, row: hex.row },
        rows: hits.map((row) => ({
          instanceId: row.instanceId,
          name:
            workbench.units.find((unit) => unit.instanceId === row.instanceId)?.name ??
            row.instanceId,
          full: row.full,
        })),
      }
      lastAction.value = null
      return true
    }
    commitTruckFull(hits[0]!.instanceId, !hits[0]!.full)
    return true
  }

  /** 切换某一辆（按实例 id）的满载标记，并在选够时自动落账（13.2h） */
  function commitTruckFull(instanceId: string, full: boolean): void {
    toggleTruckFull(instanceId, full)
    const required = requiredFullTrucks.value
    const nowFull = truckFullIds.value.length
    if (required !== null && nowFull === required) {
      /*
       * 13.2h：选够即落账（原先这一步要玩家再点一下"核验"）。
       * 落账失败（例：名单与剧本页仍不符）不静默 ⇒ 停在"未落账"，界面上看得到原因。
       */
      designateTrucks()
    }
    // 名单已够 ⇒ 点选模式自动收起（否则「收起高亮」按钮随整行隐藏，玩家留在高亮态里）
    if (truckFullDone.value) {
      truckPickActive.value = false
      truckPickPending.value = null
    }
  }

  /** 同格候选里点了具体一辆（按实例 id） */
  function pickTruckInstance(instanceId: string): boolean {
    if (!truckPickActive.value) return false
    const pending = truckPickPending.value
    if (pending === null) return false
    const row = pending.rows.find((item) => item.instanceId === instanceId)
    if (row === undefined) return false
    truckPickPending.value = null
    commitTruckFull(row.instanceId, !row.full)
    return true
  }

  /** 初设是否已收束（玩家点了「开始游戏」） */
  const finished = ref(false)

  /**
   * 任务目标 / 胜利条件窗（用户 2026-11-18 第 1 条）
   *
   * `briefingPendingId`：待确认目标窗的剧本（null ＝ 无窗）；
   * `briefingAcknowledged`：本次开局内已确认过目标窗的剧本（同一剧本不弹第二遍）。
   * 只由 `requestEnterSetup` / `confirmBriefing` / `dismissBriefing` / `restartGameNow` 改。
   */
  const briefingPendingId = ref<string | null>(null)
  const briefingAcknowledged = ref<Record<string, boolean>>({})

  /**
   * 用户 2026-11-14 裁定 2：验证页「重置初设」把盘面清空后置真 ⇒ 禁止在空盘面上收束/开局；
   * `runAutoSetup`（含选剧本的自动初设）落盘成功即清除。只由 `resetAll` 与 `runAutoSetup` 改。
   */
  const boardResetPending = ref(false)

  /**
   * 两段式第一段：**初设已确认**（规格 §4.1）
   *
   * 本剧本有未执行的 `setup.effects` 时，「完成初设」在同一次点击里确认并自动执行抽签；
   * 无 effects 的剧本确认即开局。界面不再有独立的「抽取」按钮。
   */
  const setupConfirmed = ref(false)

  /** 本剧本声明的初设强制效果（数组顺序＝执行顺序） */
  const setupEffects = computed(() => setupEffectsOf(scenarioId.value))

  /**
   * 两段式第二段：**抽签台账**（规格 §4.3；随存档持久化）
   *
   * `executedAt` 存在 ⇒ 不再重放；失败不写台账。
   */
  const setupEffectLedger = ref<SetupEffectLedger | null>(null)

  /**
   * 旧档（`setup` 快照缺失）⇒ 沿用已保存盘面、**不重抽**（规格 §4.6）
   *
   * 与「会话已建但初设未收束」的档区分开：只有这种档才禁止补抽签，别的档读回后仍要能补。
   */
  const setupHistoryMissing = ref(false)

  /** 本剧本的 effects 是否已执行（台账按剧本隔离） */
  const setupEffectsExecuted = computed(() =>
    setupEffectsAreExecuted(setupEffectLedger.value, scenarioId.value),
  )

  /**
   * §4.6 抽签结果清单（只读）
   *
   * 唯一数据源＝台账里的 `placements`：抽中谁、目标落点、是否已落位。
   * 未执行抽签（或旧档没有逐条数据）⇒ 空数组 ⇒ 面板该区不出现。
   */
  const setupDrawRows = computed<readonly SetupEffectPlacement[]>(() =>
    (setupEffectLedger.value?.entries ?? []).flatMap((entry) => entry.placements ?? []),
  )

  const omittablePlacements = computed(() =>
    pendingPlacement.value.filter((item) => item.kind === 'self' || item.kind === 'air'),
  )
  const requiredSetupIssues = computed(() =>
    pendingSetupObligations({
      shifts: pendingPlacement.value
        .filter((item) => item.kind === 'shift')
        .map((item) => ({ formationId: item.formationId ?? item.label })),
      draws: containers.setupDrawProgress.groups,
      truck: truckLoadReadiness.value,
      cursor: setupSideCursor.value,
      ownership: spOwnershipReadiness.value,
    }),
  )

  /**
   * 2026-11-18（用户第 5 条）：初设窗只该显示**当前布设方**的必做项。
   *
   * 轴心专属义务（ch10 西移 / 专规 3.4b SP 归属 / 13.2h 卡车满载）此前会在苏联的窗口里
   * 一并列出，和苏联自己的条目混在同一张「必做事项」里。这里按游标切一份；
   * 游标归位（双方确认完）后恢复全量，供收束前统一核对。
   */
  const sideSetupIssues = computed(() => {
    const current = setupSideCursor.value
    return current === null
      ? requiredSetupIssues.value
      : requiredSetupIssues.value.filter((issue) => issue.side === current)
  })

  /**
   * 初设栏「确认放弃并开局」的禁用判据（与 `canFinishSetup` **同一口径**）
   *
   * 本剧本有未执行的 `setup.effects`（ch10 / ch11 抽签）时，确认阶段**不要求**抽签先完成
   * ——抽签由「完成初设」在同一笔事务里自动执行（规格 §4.1/§4.2）。
   */
  const omitDiscardBlocked = computed(() => {
    const effectsPending = setupEffects.value.length > 0 && !setupEffectsExecuted.value
    return requiredSetupIssues.value.some(
      (issue) => !(effectsPending && issue.id.startsWith('draw:')),
    )
  })

  function canFinishSetup(): boolean {
    /*
     * 用户 2026-11-14 裁定 2：验证页「重置初设」清空盘面后置 `boardResetPending`
     * ⇒ 不再允许在空盘面上确认并开局；要开局必须重新进入初设（或重跑自动初设）把盘面落回来。
     */
    if (boardResetPending.value)
      return record({
        ok: false,
        rule: SETUP_RULE,
        reason: '初设已重置（先进入初设或重跑自动初设）',
      })
    // 专规 3.4b：刚落下的 SP 未选集群 ⇒ 不算摆完，不能收束初设
    if (pendingSpPlacement.value !== null)
      return record({
        ok: false,
        rule: '3.4b',
        reason: `${setupHexLabel(pendingSpPlacement.value.hex)} 的 SP 尚未选装甲集群（Guderian / Hoth）`,
      })
    const required = pendingPlacement.value.filter((item) => item.kind === 'shift')
    const result = validateRequiredSetupPlacements(
      required.map((item) => ({ id: item.formationId ?? item.label, remaining: item.remaining })),
    )
    if (!result.ok)
      return record({
        ok: false,
        rule: result.rule,
        reason: `请先完成编队西移放置：${required.map((item) => item.label).join('、')}`,
      })
    /*
     * 4.8 / IV-F：† 整堆默认落原文格（可超 10 RE）⇒ 超限格是**开局前必做散开**。
     * 只拦收束/开局，不在换手时拦（玩家可以带着超堆叠先确认本方，最后统一散开）；
     * 未散开就绝不能建会话开局。
     */
    const over = overStackedHexes.value[0]
    if (over !== undefined)
      return record({
        ok: false,
        rule: STACKING_RULE,
        reason: `${over.label} 超 10 RE（${String(over.re)} RE）：请把 † 堆叠散开到 ±1 内高亮格（4.8 / IV-F）`,
      })
    const progress = containers.setupDrawProgress
    // 先报"还没换手确认"（否则未确认时会被后面的抽签义务抢先报错）
    const cursorIssue = requiredSetupIssues.value.find((issue) => issue.id === 'sideConfirmation')
    if (cursorIssue !== undefined)
      return record({ ok: false, rule: cursorIssue.rule, reason: cursorIssue.detail })
    // 两段式（规格 §4.1）：有未执行的 effects ⇒ 确认阶段**不要求**抽签处置已完成，
    // 抽签在「完成初设」这一笔事务里自动执行；已执行的（或本剧本无 effects）仍须处置完才允许收束。
    const effectsPending = setupEffects.value.length > 0 && !setupEffectsExecuted.value
    if (!effectsPending && !progress.complete)
      return record({
        ok: false,
        rule: 'ch10 / ch11',
        reason: `请先完成编队抽取处置：${progress.groups
          .filter((group) => !group.applied)
          .map((group) => group.reason)
          .join('；')}`,
      })
    // 未执行 effects 时，抽签义务不算在「确认」门槛里（它由确认时的自动抽取承担）
    const obligation = effectsPending
      ? requiredSetupIssues.value.find((issue) => !issue.id.startsWith('draw:'))
      : requiredSetupIssues.value[0]
    if (obligation !== undefined)
      return record({ ok: false, rule: obligation.rule, reason: obligation.detail })
    return true
  }

  /**
   * 收束初设 ⇒ 进入第一阶段
   *
   * 未在地图上落位的项**视为从本局移除**（不算错、不补位）——这正是用户要的口径：
   * 「在初设 box 不设置的就视为从当前游戏中移除，不存在」。故此处只记一条留痕，不改盘面。
   */
  function finishSetup(): boolean {
    if (finished.value) return true
    if (!canFinishSetup()) return false
    const remaining = pendingPlacement.value
    for (const item of remaining) {
      // 必做西移已在收束前验证，其余项沿用用户允许主动不摆的口径。
      if (item.kind === 'air') {
        completed.value = { ...completed.value, [`air:${item.side}:${item.entryIndex}`]: true }
        notes.value = [
          ...notes.value,
          `未初设 ⇒ 本局移除：${item.side === 'axis' ? '轴心' : '苏联'}「${item.label}」（×${item.count}）`,
        ]
        continue
      }
      /*
       * † 条目已在自动初设时整堆落原文格，不会出现在 `pendingPlacement`
       * （超 10 RE 由 `canFinishSetup` 的 IV-F 检查拦在收束之前）。
       */
      completed.value = { ...completed.value, [`self:${item.entryIndex}`]: true }
      notes.value = [
        ...notes.value,
        `未初设 ⇒ 本局移除：${item.side === 'axis' ? '轴心' : '苏联'}「${item.label}」（×${item.count}）`,
      ]
    }
    placing.value = null
    // 专规 3.4b：收束后不再有初设内的归属补指定入口
    pendingSpPlacement.value = null
    pendingSpOwnershipDumpId.value = null
    finished.value = true
    workbench.initialSetupInProgress = false
    // 2v2：收束时冻结当前归属；之后只在这份快照上做次回合过线移交
    if (workbench.teamModeActive) workbench.commitTeamAssignment()
    completed.value = { ...completed.value, start: true }
    return record({
      ok: true,
      rule: SETUP_RULE,
      data: {
        detail:
          remaining.length === 0
            ? '初设完成：全部项已落位 ⇒ 进入第一阶段'
            : `初设完成：${remaining.length} 项未落位（视为本局移除）⇒ 进入第一阶段`,
      },
    })
  }

  /**
   * 确认段收束：沿用 `finishSetup` 的「未摆＝本局移除」口径
   *
   * 单独包一层是为了让 `startGameNow` 的源码守卫保持「正常路径先 startGame、后 finishSetup」。
   */
  function closeSetupConfirmation(): boolean {
    return finishSetup()
  }

  /**
   * 初设收束闸口（2026-12-05）
   *
   * 由 `online` 侧注册：联机 setup 阶段只有**房主**能收束。修前客人点「完成初设 / 确认放弃并开局」
   * 也会成功（本机 setup 已完成即可），把 stage 直接写成 `game`，从房主视角看就是
   * 「对方一完成初设就自动开局了」。
   * 做成注入函数而非直接 import `online` store —— 两个 store 互相 import 会成环。
   * 返回 `null` = 放行；返回字符串 = 拒绝原因（写进 `lastAction` 让界面显示）。
   */
  const setupCloseGuard = shallowRef<null | (() => string | null)>(null)

  function setSetupCloseGuard(guard: (() => string | null) | null): void {
    setupCloseGuard.value = guard
  }

  /**
   * 「确认本方布设」的归属闸口（2026-12-05）
   *
   * 由 `online` 注册为"本人阵营"；`confirmSideSetup` 会拒绝确认游标停在对方身上的情形。
   * 返回 `null` = 不限制（solo / 热座 / 观察者）。
   */
  const setupConfirmSideGuard = shallowRef<null | (() => Side | null)>(null)

  function setSetupConfirmSideGuard(guard: (() => Side | null) | null): void {
    setupConfirmSideGuard.value = guard
  }

  /**
   * 初设收束的主入口（「完成初设 / 开始游戏」按钮）
   *
   * 用户 2026-11-18：剧本页的编队抽取是**纯机械动作**（把编队标记放进杯子随机抽，原文没有
   * 玩家取舍），抽中后的处置（西移 / Move Mode / Mtr↔Aufk / 进死亡堆）也全是机械落盘 ⇒
   * 有未执行的 `setup.effects` 时，本函数在**同一笔事务**里：确认初设 → 自动抽签+处置 → 开局。
   * 界面不再提供独立的「抽取编队」按钮。
   *
   * `autoDraw: false` 仅供负向用例/旧档补做：只确认、把抽取留给 `drawSetupEffectsNow`。
   */
  function startGameNow(options: { autoDraw?: boolean } = {}): boolean {
    // 联机守卫：客人/观察者不得替房主收束（否则 stage 会被写成 game，等于抢跑开局）
    const blockedByGuard = setupCloseGuard.value?.() ?? null
    if (blockedByGuard !== null) {
      return record({ ok: false, rule: SETUP_RULE, reason: blockedByGuard })
    }
    // 初设入口不承担对局阶段推进；重复点击或读档重进不能跳过首个玩家环节。
    if (finished.value && game.session !== null) return true
    if (!canFinishSetup()) return false
    /*
     * 两段式语义保留（规格 §4.1）：本剧本有未执行的 `setup.effects` ⇒ 先确认初设，
     * 再在**同一次点击**里自动执行抽取；抽取成功即开局。
     */
    const effectsPending = setupEffects.value.length > 0 && !setupEffectsExecuted.value
    if (effectsPending) {
      if (!finished.value) closeSetupConfirmation()
      setupConfirmed.value = true
      if (options.autoDraw === false) {
        return record({
          ok: true,
          rule: SETUP_RULE,
          data: { detail: '初设已确认：剧本强制抽取待执行（自动）' },
        })
      }
      const board = captureSetupDrawBoard()
      const drawState = containers.setupDrawCodec.capture()
      const run = executeSetupDrawTransaction()
      if (run.status === 'failed') return false
      if (run.status === 'pendingShift') {
        workbench.pushLog(
          'warning',
          'ch10：抽签成功，仍有西移师待给落点——在初设栏点「地面单位与基地」里的该项、再点地图；落齐后按「开始游戏」',
          'ch10',
        )
        return record({
          ok: true,
          rule: SETUP_RULE,
          data: {
            detail: '初设已确认：编队抽签已自动执行；西移师待给落点（落齐后按「开始游戏」）',
          },
        })
      }
      // 抽签与开局视为同一笔事务：开局失败 ⇒ 清台账并回滚盘面/处置
      if (!startGameAfterSetupDraw()) {
        setupEffectLedger.value = null
        restoreSetupDrawBoard(board)
        containers.setupDrawCodec.restore(drawState)
        return false
      }
      // 规格 §4.7：每条效果一条日志（含抽中项 / 落点 / 模式）
      for (const item of run.executed) workbench.pushLog('success', item.detail, item.rule)
      return true
    }
    setupConfirmed.value = true
    return startGameAfterSetupDraw()
  }

  /**
   * 开局建会话后立即开启对局记录（玩家进入剧本即自动记录）。
   *
   * 放在 `startGame()` 之后、`recordLogHeader()` 之前：日志头与初设缺口提示都属于开局事实，
   * 不能被"页面挂载后再开始"漏掉。已在记录中（读档 / 重新进入棋桌）则不重复开启。
   */
  function startGameRecording(): void {
    if (recorder.active) return
    const state = game.session?.state
    if (state === undefined) return
    recorder.start({
      appVersion: app.appVersion,
      appCommit: app.appCommit,
      scenarioId: game.scenarioId,
      scenarioName: game.scenarioInfo?.name ?? '',
      mode: hotseat.mode,
      aiSide: hotseat.aiSide,
      seed: state.rng.seed ?? null,
      turn: workbench.turn,
      phase: workbench.phase,
    })
  }

  /**
   * 初设确认之后的开局段（初设收束 ⇒ 开局 ⇒ 进入第一阶段）
   *
   * 用户口径：「全部设置完成后点击开始游戏进入第一个阶段」；「在初设 box 不设置的就视为从当前游戏中移除」。
   * 为避免玩家再跑别处去点「确认共识 / 步进」，本函数把三件事一次做完：
   *   ① `finishSetup()` 收束初设（未落位者记为本局移除）；
   *   ② 建会话并把共识勾选写成日志结论（默认全勾选，见 `resetAgreedChecklist`；专规 4.0 门禁）；
   *   ③ 推进到第一阶段（`preTurn` 的自动段）。
   */
  function startGameAfterSetupDraw(): boolean {
    /*
     * B38（方案 §3 步骤 2 后半）：**先开局、再收初设**。
     *
     * 修前是"先 `finishSetup()` 再 `startGame()`" ⇒ 开局被拒（缺共识、盘面不合法…）时
     * 初设已经收束（`finished = true`），玩家**回不去改**了。现在只有开局成功才收束；
     * 被拒时留下原因、初设照旧可改（`finished` 仍为 false）。
     */
    if (game.session === null) {
      if (!game.startGame(workbench.seed)) {
        return record({
          ok: false,
          rule: SETUP_RULE,
          reason: `startGameRejected:${game.error?.reason ?? ''}`,
        })
      }
      // 玩家进入剧本即自动记录；须早于开局日志头，保证第一条事实不漏
      startGameRecording()
      // E4：开局即写日志头（种子 + 算法 + 数据契约），保证一局可按种子复算
      workbench.recordLogHeader()
      // G3：首局日志登记一次（加载期已在 `notes` 里可见；此处只在建会话这一次写日志）
      for (const gap of setupGaps.value)
        workbench.pushLog('warning', setupGapText(gap), 'setupGaps')
      // 开局成功 ⇒ 此刻才收束初设（未落位者记为本局移除）
      if (!finished.value) finishSetup()
      // 专规 4.0：把共识勾选写成日志结论（默认全部不勾 ⇒ 可选规则一律不采用）
      if (!game.confirmAgreedChecklist()) {
        return record({
          ok: false,
          rule: game.error?.rule ?? '4.0',
          reason: game.error?.reason ?? 'consensusChecklistRejected',
        })
      }
    }
    // 已有会话（重进）时开局分支被跳过 ⇒ 这里补上收束；开局刚成功时它已是 no-op
    if (!finished.value) finishSetup()
    /*
     * 剧本 7 专规 `Roll for Variable Exit (3.3c).`：首回合 26 Aug 已在 19 Aug 之后
     * ⇒ 开局即掷一次（掷出 1/6 立即按 专规 1.6a 移出对应师；2–5 留给下个轴方增援阶段续掷）。
     * 其他剧本首回合早于 19 Aug ⇒ 函数按日期自行跳过，不写日志。
     */
    workbench.rollVariableExitAtStartNow()
    /*
     * ★ 第六批条 3（S3）：修前只走**单步推进**一次 ⇒ 玩家点「开始游戏」后停在
     *   `preTurn` 的**第一步之后**，还得自己再点几次才到 A 飞机整备段 ——
     *   「自动进行的阶段不需要玩家介入」（用户 2026-09-16 ⑩）在开局这一下就断了。
     *
     *   首回合的自动段是**两步**（天气 → 先手判定；先手由剧本指定 ⇒ 2.3 不发问），
     *   故这里改用会话的**连跑**（`advanceToNextStop`），一次落到**第一个玩家环节**
     *   ＝先手方的 A 飞机整备段（2.2）。
     *   ★ 待答（2.3 真的要玩家选先后手）时不硬闯：那一步交给玩家答完再点。
     */
    const outcome = game.advanceToNextStop()
    if (outcome.stoppedBy === 'refused' || outcome.stoppedBy === 'limit') {
      return record({
        ok: false,
        rule: game.error?.rule ?? SETUP_RULE,
        reason:
          outcome.stoppedBy === 'limit'
            ? 'autoAdvanceLimit'
            : (game.error?.reason ?? 'advanceRejected'),
      })
    }
    return record({
      ok: true,
      rule: SETUP_RULE,
      data: {
        detail:
          outcome.stoppedBy === 'question'
            ? `开始游戏：剧本 ${scenarioId.value} 初设收束 ⇒ 待玩家决定（2.3 先后手）`
            : `开始游戏：剧本 ${scenarioId.value} 初设收束 ⇒ 自动段连跑 ${outcome.steps} 步，` +
              `停在第一个玩家环节（2.2）`,
      },
    })
  }

  /** 本方的 SP 账本（12.1d：归属＝带上图的一方） */
  function spDumpsOf(side: Side): readonly SupplyDumpRef[] {
    return spDumps.value.filter((dump) => dump.side === side)
  }

  /** 全部步骤是否走完（开局流程完成度） */
  const allDone = computed(() =>
    flow.value.filter((step) => step.applicable).every((step) => stepDone.value[step.id] === true),
  )

  /**
   * 批 E 切片 2（用户 9.17③a）：**抽签结果回写初设** —— 把 C12 抽取盒的落盘台账折成初设可读的行
   *
   * 「剧本特殊规则抽取的轴心编队，其**变化**没自动列入初设」是本条的病灶：修前落盘只改盘面
   * （Mtr→死亡堆、Aufk 返场、Move Mode），**初设这边看不见发生了什么**，玩家得自己记住。
   * 现在只读 `containers.formationDrawOutcomes`（方向：`setup` → `containers`，不反向 import ⇒ 不成环），
   * 在初设面板的「编制抽取」段如实显示：抽中了谁、本组处置是什么、（西移组的）落点在哪。
   */
  const formationDrawNotes = computed(() =>
    containers.formationDrawOutcomes.map((row) => ({
      groupKind: row.groupKind,
      groupLabel: row.groupLabel,
      formations: [...row.formationIds],
      detail: row.detail,
      destinations: row.destinations.map((item) => `${item.formationId} → ${item.hexText}`),
    })),
  )

  /** 该方已落位的飞机数（飞机初设的完成度判据） */
  function airPlacedCount(side: Side): number {
    return workbench.airUnits.filter((air) => air.side === side).length
  }

  /** 该方飞机条目是否都已落位 */
  function airDone(side: Side): boolean {
    const planSide = airPlanOf(side)
    if (planSide === null) return false
    const required = planSide.placements.reduce((sum, row) => sum + row.count, 0)
    return required > 0 && airPlacedCount(side) >= required
  }

  /**
   * 各步骤的完成度（供界面打勾；编制抽取的完成度**取自 C12 的剧本抽取盒账本**，不另立一份）
   */ const stepDone = computed<Record<string, boolean>>(() => {
    const source = scenarios.scenarios.find((item) => item.id === scenarioId.value)
    const selfTotal = selfChoiceEntries.value.length
    const selfPlaced = Object.keys(completed.value).filter((key) => key.startsWith('self:')).length
    return {
      scenario: source !== undefined,
      formationDraw: containers.setupDrawProgress.complete,
      truckLoad: truckLoadReadiness.value.complete,
      spOwnership: spOwnershipReadiness.value.complete,
      autoSetup: completed.value['autoSetup'] === true,
      airSetup: airDone('axis') && airDone('soviet'),
      selfSetup: selfTotal === 0 || selfPlaced >= selfTotal,
    }
  })

  /* ────────────────────────────── 动作 ────────────────────────────── */

  /** 记一次结论（成功/失败都留痕，失败带原因码） */
  function record(outcome: {
    ok: boolean
    rule: string
    reason?: string
    data?: { detail?: string }
  }): boolean {
    if (outcome.ok) {
      lastAction.value = { ok: true, rule: outcome.rule, detail: outcome.data?.detail ?? '' }
      workbench.pushLog('success', lastAction.value.detail, outcome.rule)
      return true
    }
    lastAction.value = { ok: false, rule: outcome.rule, detail: outcome.reason ?? '' }
    workbench.pushLog(
      'warning',
      `初设被拒（${outcome.rule}）：${outcome.reason ?? ''}`,
      outcome.rule,
    )
    return false
  }

  /**
   * 剧本选择（第一步；★ 全程序**唯一的剧本入口**）
   *
   * 用户口径：
   *   · 「选择了剧本就立刻自动初设」固定格号 / 死亡堆 / 多点位那些「无需玩家定夺」的单位；
   *   · 「剧本选择要绑定，留一个就行」⇒ 剧本号只写**一处**（会话 store，`game.setScenarioId`），
   *     操作台 / 容器抽取盒 / 本面板三处读的是**同一份投影**（见各自 `scenarioId` 的说明），
   *     故不存在「盘面是剧本 3、会话还是剧本 1」这类错配。
   *
   * 本函数剩下要做的两件事：① 让「随剧本重取的账本」跟着重取（操作台换轨 / 补给缓存 / 胜利格等
   * 与抽取盒的天气标记）；② 清盘面后自动落盘固定初设（不叠加、不残留上一剧本的算子）。
   */
  function selectScenario(next: string): boolean {
    // B50：换剧本 ⇒ SP 归属整套重来（默认归属的"填过就记账"也一并清空）
    defaultFilledIds.value = new Set()
    // 会话已开局时换剧本会被拒（2.2：避免流程与剧本错配）⇒ 原样报因，不改动任何一侧
    if (!game.setScenarioId(next)) {
      return record({
        ok: false,
        rule: game.error?.rule ?? '2.2',
        reason: game.error?.reason ?? 'scenarioLockedWhilePlaying',
      })
    }
    // 随剧本重取的账本（剧本号本身已由上一步写定，这里是各自的投影刷新）
    workbench.setScenarioId(next)
    // 换剧本 ＝ 新的一局 ⇒ 模式解锁，玩家回到选剧本页可重选（初设一旦开始则锁定）
    hotseat.resetModeLock()
    containers.setScenario(next)
    containers.resetSetupDraws()
    resetInputs()
    lastAction.value = null
    notes.value = []
    placing.value = null
    finished.value = false
    // 新局（规格 §4.3）：确认标记与抽签台账随换剧本一起清空；确认后按钮重新出现
    setupConfirmed.value = false
    setupEffectLedger.value = null
    workbench.initialSetupInProgress = true
    // 换剧本 = 新的一局：2v2 的冻结归属/过线留痕不能跨剧本复用。
    if (workbench.teamModeActive) workbench.clearTeamRuntime()
    // 换剧本 = 重新开局 ⇒ 先清盘面，再自动落盘固定初设（不叠加、不残留上一剧本的算子）
    // ★ 用户 2026-11-14 裁定 2：`resetAll` 现在会清掉分方游标/双方确认/抽签台账 ⇒
    //   游标必须在它**之后**按新剧本重开，否则刚起的游标会被重置抹掉。
    resetAll()
    /*
     * 初设期的日期＝本剧本首回合：回合号是日期的唯一来源（`workbench.date` 由 `turn` 派生），
     * 而换剧本只清盘面、不动回合号 ⇒ 剧本 3/5/7 会一直停在 1941-07-08（第 1 回合）。
     * 日期同时是专规 1.2 铁路容量等闸门的输入，故换剧本即按回合轨落到本剧本首回合。
     */
    workbench.setTurn(scenarioTurnRange(next).firstTurn)
    // 第六批条 1（S1）：换剧本 ⇒ 分方游标按**新剧本的先布设方**重开
    armSetupSideCursor()
    if (!runAutoSetup()) return false
    // G3：换剧本 ＝ 重新加载剧本数据 ⇒ 缺口登记随之重算（加载期在 notes 里可见一次）
    setupGaps.value = [...collectSetupGaps(next)]
    notes.value = [...setupGaps.value.map(setupGapText), ...notes.value]
    /*
     * ★ ch10（用户 2026-11-10 裁定）：编队抽取**只在初设单位放置完成之后**执行一次，
     *   之后任何阶段都不再出现抽取窗口。故 `selectScenario` 这里**不再自动抽签**；
     *   抽签入口的可见条件见 `setupDrawEntryVisible`，执行入口是 `drawSetupEffectsNow`。
     */
    return true
  }

  /**
   * ch10：**初设单位放置完成**（必做项已摆完、无未解决义务）
   *
   * 这就是抽签入口里"初设已确认"的口径：先把初设单位摆好，再抽一次编队。
   */
  const setupPlacementComplete = computed(
    () =>
      pendingSetupObligations({
        shifts: pendingPlacement.value
          .filter((item) => item.kind === 'shift')
          .map((item) => ({ formationId: item.formationId ?? item.label })),
        // ch10：抽签本身不是"放置"，不参与"初设单位是否摆完"的判据
        draws: [],
        truck: truckLoadReadiness.value,
        cursor: setupSideCursor.value,
        ownership: spOwnershipReadiness.value,
      }).length === 0,
  )

  /**
   * 「初设强制抽取尚未执行」的状态位（**不再对应任何按钮**）
   *
   * 用户 2026-11-18：抽签改为「完成初设」时自动执行 ⇒ 界面不提供抽取入口。
   * 本投影只用于：① 旧档「已确认、未抽签」的补做判定；② 容器窗只读说明；③ AI 快照。
   */
  const setupDrawEntryVisible = computed(
    () =>
      setupConfirmed.value &&
      !setupEffectsExecuted.value &&
      setupEffects.value.length > 0 &&
      !setupHistoryMissing.value,
  )

  /**
   * 西移师**算不出落点**时露出的「开始游戏」（用户 2026-11-14 裁定 1）
   *
   * 自动抽取成功后若仍有西移师待给落点，盘面与台账留在"已抽签、未开局"，由初设栏给落点；
   * 落齐（无待办）后本投影为真。旧档「已确认但未抽签」也走这里 ⇒ 点一下即自动补抽+开局。
   */
  const setupStartEntryVisible = computed(
    () =>
      applied.value &&
      setupConfirmed.value &&
      game.session === null &&
      pendingPlacement.value.length === 0,
  )

  /** 事务快照：单位本体（含模式 / DG）+ 抽签处置状态；任一效果失败即整体回滚 */
  interface SetupDrawBoardSnapshot {
    units: typeof workbench.units
    airUnits: typeof workbench.airUnits
    deadPile: typeof workbench.deadPile
  }

  function captureSetupDrawBoard(): SetupDrawBoardSnapshot {
    return JSON.parse(
      JSON.stringify({
        units: workbench.units,
        airUnits: workbench.airUnits,
        deadPile: workbench.deadPile,
      }),
    ) as SetupDrawBoardSnapshot
  }

  function restoreSetupDrawBoard(snapshot: SetupDrawBoardSnapshot): void {
    const restore = <T>(target: T[], saved: T[]): void => {
      target.splice(0, target.length, ...saved)
    }
    restore(workbench.units, snapshot.units)
    restore(workbench.airUnits, snapshot.airUnits)
    restore(workbench.deadPile, snapshot.deadPile)
  }

  /**
   * 初设强制效果的事务执行器（自动抽签的唯一实作）
   *
   * 成功写台账（随存档持久化）；失败恢复执行前的盘面/抽签状态、不写台账。
   * 西移师算不出落点不算失败（用户 2026-11-14 裁定 1）：保留盘面与台账，交初设栏补落点。
   */
  function executeSetupDrawTransaction(): {
    status: 'already' | 'none' | 'failed' | 'pendingShift' | 'drawn'
    executed: RunSetupEffectsResult['executed']
  } {
    if (setupEffectsExecuted.value) return { status: 'already', executed: [] }
    if (setupEffects.value.length === 0) return { status: 'none', executed: [] }
    const board = captureSetupDrawBoard()
    const drawState = containers.setupDrawCodec.capture()
    const outcome = executeSetupEffectsNow()
    if (outcome === null || !outcome.ok) {
      restoreSetupDrawBoard(board)
      containers.setupDrawCodec.restore(drawState)
      return { status: 'failed', executed: [] }
    }
    setupEffectLedger.value = buildSetupEffectLedger({
      scenarioId: scenarioId.value,
      executedAt: new Date().toISOString(),
      result: outcome,
    })
    /*
     * 用户 2026-11-14 裁定 1：抽签**算不出西移落点不算失败**。
     * 保留盘面与台账（= "抽签成功、待玩家给落点"），初设栏露出西移项；
     * 落齐后由 `setupStartEntryVisible` 的「开始游戏」执行开局。
     */
    const shiftPending = containers.pendingShiftWestPlacements.some((item) => item.hexText === null)
    return { status: shiftPending ? 'pendingShift' : 'drawn', executed: outcome.executed }
  }

  /**
   * 程序化补做抽签（旧档：已确认但抽签未执行）
   *
   * 正常玩家路径不需要它——「完成初设」已在同一笔事务里自动抽签+开局（`startGameNow`）。
   * 本入口只给测试 / 旧档补做用：抽取成功后立刻开局，失败则回滚盘面与台账。
   */
  function drawSetupEffectsNow(): boolean {
    if (!setupConfirmed.value) return startGameNow()
    if (setupEffectsExecuted.value) return startGameNow()
    if (setupEffects.value.length === 0) return startGameNow()
    const board = captureSetupDrawBoard()
    const drawState = containers.setupDrawCodec.capture()
    const run = executeSetupDrawTransaction()
    if (run.status === 'failed') return false
    // 规格 §4.7：每条效果一条日志（含抽中项 / 落点 / 模式）
    for (const item of run.executed) workbench.pushLog('success', item.detail, item.rule)
    if (run.status === 'pendingShift') {
      workbench.pushLog(
        'warning',
        'ch10：抽签成功，仍有西移师待给落点——在初设栏点「地面单位与基地」里的该项、再点地图；落齐后按「开始游戏」',
        'ch10',
      )
      return true
    }
    // 抽签与开局视为同一笔事务：开局失败 ⇒ 清台账并回滚盘面/处置
    if (!startGameNow()) {
      setupEffectLedger.value = null
      restoreSetupDrawBoard(board)
      containers.setupDrawCodec.restore(drawState)
      return false
    }
    return true
  }

  /**
   * ch10 / ch11：**初设强制效果**（`setup.effects[]`）的唯一执行器（不确认、不开局、不写台账）
   *
   * 注册表、时机与「先整体校验、失败不半执行」在 `engine/rules/setup-effects.ts`
   * （当前数据只声明 `formationDraw` 一种）；本处把状态层的抽签执行器注入上下文，
   * 再按效果回执写提示、如实报失败（不静默）。抽签算法仍在 `containers.runSetupDrawsNow`。
   */
  function executeSetupEffectsNow(): RunSetupEffectsResult | null {
    const effects = setupEffects.value
    // 会话已建时只有「本剧本确有未执行的抽签」才放行（读档读回「会话已建、初设未收束」的档要能补）；
    // 已抽过 / 本剧本无抽签 / 旧档沿用盘面 ⇒ 照旧拒绝，不重放、不改盘面。
    const effectsPending = effects.length > 0 && !setupEffectsExecuted.value
    if (game.session !== null && (!effectsPending || setupHistoryMissing.value)) {
      record({
        ok: false,
        rule: 'ch10 / ch11',
        reason: '旧存档未记录初设历史，沿用已保存的盘面与记录，不重新抽签',
      })
      return null
    }
    if (effects.length === 0) return { ok: true, executed: [], issues: [] } // 本剧本无初设强制效果
    const outcome = runSetupEffects(effects, {
      formationDraw: () => {
        const draw = containers.runSetupDrawsNow({
          // 会话已建但抽签**还没执行**（读档读回「初设未收束」的档）时也要能补抽；
          // 已执行过 / 旧档沿用盘面则照旧拒绝。
          allowAfterSessionStart:
            !setupHistoryMissing.value &&
            setupEffects.value.length > 0 &&
            !setupEffectsExecuted.value,
        })
        return {
          ok: draw.ok,
          detail: draw.detail,
          ...(draw.ok ? {} : { reason: draw.detail }),
          placements: draw.placements,
          followUps:
            draw.pendingShift.length === 0
              ? []
              : [
                  `ch10 西移：${draw.pendingShift.join('、')} 的落点＝沿道路从所列位置西移 N 格（ch10 写 3 格，例 11.03 → 9.01）⇒ 在「初设单位 box」的「地面单位与基地」里点一项、再点地图给落点`,
                ],
        }
      },
    })
    /*
     * ★ 成功时**不覆盖** `lastAction`：紧接着自动初设之后跑，那条回执（棋子数 / SP /
     *   卡车按剧本落账）正是玩家要看的"选剧本后发生了什么"，被抽签结论顶掉就看不见了
     *   （实测：`setup-truck-autoload-flow` 的"编内卡车按剧本自动落账"曾因此丢失）⇒
     *   抽签结论进 `notes`（面板的「数据缺口与提示」里逐条列出）。
     *   失败则**必须**顶上来写 `lastAction`：规则没落实是玩家该立刻看见的事。
     */
    for (const result of outcome.executed) {
      notes.value = [...notes.value, result.detail]
      for (const followUp of result.followUps ?? []) notes.value = [...notes.value, followUp]
    }
    if (!outcome.ok) {
      record({
        ok: false,
        rule: outcome.issues[0]?.rule ?? 'ch10 / ch11',
        reason: outcome.issues.map((issue) => issue.reason).join('；'),
      })
    }
    return outcome
  }

  /** 内部 / 测试：只执行效果并返回是否成功（不确认、不开局、不写台账） */
  function runSetupDraws(): boolean {
    const outcome = executeSetupEffectsNow()
    return outcome !== null && outcome.ok
  }

  /** 清空本流程的玩家输入（不改盘面） */
  function resetInputs(clearDumps = true): void {
    applied.value = false
    selfChoices.value = {}
    truckFullIds.value = []
    spAssignments.value = {}
    spDumps.value = []
    pendingSpPlacement.value = null
    pendingSpOwnershipDumpId.value = null
    // 12.1b：账本是初设 SP 的用账之处 ⇒ 重置必须一并清空，否则旧剧本的补给站会残留
    if (clearDumps) workbench.clearSpDumps('初设输入重置')
    airChoices.value = {}
    completed.value = {}
    placedSelfInstances.value = {}
    stackDisperse.value = null
    placedAirInstances.value = {}
    airFaceOrder.value = {}
    defaultFilledIds.value = new Set()
    // B1：重置后不允许再撤回上一局的落位
    placementUndoStack.length = 0
    lastPlacement.value = null
  }

  /** 重置（含盘面：清空算子与飞机） */
  function resetAll(): void {
    workbench.units.splice(0, workbench.units.length)
    workbench.airUnits.splice(0, workbench.airUnits.length)
    workbench.deadPile.splice(0, workbench.deadPile.length)
    resetInputs()
    /*
     * 用户 2026-11-14 裁定 2：验证页「重置初设」把**分方游标、双方确认、抽签台账**一并清掉。
     *
     * 修前只清盘面与输入 ⇒ 空盘面还留着"已换手/已确认/已抽签"的旧状态，
     * 确认标记为真时能直接"完成初设"并开局。现在游标/确认/台账归零，另置
     * `boardResetPending` 由 `canFinishSetup`/`initialPlacementsComplete` 挡住空盘面开局。
     */
    setupSideCursor.value = null
    setupSideConfirmed.value = {}
    setupConfirmed.value = false
    setupEffectLedger.value = null
    finished.value = false
    placing.value = null
    // 空盘面禁止收束/开局；`runAutoSetup` 落盘成功即清
    boardResetPending.value = true
    workbench.initialSetupInProgress = true
    containers.resetSetupDraws()
    cancelTruckPick()
  }

  /**
   * 首次进入对局台时按**当前剧本**自动做一次初设（进入页面即有盘面）
   *
   * 幂等：已落盘（`applied`）或已收束（`finished`）或盘上已有算子时一律跳过，
   * 故重复挂载 / 视图来回切换都不会叠加算子。
   */
  function ensureSetupLoaded(): boolean {
    if (game.session !== null) {
      finished.value = true
      applied.value = true
      workbench.initialSetupInProgress = false
      return false
    }
    if (applied.value || finished.value) return false
    if (workbench.units.length > 0 || workbench.airUnits.length > 0) return false
    return selectScenario(scenarioId.value)
  }

  /**
   * 剧本选择项（B10：前置「剧本 + 共识」视图的列表）
   *
   * 只做**投影**：名称与数值全部来自 `scenarios.json`，本处不解释、不改写。
   * 放在 store 里是为了让"选剧本"这件事只有一处口径（前置视图与操作台面板共用）。
   */
  const scenarioChoices = computed<readonly ScenarioChoice[]>(() =>
    scenarios.scenarios.map((item) => ({
      id: item.id,
      name: item.name,
      turns: item.turns,
      firstTurn: item.firstTurn,
      lastTurn: item.lastTurn,
      firstPlayer: item.firstPlayer,
      /** 与哪个剧本共用初设（共享初设的剧本只是回合范围不同，盘面同源） */
      sharedSetupWith: item.sharedSetupWith ?? [],
      /** 本剧本页是否自带初设（无初设页 ⇒ 用 `sharedSetupWith` 那一份） */
      hasSetup: item.hasSetup === true,
      /** 是否就是当前选中的剧本 */
      selected: item.id === scenarioId.value,
    })),
  )

  /**
   * 进入初设（B10：前置视图的「进入游戏」）
   *
   * 语义＝「按下这个按钮后，盘面应当已经是**这个剧本**的固定初设」：
   *   · 换了剧本 ⇒ `selectScenario`（清盘 + 按新剧本重跑自动初设，这是唯一会清盘的路径）；
   *   · 还是同一剧本 ⇒ 只保证"已加载"（`ensureSetupLoaded` 幂等）——
   *     **不重复清盘**，否则玩家从对局台退回前置视图再进来，初设进度就被抹掉了。
   *
   * ★ 这里**不建会话、不进 Pre-Turn**：进入游戏界面只是"开始初设"（用户口径⑨）；
   *   开局（写共识结论 + 建会话 + 进第一阶段）仍由初设收束时的「开始游戏」负责（`startGameNow`）。
   */
  function enterSetup(id: string): boolean {
    // 2026-11-09：模式前移到选剧本；未选齐（含 PVE 未指定 AI 方）不得进入初设
    const modeIssue = hotseat.modeIssue
    if (modeIssue !== null) {
      lastAction.value = { ok: false, rule: '2.2', detail: modeIssue }
      return false
    }
    const entered =
      id !== scenarioId.value ? selectScenario(id) : !needsLoad() || ensureSetupLoaded()
    if (entered) hotseat.lockMode()
    return entered
  }

  /**
   * 进初设前先过「任务目标 / 胜利条件」窗（用户 2026-11-18 第 1 条）
   *
   * 返回值：
   *   · `blocked`——模式未选齐（与 `enterSetup` 同一闸门，原样报因）；
   *   · `briefing`——窗口已挂起，等玩家点「确定」；
   *   · `setup`——本剧本本次开局已确认过，直接进初设。
   *
   * ★ 视图的「进入初设」只走这里，不再直接调 `enterSetup`；窗口唯一出口是 `confirmBriefing`。
   */
  function requestEnterSetup(id: string): SetupEntryKind {
    if (hotseat.modeIssue !== null) {
      lastAction.value = { ok: false, rule: '2.2', detail: hotseat.modeIssue }
      return 'blocked'
    }
    if (briefingAcknowledged.value[id] === true) return enterSetup(id) ? 'setup' : 'blocked'
    briefingPendingId.value = id
    return 'briefing'
  }

  /** 目标窗「确定」：确认后进入初设（窗口唯一出口；不额外弹第二遍） */
  function confirmBriefing(): boolean {
    const pending = briefingPendingId.value
    if (pending === null) return false
    briefingPendingId.value = null
    if (!enterSetup(pending)) return false
    briefingAcknowledged.value = { ...briefingAcknowledged.value, [pending]: true }
    return true
  }

  /** 关窗＝取消：不落盘，下次请求仍会弹 */
  function dismissBriefing(): void {
    briefingPendingId.value = null
  }

  /** `enterSetup` 的「需要重新加载盘面」判据 */
  function needsLoad(): boolean {
    return (
      game.session === null &&
      !applied.value &&
      !finished.value &&
      workbench.units.length === 0 &&
      workbench.airUnits.length === 0
    )
  }

  /** 取格子文本 → 坐标（无效即 null） */
  function hexOf(text: string): HexRef | null {
    return parseSetupHexText(text)
  }

  /**
   * 计数类非战斗单位 → 盘面算子（12.1c 通用 dump / 13.2 运输点：按面额拆算子）
   *
   * 面额一律取自算子库（SP 有 1/2/3/4/5/10/15；运输点有 1..5 且 `splittable`）；
   * 拆不出面额即**如实记缺口**，不硬塞一枚面额不符的算子。
   * SP 同时产出 `12.1d` 的归属台账（归属＝带上图的一方）。
   */
  function countersFor(input: {
    kind: string
    count: number
    hex: HexRef
    hexText: string
    side: Side
    transportKind: 'truck' | 'wagon' | null
    level: number | null
  }): { units: ConsoleUnit[]; dump: SupplyDumpRef | null; notes: string[] } {
    const units: ConsoleUnit[] = []
    const notes: string[] = []
    const place = (recordUnit: ReturnType<typeof findSpRecord>): void => {
      if (recordUnit === undefined) return
      units.push(
        toConsoleUnit({
          record: recordUnit,
          instanceId: createId('u'),
          hex: { ...input.hex },
          side: input.side,
        }),
      )
    }

    if (input.kind === 'sp') {
      const values = breakdownCounterValues(input.count, spDenominations())
      if (values === null) {
        notes.push(`${input.count} SP @ ${input.hexText} 拆不出面额 ⇒ 未落位`)
        return { units, dump: null, notes }
      }
      for (const value of values) place(findSpRecord(value))
      return {
        units,
        notes,
        dump: {
          id: `sp:${input.hexText}`,
          hex: { ...input.hex },
          side: input.side,
          points: input.count,
        },
      }
    }

    if (input.kind === 'transport_point') {
      const kind = input.transportKind ?? 'truck'
      const values = breakdownCounterValues(input.count, transportDenominations(input.side, kind))
      if (values === null) {
        notes.push(`${input.count} ${kind} Point(s) @ ${input.hexText} 拆不露面额 ⇒ 未落位`)
        return { units, dump: null, notes }
      }
      for (const value of values) place(findTransportRecord(input.side, kind, value))
      return { units, dump: null, notes }
    }

    // 空军基地（13.8d：每格至多 1 座；等级取自剧本页原文）
    const airbase = findAirbaseRecord(input.level ?? 1)
    if (airbase === undefined) {
      notes.push(`空军基地等级 ${input.level} @ ${input.hexText} 在算子库里找不到 ⇒ 未落位`)
      return { units, dump: null, notes }
    }
    place(airbase)
    return { units, dump: null, notes }
  }

  /**
   * 自动初设（专规 Setup Notes + 通规 IV）
   *
   * 把剧本页里**已定格**的战斗单位与非战斗单位逐条落位：
   *   · 棋子按 `unitId` 配子（含编队下属展开、减损、Move Mode 面）；
   *   · 死亡堆条目直接进 `deadPile`（13.5）；
   *   · SP / 运输点 / 空军基地按面额拆成算子摆放（12.1c 通用 dump / 13.2 运输点）；
   *   · 自由项（`w/i X` / 任一指挥部 / 任意空军基地）**不在此落位**，留到下一步由玩家定夺。
   */
  function runAutoSetup(): boolean {
    const outcome = planAutoSetup({
      scenarioId: scenarioId.value,
      facts: {
        hqHexes: [...hqHexesOf('axis'), ...hqHexesOf('soviet')],
        airBaseHexes: [...airBaseHexesOf('axis'), ...airBaseHexesOf('soviet')],
      },
    })
    if (!outcome.ok) return record(outcome)
    const built = outcome.data

    const placedUnits: ConsoleUnit[] = []
    const deadPileUnits: DeadPileEntry[] = []
    const notesLocal: string[] = []
    const skippedAircraft: string[] = []

    // ① 棋子（地面算子；飞机另有 14.1a 的落位步骤）
    for (const piece of built.pieces) {
      if (piece.unitId === null) continue
      if (piece.unitIdKind === 'aircraft') {
        const recordAir = findAircraftRecord(piece.unitId)
        if (piece.toDeadPile && recordAir !== undefined) {
          deadPileUnits.push(
            toConsoleAirUnit({
              aircraft: recordAir,
              instanceId: createId('air'),
              hex: { col: 0, row: 0 },
              side: piece.side,
              airStatus: 'inactive',
            }),
          )
        } else skippedAircraft.push(`${piece.name}（待飞机初设）`)
        continue
      }
      const recordUnit = findUnitRecord(piece.unitId)
      if (recordUnit === undefined) {
        notesLocal.push(`算子库找不到 ${piece.unitId}（条目「${piece.name}」）⇒ 未落位`)
        continue
      }
      const hex = piece.hex ?? { col: 0, row: 0 }
      const unit = toConsoleUnit({
        record: recordUnit,
        instanceId: createId('u'),
        hex,
        side: piece.side,
        ...(piece.face === 'move' ? { face: 'move' as const } : {}),
      })
      if (piece.steps !== null) unit.steps = piece.steps
      /*
       * IV-B / 5.7a：剧本明示「以预备模式初设」⇒ 落盘时把模式挂上（朝向取创建面，
       * 即 `piece.face === 'move'` 时是移动面）。与初设右键「初设模式」同一条构造。
       */
      if (piece.mode === 'reserve')
        unit.mode = applyModeSwitch(unit.mode, 'reserve', unit.mode.orientation)
      if (piece.toDeadPile) deadPileUnits.push(unit)
      else placedUnits.push(unit)
    }

    // ② 计数类非战斗单位（SP / 运输点 / 空军基地）：按面额拆算子
    const ledgerUnits: ConsoleUnit[] = []
    const dumps: SupplyDumpRef[] = []
    for (const row of built.ledger) {
      const built2 = countersFor({
        kind: row.kind,
        count: row.count,
        hex: row.hex,
        hexText: row.hexText,
        side: row.side,
        transportKind: row.transportKind,
        level: row.level,
      })
      ledgerUnits.push(...built2.units)
      notesLocal.push(...built2.notes)
      if (built2.dump !== null) dumps.push(built2.dump)
    }

    /*
     * ②.5 † 条目：引擎在 `planAutoSetup` 里已按**整堆落原文格**产出棋子（允许超 10 RE）。
     * 这里不再替玩家挑邻格，也不再预置到候选首格；玩家在盘面把超堆叠散开（见 `moveStackUnit`）。
     */
    workbench.units.push(...placedUnits)

    workbench.units.push(...ledgerUnits)
    workbench.deadPile.push(...deadPileUnits)
    spDumps.value = dumps
    // 12.1b / 12.1c：初设的 SP 位置就是补给站 ⇒ 整批落进 workbench 账本（整备付款、战斗补给、
    // 12.3a 拖取与追溯重判都读那本账；不落账就会出现「地图上有 SP 却付款补 0 处」）
    workbench.landSetupSpDumps(dumps)
    // 专规 3.4b（用户 2026-11-11）：**一键自动初设按 专规 3.4a 分界线自动归属**，不要求玩家逐个指定
    autoAssignAxisSpDumps()
    /*
     * 13.2h / 通规 IV-D / 专规 Setup Note C：**剧本页明示"全部满载 / 全部空载"时不由玩家决定**
     * ⇒ 初设当场按剧本把 `loadedSpT` 落盘。
     *
     * ★ 修前只有两个界面按钮能触发 `designateTrucks`（`DecisionQueue.vue` / `SetupPanel.vue`），
     *   而这类剧本的卡车**不进决策队列**（`decisionQueue` 只在 `choose_loaded` 时列它们）
     *   ⇒ 玩家不点那个按钮，剧本 1 的 12 辆车 `loadedSpT` 全是 0；而燃料来源只收 `loadedSpT > 0`
     *   （12.1b「含 SP 的位置即补给站」）⇒ **「编队从编队卡车加油」候选为空**（用户 2026-09-17 夜报的卡死路径）。
     *   现在"数据说全满载"与"账本里真有 SP"从此一致，且**不依赖任何玩家动作**。
     */
    let truckNote: string | null = null
    if (truckLoadMode.value === 'all_loaded' || truckLoadMode.value === 'all_unloaded') {
      const truckCount = setupTrucks.value.length
      const fullCount = effectiveFullTruckIds.value.length
      const ok = designateTrucks()
      truckNote = ok
        ? `编内卡车按剧本自动落账：${truckCount} 辆中满载 ${fullCount} 辆（13.2h 满载面记「运力 + F」）`
        : `编内卡车未能按剧本自动落账：${lastAction.value?.detail ?? '原因未知'}（请在对局前核对）`
      notesLocal.push(truckNote)
    }
    applied.value = true
    // 用户 2026-11-14 裁定 2：自动初设重新落盘 ⇒ 解除「重置后空盘面」禁令
    boardResetPending.value = false
    completed.value = { ...completed.value, autoSetup: true }
    notes.value = [
      ...built.dataGaps,
      ...notesLocal,
      ...(skippedAircraft.length > 0
        ? [
            `死亡堆/待定的飞机条目 ${skippedAircraft.length} 条：${skippedAircraft.join('、')}（13.5 / ${AIR_BASE_SITE_RULE}）`,
          ]
        : []),
    ]
    return record({
      ok: true,
      rule: outcome.rule,
      data: {
        detail:
          `自动初设落盘（剧本 ${scenarioId.value}，初设源剧本 ${built.source.source}）：` +
          `棋子 ${placedUnits.length} 枚（含 † 整堆落原文格，待玩家散开）+ 计数算子 ${ledgerUnits.length} 枚（SP ${dumps.length} 处）+ 死亡堆 ${deadPileUnits.length} 枚；` +
          `${built.choices.length} 条自由项留待玩家定夺` +
          (truckNote === null ? '' : `；${truckNote}`),
      },
    })
  }

  /** 落位时可选的 专规 3.4b 归属：显式集群，或 `auto`（按 专规 3.4a 分界线自动判定） */
  type SpPlacementOption = { panzerGroup?: SetupPanzerGroup | 'auto' }

  /**
   * 专规 3.4a：按分界线判该格应属哪个集群
   *
   * 原文：Guderian 在「分界线上或以南」、Hoth 在「分界线上或以北」；**线上两侧都合规**，
   * 且**19.xx 以西（列 < 起点列 19）不受分界线约束**（列号向东增大 —— 分界线路径 19.19 → 62.23
   * 的列号单调不减，见 `boundary-polyline-flow`）。
   *
   * ⇒ 这两类格分界线**给不出唯一归属**，返回 `null`（不强行归南侧 Guderian）：
   *   自动初设把它们留在「待归属」清单里，由玩家二选一（专规 3.4b 要求新 SP 必须归属某一集群）。
   *   注释：若日后要改成「按到场单位本身的集群」，只需在此处另取单位数据，不改调用方。
   */
  function boundaryGroupOfHex(hex: HexRef): SetupPanzerGroup | null {
    const boundary = workbench.panzerGroupBoundaryWithPath
    if (boundary === null) return null
    // 19.xx 以西：不受分界线约束
    if (hex.col < boundary.west.col) return null
    const side = boundarySideOf(hex, boundary)
    // 线上：两个集群都可以待在这里 ⇒ 不自作主张归南侧
    if (side === 'onLine') return null
    return side === 'north' ? 'hoth' : 'guderian'
  }

  /** 专规 3.4b：记下某格 SP 的集群归属，并同步到付款/拖取实际读取的账本 */
  function assignSetupDumpGroup(dumpId: string, group: SetupPanzerGroup): void {
    spAssignments.value = { ...spAssignments.value, [dumpId]: group }
    if (workbench.panzerGroupOfDump(dumpId) !== group)
      workbench.setDumpPanzerGroupNow(dumpId, group)
    completed.value = { ...completed.value, spOwnership: false }
  }

  /**
   * 专规 3.4b：**一键自动初设**按 专规 3.4a 分界线自动归属（不要求玩家逐个指定）
   *
   * 只补尚未指定的轴方补给站；分界线缺失时如实留空（不猜）。
   * ★ 专规 3.4a：**线上格与 19.xx 以西的格**分界线给不出唯一归属（`boundaryGroupOfHex` 返回 null）
   *   ⇒ 自动初设不填，留在「待归属」清单里由玩家二选一（不强行归南侧 Guderian）。
   */
  function autoAssignAxisSpDumps(): void {
    if (!panzerGroupRulesOn()) return
    for (const dump of spDumps.value) {
      if (dump.side !== 'axis') continue
      if (spAssignments.value[dump.id] !== undefined) continue
      const group = boundaryGroupOfHex(dump.hex)
      if (group !== null) assignSetupDumpGroup(dump.id, group)
    }
  }

  /**
   * 专规 3.4b：**已预摆、尚未指定**的德军 SP 格（地图高亮，点它即可指定）
   *
   * 只在 专规 3.4b 生效且初设尚未收束时出现；正在自由摆放（含等待选集群）时让位给落位交互。
   */
  const pendingSpOwnershipHexes = computed<HexRef[]>(() => {
    if (!panzerGroupRulesOn() || finished.value) return []
    if (placing.value !== null || pendingSpPlacement.value !== null) return []
    return spDumps.value
      .filter((dump) => dump.side === 'axis' && spAssignments.value[dump.id] === undefined)
      .map((dump) => ({ ...dump.hex }))
  })

  /** 专规 3.4b：当前等待玩家点选的归属目标（供面板常驻的二选一显示格与点数） */
  const pendingSpChoice = computed<{
    source: 'placement' | 'ownership'
    hexText: string
    points: number
    entryIndex: number
  } | null>(() => {
    if (!panzerGroupRulesOn() || finished.value) return null
    const staged = pendingSpPlacement.value
    if (staged !== null) {
      return {
        source: 'placement',
        hexText: setupHexLabel(staged.hex),
        points: staged.amount,
        entryIndex: staged.entryIndex,
      }
    }
    const dumpId = pendingSpOwnershipDumpId.value
    if (dumpId === null) return null
    const dump = spDumps.value.find((item) => item.id === dumpId && item.side === 'axis')
    if (dump === undefined) return null
    return {
      source: 'ownership',
      hexText: setupHexLabel(dump.hex),
      points: dump.points,
      entryIndex: -1,
    }
  })

  /** 专规 3.4b：玩家选定集群 ⇒ 完成本次落位（或给已预摆的 SP 补归属） */
  function choosePendingSpGroup(group: SetupPanzerGroup): boolean {
    if (!panzerGroupRulesOn() || finished.value) return false
    const staged = pendingSpPlacement.value
    if (staged !== null) {
      // H5：选完集群才是真正落盘 ⇒ 在这里抓快照，撤回能退回"还没落"的状态
      const undoSnapshot = capturePlacementState()
      const ok = placeSelfInternal(staged.entryIndex, staged.hex, 'one', staged.amount, {
        panzerGroup: group,
      })
      if (!ok) return false
      pendingSpPlacement.value = null
      // 与 `placeAtHex` 同一收尾：落满即收起卡片，否则更新剩余量
      const current = placing.value
      if (current !== null && current.kind === 'self') {
        const key = selfPlacedOf(current.entryIndex)
        placing.value =
          key >= current.total
            ? null
            : {
                ...current,
                placed: key,
                remaining: current.total - key,
                chunk: Math.max(0, current.total - key),
              }
      }
      recordPlacementUndo(
        `SP → ${setupHexLabel(staged.hex)}（${String(staged.amount)}）`,
        undoSnapshot,
      )
      return true
    }
    const dumpId = pendingSpOwnershipDumpId.value
    if (dumpId === null) return false
    if (!spDumps.value.some((dump) => dump.id === dumpId && dump.side === 'axis')) return false
    assignSetupDumpGroup(dumpId, group)
    pendingSpOwnershipDumpId.value = null
    return record({
      ok: true,
      rule: '3.4b',
      data: { detail: `德军 SP 归属 → ${group === 'guderian' ? 'Guderian' : 'Hoth'}（3.4b）` },
    })
  }

  /** 专规 3.4b：地图上点了一格尚未归属的德军 SP ⇒ 选中它，等待二选一 */
  function pickPendingOwnershipHex(hex: HexRef): boolean {
    if (!panzerGroupRulesOn() || finished.value) return false
    // 正在自由摆放时，这一击属于落位（含等待选集群），不由归属点选接管
    if (placing.value !== null || pendingSpPlacement.value !== null) return false
    const dump = spDumps.value.find((item) => item.side === 'axis' && sameHex(item.hex, hex))
    if (dump === undefined || spAssignments.value[dump.id] !== undefined) return false
    pendingSpOwnershipDumpId.value = dump.id
    pendingSpPlacement.value = null
    record({
      ok: true,
      rule: '3.4b',
      data: {
        detail: `${setupHexLabel(dump.hex)}（${String(dump.points)} SP）⇒ 请选择装甲集群（Guderian / Hoth）`,
      },
    })
    return true
  }

  /** 玩家自定义初设：把一条自由项**整条**落到指定格（IV-A / IV-I 校验在引擎） */
  function placeSelfEntry(
    entryIndex: number,
    targetOverride?: HexRef,
    options: SpPlacementOption = {},
  ): boolean {
    return placeSelfInternal(entryIndex, targetOverride, 'all', 1, options)
  }

  /**
   * 落**一枚**（B11；同型多枚时可分放不同格——备忘 #2）
   *
   * 棋子类条目（`unit` / `hq` / `extender`）且 `count > 1`（如「2x 26-1-1 Arty Bde」）时：
   * 每次只落一枚，落满才记完成。**只在地图点选路径使用**；`placeSelfEntry`（面板整条落位）保持原语义。
   */
  function placeSelfOneInstance(
    entryIndex: number,
    hex: HexRef,
    chunk: number,
    options: SpPlacementOption = {},
  ): boolean {
    return placeSelfInternal(entryIndex, hex, 'one', chunk, options)
  }

  /**
   * 落位的**唯一实现**（`placeSelfEntry` 与 `placeSelfOneInstance` 共用）
   *
   * @param mode `all` = 落完**剩余量**（面板按钮）；`one` = 只落 `chunk` 量（地图点选，可逐次分格）
   * @param chunk 仅 `one` 模式用：本次点地图要落多少（SP / 运输点）；棋子类恒为 1
   */
  function placeSelfInternal(
    entryIndex: number,
    targetOverride: HexRef | undefined,
    mode: 'all' | 'one',
    chunk = 1,
    options: SpPlacementOption = {},
  ): boolean {
    const entry = entries.value.find((view) => view.index === entryIndex)
    if (entry === undefined) {
      lastAction.value = { ok: false, rule: 'IV', detail: `条目 ${entryIndex} 不存在` }
      return false
    }
    const text = selfChoices.value[entryIndex]
    // 地图点选时直接给目标格；否则读输入框里的格号文本
    const target = targetOverride ?? (text === undefined ? null : hexOf(text))
    if (target === null) {
      lastAction.value = { ok: false, rule: 'IV-A', detail: `请先填写合法格号（列.行）` }
      return false
    }
    const extraCandidates = wiggleMotExtraCandidates(entry)
    const outcome = planSetupPlacement({
      entry,
      targetHex: target,
      facts: factsFor(entry.side),
      ...(extraCandidates.length === 0 ? {} : { extraCandidates }),
    })
    if (!outcome.ok) return record(outcome)

    // 落盘：计数类条目按面额拆算子（SP / 运输点 / 空军基地）；棋子按 `unitId` 配子
    const placed: ConsoleUnit[] = []
    const notesLocal: string[] = []
    const total = selfInstanceTotalOf(entry)
    const placedBefore = selfPlacedOf(entryIndex)
    const remaining = Math.max(0, total - placedBefore)
    if (remaining === 0 || completed.value[`self:${entryIndex}`]) {
      return record({ ok: false, rule: 'IV', reason: 'nothingToPlace' })
    }
    // `one` 模式只落一枚 ⇒ 让下面棋子类的 copies 循环只跑一次（从第 placed 枚开始）
    const copiesWanted = mode === 'one' && total > 1 ? 1 : null
    // 本次实际落多少（计数类按量；棋子类恒 1）；用于进度账本与 dump 合并
    let advancedBy = 0
    if (entry.kind === 'sp' || entry.kind === 'transport_point') {
      // 条 26（S4）：SP / 运输点**按量**落盘，可分多格；同格同方合并进同一 dump（账本逐格合一）
      const amount = mode === 'one' ? Math.min(Math.max(0, chunk), remaining) : remaining
      if (amount <= 0) {
        return record({ ok: false, rule: outcome.rule, reason: 'nothingToPlace' })
      }
      /*
       * 专规 3.4b（用户 2026-11-11）：**自由摆放时摆一个确认一个**。
       * 德军 SP 落地前必须先在常驻的 Guderian / Hoth 二选一里选定集群；未选不落账、不进进度。
       * 例外：`auto`（一键自动初设）按 专规 3.4a 分界线直接判；未启用 专规 3.4b 时整条不出现。
       * 同格已有唯一集群也**不自动继承**（用户口径），仍走本次指定。
       */
      const gatedAxisSp = entry.kind === 'sp' && entry.side === 'axis' && panzerGroupRulesOn()
      if (gatedAxisSp && options.panzerGroup === undefined) {
        pendingSpPlacement.value = { entryIndex, hex: { ...target }, amount }
        pendingSpOwnershipDumpId.value = null
        return record({
          ok: true,
          rule: '3.4b',
          data: {
            detail: `${setupHexLabel(target)} 落下 ${String(amount)} SP ⇒ 请选择装甲集群（Guderian / Hoth）后落账`,
          },
        })
      }
      const placementGroup: SetupPanzerGroup | null = gatedAxisSp
        ? options.panzerGroup === 'auto'
          ? boundaryGroupOfHex(target)
          : (options.panzerGroup ?? null)
        : null
      /*
       * ★ 12.1b / §5-C（用户 2026-10-25）：「一格里有多个补给（SP/T）时**自动合并**，
       *   格子里只展示该格有多少补给」——剧本在该格已放了 2 SP，玩家初设又放 2 SP，
       *   该格应是**一条 4 SP 的补给站**，不是两枚 2 SP 算子。
       *
       * 判据：同格同方已有账本（`sp:格` 就是"这一格"的键）⇒ 只把点数累加，
       * 并把该格**既有 SP 算子**的点数改成合并后的总量（贴图按最近面额 + 角标显示实数，
       * 见 `spDenominationDiffers`）⇒ 不再生成第二枚算子。
       */
      if (entry.kind === 'sp') {
        const dumpId = `sp:${setupHexLabel(target)}`
        const existing = spDumps.value.find(
          (item) => item.id === dumpId && item.side === entry.side,
        )
        if (existing !== undefined) {
          const mergedPoints = existing.points + amount
          spDumps.value = spDumps.value.map((item) =>
            item.id === dumpId && item.side === entry.side
              ? { ...item, points: mergedPoints }
              : item,
          )
          const counter = workbench.units.find(
            (unit) =>
              unit.noncombatKind === 'sp' &&
              unit.side === entry.side &&
              unit.hex.col === target.col &&
              unit.hex.row === target.row,
          )
          if (counter !== undefined) counter.noncombatSp = mergedPoints
          workbench.landSetupSpDumps(spDumps.value)
          if (placementGroup !== null) assignSetupDumpGroup(dumpId, placementGroup)
          placedSelfInstances.value = {
            ...placedSelfInstances.value,
            [entryIndex]: placedBefore + amount,
          }
          if (placedBefore + amount >= total) {
            completed.value = { ...completed.value, [`self:${entryIndex}`]: true }
          }
          return record({
            ok: true,
            rule: '12.1b',
            data: {
              detail: `${setupHexLabel(target)} 已有本方补给站 ⇒ 合并为 ${String(mergedPoints)} SP（12.1b：补给站是位置，不是条目）`,
            },
          })
        }
      }
      const built = countersFor({
        kind: entry.kind,
        count: amount,
        hex: target,
        hexText: setupHexLabel(target),
        side: entry.side,
        transportKind: entry.kind === 'transport_point' ? setupTransportKindOf(entry.raw) : null,
        level: null,
      })
      placed.push(...built.units)
      notesLocal.push(...built.notes)
      advancedBy = amount
      if (built.dump !== null) {
        // ★ 同格同方可合并：取既有 dump 累加 points（id 不变＝`sp:格`，不触发 §5-C 全局重映射）
        const existing = spDumps.value.find(
          (item) => item.id === built.dump!.id && item.side === built.dump!.side,
        )
        if (existing === undefined) spDumps.value = [...spDumps.value, built.dump]
        else {
          spDumps.value = spDumps.value.map((item) =>
            item.id === built.dump!.id && item.side === built.dump!.side
              ? { ...item, points: item.points + built.dump!.points }
              : item,
          )
        }
        // 12.1b：初设落的 SP 必须同时进 workbench 账本 —— 那里才是「付款/拖取/追溯」的用账之处
        workbench.landSetupSpDumps(spDumps.value)
        if (placementGroup !== null) assignSetupDumpGroup(built.dump.id, placementGroup)
      }
    } else if (entry.kind === 'airbase') {
      const built = countersFor({
        kind: entry.kind,
        count: entry.count,
        hex: target,
        hexText: setupHexLabel(target),
        side: entry.side,
        transportKind: null,
        level: setupAirbaseLevelOf(entry.raw, entry.count),
      })
      placed.push(...built.units)
      notesLocal.push(...built.notes)
      advancedBy = 1
    } else {
      for (const piece of entry.pieces) {
        if (piece.unitId === null) continue
        const recordUnit = findUnitRecord(piece.unitId)
        if (recordUnit === undefined) continue
        const copies = copiesWanted ?? (entry.kind === 'formation' ? 1 : Math.max(entry.count, 1))
        // 初设即指定的模式（与自动初设同一口径）：`'move'` 恒为移动面；`'reserve'` 的朝向取 `setupFace`
        const reserveSetup = entry.setupMode === 'reserve'
        const setupFace: 'combat' | 'move' = reserveSetup ? (entry.setupFace ?? 'move') : 'move'
        for (let copy = 0; copy < copies; copy += 1) {
          const unit = toConsoleUnit({
            record: recordUnit,
            instanceId: createId('u'),
            hex: { ...target },
            side: entry.side,
            ...(setupFace === 'move' ? { face: 'move' as const } : {}),
          })
          // IV-G：剧本明示的**初设减损**（-N step）在此扣除（与 `runAutoSetup` 同一口径）
          const penalty = entry.stepPenalty ?? 0
          if (penalty > 0) unit.steps = Math.max(unit.steps - penalty, 0)
          // IV-B / 5.7a：剧本明示「以预备模式初设」⇒ 把预备标记挂上（朝向＝创建面）
          if (reserveSetup) unit.mode = applyModeSwitch(unit.mode, 'reserve', unit.mode.orientation)
          placed.push(unit)
        }
      }
      advancedBy = placed.length
    }
    workbench.units.push(...placed)
    notes.value = [...notes.value, ...notesLocal]
    selfChoices.value = { ...selfChoices.value, [entryIndex]: setupHexLabel(target) }
    // 进度：计数类按**量**递增；棋子类按枚递增；落满才记完成
    const after = Math.min(total, placedBefore + advancedBy)
    placedSelfInstances.value = { ...placedSelfInstances.value, [entryIndex]: after }
    if (after >= total) completed.value = { ...completed.value, [`self:${entryIndex}`]: true }
    return record({
      ok: true,
      rule: outcome.rule,
      data: {
        detail:
          `自定义初设：${entry.raw} ⇒ ${setupHexLabel(target)}（${outcome.data.freeChoice ? '自由项' : '按清单'}，` +
          `${entry.rule}）；落位 ${placed.length} 枚（进度 ${after}/${total}）` +
          `${(entry.stepPenalty ?? 0) > 0 ? `（IV-G 减损 -${entry.stepPenalty} step）` : ''}`,
      },
    })
  }

  /* ────────────────────────────── B2：一键预设初设 ────────────────────────────── */

  /**
   * 自由项候选的**确定性**排序（不掷骰、不看玩家输入）
   *
   * 主键＝朝该条目所列锚格（目标）的距离；次键＝朝本方补给站 / 指挥部的距离（补给线）；
   * 再按该格已有 RE（先摆空一些的格，少走注定被 IV-F 拒的候选）；同分按格号升序。
   * 只用盘面既成事实与条目原文，故同剧本同盘面 ⇒ 同顺序。
   */
  function presetCandidateOrder(entry: SetupEntryView, hexes: readonly HexRef[]): HexRef[] {
    const anchor = entry.anchors[0]
    const supplyHexes = [...spDumpsOf(entry.side).map((dump) => dump.hex), ...hqHexesOf(entry.side)]
    const distanceToSupply = (hex: HexRef): number =>
      supplyHexes.length === 0 ? 0 : Math.min(...supplyHexes.map((item) => hexDistance(item, hex)))
    return [...hexes].sort((a, b) => {
      const targetA = anchor === undefined ? 0 : hexDistance(anchor, a)
      const targetB = anchor === undefined ? 0 : hexDistance(anchor, b)
      if (targetA !== targetB) return targetA - targetB
      const supplyA = distanceToSupply(a)
      const supplyB = distanceToSupply(b)
      if (supplyA !== supplyB) return supplyA - supplyB
      const stackA = existingReAt(a)
      const stackB = existingReAt(b)
      if (stackA !== stackB) return stackA - stackB
      return a.col - b.col || a.row - b.row
    })
  }

  /** 落一条自由项（多枚的逐枚落；每落一枚重新取候选以反映堆叠变化） */
  function placePresetEntry(
    entry: SetupEntryView,
    failures: PresetSetupResult['failures'],
  ): boolean {
    const total = selfInstanceTotalOf(entry)
    const oneByOne =
      (entry.kind === 'unit' || entry.kind === 'hq' || entry.kind === 'extender') && total > 1
    // 专规 3.4b：一键预设属**自动初设**的并列入口 ⇒ 德军 SP 按 专规 3.4a 分界线自动归属，不逐个要求玩家指定
    const autoSp =
      entry.kind === 'sp' && entry.side === 'axis' && panzerGroupRulesOn()
        ? ({ panzerGroup: 'auto' } as const)
        : {}
    let tried = 0
    for (let step = 0; step < total; step += 1) {
      if (completed.value[`self:${entry.index}`] === true) return true
      let committed = false
      const candidates = presetCandidateOrder(entry, candidatesOf(entry.index))
      for (const hex of candidates) {
        tried += 1
        const ok = oneByOne
          ? placeSelfOneInstance(entry.index, hex, 1, autoSp)
          : placeSelfEntry(entry.index, hex, autoSp)
        if (ok) {
          committed = true
          break
        }
      }
      if (!committed) {
        failures.push({
          entryIndex: entry.index,
          label: entry.name ?? entry.raw,
          reason: lastAction.value?.detail ?? `placeSelfRejected:${entry.index}`,
          tried,
        })
        return false
      }
    }
    return completed.value[`self:${entry.index}`] === true
  }

  /**
   * 一键预设的**开局前义务**（用既有落账入口，不放宽任何校验）
   *
   * · 13.2h `choose_loaded`：按格号升序取前 N 辆满载，再交给既有 `designateTrucks` 核验落账；
   * · 12.1d / 专规 3.4b：若存在归属义务，调用既有 `confirmSpOwnership`；归属必须由玩家逐站选择，预设不代填，
   *   未选满即此步失败（不自动补默认值）。
   */
  function settlePresetObligations(failures: PresetSetupResult['failures'], onlySide?: Side): void {
    if (truckLoadMode.value === 'choose_loaded' && !truckLoadReadiness.value.complete) {
      const required = requiredFullTrucks.value ?? 0
      const sideOfTruck = (instanceId: string): Side | undefined =>
        workbench.units.find((unit) => unit.instanceId === instanceId)?.side
      const trucks =
        onlySide === undefined
          ? [...setupTrucks.value]
          : setupTrucks.value.filter((truck) => sideOfTruck(truck.instanceId) === onlySide)
      // B4：单方预设时，若要求辆数超出该方卡车范围 ⇒ 这一项不属于该方，交还玩家（不记 failure）
      if (onlySide === undefined || trucks.length >= required) {
        const ordered = [...trucks].sort((a, b) => {
          const hexA = workbench.units.find((unit) => unit.instanceId === a.instanceId)?.hex
          const hexB = workbench.units.find((unit) => unit.instanceId === b.instanceId)?.hex
          return (hexA?.col ?? 0) - (hexB?.col ?? 0) || (hexA?.row ?? 0) - (hexB?.row ?? 0)
        })
        const fullIds = new Set(ordered.slice(0, required).map((truck) => truck.instanceId))
        for (const truck of trucks) {
          toggleTruckFull(truck.instanceId, fullIds.has(truck.instanceId))
        }
        if (!designateTrucks()) {
          failures.push({
            entryIndex: -1,
            label: '编内卡车满载（13.2h）',
            reason: lastAction.value?.detail ?? 'designateTrucksRejected',
            tried: 1,
          })
        }
      }
    }
    // 12.1d / 专规 3.4b 的 SP 装甲集群归属只涉及轴心 ⇒ 单方预设苏联时不动
    if (onlySide !== undefined && onlySide !== 'axis') return
    if (requiredSetupIssues.value.some((issue) => issue.id === 'spOwnership')) {
      if (!confirmSpOwnership()) {
        failures.push({
          entryIndex: -1,
          label: 'SP 装甲集群归属（12.1d / 3.4b）',
          reason: lastAction.value?.detail ?? 'confirmSpOwnershipRejected',
          tried: 1,
        })
      }
    }
  }

  /**
   * **一键预设初设**（B2；手动路径的并列可选入口，不改任何既有校验）
   *
   * 顺序：① 固定项（若尚未落）→ 既有 `runAutoSetup`；② 开局前义务（卡车 / SP 归属）；
   * ③ 按 `setupSideCursor` 逐方把 `choicesOf(side)` 的自由项落到确定性排序后的首个合法候选，
   * 失败换下一个候选，候选耗尽仍留空并记 failure（绝不硬塞）；④ 换手后继续另一方；
   * ⑤ 飞机按既有 `planAirSetup` / `placeAirRowNow` 逐型落首个合法基地格。
   *
   * **不**调用 `startGameNow()`（不替玩家点开始游戏）；返回真实计数，不吞异常。
   */
  function presetSelfSetupNow(options?: { onlySide?: Side }): PresetSetupResult {
    const failures: PresetSetupResult['failures'] = []
    const onlySide = options?.onlySide
    let placed = 0
    let airPlaced = 0
    if (!applied.value && !runAutoSetup()) {
      failures.push({
        entryIndex: -1,
        label: '自动初设（固定项）',
        reason: lastAction.value?.detail ?? 'runAutoSetupRejected',
        tried: 1,
      })
      return { placed, remaining: presetRemaining(), failures, airPlaced }
    }
    // B4：单方预设时，游标还没轮到该方 ⇒ 不动，把自由落位留给玩家
    if (onlySide !== undefined && setupSideCursor.value !== onlySide) {
      return { placed, remaining: presetRemaining(), failures, airPlaced }
    }
    // 卡车 / SP 的落账前置是「算子已在盘上」：† 整堆已随自动初设落原文格，
    // 义务结算放在该方自由项落完之后，按真实盘面核卡车名单与 SP 归属。
    const placeAirForSide = (side: Side): void => {
      const airPlan = airPlanOf(side)
      if (airPlan === null) return
      for (const row of airPlan.placements) {
        /*
         * 2026-11-26（用户裁定）：一键自动放置时，**飞机一律先进地图外空军盒**（专规 1.4a 允许的行）。
         *
         * 理由：盒是飞机的常态驻地（任务从盒里飞、基地只管整备/落位），一键把每一枚钉进
         * "候选排序里的第一个基地格"既占了别人的基地，也让玩家事后只能逐枚撤回。基地格留给
         * 玩家在落位阶段自己挑。盒不允许（`offMapAllowed === false`）的行维持原逻辑。
         */
        if (row.offMapAllowed) {
          while (
            (placedAirInstances.value[airProgressKey(side, row.entryIndex)] ?? 0) < row.count
          ) {
            if (!placeAirRowNow(row.entryIndex, 'offMap', side)) {
              failures.push({
                entryIndex: row.entryIndex,
                label: row.name,
                reason: lastAction.value?.detail ?? 'placeAirRowNowRejected',
                tried: 1,
              })
              break
            }
            airPlaced += 1
          }
          continue
        }
        // 图上没有可用基地格 ⇒ 本行不许入盒也无处可落，如实记失败（不硬塞）
        if (row.candidates.length === 0) {
          failures.push({
            entryIndex: row.entryIndex,
            label: row.name,
            reason: 'noAirBaseCandidate',
            tried: 0,
          })
          continue
        }
        let tried = 0
        while ((placedAirInstances.value[airProgressKey(side, row.entryIndex)] ?? 0) < row.count) {
          let committed = false
          for (const hex of row.candidates) {
            tried += 1
            if (placeAirRowNow(row.entryIndex, hex, side)) {
              airPlaced += 1
              committed = true
              break
            }
          }
          if (!committed) {
            failures.push({
              entryIndex: row.entryIndex,
              label: row.name,
              reason: lastAction.value?.detail ?? 'placeAirRowNowRejected',
              tried,
            })
            break
          }
        }
      }
    }
    /*
     * 4.8 / IV-F 的**必做散开**：† 整堆默认落原文格，超 10 RE 的格必须在换手前散开。
     * 预设只动这些超限格（能塞下的 † 格保持原文格，位置仍归玩家）；候选顺序即 ±1，
     * 校验与手动拖动同源（`moveStackUnit`）。
     */
    const dispersePresetStacks = (side: Side): void => {
      for (let guard = 0; guard < 500; guard += 1) {
        const row = overStackedHexes.value.find((item) => item.side === side)
        if (row === undefined) return
        const id = row.movableIds[0]
        if (id === undefined) {
          failures.push({
            entryIndex: -1,
            label: `† 超堆叠散开（${row.label}）`,
            reason: '该格超 10 RE 但没有可移动的 † 算子（4.8 / IV-F）',
            tried: 1,
          })
          return
        }
        if (!beginStackDisperse(id)) {
          failures.push({
            entryIndex: -1,
            label: `† 超堆叠散开（${row.label}）`,
            reason: lastAction.value?.detail ?? 'beginStackDisperseRejected',
            tried: 1,
          })
          return
        }
        let moved = false
        for (const hex of stackDisperse.value?.candidates ?? []) {
          if (moveStackUnit(id, hex)) {
            moved = true
            break
          }
        }
        if (!moved) {
          failures.push({
            entryIndex: -1,
            label: `† 超堆叠散开（${row.label}）`,
            reason: lastAction.value?.detail ?? 'stackDisperseRejected',
            tried: (stackDisperse.value?.candidates ?? []).length,
          })
          return
        }
      }
    }
    if (onlySide === undefined) {
      // 分方落自由项：每方落完按既有换手逻辑推进（最多两方）
      for (let guard = 0; guard < 2 && setupSideCursor.value !== null; guard += 1) {
        const side = setupSideCursor.value
        for (const entry of choicesOf(side)) {
          if (completed.value[`self:${entry.index}`] === true) continue
          placePresetEntry(entry, failures)
          if (completed.value[`self:${entry.index}`] === true) placed += 1
        }
        // 自由项落完后，编内卡车才在盘上 ⇒ 再按剧本页核满载名单（13.2h）
        settlePresetObligations(failures, side)
        placeAirForSide(side)
        dispersePresetStacks(side)
        if (!confirmSideSetup()) {
          failures.push({
            entryIndex: -1,
            label: `双方布设确认（${side === 'axis' ? '轴心国' : '苏联'}）`,
            reason: lastAction.value?.detail ?? 'confirmSideSetupRejected',
            tried: 1,
          })
          break
        }
      }
    } else {
      // B4：只落 AI 控制的一方，落完即按既有换手逻辑交给另一方
      for (const entry of choicesOf(onlySide)) {
        if (completed.value[`self:${entry.index}`] === true) continue
        placePresetEntry(entry, failures)
        if (completed.value[`self:${entry.index}`] === true) placed += 1
      }
      settlePresetObligations(failures, onlySide)
      placeAirForSide(onlySide)
      dispersePresetStacks(onlySide)
      if (!confirmSideSetup()) {
        failures.push({
          entryIndex: -1,
          label: `布设确认（${onlySide === 'axis' ? '轴心国' : '苏联'}）`,
          reason: lastAction.value?.detail ?? 'confirmSideSetupRejected',
          tried: 1,
        })
      }
    }
    return { placed, remaining: presetRemaining(), failures, airPlaced }
  }

  /** 预设后仍未落位的**枚数**（自由项与飞机；西移项不计入本条口径） */
  function presetRemaining(): number {
    return pendingPlacement.value
      .filter((item) => item.kind === 'self' || item.kind === 'air')
      .reduce((total, item) => total + item.remaining, 0)
  }

  /** 记录一条自由项的选择（只写输入，不落盘） */
  function setSelfChoice(entryIndex: number, hexText: string): void {
    selfChoices.value = { ...selfChoices.value, [entryIndex]: hexText }
  }

  /**
   * 卡车满载指定（通规 IV-C/D + 13.2h + 专规 Setup Note C）
   *
   * 剧本页明示「全部满载 / 玩家自选 N 辆满载 / 全部空载」⇒ 由引擎核对名单，本层只记名单与日志。
   * ★ 用户 2026-09-15 裁定：**编内卡车满载＝载 1 SP**（「编内卡车全部只有 1 点运力」，
   *   印值两面为 1F-45（满载）/ 1-45（空载））⇒ 本层据名单把 `loadedSpT` 落盘，
   *   算子的**面**随之自动切到满载面（13.2h 印法；选图在 `render/token-images`）。
   */
  function designateTrucks(): boolean {
    const full = effectiveFullTruckIds.value
    const outcome = planTruckFullLoad({
      scenarioId: scenarioId.value,
      trucks: setupTrucks.value,
      fullInstanceIds: full,
    })
    if (!outcome.ok) return record(outcome)
    // 13.2h + 用户 2026-09-15 裁定：满载＝载 1 SP，空载＝0（面随之切换，见 render/token-images）
    for (const truck of setupTrucks.value) {
      const unit = workbench.units.find((item) => item.instanceId === truck.instanceId)
      if (unit !== undefined) unit.loadedSpT = full.includes(truck.instanceId) ? SP_TO_T : 0
    }
    completed.value = { ...completed.value, truckLoad: true }
    return record(outcome)
  }

  /** 切换某辆卡车的满载标记（不校验，校验在 `designateTrucks`） */
  function toggleTruckFull(instanceId: string, full: boolean): void {
    const next = new Set(truckFullIds.value)
    if (full) next.add(instanceId)
    else next.delete(instanceId)
    truckFullIds.value = [...next]
    completed.value = { ...completed.value, truckLoad: false }
  }

  /**
   * 专规 3.4 族的**共识**结论：勾了 专规 3.4b 且**没有**勾「专规 4.1a 忽略 专规 3.4」
   *
   * 专规 4.1a 若被采纳，整条 专规 3.4（含 专规 3.4a 分界线与 专规 3.4b 补给限制）都不生效，
   * 故 专规 3.4b 的独立勾选在「忽略 专规 3.4」启用时让位（两条同时勾时以忽略为准）。
   */
  function panzerGroupConsensusOn(): boolean {
    return (
      game.agreedOptionAdoptedOf(PANZER_GROUP_OPTION_ITEM) &&
      !game.rule4On('ignorePanzerGroupConstraints')
    )
  }

  /** 专规 3.4b 在本局是否生效（剧本首回合早于 19 August × 共识采纳 专规 4.1a 的可选项） */
  function panzerGroupRulesOn(): boolean {
    return panzerGroupRulesActive({
      constraintApplies: requiresPanzerGroupSpAssignment(scenarioId.value),
      agreedByConsensus: panzerGroupConsensusOn(),
    })
  }

  /*
   * 专规 3.4b（用户 2026-11-11）：**未勾选时整条不出现、不写账本**。
   * 初设期间取消勾选 ⇒ 自动初设此前写下的归属也不该残留（否则 UI 消失、账本还在）。
   * 开局后（finished）日期越过解除日只是约束失效，**不清除既有归属**。
   */
  watch(
    () => panzerGroupRulesOn(),
    (on) => {
      if (on || finished.value) return
      if (Object.keys(spAssignments.value).length > 0) spAssignments.value = {}
      pendingSpPlacement.value = null
      pendingSpOwnershipDumpId.value = null
      const setupIds = new Set(spDumps.value.map((dump) => dump.id))
      if (!Object.keys(workbench.spDumpPanzerGroups).some((id) => setupIds.has(id))) return
      const next = { ...workbench.spDumpPanzerGroups }
      for (const id of setupIds) delete next[id]
      workbench.spDumpPanzerGroups = next
    },
    // 取消勾选后 UI/台账必须**当场**一致（同一次事件内读取，不等下一 tick）
    { flush: 'sync' },
  )

  /**
   * 专规 3.4b SP 归属入口是否出现 —— 用户 2026-11-10 口径：**三者同时**才出现
   *   ① 开场共识勾选了 专规 3.4b（专规 4.1a 可选项）
   *   ② 剧本首回合早于 19 August（生效期内）
   *   ③ 本剧本确有德军（轴方）SP
   * 未勾选 ⇒ 无入口、无提示、不写台账（归属只在这条规则真生效时才有意义）。
   */
  const spOwnershipEntryVisible = computed(
    // 专规 3.4b：点「初设完成」即结束初设阶段 ⇒ 此后不再有初设内的归属补指定入口
    () => !finished.value && panzerGroupRulesOn() && spDumpsOf('axis').length > 0,
  )

  /**
   * 既存存档字段（旧版用于记录「已按分界线填过默认归属」的 dump id）。
   *
   * 专规 3.4b 改为玩家逐站选择后不再填充，始终为空；保留字段只为不改存档结构。
   */
  const defaultFilledIds = ref<Set<string>>(new Set())

  /** 记一条 SP 的装甲集群归属（Setup Note F：分界线仅作参考，归属由玩家自定） */
  function setSpAssignment(dumpId: string, group: SetupPanzerGroup | null): void {
    // 专规 3.4b 未生效（未勾选 / 已过 19 Aug / 无德军 SP）⇒ 不写台账（用户 2026-11-10 口径）
    if (!panzerGroupRulesOn()) return
    // 初设已收束（且已执行 effects/已开局）⇒ 初设内不再有归属补指定入口；
    // 两段式等待抽签期间仍可改
    if (finished.value && !setupDrawEntryVisible.value) return
    const next = { ...spAssignments.value }
    if (group === null) delete next[dumpId]
    else next[dumpId] = group
    spAssignments.value = next
    completed.value = { ...completed.value, spOwnership: false }
  }

  /** SP 归属划分（12.1d + Setup Note F + 专规 3.4b）：核验后记完成 */
  function confirmSpOwnership(): boolean {
    // 初设已收束（且已执行 effects/已开局）⇒ 不再有初设内的归属补指定入口（专规 3.4b）
    // 两段式等待抽签期间（已确认、未开局）仍允许补指定：确认后才采纳的选项可能新增该义务。
    if (finished.value && !setupDrawEntryVisible.value) return false
    const outcome = planSupplyOwnership({
      scenarioId: scenarioId.value,
      dumps: spDumps.value,
      assignments: spAssignments.value,
      // B50：专规 3.4b 未启用（共识未采纳 / 被 专规 4.1a 忽略 专规 3.4）⇒ 引擎不再要求逐一点名
      agreedByConsensus: panzerGroupConsensusOn(),
    })
    if (!outcome.ok) return record(outcome)
    // 专规 3.4b：验证完整名单后才提交到付款/拖取实际读取的账本，不能仅勾选初设完成。
    // 未生效（未勾选 / 已过 19 Aug / 无德军 SP）⇒ 不写台账（用户 2026-11-10 口径）
    if (panzerGroupRulesOn()) {
      for (const entry of outcome.data.entries) {
        if (entry.side !== 'axis' || entry.panzerGroup === null) continue
        if (workbench.panzerGroupOfDump(entry.id) !== entry.panzerGroup)
          workbench.setDumpPanzerGroupNow(entry.id, entry.panzerGroup)
      }
    }
    completed.value = { ...completed.value, spOwnership: true }
    return record(outcome)
  }

  const spOwnershipReadiness = computed(() =>
    !panzerGroupRulesOn()
      ? { complete: true, rule: '12.1d', detail: '本局不适用SP装甲集群归属' }
      : assessSetupSpOwnership(
          {
            scenarioId: scenarioId.value,
            dumps: spDumps.value,
            assignments: spAssignments.value,
            agreedByConsensus: panzerGroupConsensusOn(),
          },
          workbench.spDumpPanzerGroups,
        ),
  )

  /** 记录某型飞机选择的基地格（14.1a） */
  function setAirChoice(entryIndex: number, hexText: string): void {
    airChoices.value = { ...airChoices.value, [entryIndex]: hexText }
  }

  /**
   * 飞机初设（通规 IV-E + 14.1a + 剧本页明文）
   *
   * 每型必须选一个本方空军基地格；激活态与减损由引擎按剧本页给（`planAirSetup`），
   * 本层只把飞机摆上去（Active 在上面、Inactive 在下面由渲染层按 `airStatus` 表现）。
   */
  function runAirSetup(side: Side): boolean {
    const outcome = planAirSetup({ scenarioId: scenarioId.value, side, facts: factsFor(side) })
    if (!outcome.ok) return record(outcome)
    const built = outcome.data

    const placed: ReturnType<typeof toConsoleAirUnit>[] = []
    const finishedRows: AirSetupPlacement[] = []
    const incoming = new Map<string, number>()
    const notesLocal: string[] = []
    for (const row of built.placements) {
      const text = airChoices.value[row.entryIndex]
      const hex = text === undefined ? null : hexOf(text)
      if (hex === null) {
        notesLocal.push(`机型「${row.name}」尚未指定空军基地格 ⇒ 未落位（${AIR_BASE_SITE_RULE}）`)
        continue
      }
      if (
        !row.candidates.some((candidate) => candidate.col === hex.col && candidate.row === hex.row)
      ) {
        notesLocal.push(
          `机型「${row.name}」所选格 ${setupHexLabel(hex)} 不是本方空军基地格 ⇒ 未落位`,
        )
        continue
      }
      const recordAir = findAircraftRecord(row.aircraftId)
      if (recordAir === undefined) {
        notesLocal.push(`空军专表找不到 ${row.aircraftId} ⇒ 未落位`)
        continue
      }
      // 批量放置只补未落位的面，先合计同一基地的所有机型，再一次写盘。
      const offset = placedAirInstances.value[airProgressKey(side, row.entryIndex)] ?? 0
      const remaining = airFaceOrderOf(side, row.entryIndex, row.count).slice(offset)
      if (remaining.length === 0) continue
      const base = airBaseAt(workbench.airBases, hex)
      if (base === null) continue
      const count =
        (incoming.get(base.id) ?? 0) + remaining.filter((i) => row.statuses[i] === 'active').length
      const reason = activeStackingRefusal(base, workbench.allAirViews, count)
      if (reason !== null) return record({ ok: false, rule: '14.2a', reason })
      incoming.set(base.id, count)
      finishedRows.push(row)
      for (const index of remaining) {
        const air = toConsoleAirUnit({
          aircraft: recordAir,
          instanceId: createId('a'),
          hex: { ...hex },
          side,
          airStatus: row.statuses[index] ?? 'inactive',
        })
        air.steps = row.steps[index] ?? air.steps
        placed.push(air)
      }
    }

    workbench.airUnits.push(...placed)
    for (const row of finishedRows) {
      placedAirInstances.value[airProgressKey(side, row.entryIndex)] = row.count
      completed.value[`air:${side}:${row.entryIndex}`] = true
    }
    if (
      placing.value?.kind === 'air' &&
      placing.value.side === side &&
      finishedRows.some((row) => row.entryIndex === placing.value?.entryIndex)
    ) {
      placing.value = null
    }
    notes.value = [...notes.value, ...built.dataGaps, ...notesLocal]
    return record({
      ok: true,
      rule: outcome.rule,
      data: {
        detail:
          `飞机初设（${side === 'axis' ? '轴心国' : '苏联'}）：落位 ${placed.length} 架；` +
          `剧本页政策 ${built.policy.policy}（${built.policy.statedInRules ? '明文' : '按 IV-E 默认'}）`,
      },
    })
  }

  /* ────────────────────────────── 算子库查询（面额/基地） ────────────────────────────── */

  /** 全部 SP 面额（取自算子库，不写死） */
  function spDenominations(): number[] {
    return [...unitsAxis.units, ...unitsSoviet.units]
      .filter((unit) => unit.noncombatKind === 'sp')
      .map((unit) => unit.noncombatDetails?.spValue ?? 0)
  }

  /** 该方该类运输点的可用面额（取自算子库） */
  function transportDenominations(side: Side, kind: 'truck' | 'wagon'): number[] {
    return unitsFor(side)
      .filter(
        (unit) =>
          unit.noncombatKind === 'transport_point' && unit.noncombatDetails?.transportKind === kind,
      )
      .map((unit) => unit.noncombatDetails?.transport ?? 0)
  }

  /** 按方取算子库 */
  function unitsFor(side: Side) {
    return side === 'axis' ? unitsAxis.units : unitsSoviet.units
  }

  /** 找指定面额的 SP 算子 */
  function findSpRecord(value: number) {
    return [...unitsAxis.units, ...unitsSoviet.units].find(
      (unit) => unit.noncombatKind === 'sp' && unit.noncombatDetails?.spValue === value,
    )
  }

  /** 找指定方 / 类别 / 面额的运输点算子 */
  function findTransportRecord(side: Side, kind: 'truck' | 'wagon', value: number) {
    return unitsFor(side).find(
      (unit) =>
        unit.noncombatKind === 'transport_point' &&
        unit.noncombatDetails?.transportKind === kind &&
        unit.noncombatDetails?.transport === value,
    )
  }

  /** 找指定等级的空军基地算子 */
  function findAirbaseRecord(level: number) {
    const all = [...unitsAxis.units, ...unitsSoviet.units]
    return (
      all.find(
        (unit) => unit.noncombatKind === 'air_base' && unit.noncombatDetails?.level === level,
      ) ?? all.find((unit) => unit.noncombatKind === 'air_base')
    )
  }

  /**
   * 全部待落位项都已落满（不看分方游标）
   *
   * ★ 用户 2026-12-04（初设无法确认）：footer 的「确认」按这一条出现。
   *   修前 UI 拿 `initialPlacementsComplete` 当 `allPlaced`，而它内含
   *   `setupSideCursor === null` ⇒ 游标还停在当前布设方时永远为 false，
   *   「确认」按钮在落满后也不出现，双方都会卡在初设。
   */
  const placementsComplete = computed(
    () =>
      !boardResetPending.value &&
      // 与「确认本方」同一把闸：shift / truckLoad / spOwnership 未完成即挡；
      // sideConfirmation 自身与 draw: 不算放置未完成。
      currentSideSetupBlocker.value === null &&
      pendingPlacement.value.every((item) => item.remaining === 0),
  )
  const initialPlacementsComplete = computed(
    () => placementsComplete.value && setupSideCursor.value === null,
  )
  /**
   * **当前布设方**是否已落齐（用户 2026-12-08：苏联先布设时「确认」消失）
   *
   * `placementsComplete` 要求双方全部落齐（收束开局用）。剧本 1 先布设方是苏联，
   * 苏联落完时轴心仍是空的 ⇒ 它恒为假；底栏拿它当「确认本方」的闸，
   * 于是苏联窗口只剩空段条 + 「自动放置」，没有换手入口。
   * 换手只看本方（与 `confirmSideSetup` 同一判据），全局完成仍归 `placementsComplete`。
   */
  const currentSidePlacementsComplete = computed(() => {
    const current = setupSideCursor.value
    if (current === null) return placementsComplete.value
    return (
      !boardResetPending.value &&
      currentSideSetupBlocker.value === null &&
      sidePendingCount(current) === 0
    )
  })

  function captureSetup(): unknown {
    return JSON.parse(
      JSON.stringify({
        applied: applied.value,
        finished: finished.value,
        setupConfirmed: setupConfirmed.value,
        setupEffectLedger: setupEffectLedger.value,
        completed: completed.value,
        selfChoices: selfChoices.value,
        truckFullIds: truckFullIds.value,
        spAssignments: spAssignments.value,
        spDumps: spDumps.value,
        airChoices: airChoices.value,
        placedSelfInstances: placedSelfInstances.value,
        placedAirInstances: placedAirInstances.value,
        setupSideCursor: setupSideCursor.value,
        setupSideConfirmed: setupSideConfirmed.value,
        drawState: containers.setupDrawCodec.capture(),
        notes: notes.value,
        defaultFilledIds: [...defaultFilledIds.value],
      }),
    ) as unknown
  }
  game.setSetupCodec({
    capture: captureSetup,
    accepts(value, expectedScenario) {
      const result = SetupSnapshotSchema.safeParse(value)
      return (
        result.success &&
        (result.data.drawState === undefined ||
          containers.setupDrawCodec.accepts(result.data.drawState, expectedScenario))
      )
    },
    restore(value) {
      // 恢复盘面即解除「重置后空盘面」禁令（裁定 2）
      boardResetPending.value = false
      // 旧对局可恢复盘面，但不能伪造初设历史或串入当前初设进度。
      if (value === undefined) {
        resetInputs(false)
        applied.value = true
        finished.value = true
        setupHistoryMissing.value = true
        // 旧档没有台账 ⇒ 沿用已保存盘面、不重抽；确认标记随 finished 置真（会话在，按钮不会出现）
        setupConfirmed.value = true
        setupEffectLedger.value = null
        setupSideCursor.value = null
        setupSideConfirmed.value = {}
        notes.value = ['旧存档未记录初设历史，沿用已保存盘面，不重新抽签']
        lastAction.value = null
        containers.setupDrawCodec.restore(undefined)
        placing.value = null
        cancelTruckPick()
        workbench.initialSetupInProgress = false
        return
      }
      const loaded = SetupSnapshotSchema.parse(value)
      setupHistoryMissing.value = false
      applied.value = loaded.applied
      finished.value = loaded.finished
      // 旧档缺 setupConfirmed（default false）但已收束 ⇒ 视为已确认，避免残留「抽签」按钮
      setupConfirmed.value = loaded.setupConfirmed || loaded.finished
      setupEffectLedger.value = loaded.setupEffectLedger as SetupEffectLedger | null
      completed.value = loaded.completed
      selfChoices.value = loaded.selfChoices
      truckFullIds.value = loaded.truckFullIds
      spAssignments.value = loaded.spAssignments as typeof spAssignments.value
      spDumps.value = loaded.spDumps as typeof spDumps.value
      airChoices.value = loaded.airChoices as typeof airChoices.value
      placedSelfInstances.value = loaded.placedSelfInstances
      placedAirInstances.value = loaded.placedAirInstances
      setupSideCursor.value = loaded.setupSideCursor
      setupSideConfirmed.value = loaded.setupSideConfirmed as typeof setupSideConfirmed.value
      containers.setupDrawCodec.restore(loaded.drawState)
      notes.value =
        loaded.drawState === undefined
          ? [...loaded.notes, '旧存档未记录编队抽取历史，沿用已保存盘面，不重新抽签']
          : loaded.notes
      defaultFilledIds.value = new Set(loaded.defaultFilledIds)
      lastAction.value = null
      placing.value = null
      cancelTruckPick()
      workbench.initialSetupInProgress = !loaded.finished
    },
  })

  function restartGameNow(): boolean {
    const nextSeed = workbench.seed
    game.resetGame(true)
    workbench.resetBoardNow(nextSeed)
    workbench.clearTeamBalanceChoices()
    // 重开也要清 2v2 快照；`selectScenario` 里还有一道，防它被后续提前返回挡住。
    if (workbench.teamModeActive) workbench.clearTeamRuntime()
    // 新的一局 ⇒ 目标窗重新确认（用户 2026-11-18 第 1 条）
    briefingPendingId.value = null
    briefingAcknowledged.value = {}
    return selectScenario(scenarioId.value)
  }

  // 用户 2026-11-20：把初设撤回登记到全局撤销入口（workbench 统一分派）
  workbench.registerUndoFamily('setup', () => undoLastPlacementNow())

  return {
    // 状态
    scenarioId,
    applied,
    selfChoices,
    truckFullIds,
    spAssignments,
    spDumps,
    airChoices,
    completed,
    requiredSetupIssues,
    sideSetupIssues,
    omitDiscardBlocked,
    omittablePlacements,
    lastAction,
    notes,
    // G3：加载期初设数据缺口（规格 §3.4；与首局日志同源）
    setupGaps,
    // 派生
    entries,
    flow,
    plan,
    stepDone,
    dataGaps,
    setupTrucks,
    selfChoiceEntries,
    choicesOf,
    candidatesOf,
    spDumpsOf,
    airPlanOf,
    airStatusCounts,
    // 2026-11-19：四栏（激活/未激活 × 完好/减损）逐枚面，带计划下标
    pendingAirFaces,
    airPlacedCount,
    airDone,
    allDone,
    // 批 E 切片 2：抽签结果**回写初设**（只读 C12 抽取盒的落盘台账；用户 9.17③a）
    formationDrawNotes,
    // B11：待你决定的队列（四堆叠）与逐枚落位
    placementProgress: placedSelfInstances,
    placedSelfInstances,
    placedAirInstances,
    placeSelfOneInstance,
    decisionQueue,
    truckDecisions,
    truckLoadMode,
    effectiveFullTruckIds,
    // 13.2h / IV-D：装载模式的界面口径（`automatic` ⇒ 只读回执，不给勾选）
    truckLoadSummary,
    requiredFullTrucks,
    // 第六批条 2（S2）：卡车装载的**地图点选**（去掉卡片勾选与核验按钮）
    truckPickActive,
    truckPickRows,
    truckPickHexes,
    truckFullDone,
    truckPickPending,
    beginTruckPick,
    cancelTruckPick,
    pickTruckAtHex,
    pickTruckInstance,
    // 第六批条 1（S1）：分方游标（先布设方在前）与按方过滤的队列
    setupFirstSide,
    setupSideCursor,
    setupSideConfirmed,
    armSetupSideCursor,
    confirmSideSetup,
    currentSideSetupBlocker,
    sidePendingCount,
    sideQueue,
    // 初设 box（地图点选放置）
    placing,
    // H5：上一步落位的撤回入口（只留一步）
    lastPlacement,
    // 用户 2026-11-18：本段掷过骰后入口直接不出现
    canUndoPlacement,
    undoLastPlacementNow,
    pendingPlacement,
    // P4 / UI1-b：已完成项（只读投影；不参与任何判定）
    completedPlacements,
    initialPlacementsComplete,
    placementsComplete,
    currentSidePlacementsComplete,
    finished,
    beginSelfPlacement,
    beginAirPlacement,
    canPlaceAirInOffMapBox,
    placeAirInOffMapBoxNow,
    canMoveSetupAirToBox,
    moveSetupAirToBoxNow,
    // 第六批 §6-A：ch10 西移编队的落点（抽签抽中的师，与自由项并列进初设 box）
    beginShiftPlacement,
    cancelPlacement,
    placeAtHex,
    // † 盘面散开：超出 10 RE 的原文格是必做项；其余格可选
    stackDisperse,
    overStackedHexes,
    isStackDisperseUnit,
    beginStackDisperse,
    cancelStackDisperse,
    moveStackUnit,
    moveStackUnitAtHex,
    // 用户 2026-11-18：多选整组散开（一次拖动）与多选候选并集
    dispersableIdsAmong,
    disperseCandidatesFor,
    // 用户 2026-11-18：当前布设方 † 范围常亮（不依赖选中）
    rangeCandidatesOfSetupSide,
    moveStackUnits,
    setPlacingChunk,
    placingChunkChoices,
    finishSetup,
    canFinishSetup,
    setupPlacementComplete,
    setupDrawEntryVisible,
    // 裁定 1：抽签成功但仍有待给落点的西移师 ⇒ 落齐后由这里露出「开始游戏」
    setupStartEntryVisible,
    // 两段式（规格 §4）：确认标记 + 持久台账 + 唯一执行入口
    setupConfirmed,
    setupEffects,
    setupEffectsExecuted,
    setupEffectLedger,
    // §4.6：抽签结果清单（只读，数据源＝台账 placements）
    setupDrawRows,
    drawSetupEffectsNow,
    runSetupDraws,
    startGameNow,
    restartGameNow,
    // 联机初设收束闸口（由 online 侧注册；见 setupCloseGuard 注释）
    setSetupCloseGuard,
    setSetupConfirmSideGuard,
    // B10：前置「剧本 + 共识」视图
    scenarioChoices,
    enterSetup,
    // 用户 2026-11-18 第 1 条：进初设前的任务目标 / 胜利条件窗（唯一入口 + 确认后进初设）
    briefingPendingId,
    requestEnterSetup,
    confirmBriefing,
    dismissBriefing,
    // 动作
    selectScenario,
    ensureSetupLoaded,
    resetInputs,
    resetAll,
    runAutoSetup,
    // B2：一键预设初设（可选入口；手动路径不变）
    presetSelfSetupNow,
    setSelfChoice,
    placeSelfEntry,
    toggleTruckFull,
    designateTrucks,
    setSpAssignment,
    confirmSpOwnership,
    // 专规 3.4b（用户 2026-11-11）：摆一个确认一个 + 已预摆 SP 的地图点选归属
    pendingSpChoice,
    pendingSpOwnershipHexes,
    choosePendingSpGroup,
    pickPendingOwnershipHex,
    panzerGroupRulesOn,
    spOwnershipEntryVisible,
    setAirChoice,
    runAirSetup,
  }
})
