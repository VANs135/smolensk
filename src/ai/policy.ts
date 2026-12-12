/**
 * B3：基线 AI 的**纯决策层**
 *
 * 纪律（硬约束）：
 * - 本文件只吃**只读快照**、只吐一个 `AiAction`，不引用任何 store、不掷骰、不用 `Math.random`；
 * - 合法性判据一律来自快照里的既有投影（`groupReachable` / `legalActionsView` / `barrageUnitChoices` /
 *   `combatRequirement` / `spDumps` …），本文件**不新增规则判据**；
 * - tie-break 只用稳定键（格号、型号；`instanceId` 含时间戳**不能**当先后判据）——
 *   快照里所有「需要挑一个」的列表都由驱动按「格号 + 型号」排好，本文件不再重排。
 */
import { hexDistance } from '@/engine/hex-geometry'
import { axisVictoryCities, sovietVictoryCities } from '@/engine/rules/victory'
import { chooseOptionSplit, type OptionRetreatLadder } from '@/engine/rules/combat-option-split'
import { aiProfileOf, aiScenarioPostureOf, type AiProfile } from './scenario-posture'

export type AiSide = 'axis' | 'soviet'

/**
 * B4：**控制方**（界面下拉的唯一取值域）
 *
 * `off`＝不接管；`axis`/`soviet`＝只替一方行动；`both`＝双 AI 对打（B3 行为）。
 */
export type AiControlMode = 'off' | 'axis' | 'soviet' | 'both'

export function aiControlsSide(mode: AiControlMode, side: AiSide): boolean {
  return mode === 'both' || (mode !== 'off' && mode === side)
}

/** 面向玩家的方名（等待文案用） */
export function sideLabelOf(side: AiSide): string {
  return side === 'axis' ? '轴心国' : '苏联'
}

export interface AiHex {
  col: number
  row: number
}

export const hexKeyOf = (hex: AiHex): string => `${String(hex.col)}.${String(hex.row)}`

/** 稳定排序：先按格号，再按 id（绝不按传入顺序） */
export const compareHex = (a: AiHex, b: AiHex): number => a.col - b.col || a.row - b.row

export interface AiAirSnapshot {
  /** 已宣布、尚未收束的任务（需按 14.2f C→G 继续推进） */
  inProgress: boolean
  /** 任务归属方（null = 没有挂起的任务） */
  missionSide: AiSide | null
  /**
   * 任务能否由本 AI 驱动（2026-11-20）：任务归属**玩家**时 AI 不得代推
   * （结算 / 损耗分配是攻方的操作）⇒ 等玩家，别抢。
   */
  driveable: boolean
  /** 本回合本阶段是否已经飞过任务（14.1c：一架一阶段一次；回归驱动每阶段只飞一次） */
  flownThisPhase: boolean
  /** 14.7d 低空扫射按原文只在**移动阶段**宣布（进击阶段的轰炸走 G 进击轰炸，不由本策略发起） */
  inMovementPhase: boolean
  /** 2.2a：天气受限时不飞低空扫射（与 `canHipShoot` 同一口径，不放宽天气） */
  weatherNormal: boolean
  /** 本环节要打的敌方守格（稳定序第一个） */
  target: AiHex | null
  /** 参与本次任务的飞机（稳定序第一个） */
  aircraftId: string | null
}

/**
 * 单枚地面单位的**完整账面**（2026-12-03，用户口径）
 *
 * 「你得让 AI 知道地图上有多少单位，移动力分别能有多少」——修前策略层只看得到 id，
 * 看不到这枚是什么、朝哪一面、MA 多少、还剩多少 MP ⇒ 无法判断"这一堆够不够走到 18.25
 * 再连突三格"，也无法比较"换到移动面能多拿几格"。
 *
 * 所有数值都是**朝向那一面的印值**（5.4a），不在这里换算；`maOtherFace` 是翻面后的值，
 * 供"5.4 用战斗力换移动力"这一步做取舍。
 */
export interface AiUnitSnapshot {
  id: string
  label: string
  side: AiSide
  formation: string | null
  hex: AiHex
  /** 当前模式（5.x：combat / move / reserve …） */
  mode: string
  steps: number
  /** 朝向面的印值 A / AR / MA 与机动类型 */
  attack: number
  ar: number
  ma: number
  mobility: string
  /** 5.4：翻到**另一面**后的印值 MA（换面不耗 MP；用来算"换面能多走几格"） */
  maOtherFace: number
  attackOtherFace: number
  attackCapable: boolean
  combatClass: string
  /** 6.1a：本阶段已耗 MP；`mpLeft` = 还能走多少（未加油的轮式/履带战斗单位为 0，12.5a） */
  mpSpent: number
  mpLeft: number
  /** 12.5a：这枚是否**需要**燃料才能动（步行/卡车/马车为 false，与 `fuelled` 是两件事） */
  needsFuel: boolean
  fuelled: boolean
  movementEnded: boolean
  hasTraceSupply: boolean
}

/** 一方在图上的家底（按编队聚合；`formation = null` 为独立单位） */
export interface AiFormationSnapshot {
  formation: string | null
  units: number
  /** 该编队可攻击地面单位的军力合计（朝向面） */
  attack: number
  /** 该编队此刻还能动的单位数 */
  movable: number
  maMax: number
  maMin: number
}

export interface AiInventorySnapshot {
  side: AiSide
  /** 地面算子数（含非战斗单位） */
  ground: number
  /** 可攻击的地面单位数 */
  combat: number
  air: number
  /** 图上补给站/卡车装载的合计 */
  sp: number
  t: number
  formations: readonly AiFormationSnapshot[]
}

/**
 * 一个**堆叠**的账（2026-12-03 用户口径：决策颗粒是堆，不是编队）
 *
 * 「编队单位一般会堆一起，但独立单位也可以——5、6 个独立坦克单位靠 HQ 加油也能一起动」，
 * 所以这里按**格 + 能动**分组，不按 `formation` 分组：独立单位（`formation = null`）
 * 与同编队单位在同一格里待遇一样。
 *
 * `canOverrunNow` / `canOverrunIfSwapped` 对应 8.1a「宣布突袭时还剩 ≥3 MP」：
 *   · Now      —— 用**当前朝向面**的 MA 能不能凑出这一步；
 *   · IfSwapped —— 5.4 换到另一面（不耗 MP）之后能不能凑出。
 * 两者一假一真，就是"战斗面移动力不够、移动面够 ⇒ 换面去突袭"这一手。
 */
export interface AiStackSnapshot {
  hex: AiHex
  unitIds: readonly string[]
  units: number
  /** 当前朝向面的攻击值合计（9.6 宣布突袭时的军力） */
  attack: number
  /** 全部换到另一面后的攻击值合计（换面的代价就体现在这里） */
  attackIfSwapped: number
  /** 堆内可攻击单位的最小 MA：整堆推进受最慢的那枚约束（12.5a 需油者已按油算） */
  maMin: number
  maMinIfSwapped: number
  /** 堆内至少一枚此刻还剩 ≥3 MP（能宣布一次突袭） */
  canOverrunNow: boolean
  /** 换面后至少一枚能凑出 ≥3 MP */
  canOverrunIfSwapped: boolean
  /** 12.5a：堆内还需要加油的单位数 / 其中仍未加的 */
  needsFuel: number
  unfuelled: number
  /** 5.4：堆内还能换面的单位数（已耗 MP 的单位仍可换面，换面本身不耗 MP） */
  switchable: number
}

export interface AiMoveSnapshot {
  /** 移动交互仍在进行（且未 finished） */
  active: boolean
  /** 本次移动已经落过子（一个单位只落一次，落子后直接结束） */
  hasStepped: boolean
  selectedIds: readonly string[]
  /**
   * 可到达格（含**累计 MP**，6.1a 口径）
   *
   * `mp` ＝ 从本阶段起点走到该格累计消耗的 MP（引擎 BFS 的原值，展示用；不做换算）。
   * 客户端据此在绿格上标 MP 数字（Web 版同款，「圈内数字＝累计 MP」）。可选：
   * 手工构造的快照（测试夹具）可能只给格坐标。
   */
  reachableHexes: readonly (AiHex & { mp?: number; path?: readonly AiHex[] })[]
  /** 本环节已尝试开拔的单位（稳定序） */
  triedUnits: readonly string[]
  /** 本环节已尝试落子的格 */
  triedTargets: readonly string[]
  /** 本环节可参与移动的单位（已过滤 movementEnded / 敌方） */
  candidates: readonly string[]
  /**
   * 6.1：可整堆开拔的堆叠（稳定序，每个堆按稳定序给出成员；只列 ≥2 枚的格）
   *
   * 可选：老夹具不传也不报错（那时只有逐枚开拔）。整堆开拔的合法性仍由 `beginMoveFor` 再判，
   * 这里只给「同一格、本环节都还能动」的事实分组。
   */
  stacks?: readonly (readonly string[])[]
  enemyHexes: readonly AiHex[]
}

export interface AiBarrageSnapshot {
  state: { step: string; kind: string; targetHex: AiHex | null; costT: number } | null
  choices: readonly { unitId: string; disabled: boolean }[]
  selectedUnitIds: readonly string[]
  targetHex: AiHex | null
  supplyDumpIds: readonly string[]
  /** 本环节已尝试过的目标格（失败后换下一个） */
  triedTargets: readonly string[]
  enemyHexes: readonly AiHex[]
  /**
   * 炮击**入口**格（`barrage.state === null` 时才有值）：store 的 `barrageEntryEligible` 判定过
   * 的可起炮击格。旧候选面把 `barrageTarget` / `barrageBegin` 压在 state 内 ⇒ 无法开局，故单列。
   */
  entryHexes?: readonly AiHex[]
  outcomeStepLosses: number
  lossTargets: readonly { unitId: string; steps: number }[]
}

export interface AiCombatSnapshot {
  state: { step: string; finished: boolean; declaredAttackerArUnitId?: string } | null
  defenderHex: AiHex | null
  adjacentDefenderHexes: readonly AiHex[]
  attackerDumpIds: readonly string[]
  defenderDumpIds: readonly string[]
  /** 9.5/12.4：两侧已确认的付款（AI 只答自己控制的一方） */
  attackerSupplyConfirmed: boolean
  defenderSupplyConfirmed: boolean
  /**
   * 12.10a：该方**是否落在**"无法从图上补给取得所需 SP"的情形（＝储备可用）
   *
   * 与 store 的 `combatAttackerStocksApplicable` / `combatDefenderStocksApplicable` 同源：
   * 图上够额 ⇒ false（储备禁止）；剧本页明令禁止攻方储备 ⇒ 恒 false。
   */
  attackerStocksApplicable: boolean
  defenderStocksApplicable: boolean
  requirement: { side: 'attacker' | 'defender'; losses: number; options: number } | null
  /**
   * 9.10a / 9.12：该结算方在**选项步**的「退 k 格」预演（k = 1..选项数；无选项时为空）
   *
   * 与 `retreatPlans` 的区别：后者要等选项落盘后才建，在选项面板上恒为空（AI 修前据此
   * 判断「能不能安全撤退」⇒ 恒判否）。本字段由 store 在选项步按单位预演落点，判据与
   * 9.12 撤退步同源。
   */
  optionLadder: OptionRetreatLadder
  /** 9.11：该结算方当前可用军力总量（选项损失不得超过它） */
  optionCapacity: number
  retreatPlans: readonly {
    unitId: string
    /** 该撤退单位所属阵营角色（9.12：攻方先撤、守方后撤） */
    role: 'attacker' | 'defender'
    chosen: AiHex | null
    destinations: readonly {
      hex: AiHex
      forcedDestruction: boolean
      inEnemyZoc: boolean
      /** 9.12e：到该格的最优路径进入敌方 ZOC 的格数（0＝可绕开；`inEnemyZoc` 只看落点） */
      zocEntries?: number
      path: readonly AiHex[]
    }[]
  }[]
  triedDefenderHexes: readonly string[]
  /**
   * 9.6：行动值**候选单位**（store 两份清单的原样投影：攻方全体参战 / 守方已按专规 2.3b 收窄）
   *
   * 客户端用它画"点哪一枚担任行动值"，`selected` 是引擎当前预选（默认 AR 最高者）。
   * 可选：老夹具不传也不报错。
   */
  arOptions?: {
    attacker: readonly { unitId: string; label: string; selected: boolean }[]
    defender: readonly { unitId: string; label: string; selected: boolean }[]
  }
  /**
   * 9.11a/c：**军力损失的分担**（只在 `state.step === 'losses'` 时有值）
   *
   * `canonical` 是 store 的规范分配（`combatCanonicalLosses`：9.11c 两条约束下的均匀展开），
   * `swapChoices` 是「多受的那一点可以改派给谁」（`combatLossSwapChoices`，已是 store 口径），
   * `takerId` 是当前玩家意图（`combatInputs.lossTakerId`，`null`＝按规范分配）。
   * 只有规范分配里出现「某单位受 2 点、另有单位只受 1 点」时 swapChoices 才非空 —— 那时改派才合规。
   */
  lossPlan?: {
    canonical: readonly { unitId: string; steps: number }[]
    /**
     * 9.11a：AI 推荐的整套分配 —— AR 单位吃强制的 1 点，其余点数按**攻击值从低到高**摊给最弱的单位
     * （保住装甲，好让下一场突袭还有军力）。9.11c 的"先人人各一点"与逐单位容量都已满足；
     * 引擎仍会再校验一遍。
     */
    saverAllocation?: readonly { unitId: string; steps: number }[]
    swapChoices: readonly { unitId: string; label: string }[]
    takerId: string | null
    /**
     * 9.11b：需求点数里**超出该方可承受军力**、被忽略的点数（＝需求 − 规范分配合计）
     *
     * 由引擎按 store 的两个数直接算（不让客户端自己减），界面据此补一句「忽略 N 点」。
     */
    ignored: number
  }
  /**
   * 9.12e：撤退步的**额外军力损失承受者**（只在 `step === 'retreat'` 且撤退落点已选齐时有值）
   *
   * `choices` 是 store `combatExtraLossPreview` 的候选（用 `retreatResolutionInput` + `resolveRetreats`
   * 做纯预演得出，不落盘）；`selected` 跟 `combatInputs.extraLossTakerIds` 比对。9.12e 的承受者
   * 归拥有者玩家选，**未选时没有默认**（store 会拒确认）——AI 侧由 driver 在确认撤退前按策略显式写入。
   */
  extraLoss?: {
    points: number
    choices: readonly { unitId: string; label: string; selected: boolean }[]
  }
}

export interface AiSupplySnapshot {
  planLoaded: boolean
  recoverySettled: boolean
  feedingSettled: boolean
  duties: readonly {
    key: string
    applied: boolean
    rolled: boolean
    needAllocation: boolean
    lossesKind: string
    lossesSteps: number
    units: readonly { id: string; steps: number }[]
  }[]
}

/**
 * B4：每个「需要决定」的动作归属哪一方（布尔＝该方是否由 AI 控制）
 *
 * 换算全在 driver 里做，事实只来自既有投影；策略层只按布尔值放行或停下。
 */
export interface AiControlSnapshot {
  /** 当前行动/结算方（`activeSide`） */
  activeSide: boolean
  /** 盘面提问的应答方（`session.question.responder`） */
  responder: boolean
  /** 战斗中攻方（＝activeSide） */
  attacker: boolean
  /** 战斗中守方（`combatDefenderSide`） */
  defender: boolean
  /** 战斗 `losses`/`options` 的当前结算方（`combatRequirement.side`） */
  requirement: boolean
  /** 未选齐的撤退计划所涉各方 */
  retreat: boolean
  /** 14.5：空袭拦截应答的守方（空袭挂起等待应答时才有意义） */
  interceptAnswer: boolean
  /** 初设当前光标方（`setupSideCursor`） */
  setup: boolean
}

/** 初设阶段：待落位的抽签西移编队（ch10；缺落点时由 AI 按候选补一个） */
export interface AiSetupSnapshot {
  /**
   * 初设仍在进行（会话尚未建立）
   *
   * 两段式下「确认初设」先收束初设窗、但不建会话（等抽签），此时
   * `initialSetupInProgress` 已是 false —— 故这里用「会话未建 + 初设窗/抽签/待落位任一在」判。
   */
  active: boolean
  /** 分方游标仍停在某一方（该方自由项与飞机还要落） */
  cursorActive: boolean
  /** 还有待落位的自由项 / 飞机（枚数） */
  remaining: number
  /** 初设强制抽取尚未执行（正常路径由完成初设自动执行；此处只服务旧档/程序化补做） */
  drawVisible: boolean
  /** 抽签后仍缺落点的西移编队（稳定序） */
  shiftFormationIds: readonly string[]
}

/** A 飞机整备：一个可整备基地的确定性候选 */
export interface AiRefitBase {
  baseId: string
  hex: AiHex
  /** 该基地全部非激活飞机（稳定序；一步整备完，别一枚一枚来） */
  aircraftIds: readonly string[]
  /** 第一座可付款补给站（稳定序） */
  dumpId: string
}

/** B 增援：到货落位的一条（未投放、未试过） */
export interface AiArrivalEntry {
  index: number
  /** 地图落点（候选稳定序第一个；null ⇒ 只能进图外空军盒） */
  hex: AiHex | null
  /** 该条目可放图外空军盒（1.4a） */
  airBox: boolean
}

/** B 增援：到货 SP（免费铁运 + 余额）与补给列车 */
export interface AiReinSupplySnapshot {
  /** 1.6b 补给表当日到货 SP */
  sp: number
  /** 已勾选的免费铁运城市格 */
  picked: readonly AiHex[]
  /** 可勾选的免费铁运城市格（稳定序） */
  cityCandidates: readonly AiHex[]
  /** 余额的落点（图边补给源格；无则 null） */
  edgeHex: AiHex | null
  /** 落点计划此刻是否已可落账（`freeRailPlan !== null`） */
  planReady: boolean
  /** 3.4b：德军到货须逐格选归属再落账 */
  panzerGroupRulesOn: boolean
  /** 3.4b：按格合并后的归属目标（稳定序） */
  groupTargets: readonly {
    hexText: string
    sp: number
    group: 'guderian' | 'hoth' | null
  }[]
  /** 3.6 补给列车：待落的 2 SP */
  trainPending: boolean
  /** 3.6：可卸货铁路格（稳定序） */
  trainHexes: readonly AiHex[]
  /** 3.6：3.4b 生效且尚未选归属 */
  trainGroupRequired: boolean
}

/**
 * 批 2：C 段支线（移动环节里除「逐格移动」之外的可用动作）
 *
 * 每个字段都只留「一个」经既有投影筛过的候选：策略层只按固定顺序取用，
 * 不在决策里重算规则，也不会把入口必然拒绝的组合发出去。
 */
export interface AiMoveBranchSnapshot {
  /** 5.4：换模式（strat→move 以便开拔；已结束且邻敌的 move→combat 转入战斗姿态） */
  modeSwitch: { unitId: string; mode: 'move' | 'combat' } | null
  /** 8.0：移动中可突袭、且本环节未试过的相邻敌格（稳定序） */
  overrunTargets: readonly AiHex[]
  /** 13.3e：单位铁路运输一条（已排除无路 / 不划算者） */
  railUnit: { unitId: string; toHex: AiHex } | null
  /** 13.3e：SP 铁路货运一条 */
  railSp: { dumpId: string; amount: number; toHex: AiHex } | null
  /** 13.2f：装卸一条（load 优先，卸货只在同格无补给站时做，避免装上又卸下） */
  transport: { pointId: string; mode: 'load' | 'unload'; amount: number } | null
  /** 专规 3.5：建造标记一条（只在轴方、且本阶段还没有任何单位移动之前） */
  constructionMarker: { marker: 'bridge' | 'airStrip'; hex: AiHex } | null
  /** 13.3f：本阶段刚走入非本方轨距格的铁路修理单位 */
  gauge: { unitId: string; hex: AiHex } | null
  /** 12.11a：本环节可尝试销毁的一座己方补给站（只给首个，未枚举全部站） */
  dumpBlow: { dumpId: string } | null
}

/** 死亡堆重建的一个合法落点及其当前地面 RE 负载 */
export interface AiRebuildHex {
  hex: AiHex
  /** 该格当前的地面 RE 负载（重建单位尚不在图上；只用于「别压出超堆叠」的先后） */
  load: number
}

/** B 增援：重建 / 整编候选（一次只给一个，避免每步全量预演） */
export interface AiRebuildSnapshot {
  unitId: string
  kind: 'airBox' | 'dead' | 'onMap'
  /** 死亡堆重建的合法落点（`kind==='dead'` 时必有） */
  hex: AiHex | null
  /**
   * 死亡堆重建的**全部**合法落点（稳定序已按负载升序；策略只在同负载档内再挑）
   *
   * 缺省 / 空数组＝退回 `hex`（老夹具与非死亡堆分支不填）。
   */
  hexes?: readonly AiRebuildHex[]
  consolidate: { keepId: string; removeId: string } | null
  /**
   * 13.5：该枚此刻该走的重建表行键（玩家已选优先，否则按类型自动映射；映射不出 / 整编为 `''`）
   * ★ 只给事实（`rebuildRowOf`）；扣哪一行补员仍由 `rebuildUnitNow` 判。
   */
  rebuildRow: string
}

export interface AiSnapshot {
  turn: number
  /**
   * 2026-12-03：**图上家底**——每枚地面单位的朝向印值 / 剩余 MP / 燃料状态，以及两侧按编队的聚合。
   * 可选：老夹具不传也不报错（策略层只做"有值才用"的判据）。
   */
  units?: readonly AiUnitSnapshot[]
  inventory?: readonly AiInventorySnapshot[]
  /** 堆叠级的账（同格 + 本环节还能动；独立单位与编队单位同等对待） */
  stacksOf?: readonly AiStackSnapshot[]
  /** 剧本 id（剧本级 AI 姿态用；当前只有 Intro 带「撤退守城」偏好，见 `scenario-posture.ts`） */
  scenarioId: string
  /** AI 档位覆盖（仅测试用：规则覆盖回归跑 `full`；运行时由 `aiProfileOf(scenarioId)` 决定） */
  aiProfile?: AiProfile
  phase: string
  segment: string
  segmentStepIndex: number
  activeSide: AiSide
  /** 当前战斗的守方（仅战斗相关动作使用） */
  defenderSide: AiSide
  terminated: boolean
  awaitingOptionIds: readonly string[]
  /** 盘面提问的应答方与题面（无提问时 responder 为 null） */
  awaitingResponder: AiSide | null
  awaitingPrompt: string
  /** 初设阶段（批 1） */
  setup: AiSetupSnapshot
  /** A 整备候选（批 1） */
  refit: { bases: readonly AiRefitBase[] }
  /** B 增援（批 1） */
  rein: {
    arrival: { removalsPending: boolean; entries: readonly AiArrivalEntry[] }
    supply: AiReinSupplySnapshot
    rebuild: AiRebuildSnapshot | null
  }
  /**
   * 4.8a：超堆叠待处理（13.6 到场豁免由引擎在增援阶段判掉，故这里只会在须解决的阶段出现）
   *
   * `active` 仅当**所有**超堆叠格都属于当前行动方（否则勾选提交会因别格未处理被整批拒绝）。
   */
  overstack: { active: boolean }
  /** 初设还剩多少枚待落位（自由项 + 飞机） */
  setupRemaining: number
  /**
   * 13.5a：可作重建圆心的友方 HQ 格（战斗模式，或 DG 朝战斗面）——只给事实，不代替判据
   * （合法格仍由 `rebuildLegalHexes` 的逐格引擎预演给出）
   */
  rebuildHqHexes: readonly AiHex[]
  /**
   * 专规 5.0c：**地图事实**（不是算子、不可选中、不进候选）——胜利格归属
   * 判据来自 store（`victoryHexes` + `victoryControlOf` → 引擎 `controlOfHex`），客户端只照着画。
   */
  mapFacts?: {
    controlMarkers: readonly { col: number; row: number; side: AiSide }[]
  }
  /** B4：控制权（见 `AiControlSnapshot`） */
  control: AiControlSnapshot
  /**
   * 会话框「这一步要办什么」（文字与顺序复用 web 版 `planSessionSteps`）
   *
   * 桥接端只渲染：`kind` 是当前活着的会话种类，`step` 是 web 一次只暴露的那一件（含
   * `title / why / decision`），`steps` 是整张待决清单（客户端可显示「2/6」）。
   * 可选：老夹具 / 非桥接调用方不传也不报错。
   */
  panel?: {
    kind: string | null
    /** 标题（web `mapView.session.title` 原样） */
    title?: string
    /** 规则角标（web `mapView.session.rule` 原样） */
    rule?: string
    /** 关闭语义（见 `panel-steps.ts`：refused 表示不给关闭路径） */
    close?: { policy: string; reason?: string }
    step: { id: string; title: string; why: string; decision: string; optional: boolean } | null
    steps?: readonly {
      id: string
      title: string
      why: string
      decision: string
      optional: boolean
    }[]
    /** 当前那件在 `steps` 里的位置（0 基；-1＝不在清单里） */
    stepIndex?: number
  }
  /**
   * F 阶段：**可开右键菜单的本方设施**（判据＝web `mapView.unitActionOptions(id)` 非空，
   * 它内部已做「本方 + 本环节闸门 + 动作族」三层过滤 ⇒ 训练侧不另判）
   *
   * 客户端据此列「点这一枚设施」，点后走 `contextOpen`（＝web 左键点设施）。
   */
  facilities?: readonly { unitId: string; label: string; hex: AiHex }[]
  /**
   * F 阶段：**当前展开的右键菜单**（`null`/缺省＝没开）
   *
   * 原样取 web `mapView.contextOptions`（单目标那一支）：`items` 已按能力与本环节闸门筛过，
   * `disabled` 是 store 给的禁用原因存在与否；客户端照「不可用项不出现」只列 `disabled === false`。
   */
  contextMenu?: {
    hex: AiHex
    targetId: string
    targetLabel: string
    items: readonly { key: string; label: string; rule: string; group: string; disabled: boolean }[]
  } | null
  setupInProgress: boolean
  /** 会话停在回合准备（天气 / 先手判定，2.2 / 2.3）——此时只能推进，不能按旧环节行动 */
  locked: boolean
  can: ReadonlySet<string>
  advanceAvailable: boolean
  specialPending: boolean
  reserveUnitIds: readonly string[]
  reserveTriedUnitIds: readonly string[]
  /**
   * 5.7g：当前行动方里「仍在预备模式、且站在工事格」的单位（可推进与否的阻断源）
   *
   * 引擎在**任何移动环节结束时**拦这类堆叠（`segmentAdvanceBlock`，5.7g / 16.0f），
   * AI 若没有释放入口就只能反复 `advance` 被拒 ⇒ 自对打/人机都会卡死（2026-11-24 Intro 实测）。
   */
  reserveOnHedgehogIds: readonly string[]
  /** 5.7b：本环节已试过释放的预备单位（避免同一枚反复被拒） */
  reserveReleasedUnitIds: readonly string[]
  /** 12.5a / 12.5c：本轮想开拔、但仍未加注燃料的单位；`triedUnitIds` 是已试过付费的（防空转） */
  fuel: {
    unfuelledUnitIds: readonly string[]
    triedUnitIds: readonly string[]
  }
  move: AiMoveSnapshot
  /** 批 2：C 段支线（换模式 / 突袭 / 铁路 / 装卸 / 建造标记 / 换轨） */
  branch: AiMoveBranchSnapshot
  air: AiAirSnapshot
  /**
   * 14.5：空袭的拦截应答挂起（非 null = 等守方决定派不派拦截机）。
   *
   * PVE 基础口径（用户 2026-11-20）：这一步归**守方 AI**——派自己的飞机或宣布不拦，
   * 不该让玩家替对手点拦截 UI。
   */
  airInterception: {
    missionSide: AiSide
    candidates: readonly string[]
    controlled: boolean
  } | null
  barrage: AiBarrageSnapshot
  combat: AiCombatSnapshot
  supply: AiSupplySnapshot
}

export type AiAction =
  | { kind: 'answer'; optionId: string }
  | { kind: 'advance' }
  | { kind: 'preset' }
  | { kind: 'modeChange'; unitId: string }
  /** 5.7b：释放预备（AI 自己的反应 / 进击环节；唯一用途见 `decideReserveRelease`） */
  | { kind: 'reserveRelease'; unitId: string }
  /** 12.5a / 12.5c-C：给即将开拔的单位付 1T 燃料（无图上来源时由驱动放弃，按 12.5a 拒绝） */
  | { kind: 'fuelPay'; unitId: string }
  /**
   * 6.1：开始一次移动 —— **单个单位或整个堆叠**
   *
   * `unitIds` 缺省/长度 1 ⇒ 逐枚开拔（老行为，签名不变）；长度 ≥2 ⇒ 整堆开拔，
   * 此时 `unitId` 取堆内稳定序第一枚（只为让老消费方仍能读到「领队」）。
   *
   * 存在的理由（2026-12-03，用户对局复盘）：OCS 进攻方的核心战术是「装甲堆整体推进 + 连续突袭」
   * （堆 5 枚 → 8.0 三次突袭 → 战后推进连拿两格）。工作台 `beginMoveFor(unitIds)` 本来就收数组，
   * 只有 AI 层把它收成了单枚 ⇒ 训练数据里整类战术根本不存在。
   */
  | { kind: 'moveBegin'; unitId: string; unitIds?: readonly string[] }
  | { kind: 'moveClick'; hex: AiHex }
  | { kind: 'moveFinish' }
  /*
   * 6.1 族内回退（web 面板按钮与 Backspace/Esc 同一条路）：
   * `moveUndo`＝撤销上一步（C5），`moveCancel`＝取消整次移动（回到开拔前）。
   * 两者都只是调 store 的 `undoLastStep()` / `cancelWholeMove()`，
   * 封盘（`moveUndoSealReasonNow`）与突袭未收束（8.1a）的拒绝原样返回，客户端照透传。
   */
  | { kind: 'moveUndo' }
  | { kind: 'moveCancel' }
  /* 批 2：C 段支线（换模式 / 突袭 / 铁路 / 装卸 / 建造标记 / 换轨） */
  /**
   * 5.4：换模式（`move` ⇄ `combat`，切换不耗 MP）
   *
   * `unitIds` 缺省/长度 1 ⇒ 单枚（老行为）；长度 ≥2 ⇒ **整堆换面**，一次动作。
   * 存在的理由（2026-12-03，用户对局复盘）：玩家打教学剧本时把 7.Pz 五枚换成移动面再开拔 ——
   * 「拿战斗力换移动力」，MA 够 5 MP 才能五枚一起贴上 18.25，突袭军力 25 而不是 3 枚的 24；
   * 同时 AR 仍在（7 MC AR 5），9.6 宣布后奇袭 DRM 4。逐枚换面要点 5 次、候选也难表达这条战术。
   */
  | {
      kind: 'modeChangeTo'
      unitId: string
      mode: 'move' | 'combat'
      unitIds?: readonly string[]
    }
  /** 12.11a：尝试销毁一座己方补给站的全部 SP（骰面由引擎当场掷） */
  | { kind: 'dumpBlow'; dumpId: string }
  | { kind: 'overrun'; hex: AiHex }
  | { kind: 'railMove'; unitId: string; toHex: AiHex }
  | { kind: 'railMoveSp'; dumpId: string; amount: number; toHex: AiHex }
  | { kind: 'transportLoad'; pointId: string; amount: number }
  | { kind: 'transportUnload'; pointId: string; amount: number }
  | { kind: 'constructionMarker'; marker: 'bridge' | 'airStrip'; hex: AiHex }
  | { kind: 'gaugeConvert'; unitId: string; hex: AiHex }
  /*
   * F 阶段（右键菜单族）：web 对设施/盘面算子的操作入口是**右键菜单**
   * （`MapActionPopover` → `mapView.openContextAction(id, key)`）。
   * 这里把「打开菜单 / 点菜单项 / 收起菜单」三步原样投影成动作；
   * 菜单项清单与可执行性全部由 store 给（`counterActionsAt` / `applyContextAction`），训练侧不另判。
   */
  | { kind: 'contextOpen'; unitId: string }
  /**
   * 左键的语义（与右键菜单分开）：web 左键点设施＝**选中它并开它的动作会话**
   * （`mapView.openUnitActionAt`，会话内容由 `state.panel` 给）；右键才是菜单（`contextOpen`）。
   */
  | { kind: 'unitOpen'; unitId: string }
  | { kind: 'contextAct'; targetId: string; key: string }
  | { kind: 'contextClose' }
  | { kind: 'specialConfirm' }
  /* 批 1：初设（一键预设 → 抽签 → 确认/开局） */
  | { kind: 'setupPreset' }
  | { kind: 'setupDraw' }
  | { kind: 'setupConfirm' }
  | { kind: 'setupShiftPlace'; formationId: string }
  /* 批 1：A 整备（15.1；一步式 refitBaseNow） */
  | { kind: 'refitBase'; baseId: string; aircraftIds: readonly string[]; dumpId: string }
  /* 批 1：B 到货落位（13.6 / 1.6a） */
  | { kind: 'arrivalRemovals' }
  | { kind: 'arrivalPlace'; index: number; hex: AiHex | null }
  | { kind: 'arrivalSkip'; index: number }
  /* 批 1：B 到货 SP（专规 2.1 / 3.1）与 3.6 补给列车 */
  | { kind: 'supplyArrivalPick'; hex: AiHex }
  | { kind: 'supplyArrivalGroup'; hexText: string; group: 'guderian' | 'hoth' }
  | { kind: 'supplyArrivals' }
  | { kind: 'supplyTrainGroup'; group: 'guderian' | 'hoth' }
  | { kind: 'supplyTrainPlace'; hex: AiHex }
  /* 批 1：B 重建 / 整编（13.5 / 13.9） */
  | { kind: 'rebuild'; unitId: string; mode: 'airBox' | 'dead' | 'onMap'; hex: AiHex | null }
  | { kind: 'consolidate'; keepId: string; removeId: string }
  /** 4.8a：按默认取舍（先毁 RE 最大的）把超堆叠格压回 10 RE 以内 */
  | { kind: 'overstackDestroy' }
  /** 14.5：拦截应答（守方 AI：派己方拦截机，或宣布不拦） */
  | { kind: 'interceptAnswer' }
  /** 14.2f：宣布并推进一次空军任务（低空扫射；C→G 由驱动逐段推进） */
  | { kind: 'airMission'; target: AiHex | null; aircraftId: string | null }
  | { kind: 'barrageTarget'; hex: AiHex }
  | { kind: 'barrageToggleUnit'; unitId: string }
  | { kind: 'barrageBegin' }
  | { kind: 'barrageSupply'; dumpId: string | null }
  | { kind: 'barrageShifts' }
  | { kind: 'barrageDice' }
  | { kind: 'barrageOutcome'; losses: readonly { unitId: string; steps: number }[] }
  | { kind: 'barrageCancel' }
  | { kind: 'combatSelect'; hex: AiHex }
  | { kind: 'combatBegin' }
  | {
      kind: 'combatSupply'
      /**
       * 该动作由谁作答：`attacker` / `defender` ＝只落自己一侧；
       * `advance` ＝双方都归 AI，落好两侧后推进（9.5）。
       */
      side: 'attacker' | 'defender' | 'advance'
      attackerDumpId: string | null
      defenderDumpId: string | null
      /**
       * 12.10a / 12.10c：该侧图上不够额时**动用部队储备**（每枚各用自己的储备、各降一级）
       *
       * 只在 store 判定"图上取得不到所需 SP"时才可为 true；图上够额时置 true 也不会真花储备
       * （引擎 `planCombatSupplyFunding` 逐单位先走图上），但界面会误显示勾选，故仍按判据置位。
       */
      attackerUsesInternalStocks?: boolean
      defenderUsesInternalStocks?: boolean
    }
  | { kind: 'combatDeclareAr'; side: 'attacker' | 'defender' }
  /**
   * 9.6：**先选行动值单位**（web 面板里点一枚即写 `combatInputs.attacker/defenderArUnitId`）
   *
   * 桥接端原先缺这一步 ⇒ 只能吃引擎默认值（"可选前提下 AR 最高"），玩家/AI 换不了。
   * 这里只是"选择"，不宣布；宣布仍是紧随其后的 `combatDeclareAr`。
   */
  | { kind: 'combatArUnit'; side: 'attacker' | 'defender'; unitId: string }
  | { kind: 'combatAutoResolve' }
  /**
   * 9.11a：确认强制损失分配
   *
   * `allocation` 缺省 ⇒ 按 store 的规范分配；给出时是**整套逐单位分配**——
   * AR 单位被强制吃掉第一点，其余可选损失由拥有者指定（本 AI 用 `lossPlan.saverAllocation`：
   * 把损失丢给最弱的单位，保住装甲，好让下一场突袭还有军力）。
   */
  | { kind: 'combatLosses'; allocation?: readonly { unitId: string; steps: number }[] }
  /**
   * 9.11a/c：把「多受的那一点」改派给另一枚（`unitId: null` ＝回到规范分配）
   *
   * 只写 `combatInputs.lossTakerId`（web 面板就是直接写这个），随后 `combatLosses` 才把它交给引擎校验。
   */
  | { kind: 'combatLossTaker'; unitId: string | null }
  /**
   * 9.12e：撤退步的额外损失由哪枚 DG 单位承受（只写 `combatInputs.extraLossTakerIds` 的对应项）
   *
   * 候选池由 store 的 `combatExtraLossPreview` 给（落点没选齐时它返回 null ⇒ 这里也不给候选）。
   */
  | { kind: 'combatExtraLossTaker'; unitId: string }
  | { kind: 'combatOptions'; retreatHexes: number; lossPoints: number; ignoreOptions: boolean }
  | { kind: 'combatRetreatPaths'; paths: readonly { unitId: string; path: readonly AiHex[] }[] }
  | { kind: 'combatAdvance' }
  | { kind: 'combatSkip' }
  | { kind: 'supplyPlan' }
  | { kind: 'supplyRecovery' }
  | { kind: 'supplyFeeding' }
  | { kind: 'attritionRoll'; key: string }
  | {
      kind: 'attritionApply'
      key: string
      allocation: readonly { unitId: string; steps: number }[]
    }
  /** B4：玩家控制的决定 ⇒ 停下并给出等待文案（不提交任何动作） */
  | { kind: 'wait'; reason: string }
  | { kind: 'none' }

/** 决策的可读签名（死锁判据用；与盘面状态无关） */
export function actionKeyOf(action: AiAction): string {
  switch (action.kind) {
    case 'answer':
      return `answer:${action.optionId}`
    case 'modeChange':
      return `modeChange:${action.unitId}`
    case 'reserveRelease':
      return `reserveRelease:${action.unitId}`
    case 'fuelPay':
      return `fuelPay:${action.unitId}`
    case 'moveBegin':
      return `moveBegin:${
        action.unitIds !== undefined && action.unitIds.length > 1
          ? [...action.unitIds].sort().join('+')
          : action.unitId
      }`
    case 'moveClick':
      return `moveClick:${hexKeyOf(action.hex)}`
    case 'modeChangeTo':
      return `modeChangeTo:${
        action.unitIds !== undefined && action.unitIds.length > 1
          ? [...action.unitIds].sort().join('+')
          : action.unitId
      }:${action.mode}`
    case 'dumpBlow':
      return `dumpBlow:${action.dumpId}`
    case 'overrun':
      return `overrun:${hexKeyOf(action.hex)}`
    case 'railMove':
      return `railMove:${action.unitId}:${hexKeyOf(action.toHex)}`
    case 'railMoveSp':
      return `railMoveSp:${action.dumpId}:${hexKeyOf(action.toHex)}`
    case 'transportLoad':
      return `transportLoad:${action.pointId}`
    case 'transportUnload':
      return `transportUnload:${action.pointId}`
    case 'constructionMarker':
      return `constructionMarker:${action.marker}:${hexKeyOf(action.hex)}`
    case 'gaugeConvert':
      return `gaugeConvert:${action.unitId}:${hexKeyOf(action.hex)}`
    case 'barrageTarget':
      return `barrageTarget:${hexKeyOf(action.hex)}`
    case 'barrageToggleUnit':
      return `barrageToggleUnit:${action.unitId}`
    case 'combatSelect':
      return `combatSelect:${hexKeyOf(action.hex)}`
    case 'attritionRoll':
      return `attritionRoll:${action.key}`
    case 'attritionApply':
      return `attritionApply:${action.key}`
    case 'barrageSupply':
      return `barrageSupply:${action.dumpId ?? 'none'}`
    case 'combatSupply':
      return `combatSupply:${action.side}:${action.attackerDumpId ?? 'none'}:${action.defenderDumpId ?? 'none'}`
    case 'setupShiftPlace':
      return `setupShiftPlace:${action.formationId}`
    case 'refitBase':
      return `refitBase:${action.baseId}`
    case 'arrivalPlace':
      return `arrivalPlace:${String(action.index)}:${action.hex === null ? 'box' : hexKeyOf(action.hex)}`
    case 'arrivalSkip':
      return `arrivalSkip:${String(action.index)}`
    case 'supplyArrivalPick':
      return `supplyArrivalPick:${hexKeyOf(action.hex)}`
    case 'supplyArrivalGroup':
      return `supplyArrivalGroup:${action.hexText}:${action.group}`
    case 'supplyTrainGroup':
      return `supplyTrainGroup:${action.group}`
    case 'supplyTrainPlace':
      return `supplyTrainPlace:${hexKeyOf(action.hex)}`
    case 'rebuild':
      return `rebuild:${action.mode}:${action.unitId}`
    case 'consolidate':
      return `consolidate:${action.keepId}:${action.removeId}`
    case 'combatLosses':
      // 9.11a：带整套分配时按单位排序拼 key（同一份分配 ↔ 同一 key）
      return `combatLosses:${
        action.allocation === undefined || action.allocation.length === 0
          ? 'auto'
          : [...action.allocation]
              .map((item) => `${item.unitId}=${String(item.steps)}`)
              .sort()
              .join(',')
      }`
    default:
      return action.kind
  }
}

/**
 * `AiAction` 的 kind 全集（**运行时判型**用）
 *
 * 为什么需要它：外部策略（神经网络 / 远程推理 / 训练采集器）只能返回一个 `AiAction`，
 * 驱动必须能在**提交前**识别"这不是一个动作"，否则会把 `undefined.kind` 之类的东西
 * 交给 store 入口去炸。这里只判结构（kind 是否属于全集），**不校验参数是否合法**——
 * 参数合法性仍由 store 入口判（唯一判据原则）。
 *
 * 与联合类型对账：下面 `AI_ACTION_KINDS_COVERED` 是编译期断言，
 * 联合新增 kind 而这里漏加 ⇒ `npm run typecheck` 直接红（不存在运行时才发现漂移）。
 */
export const AI_ACTION_KINDS = [
  'answer',
  'advance',
  'preset',
  'modeChange',
  'reserveRelease',
  'fuelPay',
  'moveBegin',
  'moveClick',
  'moveFinish',
  'moveUndo',
  'moveCancel',
  'modeChangeTo',
  'dumpBlow',
  'overrun',
  'railMove',
  'railMoveSp',
  'transportLoad',
  'transportUnload',
  'constructionMarker',
  'gaugeConvert',
  'contextOpen',
  'unitOpen',
  'contextAct',
  'contextClose',
  'specialConfirm',
  'setupPreset',
  'setupDraw',
  'setupConfirm',
  'setupShiftPlace',
  'refitBase',
  'arrivalRemovals',
  'arrivalPlace',
  'arrivalSkip',
  'supplyArrivalPick',
  'supplyArrivalGroup',
  'supplyArrivals',
  'supplyTrainGroup',
  'supplyTrainPlace',
  'rebuild',
  'consolidate',
  'overstackDestroy',
  'interceptAnswer',
  'airMission',
  'barrageTarget',
  'barrageToggleUnit',
  'barrageBegin',
  'barrageSupply',
  'barrageShifts',
  'barrageDice',
  'barrageOutcome',
  'barrageCancel',
  'combatSelect',
  'combatBegin',
  'combatSupply',
  'combatDeclareAr',
  'combatArUnit',
  'combatAutoResolve',
  'combatLosses',
  'combatLossTaker',
  'combatExtraLossTaker',
  'combatOptions',
  'combatRetreatPaths',
  'combatAdvance',
  'combatSkip',
  'supplyPlan',
  'supplyRecovery',
  'supplyFeeding',
  'attritionRoll',
  'attritionApply',
  'wait',
  'none',
] as const

export type AiActionKind = (typeof AI_ACTION_KINDS)[number]

/** 编译期对账（`[X] extends [never]` 防条件类型分发）：漏列一个 kind ⇒ 本行赋值失败 */
const aiActionKindsCovered: [Exclude<AiAction['kind'], AiActionKind>] extends [never]
  ? true
  : never = true
/** 上面那行的载体（导出以免被 `noUnusedLocals` 判为未使用；值恒为 `true`） */
export const AI_ACTION_KINDS_COVERED = aiActionKindsCovered

const AI_ACTION_KIND_SET: ReadonlySet<string> = new Set<string>(AI_ACTION_KINDS)

/**
 * 结构判型：`kind` 属于全集即认为是「一个动作」
 *
 * ★ 只做结构判断：返回 `true` 不代表规则上合法（参数、时机、额度仍由 store 入口判）。
 */
export function isAiAction(value: unknown): value is AiAction {
  if (value === null || typeof value !== 'object') return false
  const kind = (value as { kind?: unknown }).kind
  return typeof kind === 'string' && AI_ACTION_KIND_SET.has(kind)
}

/** 距离最近敌格的格数（仅作为「往最近敌军方向走」的启发式，不是规则判据） */
function nearestEnemyDistance(hex: AiHex, enemyHexes: readonly AiHex[]): number {
  let best = Number.POSITIVE_INFINITY
  for (const enemy of enemyHexes) best = Math.min(best, hexDistance(hex, enemy))
  return best
}

/**
 * 移动落子：在 `groupReachable.hexes` 里取「离最近敌军最近」的一格；并列按格号稳定排序。
 * 已尝试过的格跳过；没有则返回 null（由驱动结束本次移动）。
 */
function pickMoveTarget(snapshot: AiSnapshot): AiHex | null {
  const tried = new Set(snapshot.move.triedTargets)
  /*
   * 目标格：**最近的一座胜利城市**（与移动分支同一口径），没有则退回"离最近敌军最近"。
   *
   * 修前只按"离最近敌格最近"走 ⇒ 实测 7.Pz 从 14.24 往**西**点到 11.32 去打 12.31 的苏军小队，
   * 而真正的目标维捷布斯克在东边五格。敌军是过程中的障碍，不是目标。
   */
  const cities = snapshot.activeSide === 'axis' ? axisVictoryCities() : sovietVictoryCities()
  const own = (snapshot.units ?? []).filter((unit) => unit.side === snapshot.activeSide)
  const moving = snapshot.move.selectedIds
    .map((id) => own.find((unit) => unit.id === id))
    .filter((unit): unit is NonNullable<typeof unit> => unit !== undefined)
  const from = moving[0]?.hex
  const cityScore = (group: (typeof cities)[number]): number =>
    from === undefined ? 0 : Math.min(...group.hexes.map((hex) => hexDistance(from, hex)))
  const city = [...cities].sort(
    (a, b) => cityScore(a) - cityScore(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  )[0]
  const goals = city?.hexes ?? []
  const goalDistance = (hex: AiHex): number =>
    goals.length === 0 ? 0 : Math.min(...goals.map((goal) => hexDistance(hex, goal)))
  /*
   * 8.1a：宣布突袭要还剩 ≥3 MP —— 这一条由下面的"贴敌首格优先"自然满足
   * （多走的那些格只会更耗 MP），故这里不再单独过滤，免得两套判据打架。
   */
  const reachable = snapshot.move.reachableHexes.filter((hex) => !tried.has(hexKeyOf(hex)))
  /*
   * 前沿停车线：**停在"贴着城门那一格"，不要多走一格**
   *
   * ① 4.5a-A：轮式进敌 ZOC 必停，履带还能再走 —— 混编堆点远格会被拆成两半
   *    （实测 6 Mot Inf 停 18.25、7 MC 走到 18.26），整堆一散 `overrunTargets` 直接空集；
   * ② 停太早/太晚都不行：实测 AI 一路点 16.26 去打路边的苏军小队，16 MP 全烧光，
   *    到了维捷布斯克跟前 mp 已经 0，突袭发不出来。
   * 故只认「贴着**城门格**（紧邻胜利城格的敌格）」的停车线，并在其中取累计 MP 最小的。
   */
  const gateway = snapshot.move.enemyHexes.filter((enemy) =>
    goals.some((goal) => hexDistance(enemy, goal) <= 1),
  )
  /*
   * ★ 2026-12-03：城门候选一律先按「守军最软」排（`defenceOf` 保留给后续排序用）
   *
   * 本轮试过"先挑最软城门再找贴它的落脚格"，实测会退化：19.27（守 8）四邻都进不去，
   * 只好落到 18.26，结果堆被拆成 18.25 + 18.26，一次突袭都发不出来。
   * 现在退回「能贴着城门的那一格，取累计 MP 最小的」，并加下面那条防拆堆判据。
   */
  const raw = snapshot.units ?? []
  const defenceOf = (enemy: AiHex): number =>
    raw
      .filter(
        (unit) =>
          unit.side !== snapshot.activeSide &&
          unit.hex.col === enemy.col &&
          unit.hex.row === enemy.row,
      )
      .reduce((sum, unit) => sum + (unit.attackCapable ? unit.attack : 0), 0)
  const gateStrength = (hex: AiHex): number =>
    Math.min(
      ...gateway.filter((enemy) => hexDistance(hex, enemy) <= 1).map((enemy) => defenceOf(enemy)),
      99,
    )
  const touchesGateway = (hex: AiHex): boolean =>
    gateway.some((enemy) => hexDistance(hex, enemy) <= 1)
  const isContact = (hex: AiHex): boolean =>
    snapshot.move.enemyHexes.some((enemy) => hexDistance(hex, enemy) <= 1)
  const fromHex = moving[0]?.hex
  const gateLine = reachable.filter(touchesGateway)
  const contact =
    gateLine.length > 0
      ? gateLine
      : fromHex === undefined
        ? reachable.filter(isContact)
        : reachable.filter((hex) => isContact(hex) && goalDistance(hex) < goalDistance(fromHex))
  const options = (contact.length > 0 ? contact : reachable)
    .slice()
    /*
     * ★ 2026-12-03：**不许把整堆拆散**（4.5a-A）
     *
     * 轮式单位一进敌 ZOC 就地停，履带还能再走一格 —— 点 18.26 时 6 Mot Inf 停 18.25、
     * 其余走到 18.26，堆一散 `overrunTargets` 直接空集（实测整段一次突袭都发不出来）。
     * 判据只看投影的 `path`：**中途经过的任何一格都不许贴敌**（终点贴敌没问题）。
     * 人类那局点 18.25 就是这个道理。
     */
    .map((hex) => {
      const path = hex.path ?? []
      const split = path
        .slice(0, -1)
        .some((step) => isContact(step) && hexKeyOf(step) !== hexKeyOf(hex))
      return { hex, split }
    })
    .sort(
      (a, b) =>
        Number(a.split) - Number(b.split) ||
        (contact.length > 0 ? (a.hex.mp ?? 0) - (b.hex.mp ?? 0) : 0) ||
        gateStrength(a.hex) - gateStrength(b.hex) ||
        goalDistance(a.hex) - goalDistance(b.hex) ||
        (a.hex.mp ?? 0) - (b.hex.mp ?? 0) ||
        compareHex(a.hex, b.hex),
    )
  return options[0]?.hex ?? null
}

/**
 * 撤退落点（9.12）：优先「不被消灭且不进敌方 ZOC」，其次「不被消灭」；
 * 同档里先看剧本姿态（`anchorHexes`：守城剧本先靠拢城格），再看「离最近敌军最远」。
 *
 * 修前第三档是 `path.length`——每枚单位的撤退距离是同一要求值，这一档恒等 ⇒ 最终退到哪一格
 * 只由格号决定（常常退到贴着攻方的那一格）。用户 2026-11-23 的两次口径：
 * 「该剧本苏军能干的事情就是选择撤退的位置」（→ 先远离敌军）、
 * 「教学剧本苏军撤退方向优先守城」（→ Intro 带 anchor 时先靠城）。
 */
function pickRetreatDestination(
  destinations: readonly {
    hex: AiHex
    forcedDestruction: boolean
    inEnemyZoc: boolean
    /** 9.12e：最优路径进敌方 ZOC 的格数（0＝绕开；缺省按落点是否在 ZOC 估） */
    zocEntries?: number
    path: readonly AiHex[]
  }[],
  enemyHexes: readonly AiHex[] = [],
  anchorHexes: readonly AiHex[] = [],
): readonly AiHex[] | null {
  // 9.12e 的 DG 取决于**路径**是否进 ZOC，故按 `zocEntries` 分档（`inEnemyZoc` 只看落点）
  const rank = (item: {
    forcedDestruction: boolean
    inEnemyZoc: boolean
    zocEntries?: number
  }): number =>
    item.forcedDestruction ? 2 : (item.zocEntries ?? (item.inEnemyZoc ? 1 : 0)) > 0 ? 1 : 0
  /*
   * 姿态档只在有 anchor 时参与比较：空 anchor 两边都是 Infinity，相减会得 NaN，
   * 排序比较器返回 NaN 时顺序未定义（不能靠它"什么都不做"）。
   */
  const anchorRank = (a: AiHex, b: AiHex): number =>
    anchorHexes.length === 0
      ? 0
      : nearestEnemyDistance(a, anchorHexes) - nearestEnemyDistance(b, anchorHexes)
  // 同理：没有敌军事实时不做「远敌」比较（Infinity−Infinity＝NaN）
  const enemyRank = (a: AiHex, b: AiHex): number =>
    enemyHexes.length === 0
      ? 0
      : nearestEnemyDistance(b, enemyHexes) - nearestEnemyDistance(a, enemyHexes)
  const sorted = destinations
    .slice()
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        anchorRank(a.hex, b.hex) ||
        enemyRank(a.hex, b.hex) ||
        a.path.length - b.path.length ||
        compareHex(a.hex, b.hex),
    )
  return sorted[0]?.path ?? null
}

/** B4：玩家侧的待办 ⇒ 返回 `wait`（不提交、不改盘面） */
function waitForSide(side: AiSide, what: string): AiAction {
  return { kind: 'wait', reason: `等待玩家（${sideLabelOf(side)}）${what}` }
}

/**
 * 5.7g / 5.7b：段末「预备单位与环形工事同格」的合规动作
 *
 * 通规 5.7g：「在任何移动环节结束时，处于预备模式内的单位都不可与环形工事堆叠在一起。」
 * （16.0f 同旨：阶段结束时预备单位不可在环形工事内。）引擎据此在段末拦住推进
 * （`segmentAdvanceBlock` ⇒ `settleSegmentObligations` 返回 false），而 5.7b 正是唯一的解法：
 * 「被玩家『释放』的预备模式单位可在该玩家的反应阶段或进击阶段使用……只需移除它的预备标记」。
 *
 * 修前 AI 没有释放入口：Intro 反应段（苏方 18 Tk Div 停在 19.26 印刷工事格、仍挂预备）
 * 反复 `advance` 被拒 ⇒ 双 AI 自对打与 PVE 都「连续 3 次无进展」卡死（2026-11-24 实测）。
 *
 * 只在**闸门放行释放**（`reserve.release`，即本方反应 / 进击环节）且确有阻断单位时行动：
 * 这是段末合规的**必要**动作，不是战术选择（没有阻断源时不动任何预备，保留 5.7 的收益）。
 */
function decideReserveRelease(snapshot: AiSnapshot): AiAction | null {
  if (!snapshot.can.has('reserve.release')) return null
  const unitId = snapshot.reserveOnHedgehogIds.find(
    (id) => !snapshot.reserveReleasedUnitIds.includes(id),
  )
  return unitId === undefined ? null : { kind: 'reserveRelease', unitId }
}

/**
 * 批 1：A 整备（15.1）
 *
 * 只在本环节的闸门放行时行动；每基地每阶段一次（引擎同判 15.1A，驱动按记忆跳过）。
 */
function decideRefit(snapshot: AiSnapshot): AiAction | null {
  if (!snapshot.can.has('air.refit')) return null
  const base = snapshot.refit.bases[0]
  if (base === undefined) return null
  return {
    kind: 'refitBase',
    baseId: base.baseId,
    aircraftIds: base.aircraftIds,
    dumpId: base.dumpId,
  }
}

/** 批 1：B 到货落位（13.6 / 1.6a） */
function decideArrival(snapshot: AiSnapshot): AiAction | null {
  if (!snapshot.can.has('rein.arrival')) return null
  if (snapshot.rein.arrival.removalsPending) return { kind: 'arrivalRemovals' }
  const entry = snapshot.rein.arrival.entries[0]
  if (entry === undefined) return null
  if (entry.hex !== null) return { kind: 'arrivalPlace', index: entry.index, hex: entry.hex }
  if (entry.airBox) return { kind: 'arrivalPlace', index: entry.index, hex: null }
  // 该条目此刻地图与图外盒都无处可放：记一次跳过，交给「进入下一环节」
  return { kind: 'arrivalSkip', index: entry.index }
}

/**
 * 3.4b：德军到货 SP 的**默认归属**
 *
 * Supply Table 到货须在两集群间均分、奇数点归 Guderian（原文 + `applySupplyArrivalsNow` 同判）。
 * 归属只能按**整格**记，故先在未定格里找一组 SP 之和恰为 Guderian 配额的目标；
 * 找不到（格太大分不开）就返回 null，交给「结束本段/放弃」而不是硬塞一个会被拒的组合。
 */
function pickArrivalSpGroup(
  targets: AiReinSupplySnapshot['groupTargets'],
): { hexText: string; group: 'guderian' | 'hoth' } | null {
  const pending = targets.filter((target) => target.group === null)
  if (pending.length === 0) return null
  const total = targets.reduce((sum, target) => sum + target.sp, 0)
  const fixedG = targets.reduce(
    (sum, target) => sum + (target.group === 'guderian' ? target.sp : 0),
    0,
  )
  const need = Math.ceil(total / 2) - fixedG
  if (need < 0) return null
  // 稳定序 DFS：优先把靠前的格记为 Guderian，求一组和恰为 need 的整格
  const chosen = new Set<number>()
  const solve = (index: number, remaining: number): boolean => {
    if (remaining === 0) return true
    if (index >= pending.length || remaining < 0) return false
    const target = pending[index]!
    if (target.sp <= remaining) {
      chosen.add(index)
      if (solve(index + 1, remaining - target.sp)) return true
      chosen.delete(index)
    }
    return solve(index + 1, remaining)
  }
  const first = pending[0]!
  if (need === 0) return { hexText: first.hexText, group: 'hoth' }
  if (!solve(0, need)) return null
  return { hexText: first.hexText, group: chosen.has(0) ? 'guderian' : 'hoth' }
}

/** 批 1：B 到货 SP（免费铁运城市格每格 1 点 → 余额落图边源格 → 归属 → 落账） */
function decideReinSupply(snapshot: AiSnapshot): AiAction | null {
  const supply = snapshot.rein.supply
  if (!snapshot.can.has('rein.supplyArrival') && !snapshot.can.has('rein.supplyTrain')) return null
  if (supply.sp > 0) {
    // 原文：城市格每格 1 SP 免费铁运；余额落图边补给源格
    const limit = Math.min(supply.sp, supply.cityCandidates.length)
    if (supply.picked.length < limit) {
      const pickedKeys = new Set(supply.picked.map(hexKeyOf))
      const next = supply.cityCandidates.map((hex) => hex).sort(compareHex)[supply.picked.length]
      if (next !== undefined && !pickedKeys.has(hexKeyOf(next)))
        return { kind: 'supplyArrivalPick', hex: next }
    }
    if (supply.panzerGroupRulesOn) {
      const group = pickArrivalSpGroup(supply.groupTargets)
      if (group !== null) return { kind: 'supplyArrivalGroup', ...group }
    }
    if (supply.planReady) return { kind: 'supplyArrivals' }
  }
  if (supply.trainPending && supply.trainHexes.length > 0) {
    if (supply.trainGroupRequired) return { kind: 'supplyTrainGroup', group: 'guderian' }
    const hex = supply.trainHexes.map((item) => item).sort(compareHex)[0]!
    return { kind: 'supplyTrainPlace', hex }
  }
  return null
}

/**
 * 13.5a：最靠近前线的友方 HQ 格（只用于落点先后，不替代合法格判据）
 *
 * 「前线」取快照里的敌格事实；没有敌格事实时返回 `null`，不做「最前」的假判断。
 * 并列按格号稳定——`rebuildHqHexes` 来自 store 的数组顺序，不能当先后判据。
 */
function frontmostHqHex(hqHexes: readonly AiHex[], enemyHexes: readonly AiHex[]): AiHex | null {
  if (hqHexes.length === 0 || enemyHexes.length === 0) return null
  const sorted = hqHexes.slice().sort(compareHex)
  let best = sorted[0]!
  let bestDistance = nearestEnemyDistance(best, enemyHexes)
  for (const hex of sorted) {
    const distance = nearestEnemyDistance(hex, enemyHexes)
    if (distance < bestDistance) {
      best = hex
      bestDistance = distance
    }
  }
  return best
}

/**
 * 13.5a：死亡堆重建的落点选择（策略层唯一一处）
 *
 * 先用 `hexes[].load` 保留「不压出超堆叠」的轻载档（与驱动原先的 `sortByLoad` 同口径），
 * 再在同档内挑**离最前线 HQ 最近**的一格：重建出的兵力归队到最可能受攻的指挥部，
 * 而不是散在圆心圈的后缘。`rebuildHqHexes` 为空 / 无敌军事实时退回稳定格号序。
 */
export function pickDeadRebuildHex(
  rebuild: AiRebuildSnapshot,
  hqHexes: readonly AiHex[],
  enemyHexes: readonly AiHex[],
): AiHex | null {
  const hexes = rebuild.hexes ?? []
  if (hexes.length === 0) return rebuild.hex
  const minLoad = Math.min(...hexes.map((item) => item.load))
  const lightest = hexes.filter((item) => item.load === minLoad)
  const frontHq = frontmostHqHex(hqHexes, enemyHexes)
  const picked = lightest.slice().sort((a, b) => {
    if (frontHq !== null) {
      const distance = hexDistance(frontHq, a.hex) - hexDistance(frontHq, b.hex)
      if (distance !== 0) return distance
    }
    return compareHex(a.hex, b.hex)
  })[0]
  return picked?.hex ?? rebuild.hex
}

/** 批 1：B 重建 / 整编（13.5 / 13.9）—— 纯函数，供策略与训练候选共用同一份闸门 */
export function rebuildActionOf(snapshot: AiSnapshot): AiAction | null {
  const rebuild = snapshot.rein.rebuild
  if (rebuild === null) return null
  if (rebuild.consolidate !== null) return { kind: 'consolidate', ...rebuild.consolidate }
  /*
   * 13.5 的两条只读事实在这里当**闸门**用（不是再判一次规则）：
   * · `rebuildRow === ''` ⇒ 该枚没有可走的重建表行，驱动不必再试；
   * · `rebuildHqHexes` 为空 ⇒ 地面重建连圆心都没有（飞机走 13.5f 空军基地，不受此限）。
   * 两者都只在快照与提交之间可能变（例如 HQ 刚被摧毁 / 换模式），故策略层先挡一次。
   */
  if (rebuild.kind === 'airBox') {
    if (rebuild.rebuildRow !== 'Aircraft') return null
  } else {
    if (rebuild.rebuildRow === '' || rebuild.rebuildRow === 'Aircraft') return null
    if (snapshot.rebuildHqHexes.length === 0) return null
  }
  const hex =
    rebuild.kind === 'dead'
      ? pickDeadRebuildHex(rebuild, snapshot.rebuildHqHexes, snapshot.move.enemyHexes)
      : rebuild.hex
  if (rebuild.kind === 'dead' && hex === null) return null
  return { kind: 'rebuild', unitId: rebuild.unitId, mode: rebuild.kind, hex }
}

function decideRebuild(snapshot: AiSnapshot): AiAction | null {
  if (!snapshot.can.has('rein.rebuild')) return null
  return rebuildActionOf(snapshot)
}

/** 批 2：C 段支线（建造标记 → 换模式 → 铁路 → 装卸；都在逐格移动之前） */
function decideMoveBranches(snapshot: AiSnapshot): AiAction | null {
  // 已宣布的空军任务要先收尾（14.2f）；期间别插地面支线，避免撞互斥
  if (snapshot.air.inProgress) return null
  const branch = snapshot.branch
  // 专规 3.5：建造标记必须在**任何单位移动之前**使用
  if (branch.constructionMarker !== null)
    return { kind: 'constructionMarker', ...branch.constructionMarker }
  if (branch.modeSwitch !== null) return { kind: 'modeChangeTo', ...branch.modeSwitch }
  if (branch.railUnit !== null) {
    const { unitId, toHex } = branch.railUnit
    return { kind: 'railMove', unitId, toHex }
  }
  if (branch.railSp !== null) {
    const { dumpId, amount, toHex } = branch.railSp
    return { kind: 'railMoveSp', dumpId, amount, toHex }
  }
  if (branch.transport !== null) {
    const { pointId, mode, amount } = branch.transport
    return mode === 'load'
      ? { kind: 'transportLoad', pointId, amount }
      : { kind: 'transportUnload', pointId, amount }
  }
  return null
}

function decideBarrageSettlement(snapshot: AiSnapshot): AiAction | null {
  const state = snapshot.barrage.state
  if (state === null || state.step === 'done') return null
  /*
   * 炮击的 supply / dice 是**发起方**的动作；但 10.0a 的**列横移与战果**都由**目标席**作答
   * （联机 `teamBarrageActiveSeat` 同口径：shifts / outcome / done 归目标席），
   * 所以这两步必须按“谁控制目标方”判，而不是按“谁控制当前行动方”判。
   * 旧判据只看 `control.activeSide`：真人炮击、AI 守目标时 outcome 会被判成“玩家侧的动作”，
   * AI 返回 wait，交互永远停在 outcome（真机 smoke 已复现）；shifts 一步同病 ——
   * 目标席是 AI 时它一直 wait，窗口没人点 ⇒ 整局停在炮击（用户 2026-11-30 报障）。
   */
  if (state.step === 'shifts' || state.step === 'outcome') {
    if (!snapshot.control.defender)
      return waitForSide(
        snapshot.defenderSide,
        state.step === 'shifts' ? '确认炮击列横移（10.0a）' : '分配本次炮击战果（10.0a）',
      )
  } else if (!snapshot.control.activeSide) {
    return waitForSide(snapshot.activeSide, '结算本次炮击（10.0）')
  }
  switch (state.step) {
    case 'supply':
      if (
        state.kind === 'artillery' &&
        state.costT > 0 &&
        snapshot.barrage.supplyDumpIds.length === 0
      )
        return { kind: 'barrageCancel' }
      return { kind: 'barrageSupply', dumpId: snapshot.barrage.supplyDumpIds[0] ?? null }
    case 'shifts':
      return { kind: 'barrageShifts' }
    case 'dice':
      return { kind: 'barrageDice' }
    case 'outcome': {
      const losses: { unitId: string; steps: number }[] = []
      let remaining = snapshot.barrage.outcomeStepLosses
      for (const target of snapshot.barrage.lossTargets) {
        if (remaining <= 0) break
        const take = Math.min(remaining, target.steps)
        if (take <= 0) continue
        losses.push({ unitId: target.unitId, steps: take })
        remaining -= take
      }
      return { kind: 'barrageOutcome', losses }
    }
    default:
      return null
  }
}

function decideCombatSettlement(snapshot: AiSnapshot): AiAction | null {
  const state = snapshot.combat.state
  if (state === null || state.finished) return null
  const attacker = snapshot.activeSide
  const opponent = snapshot.defenderSide
  switch (state.step) {
    case 'combatSupply': {
      /*
       * 12.4 / 9.5b：付不付、从哪付由**该方自己**选（守方可拒付、改为半战斗值防御）。
       * 故 AI 只能答 `control` 归它的一侧；旧实现只看 `control.attacker` 就一票确认两侧，
       * PVE 里 AI 攻方会把人类守方的付款一并代答（自动扣/自动拒付），玩家再没有落点入口。
       *
       * 12.10a：图上取得不到所需 SP 时才可动用部队储备（`*StocksApplicable`）；守方同理，
       * 但**是否支付**仍由守方自己定 —— 本侧 AI 有储备时就付（少挨一半战斗值），没有就拒付。
       */
      const attackerAi = snapshot.control.attacker
      const defenderAi = snapshot.control.defender
      const attackerStocks = snapshot.combat.attackerStocksApplicable
      const defenderStocks = snapshot.combat.defenderStocksApplicable
      const attackerDump = snapshot.combat.attackerDumpIds[0] ?? null
      const defenderDump = snapshot.combat.defenderDumpIds[0] ?? null
      /** 12.4：图上付不出整笔又不能动储备 ⇒ 该方"根本不攻击" */
      const attackerCanPay = attackerDump !== null || attackerStocks
      // 双方都归 AI（自对打）：一次落两侧并推进，保持旧行为与步数
      if (attackerAi && defenderAi) {
        if (!attackerCanPay) return { kind: 'combatSkip' }
        return {
          kind: 'combatSupply',
          side: 'advance',
          attackerDumpId: attackerDump,
          defenderDumpId: defenderDump,
          attackerUsesInternalStocks: attackerStocks,
          defenderUsesInternalStocks: defenderStocks,
        }
      }
      // 攻方还没确认：AI 攻方先落攻方；攻方归玩家则停手
      if (!snapshot.combat.attackerSupplyConfirmed) {
        if (!attackerAi) return waitForSide(attacker, '选择战斗补给（9.5）')
        if (!attackerCanPay) return { kind: 'combatSkip' }
        return {
          kind: 'combatSupply',
          side: 'attacker',
          attackerDumpId: attackerDump,
          defenderDumpId: null,
          attackerUsesInternalStocks: attackerStocks,
        }
      }
      // 攻方已确认 ⇒ 守方归 AI 才落；归玩家则等玩家自己确认
      if (defenderAi && !snapshot.combat.defenderSupplyConfirmed) {
        return {
          kind: 'combatSupply',
          side: 'defender',
          attackerDumpId: null,
          defenderDumpId: defenderDump,
          defenderUsesInternalStocks: defenderStocks,
        }
      }
      if (!snapshot.combat.defenderSupplyConfirmed)
        return waitForSide(opponent, '选择战斗补给（9.5）')
      // 两侧都已确认 ⇒ 「进入行动值」是机械步骤（9.6），AI 可代点（不替任何一方做选择）
      return { kind: 'combatSupply', side: 'advance', attackerDumpId: null, defenderDumpId: null }
    }
    case 'declareAr':
      if (state.declaredAttackerArUnitId === undefined) {
        if (!snapshot.control.attacker) return waitForSide(attacker, '宣布攻方 AR（9.6）')
        return { kind: 'combatDeclareAr', side: 'attacker' }
      }
      if (!snapshot.control.defender) return waitForSide(opponent, '宣布守方 AR（9.6）')
      return { kind: 'combatDeclareAr', side: 'defender' }
    case 'declareTerrain':
    case 'surprise':
    case 'battleDice':
      // 纯自动结算（无输入、无选择）：不受控制权限制
      return { kind: 'combatAutoResolve' }
    case 'losses': {
      const requirement = snapshot.combat.requirement
      if (requirement === null) return null
      const owner = requirement.side === 'attacker' ? attacker : opponent
      if (!snapshot.control.requirement) return waitForSide(owner, '确认损失分配（9.11）')
      // 9.11a：AR 单位吃强制的第一点，可选损失丢给最弱的单位（保住装甲去打下一场突袭）
      const saver = snapshot.combat.lossPlan?.saverAllocation
      if (saver !== undefined && saver.length > 0)
        return { kind: 'combatLosses', allocation: saver }
      return { kind: 'combatLosses' }
    }
    case 'options': {
      const requirement = snapshot.combat.requirement
      if (requirement === null) return null
      const owner = requirement.side === 'attacker' ? attacker : opponent
      if (!snapshot.control.requirement) return waitForSide(owner, '选择战斗选项（9.10）')
      /*
       * 9.10a / 9.12：选项既可以是「退 N 格」，也可以是「吃 N 点损失」，还可以**任意混合**
       * （原文只要求选项总数被完全满足）。修前读的是 `retreatPlans`——那份计划要等选项落盘
       * 后才建，站在选项面板上恒为空 ⇒ 判定退化成常量「一律吃损失」。更糟的是当损失点数超过
       * 该方可用军力（9.11）时，「全吃」被引擎拒、又从不试「退 k + 吃 N-k」⇒ 卡在原地。
       * 现在按选项步的落点预演（`optionLadder`）与可用军力（`optionCapacity`）选切分：
       * 全员有安全落点就退满，退不满就退到能退的格数，其余吃损失。
       */
      /*
       * ★ 2026-12-03（用户口径「突袭成功后是强制推进的」）：
       * **攻方不要选撤退，能吃损失就吃**。
       *
       * 8.0 / 8.1f：突袭打赢必须进格（9.12g-D 强制推进），而「攻方在选项里撤退」会
       * **直接结束该单位本阶段移动**（8.1f）—— 实测这一手把整堆 5 枚的 `movementEnded`
       * 全置 true、`nextInteraction.finished=true`，于是"连突三格"在第一次突袭后就断了。
       * 修前 `chooseOptionSplit` 的首选是"全员安全 ⇒ 退得越多越好"，等于每突一次就自己封盘。
       * 攻方改为：先吃损失（9.11a 由 `saverAllocation` 把点数丢给最弱的一枚），
       * 只有损失点数超过可承受军力时才退到"刚好够"的格数。
       */
      if (requirement.side === 'attacker') {
        const capacity = Math.max(0, snapshot.combat.optionCapacity)
        return {
          kind: 'combatOptions',
          retreatHexes: Math.max(0, requirement.options - capacity),
          lossPoints: Math.min(requirement.options, capacity),
          ignoreOptions: false,
        }
      }
      const split = chooseOptionSplit({
        options: requirement.options,
        capacity: snapshot.combat.optionCapacity,
        ladder: snapshot.combat.optionLadder,
      })
      return {
        kind: 'combatOptions',
        retreatHexes: split.retreatHexes,
        lossPoints: split.lossPoints,
        ignoreOptions: false,
      }
    }
    case 'retreat': {
      const pending = snapshot.combat.retreatPlans.filter((plan) => plan.chosen === null)
      if (!snapshot.control.retreat) {
        const role = pending[0]?.role ?? 'defender'
        return waitForSide(role === 'attacker' ? attacker : opponent, '选择撤退落点（9.12）')
      }
      const paths: { unitId: string; path: readonly AiHex[] }[] = []
      const posture = aiScenarioPostureOf(snapshot.scenarioId)
      for (const plan of snapshot.combat.retreatPlans) {
        /*
         * 「敌军」按撤退方的角色取：守方撤退 ⇒ 攻方所在的邻格（`adjacentDefenderHexes`）；
         * 攻方撤退 ⇒ 守方那一格（`defenderHex`）。没有敌军事实时退回原排序（不编造目标）。
         */
        const enemyHexes =
          plan.role === 'defender'
            ? snapshot.combat.adjacentDefenderHexes
            : snapshot.combat.defenderHex === null
              ? []
              : [snapshot.combat.defenderHex]
        /*
         * 剧本姿态（用户 2026-11-23「教学剧本苏军撤退方向优先守城」）：只作用于**守方**；
         * 当前仅 Intro 带 anchor（维捷布斯克两格），其余剧本为空 ⇒ 与上一版行为一致。
         */
        const anchorHexes = plan.role === 'defender' ? (posture?.retreatAnchorHexes ?? []) : []
        const path =
          plan.chosen === null
            ? pickRetreatDestination(plan.destinations, enemyHexes, anchorHexes)
            : null
        if (path !== null) paths.push({ unitId: plan.unitId, path })
      }
      return { kind: 'combatRetreatPaths', paths }
    }
    case 'advance':
      if (!snapshot.control.attacker) return waitForSide(attacker, '选择进攻推进格（9.13）')
      return { kind: 'combatAdvance' }
    default:
      return null
  }
}

function decideBarrageStart(snapshot: AiSnapshot): AiAction | null {
  if (!snapshot.can.has('barrage.declare')) return null
  // 只有真正的**轰炸环节**才由「点地图」选目标（移动环节里的 air/ship 轰炸走另一条入口，基线不碰）
  if (!snapshot.segment.endsWith('.barrage')) return null
  if (snapshot.barrage.state !== null) return null
  // 快照里的合法参炸单位已按「格号 + 型号」稳定排序（见 driver），此处不再按 instanceId 重排
  const legalUnits = snapshot.barrage.choices
    .filter((choice) => !choice.disabled)
    .map((choice) => choice.unitId)
  if (legalUnits.length === 0) return null
  if (snapshot.barrage.enemyHexes.length === 0) return null

  const tried = new Set(snapshot.barrage.triedTargets)
  const target = snapshot.barrage.targetHex
  const untriedEnemies = snapshot.barrage.enemyHexes
    .slice()
    .sort(compareHex)
    .filter((hex) => !tried.has(hexKeyOf(hex)))
  if (target === null || tried.has(hexKeyOf(target))) {
    const next = untriedEnemies[0]
    return next === undefined ? null : { kind: 'barrageTarget', hex: next }
  }
  if (snapshot.barrage.selectedUnitIds.length === 0)
    return { kind: 'barrageToggleUnit', unitId: legalUnits[0]! }
  return { kind: 'barrageBegin' }
}

function decideCombatStart(snapshot: AiSnapshot): AiAction | null {
  if (!snapshot.can.has('combat.declare')) return null
  const tried = new Set(snapshot.combat.triedDefenderHexes)
  const untried = snapshot.combat.adjacentDefenderHexes
    .slice()
    .sort(compareHex)
    .filter((hex) => !tried.has(hexKeyOf(hex)))
  if (snapshot.combat.defenderHex !== null) {
    if (snapshot.combat.state !== null) return null
    if (tried.has(hexKeyOf(snapshot.combat.defenderHex))) return { kind: 'combatSkip' }
    if (snapshot.combat.attackerDumpIds.length === 0) return { kind: 'combatSkip' }
    return { kind: 'combatBegin' }
  }
  const next = untried[0]
  return next === undefined ? null : { kind: 'combatSelect', hex: next }
}

function decideSupply(snapshot: AiSnapshot): AiAction | null {
  if (snapshot.phase !== 'supply') return null
  const segment = snapshot.segment
  // 12.10e：恢复只在 D 段第一环
  if (segment === 'supply.recovery') {
    if (!snapshot.supply.planLoaded) return { kind: 'supplyPlan' }
    if (!snapshot.supply.recoverySettled) return { kind: 'supplyRecovery' }
    return null
  }
  // 12.6 / 12.8：喂养 + 断补损耗只在 D 段第二环（补给检定）
  if (segment !== 'supply.check') return null
  if (!snapshot.supply.planLoaded) return { kind: 'supplyPlan' }
  if (!snapshot.supply.feedingSettled) return { kind: 'supplyFeeding' }
  for (const duty of snapshot.supply.duties) {
    if (duty.applied) continue
    const key = duty.key
    if (!duty.rolled) return { kind: 'attritionRoll', key }
    const allocation: { unitId: string; steps: number }[] = []
    if (duty.needAllocation) {
      let remaining = duty.lossesKind === 'allSteps' ? Number.POSITIVE_INFINITY : duty.lossesSteps
      for (const unit of duty.units) {
        if (remaining <= 0) break
        const take = Math.min(remaining, unit.steps)
        if (take <= 0) continue
        allocation.push({ unitId: unit.id, steps: take })
        remaining -= take
      }
    }
    return { kind: 'attritionApply', key, allocation }
  }
  return null
}

/**
 * B3 基线策略：一次只给**一个**动作；优先级与任务书一致。
 *
 * 说明：本函数不做长链搜索、不预测合法性；任何「提交被拒」都由驱动记录后换下一个候选。
 *
 * B4：每个分支先按 `snapshot.control` 判**该决定归谁**——玩家控制的决定一律返回 `wait`，
 * 纯流程（锁定推进 / 空环节推进 / 自动结算）不受控制权限制。
 *
 * 档位（用户 2026-11-23「先简化一下别的剧本AI逻辑」）：
 * - `Intro`（教学/纯 PVE 剧本）＝ `full`，保留完整动作链（脚本教研过的那套）；
 * - 其余剧本＝ `baseline`，**只做机械动作**（作答、结算战斗、补给/损耗、初设、推进环节），
 *   不再自己发起移动/突袭/铁路/建造/空袭/弹幕/重建 ⇒ 不卡、也不会做出让人看不懂的"骚操作"。
 */
export function decideAiAction(snapshot: AiSnapshot): AiAction {
  const action = decideAiActionFull(snapshot)
  const profile = snapshot.aiProfile ?? aiProfileOf(snapshot.scenarioId)
  if (profile === 'full') return action
  return simplifyAiAction(snapshot, action)
}

/** 基线档允许的动作（其余战术动作一律降级为「推进环节」或「收束进行中的交互」） */
const AI_BASELINE_KINDS: ReadonlySet<string> = new Set([
  'answer',
  'advance',
  'preset',
  'setupPreset',
  'setupDraw',
  'setupConfirm',
  'setupShiftPlace',
  'specialConfirm',
  'overstackDestroy',
  'interceptAnswer',
  'arrivalRemovals',
  'arrivalPlace',
  'arrivalSkip',
  'supplyArrivalPick',
  'supplyArrivalGroup',
  'supplyArrivals',
  'supplyTrainGroup',
  'supplyTrainPlace',
  'combatSupply',
  'combatDeclareAr',
  'combatArUnit',
  'combatAutoResolve',
  'combatLosses',
  'combatLossTaker',
  'combatExtraLossTaker',
  'combatOptions',
  'combatRetreatPaths',
  'combatAdvance',
  'combatSkip',
  'supplyPlan',
  'supplyRecovery',
  'supplyFeeding',
  'attritionRoll',
  'attritionApply',
  /*
   * 行政链（A 整备 / B 重建整编）保留：这些不移动算子、不改变战线，
   * 但跨回合的整备/重建要真的走（否则 13.5、15.1 这些流程整段不到账）。
   */
  'refitBase',
  'rebuild',
  'consolidate',
])

/** 进行中的弹幕/空袭只需要把它走完（这类是"收束"，不是新决策） */
const AI_BASELINE_BARRAGE_STEPS: ReadonlySet<string> = new Set([
  'barrageSupply',
  'barrageShifts',
  'barrageDice',
  'barrageOutcome',
  'barrageCancel',
])

function simplifyAiAction(snapshot: AiSnapshot, action: AiAction): AiAction {
  if (action.kind === 'wait' || action.kind === 'none') return action
  if (AI_BASELINE_KINDS.has(action.kind)) return action
  // 已开始的移动必须收束（不移动也合法：结束本次移动），否则环节会卡在交互里
  if (snapshot.move.active) return { kind: 'moveFinish' }
  // 已在飞的空军任务同样要收束（驱动逐段推进），不能半途丢下
  if (snapshot.air.inProgress && action.kind === 'airMission') return action
  // 已在结算的弹幕走完剩余步骤；不再新发起
  if (snapshot.barrage.state !== null && AI_BASELINE_BARRAGE_STEPS.has(action.kind)) return action
  return { kind: 'advance' }
}

/** 完整档（Intro 专用）：原 B3 决策链原样保留 */
function decideAiActionFull(snapshot: AiSnapshot): AiAction {
  const profile = snapshot.aiProfile ?? aiProfileOf(snapshot.scenarioId)
  if (snapshot.terminated) return { kind: 'none' }

  // 1) 盘面提问：受控方才作答；否则明确告诉玩家在等什么
  if (snapshot.awaitingOptionIds.length > 0) {
    if (!snapshot.control.responder) {
      const responder = snapshot.awaitingResponder ?? snapshot.activeSide
      return waitForSide(responder, `作答：${snapshot.awaitingPrompt || '盘面提问'}`)
    }
    return { kind: 'answer', optionId: snapshot.awaitingOptionIds[0]! }
  }

  // 1b) 14.5：空袭的拦截应答归守方 —— PVE 下 AI 替守方应答（派己机或宣布不拦）
  if (snapshot.airInterception !== null) {
    if (!snapshot.airInterception.controlled) {
      return waitForSide(
        snapshot.airInterception.missionSide === 'axis' ? 'soviet' : 'axis',
        '拦截应答（14.5：不强制）',
      )
    }
    return { kind: 'interceptAnswer' }
  }

  // 会话停在回合准备（天气/先手判定）：workbench 仍挂着上一环节的旧闸门，只能交给推进
  if (snapshot.locked) return { kind: 'advance' }

  // 2) 未结算的战斗 / 轰炸 / 补给义务 → 先结清（各分支内部再按归属方判控制权）
  if (snapshot.specialPending) {
    if (!snapshot.control.activeSide) return waitForSide(snapshot.activeSide, '确认战斗专规（9.4）')
    return { kind: 'specialConfirm' }
  }
  const combatSettle = decideCombatSettlement(snapshot)
  if (combatSettle !== null) return combatSettle
  const barrageSettle = decideBarrageSettlement(snapshot)
  if (barrageSettle !== null) return barrageSettle

  // 3) 初设：预设 → 抽签（ch10/ch11）→ 确认/开局（两段式）
  if (snapshot.setup.active) {
    if (!snapshot.control.setup)
      return {
        kind: 'wait',
        reason: `等待玩家完成初设：还剩 ${String(snapshot.setupRemaining)} 枚待落位`,
      }
    // 分方游标仍在某一方：先落该方自由项与飞机（无自由项时这一调用只做「确认该方」）
    if (snapshot.setup.cursorActive) return { kind: 'setupPreset' }
    // 抽签后仍缺落点的西移编队（ch10）：按初设面板同一入口给一个候选
    const shift = snapshot.setup.shiftFormationIds[0]
    if (shift !== undefined) return { kind: 'setupShiftPlace', formationId: shift }
    if (snapshot.setup.drawVisible) return { kind: 'setupDraw' }
    return { kind: 'setupConfirm' }
  }

  // 正在移动 → 已经落子就直接结束；否则落第一子（玩家侧的移动 AI 不接手）
  if (snapshot.move.active) {
    if (!snapshot.control.activeSide)
      return waitForSide(snapshot.activeSide, '完成本次移动（4/5/7）')
    /*
     * 8.0：移动中先看能否突袭相邻敌格（突袭结算仍走后面的 combat 链）
     *
     * 2026-12-03：原先限定 `!hasStepped`（只在原地可突袭），与 8.1a/8.1b 不符，也让
     * 「推进贴上 → 连突三格」这条玩家取胜线路在 AI 侧不可表达。现在任何时候只要投影给出目标就突。
     *
     * 目标按**离胜利城市最近**挑（不是取投影里的第一个）：实测投影第一个常是 12.31 的苏军小队，
     * AI 就拐去打野，维捷布斯克两格没人碰。
     */
    const overrunTarget =
      snapshot.branch.overrunTargets.length === 0
        ? undefined
        : [...snapshot.branch.overrunTargets].sort((a, b) => {
            const cities =
              snapshot.activeSide === 'axis' ? axisVictoryCities() : sovietVictoryCities()
            const goals: AiHex[] = cities.flatMap((city) => [...city.hexes])
            /*
             * 先打**城门**：紧邻胜利城格的敌格（Intro 里就是 19.26 / 19.27 / 19.28 这一轴）。
             * 修前按"离城最近"排，实测先去啃 18.27 的 14 Tk（北钳野队），
             * 城门一格没动，回合末判负。
             */
            const isGate = (hex: AiHex): boolean =>
              goals.some((goal) => hexDistance(hex, goal) <= 1)
            const score = (hex: AiHex): number =>
              goals.length === 0 ? 0 : Math.min(...goals.map((goal) => hexDistance(hex, goal)))
            return Number(isGate(b)) - Number(isGate(a)) || score(a) - score(b) || compareHex(a, b)
          })[0]
    if (overrunTarget !== undefined) return { kind: 'overrun', hex: overrunTarget }
    if (snapshot.move.hasStepped) {
      // 13.3f：铁路修理单位刚走入非本方轨距格 ⇒ 先换轨，再结束本次移动
      if (snapshot.branch.gauge !== null) return { kind: 'gaugeConvert', ...snapshot.branch.gauge }
      return { kind: 'moveFinish' }
    }
    const target = pickMoveTarget(snapshot)
    return target === null ? { kind: 'moveFinish' } : { kind: 'moveClick', hex: target }
  }

  // B4：以下动作都属于**当前行动方**——玩家控制时停手；空环节仍按纯流程推进
  if (!snapshot.control.activeSide) {
    if (snapshot.advanceAvailable && snapshot.can.size === 0) return { kind: 'advance' }
    return waitForSide(snapshot.activeSide, '行动：本环节尚有可做动作')
  }

  // 5.7g：段末预备单位与环形工事同格 ⇒ 引擎必然拦住推进；按 5.7b 先释放（否则只能原地空转）
  //      放在 `baseline` 判定之前：简化档同样会被这道闸卡住（它也只是照常点推进）
  const release = decideReserveRelease(snapshot)
  if (release !== null) return release

  // 3.5) 批 1：A 整备 / B 到货落位 / 到货 SP / 补给列车 / 重建整编
  //      （各分支内部只看 `can` 里的闸门与既有投影；闸门不放行时自然落到后面的主链）
  const refit = decideRefit(snapshot)
  if (refit !== null) return refit
  const arrival = decideArrival(snapshot)
  if (arrival !== null) return arrival
  const reinSupply = decideReinSupply(snapshot)
  if (reinSupply !== null) return reinSupply
  const rebuild = decideRebuild(snapshot)
  if (rebuild !== null) return rebuild
  // 4.8a：超堆叠不解决就推进不了（13.6 到场豁免只覆盖增援段）；按默认取舍先压回限内
  if (snapshot.overstack.active) return { kind: 'overstackDestroy' }

  // 3.6) 批 2：C 段支线（建造标记 / 换模式 / 铁路 / 装卸；闸门不放行时自然落到后面的主链）
  const branch = decideMoveBranches(snapshot)
  if (branch !== null) return branch

  // 4) 空军任务（14.2f）：已宣布的推进收尾；否则在允许宣布的环节打一次低空扫射
  //    天气受限时引擎本就不放行 `air.mission`，这里不另设天气判据（按原文不飞）
  //    2026-11-20：任务归属**玩家**时 AI 不得代推（结算 / 损耗分配是攻方的操作）⇒ 交还玩家
  if (snapshot.air.inProgress && !snapshot.air.driveable) {
    return waitForSide(snapshot.air.missionSide ?? snapshot.activeSide, '推进空军任务（14.2f C→G）')
  }
  if (
    snapshot.air.inProgress ||
    (!snapshot.air.flownThisPhase &&
      snapshot.air.inMovementPhase &&
      snapshot.air.weatherNormal &&
      snapshot.can.has('air.mission') &&
      snapshot.air.target !== null &&
      snapshot.air.aircraftId !== null)
  )
    return {
      kind: 'airMission',
      target: snapshot.air.inProgress ? null : snapshot.air.target,
      aircraftId: snapshot.air.inProgress ? null : snapshot.air.aircraftId,
    }

  /*
   * 简化档（非 Intro）：机械动作（作答 / 初设 / 整备重建 / 到货 / 空袭收束 / 战斗结算 /
   * 补给损耗 / 推进）走完就停，不再自己发起预备、移动、炮击、战斗、空袭、弹幕。
   *
   * 放在这里而不是在出口处改写动作：出口改写要先把后面的候选全部算出来再丢掉，
   * 每步仍白扫一遍单位/敌格（用户 2026-11-23「还卡」）。规则判据一概不动，只是不主动做。
   */
  if (profile === 'baseline') {
    const supply = decideSupply(snapshot)
    if (supply !== null) return supply
    return snapshot.advanceAvailable ? { kind: 'advance' } : { kind: 'none' }
  }

  // 5) 预备 → 战斗（只在闸门放行的环节；每环节每单位只试一次）
  if (snapshot.can.has('move.modeChange')) {
    // 快照已按「格号 + 型号」稳定排序（instanceId 含时间戳，不能当先后判据）
    const unitId = snapshot.reserveUnitIds.find((id) => !snapshot.reserveTriedUnitIds.includes(id))
    if (unitId !== undefined) return { kind: 'modeChange', unitId }
  }

  // 5) 移动：优先**整堆开拔**（6.1），没有可整堆的再逐枚（每环节最多 4 个单位）
  if (snapshot.can.has('move.order') && snapshot.move.triedUnits.length < 4) {
    /*
     * 6.1：OCS 进攻方的核心是「装甲堆整体推进 + 连续突袭（8.0）」——整堆开拔后军力是单枚的
     * 三倍以上（教学剧本 5 枚 = 25 点 vs 单枚 8 点），且突袭的 3 MP 由全堆分摊。
     * 修前这里只逐枚开拔 ⇒ 内置 AI 永远打不出「贴上去再连突三格」这条线路。
     * 只在环节开头（`triedUnits` 为空）挑一次，避免每步重复换堆。
     */
    if (snapshot.move.triedUnits.length === 0) {
      /*
       * ★ 2026-12-03（用户口径）：**先判断"要不要换面"，再开拔**
       *
       * 「你还得让 AI 评估单位战斗模式的移动力不够，但是移动模式的移动力够的话也能靠移动模式去突袭」
       *
       * 判据（8.1a + 5.4，只做算术）：
       *   need = 到最近敌格的格数 + 3（一次突袭的里程）；
       *   若整堆 `maMin < need`（战斗面走不到）而 `maMinIfSwapped >= need`（移动面走得到）⇒ 换面。
       * 换面不耗 MP（5.4），所以这一手永远在开拔之前做；换过之后 `maMin` 与 `maMinIfSwapped`
       * 互换，条件自然不再成立，不会来回翻。
       *
       * 前提是该堆**已经加过油**（12.5a 未加油一步也走不了，此时两侧 MA 都是 0，无从比较）。
       */
      const stacksOf = snapshot.stacksOf ?? []
      /*
       * 目标格（5.0c）：还没被我方控制的胜利格。修前策略层完全没有"往哪打"的概念，
       * 实测它会把 12.Pz 从 3.25 拉去 11.32 打苏军小队（离维捷布斯克十六列），
       * 而 7.Pz 就在 14.24 干等着。所有排序一律先看"离目标还剩几格"，再看战斗力。
       */
      /*
       * 目标格：**最近的一座胜利城市**（5.0a 的城市组，按我方主攻堆到它的最小格距挑）
       *
       * 不能用 `mapFacts.controlMarkers`：那是"目标格 + 五城 + 两城"的**全图**胜利条件格，
       * 实测里面含 2.2 这种远西城市 ⇒ AI 把 3.25 的 12.Pz 当成"离目标只有两格"，
       * 整师往西开，而 14.24 的 7.Pz 干等着。城市组只有 5 组，挑最近的一组才对应
       * 「这一局该打哪座城」。
       */
      const cityGroups =
        snapshot.activeSide === 'axis' ? axisVictoryCities() : sovietVictoryCities()
      const ours = stacksOf.filter((stack) => stack.attack > 0)
      const groupScore = (group: (typeof cityGroups)[number]): number =>
        ours.length === 0
          ? 0
          : Math.min(
              ...ours.map((stack) =>
                Math.min(...group.hexes.map((hex) => hexDistance(stack.hex, hex))),
              ),
            )
      const targetCity = [...cityGroups].sort(
        (a, b) => groupScore(a) - groupScore(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
      )[0]
      const goals = (targetCity?.hexes ?? []).map((hex) => ({ col: hex.col, row: hex.row }))
      const goalDistance = (hex: AiHex): number =>
        goals.length === 0 ? 0 : Math.min(...goals.map((goal) => hexDistance(hex, goal)))
      /*
       * ★ 后面的取舍都按**具体这一组人**（`move.stacks` 里的候选组）算，不按整格：
       * 同格里既有"5 枚打击组"也有"7 枚连 Truck 全格堆"，整格口径会把 Truck 一起换面/开拔。
       */
      const roster = new Map((snapshot.units ?? []).map((unit) => [unit.id, unit]))
      const groupOf = (ids: readonly string[]) => {
        const members = ids
          .map((id) => roster.get(id))
          .filter((unit): unit is NonNullable<typeof unit> => unit !== undefined)
        const fighting = members.filter((unit) => unit.attackCapable && unit.ma > 0)
        const mpNow = (unit: (typeof members)[number]) =>
          unit.needsFuel && !unit.fuelled ? 0 : Math.max(0, unit.ma - unit.mpSpent)
        const mpSwapped = (unit: (typeof members)[number]) =>
          unit.needsFuel && !unit.fuelled ? 0 : Math.max(0, unit.maOtherFace - unit.mpSpent)
        return {
          hex: members[0]?.hex ?? { col: 0, row: 0 },
          units: members.length,
          attack: members.reduce((sum, unit) => sum + (unit.attackCapable ? unit.attack : 0), 0),
          unfuelled: members.filter((unit) => unit.needsFuel && !unit.fuelled).length,
          switchable: members.filter((unit) => unit.maOtherFace > 0).length,
          maMin: fighting.length === 0 ? 0 : Math.min(...fighting.map((unit) => unit.ma)),
          maMinIfSwapped:
            fighting.length === 0 ? 0 : Math.min(...fighting.map((unit) => unit.maOtherFace)),
          mpMin: fighting.length === 0 ? 0 : Math.min(...fighting.map(mpNow)),
          mpMinIfSwapped: fighting.length === 0 ? 0 : Math.min(...fighting.map(mpSwapped)),
        }
      }
      /*
       * ★ 先给**要主攻的那一堆**加油（12.5c-A 编队法 / 12.5c-B 指挥部法，一次付款覆盖整组）
       *
       * 「独立单位也可以，例如 5、6 个独立坦克单位也能靠 HQ 加油一起动」——判据只看这一堆
       * 里还有几枚未加油，不看它们属于哪个编队；付款方法由驱动按盘面可用性挑。
       */
      const fuelTarget = (snapshot.move.stacks ?? [])
        .filter((ids) => ids.length >= 2)
        .map((ids) => ({ ids, group: groupOf(ids) }))
        .filter((item) => item.group.unfuelled > 0 && item.group.attack > 0)
        .sort(
          (a, b) =>
            goalDistance(a.group.hex) - goalDistance(b.group.hex) ||
            b.group.attack - a.group.attack ||
            compareHex(a.group.hex, b.group.hex),
        )
        .find((item) => item.ids.some((id) => !snapshot.fuel.triedUnitIds.includes(id)))
      if (fuelTarget !== undefined && snapshot.can.has('supply.fuel')) {
        const lead = fuelTarget.ids.find((id) => snapshot.fuel.unfuelledUnitIds.includes(id))
        if (lead !== undefined) return { kind: 'fuelPay', unitId: lead }
      }
      const budgetOf = (hex: AiHex): number => {
        if (snapshot.move.enemyHexes.length === 0) return 3
        const nearest = Math.min(
          ...snapshot.move.enemyHexes.map((enemy) => hexDistance(hex, enemy)),
        )
        return nearest + 3
      }
      const swapCandidate = (snapshot.move.stacks ?? [])
        .filter((ids) => ids.length >= 2)
        .map((ids) => ({ ids, group: groupOf(ids) }))
        .filter(
          (item) =>
            item.group.unfuelled === 0 &&
            item.group.switchable === item.group.units &&
            item.ids.every((id) => !snapshot.move.triedUnits.includes(id)),
        )
        .sort(
          (a, b) =>
            goalDistance(a.group.hex) - goalDistance(b.group.hex) ||
            b.group.attack - a.group.attack ||
            compareHex(a.group.hex, b.group.hex),
        )
        .find((item) => {
          const need = budgetOf(item.group.hex)
          return item.group.maMin < need && item.group.maMinIfSwapped >= need
        })
      if (swapCandidate !== undefined) {
        return {
          kind: 'modeChangeTo',
          unitId: swapCandidate.ids[0]!,
          mode: 'move',
          unitIds: swapCandidate.ids,
        }
      }
      const eligible = (snapshot.move.stacks ?? []).filter(
        (ids) => ids.length >= 2 && ids.every((id) => !snapshot.move.triedUnits.includes(id)),
      )
      /*
       * 2026-12-03：用上 `snapshot.units` 的剩余 MP ——
       * 8.1a 要求宣布突袭时还剩 ≥3 MP，一堆人一起走却没油/没 MP 的堆走到邻格也只能干看着。
       * 故先挑"至少有一枚还剩 ≥3 MP"的堆；都没有再退回"还能动"的堆；旧夹具无 `units` 时原样取第一组。
       */
      const headroom = (ids: readonly string[]) => groupOf(ids).mpMin
      /*
       * 只把**能打**的堆当主攻（Truck / 炮兵单独成堆时不抢开拔位），
       * 三条依次放宽：① 有战斗力且凑得出 3 MP；② 有战斗力且还能动；③ 任意可整堆。
       */
      /*
       * 打击力按 `snapshot.units` 现算（不查 `stacksOf`）：`stacksOf` 是按格分的，
       * 同格的"5 枚打击组"在里面没有条目 —— 修前查不到就当 0，于是打击组永远排不到前面，
       * 整堆开拔又把 Truck（MA 45）带上，AI 一次蹿到整张地图另一头。
       */
      const attackOfIds = (ids: readonly string[]) =>
        ids.reduce((sum, id) => {
          const unit = roster.get(id)
          return sum + (unit !== undefined && unit.attackCapable ? unit.attack : 0)
        }, 0)
      const armed = eligible.filter((ids) => attackOfIds(ids) > 0)
      const near = (ids: readonly string[]) => {
        const hex = roster.get(ids[0]!)?.hex
        return hex === undefined ? 0 : goalDistance(hex)
      }
      /*
       * ★ 2026-12-03：**正在城门上的堆优先续突**（同一堆接着打下一格）
       *
       * 「突袭后继续用同一堆接着突」—— 修前这里只按"离目标近"排，18.27 突完就跳去开另一堆
       * （实测换到 13.31 的 12.Pz 往西戳野），城门那一轴再没人接着打。
       * 判据只看盘面：这堆此刻**贴着城门格**（紧邻胜利城格的敌格）且还剩 ≥3 MP（8.1a），
       * 即"下一步就能对城门宣突袭"。不依赖记忆，也不会让同一堆无限循环（MP 会被 3 点 3 点烧掉）。
       */
      const gateEnemies =
        (targetCity?.hexes ?? []).length === 0
          ? []
          : snapshot.move.enemyHexes.filter((enemy) =>
              (targetCity?.hexes ?? []).some((goal) => hexDistance(enemy, goal) <= 1),
            )
      const canStrikeGate = (ids: readonly string[]): boolean => {
        const hex = roster.get(ids[0]!)?.hex
        if (hex === undefined || headroom(ids) < 3) return false
        return gateEnemies.some((enemy) => hexDistance(hex, enemy) <= 1)
      }
      const ordered = [...armed].sort(
        (a, b) =>
          Number(canStrikeGate(b)) - Number(canStrikeGate(a)) ||
          near(a) - near(b) ||
          headroom(b) - headroom(a),
      )
      const stack =
        ordered.find((ids) => headroom(ids) >= 3) ??
        ordered.find((ids) => headroom(ids) > 0) ??
        eligible.find((ids) => headroom(ids) >= 3) ??
        eligible.find((ids) => headroom(ids) > 0) ??
        eligible[0]
      if (stack !== undefined) return { kind: 'moveBegin', unitId: stack[0]!, unitIds: stack }
    }
    const unitId = snapshot.move.candidates.find((id) => !snapshot.move.triedUnits.includes(id))
    if (unitId !== undefined) {
      /*
       * 12.5a：轮式 / 履带 MP 的战斗单位「未加油，不能消耗 MP」。
       * 修前 AI 从不付油 ⇒ 反应段释放出来的坦克师一枚也开拔不了（`moveBegin` 一律 12.5a 被拒），
       * 教学剧本的「释放 → 加油 → 突袭」整条反扑链在 PVE 里跑不出来（2026-11-24 实测）。
       * 只在**即将开拔的这枚**需要燃料时付 12.5c-C 的 1T；付不出（无图上来源 / 余额不足）
       * 由驱动记一次 12.5a，AI 换下一枚候选，不会空转。
       */
      if (
        snapshot.can.has('supply.fuel') &&
        snapshot.fuel.unfuelledUnitIds.includes(unitId) &&
        !snapshot.fuel.triedUnitIds.includes(unitId)
      )
        return { kind: 'fuelPay', unitId }
      return { kind: 'moveBegin', unitId }
    }
  }

  // 6) 炮击（有合法参炸单位时）
  const barrageStart = decideBarrageStart(snapshot)
  if (barrageStart !== null) return barrageStart

  // 7) 战斗（仅相邻、有补给时声明；失败由驱动记录并换下一格）
  const combatStart = decideCombatStart(snapshot)
  if (combatStart !== null) return combatStart

  // 8) 补给付款 / 喂养 / 损耗
  const supply = decideSupply(snapshot)
  if (supply !== null) return supply

  // 9) 推进
  if (snapshot.advanceAvailable) return { kind: 'advance' }

  return { kind: 'none' }
}
