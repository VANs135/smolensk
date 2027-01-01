import { defineStore } from 'pinia'
import { hasUnitMovementThisPhase } from '@/engine/rules/air-unit-movement'
import { pendingRetreatPlan } from '@/engine/rules/engagement-progress'
import { reinforcementSegmentOf } from '@/engine/rules/sop-segments'
import { SP_TO_T } from '@/engine/rules/supply'
import { holdingsToT } from '@/engine/rules/supply-interaction'
import { computed, ref, watch, type ComputedRef } from 'vue'

import type { HexRef, Side } from '@/data'
import { markers } from '@/data'
import {
  isInRandomEventPeriod,
  isSpecialReplAvailable,
  type CombatInteractionState,
  type CombatRole,
  type PanzerGroup,
} from '@/engine/rules'
import { useHotseatStore } from './hotseat'
import {
  useWorkbenchStore,
  type CombatRetreatSidePlan,
  type CombatRetreatUnitPlan,
} from './workbench'
import {
  needsFuelOf,
  hexLabel,
  isHqUnit,
  supplyStatusOf,
  type ActionKey,
  type ConsoleAirUnit,
  type ConsoleUnit,
} from './workbench-model'
import { useSetupStore } from './setup'
import { useContainersStore } from './containers'
import { useUiStore } from './ui'
import { pvpViewerLocked } from './pvp-gate'
import {
  hitHexToken,
  isFacilityToken,
  stackFanOrder,
  type MovementOverlay,
  type RemoteMoveTrail,
  type SupplyPickHint,
  type UnitToken,
  type ZocOverlay,
} from '@/render/token-layer'
import type { EdgeBandPiece } from '@/render/map-render'
import { constructionMarkerBadges } from '@/render/map-render'
import {
  defaultSelectionOf,
  hitStackFan,
  isNoncombatTokenLike,
  stackFanLayout,
  toggleSelection,
} from '@/render/stack-fan'
import {
  exertsZoc,
  projectsZoc,
  zocHexes,
  type ZocSource,
  type AirMissionKind,
} from '@/engine/rules'
import type { FuelMethod } from '@/engine/rules/fuel'
import type { GamePhase } from '@/engine/state-types'
import { participatesIn } from './workbench-model'
import {
  exclusiveSectionTitle,
  exposedSessionStep,
  planSessionSteps,
  type SessionStepFacts,
} from './session-steps'

/**
 * 地图视图编排（W7 C16：对局台的地图优先交互）
 *
 * ## 它解决什么
 *   「地图上画什么」与「点了地图做什么」原本散在两个视图里（`WorkbenchView` / `MapView`），
 *   现在收在一处，让**新对局台**与旧操作台共用同一份覆盖层与同一套点选规则：
 *   · **画什么**：算子令牌（地面按 4.9a 战雾裁剪；飞机只画本方）、可到达格、预览路径、
 *     可突袭目标（8.0/8.1）、撤退落点（9.12）、推进格（9.12g）、可付款补给站（12.1b）、
 *     补给覆盖（C8）、巡逻区（C9）；
 *   · **点什么**：`onHexClick` 按当前流程分派——已摊开的堆叠优先（就地展开，B3）、
 *     移动中点可突袭目标＝发起突袭（8.0）、
 *     撤退步点落点＝给当前单位定落点（9.12）、推进步点防御格＝推进（9.12g）、
 *     补给步点补给站＝声明付款来源（12.4）、已选飞机后点目标格＝宣布任务格（14.2f-B），
 *     其余一律交给操作台的既有 `clickHex`。
 *
 * ## 分层纪律
 *   本 store 只**编排**：一切规则结论来自 `engine/rules`（经 `workbench` 的派生），本层不重算；
 *   render 层只读它产出的 `MovementOverlay`（CODE_SPEC §2）。
 */

/** 令牌上的模式字母（与操作台旧画法一致；纯呈现） */
const MODE_LETTER: Record<string, string> = {
  combat: 'C',
  move: 'M',
  reserve: 'R',
  strat: 'S',
}

/** 地图小窗的状态（点某格后打开；内容由视图按格推出） */
/**
 * 小窗的两种**变体**（条 25；D2 修订：只读格号浮签已改为**悬停投影**，不再占小窗）
 *
 * · `content`：常规小窗（330px，含该格算子清单 / 飞机 / 各类动作）——有内容或正在办事时用它；
 * · `context`：右键多级菜单。
 *
 * 空格不再弹窗：格号由 `MapCanvas` 的悬停提示随指针浮现（空格回落成 `col.row`），离格即消失。
 */
export type MapPopupVariant = 'content' | 'context'

export type CounterBoxTarget = 'air' | 'northeast' | 'southeast'

type ContextPanel = 'air' | 'supply' | 'fort' | 'containers'
type ContextGroup =
  '模式改变' | '加油' | '射击' | '空军任务' | '运输' | '工程' | '编组' | '补给' | '空军'

interface CounterAction {
  key: string
  label: string
  rule: string
  /** `'unit'`＝点即执行，不开右栏面板（④ 的改模式 / 炮击 / 建造标记） */
  panel: ContextPanel | 'unit'
  only: string | null
  group: ContextGroup
  disabledReason: string | null
  /**
   * 2026-12-05（用户："专规规定的工程标记入口没了"）：
   *  置灰时**仍然列出来**（菜单里显示禁用态 + 原因），而不是整项消失。
   *  只用于"此刻做不了、但玩家必须知道有这条路"的规则动作（现为专规 3.5 的两枚建造标记）。
   */
  alwaysListed?: boolean
}

/**
 * 图外盒贴图的右键菜单项（用户 2026-11-18）
 *
 * 与地图算子菜单同源：能做的才出现（不在本环节 / 该单位此刻做不了的整项不摆）。
 * 条款号只进 `?`（组件里用 `RuleTip`），标签本身不夹规则号。
 */
export interface BoxUnitAction {
  key: string
  label: string
  rule: string
}

export interface MapPopupState {
  hex: HexRef
  /** 锚点（视口内 CSS 像素） */
  x: number
  y: number
  /** 变体（条 25；缺省 `content`，与既有调用一致） */
  variant: MapPopupVariant
  /**
   * 用户 2026-11-18：**飞机堆叠窗**
   *
   * 点空军基地 / 整备段点格 / 该格只有飞机时，窗口只摆该基地的飞机（地面栏不重复列），
   * 飞机 chip 可选中、可右键；整备按钮仍按 15.1 的既有流程长在同一张窗里。
   */
  airFocus?: boolean
}

/** 小窗里「这一格有什么」的清单（地面 + 本方飞机；按战雾纪律裁剪） */
export interface MapPopupContent {
  hex: HexRef
  /** 地面清单列战斗单位（含补员）、编内卡车和独立运输点。设施另列。 */
  units: UnitToken[]
  /** 堆叠栏里**可点选**的 id（本方；敌方令牌是 4.9a 的目标，照列但不可选） */
  selectableIds: readonly string[]
  /** 该格的本方飞机（飞机只画/只列本方，避免泄露对手空军布置） */
  airUnits: ConsoleAirUnit[]
  /** 该格是否还有未显示的内容（4.9a：不透露枚数） */
  hidden: boolean
  /**
   * 批 A 切片 3②：该格**本环节可行动**的己方算子 id（用户口径 9.17⑤：
   * 「框内只列**该环节能行动**的单位（例：战斗环节只列"没攻击过的可攻击战斗单位"）」）
   *
   * 判据＝操作台的 `participatingUnitIds`（由 B7 的 `participatesIn` + 9.1c 的攻击账本推出），
   * 本处不做第二份规则判断。敌方算子**不在此列**——它们是 4.9a 的"目标"，照旧列出。
   */
  actionableOwnIds: readonly string[]
  /** 被过滤掉的己方算子（如实交代"还有几枚现在动不了、为什么"，不给玩家"我的兵去哪了"的错觉） */
  blockedOwn: readonly { id: string; label: string; rule: string; reason: string }[]
}

/** **唯一会话框**的会话种类（B4；后续批次会加空军 / 补给 / 初设决策 / 盒内动作） */
export type MapSessionKind =
  | 'move'
  | 'combat'
  | 'barrage'
  | 'air'
  | 'ops'
  | 'supply'
  | 'reinforce'
  | 'breakout'
  | 'containers'
  | 'exclusive'
  | 'unit'
  | 'fuel'

/**
 * 三操作统一流程（2026-11-10 规格）：右键敌方目标可发起的三个操作
 *
 * 判据各自独立（炮击 10.1a/10.1b、轰炸 10.2b、低空扫射 14.7d/10.0b），**不合并**。
 */
export type OpsFlowKind = 'barrage' | 'bombing' | 'hipShoot'

/** 统一流程的会话态：1＝选单位，2＝分叉步（炮击＝补给 / 空军＝空战防空），3＝炮击受损单位选择，4＝已结算 */
export interface OpsFlowState {
  kind: OpsFlowKind
  targetHex: HexRef
  step: 1 | 2 | 3 | 4
  /** C4：第 4 步「已结算」就地展示的结果行（掷骰 / 最终列 / DG 或损失 / 扣 T） */
  result?: string
}

/**
 * 专规会话按节拆窗时的节标识（与 `ExclusiveRulesPanel` 的 `section-scope` 同名）
 *
 * 用户 2026-11-09「一个框不能装多件事」：一节一件，逐件推进。
 */
export type ExclusiveSessionSection = 'panzer' | 'security' | 'hedgehog' | 'marker'

/**
 * 会话的**关闭语义**（P3 / UI3，方案 §5 `closePolicy`）
 *
 * - `cancel`：真的中止本次操作（落到引擎/操作台的 `cancelXxx`）；
 * - `collapse`：本次操作没有状态机可回滚，只是把这张会话收起（记在环节键上）；
 * - `refused`：域已提交/待结算 ⇒ **不能关**，界面只读显示原因。
 */
export type MapSessionClosePolicy = 'cancel' | 'collapse' | 'refused'

/** 会话的基础内容（不含显示身份与关闭语义；由 `session` 统一补齐） */
export interface MapSessionBase {
  kind: MapSessionKind
  /** 标题（含格号，便于玩家确认打的是哪一格） */
  title: string
  /** 标题后的次级环节名（v32 sheet：主标题「增援阶段」+ 灰字「当日援军」） */
  subtitle?: string
  /** 规则出处（标题栏上的标签；不给则不显示——按「条款号进 ?」纪律，盒内动作窗不放规则号） */
  rule?: string
  /** 面板宽度（CSS 值；不给就用组件默认） */
  width?: string
}

/**
 * 当前该在地图上挂载的那**一个**会话框（B4，方案 §4.3）
 *
 * 视图只认这一个对象：标题、规则号、宽度全在这里定，视图不再各自 `v-if` 一堆面板
 * ——「同一时刻只挂载一个」因此是**结构保证**，而不是靠各处自觉。
 */
export interface MapSession extends MapSessionBase {
  /**
   * 会话的**显示身份**（P3 / UI3）：`${kind}#${nonce}`
   *
   * 同一种会话关掉重开即递增、换 kind 必变；同一会话内无关重绘不变。
   * 只用于组件身份（草稿/滚动/锚点不串会话），**不进存档、不改领域身份**。
   */
  sessionId: string
  /** 关闭语义（由既有 store 事实推出） */
  closePolicy: MapSessionClosePolicy
  /** 仅 `refused` 时给出原因（与领域拒绝文案同源） */
  closeBlockedReason?: string
}

/**
 * 9.x 战斗中段：当前结算步该强调哪一侧
 *
 * `null` ＝ 双方并列（9.2 补给 / 9.8 奇袭 / 9.9 掷骰 —— 这一步没有"只轮到一方"的决策）。
 * 判据与 `CombatPanel` 同源：损失 / 选项看 `resolution.stage` 前缀，其余按步骤本身。
 */
function combatEmphasisOf(state: CombatInteractionState): 'attacker' | 'defender' | null {
  switch (state.step) {
    case 'declareAr':
      return state.declaredAttackerArUnitId === undefined ? 'attacker' : 'defender'
    case 'declareTerrain':
      return 'defender'
    // 9.10b：攻方先结算完，守方再决定 —— 强调侧就是当前正在填损失/选项的那一方
    case 'losses':
    case 'options':
      return state.resolution.stage.startsWith('attacker') ? 'attacker' : 'defender'
    // 9.10b：攻方选项里的撤退先收（attackerRetreat），守方撤退在守方选项之后
    case 'retreat':
      return state.resolution.stage === 'attackerRetreat' ? 'attacker' : 'defender'
    // 9.12g：攻方推进
    case 'advance':
      return 'attacker'
    default:
      return null
  }
}

export const useMapViewStore = defineStore('mapView', () => {
  const workbench = useWorkbenchStore()
  const hotseat = useHotseatStore()
  const setup = useSetupStore()
  /** 战斗收束的结束提示（会话框自动卸载，不留"我已结算完"的空窗） */
  const ui = useUiStore()
  /** B17a-2：盒卡展开与否决定"盒内动作"会话是否出现（方案 §4.7） */
  const containers = useContainersStore()

  /** 4.5：是否铺出 ZOC 覆盖层（默认关：它面积大，会让地图变吵） */
  const zocLayerVisible = ref(false)

  /**
   * 4.5：ZOC 覆盖层（由**已过战雾裁剪的令牌**反查算子的规则事实）
   *
   * 逐方各调一次引擎的 `zocHexes`（唯一实现）：它内部按 `projectsZoc` 只收
   * **可攻击 + 战斗模式 + 有追溯补给**的单位（4.5），且只收图内的六邻格。
   *
   * `inCombatMode` 取引擎的 `exertsZoc`（模式矩阵的唯一裁定处），**不由本处复述**模式优先级。
   */
  function zocLayerFromTokens(tokens: readonly UnitToken[]): ZocOverlay {
    const visibleIds = new Set(tokens.map((token) => token.id))
    const sources: ZocSource[] = workbench.units
      // 数据源＝地图实际画出的那一份 ⇒ ZOC 图层不可能泄露战雾之外的信息
      .filter((unit) => visibleIds.has(unit.instanceId))
      .map((unit) => ({
        hex: unit.hex,
        side: unit.side,
        attackCapable: unit.attackCapable,
        inCombatMode: exertsZoc(unit.mode),
        // 4.5：判据是**未被标记断补**（与 `supplyStatusOf` 同源；12.8e 续命当回合不算断补）
        hasTraceSupply: !supplyStatusOf(unit, workbench.turn).marked,
      }))
    return {
      friendly: zocHexes(sources, hotseat.viewerSide),
      enemy: zocHexes(sources, hotseat.opponentSide),
    }
  }

  /* ────────────────────────────── 画什么 ────────────────────────────── */

  /**
   * 档2性能：战雾裁剪的敌方 wrapper 也按 token 缓存
   *
   * 轴方视角下苏军单位是敌方，`fogVisibleTokens` 每换一格都会为每一枚可见敌牌展开新对象；
   * token 本身由 `groundTokenBase` 稳定复用，故 wrapper 亦可按原 token 复用。
   */
  const fogTokenCache = new WeakMap<UnitToken, UnitToken>()

  /**
   * W7 C13（4.9a）：把算子令牌按战雾纪律裁剪
   *
   * 敌方只保留现有投影准许的公开令牌，并清除内部行动状态。
   */
  function fogVisibleTokens(tokens: readonly UnitToken[]): UnitToken[] {
    if (hotseat.fogDisabled) return [...tokens]
    const visible: UnitToken[] = []
    const allowedByHex = new Map<string, readonly string[]>()
    for (const token of tokens) {
      if (token.side === hotseat.viewerSide) {
        visible.push(token)
        continue
      }
      const key = hexLabel(token.hex)
      let allowed = allowedByHex.get(key)
      if (allowed === undefined) {
        allowed = hotseat.visibleUnitIdsInHex(token.hex)
        allowedByHex.set(key, allowed)
      }
      if (!allowed.includes(token.id)) continue
      let hidden = fogTokenCache.get(token)
      if (hidden === undefined) {
        hidden = {
          ...token,
          hiddenStack: true,
          selected: false,
          ended: false,
          awaitingFuel: false,
          fuelled: false,
        }
        fogTokenCache.set(token, hidden)
      }
      visible.push(hidden)
    }
    return visible
  }

  /** 地面算子 → 令牌 */
  /** 本环节可参与的算子 id 集合（O(1) 查询；唯一来源是 workbench 的 participatingUnitIds） */
  const participatingIds = computed(() => new Set(workbench.participatingUnitIds))

  /** 账本已经投影成补给站令牌的「方:格」——地面令牌不再重复画同格 SP 算子 */
  const spDumpHexes = computed(() => {
    const keys = new Set<string>()
    for (const dump of workbench.spDumps) {
      if (dump.side !== hotseat.viewerSide) continue
      /*
       * ★ 用户 2026-11-15（实机试玩第 3 项）：账本即使归零（0 SP / 0 T）也覆盖该格。
       *   否则空站会把初设时落下的那枚 SP 计数算子重新露出来，贴图停在旧面额（旧值复辟）；
       *   账本在同格存在 ⇒ 该格一律以账本为准（空的就什么都不画）。
       */
      keys.add(`${dump.side}:${dump.hex.col},${dump.hex.row}`)
    }
    return keys
  })

  /**
   * 9.12g-D：当前是否停在「战后推进」结算步。
   *
   * 这一小段由 D 段自述（9.12g-D「由拥有者玩家选择哪些攻击单位进行推进」），
   * 故地图点击与选中环都要以它为准，而不是继续沿用 9.1 的选攻方口径。
   */
  function isAdvancingNow(): boolean {
    const state = workbench.combatState
    return state !== null && state.finished !== true && state.step === 'advance'
  }

  /**
   * 档2性能：地面令牌的**单位级缓存**
   *
   * 换一格时 `overlay.tokens` 会重建，原实现为 284 枚令牌各拼一遍 `tip`/`projectsZoc`，
   * 单步约 22 ms；且每个对象都是新的 ⇒ 视图层 284 个令牌组件全部重绘。
   * 这里把只随单位/回合变化的字段做成按单位的 computed：未动过的单位命中缓存、对象引用不变，
   * 视图可跳过；选中环/战斗角色/灰显这类**随交互变**的字段仍在外层按当前状态补，
   * 不动 `moveInteraction`/`stackSelection` 等高频引用，避免一换格就把全部令牌打回重算。
   */
  const groundTokenBaseCache = new WeakMap<ConsoleUnit, ComputedRef<UnitToken>>()
  /**
   * 选中环/战斗角色/灰显的 wrapper 也按单位缓存：对方视角下本方算子整批 `disabled`，
   * 若每次求值都重新展开，仍会把整批 token 换成新对象，视图照旧全量重绘。
   */
  const groundTokenDynamicCache = new WeakMap<
    ConsoleUnit,
    {
      base: UnitToken
      selected: boolean
      role: 'attacker' | 'defender' | null
      disabled: boolean
      combatEmphasis: boolean
      teamRing: UnitToken['teamRing']
      token: UnitToken
    }
  >()

  function groundTokenBase(unit: ConsoleUnit): UnitToken {
    const viewer = hotseat.viewerSide
    const oos = supplyStatusOf(unit, workbench.turn).marked
    const mode = MODE_LETTER[unit.mode.mode] ?? '?'
    /*
     * 2026-11-10（用户队列 #4）：悬停浮现全称与关键信息；角标只印 `A-AR-MA`。
     * 12.6 的「实时线与标记不一致」行**不再烘进 tip**（2026-11-26 卡顿），
     * 由 `supplyLineHintAt(hex)` 在悬停那一格现算；这里只留不读补给图的即时项。
     */
    const tip = [
      unit.name,
      `A ${unit.raw.attack} / AR ${unit.raw.ar} / MA ${unit.raw.ma}`,
      `${unit.side === 'axis' ? '轴心' : '苏联'} · ${mode}`,
      unit.mode.dg ? 'DG' : null,
      oos ? '断补' : null,
      unit.movementEnded ? '本回合移动已结束' : null,
    ]
      .filter((part): part is string => part !== null)
      .join('｜')
    return {
      id: unit.instanceId,
      hex: unit.hex,
      side: unit.side,
      combat: unit.isCombat,
      projectsZoc: projectsZoc({
        hex: unit.hex,
        side: unit.side,
        attackCapable: unit.attackCapable,
        inCombatMode: exertsZoc(unit.mode),
        hasTraceSupply: !oos,
      }),
      unitId: unit.unitId,
      face: unit.mode.orientation,
      images: unit.images,
      noncombatKind: unit.noncombatKind ?? null,
      replKind: unit.replKind ?? null,
      spPoints: unit.noncombatSp,
      noncombatLevel: unit.noncombatLevel,
      loadedSpT: unit.loadedSpT,
      carriedSp:
        unit.side === viewer && unit.noncombatKind === 'transport_point' && unit.loadedSpT > 0
          ? unit.loadedSpT / SP_TO_T
          : null,
      label: `${unit.raw.attack}-${unit.raw.ar}-${unit.raw.ma}`,
      name: unit.name,
      tip,
      selected: false,
      combatRole: null,
      combatEmphasis: false,
      disabled: false,
      ended: unit.movementEnded,
      modeLetter: mode,
      dg: unit.mode.dg,
      awaitingFuel: needsFuelOf(unit) && !unit.fuelled,
      fuelled: unit.fuelled,
      exploit: unit.mode.exploit === true,
      strat: unit.mode.mode === 'strat',
      outOfSupply: oos,
      stepsLost:
        unit.side === viewer && unit.printedSteps > 1
          ? Math.max(0, unit.printedSteps - unit.steps)
          : 0,
      hq: unit.side === hotseat.viewerSide && isHqUnit(unit),
    }
  }

  function groundTokenBaseOf(unit: ConsoleUnit): UnitToken {
    let view = groundTokenBaseCache.get(unit)
    if (view === undefined) {
      view = computed(() => groundTokenBase(unit))
      groundTokenBaseCache.set(unit, view)
    }
    return view.value
  }

  /** 2v2：本方算子的席位环；未激活团队模式、无归属或看敌方时不给。 */
  function teamRingOf(unit: ConsoleUnit, viewer: Side): UnitToken['teamRing'] {
    if (!workbench.teamModeActive || unit.side !== viewer) return null
    const seat = workbench.teamUnitSeat(unit.instanceId)
    if (seat === null) return null
    if (workbench.teamFrozenUnitIds.includes(unit.instanceId)) return 'frozen'
    const target = workbench.teamSeatAtHex(unit.side, unit.hex)
    if (target !== null && target !== seat) return 'transfer'
    return seat === 'axis-hoth' || seat === 'soviet-western' ? 'north' : 'south'
  }

  function groundTokens(): UnitToken[] {
    const movingIds = workbench.moveInteraction?.unitIds ?? []
    /*
     * 9.x 战斗中段：只给**本方**参战枚标角色（4.9b：敌方只公开数值、不展示具体算子）。
     * 参与集取自战斗构成（9.1 锁定），同格未参战的那几枚不在此列 ⇒ 不冒充参战。
     */
    const combatNow = workbench.combatState
    const emphasis =
      combatNow === null || combatNow.finished === true ? null : combatEmphasisOf(combatNow)
    /*
     * 9.12g-D 战后推进（用户 2026-11-23 第 7 批）：选中环要**逐枚**区分。
     * 修前这一步的 `selected` 仍旧来自堆叠选择 ⇒ 攻方整格全被圈上，玩家分不出"哪几枚真的会推进"。
     * 推进步的选中环以 `combatInputs.advanceUnitIds` 为唯一口径（点哪一枚就圈哪一枚）。
     */
    const advancing = isAdvancingNow()
    const advanceIds = advancing ? workbench.combatInputs.advanceUnitIds : []
    const viewer = hotseat.viewerSide
    const participating = participatingIds.value
    const stackIds = stackSelection.value
    return (
      workbench.units
        /*
         * ★ 用户 2026-11-10：**同格 SP 不再画两枚**。
         *   盘面上的 SP 计数算子（`noncombatKind === 'sp'`）与补给账本（`spDumpTokens`）是同一件事；
         *   两者同时投影 ⇒ 同格一亮一灰两枚（灰的那枚是本环节"不参与"的被禁态）。
         *   账本已覆盖的格（同方有正点数 dump）交给 `spDumpTokens` 画（同格多枚也已在那边合并）；
         *   没有账本的 SP 算子照旧画，避免"去重把算子去没了"。
         */
        .filter(
          (unit) =>
            unit.noncombatKind !== 'sp' ||
            !spDumpHexes.value.has(`${unit.side}:${unit.hex.col},${unit.hex.row}`),
        )
        .map((unit: ConsoleUnit) => {
          const base = groundTokenBaseOf(unit)
          // 参与角色：只认"本方 ∧ 在构成里"；同格未参战者恒 null
          const role: 'attacker' | 'defender' | null =
            combatNow === null || unit.side !== viewer
              ? null
              : combatNow.composition.attackerIds.includes(unit.instanceId)
                ? 'attacker'
                : combatNow.composition.defenderIds.includes(unit.instanceId)
                  ? 'defender'
                  : null
          const selected =
            unit.side === viewer &&
            (advancing
              ? advanceIds.includes(unit.instanceId)
              : movingIds.includes(unit.instanceId) || stackIds.includes(unit.instanceId))
          const disabled = unit.side === viewer && !participating.has(unit.instanceId)
          const combatEmphasis = role !== null && role === emphasis
          const teamRing = teamRingOf(unit, viewer)
          /*
           * 高频换格只改「选中环 / 战斗角色 / 灰显 / 2v2 席位环」四项；其余字段由 base 缓存。
           * 四项都没变时直接复用同一对象 ⇒ 视图层不会把 284 枚令牌全部重绘。
           */
          if (!selected && role === null && !disabled && teamRing === null) return base
          const previous = groundTokenDynamicCache.get(unit)
          if (
            previous !== undefined &&
            previous.base === base &&
            previous.selected === selected &&
            previous.role === role &&
            previous.disabled === disabled &&
            previous.combatEmphasis === combatEmphasis &&
            previous.teamRing === teamRing
          )
            return previous.token
          const token = {
            ...base,
            selected,
            combatRole: role,
            combatEmphasis,
            disabled,
            teamRing,
          }
          groundTokenDynamicCache.set(unit, {
            base,
            selected,
            role,
            disabled,
            combatEmphasis,
            teamRing,
            token,
          })
          return token
        })
    )
  }

  /** 14.1a / 4.9a：只取图上飞机，与地面令牌共用可见性投影。 */
  function airTokens(): UnitToken[] {
    const picked = workbench.airMissionAirIds
    /*
     * 专规 1.4a：驻在**图外空军盒**的飞机不在图上任何一格 —— 它们只在盒卡里出现。
     * 修前这里取 `ownAirUnits`（含盒成员），盒内飞机仍被画在它原来的基地格上
     * （看着像"盒里一份、图上还有一份"）。
     */
    return workbench.onMapAirUnits.map((air: ConsoleAirUnit) => ({
      id: air.instanceId,
      hex: air.hex,
      side: air.side,
      // 飞机图同样按机型取（空军专表 images；正面即主面）
      unitId: air.aircraftId,
      face: 'combat' as const,
      images: air.images,
      label: air.aircraftType,
      // 2026-11-10：悬停浮现全称与关键信息（机型 / 航程 / 出勤状态）
      tip: [
        air.name,
        air.aircraftType,
        `航程 ${air.rangeHexes}`,
        air.airStatus === 'active' ? 'Active' : 'Inactive',
      ].join('｜'),
      air: true,
      setupAir: !setup.finished && air.side === setup.setupSideCursor,
      selected: picked.includes(air.instanceId),
      ended: air.airStatus !== 'active',
      modeLetter: air.airStatus === 'active' ? 'A' : 'I',
      dg: false,
      awaitingFuel: false,
      fuelled: false,
    }))
  }

  /**
   * 12.3a/b：把一组来源账本压成**按格合并**的提示（同格多枚补给站合并显示 SP/T 之和）
   *
   * 建造 / 工事 / 加油共用这一份形状；点击仍按格找账本条目（同格取第一座，与整备一致）。
   */
  function paySourceHints(
    dumps: readonly { id: string; hex: HexRef; sp: number; t: number }[],
    selectedId: string | null,
  ): readonly SupplyPickHint[] {
    const byHex = new Map<string, { hex: HexRef; sp: number; t: number; selected: boolean }>()
    for (const dump of dumps) {
      const key = `${dump.hex.col}.${dump.hex.row}`
      const current = byHex.get(key)
      if (current === undefined) {
        byHex.set(key, {
          hex: { ...dump.hex },
          sp: dump.sp,
          t: dump.t,
          selected: dump.id === selectedId,
        })
      } else {
        current.sp += dump.sp
        current.t += dump.t
        current.selected = current.selected || dump.id === selectedId
      }
    }
    return [...byHex.values()].map((item) => ({
      hex: item.hex,
      label: `${item.sp} SP + ${item.t} T`,
      selected: item.selected,
    }))
  }

  /** 15.3 / 15.2A：建造付款站候选（只在「点地图选站」模式铺出） */
  const constructionPayHints = computed<readonly SupplyPickHint[]>(() =>
    workbench.constructionPayPick
      ? paySourceHints(workbench.constructionPayDumps, workbench.constructionInputs.payDumpId)
      : [],
  )

  /** 16.0b：工事付款站候选（只在「点地图选站」模式铺出） */
  const hedgehogPayHints = computed<readonly SupplyPickHint[]>(() =>
    workbench.hedgehogPayPick
      ? paySourceHints(workbench.hedgehogPayDumps, workbench.hedgehogInputs.payDumpId)
      : [],
  )

  /** 12.5c：加油付款站候选（加油窗开着且尚未付款时铺出） */
  const fuelPayHints = computed<readonly SupplyPickHint[]>(() => {
    const subject = workbench.units.find((unit) => unit.instanceId === workbench.fuelSubjectId)
    if (subject === undefined || subject.fuelled) return []
    return paySourceHints(workbench.fuelDumpChoices, workbench.fuelDumpId)
  })

  /**
   * 15.1 整备付款候选（金黄方框）
   *
   * 只在「正在整备某个基地」时铺出：数据来自 `workbench.refitPayDumps`（引擎已按 12.3 判过
   * 「该基地能拖取到哪些补给站」）。用户口径：吃补给与其它方式一致 —— 点地图上高亮的补给。
   */
  const refitPayHints = computed<readonly SupplyPickHint[]>(() => {
    // 用户 2026-11-12：只有点了「确认整备」进入付款步，才在地图上高亮补给站
    if (workbench.refitBase === null || workbench.refitStage !== 'pay') return []
    return workbench.refitPayDumps.map((dump) => ({
      hex: { ...dump.hex },
      label: `${dump.sp} SP + ${dump.t} T`,
      selected: workbench.airInputs.refitDumpId === dump.id,
      affordable: holdingsToT({ sp: dump.sp, t: dump.t }) >= workbench.refitPayNeedT,
    }))
  })

  /**
   * 统一「可选补给源」候选（用户 2026-11-16 报告 #2）
   *
   * 整备 / 加油 / 攻击 / 炮击 / 建造 / 工事 / 12.3 选源**共用这一份**：金黄实心方框 ＋ 角标，
   * `affordable === false` ＝ 本次付不出（虚线空框）。绘制层同格折成一条 ⇒ 同屏只保留一套视觉，
   * 这些操作不再各自往 `mapHighlightHexes` 铺一圈。
   */
  const supplyPayHints = computed<readonly SupplyPickHint[]>(() => {
    const holdingsOf = (dumpId: string): number => {
      const dump = workbench.allSpDumps.find((entry) => entry.id === dumpId)
      return dump === undefined ? Number.POSITIVE_INFINITY : holdingsToT({ sp: dump.sp, t: dump.t })
    }
    /** 同格多份持仓合计（12.1a：SP 与 T 可折算相加） */
    const holdingsAt = (hex: HexRef): number =>
      workbench.allSpDumps
        .filter(
          (dump) =>
            dump.side === workbench.activeSide &&
            dump.hex.col === hex.col &&
            dump.hex.row === hex.row,
        )
        .reduce((sum, dump) => sum + holdingsToT({ sp: dump.sp, t: dump.t }), 0)

    const out: SupplyPickHint[] = []
    // 12.4 战斗：攻/守各一座站，需求 T 由 store 统一给
    for (const item of combatSourceDumps.value) {
      const need =
        item.side === 'attacker'
          ? workbench.combatSupplyNeedT.attacker
          : workbench.combatSupplyNeedT.defender
      out.push({
        hex: item.hex,
        label: item.label,
        selected: item.selected,
        affordable: holdingsOf(item.id) >= need,
      })
    }
    // 15.1 整备
    for (const hint of refitPayHints.value) out.push(hint)
    // 12.3 选源（引擎已判 ok；付款需求在拖取步再填）
    for (const hint of workbench.supplyPickSourceHints) {
      out.push({ hex: hint.hex, label: '', selected: hint.selected, affordable: true })
    }
    // 12.5 加油
    for (const hint of fuelPayHints.value) {
      out.push({ ...hint, affordable: holdingsAt(hint.hex) >= workbench.fuelPayNeedT })
    }
    // 10.1b 炮击（第 2 步点站付款）
    if (opsFlow.value !== null && opsFlow.value.kind === 'barrage' && opsFlow.value.step === 2) {
      for (const item of workbench.barrageSupplyMapDumps) {
        out.push({
          hex: item.dump.hex,
          label: item.label,
          selected: workbench.barrageSupplyDumpId === item.dump.id,
          affordable:
            holdingsToT({ sp: item.dump.sp, t: item.dump.t }) >= workbench.barragePayNeedT,
        })
      }
    }
    // 15.3 / 15.2A 建造、16.0b 环形工事（候选已由 store 判过可达；付款时再按费率核）
    for (const hint of constructionPayHints.value) {
      out.push({ ...hint, affordable: holdingsAt(hint.hex) >= 1 })
    }
    for (const hint of hedgehogPayHints.value) {
      out.push({ ...hint, affordable: holdingsAt(hint.hex) >= 1 })
    }
    return out
  })

  /**
   * 条 27 / §5-C：**补给站账本 → 地图令牌**（同格合并成**一枚**补给站令牌）
   *
   * 现状 `spDumps` 只在面板选择器里用、**地图上完全看不到补给站**。这里把本方账本按格聚合：
   * 同格多枚合并成一条（点数相加），地图贴图由 `tokenImageUrl` 按点数取**最近面额**图，
   * 实数由 `label`（角标）显示。消耗改的是 `spDumps` ⇒ 本 computed 自动重算 ⇒ 贴图/角标即时刷新。
   *
   * 空站（SP 与 T 都为 0）不画，避免"幽灵站"。
   *
   * ★ 面（12.1a）：账本一条同时带"整 SP"（`sp`）与"运输点数"（`t`，1 SP = 4T 的余数）。
   *   · **有整 SP** ⇒ 补给面 F（印 n SP）；
   *   · **只有运输点数**（sp=0, t>0）⇒ 运输面 B（印 nT）——否则会变成"0 SP"且取不到 SP 图。
   */
  function spDumpTokens(): UnitToken[] {
    const merged = new Map<
      string,
      { hex: HexRef; side: Side; sp: number; t: number; group: PanzerGroup | null }
    >()
    for (const dump of workbench.spDumps) {
      if (dump.side !== hotseat.viewerSide) continue
      if (dump.sp <= 0 && dump.t <= 0) continue
      /*
       * 专规 3.4b（用户裁定）：生效期内轴方同格 SP 按集群**拆成两个算子**显示（Guderian / Hoth）；
       * 苏联 SP 与失效期仍是一枚（同一格就是一个补给站）。拆分只为显示，付款走同一格总量。
       */
      const split = workbench.panzerGroupRulesOn && dump.side === 'axis'
      const group = split ? workbench.panzerGroupOfDump(dump.id) : null
      const key = split
        ? `${dump.hex.col},${dump.hex.row}:${group ?? '-'}`
        : `${dump.hex.col},${dump.hex.row}`
      const cur = merged.get(key)
      if (cur === undefined) {
        merged.set(key, {
          hex: { ...dump.hex },
          side: dump.side,
          sp: dump.sp,
          t: dump.t,
          group,
        })
      } else {
        cur.sp += dump.sp
        cur.t += dump.t
      }
    }
    return [...merged.entries()].map(([key, m]) => {
      const hasSp = m.sp > 0
      /*
       * 专规 3.4b（用户 2026-11-09）：同格出现未归属 SP ⇒ **单独第三枚**，标 `?`（未归属）。
       * 令牌只有 ~36px，`未归属` 三个汉字会溢出到邻格，故图上用 `?`，面板/日志仍写全称。
       */
      const tag = m.group === 'guderian' ? 'G ' : m.group === 'hoth' ? 'H ' : ''
      // 只有" 专规 3.4b 拆分出来的未归属组"才打 `?`（未拆分时 key 不带 `:-`，不要误标）
      const unassigned = m.group === null && key.endsWith(':-')
      const prefix = unassigned ? '? ' : tag
      /*
       * 专规 3.4b：拆分出的三枚都带全称（用户 2026-11-09）——
       * `G` / `H` 角标同样只有两个字，悬停与点开信息写清是哪一本账；普通 SP 不带。
       */
      const tip = unassigned
        ? '未归属（3.4b）'
        : m.group === 'guderian'
          ? 'Guderian 装甲集群（3.4b）'
          : m.group === 'hoth'
            ? 'Hoth 装甲集群（3.4b）'
            : undefined
      return {
        id: `sp:${key}`,
        hex: m.hex,
        side: m.side,
        noncombatKind: 'sp',
        spPoints: hasSp ? m.sp : m.t,
        face: hasSp ? ('combat' as const) : ('move' as const),
        images: null,
        label: hasSp ? `${prefix}${m.sp} SP` : `${prefix}${m.t} T`,
        tip,
        selected: false,
        ended: false,
        modeLetter: '',
        dg: false,
        awaitingFuel: false,
        fuelled: false,
      }
    })
  }

  const airTokensCache = computed(() => airTokens())
  const spDumpTokensCache = computed(() => spDumpTokens())
  const groundAndAir = computed(() =>
    fogVisibleTokens([...groundTokens(), ...airTokensCache.value]),
  )
  const visibleTokens = computed(() => [...spDumpTokensCache.value, ...groundAndAir.value])

  /**
   * 12.6：**悬停那一枚**的「实时补给线与标记不一致」提示（只给本方；敌方不泄）
   *
   * 从 token 的 `tip` 里搬出来的那一行（见 `groundTokens` 的注释）：
   * 它要读 `supplyFacts`（全军追溯补给 + 两侧 `railSupplyPath` 铁路 BFS），
   * 烘进每枚 token ⇒ 任意一枚换格都重算一遍（实测单步 ~175 ms）。
   * 悬停是低频动作，且只有一格 ⇒ 在这里现算，盘面重绘只花 token 拼装的那点时间。
   */
  function supplyLineHintAt(hex: HexRef | null): string | null {
    if (hex === null) return null
    const viewer = hotseat.viewerSide
    for (const unit of workbench.units) {
      if (unit.side !== viewer) continue
      if (unit.hex.col !== hex.col || unit.hex.row !== hex.row) continue
      const hint = workbench.supplyLineHintOf(unit)
      if (hint !== null) return hint
    }
    return null
  }

  /**
   * 联机只读：对方刚走完的一步（用户 2026-12-05）
   *
   * 等待方在轮询里只能看到「跳格」，看不出对面在动 ⇒ 由 `online` 在应用远端状态后
   * 拿应用前的旧坐标调 `noteRemoteMoves()`，生成一条短时尾迹（`overlay.remoteMoves`）；
   * `MapCanvas` 在 ~1.2s 内推进 `progress` 并重绘，画成虚线轨迹 + 起点虚影。
   *
   * 只收**敌方**单位，且起点格 / 终点格都必须按 4.9a 对该枚可见；否则不生成
   * （轨迹本身就是位置信息，不能借「动画」把未公开的移动暴露出去）。
   */
  const remoteMoveTrails = ref<readonly RemoteMoveTrail[]>([])

  /**
   * 应用远端状态前抓一份「单位 id → 旧坐标 + 当时是否可见」快照
   *
   * 起点可见性必须在**应用前**算：应用后该单位已离开起点格，按当前位置再问
   * `visibleUnitIdsInHex(旧格)` 永远不含它 ⇒ 尾迹会被误滤掉。
   */
  function snapshotUnitHexes(): ReadonlyMap<string, { hex: HexRef; visible: boolean }> {
    const map = new Map<string, { hex: HexRef; visible: boolean }>()
    const push = (id: string, side: string, hex: HexRef): void => {
      map.set(id, {
        hex: { ...hex },
        // 本方单位一定可见；敌方按 4.9a 的放行口径
        visible: side === hotseat.viewerSide || hotseat.visibleUnitIdsInHex(hex).includes(id),
      })
    }
    for (const unit of workbench.units) push(unit.instanceId, unit.side, unit.hex)
    for (const air of workbench.onMapAirUnits) push(air.instanceId, air.side, air.hex)
    return map
  }

  /** 生成远端移动尾迹（联机等待方；`before` 为应用远端状态前的快照） */
  function noteRemoteMoves(before: ReadonlyMap<string, { hex: HexRef; visible: boolean }>): void {
    // 无迷雾（solo / 观察者）时不存在"看不见的移动"，不生成尾迹
    if (hotseat.fogDisabled) {
      remoteMoveTrails.value = []
      return
    }
    const trails: RemoteMoveTrail[] = []
    const collect = (id: string, side: string, hex: HexRef): void => {
      const prev = before.get(id)
      if (prev === undefined) return
      if (prev.hex.col === hex.col && prev.hex.row === hex.row) return
      if (side === hotseat.viewerSide) return
      // 起点（移动前）与终点（移动后）都必须对本机可见，否则轨迹本身会泄露位置
      if (!prev.visible) return
      if (!hotseat.visibleUnitIdsInHex(hex).includes(id)) return
      trails.push({ id, from: { ...prev.hex }, to: { ...hex }, progress: 1 })
    }
    for (const unit of workbench.units) collect(unit.instanceId, unit.side, unit.hex)
    for (const air of workbench.onMapAirUnits) collect(air.instanceId, air.side, air.hex)
    remoteMoveTrails.value = trails
  }

  /** 清空远端尾迹（对方开始新动作 / 本机拿回写权时由视图层调用） */
  function clearRemoteMoves(): void {
    if (remoteMoveTrails.value.length > 0) remoteMoveTrails.value = []
  }

  /** 当前覆盖层（地图要画的一切；视图直接把它交给 `MapCanvas`） */
  const overlay = computed<MovementOverlay>(() => {
    // M1：还没开拔时，取子清单本身就是"将要移动的这批"（高亮与起点照它画）
    const movingIds = workbench.moveInteraction?.unitIds ?? workbench.movePick?.ids ?? []
    /*
     * ★ 2026-11-17：可走格只在**移动语境**里投影。
     *   修前无条件把 `groupReachable` 画出来 ⇒ 整备段点格开堆叠时，若待开拔集/预览
     *   还带着（从移动段残留或直接进入该段），地图会显示地面可移动格，误导玩家还能走。
     *   判据与"哪一段才算移动"同源：当前环节是移动步，或已有一场未结束的移动交互
     *   （8.1e 突袭后继续移动仍要看得见可走格）。
     */
    // 用户 2026-11-18：与 `groupReachable` 共用同一条闸门（初设 / A 整备一律不投）
    const reachableLive = workbench.moveRangeDisplayLive
    /*
     * 用户 2026-11-18：初设多选 † 单位时，把**各枚允许落位的格**取并集铺出来。
     * 单枚点击仍走 `stackDisperse`；多选（堆叠栏勾选）时以选中集为唯一来源。
     */
    const setupDisperseIds = setup.dispersableIdsAmong(stackSelection.value)
    return {
      tokens: visibleTokens.value,
      /*
       * 4.5：**控制区覆盖格集合**（`zocHexes` 此前零调用 ⇒ 玩家看不到 ZOC 范围，只能逐格试）
       *
       * 数据源＝**地图实际画出的算子**（已过 4.9a 战雾裁剪的那一份）——这样 ZOC 图层不可能
       * 泄露地图本身没画出来的信息。投射判据（可攻击 + 战斗模式 + 有追溯补给）由引擎的
       * `zocHexes` 内部按 `projectsZoc` 裁定，本处不另行判定。
       */
      zoc: zocLayerVisible.value ? zocLayerFromTokens(groundAndAir.value) : null,
      reachable: reachableLive
        ? workbench.groupReachable.hexes.map((node) => ({
            hex: node.hex,
            mpSpent: node.mpSpent,
            forcedStop: node.forcedStop,
            minimumMove: node.minimumMove,
            inEnemyZoc: node.inEnemyZoc,
          }))
        : [],
      path: workbench.stepPreview?.path ?? [],
      startHex: workbench.moveInteraction?.start ?? workbench.movePick?.hex ?? null,
      selectedIds: movingIds,
      // B3：就地展开的格与页码（渲染层据此逐枚摊开；null = 未展开）
      expandedStack: expandedStack.value,
      // W7 C16：可突袭目标（8.0/8.1）——移动中随位置实时重算，点它即发起突袭
      overrunTargets: workbench.overrunTargets,
      // 条 21（批 F·F2）：战斗段「可攻击位置」高亮（随选人实时算）；仅在战斗工具态且未选防御格时给
      combatAttackableHexes: workbench.combatAttackableHexes,
      /*
       * 9.x 战斗中段：**攻方格 + 守方格**同时上地图（用户 2026-11-18 走查）。
       *   判据只认战斗会话的构成（9.1 已锁定），双方视角都能看到"哪一格被打、哪一格在防"；
       *   具体参与枚不在这里给（4.9b：敌方只公开数值），角色环只标本方。
       *   `emphasis` 让当前结算步该决策的那一侧加粗，收敛后（finished）不再铺。
       */
      combat:
        workbench.combatState === null || workbench.combatState.finished === true
          ? null
          : {
              attackerHexes: workbench.combatState.composition.attackerHexes,
              defenderHex: workbench.combatState.composition.defendingHex,
              emphasis: combatEmphasisOf(workbench.combatState),
            },
      /*
       * W7 C16：9.12 撤退落点（只画「当前该轮到的这一方、且正在选的那一枚」——
       *   与 `retreatDestinationAt`／`onHexClick` 的可点判定**同源**；修前铺整方并集，
       *   会高亮只属于别人的落点，点它无动作还弹「请先结算完 9.2」）。
       *   用户 2026-11-18 第 3 条：选项步不再点地图定撤退（改为点参战单位），
       *   故这里只在 9.2 的撤退步铺出。
       *   用户 2026-12-12：分档按 `outcome`（到该格走**最优路径**后的结算结果），
       *   不再只看落点本身是否在 ZOC —— 否则画出来的是「青绿安全格」、结算却中途进 ZOC 掉 DG。
       */
      retreat:
        workbench.combatState?.step === 'retreat'
          ? retreatUnit.value === null
            ? null
            : {
                safe: retreatUnit.value.destinations
                  .filter(
                    (item) => item.outcome.destroyed !== true && item.outcome.zocEntries === 0,
                  )
                  .map((item) => item.hex),
                zoc: retreatUnit.value.destinations
                  .filter((item) => item.outcome.destroyed !== true && item.outcome.zocEntries > 0)
                  .map((item) => item.hex),
                doomed: retreatUnit.value.destinations
                  .filter((item) => item.outcome.destroyed === true)
                  .map((item) => item.hex),
              }
          : null,
      // 批 C：守方选落点时，用不同色画出攻方已定的撤退路径与落点（只读，不可点）
      retreatOther: retreatOther.value,
      // W7 C16：9.12g 战后推进格（只在推进步铺出）
      advance:
        workbench.combatState?.step === 'advance' && workbench.combatAdvanceHex !== null
          ? [workbench.combatAdvanceHex]
          : [],
      // W7 C16：12.4 战斗补给的付款来源候选（只在战斗补给步铺出）
      payDumps: combatSourceDumps.value,
      // 用户 2026-11-16：整备 / 加油 / 攻击 / 炮击 / 建造 / 工事共用的一套「可选补给源」画法
      supplyPay: supplyPayHints.value,
      // C8：补给覆盖层（12.3a 拖取 / 12.3b 投递的可视化）
      supply:
        workbench.supplyActive && workbench.supplySummary !== null
          ? {
              coverage: workbench.supplyCoverageHexes,
              path: workbench.supplyFocusSource?.path ?? [],
              sourceHex: workbench.supplyFocusSource?.hex ?? null,
              targetHex: workbench.supplySummary.unitHex,
              viaAdjacency: workbench.supplyFocusSource?.viaAdjacency ?? false,
            }
          : null,
      // C9：巡逻区覆盖层（14.4c）
      patrolZone: workbench.airActive
        ? {
            friendly: workbench.airPatrolZoneHexes,
            enemy: workbench.airEnemyPatrolZoneHexes,
            friendlySources: workbench.airPatrolZoneBaseHexes,
            enemySources: workbench.airEnemyPatrolZoneBaseHexes,
          }
        : null,
      // 9.14c/d：设施/后勤目标被夺取后，由原主选择的**位移落点**（有待决时才铺）
      specialDisplace: specialDisplaceOverlay.value,
      /*
       * B27：通用「待点格」的候选高亮（初设之外的格号选择都走它）
       *
       * 候选由 store 的动作给出（`beginXxxHexPickNow` 一族）；候选为 `'any'` 时不铺高亮
       * （那类动作的合法性由引擎在提交时判，地图只负责"点哪儿"）。
       */
      pickCandidates: pickCandidateHexes.value,
      // 条 6（R3）：可突围堆叠高亮（仅突围环节铺出）
      breakoutHexes: breakoutHexes.value,
      // W7 C14：初设落点候选（玩家在「初设单位 box」点了某一项时高亮其合法落点）
      // 第六批条 2：卡车点选模式下高亮的**是卡车所在格**（不是"落点"）
      setupCandidates:
        setup.placing?.candidates ??
        (setupDisperseIds.length > 0
          ? setup.disperseCandidatesFor(setupDisperseIds)
          : setup.stackDisperse?.candidates) ??
        (setup.truckPickActive
          ? setup.truckPickHexes
          : setup.pendingSpOwnershipHexes.length > 0
            ? setup.pendingSpOwnershipHexes
            : null) ??
        /*
         * 用户 2026-11-18：当前布设方的 † 范围**常亮**（不看选中）。
         * 放在最后：有明确落位/散开态时仍只显示那一份候选。
         */
        setup.rangeCandidatesOfSetupSide,
      // 15.1：整备付款的补给站候选（用户口径：与其它补给消耗一样，点地图上高亮的补给）
      refitPay: refitPayHints.value,
      // ⑦ 12.3a / 12.3b：选源时地图上可点的来源格（点格即选定；再点取消）
      supplyPick: workbench.supplyPickSourceHints.map((hint) => ({
        hex: { ...hint.hex },
        label: '',
        selected: hint.selected,
      })),
      // 条 4：可整备机场格（15.1）——青蓝环，整备后随状态自动消失
      refitAirbases: workbench.refitAirbaseHexes,
      // 联机只读：对方刚走完的一步（本机有写权时恒空，不影响本地操作）
      remoteMoves: remoteMoveTrails.value,
    }
  })

  /**
   * 联机只读视域的覆盖层（用户 2026-12-05「隔离窗口，不是隔离盘面」）
   *
   * 修前 `GameTableView` 在 `onlineSpectating` 时直接把整个 `overlay` 传 null ⇒ 对方回合
   * 地图上一枚算子都不画，等于看一张空扫描图。这里只保留**盘面事实**：
   *   · `tokens`：已过 4.9a 战雾裁剪的那一份 —— 对方最上方战斗单位 / 激活飞机 / 设施照常可见；
   *   · `remoteMoves`：对方刚走的一步（生成端同样按 4.9a 过滤两端格）；
   *   · `zoc`：控制区是公开规则信息（4.5），只读方也应当看得到战线。
   *
   * 其余字段全是「我此刻能点什么」的操作投影（可达格 / 路径 / 候选 / 付款来源 / 撤退落点…），
   * 只读时一并清掉，既避免误以为能操作，也避免从高亮里读出对面正在打算做什么。
   */
  const readOnlyOverlay = computed<MovementOverlay>(() => {
    const base = overlay.value
    return {
      tokens: base.tokens,
      reachable: [],
      path: [],
      startHex: null,
      selectedIds: [],
      zoc: base.zoc ?? null,
      remoteMoves: base.remoteMoves ?? null,
    }
  })

  /**
   * **当前该做的那一件事**（一行提示；方案 §4.5 的「动作提示带」）
   *
   * 用户 2026-09-16：「**地图窗口上方不应该有消息栏**」⇒ 这一行从地图上方搬进**流程条**
   * （紧跟在"环节"那行下面）。放这里而不是视图里：`map-view` 手上既有 `workbench` 又有本店的
   * `specialHint / retreatHint`，是唯一能同时看到这两类待决的地方；
   * 视图与流程条都只读它，不会再各写一份"现在该干什么"。
   */
  /**
   * B27：待点格的高亮候选（`'any'` 或没有待点态 ⇒ null，即不铺高亮）
   *
   * 与初设落点候选同一种画法；两者的区别只在触发源：初设走 `setup.placing`，
   * 其余全部走 store 的待点格（`workbench.hexPickView`）。
   */
  const pickCandidateHexes = computed<readonly HexRef[] | null>(() => {
    const view = workbench.hexPickView
    if (view === null || view.candidates === 'any') return null
    return view.candidates
  })

  /**
   * 条 6（R3）：是否正处于**突围环节**（12.8e）
   *
   * 判据＝当前环节 id 是 `movement.breakout`；本店据此在地图上高亮可突围堆叠、并把突围会话框挂出来。
   */
  const isBreakoutSegment = computed<boolean>(
    () => workbench.segmentStep?.id === 'movement.breakout',
  )

  /**
   * 条 6（R3）：**可突围堆叠**所在的格（覆盖层用）
   *
   * 只收 `breakoutCandidates` 里 `ok` 的那些（＝过 `canBreakout` 判据、点它真的能突围的单位）。
   * 不在突围环节时恒为空（不铺高亮）。
   */
  const breakoutHexes = computed<readonly HexRef[]>(() =>
    isBreakoutSegment.value
      ? workbench.breakoutCandidates
          .filter((candidate) => candidate.ok)
          .map((candidate) => ({ ...candidate.unit.hex }))
      : [],
  )

  /** 条 6（R3）：突围环节里点该格能突围出的那一枚单位 id（无则 null） */
  function breakoutUnitIdAt(hex: HexRef): string | null {
    if (!isBreakoutSegment.value) return null
    const match = workbench.breakoutCandidates.find(
      (candidate) =>
        candidate.ok && candidate.unit.hex.col === hex.col && candidate.unit.hex.row === hex.row,
    )
    return match === undefined ? null : match.unit.instanceId
  }

  const actionHint = computed<string>(() => {
    /*
     * 2.2：回合准备（天气 / 先手判定）不属于 A–H 任何一段 ⇒ 地图上没有任何动作可做。
     * 修前这里落到最后那句「点己方算子＝显示可移动范围」，等于教玩家去做一件必被 2.2 拒的事。
     */
    if (workbench.segmentLocked)
      return '回合准备：天气自动判定（1.5）；先手需玩家作答（2.3），作答后自动进入 A 段；本环节没有行动段（2.2）'
    /*
     * H 清理：本段**没有移动与射击**（2.2：摘 DG、收回进击标记、清燃料、移除运输破坏标记
     * 都是自动结算），通用那句「点亮可移动范围」在这里是错的（用户 2026-11-14 报缺陷）。
     */
    if (workbench.phase === 'cleanUp')
      return '清理（H）：本段自动结算（摘 DG / 收进击标记 / 清燃料 / 移除运输破坏标记），没有移动与射击；点「进入下一环节」收尾（2.2）'
    // B27：正在选格（通用待点格）最优先——玩家已经明确表达"我在选一个格"
    if (workbench.hexPickHint !== '') return workbench.hexPickHint
    // 9.14：待决的位移落点次优先（它必须收束，其余动作都被它挡住）
    if (specialHint.value !== '') return specialHint.value
    if (retreatHint.value !== '') return retreatHint.value
    if (workbench.airActive && workbench.airMissionAirIds.length > 0)
      return '已选飞机：点地图上任意一格即定任务格（14.2f-B），再在会话框里选任务并宣布'
    /*
     * 用户 2026-11-13：9.2 会话进行中，移动范围与紫环已收起，这里不能再报「移动中…」。
     * 撤退/推进步的落点提示在上面各自已有专门分支；这一句只兜住其余九步。
     */
    if (workbench.combatState !== null && workbench.combatState.finished !== true)
      return '战斗中：按会话框逐步结算（9.2）；地图只显示本步的落点与目标（9.12）'
    if (workbench.moveInteraction !== null && workbench.moveInteraction.finished !== true)
      return '移动中（6.1 / 8.1a）'
    /*
     * G1（用户 2026-11-17 实走）：待开拔清单有选中、但一格也走不进去时，
     * 提示不能再教「点地图高亮格开拔」——原因（12.5a 未加油 / 四周无可进入的格）由 store 给。
     */
    if (workbench.movePickBlockNote !== null) return `进不了格：${workbench.movePickBlockNote.text}`
    /*
     * C 段的轰炸环节：2.2 原文括注 **air & ship only** ⇒ 本环**不能移动**，
     * 通用那句「点己方算子＝可移动范围」在这里是错的（与 H 清理、A 整备同一类缺陷）。
     */
    if (workbench.segmentStep?.id === 'movement.barrage')
      return '移动段轰炸（仅空中）：点敌方格定目标；右键敌方格选「射击 → 轰炸」，会话框里宣布（10.0）'
    /*
     * 7.0a / 5.7b：反应段的行动方是**非阶段玩家**，其预备单位未释放前不能移动。
     * 这一行是该段唯一的前置提示（释放入口在右键「模式改变」组），不放窗口里。
     */
    if (workbench.segmentStep?.id === 'reaction.movement')
      return '反应：点预备单位 → 右键「转出预备模式」（MA ×½）后才能移动（5.7b / 7.0a）'
    /*
     * 2026-11-14 E 段实点：提示与入口判据同源——本盘面没有已释放预备炮兵、也没有
     * 航程够的轰炸机时，右键敌方格既没菜单也没反馈，hint 不能再教这一步（7.0b / 10.0d）。
     */
    if (workbench.segmentStep?.id === 'reaction.barrage') {
      if (workbench.barrageTargetsNow.length === 0)
        return '反应轰炸：本环节没有可宣布的轰炸（没有已释放的预备炮兵，也没有航程够的轰炸机）（7.0b / 10.0d）'
      return '反应轰炸：点敌方格定目标；右键敌方格选「射击 → 炮击 / 轰炸」，会话框里宣布（10.0d）'
    }
    /*
     * F 段的炮击环节：本段**不能移动**，通用那句「点亮可移动范围」在这里是错的；
     * 且 2.2 的 F 段括注限定 artillery only ⇒ 提示只说炮兵，不提空军。
     * 2026-11-15 F 段实点：提示与入口判据同源——射程内没有炮兵时右键敌方格
     * 既无菜单也无反馈，hint 不能再教这一步（与 reaction.barrage 同一处理）。
     */
    if (workbench.segmentStep?.id === 'combat.barrage') {
      if (workbench.barrageTargetsNow.length === 0)
        return '炮击：本环节没有可宣布的轰炸（射程内没有炮兵；2.2 的 F 段只认炮兵）（10.0d / 10.1a）'
      return '炮击：点敌方格定目标；右键敌方格选「射击 → 炮击」，会话框里宣布（10.1）'
    }
    /*
     * G 进击：本段能动的只有进击模式单位与已释放的预备（11.0a）；
     * 射击环节只认已释放预备的火炮与飞机（2.2 进击·射击 / 11.0）。
     * 2026-11-15 G 段核对：提示与右键入口同源——没有已释放的预备炮兵、也没有航程够的轰炸机时
     * `barrageTargetsNow` 为空，右键敌方格既无菜单也无反馈，hint 不能再教这一步（与 E/F 同处理）。
     */
    if (workbench.segmentStep?.id === 'exploitation.movement') return '进击移动（11.0a）'
    if (workbench.segmentStep?.id === 'exploitation.barrage') {
      if (workbench.barrageTargetsNow.length === 0)
        return '进击轰炸：本环节没有可宣布的轰炸（没有已释放的预备炮兵，也没有航程够的轰炸机）（11.0 / 10.0d）'
      return '进击轰炸：点敌方格定目标；右键敌方格选「射击 → 轰炸」，会话框里宣布（11.0 / 10.0）'
    }
    /*
     * A 飞机整备：本段**没有移动/射击**，通用那句「点亮可移动范围」在这里是错的；
     * 唯一入口是"点本方空军基地格 → 小窗整备（15.1）→ 勾机 → 点高亮补给站付 1T"。
     */
    if (workbench.segmentStep?.id === 'aircraftRefit.refit') {
      /*
       * 一个可整备的基地都没有时，别教玩家去点根本不存在的「整备」——
       * 直接改口让他点基地格看原因（15.1A / 15.1C / 15.1B·12.3a / 14.2a）。
       *
       * 用户 2026-11-17：**没有基地**与**有基地但没飞机**是两件事，不能共用
       * 「没有可整备的基地」——盘面有基地时那句话与事实矛盾。
       */
      if (workbench.ownAirBases.length === 0)
        return '飞机整备（15.1）：本阶段没有本方空军基地 —— 本段无事可做，点「进入下一环节」继续'
      if (workbench.refitStartBases.length === 0)
        return '飞机整备（15.1）：本阶段没有待整备的飞机 —— 点本方空军基地格查看原因（14.2a 激活堆叠 / 15.1C ZOC / 15.1B 补给来源）'
      return '飞机整备：点本方空军基地格 → 小窗「整备（15.1）」→ 勾机 → 点高亮补给站付 1T'
    }
    // B35：不再看"工具"，看**本环节允不允许宣布战斗**（判据与闸门同源）
    if (workbench.combatPickActive)
      return '点己方算子加入攻方（9.1b），点敌方格选定防御格，会话框里走 9.2 九步'
    if (workbench.tool === 'place') return '摆算子工具：先从单位列表选算子，再点地图放置（IV）'
    /*
     * D 补给：2.2 本段只有「恢复部队储备 + 补给检定」，**没有移动与射击** ⇒
     * 通用那句「点己方算子＝可移动范围」在这里同样是错的（与 H 清理、A 整备、C 轰炸同一类）。
     * 12.3 选源等"点格"动作有自己的 `hexPickHint`，在上面先命中。
     */
    if (workbench.phase === 'supply')
      return '补给（D）：本段没有移动 —— 用面板生成补给计划（12.1）、恢复部队储备（12.10e）、做补给检定（12.6）'
    /*
     * B 增援（13.6 / 专规 1.6b / 13.5）：本段没有移动与射击，动作全在右侧「增援」窗或盘面右键；
     * 通用那句「点己方算子＝可移动范围」在这里同样是错的（与 A 整备、C 轰炸、D 补给、H 清理同类）。
     */
    if (workbench.phase === 'reinforcement') {
      const step = workbench.segmentStep?.id
      if (step === 'reinforcement.arrival')
        return '当日援军（13.6）：右侧「增援」窗点到达条目 → 点地图高亮格落位；放完点「完成」进随机判定与放置'
      if (step === 'reinforcement.replRoll')
        return `随机事件与统一放置（1.6b / 1.6c / 3.6 / 2.3c）：点「${workbench.variableReplRolled ? '掷特殊补员' : '掷骰检定'}」→ 在待放上手牌点条目 → 点高亮格落位；放完点「完成」`
      if (step === 'reinforcement.slowMobilization')
        return '慢动员（专规 2.4）：右侧「增援」窗按表 2-2 勾选要解锁的师 → 点「提交本回合解锁」；用满当日配额后点「结束本段」'
      if (step === 'reinforcement.rebuild')
        return '重建与整编（13.5 / 13.9）：在盘面右键死亡堆 / 打残单位做重建、右键多选做合并；本段没有待放项，点「结束本段」继续'
    }
    return '点己方算子＝选中并显示可移动范围（6.1）；点堆叠＝展开该格小窗'
  })

  /**
   * 专规 5.0c：**胜利格控制标记**（用户 2026-09-16 要求）
   *
   * 「把这两个标记做到剧本用到的胜利格上……根据控制方显示对应面，且该标记**钉死**在胜利点
   * **无法选中**，标记更换为根据胜利点归属权变更**自动**进行」。
   *
   * ★ 数据源是**引擎/状态层的控制事实**（`victoryHexes` 的每一格 + `victoryControlOf` 的结论）；
   *   `victoryControlOf` 内部已把「格内可攻击单位」与「最后控制者账本」拼给引擎的 `controlOfHex`
   *   ⇒ 本处**不重算**控制，只把"哪一格归谁"摊成渲染层要的两列。
   * ★ 它是**地图事实**（不是交互覆盖层）：既不进 `tokens`（所以不可选中、不参与命中测试与
   *   堆叠展开），也不随会话开关而变——故放在 `MapRenderOptions.controlMarkers` 而非 `overlay` 里。
   */
  /**
   * B37 / 专规 3.4：**装甲集群分界线**（用户口径 #14；地图事实层，与 `controlMarkers` 同族）
   *
   * 只做转交：线两端与"站错一侧的格"都由 `workbench.boundaryView` 算好（引擎给的结论）。
   */
  const boundary = computed(() => workbench.boundaryView)

  /** 2v2：全图 63 格团队线；未进 team-pvp 时为 null，经典局不画第二条线 */
  const teamBoundary = computed(() => workbench.teamBoundaryView)

  const controlMarkers = computed<readonly { hex: HexRef; side: 'axis' | 'soviet' }[]>(() => {
    const out: { hex: HexRef; side: 'axis' | 'soviet' }[] = []
    for (const hex of workbench.victoryHexes) {
      const side = workbench.victoryControlOf(hex)
      if (side === null) continue
      out.push({ hex: { col: hex.col, row: hex.row }, side })
    }
    return out
  })

  /**
   * 13.3d：**通用地图标记**（当前即铁路端头 `mk-38`；`setup.railheads` 播种）
   *
   * 只做 recordId → 贴图文件名的转交：`side` 与图名都以 `markers.json` 为准
   * （`workbench.railheadMarkers` 已按同一条数据播种，不在这里另写一份）。
   */
  const railheadMarkers = computed<readonly { hex: HexRef; image: string }[]>(() => {
    const out: { hex: HexRef; image: string }[] = []
    for (const marker of workbench.railheadMarkers) {
      if (marker.hex === null) continue
      const record = markers.markers.find((item) => item.id === marker.recordId)
      const front = record?.front
      if (typeof front !== 'string' || front === '') continue
      out.push({ hex: { col: marker.hex.col, row: marker.hex.row }, image: front })
    }
    return out
  })

  /**
   * 专规 1.4b：**边缘盒入盒带**（2026-11-26 用户第 2 条：改走地图外侧的带，不再拖槽）
   *
   * 只做投影：哪一盒 / 哪一格 / 哪条边 / 该格是否站着一枚可入盒的算子。
   * 合法格与"站着的算子"全在 `containers.edgeBoxBandSeats`（判据 `edgeBoxConnectsHex ∩ 开放补给源`），
   * 本层不判规则、不自己筛格。
   */
  const edgeBands = computed<readonly EdgeBandPiece[]>(() =>
    containers.edgeBoxBandSeats.map((seat) => ({
      box: seat.box,
      hex: { ...seat.hex },
      side: seat.side,
      occupied: seat.units.length > 0,
    })),
  )

  /* ────────────── 9.14c/d 特殊战斗：位移落点由玩家在地图上选 ────────────── */

  /** 9.14 待决里正在选落点的那一项（默认第一个还没选的） */
  const specialUnitId = ref<string | null>(null)

  const specialItem = computed(() => {
    const pending = workbench.specialPending
    if (pending === null || pending.items.length === 0) return null
    const picked = pending.items.find((item) => item.unitId === specialUnitId.value)
    if (picked !== undefined) return picked
    return pending.items.find((item) => item.chosen === null) ?? pending.items[0] ?? null
  })

  /** 手动指定「现在给哪一项选落点」 */
  function setSpecialUnit(unitId: string | null): void {
    specialUnitId.value = unitId
  }

  /** 9.14c/d 的位移落点覆盖层（候选＝各项合法落点的并集；已选＝各项已定落点） */
  const specialDisplaceOverlay = computed<{
    candidates: HexRef[]
    chosen: HexRef[]
  } | null>(() => {
    const pending = workbench.specialPending
    if (pending === null || pending.items.length === 0) return null
    const candidates: HexRef[] = []
    const chosen: HexRef[] = []
    const seen = new Set<string>()
    for (const item of pending.items) {
      for (const hex of item.candidates) {
        const key = `${hex.col}.${hex.row}`
        if (seen.has(key)) continue
        seen.add(key)
        candidates.push({ col: hex.col, row: hex.row })
      }
      if (item.chosen !== null) chosen.push({ col: item.chosen.col, row: item.chosen.row })
    }
    return { candidates, chosen }
  })

  /** 9.14 待决的一行提示（规则依据与前提都写在提示里，避免玩家凭猜） */
  const specialHint = computed(() => {
    const pending = workbench.specialPending
    if (pending === null) return ''
    const item = specialItem.value
    const notes = pending.notes.length > 0 ? ` · ${pending.notes.join(' · ')}` : ''
    if (item === null)
      return `9.14 特殊战斗（${hexLabel(pending.hex)}）已结清，仅剩运输点归属分配${notes}`
    return `9.14 位移：正在选 ${item.label}（${
      item.kind === 'extender' ? '9.14d 崩溃，须有追溯补给' : '9.14c 转移'
    }）· 青色虚线＝合法落点，点地图即选定${notes}`
  })

  /** 该格是否是当前这一项的合法位移落点（点它＝选定） */
  function specialDestinationAt(hex: HexRef): boolean {
    const item = specialItem.value
    if (item === null) return false
    return item.candidates.some(
      (candidate) => candidate.col === hex.col && candidate.row === hex.row,
    )
  }

  /* ────────────────────── 9.12 撤退：谁在选、选哪一格 ────────────────────── */

  /**
   * 当前该选撤退落点的一方
   *
   * 9.12c/9.12e：双方各自撤退自己的单位；本作按 9.10b 的「攻方先、守方后」次序渲染 ——
   * 攻方没选齐就只画攻方的落点，攻方选齐后才轮到守方（`plans` 的顺序即攻方在前）。
   */
  const retreatSidePlan = computed<CombatRetreatSidePlan | null>(() => {
    const plans = workbench.combatRetreatPlans
    if (plans.length === 0) return null
    return pendingRetreatPlan(plans)
  })

  /** 该方当前正在选落点的那一名单位（默认第一个还没选的；由界面切换时手动指定） */
  const retreatUnitId = ref<string | null>(null)

  const retreatUnit = computed<CombatRetreatUnitPlan | null>(() => {
    const plan = retreatSidePlan.value
    if (plan === null) return null
    const chosen = plan.units.find((unit) => unit.unitId === retreatUnitId.value)
    if (chosen !== undefined) return chosen
    return plan.units.find((unit) => unit.chosen === null) ?? plan.units[0] ?? null
  })

  /** 手动指定「现在给谁选落点」 */
  function setRetreatUnit(unitId: string | null): void {
    retreatUnitId.value = unitId
  }

  /**
   * 批 C（9.10b 攻先守后）：守方选落点时，攻方**已经定下**的撤退路径与落点
   *
   * 9.12c 只说双方各自撤自己的单位，没有隐藏信息的规则；实桌也是攻方先摆在图上、守方后选。
   * 只在「当前轮到守方」且攻方确有已选落点时给；否则 null（守方这一段不出现）。
   */
  const retreatOther = computed<{ hexes: HexRef[]; paths: HexRef[][] } | null>(() => {
    const state = workbench.combatState
    if (state?.step !== 'retreat') return null
    const pending = retreatSidePlan.value
    if (pending === null || pending.side !== 'defender') return null
    // 9.10b 之后攻方撤退已落盘，不再出现在「当前撤退计划」里 ⇒ 从会话记录取已走过的路径
    const attackerIds = new Set(state.composition.attackerIds)
    const paths = state.retreats
      .filter((item) => attackerIds.has(item.unitId) && !item.destroyed && item.path !== undefined)
      .map((item) => [...item.path!])
    if (paths.length === 0) return null
    return { hexes: paths.map((path) => path[path.length - 1]!), paths }
  })

  /** 撤退阶段的一行提示（9.12/9.12b/9.12d/9.12e） */
  const retreatHint = computed(() => {
    const plan = retreatSidePlan.value
    if (plan === null) return ''
    const side = plan.side === 'attacker' ? '攻方' : '守方'
    const unit = retreatUnit.value
    const doomed =
      plan.doomed.length > 0 ? ` · 暗红点线＝选了会被消灭（${plan.doomed.length} 格）` : ''
    const tagalongs =
      plan.tagalongs.length > 0
        ? ` · 跟随：${plan.tagalongs.map((item) => item.label).join('、')}（9.12d，各自选落点）`
        : ''
    return `9.12 撤退：${side}撤 ${plan.distance} 格 · 正在选 ${
      unit === null ? '—' : unit.label
    } · 青绿＝可绕开敌方 ZOC，橙红＝最优也要进敌方 ZOC（DG；此前已 DG 再损 1 点，9.12e）${doomed}${tagalongs}`
  })

  /* ────────────────────── 12.4 战斗补给的付款来源 ────────────────────── */

  /** 战斗补给步可点的补给站（供地图画金黄方框 + 小窗列表） */
  /*
   * 2026-11-18 用户实盘返修（战斗支付串方）：攻方补给只该由**攻方那一方**选源与付款。
   * 战斗状态里只记攻/守的算子 id，阵营由参战攻方推回；取不到时按防守方反推。
   */
  const combatAttackerSide = computed<Side>(
    () =>
      workbench.combatAttackers[0]?.side ??
      (workbench.combatDefenderSide === 'axis' ? 'soviet' : 'axis'),
  )

  /**
   * 当前视角方可代其操作的战斗角色。
   *
   * · solo：一人操作双方 ⇒ 两个角色都归视角方；
   * · PVE：只归玩家阵营（切到 AI 方视角时**一个都不给**，避免借观战视角代答）；
   * · PVP 轮流：只归当前视角方。
   *
   * 这是**界面层**的收口；AI 驱动仍直接走 store 的具名入口，不经过这里。
   */
  const viewerCombatRoles = computed<readonly CombatRole[]>(() => {
    const actors: readonly Side[] = hotseat.fogDisabled
      ? ['axis', 'soviet']
      : hotseat.mode === 'pve'
        ? hotseat.playerSide !== null && hotseat.viewerSide === hotseat.playerSide
          ? [hotseat.playerSide]
          : []
        : [hotseat.viewerSide]
    const roles: CombatRole[] = []
    if (actors.includes(combatAttackerSide.value)) roles.push('attacker')
    if (actors.includes(workbench.combatDefenderSide)) roles.push('defender')
    return roles
  })

  function canActCombatRole(role: CombatRole): boolean {
    return viewerCombatRoles.value.includes(role)
  }

  /** 当前结算段归哪一方（9.10b：攻方先结算完，守方再决定） */
  const resolverRole = computed<CombatRole>(() =>
    workbench.combatState?.resolution.stage.startsWith('attacker') ? 'attacker' : 'defender',
  )
  /** 当前结算方是否由视角方操作（战斗窗的损失/选项按钮据此收口） */
  const canActResolver = computed(() => canActCombatRole(resolverRole.value))

  const combatSourceDumps = computed(() => {
    if (workbench.combatState?.step !== 'combatSupply') return []
    const picked = workbench.combatSupplyDumpIds
    const multi = workbench.combatSupplyDumpPicks
    return workbench.combatSupplyDumps
      .filter((entry) => canActCombatRole(entry.side))
      .flatMap((entry) =>
        entry.dumps.map((dump) => ({
          hex: dump.hex,
          label: `${dump.t}T`,
          selected:
            multi[entry.side].includes(dump.id) ||
            (multi[entry.side].length === 0 && picked[entry.side] === dump.id),
          id: dump.id,
          side: entry.side,
        })),
      )
  })

  /* ────────────────────────────── 点什么 ────────────────────────────── */

  /** 地图小窗（null = 未打开） */
  /*
   * ── 就地展开堆叠（B3，用户 2026-09-16 #1）─────────────────────────────
   *
   * 用户口径：点格**不是把单位捡起来**，而是**在该格里摊开**；**默认全选**、点某一枚即取消、
   * 不必去别的页面取消。故这里只有两个状态：
   *   · `expandedStack`：哪一格摊开了、第几页（>4 枚分页）；
   *   · `stackSelection`：摊开后被选中的算子实例 id（**这就是后续动作的参与集合**）。
   * 规则判定不在本处：谁"可参与"由引擎给（B7/B9 接资格），本批先选该格全部可见算子。
   */
  const expandedStack = ref<{ hex: HexRef; page: number } | null>(null)
  const stackSelection = ref<string[]>([])
  /**
   * 下方堆叠栏**摆哪一格**（2026-12-07 缺陷修复：独立锚点）
   *
   * 修前栏的锚点只有 `expandedStack?.hex ?? popup?.hex`：点格内某一枚（`handleStackClick` 的
   * 点枚分支只 `selectForMove` 后 return）与点"格内只有一枚非战斗单位"（`onHexClick` 的省步
   * 捷径）都**从不建锚**，而 `closePopup()`（会话一起来就调用）又会把 `expandedStack` 清掉
   * ⇒ 栏整条渲染不出来（用户实测：点枚/点空白无栏，只有右键才有）。
   * 故把"栏跟哪一格"独立成这一份状态：点枚、点空白、开单动作会话、右键开窗都写它；
   * `expandedStack` 退回只记页码（摊开到第几页）。
   */
  const activeHex = ref<HexRef | null>(null)

  /**
   * 条 12（M2）：**点非战斗单位 ⇒ 开对应动作会话**（`MapSessionKind:'unit'`）
   *
   * 记下"当前正在对其做动作"的非战斗单位所在格；点别处 / 收会话即清空。
   * 右栏原可写面板（`AirPanel only="admin"` / `SupplyPanel only="ledger"`）随之收进本会话，
   * 落实「右栏只读」——SP 拖取 / 运输点装卸 / 延补队 / 基地整备 / 工事都从这里进。
   */
  const unitActionHex = ref<HexRef | null>(null)
  /**
   * ★ 用户 2026-10-25：「点格子先只展开堆叠，堆叠里只展示该格单位；点空军基地就进它的操作，
   *   点其它单位/设施也能各做各的」⇒ 记**具体那一枚**（`instanceId`），不只记格。
   *
   * 为什么必须精确到枚：一格可能同时有空军基地 + SP + 工事；只按格取"第一枚非战斗单位"，
   * 点 SP 也会进基地的整备会话（实测串面板）。
   */
  const unitActionUnitId = ref<string | null>(null)
  const unitActionIntent = ref<CounterAction | null>(null)
  const contextTargets = ref<readonly string[]>([])

  /**
   * 收掉「正在对某一枚非战斗单位做动作」的会话上下文
   *
   * 用户 2026-12-04（UI 泄露）：单框纪律下，一旦更高优先级的流程（空军 / 战斗 / 炮击 / 补给）
   * 接管会话框，动作开始前那张基地 / 设施窗必须一起作废；否则流程收束后它会**原地回落**，
   * 看起来像"空军任务做完又弹回空军基地工具"。
   *
   * 与 `cancelSession` 的 `unit` 分支同义：若基地整备付款正开着，一并按领域取消退回
   * （不能让一笔付款藏在被清掉的窗口后面）。
   */
  function clearUnitActionContext(): void {
    if (workbench.refitBase !== null) workbench.cancelRefitNow()
    /*
     * 2026-12-04（工程收窗）：付款选站是挂在工程窗上的**模态态**，窗一收就必须一起收。
     * 修前只清 `unitAction*`：玩家选好付款站后又点了一次「在地图上选付款补给站」再点主按钮，
     * 任务成功、窗被收掉，`constructionPayPick` / `hedgehogPayPick` 仍为 true ⇒ 高亮还在、
     * `modalPickLive` 还活着，下一次点堆叠会被吞，点补给站还会写回已完成任务的旧输入。
     */
    workbench.constructionPayPick = false
    workbench.hedgehogPayPick = false
    unitActionIntent.value = null
    unitActionHex.value = null
    unitActionUnitId.value = null
  }

  /*
   * 初设阶段没有环节闸（`segmentGateQuery.side` 为空），行动方跟着**初设游标**走。
   *
   * 修前：苏联初设时这里回落到 `activeSide`（默认轴方）⇒ 盒表里展开苏军盒卡时，
   * 会话侧别判定（`openCardSide === actingSide`）与动作过滤都按轴方算，4.3 初设拆团的
   * 「苏军满员步兵师」候选被全部滤掉，卡上一条动作都打不开。
   * 游标归位（两方都确认完）后回落到 `activeSide`，与修前一致。
   */
  const actingSide = computed(() =>
    !setup.finished
      ? (setup.setupSideCursor ?? workbench.activeSide)
      : (workbench.segmentGateQuery.side ?? workbench.activeSide),
  )

  /**
   * 联机非本机写权窗口 ⇒ 地图**全交互只读**（不只看移动环节）。
   *
   * 判据是 `online.canWrite` 投到 `pvp-gate` 的全局只读位：
   *   · 初设看布设席/游标；
   *   · 常规环节看行动方；
   *   · 待答问题看 responder；战斗/轰炸看攻守角色；2v2 看当前窗口/交互席。
   * 因此同一份闸门同时挡住“对方回合”和“同方另一席抢先操作”。
   *
   * 本机热座/PVE/单人没有联机写权位，恒为 false，行为不变。
   */
  const onlineViewerReadOnly = computed<boolean>(() => pvpViewerLocked.value)

  function ownCounterAt(hex: HexRef, instanceId: string): ConsoleUnit | undefined {
    return workbench.units.find(
      (unit) =>
        unit.instanceId === instanceId &&
        unit.side === actingSide.value &&
        unit.hex.col === hex.col &&
        unit.hex.row === hex.row,
    )
  }

  /**
   * 敌方算子（④·用户 2026-11-09：右键**敌方**单位出「低空扫射」）
   *
   * 只在**由此可见**的令牌集合里找 ⇒ 战雾下看不见的敌人不会长出菜单项（不做对方视角内容）。
   * 这里只做"这一枚是不是本格敌人"的搬运，能不能扫射仍由 `hipShootEntryEligible` 判。
   */
  function enemyCounterAt(hex: HexRef, instanceId: string): ConsoleUnit | undefined {
    const visible = stackTokensAt(hex).some((token) => token.id === instanceId)
    if (!visible) return undefined
    return workbench.units.find(
      (unit) =>
        unit.instanceId === instanceId &&
        unit.side !== actingSide.value &&
        unit.hex.col === hex.col &&
        unit.hex.row === hex.row,
    )
  }

  /**
   * 点堆叠清单里的**某一枚本单位** ⇒ 打开它的动作会话（用户 2026-10-25 的渐进交互）
   *
   * 「点格只摊堆叠 ⇒ 堆叠里只列该格单位 ⇒ 点哪一枚就做哪一枚的操作」。
   * 精确到 `instanceId`（同格有基地 + SP + 工事时，各进各的面板）。
   * 单击即收小窗（单框纪律：同一时刻只有一个会话框）。
   */
  function openUnitActionAt(hex: HexRef, instanceId: string): boolean {
    if (onlineViewerReadOnly.value) return false
    const unit = ownCounterAt(hex, instanceId)
    if (unit === undefined) return false
    if ((unit.noncombatKind ?? null) === null) return false
    // 本环节没有"对它自己"的操作 ⇒ 不给入口（判据与 `unitActionFamily` 同源）
    if (!unitActionAvailableAt(instanceId)) return false
    unitActionIntent.value = null
    unitActionHex.value = { col: hex.col, row: hex.row }
    unitActionUnitId.value = instanceId
    closePopup()
    return true
  }

  /** 显式点设施算子时打开该设施。空军基地按需打开驻机名册。 */
  function selectCounterAt(
    hex: HexRef,
    instanceId: string,
    anchor?: { x: number; y: number },
  ): boolean {
    if (onlineViewerReadOnly.value) return false
    if (!setup.finished) return false
    const unit = ownCounterAt(hex, instanceId)
    if (unit?.noncombatKind === 'air_base') {
      unitActionIntent.value = null
      unitActionHex.value = { ...hex }
      unitActionUnitId.value = instanceId
      closePopup()
      return true
    }
    if (openUnitActionAt(hex, instanceId)) return true
    if (anchor === undefined || !instanceId.startsWith('sp:')) return false
    return showCounterContext(hex, [instanceId], anchor)
  }

  /**
   * 专规 3.5：点中建造标记的**简易机场贴片** ⇒ 与普通空军基地一样打开驻机名册
   *
   * 标记不是算子（不进 `tokens`），故这里按绘制同源的贴片几何命中；点到同一格的别的区域仍走
   * 原有堆叠/移动分派。只在本方（轴方）基地可操作时接管，敌方观察视角保持只读信息。
   */
  function openConstructionMarkerAirstripAtPoint(world: { x: number; y: number }): boolean {
    if (onlineViewerReadOnly.value) return false
    if (!setup.finished || hotseat.viewerSide !== actingSide.value) return false
    /*
     * 用**完整**标记列表投影贴片，再按 badge.id 回查原标记。
     * 不能先 filter 出机场再投影：同格桥占槽位 0、机场占槽位 1 时，筛选后的数组会把机场
     * 重算到槽位 0，点真实机场贴片反而落空、点桥贴片却可能误开机场面板。
     */
    const badges = constructionMarkerBadges(workbench.constructionMarkerPieces)
    const badge = badges.find(
      (item) =>
        item.kind === 'airStrip' &&
        Math.hypot(world.x - item.center.x, world.y - item.center.y) <= item.side / 2,
    )
    if (badge === undefined) return false
    const piece = workbench.constructionMarkerPieces.find(
      (item) =>
        item.kind === 'airStrip' &&
        (badge.id === undefined || item.id === badge.id) &&
        item.hex.col === badge.hex.col &&
        item.hex.row === badge.hex.row,
    )
    if (piece === undefined) return false
    const base = workbench.ownAirBases.find(
      (item) => item.id === workbench.constructionMarkerAirBaseId(piece.id),
    )
    if (base === undefined) return false
    unitActionIntent.value = null
    unitActionHex.value = { ...base.hex }
    unitActionUnitId.value = base.id
    reduceTargetBaseId.value = null
    closePopup()
    return true
  }

  function canSelectCounterAt(instanceId: string): boolean {
    if (onlineViewerReadOnly.value) return false
    const unit = workbench.units.find((item) => item.instanceId === instanceId)
    return (
      setup.finished &&
      unit?.side === actingSide.value &&
      (unit.noncombatKind === 'air_base' || unitActionAvailableAt(instanceId))
    )
  }

  /**
   * H3（用户 2026-11-16）：**双击算子＝常用动作**（省掉"先进堆叠窗再点"）
   *
   *   · 本次移动中的算子 ⇒ 结束本次移动（与 Enter 同源 `finishMove`）；
   *   · 己方非战斗算子 / 设施 ⇒ 直接开它的动作会话（右键菜单里最常用的那一步）；
   *   · 己方战斗单位 ⇒ 直接取子（跳过堆叠窗；可落点高亮由 M1 的预演范围给）；
   *   · 敌方 / 空格 / 非闲置态 ⇒ 不抢这一击（null / false），照旧由单击路径处理。
   *
   * 本函数只调既有入口，不新写规则判定。
   */
  function onHexDoubleClick(hex: HexRef, world: { x: number; y: number }, scale: number): boolean {
    if (onlineViewerReadOnly.value) return false
    // 2026-12-08：已结束的移动与单击同口径——先收掉，再按闲置态双击
    if (workbench.moveInteraction?.finished === true) workbench.dismissFinishedMoveNow()
    reopenPickAfterRewind()
    const interaction = workbench.moveInteraction
    if (interaction === null && !isIdleForStack()) return false
    const token = hitHexToken({
      hex,
      group: stackTokensAt(hex),
      page: stackFanPageAt(hex),
      point: world,
      scale,
    })
    if (token === null || token.hiddenStack === true) return false
    if (interaction !== null) {
      if (!workbench.activeMoveUnits.some((unit) => unit.instanceId === token.id)) return false
      workbench.finishMove()
      expandedStack.value = null
      return true
    }
    if (token.side !== workbench.activeSide) return false
    if (openUnitActionAt(hex, token.id)) {
      expandedStack.value = null
      return true
    }
    /*
     * D1（用户 2026-11-17 实走）：非移动环节（A/B/D/F/H）双击单位＝只读查看。
     * 修前照样走 `clickHex` → `selectForMove`，被「本段没有移动环节（2.2）」拒掉；
     * 复核口径：规则拒绝只在真有动作意图时出现，看一眼不算。
     */
    if (!workbench.movementStepNow) {
      expandedStack.value = null
      return handleStackClick(hex, world, scale)
    }
    workbench.clickHex(hex)
    if (workbench.movePick !== null) {
      workbench.setMovePickIds([token.id])
      // B3：双击已取走这一枚 ⇒ 扇面收起，第二击在展开态里改过的选中集不作数
      stackSelection.value = [token.id]
      expandedStack.value = null
    }
    return true
  }

  /**
   * 条 19（A1）：**点地面格 ⇒ 空军任务入口**（target-first）的引导态
   *
   * 移动/轰炸环节点到「无己方地面算子、且有飞机按航程够得到」的地面格时置位，
   * 并把该格预填为 `airTargetHex`、打开空军工具 ⇒ `air` 会话弹出（AirPanel mission 段按航程列机）。
   * 一旦玩家勾选了参战机（`airMissionAirIds>0`）即由 watcher 清空（会话改由选机续跑）；
   * 取消会话 / 点别处也清。它只是**一次性引导触发**，不长期存活（区别于会存活的 `airTargetHex`）。
   */
  const airEntryTarget = ref<HexRef | null>(null)
  // 勾到第一架参战机 ⇒ 引导态使命完成，交棒给 airMissionAirIds（sync：本击内即交棒，测试可同步断言）
  watch(
    () => workbench.airMissionAirIds.length,
    (count) => {
      if (count > 0) airEntryTarget.value = null
    },
    { flush: 'sync' },
  )

  /**
   * **三操作统一流程（2026-11-10 规格）**：右键敌方目标 ⇒ 炮击 / 轰炸 / 低空扫射
   *
   * 三个操作共用同一骨架：选参战单位 → 分叉步（炮击＝补给 10.1b；空军＝空战/防空 14.2f）
   * → 结算收束。会话内容见 `OpsFlowPanel`；第 2/3 步复用既有 `BarragePanel` / `AirPanel`。
   */
  const opsFlow = ref<OpsFlowState | null>(null)

  /** 第 1 步：进入某个操作（入口判据已由 `workbench.*EntryEligible` 判过） */
  function openOpsFlow(kind: OpsFlowKind, hex: HexRef): boolean {
    if (kind === 'barrage') {
      /*
       * 10.0d：目标格先定；10.0c：整体目标**预先指定**（有敌战斗单位打单位，否则打敌方空军基地）。
       * 用户口径（2026-11-12）：设施炮击是合法操作，不再把炮击限制成只能打单位。
       */
      if (!workbench.prepareOpsBarrage(hex, workbench.defaultBarrageTargetKindAt(hex))) return false
    } else {
      // 14.2e：轰炸 / 低空扫射都走空军任务链（任务类型在 0 步定）
      workbench.clearAir()
      workbench.setAirActive(true)
      workbench.setAirMissionKind(kind === 'bombing' ? 'barrage' : 'hip_shoot')
      if (!workbench.setAirTargetFromText(`${hex.col}.${hex.row}`)) return false
      /*
       * 10.0d / 10.0c：空军轰炸同样要**预先指定整体目标**（战斗单位或空军基地），
       * 表随目标（10.0a / 10.0c）。修前这里不落目标格与目标类别 ⇒ 恒用残留的
       * `combatUnits`，基地格永远走不到 10.0c-A 的降级与逐机掷骰。
       * 低空扫射（14.7d）只打地面单位 ⇒ 固定回战斗单位，避免继承上一场的设施选择。
       */
      workbench.pickBarrageTargetAt(hex)
      workbench.setBarrageTargetKind(
        kind === 'bombing' ? workbench.defaultBarrageTargetKindAt(hex) : 'combatUnits',
      )
    }
    opsFlow.value = { kind, targetHex: { col: hex.col, row: hex.row }, step: 1 }
    closePopup()
    return true
  }

  /** 第 1 步 → 第 2 步（炮击：宣布后进 10.1b 补给；空军：宣布 + 自动结算到**面板 2**） */
  function advanceOpsFlow(): boolean {
    const flow = opsFlow.value
    if (flow === null || flow.step !== 1) return false
    if (flow.kind === 'barrage') {
      if (!workbench.beginBarrageNow()) return false
      opsFlow.value = { ...flow, step: 2 }
      return true
    }
    /*
     * 用户 2026-11-12：空军先**宣布**再自动连跑。
     * 修前只有整段 `runAirMissionNow` 成功才进第 2 步 ⇒ 自动连跑在轰炸战果处停住时
     * 面板仍停在第 1 步（`BarragePanel` 的受损选择从此不可达，K4）。
     * 现在宣布成功即进第 2 步，连跑的成功与否只决定停在哪一子步。
     * 2026-11-15：连跑止于**面板 2（任务结算）**，由玩家点「结算任务」再进返航。
     */
    if (!workbench.beginAirMissionNow()) return false
    opsFlow.value = { ...flow, step: 2 }
    workbench.runAirMissionNow()
    return true
  }

  /**
   * C4（用户 2026-11-17 实走）：**炮击结算结果行**
   *
   * 实走现场：确认支付后无损失/设施结果把整窗收掉，玩家在面板上看不到掷骰与 DG；
   * 结果只在「战报」里。口径与 S1 一致：结算后就地留一行，再收窗。
   * 数据全部取 `workbench.barrageSummary`（与战报同一份投影），不另算。
   */
  function barrageResultLine(): string {
    const summary = workbench.barrageSummary
    if (summary === null) return '本次炮击已结算'
    const parts: string[] = []
    if (summary.die !== null)
      parts.push(
        `掷骰 ${summary.die}${summary.halfDie === null ? '' : `（取整 ${summary.halfDie}）`}`,
      )
    if (summary.finalColumn !== undefined) parts.push(`最终列 ${summary.finalColumn}`)
    if (summary.code !== null) parts.push(`格值 ${summary.code}`)
    parts.push(`扣 ${summary.costT} T`)
    if (summary.facilityOutcome !== null && summary.facilityOutcome !== undefined)
      parts.push(summary.facilityOutcome.detail)
    else if (summary.unitOutcome !== null && summary.unitOutcome !== undefined) {
      parts.push(summary.unitOutcome.dg ? '目标格 DG' : '无 DG')
      if (summary.unitOutcome.stepLosses > 0)
        parts.push(`损失 ${summary.unitOutcome.stepLosses} 点`)
    }
    return parts.join(' · ')
  }

  /**
   * 炮击第 2 步：确认支付 ⇒ **自动走完横移与掷骰**
   *
   * 用户口径（2026-11-12）：不再有中间的横移 / 掷骰 / 结果分步块。
   * 有军力损失时停在 `step 3` 让玩家选受损单位；其余结果进 `step 4` 就地给结果行（C4）。
   */
  function confirmOpsBarrageSupply(): boolean {
    const flow = opsFlow.value
    if (flow === null || flow.kind !== 'barrage' || flow.step !== 2) return false
    if (!workbench.confirmBarrageSupplyStep()) return false
    const result = workbench.runBarrageResolution()
    if (result === 'failed') return false
    if (result === 'loss') {
      opsFlow.value = { ...flow, step: 3 }
      return true
    }
    opsFlow.value = { ...flow, step: 4, result: barrageResultLine() }
    return true
  }

  /** 炮击第 3 步：选完受损单位 ⇒ 进「已结算」结果行（10.0a / C4） */
  function confirmOpsBarrageLoss(): boolean {
    const flow = opsFlow.value
    if (flow === null || flow.kind !== 'barrage' || flow.step !== 3) return false
    if (!workbench.confirmBarrageLossNow()) return false
    opsFlow.value = { ...flow, step: 4, result: barrageResultLine() }
    return true
  }

  /** 取消整单（用户口径：已选炮兵与已扣补给都退回原状） */
  function cancelOpsFlow(): boolean {
    const flow = opsFlow.value
    if (flow === null) return false
    if (flow.kind === 'barrage') workbench.cancelOpsBarrage()
    else {
      workbench.clearAir()
      // 用户 2026-12-04：取消空军整单＝本趟结束，工具与巡逻区一起收起
      workbench.setAirActive(false)
    }
    opsFlow.value = null
    return true
  }

  /** 结算完成 ⇒ 自动收束会话（流程一结束即消失） */
  function finishOpsFlow(): void {
    opsFlow.value = null
  }

  /*
   * 炮击第 2 步的地图点选：点高亮的补给站即付款来源（12.3a / 10.1b）
   *
   * 判据取自 `barrageSupplyDumpChoices`（同一来源 + 每个参炸单位拖得到）；
   * 同格多站（专规 3.4b 拆分）时优先点中的那枚令牌对应的站，找不到就取第一座。
   */
  function pickOpsBarrageSupplyAt(hex: HexRef): boolean {
    const flow = opsFlow.value
    if (flow === null || flow.kind !== 'barrage' || flow.step !== 2) return false
    const dumps = workbench.barrageSupplyMapDumps.filter(
      (item) => item.dump.hex.col === hex.col && item.dump.hex.row === hex.row,
    )
    if (dumps.length === 0) return false
    workbench.toggleBarrageSupplyDump(dumps[0]!.dump.id)
    return true
  }

  /** 炮击第 1 步：参炸炮兵所在格（地图同步高亮） */
  const opsBarrageUnitHexes = computed<HexRef[]>(() => {
    const flow = opsFlow.value
    if (flow === null || flow.kind !== 'barrage' || flow.step !== 1) return []
    return workbench.barrageUnitIds.flatMap((id) => {
      const unit = workbench.units.find((item) => item.instanceId === id)
      return unit === undefined ? [] : [unit.hex]
    })
  })

  /** 炮击第 2 步：可用补给站所在格（地图高亮） */
  const opsBarrageSupplyHexes = computed<HexRef[]>(() => {
    const flow = opsFlow.value
    if (flow === null || flow.kind !== 'barrage' || flow.step !== 2) return []
    return workbench.barrageSupplyMapDumps.map((item) => item.dump.hex)
  })

  /**
   * 动作窗的**目标格**（2026-11-26 用户要求「地图上的格子要高亮」）
   *
   * 只画本窗此刻要落的那一格，不铺候选全集（候选另有 `pickCandidateHexes` 的角标机制）。
   * 来源与窗口内「目标格」同一字段，避免窗里写 36.13、图上还亮着上一格。
   */
  const actionTargetHexes = computed<HexRef[]>(() => {
    const intent = unitActionIntent.value
    if (intent === null) return []
    if (intent.only === 'hedgehog') {
      const hex = workbench.hedgehogTargetHex
      return hex === null ? [] : [hex]
    }
    if (intent.only === 'airstrip') {
      const hex = workbench.constructionTargetHex
      return hex === null ? [] : [hex]
    }
    if (intent.only === 'reduce') return unitActionHex.value === null ? [] : [unitActionHex.value]
    if (intent.only === 'marker') {
      const hex = workbench.constructionMarkerTargetHex
      return hex === null ? [] : [hex]
    }
    return []
  })

  /**
   * 2026-11-26：右键已选中的**具工程能力单位** ⇒ 地图上直接铺出它此刻能施工的**格全集**
   *
   * 与「窗口里再列一遍全部工程兵」互斥：玩家已经在右键时选定了施工者，这里只回答"它能动哪些格"。
   * 目标格一旦点定，就不再铺全集，只留 `actionTargetHexes` 那一格 + 之后的付款站高亮。
   */
  const engineerActionCandidateHexes = computed<readonly HexRef[]>(() => {
    const intent = unitActionIntent.value
    if (intent === null) return []
    if (intent.only === 'airstrip') {
      return workbench.constructionTargetHex === null
        ? workbench.airConstructionCandidateHexes(workbench.airConstructionTask)
        : []
    }
    if (intent.only === 'hedgehog') {
      return workbench.hedgehogTargetHex === null
        ? workbench.hedgehogCandidateHexes(workbench.hedgehogWindowTask)
        : []
    }
    return []
  })

  /** 地图多格高亮 = 既有「待点格」＋ 炮击第 1 步的参炸炮兵格 ＋ 动作窗目标格 */
  const mapHighlightHexes = computed<readonly HexRef[]>(() => {
    const seen = new Set<string>()
    const out: HexRef[] = []
    for (const hex of [
      ...workbench.variableExitPickHexes,
      ...opsBarrageUnitHexes.value,
      ...engineerActionCandidateHexes.value,
      ...actionTargetHexes.value,
    ]) {
      const key = `${hex.col}.${hex.row}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(hex)
    }
    return out
  })

  /**
   * 格上短标注
   *
   * 用户 2026-11-16 报告 #2：补给站持仓文本已统一由「可选补给源」角标承载
   * （`overlay.supplyPay`）⇒ 这里不再另画一套，免得同屏两套视觉。
   */
  const mapHexLabels = computed<readonly { hex: HexRef; text: string }[]>(() => [])

  watch(
    () => {
      const flow = opsFlow.value
      if (flow === null) return false
      if (flow.kind === 'barrage') {
        return flow.step === 2 && workbench.barrageState?.finished === true
      }
      /*
       * 用户 2026-11-13：空军不再靠 `flow.step` 推进（选机并入面板 1）⇒
       *   收束只看任务本身是否 finished，不能因为 step 停在 1 就让会话框挂着。
       */
      return workbench.airState?.finished === true
    },
    (finished) => {
      if (finished) opsFlow.value = null
    },
  )

  /** 命中与渲染共用同一份令牌，包含 SP 合并算子。 */
  function stackTokensAt(hex: HexRef): UnitToken[] {
    return visibleTokens.value.filter(
      (token) => token.hex.col === hex.col && token.hex.row === hex.row,
    )
  }

  /** 该格的可见算子实例 id（展开默认全选与命中都用它） */
  function stackTokenIdsAt(hex: HexRef): string[] {
    return stackTokensAt(hex).map((token) => token.id)
  }

  // 小窗和底栏共用清单。独立马车、卡车可单独勾选，不改整格默认参移名单。
  function isGroundStackUnit(token: UnitToken): boolean {
    return (
      token.air !== true &&
      (token.combat === true ||
        token.noncombatKind === 'organic_truck' ||
        token.noncombatKind === 'transport_point')
    )
  }

  /**
   * 下方堆叠栏（`StackTray`）摆的是什么 —— **全系统的唯一一份算子清单**
   *
   * 2026-12-05（用户）：「非具体任务时，给玩家展示的堆叠栏只需要下方一条」。
   * 于是本栏必须**列全**该格算子（含没被选中的），未选者由组件压暗、点一枚即勾选
   * ——否则一旦取消勾选，这一枚就从栏里消失，再也点不回来（6.1 取子会断）。
   *
   * 地面清单按 4.9a 裁剪，不展示敌方隐藏堆叠。空军走 14.2a 面板。
   *
   * ★ 2026-12-11（用户）：补员算子在 13.5a 里要走到被打残单位所在格去做盘面补步，
   *   已进可开拔集（`movePickPoolAt`）；若这里仍把它们滤掉，玩家就只能在地图上盲点，
   *   取消勾选后也点不回来 —— 故此栏按"可开拔即列出"补齐补员算子。
   */
  /**
   * 2026-12-05（用户）：「选中堆叠移动时，下方堆叠栏就该是**那一堆**的单位；取消选中就停下」
   *
   * 移动交互在跑时，栏里摆的**不是**起始格的"全部算子"，而是本次移动里还能动的这一批
   * （`overrunCandidateUnits` 已经把"因 4.5a 停车但仍可突袭"者算进来）。
   */
  const stackTrayMovingIds = computed<string[]>(() => {
    if (workbench.moveInteraction === null || workbench.moveInteraction.finished) return []
    return workbench.overrunCandidateUnits.map((unit) => unit.instanceId)
  })

  const stackTrayTokens = computed<UnitToken[]>(() => {
    /*
     * 移动中：按**这些单位此刻所在的格**取令牌（堆叠走了一格就不再在起始格里）。
     * 拿到后按移动顺序排列，不按格子顺序——栏里就是这一堆的名单。
     */
    const movingIds = stackTrayMovingIds.value
    if (movingIds.length > 0) {
      const tokens = new Map<string, UnitToken>()
      for (const id of movingIds) {
        if (tokens.has(id)) continue
        const unit = workbench.units.find((item) => item.instanceId === id)
        if (unit === undefined) continue
        const token = stackTokensAt({ col: unit.hex.col, row: unit.hex.row }).find(
          (item) => item.id === id,
        )
        if (token !== undefined) tokens.set(id, token)
      }
      return [...tokens.values()]
    }
    const hex = activeHex.value ?? expandedStack.value?.hex ?? popup.value?.hex ?? null
    if (hex === null) return []
    return stackTokensAt(hex).filter(
      (token) => token.hiddenStack !== true && isGroundStackUnit(token),
    )
  })

  /** 堆叠栏里可点选的那一批（本方；敌方与设施只作查看） */
  const stackTraySelectableIds = computed<string[]>(() =>
    stackTrayTokens.value
      .filter((token) => token.side === hotseat.viewerSide)
      .map((token) => token.id),
  )

  /**
   * 该 id 所对应的算子**是否参与本环节**（B9 的核心接线）
   *
   * 用户口径：「**不参与环节的算子无法点击**」——判据是 B7 的 `participatesIn`（唯一谓词），
   * 本处只做"从令牌 id 找回算子"这一步搬运，不自己判规则。
   * 找不到算子（例如该令牌不是地面算子）⇒ 视为不参与，避免"点了个不存在的东西还放行"。
   */
  function participatesNow(unitId: string): boolean {
    const unit = workbench.units.find((item) => item.instanceId === unitId)
    if (unit === undefined) return false
    return workbench.participatingUnitIds.includes(unitId)
  }

  /**
   * 这一格此刻有没有**本方设施**的动作（A 段：空军基地整备 15.1；移动段：补给站 / 工事…）
   *
   * 用户 2026-11-14：同格停着飞机时，点到的往往是飞机令牌——若这一击被「不参与本环节」吞掉，
   * 被飞机压住的空军基地就再也选不到（整备入口出不来）。有设施动作时**让路**，
   * 由格分派开堆叠小窗，玩家从窗里选到设施（与 9.1b 敌方图徽让路同型）。
   */
  function hexFacilityActionNow(hex: HexRef): boolean {
    return stackTokensAt(hex).some((token) => {
      if (token.side !== workbench.activeSide) return false
      const unit = workbench.units.find((item) => item.instanceId === token.id)
      if (unit === undefined || unit.noncombatKind === null) return false
      return unitActionAvailableAt(token.id)
    })
  }

  /** 该格的可见算子实例 id（展开默认全选与命中都用它） */

  /** 该格是否有「取子清单」（6.1f：引擎侧那份真正的参与集合） */
  function movePickHere(hex: HexRef): boolean {
    const pick = workbench.movePickHex
    return pick !== null && pick.col === hex.col && pick.row === hex.row
  }

  /**
   * 该格此刻是不是一次移动的**合法落点**
   *
   * 用户 2026-11-18：待开拔/移动中点到目标格（哪怕格内有己方单位）都应当**走进那一格**；
   * 堆叠选中只留给「没有待定落点」的情形。判据只读引擎已算好的可到达范围，不另算规则。
   */
  function moveDestinationAt(hex: HexRef): boolean {
    if (workbench.moveInteraction === null && workbench.movePick === null) return false
    if (movePickHere(hex)) return false
    return workbench.groupReachable.hexes.some(
      (node) => node.hex.col === hex.col && node.hex.row === hex.row,
    )
  }

  /**
   * 摊开某格（**默认全选**——用户 2026-11-10 恢复）
   *
   * ★ 2026-11-10 用户口径：堆叠窗口「列全 + 默认全选」。摊开即把该格**本方全部可开拔算子**
   * 选进 `stackSelection`（地图扇面金环），点某一枚仍可取消/恢复。
   * 候选集＝该格**可开拔的本方战斗单位 ∪ 编内卡车**（SP / 补给站等非战斗不进默认集；
   * 已结束移动者由 `movePickPoolAt` 剔除；**补员算子可开拔但默认不选**，2026-12-12）。
   */
  function expandStackAt(hex: HexRef): void {
    /*
     * #12：默认全选＝该格**可开拔的本方战斗单位**（补给站 / SP 等非战斗不进默认集）；
     * 非战斗仍列在堆叠窗里，玩家显式点它才进集合。默认集由 store 的同一份投影给出，
     * 避免这里再写一条"哪些算战斗单位"的判据。
     *
     * ★ 用户 2026-11-18：**编内卡车**不是战斗单位，但它跟着编队走 ⇒ 两条分支（≤4 / >4）
     *   都默认选中它。「默认全选该格可操作地面单位」＝战斗单位 ∪ 编内卡车。
     */
    const baseIds = workbench.defaultMovePickIdsAt(hex)
    const truckIds = stackTokensAt(hex)
      .filter(
        (token) =>
          token.hiddenStack !== true &&
          token.side === actingSide.value &&
          token.noncombatKind === 'organic_truck',
      )
      .map((token) => token.id)
    const ids = [...new Set([...baseIds, ...truckIds])]
    // 用户 2026-11-18：初设期摊开只做选中，不建待开拔集（也就不投移动力范围）
    if (workbench.initialSetupInProgress) {
      stackSelection.value = defaultSelectionOf(ids)
      expandedStack.value = { hex: { col: hex.col, row: hex.row }, page: 0 }
      activeHex.value = { col: hex.col, row: hex.row }
      return
    }
    /*
     * ★ 2026-12-12（用户「默认不选补员单位」）：这一格**只有补员**（没有战斗单位/编内卡车）⇒
     *   默认集为空。此时**不建作业**：`beginMovePick` 收到空集会把"池里最后一枚"顶上来，
     *   等于又默认选了一枚补员。摊开只负责"列出来"，玩家点那一枚补员（`selectStackChip`
     *   的就地重合路径）才起作业。
     */
    if (ids.length === 0) workbench.cancelMovePick()
    else workbench.beginMovePick(hex, ids)
    /*
     * 默认全选：选中集与 `movePick.ids` 同源（只有一份状态）。
     * 该格没有本方算子时 `beginMovePick` 清空清单 ⇒ 选中集为空（没有可选对象）。
     */
    stackSelection.value = defaultSelectionOf(
      ids.length === 0 ? [] : (workbench.movePick?.ids ?? []),
    )
    expandedStack.value = { hex: { col: hex.col, row: hex.row }, page: 0 }
    activeHex.value = { col: hex.col, row: hex.row }
    /*
     * ★ B26：**不再 `closePopup()`**。小窗里那一块「选择要一起开拔的单位（6.1）」
     *   （含「开始移动」按钮）正是这一格的确认入口；摊开时把它关掉，玩家就只能靠
     *   再点一次格子去碰运气（修前就是这样，也是"只动第一枚"的观感来源之一）。
     */
  }

  /**
   * 2026-12-05（用户第二次收口）：**点这一枚＝它停下**（堆叠栏与地图上那一枚同一入口）
   *
   * 用户口径：「玩家在移动时，如果单位停在某个格子时，玩家点击该单位堆叠栏或者地图上的
   * 图片即可停止移动，突袭也是……玩家只要点堆叠栏的单位就能让单位停下不参与突袭，
   * 不用额外设置，因为按规则堆叠中单位不突袭就只能停下」。
   *
   *   · 仍能走的 ⇒ 6.1f 就地放下（其余继续走），全部放完即本次移动收束（不再另设结束键）；
   *   · 4.5a-A 已被迫停车的那一枚 ⇒ 点它＝在「结束移动」这一支上收工（它本就 `movementEnded`），
   *     最后一枚停稳后同样收束。
   */
  function stopMovingUnitNow(id: string): boolean {
    if (onlineViewerReadOnly.value) return false
    const interaction = workbench.moveInteraction
    if (interaction === null || interaction.finished) return false
    if (!workbench.overrunCandidateUnits.some((unit) => unit.instanceId === id)) return false
    const unit = workbench.units.find((item) => item.instanceId === id)
    if (unit === undefined) return false
    stackSelection.value = []
    /*
     * 4.5a-A：已被迫停车的轮式单位仍挂突袭资格（有 MP 仍可突袭，8.1a）——点它＝选
     * 「结束移动」这一支，由 `dropUnitFromMove` 销掉 ZOC 账本、退出候选；同格其余单位照常走。
     */
    return workbench.dropUnitFromMove(id)
  }

  // 撤回起点仍可直接点目的格重走。再次选子时才退回取子清单，
  // 与刚手动确认开拔（同样是零步，但允许主动停车）区分开。
  let rewoundToStart = false
  function reopenPickAfterRewind(): void {
    const move = workbench.moveInteraction
    if (!rewoundToStart || move === null || !workbench.canAbortMove) return
    // 装卸有独立撤销账，不能因换选顺带退掉载荷和补给。
    if (workbench.transportHandlingUndo.length > 0 || !workbench.abortMoveNow()) return
    workbench.beginMovePick(move.start, move.unitIds)
    activeHex.value = { ...move.start }
    stackSelection.value = [...(workbench.movePick?.ids ?? [])]
  }

  /*
   * 2026-12-08（用户 2026-12-07 PvE 实测）：**一次移动收束 ⇒ 堆叠栏一并收起**
   *
   * 修前这里反着做：收束那一下把锚点挪到「本次移动单位此刻所在的格」，栏于是继续挂在屏上。
   * 实机观感是「单位行动完了，栏还停在上一堆」；而随后点新格时，`isIdleForStack()` 又因
   * `moveInteraction` 仍是 `finished` 的旧对象而判成"有交互"，那一击被 `clickHex` 的
   * 惰性收尾吞掉 ⇒ 新格也不出栏（必须长按某枚、借 `popup` 的锚点补回来）。
   *
   * 现在的口径：收束＝这一格不再需要栏。点新格由 `onHexClick` 的常规摊开/开窗重新建锚点；
   * 想再看刚停下的那一堆，点它所在的格即可（同一条点格路径）。
   */
  watch(
    () => workbench.moveInteraction,
    (next, prev) => {
      rewoundToStart =
        next !== null &&
        !next.finished &&
        next.steps.length === 0 &&
        prev !== null &&
        prev.steps.length > 0 &&
        next.unitIds === prev.unitIds
      if (next === null || next.finished !== true) return
      if (prev !== null && prev !== undefined && prev.finished === true) return
      expandedStack.value = null
      activeHex.value = null
      stackSelection.value = []
    },
    { flush: 'sync' },
  )

  /**
   * 批 F（用户 2026-11-16）：**堆叠栏里直接点选单位**
   *
   * 与地图上点算子共用同一份选中集（`stackSelection`），不再要求先展开/先进 6.1 取子。
   * 有取子清单的格同步回引擎（6.1f），战斗/炮击环节同步参与者 —— 三处仍是同一口径。
   */
  function selectStackChip(id: string): boolean {
    // 联机只读：堆叠栏可查看，但不能把任何算子加入选择集/任务。
    if (onlineViewerReadOnly.value) return false
    reopenPickAfterRewind()
    /*
     * 2026-12-05（用户）：「取消选中就停下」「点堆叠栏的单位就能让单位停下不参与突袭」——
     * 已开拔、正在移动时，栏里点掉一枚＝这一枚**就地放下**（6.1f；也是 8.1g/h 的"留驻"），
     * 点掉最后一枚＝这一堆不再移动（本次移动收束）。不再走"只改选中集"那一路，
     * 否则栏里压暗了、盘面上却还在走（状态与画面两套）。
     */
    if (stackTrayMovingIds.value.includes(id)) return stopMovingUnitNow(id)
    /*
     * 2026-12-05（用户）：堆叠清单只剩下方一条 ⇒ 以**摊开的那一格**为准；
     * 没有摊开时退回小窗那一格（两处指向同格，切换不会串格）。
     */
    const hex = activeHex.value ?? expandedStack.value?.hex ?? popup.value?.hex ?? null
    if (hex === null) return false
    /*
     * 用户 2026-11-18：飞机堆叠窗里的 chip **可选中**——选中即进 14.2 的任务飞机名单
     * （逐架过 14.1a / 14.2a / 14.2e / 14.2f 的既有闸门）。整备段的勾选仍走 15.1 的复选框。
     */
    const air = workbench.airUnitsAt(hex, hotseat.viewerSide).find((item) => item.instanceId === id)
    if (air !== undefined) {
      if (workbench.phase === 'aircraftRefit') return false
      workbench.toggleAirMissionUnit(id)
      stackSelection.value = workbench.airMissionAirIds.includes(id) ? [id] : []
      return true
    }
    const token = stackTokensAt(hex).find((item) => item.id === id)
    if (token === undefined || token.hiddenStack === true) return false
    // 只认底栏列出的本方单位。
    if (!stackTraySelectableIds.value.includes(id)) return false
    /*
     * ★ 2026-12-06（用户「彻底解决」）：**作业被显式关掉之后再点这一枚 ⇒ 就地重新立起来**
     *
     * Esc / × / 换格 会把 `movePick` 整个销毁（那是对的：作业不在了）。但玩家随后又点回
     * 同一格的那一枚时，若只补 `stackSelection`，`movePickHere` / 预览交互 / 移动会话都不成立
     * ——栏里图标亮着、地图上没有可落点、点相邻格也走不动，等于一条死路。
     * 这里在**移动环节**（闸门 + 显示判据同源）把作业按这一枚重建，恢复「点回来即重新选上」。
     */
    if (
      workbench.movePick === null &&
      workbench.moveRangeDisplayLive &&
      workbench.actionAllowedNow('move.order')
    ) {
      workbench.beginMovePick(hex, [id])
      /*
       * 作业一立起来就会话随之出现，而 `watch(session)` 会把同屏的小窗收掉（两框不同屏）。
       * 栏的格锚不能只靠那个小窗 ⇒ 同时把这一格**展开**：从此栏跟的是"这一格"，
       * 会话出现/收起都不再影响它在不在。
       */
      if (workbench.movePick !== null && expandedStack.value === null) {
        expandedStack.value = { hex: { col: hex.col, row: hex.row }, page: 0 }
      }
    }
    stackSelection.value = toggleSelection(stackSelection.value, id)
    if (movePickHere(hex)) workbench.setMovePickIds(stackSelection.value)
    /*
     * 2026-12-05（用户）：「取消选中就停下」——待开拔清单点空 ＝ 这一堆本次不开拔。
     *
     * ★ 2026-12-06：**点空只清名单，不销毁作业**。作业（`movePick` 连同它的锚点格）一旦被
     *   `cancelMovePick()` 销毁，`movePickHere` / `movePickPreviewInteraction` / 移动会话三处
     *   全断，玩家点回来只剩"图标亮、不能走"（修前实测）。空集是合法状态（再点即恢复），
     *   销毁只由 Esc / × / 换格这类显式动作触发（见 `cancelSession` 的 move 分支）。
     */
    if (combatSelectionLive.value) workbench.syncCombatParticipants(hex, stackSelection.value)
    if (workbench.barrageActive) workbench.syncBarrageParticipants(hex, stackSelection.value)
    return true
  }

  /**
   * 批 F：堆叠栏内右键
   *
   * 右键的那一枚**在已选集合里且集合 ≥2** ⇒ 出这些单位**共用**的菜单（交集，见 `contextOptions`）；
   * 否则出这一枚自己的菜单。与地图右键的"单枚 / 选中集合"分工一致。
   */
  function openStackChipContext(
    hex: HexRef,
    id: string,
    anchor: { x: number; y: number },
  ): boolean {
    if (onlineViewerReadOnly.value) return false
    if (stackSelection.value.length > 1 && stackSelection.value.includes(id)) {
      return showCounterContext(hex, stackSelection.value, anchor)
    }
    return openUnitContext(hex, id, anchor, { fromStackWindow: true })
  }

  /** 收起展开（**不清选择集**：用户口径下 Esc 只收展开） */
  function collapseStack(): boolean {
    // 2026-12-07：只有窗、没摊开 ⇒ 这一击归 `closePopup`（否则第一击 Esc 被这里吞掉，菜单不关）
    if (expandedStack.value === null && popup.value !== null) return false
    if (expandedStack.value === null && activeHex.value === null) return false
    expandedStack.value = null
    // 2026-12-07：栏的独立锚点一并收（Esc/换段＝这一格的名单不再留着）
    activeHex.value = null
    return true
  }

  /**
   * 清空选择集（会话结束 / 切方 / 换环节时调用，避免残留导致下一步误操作）
   *
   * ★ 现在是**自动**的：见下面的 `watch`（用户口径 §4.2③「会话结束、切方、换环节时**自动**清空选择集」）。
   * 之所以要自动而不能靠人记得清：摊开的选择集**就是下一步动作的参与集合**，跨段残留会让
   * 「上一段挑好的那几枚」被当成这一段的参与者——这是最容易发生、也最难察觉的一类误操作。
   */
  function clearStackSelection(): void {
    stackSelection.value = []
  }

  /**
   * 换回合 / 换段 / 换方 ⇒ 把地图上的**界面态**一并收束
   *
   * 清三样：摊开的选择集、摊开的格子、就地小窗。它们都是"上一步的现场"，
   * 留着只会误导（尤其是选择集，见上）。
   *
   * 判据用 `workbench` 的四个投影（回合号 / 阶段 / **环节** / 行动方）——它们本身就来自会话记录，
   * 故这条 watch 同时覆盖"点进入下一环节"与"手动切方/切段（引擎验证页）"两条路径。
   * D4：**段内的环节链**（B6：如 C 段突围→模式与移动、F 段炮击→战斗）也并入键——
   * 修前只比段，段内换环节时选择集与摊开态会残留到下一环（"上一环挑好的那几枚"被当成这一环的参与者）。
   */
  watch(
    () =>
      `${workbench.turn}|${workbench.phase}|${workbench.segmentStep?.id ?? workbench.segmentStepIndex}|${workbench.activeSide}|${hotseat.viewerSide}`,
    () => {
      clearStackSelection()
      collapseStack()
      closePopup()
      // 9.12：换回合/换段/换方 ⇒ 把"现在给谁选落点"的**人工指认**清掉，回到兜底
      // （第一个未选落点者）。不清的话，同一段里连打第二场时，上一场点过的那个单位 id
      // 只要恰好也在新名单里就会"复活"成当前焦点，而玩家并没指认它。
      retreatUnitId.value = null
      /*
       * C4：已结算的结果行只留在本次操作所在的环节里。
       * 点「进入下一环节」后若还把上一场的掷骰结果挂在屏上，就成了跨段残影。
       */
      if (opsFlow.value !== null && opsFlow.value.step === 4) opsFlow.value = null
    },
  )

  /** 该格是否正处于展开态 */
  function isStackExpanded(hex: HexRef): boolean {
    const state = expandedStack.value
    return state !== null && state.hex.col === hex.col && state.hex.row === hex.row
  }

  /** 该格当前画到第几页（常态摊开：没翻过页就是第 0 页） */
  function stackFanPageAt(hex: HexRef): number {
    const state = expandedStack.value
    return state !== null && state.hex.col === hex.col && state.hex.row === hex.row ? state.page : 0
  }

  /**
   * 常态摊开下的点击分派（世界坐标）——返回 true 表示"这一击已由某一枚算子/角标消化"
   *
   * 用户 2026-11-10：格内多枚**常态摊开**（不需要点击），所以"点某一枚"必须落到**具体算子**：
   * · 点到某一枚 ⇒ 闲置态**以这一枚开拔**（单体，不再整格全选），其余情境按原口径**切换**选择；
   * · 点到分页角标 ⇒ 翻页；
   * · 点到格内空白 ⇒ 不消化（交回"点格"分支：整格全选 + 开堆叠窗口）。
   *
   * 只在"这一击属于选算子"的情境下接管：闲置、9.1 选攻方、轰炸选参炸者。
   * 移动中踩格 / 撤退落点 / 空军任务格等"点格即执行"的入口不受影响。
   */
  function handleStackClick(
    hex: HexRef,
    world: { x: number; y: number },
    scale: number,
    anchor?: { x: number; y: number },
  ): boolean {
    const liveForStack =
      isIdleForStack() ||
      combatSelectionLive.value ||
      (workbench.barrageActive && workbench.barrageState === null) ||
      // 9.12g-D 战后推进：逐枚点攻方算子即存退（见下面 advancing 分支）
      isAdvancingNow()
    if (!liveForStack) return false
    /*
     * 2026-11-18：移动的合法落点**优先**——点在目标格里的己方令牌上也只能是「走到这一格」，
     * 不许被堆叠命中改写成"把这一格选出来"（用户走查①）。
     */
    if (moveDestinationAt(hex)) return false
    // B26：与渲染同一份令牌（含飞机）⇒ 命中的槽位就是画在那儿的算子
    const all = stackTokensAt(hex)
    const tokens = all.filter((token) => token.hiddenStack !== true)
    if (tokens.length === 0) return false
    const token: UnitToken | null = hitHexToken({
      hex,
      group: all,
      page: stackFanPageAt(hex),
      point: world,
      scale,
    })
    /*
     * 批 E：设施已从扇面拆出（左下角常显），翻页角标只属于**地面**扇面 ——
     * 飞机与 HQ 不再参与地面堆叠（用户 2026-11-18），故分页判据也只数地面枚数。
     */
    const others = tokens.filter(
      (item) => !isFacilityToken(item) && item.air !== true && item.hq !== true,
    )
    let nextPage: number | null = null
    if (others.length >= STACK_FAN_MIN_TOKENS) {
      const layout = stackFanLayout({
        hex,
        total: others.length,
        page: stackFanPageAt(hex),
        order: stackFanOrder(others),
      })
      const hit = hitStackFan({ layout, point: world, scale })
      if (hit?.kind === 'page') nextPage = hit.nextPage
    }
    if (nextPage !== null) {
      expandedStack.value = { hex: { col: hex.col, row: hex.row }, page: nextPage }
      return true
    }
    if (token === null) return false
    /*
     * 2026-12-07：**点中这一格的某一枚 ⇒ 堆叠栏就摆这一格**（修前这一击只改选择集/起移动，
     * 从不建锚点 ⇒ 栏整条不渲染）。锚点独立于 `expandedStack`（那只记页码），关窗/起会话都不清它。
     */
    activeHex.value = { col: hex.col, row: hex.row }
    /*
     * 2v2 席位闸门：同方另一席的算子可查看，但不能由本席选中移动/战斗。
     * 只读查看走堆叠小窗；不改 `stackSelection`，避免后续动作误把别席算子当成本席选中。
     *
     * 战斗例外（§M3 跨席联合进攻）：9.1 选攻方与 9.5b 改参战名单期间，同方另一席的算子
     * 允许进入金框选择集；它只作为加入攻方参与本次战斗，战斗仍由当前窗口席发起和结算。
     */
    if (
      token.side === workbench.activeSide &&
      !workbench.canControlUnit(token.id) &&
      !combatSelectionLive.value
    ) {
      workbench.pushLog(
        'warning',
        `${token.name ?? token.label} 归同方另一席指挥，本席只读（2v2 分区）`,
        '4.9a',
      )
      openPopup(hex, anchor?.x ?? 0, anchor?.y ?? 0)
      return true
    }
    /*
     * 9.12g-D 战后推进：**点哪一枚攻方算子就存/退哪一枚**。
     *
     * 修前只有「点防御格＝整格全选/全消」一条入口（用户 2026-11-23 实盘：整格全亮，分不出谁会被推进）。
     * 推进与否本来就由 9.12g-D 逐单位选择，故这里落成单位级切换；点防御格仍保留「全选」的快捷方式。
     * 不在候选里（未付补给 / 不可移动 / 已撤退）的算子按 9.12g-A / 9.12b 给一行原因，不静默吞掉。
     */
    if (isAdvancingNow()) {
      const choice = workbench.combatAdvanceChoices.find(
        (item) => item.unit.instanceId === token.id,
      )
      if (choice === undefined) return false
      if (choice.disabledReason !== null) {
        workbench.pushLog(
          'warning',
          `${choice.unit.name} 不能推进：${choice.disabledReason}`,
          '9.12g',
        )
        return true
      }
      workbench.toggleAdvanceUnit(token.id)
      return true
    }
    /*
     * 初设 †：点堆叠里的这一枚 ⇒ 选中并把它的 ±1 候选铺到地图（拖/点散开）。
     * 这类单位不列进初设栏，只在盘面堆叠里操作。
     */
    if (setup.beginStackDisperse(token.id)) {
      stackSelection.value = [token.id]
      return true
    }
    /*
     * 9.1b：战斗环节里**敌方堆叠就是防御格**。
     * 敌方令牌不在玩家的可选集合里，若照下面的参与闸门走，这一击只会换回一行
     * 「不参与本环节……敌方算子只读（4.9a）」——玩家点在图徽上的那一击就白点了。
     * 故此处让路：返回 false ⇒ `onHexClick` 末尾落到 `workbench.clickHex`，
     * 由战斗环节的 `battleToolClick` 去锁定/拒绝防御格（9.0 相邻性等仍由引擎判）。
     */
    if (workbench.combatPickActive && token.side !== workbench.activeSide) return false
    /*
     * ★ 用户 2026-11-09：**堆叠窗内左键只切换选中**，不触发任何动作、不跳任何会话。
     * 这里只留「没有算子记录」的令牌（SP 点数等）走原有单枚入口；有算子记录的一律落到下面的选中。
     */
    if (
      isIdleForStack() &&
      isNoncombatTokenLike(token) &&
      ownCounterAt(hex, token.id) === undefined &&
      selectCounterAt(hex, token.id, anchor)
    )
      return true
    /*
     * 2.2：回合准备环节（天气 / 先手判定）**没有行动段** ⇒ 点算子只做只读查看。
     * 不能落到下面的参与判定：那里的提示读的是本地段（如 movement.modeAndMovement），
     * 会把"本环节没有行动段"误说成"这一枚不参与某环节"。
     */
    if (workbench.segmentLocked) {
      stackSelection.value = [token.id]
      workbench.selectedId = token.id
      return true
    }
    /*
     * ★ 15.1（2026-11-17 收口）：整备段点**基地内的飞机**也只摊堆叠/开小窗，
     *   由小窗里的基地卡进整备；不再借"点飞机"另开一条基地动作会话。
     *
     * ★ 2026-12-11（用户）：13.9-4 飞机合并的入口是「选两架同型减损飞机 → 右键合并」，
     *   故闲置态点飞机不再只选这一枚，而是在**与地面同一份选择集**里切换（两枚才凑得出一对）。
     *   只累积**同一格**：换格点飞机即以这一枚重开选择集，不让别格的旧选择留在集合里
     *   （跨格本来也合不了——13.9 判据是同一格 / 同一图外盒）。
     */
    if (isIdleForStack() && token.air === true) {
      const prevAirHexes = stackSelection.value.flatMap((id) => {
        const air = workbench.airUnits.find((item) => item.instanceId === id)
        return air === undefined ? [] : [air.hex]
      })
      const sameHexAsPrev = prevAirHexes.every(
        (prev) => prev.col === hex.col && prev.row === hex.row,
      )
      stackSelection.value = sameHexAsPrev
        ? toggleSelection(stackSelection.value, token.id)
        : [token.id]
      openPopup(
        hex,
        anchor?.x ?? 0,
        anchor?.y ?? 0,
        'content',
        // 整备段的窗要落到基地飞机名册（15.1 的入口在那儿）；其余环节照旧只摊堆叠
        workbench.phase === 'aircraftRefit' ? { airFocus: true } : undefined,
      )
      return true
    }
    /*
     * B9：**不参与本环节的算子点不动**（用户口径「不参与环节的算子无法点击」）。
     * 不是静默忽略——那样玩家只会觉得"点了没反应"；而是**就地给一行规则号提示**。
     *
     * ★ B26 补一条出口：**已经选中的可以点掉**（不能加入，但可以剔除）。
     */
    const isSelected = stackSelection.value.includes(token.id)
    if (!participatesNow(token.id) && !isSelected) {
      /*
       * ★ 用户 2026-11-14：这一格有本方设施动作（A 段：空军基地整备）时**不吞这一击**。
       *   同格停着飞机，玩家点到的多半是飞机令牌；吞掉就再也选不到被压住的基地。
       *   让路 ⇒ `onHexClick` 末尾开堆叠小窗（15.1 的「整备」入口就在窗里）。
       */
      if (hexFacilityActionNow(hex)) return false
      workbench.pushLog(
        'warning',
        // 文案点名单位（`name`）；非单位令牌（SP / 机场等级等）没有 name，回退到角标文本
        `${token.name ?? token.label} 不参与本环节（${workbench.segmentStep?.label ?? '—'}）：${participationReasonOf(token.id)}`,
        workbench.segmentStep?.rule ?? '2.2',
      )
      return true
    }
    /*
     * ★ 15.1（2026-11-17 收口）：点基地**只摊堆叠 / 选中**，不再直接开基地动作会话。
     *   整备的唯一入口是「点格展开堆叠 → 从基地卡进整备」；基地详情仍可从小窗查看。
     *   修前这里 `selectCounterAt` 直接起基地会话，于是"点基地"与"点格→基地卡"成了两条入口。
     */
    if (isIdleForStack() && token.noncombatKind === 'air_base') {
      stackSelection.value = [token.id]
      // 用户 2026-11-18：点基地＝摊开**该基地的飞机堆叠窗**（飞机不再画在格内）
      openPopup(hex, anchor?.x ?? 0, anchor?.y ?? 0, 'content', { airFocus: true })
      return true
    }
    /*
     * ★ 用户 2026-11-10：闲置态**点某一枚 ⇒ 只选这一枚**（"点格"才是整格全选 + 开窗口）。
     *   修前点格即整格全选，玩家想看某一枚的菜单只能先进窗口。
     */
    if (
      isIdleForStack() &&
      !movePickHere(hex) &&
      !combatSelectionLive.value &&
      !(workbench.barrageActive && workbench.barrageState === null)
    ) {
      stackSelection.value = [token.id]
      /*
       * D1（用户 2026-11-17 实走）：非移动环节点单位＝**只读查看**——开堆叠小窗，
       * 不进 `selectForMove`（否则 D 补给段会把"看一眼"当成移动意图，回一条
       * 「D 补给段没有移动环节，不能移动（2.2）」的红字，且看不到任何详情）。
       */
      if (!workbench.movementStepNow) {
        openPopup(hex, anchor?.x ?? 0, anchor?.y ?? 0)
        return true
      }
      workbench.selectForMove(hex, [token.id])
      return true
    }
    /*
     * ★ 用户 2026-11-09：堆叠窗内左键**只切换选中**，不触发动作、不跳会话。
     * 选中态仍是 `stackSelection`；有取子清单时同步回引擎，这样"取消勾选的那一枚"是真的不会被带走（6.1f）。
     */
    stackSelection.value = toggleSelection(stackSelection.value, token.id)
    if (movePickHere(hex)) workbench.setMovePickIds(stackSelection.value)
    // B15b（§4.2「选择集就是后续动作的参与集合」）：战斗的参战集同样跟着这一圈金色边框走
    else if (combatSelectionLive.value) {
      workbench.syncCombatParticipants(hex, stackSelection.value)
    }
    // B15c：参炸名单同理（只在轰炸工具开着、且尚未宣布时）
    else if (workbench.barrageActive && workbench.barrageState === null) {
      workbench.syncBarrageParticipants(hex, stackSelection.value)
    }
    return true
  }

  /**
   * B15b：此刻**战斗的参战集是否跟着地图的选择集走**
   *
   * 两个阶段：① 还没宣布（9.1 选攻方）；② 已在 9.5b 的减员步（补给步里改参战名单）。
   * 战斗一宣布（进入 9.2 的后续步骤），构成就锁定了 ⇒ 地图上的选择集不再改它。
   * B9：9.5b 的减员/恢复**只走地图**（金框选择集 → `syncCombatParticipants`）；
   * 补给屏的参战阵列只读展示，不再提供点选取消。
   */
  const combatSelectionLive = computed<boolean>(() => {
    if (!workbench.combatPickActive) return false
    const combat = workbench.combatState
    if (combat === null) return true
    return !combat.finished && combat.step === 'combatSupply'
  })

  /**
   * 该算子此刻不参与的**原因**（"规则号 + 一句人话"）
   *
   * 直接问 B7 的 `participatesIn` 取它给的理由——**界面与提示共用同一条谓词的输出**，
   * 而不是各写一句（那样提示迟早与判据对不上）。
   */
  function participationReasonOf(unitId: string): string {
    const step = workbench.segmentStep
    if (step === null) return '本段没有需要玩家过的环节（2.2）'
    const verdict = participationVerdictOf(unitId)
    if (verdict === null) return '找不到该算子'
    return verdict.ok ? '（判据不一致，请报告）' : `${verdict.reason}（${verdict.rule}）`
  }

  /**
   * 该算子此刻的**参与判定结论**（与 `workbench.participatingUnitIds` **同一组输入**）
   *
   * ★ 批 A 切片 3：把"输入怎么拼"收成一处。修前 `participatingUnitIds`（store）与本文件各拼一次，
   *   而 9.1c 的账本只加在了 store 那一边 ⇒ 战斗环节里"已攻击过"的算子会被判成 `ok`
   *   （提示于是打出「判据不一致，请报告」）。两处输入从此只有一个出处。
   */
  function participationVerdictOf(
    unitId: string,
  ): { ok: true; rule: string } | { ok: false; rule: string; reason: string } | null {
    const unit = workbench.units.find((item) => item.instanceId === unitId)
    if (unit === undefined) return null
    const step = workbench.segmentStep
    if (step === null) return null
    return participatesIn({
      unit,
      phase: workbench.phase as GamePhase,
      segment: step.id,
      activeSide: workbench.activeSide,
      // 9.1c：本战斗环节已攻击过的单位不再可拾起（与 `participatingUnitIds` 同一条账本）
      attackedUnitIds: workbench.attackPhaseLedger.unitIds,
    })
  }

  /**
   * 当前是否**没有进行中的交互**（就地展开只在这时抢点击）
   *
   * 有交互时（移动、战斗、突袭、轰炸、空中任务已选机、整备付款、9.14 位移待决、初设落位）
   * 点击另有既定含义，展开不该打断它们——同一击只做一件事，交互才「简洁可靠」。
   *
   * ★ 这里**不能**看 `supplyActive` / `airActive`：那两个是"工具开关"，正式界面里**默认就开着**
   *   （见 workbench 的注释），拿它们当"进行中"会让展开永远不触发（本批探针当场抓到）。
   *   真正表示"下一步等着你点地图"的是下面这些**具体待决**。
   */
  function isIdleForStack(): boolean {
    return (
      workbench.moveInteraction === null &&
      workbench.combatState === null &&
      workbench.overrunContext === null &&
      !workbench.barrageActive &&
      workbench.airMissionAirIds.length === 0 &&
      workbench.supplyUnitId === null &&
      workbench.specialPending === null &&
      workbench.refitBase === null &&
      setup.placing === null
    )
  }

  /** 展开阈值：格内可见算子 ≥2 才摊开（单枚没有可分辨的东西，也不必多一次点击） */
  const STACK_FAN_MIN_TOKENS = 2

  /*
   * ── 唯一会话框的**路由与取消**（B4，方案 §4.3）─────────────────────────
   *
   * 「同一时刻只挂载一个」在这里成为结构保证：视图只读 `session` 这一个对象。
   * 下面的优先级次序眼下不会同时命中两项（引擎同一时刻只跑一个交互状态机），
   * 但仍必须写明——将来多一个状态机时，次序是唯一能防"两个会话框同时出现"的东西。
   */
  /**
   * 条 12（M2）：`unitActionHex` 处那个非战斗单位归属的**动作族**
   *   · supply：sp / supply_point / transport_point / organic_truck / supply_extender
   *     ⇒ 补给账本（SP 拖取 / 运输点装卸 / 延补队）
   *   · air：air_base ⇒ 空军整备面板
   *   · fort：hedgehog ⇒ 工事（专规 16.0b）
   * 无（空格 / 战斗单位 / 单位已不在盘面）⇒ null。
   */
  /**
   * **这类设施"对它自己"能做哪些动作族**（规则书口径；空数组＝这类设施没有"对它的操作"）
   *
   * 用户 2026-10-25：「不同环节每个单位\设施能做的事情不一样，比如移动环节点击补给站可以销毁，
   * 其它时候点击补给站都是单位指定消耗时有用，单点补给站能不能有操作得看规则书的规定」。
   *
   * 逐条对原文：
   *   · **补给站（SP）** 12.11a：「……只能在**该玩家的移动、反应和进击阶段中的移动环节**进行」
   *     ⇒ 只有"销毁"是"对补给站本身"的操作（`move.dumpBlow` 的闸门正是 C/E/G 的移动环节）；
   *     其余场合（A 段整备付款、D 段补给检定、战斗补给）都是**别的动作选中它当补给源**，
   *     不是"对它操作" ⇒ 那些环节点补给站**不开**操作会话（只显示该格信息）。
   *   · **运输点** 13.2f 装卸（10% MA）／12.7c 转延补队或崩溃 ⇒ 移动环节。
   *   · **空军基地** 15.1 整备（**A 段**，原文「在飞机整备阶段中，空军基地可整备一次」）／
   *     15.3 修建与改进（「只能在移动阶段中」）／15.4 缩减（「只能在移动阶段中」）。
   *   · **环形工事** 16.0b 修建与改进（「只能在移动阶段中」）。
   */
  function facilityActionKeys(kind: string): readonly ActionKey[] {
    switch (kind) {
      case 'sp':
      case 'supply_point':
        return ['move.dumpBlow']
      case 'transport_point':
        // 13.2c 合并 / 拆分（两个右键项、只在移动阶段）＋ 13.2f 装卸 ＋ 12.7a/d 转延补队
        return [
          'move.transportMerge',
          'move.transportSplit',
          'move.loadUnload',
          'move.extenderConvert',
        ]
      /*
       * 13.2c 末句：「不同类型的运输点数永远不能合并为同一个算子，**这一限制也包括编内卡车**」
       * ⇒ 编内卡车不是可拆并的点数面额（算子库里也没有 organic 面额可换），不列 13.2c；
       * 12.7a/d 同理（13.2g：编内卡车**不能合并为延补队**）⇒ 只剩 13.2f 装卸。
       */
      case 'organic_truck':
        return ['move.loadUnload']
      case 'supply_extender':
        // 12.7d 翻回运输点数 / 9.14d 主动崩溃（延补队不能合并拆分，13.2c 也不适用）
        return ['move.extenderConvert']
      case 'air_base':
        /*
         * ★ 2026-11-26（用户裁定：工程作业按**由谁执行**分派入口）：
         *   15.3 / 15.2A 只能由具工程能力的单位施工（13.8d），15.4 只能由**格内被指定单位**执行
         *   ⇒ 两者都不是"对设施本身"的操作，入口一律在**单位**右键（工程单位 / 该格内单位）。
         *   基地右键只保留转场（`transferMenuActions`）；左键仍出驻机名册（信息）。
         */
        return []
      case 'hedgehog':
        // 16.0b/c 的执行者是格内被指定小队或 13.8d 工程兵 ⇒ 入口在单位右键，不在工事格上
        return []
      default:
        return []
    }
  }

  /**
   * 这一枚设施**此刻**有没有"对它自己"的操作（本环节闸门放行其中任一）
   *
   * 界面据此决定要不要给「操作」入口——没操作就不给（免得点开一个空的会话）。
   */
  function unitActionAvailableAt(instanceId: string): boolean {
    return facilityActionKeysNow(instanceId).length > 0
  }

  /**
   * 设施动作的**界面元数据**（操作菜单的措辞与目标面板段）
   *
   * ★ 与 `facilityActionKeys` 一一对应：表里出现的键，逐个给出"点它会开哪一段"。
   *   新加设施动作时**两处一起加**（键对不上会在测试里露出来）。
   */
  const FACILITY_ACTION_META: Record<
    string,
    { label: string; rule: string; panel: 'air' | 'supply' | 'fort'; only: string | null }
  > = {
    'move.dumpBlow': {
      label: '销毁补给站（12.11a）',
      rule: '12.11a',
      panel: 'supply',
      only: 'dumpBlow',
    },
    'move.transportMerge': {
      label: '合并运输点数（13.2c）',
      rule: '13.2c',
      panel: 'supply',
      only: 'transportMerge',
    },
    /*
     * 2026-12-07（用户）：合并 / 拆分**拆成两个右键项、两个窗口**——
     * 修前一项进同一个窗，合并列表与拆分列表并排铺，格内只有一枚时合并列表里就它自己，
     * 观感是"没有可合并的对象却给合并入口"。
     */
    'move.transportSplit': {
      label: '拆分运输点数（13.2c）',
      rule: '13.2c',
      panel: 'supply',
      only: 'transportSplit',
    },
    'move.loadUnload': {
      label: '装卸 SP（13.2f）',
      rule: '13.2f',
      panel: 'supply',
      only: 'loadUnload',
    },
    'move.extenderConvert': {
      label: '运输点 ⇄ 延补队（12.7a·d）',
      rule: '12.7a·d',
      panel: 'supply',
      only: 'extender',
    },
    'move.construction': {
      label: '修建 / 改进基地（15.3）',
      rule: '15.3',
      panel: 'air',
      only: 'airstrip',
    },
    'air.baseReduce': { label: '缩减基地（15.4）', rule: '15.4', panel: 'air', only: 'reduce' },
    'move.hedgehog': {
      label: '修建 / 缩减工事（16.0b·c）',
      rule: '16.0b·c',
      panel: 'fort',
      only: 'hedgehog',
    },
  }

  /**
   * 13.2f（用户 2026-11-09）：「装卸 SP」只在**真能装或真能卸**时列出来
   *
   * `facilityActionKeys` 给的是"这一类设施**可能**有的动作"（按条款），`actionAllowedNow` 只判环节；
   * 装卸还取决于同格有没有补给站、车上有没有货、运力满没满 ⇒ 这里多收一道 store 谓词，
   * 免得右键菜单里出现一个点进去什么也干不了的项。
   */
  function facilityActionKeysNow(instanceId: string): readonly ActionKey[] {
    const unit = workbench.units.find((item) => item.instanceId === instanceId)
    if (unit === undefined || unit.side !== actingSide.value) return []
    const kind = unit.noncombatKind
    if (kind === null || kind === undefined) return []
    return facilityActionKeys(kind).filter((key) => {
      if (key === 'move.loadUnload') return workbench.transportHandlingReadyAt(instanceId)
      /*
       * 13.2c（用户 2026-12-07）：合并 / 拆分各有"真能做"的事实前提——
       * 格内凑不出两枚**同型**运输点数（只有一枚、或是一枚卡车 + 一枚马车）就没有合并项；
       * 单枚 1 点的也拆不开（各份都是 1–5 的面额）。判定在 store，此处只筛菜单。
       */
      if (key === 'move.transportMerge')
        return workbench.actionAllowedNow(key) && workbench.transportMergeReadyAt(instanceId)
      if (key === 'move.transportSplit')
        return workbench.actionAllowedNow(key) && workbench.transportSplitReadyAt(instanceId)
      return workbench.actionAllowedNow(key)
    })
  }

  /**
   * 这一枚设施**此刻能做哪些操作**（用户 2026-10-25「一个操作一个面板」的菜单来源）
   *
   * 返回空数组＝本环节没有"对它自己"的操作（界面不给入口、也不开面板）。
   */
  function unitActionOptions(instanceId: string): readonly {
    key: string
    label: string
    rule: string
    panel: 'air' | 'supply' | 'fort'
    only: string | null
  }[] {
    return facilityActionKeysNow(instanceId).flatMap((key) => {
      const meta = FACILITY_ACTION_META[key]
      return meta === undefined ? [] : [{ key, ...meta }]
    })
  }

  const unitActionFamily = computed<ContextPanel | null>(() => {
    /*
     * ★ 2026-10-25（用户实测：给**苏联初设**时点空军基地格，弹出「空军基地整备（15.1）」的会话，
     *   里面却是德军内容）：
     *   初设**还没收束**时一切"单位动作会话"都不开 —— 初设里的摆位、飞机落位、SP 归属全在
     *   「初设与开局」面板与决策队列里做（14.1a 的飞机落位也在那儿）；此时开 15.1 整备 / 12.x 补给
     *   会话既不是规则时点（整备属 A 段），又会按 `activeSide`（默认轴方）把**对方**的基地摊给玩家。
     */
    if (!setup.finished) return null
    if (unitActionIntent.value !== null) {
      // ④ 的 `'unit'` 是"点即执行"，从不落到右栏面板（`openContextAction` 已提前 return）
      const intentPanel = unitActionIntent.value.panel
      return intentPanel === 'unit' ? null : intentPanel
    }
    const hex = unitActionHex.value
    if (hex === null) return null
    const pinned = unitActionUnitId.value
    /*
     * 专规 3.5：建造标记的简易机场没有独立算子，`ownAirBases` 里是一条虚拟基地记录。
     * 它已通过 `openConstructionMarkerAirstripAtPoint` 的点选进入这里；驻机名册/整备/任务
     * 与普通空军基地同走 `air` 面板（3.5 明文限制仍由各自动作自己把关）。
     */
    if (pinned !== null && workbench.isConstructionMarkerAirBaseId(pinned)) {
      // 3.5 标记机场仍是本方设施：敌方观察视角只读，不因 id 前缀绕过归属闸门。
      return hotseat.viewerSide === actingSide.value ? 'air' : null
    }
    const unit =
      pinned === null
        ? workbench.units.find(
            (item) =>
              item.hex.col === hex.col &&
              item.hex.row === hex.row &&
              (item.noncombatKind ?? null) !== null,
          )
        : workbench.units.find((item) => item.instanceId === pinned)
    if (unit === undefined) return null
    /*
     * ★ 只对**本方**单位开动作会话：15.1 整备 / 12.x 补给 / 16.0b 工事 都是"自己的东西自己动"。
     *   修前不看归属 ⇒ 点**敌方**基地也会开「空军基地整备」会话，面板再按 `activeSide` 取数，
     *   于是"给苏方布设却看到德军内容"（用户 2026-10-25 实测）。
     *   敌方格照旧可以点：只摊开堆叠看 4.9a 的可见内容，不开动作会话。
     */
    if (unit.side !== actingSide.value) return null
    /*
     * ★ 本环节对它**没有可做的操作** ⇒ 不开会话（用户 2026-10-25 的规则口径）：
     *   例 D 段点补给站只是"选它当补给源"（在补给面板里选），不是"对补给站操作"；
     *   A 段点补给站是整备付款，也不是对站操作 ⇒ 这两处都不该弹出"补给站操作"面板。
     */
    const kindOf = unit.noncombatKind ?? ''
    if (kindOf === 'air_base') return 'air'
    if (facilityActionKeysNow(unit.instanceId).length === 0) return null
    switch (unit.noncombatKind) {
      case 'sp':
      case 'supply_point':
      case 'transport_point':
      case 'organic_truck':
      case 'supply_extender':
        return 'supply'
      case 'hedgehog':
        return 'fort'
      default:
        return null
    }
  })

  const reduceTargetBaseId = ref<string | null>(null)

  const actionBase = computed(() => {
    const id = unitActionUnitId.value
    if (id !== null) {
      const own = workbench.ownAirBases.find((base) => base.id === id)
      if (own !== undefined) return own
    }
    // 15.4：工程兵从**相邻格**缩减基地时，目标基地不是点中的单位 id
    const targetId = reduceTargetBaseId.value
    return targetId === null
      ? null
      : (workbench.ownAirBases.find((base) => base.id === targetId) ?? null)
  })

  const actionBaseAircraft = computed(() => {
    const base = actionBase.value
    return base === null ? [] : workbench.airUnitsAt(base.hex, base.side)
  })

  const groupOfAction: Partial<Record<ActionKey, ContextGroup>> = {
    'move.transportMerge': '运输',
    'move.transportSplit': '运输',
    'move.loadUnload': '运输',
    'move.extenderConvert': '运输',
    'move.construction': '工程',
    'move.hedgehog': '工程',
    'air.baseReduce': '工程',
    'move.dumpBlow': '补给',
  }

  /** IV-B：初设模式菜单的中文名（只作显示；判定在 `setupSwitchableModesOf`） */
  const SETUP_MODE_LABELS = {
    combat: '战斗',
    move: '移动',
    reserve: '预备',
    strat: '战略',
  } as const

  /**
   * 空军单位（地图基地窗 / 图外盒贴图）的**共同菜单源**（用户 2026-11-18）
   *
   * 口径：按当前环节与 10.0d / 14.x 的允许范围给任务；A 整备段按 15.1 / 专规 1.4a 给整备。
   * 判据全部取既有闸门与 store 投影（`airMissionKindChoices` / `actionAllowedNow` /
   * `canTransferAirToBaseNow` / `refitStartBases`），不另写一份规则。
   */
  function airUnitActions(air: ConsoleAirUnit): CounterAction[] {
    if (air.side !== actingSide.value) return []
    const out: CounterAction[] = []
    const inBox = workbench.airBoxMembers.includes(air.instanceId)
    // 14.2e：本环节允许空军任务 ∩ 14.1a 激活 ∩ 一阶段一次
    if (
      workbench.actionAllowedNow('air.mission') &&
      air.airStatus === 'active' &&
      !air.missionsFlownThisPhase
    ) {
      for (const choice of workbench.airMissionKindChoices) {
        out.push({
          key: `air.unit.mission:${choice.key}`,
          label: `出击：${choice.label}`,
          rule: '14.2e',
          panel: 'unit',
          only: `airUnitMission:${choice.key}`,
          group: '空军任务',
          disabledReason: null,
        })
      }
    }
    // 14.11：转场（盒内 → 图上基地 / 基地 → 基地）
    if (
      workbench.actionAllowedNow('air.transfer') &&
      workbench.canTransferAirToBaseNow(air.instanceId)
    ) {
      out.push({
        key: 'air.unit.transfer',
        label: inBox ? '转场到基地（点图选）' : '转移基地（点图选）',
        rule: '14.11',
        panel: 'unit',
        only: 'airUnitTransfer',
        group: '空军任务',
        disabledReason: null,
      })
    }
    // 用户 2026-11-18 第 5 条：右键只保留**空军任务**；整备唯一入口在空军盒的「整备」按钮
    return out
  }

  /**
   * 图外盒贴图右键菜单（用户 2026-11-18）
   *
   * 只回答"这枚此刻在盒里能做什么"：死亡堆 ⇒ 重建 / 返场落点 / 永久移除（13.5 系列）；
   * 空军盒 ⇒ 与地图空军菜单同源（只有任务 / 转场；整备唯一入口在盒内按钮）；边缘盒 ⇒ 出盒（专规 1.4b）。
   */
  function boxUnitActions(cardId: string, unitId: string): BoxUnitAction[] {
    const card = containers.cardViews.find((item) => item.id === cardId)
    if (card === undefined) return []
    const region = card.regions.find((item) => item.units.some((unit) => unit.unitId === unitId))
    if (region === undefined) return []
    if (card.boxKind === 'dead_pile') {
      const out: BoxUnitAction[] = workbench
        .deadPileActionsOf(unitId)
        .filter((action) => action.disabledReason === null)
        // 13.5c 的闸在 store 里（`rein.arrival` | `rein.rebuild`）；`deadPileActionsOf` 无条件列它，菜单要再收一次
        .filter(
          (action) =>
            action.key !== 'deadPile.removeForever' ||
            workbench.actionAllowedNow('rein.arrival') ||
            workbench.actionAllowedNow('rein.rebuild'),
        )
        .map((action) => ({ key: action.key, label: action.label, rule: action.rule }))
      out.push({ key: 'deadPile.returnHex', label: '返场落点（点地图选）', rule: '1.6c' })
      return out
    }
    if (card.boxKind === 'air_box') {
      const air = workbench.airUnits.find((item) => item.instanceId === unitId)
      if (air === undefined) return []
      return airUnitActions(air).map((action) => ({
        key: action.only ?? action.key,
        label: action.label,
        rule: action.rule,
      }))
    }
    if (region.kind === 'edge_box_northeast' || region.kind === 'edge_box_southeast') {
      const box = region.kind === 'edge_box_northeast' ? 'northeast' : 'southeast'
      if (containers.edgeBoxExitCandidates(box, unitId, false).length > 0)
        return [{ key: `edgeBoxExit:${box}`, label: '点地图选出盒格', rule: '1.4b' }]
    }
    return []
  }

  /**
   * 死亡堆贴图**左键点选** = 直接进入 13.5 重建选格（用户 2026-11-18）
   *
   * 「死亡堆里选中一个单位后，地图上直接高亮该单位所有合法放置格；玩家点其中一个格就完成放置，
   * 不需要再走弹窗确认或二次点选。」
   *
   * 合法格**不另写判据**：直接调 `workbench.beginDeadPileRebuildNow`，它内部用
   * `rebuildLegalHexes`（逐格拿 `planRebuild` 预演）开好待点格；点格由既有 `pickHexFor` 落盘。
   * 只在 13.5 的重建环节放行（`rein.rebuild`），其余环节点选仍只是"选谁"。
   */
  function pickBoxUnitAtFace(boxKind: string, unitId: string, deselect: boolean): boolean {
    if (boxKind !== 'dead_pile') return false
    if (deselect) {
      if (workbench.rebuildPickUnitId !== unitId && workbench.hexPickView === null) return false
      workbench.cancelHexPick()
      return true
    }
    if (workbench.deadPilePickId === unitId && workbench.hexPickView !== null) return false
    workbench.pickDeadPileUnitNow(unitId)
    return workbench.hexPickView !== null
  }

  /** 空军单位菜单项的执行入口（地图 chip 与盒贴图共用；界面只按 key 转发） */
  function runAirUnitAction(instanceId: string, key: string): boolean {
    const air = workbench.airUnits.find((item) => item.instanceId === instanceId)
    if (air === undefined) return false
    if (key.startsWith('airUnitMission:')) {
      const kind = key.slice('airUnitMission:'.length) as AirMissionKind
      if (!workbench.airMissionKindChoices.some((choice) => choice.key === kind)) return false
      workbench.setAirActive(true)
      workbench.setAirMissionKind(kind)
      workbench.toggleAirMissionUnit(instanceId)
      closePopup()
      return workbench.airMissionAirIds.includes(instanceId)
    }
    if (key === 'airUnitTransfer') return startAirTransferNow(instanceId)
    return false
  }

  /** 图外盒菜单项的执行入口（界面只按 key 转发） */
  function runBoxUnitAction(cardId: string, unitId: string, key: string): boolean {
    const card = containers.cardViews.find((item) => item.id === cardId)
    if (card === undefined) return false
    if (card.boxKind === 'dead_pile') {
      if (key === 'deadPile.returnHex') {
        workbench.beginDeadPileReturnHexPickNow()
        return true
      }
      if (!key.startsWith('deadPile.')) return false
      return workbench.runDeadPileActionNow(
        unitId,
        key as
          | 'deadPile.rebuild'
          | 'deadPile.rebuildAirBase'
          | 'deadPile.rebuildAirBox'
          | 'deadPile.removeForever',
      )
    }
    if (card.boxKind === 'air_box') return runAirUnitAction(unitId, key)
    if (key.startsWith('edgeBoxExit:')) {
      const box = key.slice('edgeBoxExit:'.length) as 'northeast' | 'southeast'
      if (containers.edgeBoxExitCandidates(box, unitId, false).length === 0) return false
      containers.beginEdgeBoxExitHexPickNow(box, unitId, false)
      return true
    }
    return false
  }

  function counterActionsAt(hex: HexRef, id: string): CounterAction[] {
    /*
     * 初设阶段：右键只承担 IV-B「初设模式」一件事（其余单位动作在初设里一律不开）。
     * 只列此刻**真能设**的模式（`setupSwitchableModesOf` 与 `setUnitModeAtSetup` 同源），
     * 不可用的不出现；格伪目标在初设里没有任何动作（不把射击菜单带进来）。
     *
     * ★ 用户 2026-11-18：初设是**按布设方**轮流操作，右键作用于 `setupSideCursor` 那一方，
     *   不再被"观察方＝行动方"挡住（修前观察方停在另一方时右键整张菜单都不出来）。
     */
    if (!setup.finished) {
      if (id === HEX_CONTEXT_ID) return []
      const own = ownCounterAt(hex, id)
      if (own === undefined) return []
      return workbench.setupSwitchableModesOf(own.instanceId).map((mode) => ({
        key: `setup.mode.${mode}`,
        label: `初设设为${SETUP_MODE_LABELS[mode]}`,
        rule: 'IV-B',
        panel: 'unit' as const,
        only: `setupMode:${mode}`,
        group: '模式改变' as const,
        disabledReason: null,
      }))
    }
    /*
     * 用户 2026-11-11：4ab30d6 起观察方为**手选**，可与行动方不同。
     * 菜单仍要能打开（看这一枚是谁），但非行动方不摆任何可执行项——否则会越过行动方权限。
     */
    if (hotseat.viewerSide !== actingSide.value) return []
    // 用户 2026-11-12：格伪目标 ⇒ 目标侧空军任务（空投/破交/扫荡/空运）
    if (id === HEX_CONTEXT_ID) return hexTargetActions(hex)
    /*
     * 用户 2026-11-18：机场贴图上的飞机 chip ⇒ 与图外盒同一份空军菜单
     * （按当前环节给任务 / 转场 / 整备；能做的才出现）。
     */
    const airHere = workbench.onMapAirUnits.find(
      (air) => air.instanceId === id && air.hex.col === hex.col && air.hex.row === hex.row,
    )
    if (airHere !== undefined) return airUnitActions(airHere)
    const unit = ownCounterAt(hex, id)
    /*
     * 专规 3.4b 把同格轴方 SP 拆成两个算子（id 形如 `sp:c,r:guderian`）⇒ 这里按格前缀找那一条账本；
     * 未拆分时 id 仍是 `sp:c,r`（前缀匹配对两者都成立）。
     */
    const spPrefix = `sp:${hex.col},${hex.row}`
    const dump =
      id === spPrefix || id.startsWith(`${spPrefix}:`)
        ? workbench.spDumpsOfSide.find(
            (item) =>
              item.hex.col === hex.col &&
              item.hex.row === hex.row &&
              (id === spPrefix ||
                (workbench.panzerGroupOfDump(item.id) ?? '-') === id.slice(spPrefix.length + 1)),
          )
        : undefined
    if (unit === undefined && dump === undefined) {
      /*
       * ④（用户 2026-11-09 / 2026-11-10 规格）：**右键敌方目标 ⇒ 三操作统一入口**
       *
       * 炮击 / 轰炸 / 低空扫射各用各的判据（`workbench.*EntryEligible`），判据不过就**不出现**
       * （不摆灰项、不弹提示）：炮击还要过 10.1b「付得起」。三个项都只把目标带进统一流程，
       * 选单位与结算在 `OpsFlowPanel` 里按同一骨架推进。
       */
      const enemy = enemyCounterAt(hex, id)
      if (enemy === undefined) return []
      /*
       * 用户 2026-11-12：右键敌方 ⇒ **射击菜单**（一个组，三个子项）。
       * 炮击 / 轰炸 / 低空扫射仍各判各的环节与许可（`*EntryEligible`），不满足就整项不出现；
       * 三者只把目标带进同一个 `OpsFlowPanel` 骨架，不另起第二条入口。
       */
      const ops: CounterAction[] = []
      if (workbench.barrageEntryEligible(hex)) {
        ops.push({
          key: 'ops.barrage',
          label: '炮击',
          rule: '10.1',
          panel: 'unit',
          only: 'opsBarrage',
          group: '射击',
          disabledReason: null,
        })
      }
      if (workbench.bombingEntryEligible(hex)) {
        ops.push({
          key: 'ops.bombing',
          label: '轰炸',
          rule: '10.2',
          panel: 'unit',
          only: 'opsBombing',
          group: '射击',
          disabledReason: null,
        })
      }
      if (workbench.hipShootEntryEligible(hex)) {
        ops.push({
          key: 'ops.hipShoot',
          label: '低空扫射',
          rule: '14.7d',
          panel: 'unit',
          only: 'opsHipShoot',
          group: '射击',
          disabledReason: null,
        })
      }
      return ops
    }

    const actions: CounterAction[] = []
    const moving = workbench.moveInteraction !== null && !workbench.moveInteraction.finished
    function add(
      key: ActionKey,
      meta: Omit<CounterAction, 'key' | 'disabledReason'>,
      reason?: string,
    ): void {
      const disabledReason = !workbench.actionAllowedNow(key)
        ? `限${workbench.segmentLabelsOfAction(key).join(' / ')}`
        : /*
           * 2026-11-18：13.2f 的装卸是**就地原子动作**（付印刷 MA 的 10%，见 6.1a），
           * 不产生移动步、也不结束移动 ⇒ 不必先「暂停移动」，停在格上就能做。
           * 其余动作仍要求先结束本次移动。
           */
          moving && key !== 'move.breakdown' && key !== 'move.loadUnload'
          ? '先结束移动'
          : (reason ?? null)
      actions.push({ key, ...meta, disabledReason })
    }
    const kind = unit?.noncombatKind ?? (dump === undefined ? '' : 'sp')
    /*
     * 12.1b 的补给站没有"算子实例"（id 形如 `sp:c,r`）⇒ 走按 kind 的静态清单；
     * 有实例的设施走 `facilityActionKeysNow`（多一道"真能做"的事实过滤，见其注释）。
     */
    const facilityKeys =
      unit === undefined
        ? facilityActionKeys(kind).filter((key) => workbench.actionAllowedNow(key))
        : facilityActionKeysNow(id)
    for (const key of facilityKeys) {
      const meta = FACILITY_ACTION_META[key]
      if (meta !== undefined) add(key, { ...meta, group: groupOfAction[key] ?? '补给' })
    }
    // 用户 2026-11-12：己方空军基地右键 ⇒ 转场两个子项（14.11）
    if (unit !== undefined && kind === 'air_base') {
      for (const action of transferMenuActions(id)) actions.push(action)
    }
    if (
      kind === 'sp' ||
      kind === 'transport_point' ||
      kind === 'organic_truck' ||
      unit?.isCombat === true
    ) {
      add('move.railTransport', {
        label: '铁路运输',
        rule: '13.3',
        panel: 'supply',
        only: 'railMove',
        group: '运输',
      })
    }
    /*
     * 2026-11-22（用户口径）：13.3f-B「铁路修理单位只需**移动进入**一个铁路格，就可转换该格轨距」
     * ⇒ 换轨已改为**走过即自动**（`workbench-move#commitStep` → `autoRailConvertOnEntry`），
     *   不再提供右键「转换轨距」入口；裁判补录仍走 `workbench.convertRailGaugeNow`。
     */
    /*
     * 2026-11-26（用户裁定：工程作业按**由谁执行**分派入口，设施只是目标）：
     *   ① 13.8d 的工程作业（15.3 基地 / 15.2A 简易机场 / 16.0b·c 工事）⇒ 挂在**具工程能力单位**
     *      （13.8a：只有 HQ 与工程兵）的「工程」组；
     *   ② 16.0b/c 的**格内指定小队**途径、15.4 的**格内被指定单位**途径 ⇒ 挂在**该格内可执行单位**上。
     * 闸门照旧（`actionAllowedNow`）；不满足就整项不出现（`add` 会给「限…」原因，不摆灰项之外的假入口）。
     */
    if (unit !== undefined && unit.side === actingSide.value) {
      const engineerCapable = workbench.engineerChoices.some((item) => item.instanceId === id)
      const movedThisPhase = hasUnitMovementThisPhase(unit.mpSpent, unit.airTransportThisPhase)
      const squadEligible = unit.isCombat === true && unit.mode.mode === 'combat' && !movedThisPhase
      const hedgehogLevel = workbench.hedgehogLevelOf(hex)
      const hedgehogPrinted = workbench.isPrintedHedgehogAt(hex)
      const baseHere = workbench.ownAirBases.find(
        (base) => base.hex.col === hex.col && base.hex.row === hex.row,
      )
      /** 工程项在"有移动路径正在进行"时只置灰（不藏项），其余情况都在环节闸门里判 */
      const engBlocked = moving ? '先结束移动' : null
      const pushEngineering = (
        key: string,
        label: string,
        rule: string,
        panel: 'air' | 'fort',
        only: string,
      ): void => {
        actions.push({
          key,
          label,
          rule,
          panel,
          only,
          group: '工程',
          disabledReason: engBlocked,
        })
      }

      /*
       * 2026-11-26 用户口径「右键菜单一个操作一个窗口」：
       *   15.3 / 15.2A 修建 / 15.2A 升格 / 16.0b / 16.0c 各是**一项**，不再合并成
       *   「修建 / 简易机场」与「修 / 缩工事」两扇"什么都能干"的窗。
       */
      if (engineerCapable && workbench.actionAllowedNow('move.construction')) {
        pushEngineering(
          'move.construction.baseBuild',
          '修建 / 改进空军基地（15.3：1 SP/级）',
          '15.3',
          'air',
          'airstrip',
        )
        pushEngineering(
          'move.construction.airstripBuild',
          '修建简易机场（15.2A：1 T）',
          '15.2A',
          'air',
          'airstrip',
        )
        if (workbench.upgradableAirstripsFor(id).length > 0) {
          pushEngineering(
            'move.construction.airstripUpgrade',
            '升格简易机场为一级基地（15.2A：3 T）',
            '15.2A',
            'air',
            'airstrip',
          )
        }
      }
      if (engineerCapable && workbench.actionAllowedNow('move.hedgehog')) {
        pushEngineering(
          'move.hedgehog.build',
          '修建 / 改进环形工事（16.0b：2 SP/级，可在 2 格内）',
          '16.0b / 13.8d',
          'fort',
          'hedgehog',
        )
        pushEngineering(
          'move.hedgehog.reduce',
          '缩减环形工事（16.0c：免费，可在 2 格内）',
          '16.0c / 13.8d',
          'fort',
          'hedgehog',
        )
      } else if (squadEligible && workbench.actionAllowedNow('move.hedgehog')) {
        /*
         * 16.0b/c 的**格内小队**途径。2026-11-26 修 P2：修前判据是
         * `level >= 1 || !printed`，印刷格（printed=true、level=1）恒真 ⇒ 印刷格也出「修 / 缩」，
         * 点进去必被专规 1.3a 拒。现在按**本格实况**给项：
         *   · 修建：只在本格**没有工事**且不是印刷工事时出现（16.0b 是 +1 级，上限 1）；
         *   · 缩减：只在本格**有工事**且不是印刷工事时出现（16.0c）；印刷永久工事永不出现。
         */
        if (!hedgehogPrinted && hedgehogLevel === 0)
          pushEngineering(
            'move.hedgehog.build',
            '修建本格工事（16.0b）',
            '16.0b',
            'fort',
            'hedgehog',
          )
        if (!hedgehogPrinted && hedgehogLevel >= 1)
          pushEngineering(
            'move.hedgehog.reduce',
            '缩减本格工事（16.0c：免费）',
            '16.0c',
            'fort',
            'hedgehog',
          )
      }
      if (
        squadEligible &&
        baseHere !== undefined &&
        baseHere.level > 1 &&
        !workbench.reducedBases.some((base) => base.id === baseHere.id) &&
        workbench.actionAllowedNow('air.baseReduce')
      ) {
        pushEngineering('air.baseReduce', '缩减本格基地（15.4）', '15.4', 'air', 'reduce')
      }
      /*
       * 13.8d：工程兵可在基地格内或 2 格步行 MP 内缩减基地（15.4）。
       * 同一格且走格内小队途径时，上面那条已经给了入口，不重复列。
       * 这种入口的目标基地不是被点中的单位，`applyContextAction` 从 key 里取 base id。
       */
      if (engineerCapable && workbench.actionAllowedNow('air.baseReduce')) {
        for (const base of workbench.ownAirBases) {
          if (base.isAirstrip === true || base.level <= 1) continue
          if (workbench.reducedBases.some((item) => item.id === base.id)) continue
          if (squadEligible && baseHere?.id === base.id) continue
          const leg = workbench.constructionLegRangeTo(unit, base.hex)
          if (leg === null || leg > 2) continue
          actions.push({
            key: `air.baseReduce:${base.id}`,
            label: `缩减 ${hexLabel(base.hex)} 基地（15.4）`,
            rule: '15.4',
            panel: 'air',
            only: 'reduce',
            group: '工程',
            disabledReason: engBlocked,
          })
        }
      }
    }
    /*
     * ④（用户 2026-11-09）：**按能力把次要动作收进右键**。
     *
     * 纪律：只在本环节**放行**的能力才出现（不让菜单堆一串灰按钮），每一项都落在既有入口上：
     *   · 移动 5.4a 改模式 → `switchUnitMode`（引擎 `canSwitchModeNow` 仍做最终判定）
     *   · 战斗 10.0 炮击 → `beginBarrageNow` + `toggleBarrageUnit`（判据 `isBarrageCapableUnit`）
     *   · 工程 专规 3.5 建造标记 → `armConstructionMarkerNow`（桥 / 简易机场二选一）
     *
     * ★ 用户 2026-11-09（第 7 条）：「模式改变」拆**三项**，各自点即切换、可来回：
     *   ① 改变朝向 → `switchUnitMode(对向模式)`；战斗/移动模式下「朝向即模式本身」
     *      （`canFlipOrientation` 直接拒绝，modes.ts L973-977）⇒ 只能走模式切换；
     *   ② 转入/转出预备 → `switchUnitMode('reserve')` / `releaseReserveNow`；
     *   ③ 转入/转出战略 → `switchUnitMode('strat' | 'move')`。
     *   三项**各判自己的闸门**：朝向、转入预备、战略走 `move.modeChange`（5.4/5.4a/5.8），
     *   转出预备走 `reserve.release`（5.7b）——否则「转出预备」永远不出现。
     *   不可用就不列（不摆灰项）；可切集合仍取 `switchableModesOf`（与 `switchUnitMode` 同源）。
     */
    if (unit !== undefined) {
      const switchable = workbench.switchableModesOf(id)
      const modeChange = workbench.actionAllowedNow('move.modeChange')
      const pushMode = (key: string, label: string, rule: string): void => {
        actions.push({
          key,
          label,
          rule,
          panel: 'unit',
          only: key,
          group: '模式改变',
          disabledReason: null,
        })
      }
      // ① 改变朝向：同一键双向（战斗面 → 移动模式 / 移动面 → 战斗模式）
      if (modeChange && unit.mode.mode === 'combat' && switchable.includes('move'))
        pushMode('move.orientation.toggle', '改变朝向 → 移动模式', '5.4')
      if (modeChange && unit.mode.mode === 'move' && switchable.includes('combat'))
        pushMode('move.orientation.toggle', '改变朝向 → 战斗模式', '5.4')
      // ② 预备：转入（5.4a）/ 换面 + 取消（用户 2026-11-18，移动环节）/ 转出（5.7b，只在本方反应 / 进击环节）
      if (unit.mode.mode !== 'reserve') {
        if (modeChange && switchable.includes('reserve'))
          pushMode('move.reserve.toggle', '转入预备模式', '5.4a')
      } else {
        if (workbench.canEditReserveModeOf(id)) {
          pushMode(
            'move.reserve.face',
            `预备换面 → ${unit.mode.orientation === 'combat' ? '移动面' : '战斗面'}`,
            '5.7a',
          )
          pushMode('move.reserve.cancel', '取消预备模式', '5.4')
        }
        if (workbench.canReleaseReserveOf(id))
          pushMode('move.reserve.toggle', '转出预备模式', '5.7b')
      }
      // ③ 战略（5.8）：转入 / 转出
      if (unit.mode.mode === 'strat') {
        if (modeChange && switchable.includes('move'))
          pushMode('move.strat.toggle', '转出战略模式', '5.8')
      } else if (modeChange && switchable.includes('strat')) {
        pushMode('move.strat.toggle', '转入战略模式', '5.8')
      }
    }
    /*
     * 专规 3.5（2026-11-26 用户口径「一个操作一个窗口」）：
     *   · 入口条件补齐原文前提——**本阶段尚无单位移动**（含空运）且**该格有轴方战斗单位**；
     *   · 右键只负责**开窗**（`only='marker'`），桥 / 简易机场两个菜单项各开各的窗；
     *     真正落位在窗里按「点地图选格 → 放置建设标记（3.5）」完成。
     *
     * 2026-12-05 修（用户："专规规定的工程标记入口没了，加回对应的工程菜单里"）：
     *   修前判据是**被右键的那一枚单位** `unit.side === 'axis'` —— 原文只要求"格内有轴方战斗单位"，
     *   于是堆叠里点到卡车/非战斗枚、或点格面时这一组整个不出现（"入口没了"）。
     *   现在按**格**判（`hexAxisCombat`），并把"本阶段尚无移动"只算轴方单位：
     *   苏方/已动完的敌方单位不该把轴方的 3.5 入口吞掉。
     */
    const hexAxisCombat = workbench.units.some(
      (item) =>
        item.side === 'axis' &&
        item.isCombat === true &&
        item.hex.col === hex.col &&
        item.hex.row === hex.row,
    )
    if (
      workbench.activeSide === 'axis' &&
      workbench.constructionMarkers > 0 &&
      workbench.actionAllowedNow('move.construction') &&
      hexAxisCombat &&
      workbench.units
        .filter((item) => item.side === 'axis')
        .every((item) => !hasUnitMovementThisPhase(item.mpSpent, item.airTransportThisPhase)) &&
      !workbench.airUnitCargoManifest.some((item) => item.fate === 'aboard')
    ) {
      const markerBlocked = moving ? '先结束移动' : null
      actions.push({
        key: 'move.marker.bridge',
        label: '建造标记：桥（专规 3.5）',
        rule: '专规 3.5',
        panel: 'fort',
        only: 'marker',
        group: '工程',
        disabledReason: markerBlocked,
        alwaysListed: true,
      })
      actions.push({
        key: 'move.marker.airStrip',
        label: '建造标记：简易机场（专规 3.5）',
        rule: '专规 3.5',
        panel: 'fort',
        only: 'marker',
        group: '工程',
        disabledReason: markerBlocked,
        alwaysListed: true,
      })
    }
    if (unit !== undefined && workbench.canCreateBreakdownNow(id)) {
      add('move.breakdown', {
        label: '创建拆分单位',
        rule: '20.0a',
        panel: 'containers',
        only: 'breakdown',
        group: '编组',
      })
    }
    /*
     * 20.0d：吸收只在**阶段末**（H 清理）出现（用户 2026-11-14 裁定 2）。
     * 判据与落盘同源（`canAbsorbBreakdownNow` / `absorbBreakdownNow` 都要求 phase === 'cleanUp'）；
     * 这里直接 push，不走 `add()` 的环节闸（20.0d 是段末收束，不是环节动作，见 `sop-segments` 注释）。
     */
    if (unit !== undefined && workbench.canAbsorbBreakdownNow(id)) {
      actions.push({
        key: 'move.breakdown',
        label: '吸收拆分单位',
        rule: '20.0d',
        panel: 'containers',
        only: 'breakdown',
        group: '编组',
        disabledReason: null,
      })
    }
    /*
     * 13.5a 第 2) 项：图上打残单位的重建入口（v7.1 §4.1）
     *
     * 落点固定在本格（补员须同格），**不出高亮**；条件不满足（补员不在本格 / HQ 太远 / 敌 ZOC）
     * ⇒ 菜单项**不出现**。落点与费用仍由 `rebuildOnMapUnitNow` → 引擎 `planRebuild` 判。
     */
    if (unit !== undefined && !moving && workbench.canRebuildOnMapNow(id)) {
      actions.push({
        key: 'rein.rebuild.onMap',
        label: '重建（13.5）',
        rule: '13.5a',
        panel: 'unit',
        only: 'rebuildOnMap',
        group: '补给',
        disabledReason: null,
      })
    }
    if (unit !== undefined && !moving) {
      /*
       * ★ 用户 2026-11-10：**加油唯一入口＝右键该单位/堆叠**，菜单里直接列出"这一枚此刻真正可用"的
       *   12.5c 方法（A 编队 / B HQ 投递 / C 单单位）；不可用的方法**不出现**，三法都不可用就整组不出现。
       *   判据复用 store 的 `fuelMethodsForUnitNow`（与加油窗、付款同一条链），这里不另写。
       *   选中后不再从移动准备窗展开"支付燃料"，而是在 `fuel` 会话里完成付款与确认。
       */
      for (const choice of workbench.fuelMethodsForUnitNow(id)) {
        actions.push({
          key: `supply.fuel:${choice.method}`,
          label: workbench.fuelMethodLabel(choice.method),
          rule: '12.5c',
          panel: 'unit',
          only: `fuel:${choice.method}`,
          group: '加油',
          disabledReason: null,
        })
      }
    }
    if (unit?.formation !== null && unit?.formation !== undefined && !moving) {
      actions.push({
        key: 'formation.box',
        label: '编队收纳盒',
        rule: '13.7',
        panel: 'containers',
        only: 'formation',
        group: '编组',
        disabledReason: null,
      })
    }
    /*
     * 用户 2026-11-09：不满足就不出现、**不灰按钮** ⇒ 滤掉 `add()` 标了"先结束移动 / 限某环节"的项。
     * 真正能否做仍由各入口（引擎 / store 谓词）再判一次，这里只管"菜单里不摆点不动的按钮"。
     *
     * 2026-12-05：`alwaysListed` 的项是**例外**——它们要做的事规则上必须先于移动（专规 3.5 建造标记），
     * 而"先结束移动"只是暂态；整项消失会让玩家以为这条路不存在（用户实测："工程标记入口没了"）。
     * 这类项保留下来由菜单置灰显示原因。
     */
    return actions.filter(
      (action) => action.disabledReason === null || action.alwaysListed === true,
    )
  }

  /** 共用菜单的伪目标 id（只有"选中多枚"时出现；单枚仍用该枚 id） */
  const SHARED_CONTEXT_ID = '__shared__'
  /**
   * 用户 2026-11-12：**目标格**作为右键对象（空投落点、铁路/桥梁格、敌方有激活空军的基地格）。
   *
   * 这些任务的目标不一定有算子（空投可能落在空格），所以菜单需要一个"格本身"的伪目标。
   */
  const HEX_CONTEXT_ID = '__hex_target__'

  /**
   * 目标侧的**主动空军任务**项（用户 2026-11-12 定死）
   *
   * 轰炸/低空扫射已由敌方算子自身的射击菜单给出；这里补上"任务对象是格/设施"的几类：
   *   · 扫荡（14.6）：有敌方激活飞机的敌方空军基地格；
   *   · 破交（14.8c）：铁路格；
   *   · 空运（14.9e）：己方空军基地；
   *   · 空投（14.10）：无敌方地面单位的投送格。
   * 全部走 `canAirMissionTarget`（环节 ∩ 类型 ∩ 航程），不满足整项不出现。
   */
  function hexTargetActions(hex: HexRef): CounterAction[] {
    const out: CounterAction[] = []
    const add = (kind: AirMissionKind, label: string, group: ContextGroup): void => {
      if (!workbench.canAirMissionTarget(kind, hex)) return
      out.push({
        key: `air.target:${kind}`,
        label,
        rule: '',
        panel: 'unit',
        only: `airTarget:${kind}`,
        group,
        disabledReason: null,
      })
    }
    add('fighter_sweep', '战机扫荡', '空军任务')
    add('trainbusting', '破交', '空军任务')
    add('air_transport', '空运', '空军任务')
    add('air_drop', '空投', '空军任务')
    /*
     * 13.5a：死亡堆里的单位不在图上，右键**合法落点格 / 空军基地**是它在盘面的唯一入口。
     * 只列此刻真能在此重建的本方死亡堆单位（判据与 `beginDeadPileRebuildNow` 同源）；
     * 没有 ⇒ 整项不出现。点它即在该格回场，落点就是玩家右键的格。
     */
    for (const unit of workbench.deadPileRebuildUnitsAt(hex)) {
      out.push({
        key: `rein.rebuild.deadPile:${unit.id}`,
        label: `重建 ${unit.name}（13.5）`,
        rule: '13.5a',
        panel: 'unit',
        only: `rebuildDeadPile:${unit.id}`,
        group: '补给',
        disabledReason: null,
      })
    }
    return out
  }

  /**
   * 14.11 转场入口（用户 2026-11-12）
   *
   * 己方基地右键的「空军任务」组里只摆两个子项：
   *   1. 进入地图外盒 —— 点即移入（盒没有格可高亮）；
   *   2. 放入别的空军基地 —— 选机后高亮航程内的己方基地格，点格放置。
   * 不满足的子项不出现；盒内单位只给「放入别的空军基地」。
   */
  function transferMenuActions(baseId: string): CounterAction[] {
    if (!workbench.actionAllowedNow('air.transfer')) return []
    const out: CounterAction[] = []
    if (workbench.transferHasBoxOption(baseId)) {
      out.push({
        key: 'air.transfer.box',
        label: '进入地图外盒',
        rule: '',
        panel: 'unit',
        only: 'transferBox',
        group: '空军任务',
        disabledReason: null,
      })
    }
    if (workbench.transferHasBaseOption(baseId)) {
      out.push({
        key: 'air.transfer.base',
        label: '放入别的空军基地',
        rule: '',
        panel: 'unit',
        only: 'transferBase',
        group: '空军任务',
        disabledReason: null,
      })
    }
    return out
  }

  /**
   * 从目标侧发起一次空军任务（用户 2026-11-12：所有主动任务都以目标为主）
   *
   * 目标先定；任务窗按基地分组列出航程内可参与的飞机，多选组队后确认。
   * 清空上一次未宣布的选择，避免"改目标仍按旧格"。
   */
  function startTargetAirMission(kind: AirMissionKind, hex: HexRef): boolean {
    if (!workbench.airMissionKindChoices.some((choice) => choice.key === kind)) return false
    workbench.setAirActive(true)
    workbench.setAirMissionKind(kind)
    if (!workbench.setAirTargetFromText(`${hex.col}.${hex.row}`)) return false
    airEntryTarget.value = { col: hex.col, row: hex.row }
    closePopup()
    return true
  }

  /**
   * 14.11：选好目的基地后，在地图上高亮**航程内**的己方基地格，点格放置。
   */
  function beginTransferBasePickNow(): boolean {
    const candidates = workbench.transferBaseCandidates
    if (candidates.length === 0) return false
    workbench.beginHexPick({
      label: '转场目的基地（14.11：航程内的己方空军基地）',
      rule: '14.11',
      candidates,
      apply: (hex: HexRef) => workbench.completeTransferToBaseNow(hex),
    })
    closePopup()
    return true
  }

  /**
   * 14.11 + 专规 1.4a：确认把已勾选的飞机移入图外空军盒
   *
   * 进入盒不需要在图上点格（盒没有格）。航程（专规 1.4a：20/30 + 列差，14.11 转移可用双倍）
   * 已由 store 预检，这里对每架飞机走**转场**入口（同一份盒成员账本 + 14.11 激活态）。
   */
  function confirmTransferToBoxNow(): boolean {
    if (!workbench.transferBoxReady) return false
    const ids = [...workbench.transferSelectedIds]
    for (const id of ids) {
      if (!containers.transferAirToBox(id)) return false
    }
    workbench.cancelTransferNow()
    return true
  }

  /**
   * 14.11：**空军单位**开始一次转场（地图基地窗 / 图外盒贴图共用）
   *
   * 盒内出发按 专规 1.4a 盒代价（`fromBox=true`），图上基地出发按格距（`fromBox=false`）；
   * 目的地仍由玩家在地图上点选（候选＝航程内己方基地，引擎算）。
   */
  function startAirTransferNow(instanceId: string): boolean {
    const air = workbench.airUnits.find((item) => item.instanceId === instanceId)
    if (air === undefined) return false
    const fromBox = workbench.airBoxMembers.includes(instanceId)
    const base = workbench.ownAirBases.find(
      (item) => item.hex.col === air.hex.col && item.hex.row === air.hex.row,
    )
    if (!fromBox && base === undefined) return false
    if (!workbench.beginTransferNow('base', fromBox ? null : base!.id, fromBox)) return false
    if (!workbench.toggleTransferAircraft(instanceId)) {
      workbench.cancelTransferNow()
      return false
    }
    return beginTransferBasePickNow()
  }

  /**
   * 盒内单位转场：**只能转入图上基地**（用户 2026-11-12：不提供盒到盒）。
   */
  function startBoxTransfer(instanceId: string): boolean {
    return startAirTransferNow(instanceId)
  }

  /**
   * 用户 2026-11-09：右键**一份共用菜单**
   *
   * 修前：每个目标单位各出一块菜单（5 个单位 5 份菜单，连 88 Arty 都有「运输」）。
   * 现在按当前选中集合出一份：选项是集合里各单位能力的**并集**（组只在有人具备时出现），
   * 执行时对具备该能力的成员逐个生效、不具备的跳过（见 `openContextAction`）。
   * 只选中一枚时仍沿用该枚自己的菜单（id = 该枚），避免单枚场景多一层"共用"语义。
   */
  const contextOptions = computed(() => {
    const hex = popup.value?.hex
    if (popup.value?.variant !== 'context' || hex === undefined) return []
    const targets = contextTargets.value
    if (targets.length === 0) return []
    if (targets.length === 1) {
      const id = targets[0]!
      if (id === HEX_CONTEXT_ID) {
        return [{ id, label: `目标格 ${hexLabel(hex)}`, actions: hexTargetActions(hex) }]
      }
      // 用户 2026-11-11：这一枚没有可执行项时也要出**它自己的**菜单（标题 + 空态），不留白窗
      const actions = counterActionsAt(hex, id)
      // 专规 3.4b：拆分出来的「未归属」补给站有全称（`? N SP` 是角标，写不下）⇒ 菜单标题写全称
      const tip = stackTokensAt(hex).find((token) => token.id === id)?.tip ?? null
      const label = ownCounterAt(hex, id)?.name ?? enemyCounterAt(hex, id)?.name ?? tip ?? '补给站'
      return [{ id, label, actions }]
    }
    /*
     * 批 F（用户 2026-11-16）：多选共用菜单＝**交集**，不是并集。
     *
     * 只保留"每一枚选中单位此刻都能用"的项；任一成员没有该项 ⇒ 整项不出现（不可用项不出现，
     * 也不置灰）。目标格（`__hex_target__`）不属于任何一枚，单独并入，不参与交集。
     */
    const unitTargets = targets.filter((id) => id !== HEX_CONTEXT_ID)
    const availablePerTarget = unitTargets.map((id) =>
      counterActionsAt(hex, id).filter((action) => action.disabledReason === null),
    )
    const byKey = new Map<string, CounterAction>()
    if (availablePerTarget.length > 0) {
      const [first, ...rest] = availablePerTarget
      for (const action of first!) {
        if (rest.every((list) => list.some((item) => item.key === action.key))) {
          byKey.set(action.key, action)
        }
      }
    }
    // 目标格动作（空投/破交/扫荡/空运）与多选单位动作合并成一份，只出现一次
    for (const action of hexTargetActions(hex)) {
      if (!byKey.has(action.key)) byKey.set(action.key, action)
    }
    /*
     * 13.9 整编（v7.1 §4.3）：**唯一入口＝盘面左键多选 ≥2 枚 → 右键**。
     * 条件不满足（少于 2 枚 / 跨格 / 两面不同 / DG / 低补给 / 轴方多单位编队 / 飞机未减损…）
     * ⇒ 这一项**不出现**，不置灰。判据在 store（与落账同一套 `planConsolidation`）。
     */
    if (workbench.canConsolidateSelectionNow(targets)) {
      const action: CounterAction = {
        key: 'rein.consolidate.selection',
        label: '整编（13.9）',
        rule: '13.9',
        panel: 'unit',
        only: 'consolidateSelection',
        group: '编组',
        disabledReason: null,
      }
      if (!byKey.has(action.key)) byKey.set(action.key, action)
    }
    const actions = [...byKey.values()]
    if (actions.length === 0) return []
    const counterCount = targets.filter((id) => id !== HEX_CONTEXT_ID).length
    const hasHexTarget = targets.includes(HEX_CONTEXT_ID)
    return [
      {
        id: SHARED_CONTEXT_ID,
        label: `已选 ${counterCount} 枚${hasHexTarget ? ' · 目标格' : ''}`,
        actions,
      },
    ]
  })

  /** 打开右键菜单的**硬闸**：只挡"正在点选/有待决"，不要求观察方=行动方（动作项另由 `counterActionsAt` 筛） */
  function canOpenCounterMenu(): boolean {
    if (workbench.hexPickView !== null || workbench.refitBase !== null) return false
    if (workbench.overrunZocHeld !== null || workbench.specialPending !== null) return false
    return true
  }

  function canOpenCounterContext(): boolean {
    // 联机只读：右键菜单整块不出现（查看用左键只读堆叠窗）。
    if (onlineViewerReadOnly.value) return false
    // 初设右键按布设方开放（见 `counterActionsAt` 的同一口径）
    if (setup.finished && hotseat.viewerSide !== actingSide.value) return false
    if (workbench.hexPickView !== null || workbench.refitBase !== null) return false
    if (workbench.overrunZocHeld !== null || workbench.specialPending !== null) return false
    /*
     * 用户 2026-11-10：会话窗里对算子右键无效。
     * 根因：这里曾把"会话种类"当闸门（只放行 move / unit / reinforce），其余会话
     * （ops / barrage / air / supply / breakout / containers / exclusive）一律拒 ⇒ 窗内右键没反应。
     * 右键菜单与当前会话本可并存；"这一刻能做什么"由 `counterActionsAt` 逐项按 `ACTION_GATES` 判，
     * 不在这里按会话种类一刀切。上面的 hexPick / refit / overrun / special 仍照旧挡住。
     */
    return true
  }

  /**
   * 拖放与右键共用候选。判定和落账仍由初设或容器命令处理。
   *
   * 2026-11-26（用户第 2 条）：**边缘盒的东北 / 东南两支删掉** —— 1.4b 入盒改走
   * 地图外侧的「入盒带」（`containers.edgeBoxBandSeats` + 点带弹 1 MP／1 铁路），
   * 不再把算子拖到一枚槽上（槽与带判的是同一件事，槽是多余的第二套手）。
   */
  function counterBoxTargets(instanceId: string): CounterBoxTarget[] {
    // 联机只读：不提供任何入盒落点（含初设的空军入盒）。
    if (onlineViewerReadOnly.value) return []
    // H1：移动交互中的算子拖动＝"走到那一格"，不给盒入口（否则拖动时冒出图外盒）
    if (workbench.activeMoveUnits.some((unit) => unit.instanceId === instanceId)) return []
    if (!setup.finished) return setup.canMoveSetupAirToBox(instanceId) ? ['air'] : []
    return []
  }

  function counterForBoxAt(hex: HexRef, world: { x: number; y: number }, scale: number) {
    // 联机只读：盒入口也不得成为拖动源（否则能把本方/对方算子拖进盒）。
    if (onlineViewerReadOnly.value) return null
    const tokens = stackTokensAt(hex)
    // 批 E：设施在左下角常显 ⇒ 命中统一走 `hitHexToken`（与绘制同源，含设施角位）
    const token = hitHexToken({
      hex,
      group: tokens,
      page: stackFanPageAt(hex),
      point: world,
      scale,
    })
    if (token === null) return null
    const targets = counterBoxTargets(token.id)
    return targets.length === 0 ? null : { id: token.id, label: token.label, targets }
  }

  /**
   * H1（用户 2026-11-16）：**地图内拖动源**——只有本次移动中的算子可以拖到格。
   *
   * 2026-11-18：**待开拔**（`movePick`，还没点「开始移动」）里被选中的算子同样可拖——
   * 松手时先开拔再沿拖动路径落子。
   * 命中与绘制同源（`hitHexToken`）；本函数只读，不写任何状态。
   */
  function counterForMoveDragAt(hex: HexRef, world: { x: number; y: number }, scale: number) {
    // 联机只读：不提供拖动源，避免把对方移动中的算子拖走。
    if (onlineViewerReadOnly.value) return null
    const token = hitHexToken({
      hex,
      group: stackTokensAt(hex),
      page: stackFanPageAt(hex),
      point: world,
      scale,
    })
    if (token === null) return null
    /*
     * 用户 2026-11-18：初设 † 多选 —— 拖任意一枚选中单位，就把**选中的整组**一起带走。
     * 只带当前布设方、且属于 † 条目的实例（其余单位本来就不能在初设里动）。
     */
    if (!setup.finished) {
      const selected = setup.dispersableIdsAmong(stackSelection.value)
      const ids = selected.includes(token.id)
        ? selected
        : setup.isStackDisperseUnit(token.id)
          ? [token.id]
          : []
      // 初设里带得走的只有 † 条目；带不走就继续按普通移动拖动源判定（测试/边界混合态）
      if (ids.length > 0) return { id: token.id, label: token.label, ids }
    }
    const active = workbench.activeMoveUnits.some((unit) => unit.instanceId === token.id)
    const pick = workbench.movePick
    const picked =
      pick !== null &&
      pick.hex.col === hex.col &&
      pick.hex.row === hex.row &&
      pick.ids.includes(token.id)
    if (!active && !picked) return null
    // 用户 2026-11-18：拖动中的算子本体跟手；一次带走的整组枚数一并交给画布显示
    if (active)
      return {
        id: token.id,
        label: token.label,
        ids: workbench.activeMoveUnits.map((unit) => unit.instanceId),
      }
    return { id: token.id, label: token.label, ids: pick === null ? [token.id] : pick.ids }
  }

  /**
   * H1：把移动中的算子放到某格 ＝ 对该格的一次点击。
   *
   * 2026-11-18：带 `path` 时改走**沿拖动路径**的落子（逐步判通行；任一段不可进入就整次不动），
   * 判据与扣费仍与点击同源（引擎 `planStep`／`commitStep`）。`path` 含起点。
   */
  function dropMovingCounterAt(
    instanceId: string,
    hex: HexRef,
    anchor?: { x: number; y: number },
    path?: readonly HexRef[],
  ): boolean {
    // 联机只读：拖放落子同样不得越过当前写权窗口。
    if (onlineViewerReadOnly.value) return false
    // 初设 †：拖动松手＝一次散开；多选时整组一起落位（拒绝原因写在 lastAction）
    if (!setup.finished) {
      const selected = setup.dispersableIdsAmong(stackSelection.value)
      const ids = selected.includes(instanceId)
        ? selected
        : setup.isStackDisperseUnit(instanceId)
          ? [instanceId]
          : []
      // 初设里带得走的只有 † 条目；带不走就继续按普通移动落子判定（测试/边界混合态）
      if (ids.length > 0) {
        setup.moveStackUnits(ids, hex)
        return true
      }
    }
    const active = workbench.activeMoveUnits.some((unit) => unit.instanceId === instanceId)
    const picked = workbench.movePick?.ids.includes(instanceId) === true
    if (!active && !picked) return false
    if (path !== undefined && path.length >= 2) {
      workbench.moveAlongDraggedPath(path)
      return true
    }
    // 无路径：等同点该格（待开拔时会先开拔再落子；拒绝原因与点击同源）
    onHexClick(hex, anchor)
    return true
  }

  /**
   * 用户 2026-11-18：拖动中的**路径预览**（画布每次换格问一次）
   *
   * 只把 workbench 的纯预演结果转给画布：`ok=false` 时画布只画路径线、不画落位终点。
   * 判据不在这里另写一份（落位走 `dropMovingCounterAt` 的同一条链）。
   */
  function previewMoveDragPath(path: readonly HexRef[]): { ok: boolean } {
    if (onlineViewerReadOnly.value) return { ok: false }
    return workbench.previewDraggedPath(path)
  }

  /**
   * 用户 2026-11-18：拖动被取消（系统接管 / 按钮位已松，不是落子）
   *
   * 这一手没有产生任何移动 ⇒ 把「待开拔」与地图选择环一起收掉，
   * 避免玩家看到一圈金边却不知道它还挂在旧单位上。
   */
  function cancelCounterDragNow(): void {
    // 初设：拖动被取消不没收已勾选的单位（选中集就是待散开的那一组）
    if (!setup.finished) return
    if (workbench.movePick !== null) workbench.cancelMovePick()
    stackSelection.value = []
  }

  function dropCounterInBox(instanceId: string, target: CounterBoxTarget): boolean {
    if (!counterBoxTargets(instanceId).includes(target)) return false
    return target === 'air'
      ? setup.moveSetupAirToBoxNow(instanceId)
      : containers.moveEdgeBox({ box: target, instanceId, direction: 'enter' })
  }

  function showCounterContext(
    hex: HexRef,
    ids: readonly string[],
    anchor: { x: number; y: number },
  ): boolean {
    if (onlineViewerReadOnly.value) return false
    if (!canOpenCounterContext()) return false
    const unique = [...new Set(ids)]
    const withActions = unique.filter((id) => counterActionsAt(hex, id).length > 0)
    /*
     * 13.9 整编是**组动作**：某些环节（如 B 段「重建与整编」）逐枚没有可执行项
     * （模式/加油/铁路等都按环节闸门不出），但同格多选仍可整编。
     * 修前这里只保留"逐枚有动作"的目标 ⇒ 目标被清空、右键连菜单都不开，13.9 没有任何入口。
     * 故只要能成对整编，就把这一组单位一并作为菜单目标（组动作由 `contextOptions` 补上）。
     *
     * ★ 2026-12-11（用户）：13.9-4 的飞机**不是** `units` 里的条目，`ownCounterAt` 取不到
     *   ⇒ 修前两架减损飞机永远凑不满"own ≥2"，菜单项出不来。这里把本方飞机令牌也算进
     *   这一组（同一格；图外盒内的飞机仍走盒菜单，不在本处）。
     */
    const own = unique.filter(
      (id) =>
        id !== HEX_CONTEXT_ID &&
        (ownCounterAt(hex, id) !== undefined ||
          workbench.airUnits.some(
            (air) => air.instanceId === id && air.hex.col === hex.col && air.hex.row === hex.row,
          )),
    )
    const targets =
      own.length >= 2 && workbench.canConsolidateSelectionNow(own)
        ? [...new Set([...withActions, ...own])]
        : withActions
    if (targets.length === 0) return false
    contextTargets.value = targets
    openPopup(hex, anchor.x, anchor.y, 'context')
    return true
  }

  /**
   * 用户 2026-11-09：堆叠窗内右键**这一枚** ⇒ 该单位自己的菜单（只影响这一枚）
   *
   * 与地图右键（选中集合共用一份）分工明确：这里 `contextTargets` 只放这一枚。
   */
  function openUnitContext(
    hex: HexRef,
    instanceId: string,
    anchor: { x: number; y: number },
    options: { fromStackWindow?: boolean } = {},
  ): boolean {
    if (onlineViewerReadOnly.value) return false
    if (options.fromStackWindow === true) {
      /*
       * 用户 2026-11-11：这一窗里**每一枚**都要出它自己的菜单。
       * 打开只过"硬闸"（非点选中/无待决），动作项仍按能力与本环节闸门筛（空则显示空态）；
       * 观察方≠行动方时 `counterActionsAt` 已返回空 ⇒ 只读，不越权。
       */
      if (!canOpenCounterMenu()) return false
      if (!stackTokensAt(hex).some((token) => token.id === instanceId)) return false
    } else {
      if (!canOpenCounterContext()) return false
      if (counterActionsAt(hex, instanceId).length === 0) return false
    }
    contextTargets.value = [instanceId]
    openPopup(hex, anchor.x, anchor.y, 'context')
    return true
  }

  /**
   * 2026-12-05（用户）：**堆叠栏右键某一枚 ⇒ 这一枚自己的菜单**
   *
   * 堆叠栏是全系统唯一一份算子清单，但修前只有左键（勾选/取消），右键被 `App` 的全局
   * "禁原生菜单"吃掉、什么也不发生。菜单内容与"地图上命中这一枚""窗内右键这一枚"同源
   * （`openUnitContext`），不再按整格/整堆叠泛化；没有可执行项时也出它自己的空态菜单。
   */
  function openStackTrayContext(instanceId: string, anchor: { x: number; y: number }): boolean {
    const token = stackTrayTokens.value.find((item) => item.id === instanceId)
    const hex =
      token?.hex ?? activeHex.value ?? expandedStack.value?.hex ?? popup.value?.hex ?? null
    if (hex === null) return false
    return openUnitContext(hex, instanceId, anchor, { fromStackWindow: true })
  }

  /** 地图右键的**选中集合**：优先取同格的取子清单（6.1f），否则按既有回退链 */
  function contextSelectionAt(hex: HexRef): string[] {
    const pick = workbench.movePick
    if (pick !== null && pick.hex.col === hex.col && pick.hex.row === hex.row) {
      const own = pick.ids.filter((id) => ownCounterAt(hex, id) !== undefined)
      if (own.length > 0) return own
    }
    const picked = workbench.selectedUnit?.instanceId
    const activeId = unitActionUnitId.value
    const selected = [picked, activeId].filter((id): id is string => typeof id === 'string')
    const hit = selected.filter((id) => ownCounterAt(hex, id) !== undefined)
    if (hit.length > 0) return hit
    const ownIds = stackTokensAt(hex)
      .filter((token) => token.side === actingSide.value)
      .map((token) => token.id)
    if (ownIds.length > 0) return ownIds
    return stackTokensAt(hex)
      .filter((token) => token.side !== actingSide.value)
      .map((token) => token.id)
  }

  /**
   * 右键出菜单（④：按能力分类；用户 2026-11-09：一份共用菜单）
   *
   * 目标集合的取法（自上而下）：
   *   · 该格有取子清单 ⇒ 清单里的本单位（＝堆叠窗里的选中集合）；
   *   · 有选中/正在操作的算子且在本格 ⇒ 这些；
   *   · 否则 ⇒ 该格本单位可见算子；再没有才取敌方（右键敌格 ⇒「低空扫射」）。
   * 谁有资格出现在菜单里仍由 `counterActionsAt` 判（本方 + 本环节有既有入口）。
   */
  function onHexContext(
    hex: HexRef | null,
    world: { x: number; y: number },
    anchor: { x: number; y: number },
    scale = 1,
  ): void {
    if (popup.value?.variant === 'context') closePopup()
    if (hex === null) return
    // 联机只读：右键不得长出任何动作菜单。
    if (onlineViewerReadOnly.value) {
      closePopup()
      return
    }
    /*
     * ★ 用户 2026-11-10：地图上右键**某一枚** ⇒ 出这一枚自己的菜单（与窗内右键同一套逻辑）。
     *   格内常态摊开后"右键整格"几乎总会落在某一枚上，所以先按绘制同源命中具体算子；
     *   没命中算子（点在格内空白）才退回原来的选中集合。
     */
    const all = stackTokensAt(hex)
    // 初设或当前环节没有右键动作时也要显示本格清单，不能只靠 openPopup 建立格锚。
    if (all.some((token) => token.hiddenStack !== true && isGroundStackUnit(token))) {
      activeHex.value = { ...hex }
    }
    // 批 E：与绘制同源（设施在左下角常显，命中也要能点到它）
    const token = hitHexToken({
      hex,
      group: all,
      page: stackFanPageAt(hex),
      point: world,
      scale,
    })
    const hexActions = hexTargetActions(hex)
    /*
     * 用户 2026-11-18：右键**敌格**时命中敌方算子（基地 / 战斗单位）会先出该枚的射击菜单，
     * 目标侧的空军任务（战机扫荡 14.6 等）因此被提前返回吞掉。敌格上有目标侧任务时
     * 把「命中的那一枚」与「目标格」并进同一份菜单：射击项归该枚，空军任务项归格。
     * 本方算子仍按旧口径只出这一枚自己的菜单。
     */
    const enemyHit = token !== null && token.side !== actingSide.value
    /*
     * ★ 2026-12-11（用户）：13.9-4 飞机是"选中两架 → 右键合并"。
     *   两架飞机都在选择集里时，右键**命中其中一架**也必须出共用菜单 —— 否则走的是那一枚
     *   自己的单枚菜单（空军任务 / 转场），整编项永远见不到。只认**显式选择集**里的那一对
     *   （`stackSelection`），不对"整格全算"的兜底名单放宽，避免右键单枚时菜单被换掉。
     */
    const selectedHere = stackSelection.value.filter(
      (id) =>
        ownCounterAt(hex, id) !== undefined ||
        workbench.airUnits.some(
          (air) => air.instanceId === id && air.hex.col === hex.col && air.hex.row === hex.row,
        ),
    )
    const pairSelected =
      selectedHere.length >= 2 && workbench.canConsolidateSelectionNow(selectedHere)
    if (
      token !== null &&
      !(enemyHit && hexActions.length > 0) &&
      !pairSelected &&
      openUnitContext(hex, token.id, anchor)
    )
      return
    const ids = enemyHit && hexActions.length > 0 ? [token.id] : contextSelectionAt(hex)
    if (pairSelected) for (const id of selectedHere) if (!ids.includes(id)) ids.push(id)
    /*
     * 用户 2026-11-12：目标侧空军任务以"格"为对象（空投点、铁路/桥梁格、敌方激活空军基地）。
     * 格上有算子时也补一份"目标格"菜单，让破交/扫荡/空运/空投有唯一入口。
     */
    if (hexActions.length > 0) ids.push(HEX_CONTEXT_ID)
    if (showCounterContext(hex, ids, anchor)) return
    /*
     * 用户 2026-11-18：初设右键没有可列的模式时，按同一判据写一行原因
     * （剧本不允许 / 无可用预备标记 / 相邻敌方攻击力单位），不摆空菜单。
     */
    if (!setup.finished && token !== null) {
      const own = ownCounterAt(hex, token.id)
      if (own !== undefined) workbench.noteSetupModeBlocked(own.instanceId)
    }
    /*
     * 用户 2026-11-16：右键敌方却整张菜单都没出来（例如炮击被 10.0e-A/10.1b 挡住 ⇒ 项按口径
     * 不出现）。DG 本身不是理由（10.0a），把真正卡住的那条规则写进地图提示行，避免误判。
     * 观察方≠行动方 / 有待决点选时菜单本就不开，不在这里解释（那是另一条权限闸，不是炮击规则）。
     */
    if (!canOpenCounterContext()) return
    const blocked = workbench.barrageEntryBlockReason(hex)
    if (blocked !== null) workbench.noteBarrageBlocked(blocked)
  }

  /**
   * 执行一条右键动作（单枚）
   *
   * ★ 用户 2026-11-09：从 `openContextAction` 里拆出——共用菜单要对**具备该能力的每个成员**
   * 逐个调用本函数，不具备的由调用方跳过。
   */
  function applyContextAction(hex: HexRef, instanceId: string, key: string): boolean {
    /*
     * 15.4：工程兵从相邻格缩减基地时，key 里带目标基地 id（见 `counterActionsAt` 的工程组）。
     * 其余动作一律清空，免得上一轮的缩减目标污染下一次空军面板。
     */
    reduceTargetBaseId.value = key.startsWith('air.baseReduce:')
      ? key.slice('air.baseReduce:'.length)
      : null
    const option = counterActionsAt(hex, instanceId).find((item) => item.key === key)
    if (option === undefined || option.disabledReason !== null) return false
    /*
     * 工程窗的地图点格分派排在加油/炮击等既有付款分派之前。
     * 打开另一条右键动作时先清掉旧工程会话，否则加油/战斗的下一击会被 `pickEngineerActionTargetAtHex`
     * 当成「点工程候选格」吞掉；airstrip/hedgehog 自身由下面 prepare 重写字段，故保留。
     */
    if (
      option.only !== 'airstrip' &&
      option.only !== 'hedgehog' &&
      unitActionIntent.value !== null
    ) {
      unitActionIntent.value = null
      unitActionHex.value = null
      unitActionUnitId.value = null
    }
    /*
     * ④：一次性能力**点即执行**，不开右栏面板（与设施动作的 `unitActionIntent` 路径分开）。
     * 全部转发到既有入口；这里只负责"把右键点中的那一枚"落到既有入口所需的选中态。
     */
    const unit = ownCounterAt(hex, instanceId)
    // 用户 2026-11-12：格伪目标 ⇒ 目标侧主动任务（先定目标，再在窗内按基地组队）
    if (instanceId === HEX_CONTEXT_ID) {
      // 13.5a：右键合法落点格 ⇒ 该格重建死亡堆单位（落点已由右键的格给定）
      if (option.only?.startsWith('rebuildDeadPile:')) {
        return workbench.rebuildDeadPileAtHexNow(option.only.slice('rebuildDeadPile:'.length), hex)
      }
      if (option.only === null || !option.only.startsWith('airTarget:')) return false
      const kind = option.only.slice('airTarget:'.length) as AirMissionKind
      return startTargetAirMission(kind, hex)
    }
    /*
     * 用户 2026-11-18：空军单位（地图基地窗 / 图外盒贴图）的动作 —— 与菜单同源，
     * 只按 `only` 前缀转发到既有入口。
     */
    if (
      workbench.airUnits.some((air) => air.instanceId === instanceId) &&
      option.only !== null &&
      (option.only.startsWith('airUnit') || option.only.startsWith('airUnitRefit'))
    ) {
      return runAirUnitAction(instanceId, option.only)
    }
    /*
     * ★ 用户 2026-11-09（第 7 条）：「模式改变」三项各自点即切换（改模式时显式只带这一枚，
     *   不误伤 `movePick` 整组）。
     */
    if (option.only !== null && option.only.startsWith('setupMode:')) {
      if (unit === undefined) return false
      const mode = option.only.slice('setupMode:'.length)
      if (mode !== 'combat' && mode !== 'move' && mode !== 'reserve' && mode !== 'strat')
        return false
      workbench.setUnitModeAtSetup(mode, undefined, [instanceId])
      closePopup()
      return true
    }
    if (option.only === 'move.orientation.toggle') {
      if (unit === undefined) return false
      workbench.selectedId = instanceId
      workbench.switchUnitMode(unit.mode.mode === 'combat' ? 'move' : 'combat', undefined, [
        instanceId,
      ])
      closePopup()
      return true
    }
    if (option.only === 'move.reserve.face') {
      if (unit === undefined) return false
      workbench.selectedId = instanceId
      workbench.switchReserveFaceNow(unit.mode.orientation === 'combat' ? 'move' : 'combat', [
        instanceId,
      ])
      closePopup()
      return true
    }
    if (option.only === 'move.reserve.cancel') {
      if (unit === undefined) return false
      workbench.selectedId = instanceId
      workbench.cancelReserveModeNow([instanceId])
      closePopup()
      return true
    }
    if (option.only === 'move.reserve.toggle') {
      if (unit === undefined) return false
      workbench.selectedId = instanceId
      if (unit.mode.mode === 'reserve') workbench.releaseReserveNow()
      else workbench.switchUnitMode('reserve', undefined, [instanceId])
      closePopup()
      return true
    }
    if (option.only === 'move.strat.toggle') {
      if (unit === undefined) return false
      workbench.selectedId = instanceId
      workbench.switchUnitMode(unit.mode.mode === 'strat' ? 'move' : 'strat', undefined, [
        instanceId,
      ])
      closePopup()
      return true
    }
    /*
     * 专规 3.5：右键只**开窗**。窗口里再点地图选格、按按钮落位（一个操作一个窗口）。
     */
    if (option.only === 'marker') {
      workbench.constructionMarkerKind =
        option.key === 'move.marker.airStrip' ? 'airStrip' : 'bridge'
      workbench.constructionMarkerPicked = true
      workbench.constructionMarkerError = null
      workbench.constructionMarkerHexText = ''
    }
    /*
     * 13.5a 第 2) 项：图上打残单位 → 落点固定本格，不出高亮，点即扣点。
     */
    if (option.only === 'rebuildOnMap') {
      workbench.rebuildOnMapUnitNow(instanceId)
      closePopup()
      return true
    }
    /*
     * ★ 用户 2026-11-10：加油唯一入口＝右键。菜单里点的是**某一法**（A/B/C），
     *   这里只落"受注单位 + 方法"，窗口（`fuel` 会话）里再完成来源与付款。
     *   不再沿用旧的"选中它 → 去移动窗里展开支付燃料"。
     */
    if (option.only !== null && option.only.startsWith('fuel:')) {
      const method = option.only.slice('fuel:'.length) as FuelMethod
      const opened = workbench.openFuelNow(instanceId, method)
      if (!opened) return false
      collapsedSessionKey.value = null
      closePopup()
      return true
    }
    /*
     * 2026-11-10 规格：右键敌方目标的三个操作 ⇒ 进**统一流程**（`ops` 会话）。
     * 这里只带目标格与操作类型；选单位 / 补给或空战 / 结算都在 `OpsFlowPanel` 的同一骨架里。
     */
    if (option.only === 'opsBarrage') return openOpsFlow('barrage', hex)
    if (option.only === 'opsBombing') return openOpsFlow('bombing', hex)
    if (option.only === 'opsHipShoot') return openOpsFlow('hipShoot', hex)
    if (option.only === 'railMove') {
      workbench.railMoveInputs.toHexText = ''
      if (
        unit !== undefined &&
        unit.noncombatKind !== 'sp' &&
        unit.noncombatKind !== 'supply_point'
      ) {
        workbench.selectedId = instanceId
      } else {
        workbench.railMoveInputs.fromDumpId =
          workbench.spDumpsOfSide.find(
            (dump) => dump.hex.col === hex.col && dump.hex.row === hex.row,
          )?.id ?? null
      }
    }
    if (option.only === 'airstrip' && unit !== undefined) {
      workbench.prepareAirConstructionWindowNow(
        option.key === 'move.construction.airstripBuild'
          ? 'airstripBuild'
          : option.key === 'move.construction.airstripUpgrade'
            ? 'airstripUpgrade'
            : 'baseBuild',
        instanceId,
      )
    }
    /*
     * 2026-11-26（工程入口改挂单位＋一个操作一个窗口）：
     *   开窗时把任务、执行途径、执行者、目标格、付款站一次写清（不再沿用上一轮的残留）。
     */
    if (option.only === 'hedgehog' && unit !== undefined) {
      const task = option.key === 'move.hedgehog.reduce' ? 'reduce' : 'build'
      const engineer = workbench.engineerChoices.some((item) => item.instanceId === instanceId)
      workbench.prepareHedgehogWindowNow(
        task,
        engineer ? 'engineer' : 'inPlace',
        instanceId,
        engineer ? '' : `${hex.col}.${hex.row}`,
      )
    }
    if (option.only === 'reduce' && unit !== undefined) {
      workbench.airInputs.reductionUnitIds = [instanceId]
      workbench.airError = null
    }
    // 用户 2026-11-12：14.11 转场 —— 先开基地窗勾机，再按模式选盒/目的基地
    if (option.only === 'transferBox' || option.only === 'transferBase') {
      if (unit === undefined) return false
      const mode = option.only === 'transferBox' ? 'box' : 'base'
      if (!workbench.beginTransferNow(mode, instanceId, false)) return false
      const anchor = popup.value
      openPopup(hex, anchor?.x ?? 0, anchor?.y ?? 0, 'content')
      return true
    }
    /*
     * 15.1（2026-11-17 收口）：整备**只有一个入口**——点格展开堆叠 → 从基地卡进整备。
     * 右键「整备飞机」并入该入口，不再当场建立整备中间态（否则基地右键会成为第三条入口）。
     */
    unitActionHex.value = { ...hex }
    unitActionUnitId.value = instanceId
    unitActionIntent.value = option
    closePopup()
    return true
  }

  /**
   * 右键菜单项的执行入口
   *
   * 共用菜单（选中多枚）⇒ 对**具备该能力且可用**的成员逐个生效，不具备的跳过、不报错；
   * 单枚菜单 ⇒ 只作用于该枚（堆叠窗内右键）。
   */
  function openContextAction(instanceId: string, key: string): boolean {
    const hex = popup.value?.hex
    if (hex === undefined || !canOpenCounterContext()) return false
    if (instanceId === SHARED_CONTEXT_ID) {
      // 13.9 整编：合成项不属于任何单枚，直接对整组选择落账
      if (key === 'rein.consolidate.selection') {
        const merged = workbench.consolidateSelectionNow([...contextTargets.value])
        /*
         * 2026-12-11：被并掉的那一枚（地面 / 飞机都算）已不在账上 ⇒ 从选择集里剔掉，
         * 否则下一次右键还会带着一个死 id 去开菜单（`pairSelected` 也会被它拖成假）。
         */
        const alive = new Set([
          ...workbench.units.map((unit) => unit.instanceId),
          ...workbench.airUnits.map((air) => air.instanceId),
        ])
        stackSelection.value = stackSelection.value.filter((id) => alive.has(id))
        closePopup()
        return merged
      }
      let applied = false
      for (const id of [...contextTargets.value]) {
        const option = counterActionsAt(hex, id).find((item) => item.key === key)
        if (option === undefined || option.disabledReason !== null) continue
        applied = applyContextAction(hex, id, key) || applied
      }
      closePopup()
      return applied
    }
    if (!contextTargets.value.includes(instanceId)) return false
    return applyContextAction(hex, instanceId, key)
  }

  /**
   * U1-b：**突围会话改为"点击该环节操作才出现"**
   *
   * 用户规格：「除增援外，各环节的操作改为点击该环节对应操作才出现会话框」。
   * 只加一个显示开关，不参与规则判定；换环节/换回合自动复位（`currentStepKey` 变化）。
   */
  const breakoutOpen = ref(false)
  function openBreakoutNow(): void {
    breakoutOpen.value = true
  }
  function closeBreakoutNow(): void {
    breakoutOpen.value = false
  }

  const sessionBase = computed<MapSessionBase | null>(() => {
    /*
     * ★ 用户 2026-11-10：加油唯一入口＝右键 → 打开**这一法**的加油窗。
     *   判据是 store 的显式受注单位（`fuelSubjectId`）；窗口内完成来源选择、付款与确认。
     *   若时序上闸门已关（换环节），这里直接把残态清掉，不把窗留在下一个环节。
     */
    if (workbench.fuelSubjectId !== null) {
      if (!workbench.actionAllowedNow('supply.fuel')) {
        workbench.closeFuelNow()
      } else {
        const subject = workbench.units.find((unit) => unit.instanceId === workbench.fuelSubjectId)
        return {
          kind: 'fuel',
          title: `加油（${workbench.fuelMethodLabel(workbench.fuelMethod)}）${
            subject === undefined ? '' : ` · ${subject.name}`
          }`,
          rule: '12.5c',
          width: 'min(430px, 94%)',
        }
      }
    }
    /*
     * 2026-11-10 规格：**三操作统一流程**独占会话框（排最前：宣布后 `barrageState` / `airState`
     * 会同时命中各自分支，必须由 ops 收口，保证三操作只有一条路径、一个骨架）。
     */
    const ops = opsFlow.value
    if (ops !== null) {
      const OPS_TITLES: Record<OpsFlowKind, string> = {
        barrage: '炮击（10.1）',
        bombing: '轰炸（10.2）',
        hipShoot: '低空扫射（14.7d）',
      }
      const OPS_RULES: Record<OpsFlowKind, string> = {
        barrage: '10.1b',
        bombing: '14.2f',
        hipShoot: '14.7d',
      }
      return {
        kind: 'ops',
        title: `${OPS_TITLES[ops.kind]} · 格 ${ops.targetHex.col}.${ops.targetHex.row}`,
        rule: OPS_RULES[ops.kind],
        width: 'min(430px, 94%)',
      }
    }
    const combat = workbench.combatState
    if (combat !== null && !combat.finished) {
      const overrun = combat.attackType === 'overrun'
      const where = combat.composition.defendingHex
      // 防御格可能还没选（9.1b 选防御格之前就有 combatState）⇒ 那时标题不带格号
      const suffix = where === undefined ? '' : ` · 格 ${where.col}.${where.row}`
      return {
        kind: 'combat',
        title: `${overrun ? '突袭结算（8.1）' : '战斗结算（9.2）'}${suffix}`,
        rule: overrun ? '8.1' : '9.2',
      }
    }
    /*
     * R-1（用户 2026-11-14）：不再为「已选攻方、尚未开打」起会话——发起屏（S1）已删，
     * 点可攻击格即开打并直接进补给步；这里若再给一张"发起战斗"卡，就是只能空点的残留。
     */
    const barrage = workbench.barrageState
    if (barrage !== null && !barrage.finished) {
      return { kind: 'barrage', title: '轰炸结算（10.0）', rule: '10.0', width: 'min(430px, 94%)' }
    }
    /*
     * B15c：**宣布之前**也开一个轰炸会话（判据＝轰炸工具开着 + 已选参炸单位 + 尚未宣布）。
     * 内容就是 `BarragePanel` 的"未宣布"那一段（类别 / 整体目标 / 参炸单位阵列 / 宣布）。
     */
    if (barrage === null && workbench.barrageActive && workbench.barrageSelectionAllowedNow) {
      return {
        kind: 'barrage',
        title: '宣布轰炸（10.0d）',
        rule: '10.0d',
        width: 'min(430px, 94%)',
      }
    }
    /*
     * B15a：**移动 / 突袭的操作链**也进会话框。
     *
     * 判据是「正在移动」本身（`moveInteraction !== null`）：6.1 的撤销一步 / 结束移动 / 放弃整次移动
     * 原先只挂在 `WorkbenchView`（引擎验证页）——对局台上**根本没有入口**（可玩通判据的缺口）。
     * 这里把它挂成一个会话：地图点堆叠 → 就地摊开选枚 → 移动 → 需要收束时这里给按钮。
     * 排在战斗 / 轰炸之后：突袭进格会立刻开战斗会话，那时先收束战斗（8.1a 的 3 MP 在推进步记账）。
     * **`finished` 即自动消失**（方案 §4.3「流程一结束即自动消失」）：结束移动后交互对象仍在 store 里
     * （6.1 的撤销仍可在验证页用），但不该继续占着地图上的会话框。
     */
    /*
     * B15d：**空军任务链**也进会话框（方案 §4.3：动作类才进会话框）。
     * 判据＝空军工具开着 + （任务已在跑 或 已选机待宣布）。会话里只挂"任务链"那一段
     * （`AirPanel only="mission"`）；摆放/整备/修建/缩减/夺取这些**事务性**动作仍在侧栏面板里。
     */
    if (
      /*
       * ★ 用户 2026-11-10：初设期冒出空军工具窗。根因：air 分支只问 `airActive`（默认 true）
       *   与选机/任务态，不问闸门 ⇒ 初设期（无环节）照样顶出来。这里补 `air.mission` 闸门。
       */
      workbench.actionAllowedNow('air.mission') &&
      workbench.airActive &&
      // 空军 2-10：任务结束（`finished`）即收束会话，不再显示「本环节已完成/任务已宣布」
      // 与必然被拒的主动返航入口
      workbench.airState?.finished !== true &&
      (workbench.airState !== null ||
        workbench.airMissionAirIds.length > 0 ||
        /*
         * ★ 用户 2026-12-04（UI 泄露）：`airEntryTarget` 只是目标侧引导的一次性触发，
         *   必须仍有一个**现存的目标格**可落。修前只判这个 ref：`clearAir()`（放弃任务 / 换阶段）
         *   已把 `airTargetHex` 清空，它却还在，于是空军任务窗原地复活，或回落到动作开始前的旧基地窗。
         */
        (airEntryTarget.value !== null &&
          workbench.airTargetHex !== null &&
          airEntryTarget.value.col === workbench.airTargetHex.col &&
          airEntryTarget.value.row === workbench.airTargetHex.row))
    ) {
      return {
        kind: 'air',
        title: `空军任务（14.2f）· ${workbench.airMissionKindLabel(workbench.airMissionKind)}`,
        rule: workbench.airState === null ? '14.2f-A' : '14.2f',
        width: 'min(430px, 94%)',
      }
    }
    /*
     * B15e：**补给检查链**进会话框（逐单位：判定 → 选来源 → 拖取/投递 → 断补处置）。
     * 判据＝`supplyState !== null`（已在检查中）；入口（受补给单位阵列）留在侧栏的账本段里，
     * 点一枚即开这条会话（见 `SupplyPanel only="ledger"` 与 `only="check"` 的分工）。
     */
    if (workbench.supplyState !== null && workbench.supplyState.finished !== true) {
      /*
       * ★ 用户 2026-12-04（UI 泄露）：补给检查完成后 `supplyState` 仍以 `finished` 留在 store
       *   （供账本与日志回看），但会话框必须随流程收束 —— 与战斗 / 移动的 `finished` 闸同一口径。
       *   修前只判 `!== null`，玩家点完「拖取/投递 / 断补处置」后旧补给窗一直挂着，再点别处也不消失。
       */
      return {
        kind: 'supply',
        title: '补给检查（12.6 → 12.3 → 12.6c/d）',
        rule: '12.0',
        width: 'min(430px, 94%)',
      }
    }
    /*
     * 条 12（M2）：**点非战斗单位 ⇒ 按类型路由到既有动作的会话**。
     * 排在战斗 / 轰炸 / 空军任务 / 补给检查之后（那些是"正在跑"的流程，优先收束），
     * 但在移动之前：点一枚 SP / 运输点 / 延补队 / 空军基地 / 工事，即开这一个会话，
     * 内容按 `unitActionFamily` 分派到右栏原可写面板（现收进会话，右栏只读）。
     */
    if (unitActionFamily.value !== null) {
      const intent = unitActionIntent.value
      if (intent !== null) {
        return { kind: 'unit', title: intent.label, rule: intent.rule, width: 'min(430px, 94%)' }
      }
      const family = unitActionFamily.value
      const title =
        family === 'supply'
          ? '补给点 / 运输（12.1 / 13.2 / 9.14）'
          : family === 'air'
            ? '空军基地（14.1a 落位 / 15.1 整备 / 15.3 简易机场）'
            : '工事（16.0b）'
      const rule = family === 'supply' ? '12.1' : family === 'air' ? '14.1a' : '16.0b'
      return { kind: 'unit', title, rule, width: 'min(430px, 94%)' }
    }
    const moving = workbench.moveInteraction
    if (moving !== null && !moving.finished) {
      /*
       * 2026-12-05（用户）：「移动窗只留一个小窗口」——标题不再把整叠名字铺开
       * （下方堆叠栏就是这一堆的名单），只报枚数；突袭进行中仍带 8.1a。
       */
      const overrun = workbench.overrunContext !== null
      const count = workbench.activeMoveUnits.length
      return {
        kind: 'move',
        // 「6.1」已在标题右侧条款徽标里，标题只留枚数（240 宽放不下长串）
        title: `移动 · ${count} 枚${overrun ? '（突袭中，8.1a）' : ''}`,
        rule: overrun ? '8.1a' : '6.1',
        // 2026-12-05（用户）：窗口只留一条收束条，不再占 430 宽（挡地图）
        width: 'min(240px, 72%)',
      }
    }
    /*
     * 条 10（M1）：移动准备——移动段内已选单位待开拔（尚未真正开始移动）。
     * 2026-12-05（用户）：**「开始移动」按钮已删**——取子清单活跃时地图直接铺可落点高亮，
     * 点高亮格＝同一击开拔并落子（突袭也可是第一个操作）。本会话只留待开拔清单的
     * 「全选 / 取消」与 12.5a 缺油拒绝原因，故标题不再写「开始移动」这句已不存在的动作。
     * 仅在**移动环节**出现：其它环节（战斗 / 轰炸 / 补给 / 重建 / 突围 …）也经 `expandStackAt`
     * 建了 `movePick`，但那是各自的参战 / 参炸选择集，不应触发移动会话。
     * ★ #6（用户 2026-11-10）：判据从「阶段＝movement」改成**闸门 `move.order`**——
     *   突围（12.8e）同在 C 段但不在移动环节，修前会被这支顶成「移动准备」、突围面板消失。
     */
    if (
      workbench.actionAllowedNow('move.order') &&
      workbench.movePick !== null &&
      /*
       * 缺陷 B（2026-11-14 实点）：**所属方校验**——取子清单按本环节行动方取池，
       * 池空（例如反应段只剩上一段的苏军选择集）⇒ 本环节没有可开拔的单位，不开移动会话。
       * 否则一张苏军「移动准备」会顶着轴方反应段，点 × 也因 movePick 未清而立刻重建。
       */
      workbench.movePickChoices.length > 0 &&
      (moving === null || moving.finished)
    ) {
      const count = workbench.movePick.ids.length
      return {
        kind: 'move',
        /*
         * ★ 2026-12-06：**空集不是"没有作业"**——作业在、名单空时仍然给这条会话，
         *   标题说"未选单位"，玩家在堆叠栏点回一枚即恢复可落点（见 `selectStackChip`）。
         *   修前这里随 `ids` 空而整条消失，玩家没有任何入口知道"这一格还开着"。
         */
        title: count > 0 ? `移动准备 · ${count} 枚` : '移动准备 · 未选单位',
        rule: '6.1',
        // 2026-12-05（用户）：取子只在下方堆叠栏点，本窗缩成一条收束条
        width: 'min(240px, 72%)',
      }
    }
    /*
     * ★ 用户 2026-11-10 口径更正：**加油不是"点选某一步"，而是右键菜单里的一项**。
     *   B18b 曾在此以 `fuelPaymentDue` 自动顶出"移动 / 燃料"会话（点单位/点格即进付款流程）——
     *   这条自动跳转已删；加油走右键（`fuel:<method>`）打开的 `fuel` 会话。
     */
    /*
     * B17a-2（方案 §4.7）：**盒内动作也进会话框**——「在盒卡里点到需要规则判定的动作 ⇒
     * 不弹第二个面板，而是在地图页展开那一个会话框；盒卡只负责『选谁』」。
     * 触发判据＝托盘里**展开着一张盒卡**（`containers.cardOpenId`）：展开本身就是在说
     * "我要对这个盒做点什么"，会话随之给出该盒相关的动作（抽签 / 收纳 / 移出 / 返场 / 离箱…）。
     *
     * ★ 实点缺陷（2026-11-14，B 段 13.5）：这段原先排在**增援面板之后**，而 13.5 重建环节
     *   增援面板必然自动出现 ⇒ 玩家按面板指示"盘面右键"展开死亡堆卡后，`containers` 会话
     *   永远被 `reinforce` 抢占，重建 / 永久移除**一个入口都没有**。盒卡展开是**玩家显式动作**，
     *   优先级必须高于"按环节自动出现"的面板，也不受 `collapsedSessionKey`（那是给自动面板用的）约束。
     */
    if (
      containers.openCardNeedsWindow &&
      (containers.openCardSide === null || containers.openCardSide === actingSide.value)
    ) {
      return {
        kind: 'containers',
        /*
         * C-1：标题点明**是哪一张卡**（动作已按该卡覆盖的盒过滤，见 ContainersPanel）。
         * ★ 用户 2026-11-10：标题不再挂三个条款号、标题栏也不放规则号 tag；
         *   盒卡自己保留阵营 tag —— 条款号只在各动作的 `?` 里。
         */
        title:
          containers.openCardBoxKinds?.includes('deadPile') === true
            ? '盒内动作：死亡堆'
            : containers.openCardName === null
              ? '盒内动作'
              : `盒内动作：${containers.openCardName}`,
        width: 'min(430px, 94%)',
      }
    }
    /*
     * B17a（方案 §10①「右侧栏只读」）：**增援段的动作面板**进会话框。
     *
     * 判据＝**当前环节属于增援段**（`segmentStep.id` 以 `reinforcement.` 开头）——
     * 环节名本身就说明"此刻允许做到货/重建/合并"，故不需要玩家先点开某个入口；
     * 而右栏那一份只读信息（当日到达清单、补员账本、结果摘要…）始终在。
     * 玩家可以把它收走（`collapsedSessionKey`），换环节/换回合自然重现。
     */
    const stepId = workbench.segmentStep?.id ?? ''
    /*
     * 2026-11-11（v7.1 第一段）：**取消到达块的自动关窗**。
     * 修前"手牌放完 ⇒ 整个 reinforce 会话返回 null"，玩家看不到收束按钮、也无法在本段内撤回；
     * 现在到达块由「结束本段」按钮收束（`workbench.endArrivalSegmentNow`），
     * 会话在到达段未收束前始终可见。
     */
    if (stepId.startsWith('reinforcement.') && collapsedSessionKey.value !== currentStepKey.value) {
      /*
       * ★ 条 5（R1）：增援段**全程只有一个会话框**，内容按子环节渐变
       *   （① 当回合到达：图阵列、点图落位、新增"到达已放"账本 →
       *    ② 放完自动掷可变增援/补员表，自动步并入本会话 →
       *    ③ 按表所得单位回列会话、照放 →
       *    ④ 自动进重建：会话变死亡堆图阵列、点可重建单位、地图高亮合法落点、点格落位）。
       *   B34 的「到货 / 重建两个窗口」已作废——这里只渲染**一个** `reinforce` 会话，
       *   其标题随 `segmentStep` 的子环节变化，面板（ReinforcementPanel）自身按环节渐变内容。
       */
      const label = workbench.segmentStep?.label ?? 'B 段'
      // v32 定稿（用户 2026-12-07 改题）：到达与掷骰合并成一窗两屏，副题「当日援军与随机事件」；
      // 慢动员是独立一段（专规 2.4），副题单列，不并进「当日援军」也不并进重建。
      let subtitle = label
      if (stepId === 'reinforcement.slowMobilization') subtitle = '慢动员'
      else if (reinforcementSegmentOf(stepId)?.id === 'arrivalRoll') subtitle = '当日援军与随机事件'
      return {
        kind: 'reinforce',
        title: '增援阶段',
        subtitle,
        // 条款号收进窗内 `?`：320 宽的窗头放不下多段规则号，也不该摆规则查询入口
        width: 'min(320px, 94%)',
      }
    }
    /*
     * 条 6（R3）：**突围环节**也挂一个会话框（把 `MovePanel` 里的突围块移进**会话**而非不可达的右栏）。
     *
     * 判据＝当前环节正是 `movement.breakout`（`stepHasWork` 已按 `canBreakout` 收紧 ⇒
     * 只有"真有单位能突围 / 有待返场"时才会出现这个环节）。内容由 `BreakoutPanel` 负责
     * （点图阵列里某一枚即 `breakoutNow`；另列待返场清单）。本框同样受 `collapsedSessionKey` 纪律约束。
     */
    if (
      workbench.segmentStep?.id === 'movement.breakout' &&
      breakoutOpen.value &&
      collapsedSessionKey.value !== currentStepKey.value
    ) {
      return {
        kind: 'breakout',
        title: '突围（12.8e）',
        rule: '12.8e',
        width: 'min(430px, 94%)',
      }
    }
    /*
     * B17a-3：**专规动作**的会话——由顶栏的「专规动作」按钮**显式**打开。
     *
     * 为什么不按环节触发：专规动作**跨多个段**（3.3b 治安检查在任意 H 清理段、16.0b 工事在移动段、
     * 专规 1.7 补给缓存在 D 段、专规 3.4 装甲集群是随时可声明的归属）——没有哪一个环节名能代表它们，
     * 硬挑一个环节只会让玩家在别处找不到入口。故用显式的工具按钮（与用户"能达成目的"的口径一致）。
     */
    /*
     * B37（方案 §3 步骤 2）：**专规会话改为"有本环节可做的专规动作时自动出现"** ——
     * 修前它靠顶栏一个常驻按钮（玩家得先知道"这条专规现在能做"才会去点它）。
     * 判据走闸门（`workbench.exclusiveActionsInStep`）：本环节一条可做的都没有 ⇒ 不弹。
     * 收起后在本环节内不再重现（与增援/盒内动作同一套 `collapsedSessionKey` 纪律）。
     *
     * ★ 用户 2026-11-16：闸门只表达"时机到了"，**不能当开关** —— 专规 3.4a 的段末闸门
     *   在每个玩家相位末都放行，拿它开窗等于每次都弹一个"当前没有分界线义务"的空面板。
     *   现在只认 `exclusiveAutoOpen`（真有选择：专规 3.4a 命中多枚 / 专规 3.4b 未归属 SP）；
     *   单候选义务由引擎段末自动判定 + 一行日志。
     */
    if (
      (workbench.exclusiveAutoOpen || exclusiveOpen.value) &&
      collapsedSessionKey.value !== currentStepKey.value
    ) {
      const sections = exclusiveSessionSections.value
      const first = sections[0]
      return {
        kind: 'exclusive',
        title: first ? `专规动作：${exclusiveSectionTitle(first)}` : '专规动作',
        rule: workbench.exclusiveActionsInStep[0]?.rule ?? '专规',
        width: 'min(430px, 94%)',
      }
    }
    /*
     * ★ 用户 2026-12-04（UI 口径纠正）：删掉 H7 的"移动工具就绪 · 点下一支己方堆叠"滞留窗。
     *   移动会话只属于「点了具体单位 / 正在开拔」这一串动作；结束即收，
     *   要动下一支就重新点那一支单位，不靠常驻工具窗连续操作。
     */
    return null
  })

  /**
   * 专规会话本环节可做的分节（顺序即会话步骤顺序；判据全来自 `exclusiveSectionPins`）
   *
   * 修前：一个 `exclusive:actions` 把五节与 专规 1.2 只读全塞进一个框（用户截图）。
   * 现在按节拆开，`sessionStep` 一次只暴露一节，面板用 `only=<节>` 只画那一节。
   */
  const exclusiveSessionSections = computed<readonly ExclusiveSessionSection[]>(() => {
    const pins = workbench.exclusiveSectionPins
    const out: ExclusiveSessionSection[] = []
    if (pins.panzer) out.push('panzer')
    if (pins.security) out.push('security')
    if (pins.hedgehog) out.push('hedgehog')
    if (pins.constructionMarker) out.push('marker')
    return out
  })

  /**
   * U1-b：**会话步骤事实**（只读）
   *
   * 用户硬要求：「对话框必须拆分，一个会话只办一件事；顺序服从流程，先强制义务再选做」。
   * 这里只把**既有 store 投影 / 引擎状态机**读成一份事实表，交给 `planSessionSteps`；
   * 不在组件里重算"现在该做哪一步"，也不新增规则。
   */
  const sessionFacts = computed<SessionStepFacts>(() => {
    const kind = sessionBase.value?.kind ?? null
    const combat = workbench.combatState
    const barrage = workbench.barrageState
    const air = workbench.airState
    const supply = workbench.supplyState
    const moving = workbench.moveInteraction
    const stepId = workbench.segmentStep?.id ?? ''
    const batch = workbench.frontalReservesToday
    /*
     * 14.5：拦截已宣布、拦截空战还没结算 ⇒ 会话改挂「拦截空战」卡，
     * 不借「防空」的名字（用户 2026-11-13）。
     */
    const interceptionCombatPending =
      air !== null &&
      air.step === 'flak' &&
      air.interception?.declared === true &&
      air.interception.combat === null
    /* `air` 与 `ops` 两支共用同一份空军事实（同一份 store 投影，别各拼一份） */
    const airFacts = (): NonNullable<SessionStepFacts['air']> => ({
      step: air?.step ?? 'declare',
      declared: air !== null,
      cargoLossPending: workbench.airCargoLossPending !== null,
      interceptionCombatPending,
    })
    return {
      kind,
      combat:
        kind !== 'combat'
          ? null
          : combat === null || combat.finished
            ? { started: false, step: 'composition', attackerArDeclared: false }
            : {
                started: true,
                step: combat.step,
                attackerArDeclared: combat.declaredAttackerArUnitId !== undefined,
                optionNkvdForced: workbench.combatNkvdForcedLosses,
              },
      barrage:
        kind !== 'barrage'
          ? null
          : barrage === null || barrage.finished
            ? { step: 'declare' }
            : { step: barrage.step },
      air: kind !== 'air' ? null : airFacts(),
      /*
       * 三操作统一流程：与其它环节同一套投影。
       * 空军第 2 步不另起步骤名，直接带上任务链的当前子步 ⇒ 门 id 与 `AirPanel` 同源。
       */
      ops:
        kind !== 'ops' || opsFlow.value === null
          ? null
          : {
              kind: opsFlow.value.kind,
              step: opsFlow.value.step,
              air: opsFlow.value.kind === 'barrage' ? null : airFacts(),
            },
      supply: kind !== 'supply' || supply === null ? null : { step: supply.step },
      move: {
        fuelPending:
          workbench.actionAllowedNow('move.order') &&
          workbench.fuelPaymentDue &&
          workbench.actionAllowedNow('supply.fuel'),
        pickPending:
          workbench.actionAllowedNow('move.order') &&
          workbench.movePick !== null &&
          (moving === null || moving.finished),
        moving: moving !== null && !moving.finished,
        overrunZocHeld: workbench.overrunZocHeld !== null,
      },
      reinforce:
        kind !== 'reinforce'
          ? null
          : {
              stepId,
              acked: workbench.reinforcementAcks
                .filter((key) => key.startsWith(`${workbench.turn}|${workbench.activeSide}|`))
                .map((key) => key.slice(`${workbench.turn}|${workbench.activeSide}|`.length)),
              /*
               * 用户 2026-12-07：到达与掷骰合并成一窗两屏 ⇒ 第一屏**恒在**（当日无援军也显示
               * 空态阵列与「完成」，按 p27 定稿），点完成只换屏、不推段（段由掷骰屏收束）。
               */
              arrivalPending: !workbench.arrivalSegmentClosed,
              randomEventPending:
                workbench.activeSide === 'axis' && isInRandomEventPeriod(workbench.date),
              // 3.6：只有掷出补给列车且还没落 2 SP 时才排这一窗（未掷出＝没有待办）
              supplyTrainPending: workbench.activeSide === 'axis' && workbench.supplyTrainPending,
              panzerGroupRulesOn: workbench.panzerGroupRulesOn,
              variableExitPending: workbench.variableExitForActiveSide,
              // 专规 1.6b：补员表窗口每个 B 段都要出现；掷表与落位都办完才允许「本步完成」
              replTablePending: true,
              specialReplPending:
                isSpecialReplAvailable(workbench.date) &&
                !workbench.hasSpecialReplDraw(workbench.activeSide, workbench.turn),
              // 专规 1.6b：补给表窗口同理；SP 未落账时 acknowledge 会拒绝
              supplyPlacePending: true,
              // v7.1 第二段：骰子产出汇进统一手牌，手牌非空才出「待放上手牌」窗
              handPending: workbench.rollHandPending,
              handPlacedCount: workbench.replPlacedThisSegment.length,
              rebuildAvailable: workbench.rebuildCandidates.length > 0,
              /*
               * ② 按方不渲染：方面军预备队是苏方专规（2.3c）内容。
               * 只在该方**自己的 B 段**才把这一步排进待决计划 —— 否则德军回合会
               * 因为「当天有批次」而冒出苏方的方面军预备队窗口。
               */
              frontalReservesPending:
                workbench.activeSide === 'soviet' &&
                batch !== null &&
                !workbench.frontalReservesClaimed.includes(batch.date),
              slowMobilizationVisible: workbench.slowMobilizationVisible,
              consolidationAvailable: workbench.consolidationAvailable,
            },
      breakout: kind === 'breakout',
      breakoutReturnPending: kind === 'breakout' && workbench.breakoutReturns.length > 0,
      containers: kind === 'containers',
      exclusive: kind === 'exclusive',
      exclusiveSections: kind === 'exclusive' ? exclusiveSessionSections.value : [],
      unit: kind === 'unit',
    }
  })

  /** U1-b：按规则顺序排好的待决事项（强制在前、选做在后） */
  const sessionSteps = computed(() => planSessionSteps(sessionFacts.value))
  /** U1-b：**当前暴露的那一个**（恒为 0 或 1；面板用 `<SessionStep :item>` 对齐） */
  const sessionStep = computed(() => exposedSessionStep(sessionSteps.value))
  /** U1-b：暴露数（守卫用例用；多待决同时出现即红） */
  const sessionStepCount = computed(() => (sessionStep.value === null ? 0 : 1))

  /**
   * 专规会话**当前这一窗只画哪一节**（`ExclusiveRulesPanel` 的 `only`）
   *
   * 与 `sessionStep` 同源：步骤由 `exclusiveSections` 按序展开，第一节即当前窗。
   * 显式打开（验证页 / 顶栏按钮）且本环节无置顶节时给 `null` ⇒ 面板沿用 `only="actions"`。
   */
  const sessionExclusiveSection = computed<ExclusiveSessionSection | null>(() => {
    if (sessionBase.value?.kind !== 'exclusive') return null
    return exclusiveSessionSections.value[0] ?? null
  })

  /**
   * B17a-3：专规动作会话的开关（顶栏按钮打开 ⇒ 地图上展开那一个会话框）
   *
   * 与 `collapsedSessionKey` 无关：它是"想用时打开"，不是"环节到了自动出现"。
   */
  const exclusiveOpen = ref(false)

  /**
   * 打开/关闭专规动作会话（验证页与测试用的**显式**开关；对局台已改为按闸门自动出现）
   *
   * B37：显式打开要能**压过"本环节已收起"** —— 否则玩家收起一次之后就再也打不开了；
   * 关掉时只复位开关（收起态由 `cancelSession` 记）。
   */
  function setExclusiveOpen(open: boolean): void {
    exclusiveOpen.value = open
    if (open) collapsedSessionKey.value = null
  }

  /**
   * B17a：**被玩家收起的会话**（只认"可收起"的那几种）
   *
   * 与 `combat`/`barrage`/`move` 那几种不同：**增援段的动作面板**不是一台状态机，
   * 它的存在只是"此刻这个环节允许做这些事"；玩家看完就可以把它收走（不必等环节结束）。
   * 收起记在**环节键**上（`回合|阶段|环节`）——换环节/换回合自然失效，不必手清。
   */
  const collapsedSessionKey = ref<string | null>(null)

  /** 当前环节键（收起态就是按它记的） */
  const currentStepKey = computed<string>(
    () =>
      `${String(workbench.turn)}|${workbench.phase}|${workbench.segmentStep?.id ?? workbench.segmentStepIndex}`,
  )

  /** U1-b：突围会话的显式开关只在本环节有效（换环节/换回合即复位） */
  watch(currentStepKey, () => {
    breakoutOpen.value = false
    unitActionIntent.value = null
    unitActionHex.value = null
    unitActionUnitId.value = null
    /*
     * ★ 用户 2026-11-10：进突围环节却冒出重建（盒内）窗口。
     *   根因是这只"换环节清理"没管盒卡展开：重建环节展开的死亡堆卡（`containers.cardOpenId`）
     *   随环节切换存活，走到突围环节时 `containers` 会话照样被顶出来。
     *   ⇒ 换环节统一清：盒卡收起、浮窗关掉；右键菜单 / 会话意图已在上方清。
     */
    if (containers.cardOpenId !== null) containers.toggleCardOpen(containers.cardOpenId)
    if (containers.popupCardId !== null) containers.setPopupCard(null)
    if (popup.value?.variant === 'context') closePopup()
  })

  /*
   * 2026-12-05（用户「点格只要下方堆叠栏，别再拿窗挡屏幕」）：
   *   初设收尾（"确认并继续"/"开始对局"）那一刻，布设时开着的格子窗与展开态不该带到对局里。
   *   修前开局就有一个「格 X」大窗钉在地图中央，玩家点哪都以为是自己点出来的。
   *   只清显示态，不碰盘面与选择集之外的任何东西。
   */
  watch(
    () => setup.finished,
    (finished) => {
      if (!finished) return
      closePopup()
      expandedStack.value = null
      // 2026-12-07：栏的独立锚点也要收——初设期点过的格不该带到开局首屏
      activeHex.value = null
      stackSelection.value = []
    },
  )

  /*
   * 用户 2026-12-04（UI 泄露）：**单框接管即作废旧上下文**。
   *
   * 修前：从基地窗里起一次空军任务后，基地动作的 `unitActionHex` 一直留在 store 里；
   * 任务跑完 `airState.finished` 把 air 会话收掉，`sessionBase` 便回落到那张基地窗 ——
   * 玩家看到「空军任务结束又弹出空军基地/旧设施面板」。点别的格若走 `handleStackClick`
   * 提前 return，也不会经过 `onHexClick` 末尾的清理。
   *
   * 现在只要会话框被非 `unit` 的更高优先级流程接管，就立即清掉 unit 动作上下文；
   * 空军引导 ref 也只在 air 会话存活期间有效，切到别的会话 / 收束即清。
   */
  watch(
    () => sessionBase.value?.kind ?? null,
    (kind, previous) => {
      if (kind !== null && kind !== 'unit') clearUnitActionContext()
      if (previous === 'air' && kind !== 'air') airEntryTarget.value = null
    },
    { flush: 'sync' },
  )
  // 空军工具关掉 ⇒ 目标侧引导失效；再开工具时不能拿上一趟的目标复活任务窗。
  watch(
    () => workbench.airActive,
    (on) => {
      if (!on) airEntryTarget.value = null
    },
  )

  /**
   * P3 / UI3：会话**显示身份**的序号
   *
   * 只在 `kind` 变化时递增（含 `null → kind` 与 `kindA → kindB`）；同一会话存活期间
   * 无关重绘不递增 ⇒ 组件身份稳定。`flush: 'sync'` 让同一击内的读值也确定（测试可同步断言）。
   */
  const sessionNonce = ref(0)
  watch(
    () => sessionBase.value?.kind ?? null,
    (kind, previous) => {
      if (kind !== null && kind !== previous) sessionNonce.value += 1
    },
    { flush: 'sync' },
  )

  /**
   * 会话的关闭语义（P3 / UI3）
   *
   * 只读既有 store 事实：战斗/轰炸的「不能关」判据来自 `workbench` 的同源查询，
   * 本处不重算「是否已提交」。
   */
  function closePolicyOf(kind: MapSessionKind): { policy: MapSessionClosePolicy; reason?: string } {
    if (kind === 'combat') {
      const reason = workbench.combatCancelBlocker()
      return reason === null ? { policy: 'cancel' } : { policy: 'refused', reason }
    }
    if (kind === 'barrage') {
      const reason = workbench.barrageCancelBlocker()
      return reason === null ? { policy: 'cancel' } : { policy: 'refused', reason }
    }
    if (
      kind === 'reinforce' ||
      kind === 'breakout' ||
      kind === 'containers' ||
      kind === 'exclusive' ||
      kind === 'unit'
    ) {
      return { policy: 'collapse' }
    }
    return { policy: 'cancel' }
  }

  const session = computed<MapSession | null>(() => {
    const base = sessionBase.value
    if (base === null) return null
    const close = closePolicyOf(base.kind)
    return {
      ...base,
      sessionId: `${base.kind}#${sessionNonce.value}`,
      closePolicy: close.policy,
      ...(close.reason === undefined ? {} : { closeBlockedReason: close.reason }),
    }
  })

  /**
   * 11 号：点地图空白处 = 退掉当前待点格（与 Esc 的第一层一致）
   *
   * 只退「正在选格」这一层，不顺手关会话/面板：误点空白不该把战斗或补给窗关掉；
   * 没有待点态时返回 false，让调用方当作一次普通空白点击。
   */
  function cancelBlankPick(): boolean {
    /*
     * 用户 2026-11-18：**分层**退——先退「正在选格」，再退「待开拔」。
     * 两层都要顺带清掉地图上的选择环（`stackSelection` 是视觉那一半）；
     * 战斗/补给面板不动：误点空白不该把正在结算的窗关掉。
     */
    if (workbench.cancelHexPick()) return true
    if (workbench.movePick !== null) {
      workbench.cancelMovePick()
      stackSelection.value = []
      return true
    }
    if (stackSelection.value.length > 0) {
      stackSelection.value = []
      return true
    }
    return false
  }

  /**
   * 取消当前会话 —— **标题栏「×」与 `Esc` 共用的唯一一条路**
   *
   * 一律落到引擎/操作台的 `cancelXxx`（方案 §4.3「Esc = 取消当前会话（等价于「取消」按钮）」）：
   * 视图侧不自己拼"关掉面板"的语义，否则同一件事会有两种收场（一种回滚、一种不回滚）。
   * 返回是否真的取消了（快捷键层据此决定要不要吃掉这次按键）。
   */
  function cancelSession(): boolean {
    // B27：正在待点格 ⇒ Esc / × 先退它（它是"最后发生的事"，也是一次显式的模态选择）
    if (workbench.cancelHexPick()) return true
    const current = session.value
    if (current === null) return false
    /*
     * P3 / UI3：域已提交/待结算 ⇒ **不能关**。
     * 仍调用领域取消以保留它的 warning 日志与错误态，但如实返回 false：
     * 「按钮/×/Esc」都不假装取消成功。
     */
    if (current.closePolicy === 'refused') {
      if (current.kind === 'combat') workbench.cancelCombat()
      else if (current.kind === 'barrage') workbench.cancelBarrage()
      return false
    }
    // 10.0 的「放弃本次轰炸」是 `cancelBarrage`（写 10.0 的日志）；此前视图用的是
    // `setBarrageActive(false)`——那会把「轰炸工具」一并关掉，且日志说成"工具已关闭"，
    // 与面板里的「取消」按钮不是同一件事。
    if (current.kind === 'combat') {
      // B15b：**宣布之前**的会话没有引擎状态可取消 ⇒ 取消＝清掉这次的选子与防御格（9.1）
      if (workbench.combatState === null) workbench.clearCombat()
      else workbench.cancelCombat()
    } else if (current.kind === 'move') {
      /*
       * 用户 2026-11-18：**结束移动＝提交**——关窗只收会话，绝不再回滚位置与 MP。
       * 修前这里落到下面的 `abortMoveNow()`，把刚提交的移动整笔退回（可满 MP 重走）。
       */
      if (workbench.moveInteraction?.finished === true) {
        workbench.dismissFinishedMoveNow()
        stackSelection.value = []
        return true
      }
      /*
       * H7：结束移动后的"移动工具就绪"滞留态 —— × / Esc 只收这段滞留，不碰盘面。
       */
      if (
        workbench.moveInteraction === null &&
        workbench.movePick === null &&
        workbench.moveLinger
      ) {
        workbench.dismissMoveLinger()
        stackSelection.value = []
        return true
      }
      /*
       * ★ B26：`kind:'move'` 有**两个来源**——真在移动的（`moveInteraction` 非空）
       *   与"选了耗油单位但还没加油"的待付态（`fuelPaymentDue` 为真时 `moveInteraction` 是 null）。
       *   修前一律调 `abortMoveNow()`，而它在没有移动交互时第一行就返回 ⇒
       *   **缺油那一路点 × 毫无反应**（用户报告 #4「堆叠会话框点 × 有时候关不掉」）。
       */
      if (workbench.moveInteraction !== null) {
        // 用户 2026-11-13 批：放弃＝整次回滚；越过不可逆边界（突袭/9.14/ 专规 1.4b）后改走
        // `finishMove()` 收束退出——不回滚、也不把会话留在「点了没反应」的状态。
        if (workbench.canAbortMove) workbench.abortMoveNow()
        else workbench.finishMove()
      } else {
        // 没在移动 ⇒ 退掉这次选中与待付（`movePick` 也要清，否则付款受益集还挂着）
        workbench.cancelMovePick()
        workbench.selectedId = null
      }
    }
    // B15d/B15e：空军的"放弃本次任务"与补给的"放弃本次检查"各自已有 cancelXxx（会清掉选子/中间态）
    else if (current.kind === 'air') {
      workbench.cancelAir()
      airEntryTarget.value = null
    } else if (current.kind === 'supply') workbench.cancelSupply()
    // B17a：增援段的动作面板没有状态机可回滚 ⇒ 收起它（记在环节键上，换环节自然重现）
    else if (current.kind === 'reinforce') collapsedSessionKey.value = currentStepKey.value
    /*
     * B17a-2：盒内动作同理——收起 = 把那张盒卡也合上（它正是这个会话的触发源）。
     * ★ 2026-11-14：**不**记"本环节已收起"。盒内动作是玩家显式打开的，收起后应当回到
     *   本环节本来那张自动面板（13.5 重建段就是增援面板），否则一点 × 就把 B 段整段锁死。
     */
    else if (current.kind === 'containers') {
      /*
       * 2026-11-26：焦点卡现在可能来自**浮窗**（`popupCardId`，托盘删除后它就是"展开"）
       * 而不是遗留的 `cardOpenId` ⇒ 两个都收，否则会话关了会立刻原地重生。
       */
      containers.cardOpenId = null
      containers.setPopupCard(null)
    }
    //
    // B17a-3 + B37：专规动作既是"想用时打开"的会话，也会**按闸门自动出现** ⇒
    // 取消要**两样都做**：关掉显式开关 ＋ 记下"本环节已收起"（否则自动出现会立刻把它弹回来）。
    else if (current.kind === 'exclusive') {
      exclusiveOpen.value = false
      collapsedSessionKey.value = currentStepKey.value
    }
    // 条 12（M2）：单位动作会话没有引擎状态机 ⇒ 收起即清掉"正在对其做动作"的那枚
    else if (current.kind === 'unit') {
      clearUnitActionContext()
    }
    // 条 6（R3）：突围环节没有状态机 ⇒ 收起（与增援/盒内/专规同规，不落到轰炸分支）
    else if (current.kind === 'breakout') {
      breakoutOpen.value = false
      collapsedSessionKey.value = currentStepKey.value
    }
    // 用户 2026-11-10：右键打开的加油窗 —— 关闭＝清受注单位/来源/方法，不碰移动准备
    else if (current.kind === 'fuel') workbench.closeFuelNow()
    // 2026-11-10：三操作统一流程 —— 取消整单（炮击走 cancelBarrage，空军走 clearAir）
    else if (current.kind === 'ops') cancelOpsFlow()
    // B15c：同理——宣布之前退掉参炸选子，宣布之后才是 `cancelBarrage`
    else if (workbench.barrageState === null) workbench.clearBarrageSelectionNow()
    else workbench.cancelBarrage()
    /*
     * 用户 2026-11-18：取消会话（Esc / ×）后**选择环不再留在旧单位上**。
     * 数据态（movePick / moveInteraction）已由各自 cancel 路径清掉，这里只补视觉那一半：
     * `stackSelection` 是地图金色环的来源，跨会话留着会让玩家以为那几枚仍然是"下一步的参与者"。
     */
    stackSelection.value = []
    return true
  }

  const popup = ref<MapPopupState | null>(null)

  /**
   * 打开小窗（锚点由视图用 `MapCanvas.hexToLocal` 换算后传入）
   *
   * ★ 用户 2026-11-10：**点己方堆叠即自动展开该格**由 `onHexClick` 的闲置分支完成
   *   （摊开优先于开窗，摊开即起移动会话，窗不再同屏）。这里只负责锚点与内容，
   *   不重复摊开——否则会给「查看内容」类小窗强塞一个取子集合。
   */
  function openPopup(
    hex: HexRef,
    x: number,
    y: number,
    variant: MapPopupVariant = 'content',
    options?: { airFocus?: boolean },
  ): void {
    popup.value = {
      hex: { col: hex.col, row: hex.row },
      x,
      y,
      variant,
      ...(options?.airFocus === true ? { airFocus: true } : {}),
    }
    // 2026-12-07：开内容窗同样是"在看这一格"⇒ 堆叠栏跟着这一格（关窗不清，见 `closePopup`）
    activeHex.value = { col: hex.col, row: hex.row }
  }

  /**
   * 关闭小窗
   *
   * ★ 用户 2026-11-10：**关窗即自动收起**该格的摊开（只收与这张内容窗同一格的扇面；
   *   右键菜单等其它浮层的开合不碰摊开态）。
   */
  function closePopup(): void {
    /*
     * 15.1B（2026-12-09 实走）：付款窗一关就等于取消支付。
     *
     * 「确认支付」按钮长在整备小窗里；修前关窗只清 `popup`，`refitStage` 仍是 `pay`，
     * 高亮与已选站还挂着，但按钮随窗消失 ⇒ 玩家卡在付补给、只能重开整备。
     */
    if (workbench.refitBase !== null) workbench.cancelRefitNow()
    const closed = popup.value
    popup.value = null
    contextTargets.value = []
    if (
      closed !== null &&
      closed.variant === 'content' &&
      expandedStack.value !== null &&
      expandedStack.value.hex.col === closed.hex.col &&
      expandedStack.value.hex.row === closed.hex.row
    )
      expandedStack.value = null
  }

  /**
   * 批 A 切片 3①：**会话一出现就把已开的小窗收掉**（修前没有任何 watcher 管这件事）
   *
   * 与"点格开窗"同一目标的两半：那一半只在闲置态开窗（不会与刚起来的会话抢同一屏），
   * 这一半防"小窗开着、会话从别的路径起来了"（面板按钮 / 快捷键 / 自动连跑推进入下一环节时自动开会话）。
   * 判据用**会话种类**（`session` 是 computed，每次求值都是新对象，直接 watch 会因无关重算而误关）。
   */
  watch(
    () => session.value?.kind ?? '',
    (kind) => {
      if (kind !== '') closePopup()
    },
    // flush: 'sync' —— 本击之内就要收干净：否则同一拍里"会话已起、小窗还开着"，
    // 视图会画出一帧两个框（也与用例的即时断言口径一致）。
    { flush: 'sync' },
  )

  /** 战斗一收束就给一次 toast（`finished` 只翻转一次；清战斗态后自动归位） */
  watch(
    () => workbench.combatState?.finished === true,
    (finished) => {
      if (finished) ui.pushToast('success', '战斗结束')
    },
  )

  /** 小窗内容：这一格有什么（地面按 4.9a 裁剪；飞机只列本方） */
  const popupContent = computed<MapPopupContent | null>(() => {
    const state = popup.value
    if (state === null) return null
    const all = stackTokensAt(state.hex).filter((token) => token.air !== true)
    /*
     * 批 A 切片 3②：**候选按环节过滤**（用户口径 9.17⑤）。
     *   己方算子只有"本环节能行动"的那些进候选（判据＝操作台的参与集合，与地图上的可点性**同一条**）；
     *   敌方算子照列（4.9a 的目标，不是候选）；被滤掉的己方算子给一行如实交代（含规则号）。
     */
    const actionableOwnIds = all
      .filter(
        (token) =>
          token.side === hotseat.viewerSide && workbench.participatingUnitIds.includes(token.id),
      )
      .map((token) => token.id)
    const blockedOwn = all
      .filter((token) => token.side === hotseat.viewerSide && !actionableOwnIds.includes(token.id))
      .map((token) => {
        const verdict = participationVerdictOf(token.id)
        const step = workbench.segmentStep
        return {
          id: token.id,
          // 同一出口同口径：清单里也点名单位，不拿印值 `A-AR-MA` 当标识
          label: token.name ?? token.label,
          rule: verdict !== null && !verdict.ok ? verdict.rule : (step?.rule ?? '2.2'),
          reason:
            verdict !== null && !verdict.ok ? verdict.reason : '本环节不参与（不在可行动集合里）',
        }
      })
    const stackUnits = all.filter(isGroundStackUnit)
    return {
      hex: state.hex,
      units: stackUnits,
      selectableIds: stackUnits
        .filter((token) => token.side === hotseat.viewerSide)
        .map((token) => token.id),
      airUnits: workbench.airUnitsAt(state.hex, hotseat.viewerSide),
      hidden: hotseat.hasHiddenContent(state.hex),
      actionableOwnIds,
      blockedOwn,
    }
  })

  /** 该格是否在「当前该方的撤退落点」里（点它＝给当前单位定落点） */
  function retreatDestinationAt(hex: HexRef): boolean {
    const plan = retreatSidePlan.value
    if (plan === null) return false
    const unit = retreatUnit.value
    if (unit === null) return false
    return unit.destinations.some((item) => item.hex.col === hex.col && item.hex.row === hex.row)
  }

  /** 该格是否是当前可付款的补给站 */
  function supplyDumpAt(hex: HexRef): { id: string; side: 'attacker' | 'defender' } | null {
    const found = combatSourceDumps.value.find(
      (dump) => dump.hex.col === hex.col && dump.hex.row === hex.row,
    )
    return found === undefined ? null : { id: found.id, side: found.side }
  }

  /** 条 12（M2）：该格是否有**非战斗单位**（sp / 运输点 / 延补队 / 空军基地 / 工事…） */
  function hasNonCombatUnitAt(hex: HexRef): boolean {
    return workbench.units.some(
      (unit) =>
        unit.hex.col === hex.col &&
        unit.hex.row === hex.row &&
        (unit.noncombatKind ?? null) !== null,
    )
  }

  /** 该格**本方**非战斗单位（"点哪一枚就对哪一枚操作"的候选；敌方的只显示不操作） */
  function ownNonCombatAt(
    hex: HexRef,
  ): readonly { instanceId: string; noncombatKind?: string | null }[] {
    return workbench.units.filter(
      (unit) =>
        unit.side === workbench.activeSide &&
        unit.hex.col === hex.col &&
        unit.hex.row === hex.row &&
        (unit.noncombatKind ?? null) !== null,
    )
  }

  /**
   * 该格是不是"就这一枚"（本轮是否需要省掉"先摊堆叠"这一步）
   *
   * 用户 2026-10-25：点格先摊堆叠、点枚再操作；只有格里没有别的东西可分辨时（1 枚可见且是本单位）
   * 才直接进它的操作 —— 否则一律先列清单，让玩家自己点。
   */
  function onlyOwnNonCombatAt(hex: HexRef): boolean {
    return ownNonCombatAt(hex).length === 1 && stackTokenIdsAt(hex).length <= 1
  }

  /**
   * 2026-11-26：点中工程候选格 ⇒ 写目标 + **直接进入付款补给步**
   *
   * 右键开窗时已经把施工者、任务定死；这里不再要求玩家回窗里点「点地图选格」或「在地图上选付款站」。
   * 付款站仍由玩家在地图上点（12.3a/12.3b）——本函数只把选站模式打开。
   */
  function pickEngineerActionTargetAtHex(hex: HexRef): boolean {
    const intent = unitActionIntent.value
    if (intent === null) return false
    const hexText = `${hex.col}.${hex.row}`
    if (intent.only === 'airstrip') {
      const candidates = workbench.airConstructionCandidateHexes(workbench.airConstructionTask)
      if (!candidates.some((item) => item.col === hex.col && item.row === hex.row)) return false
      workbench.constructionInputs = {
        ...workbench.constructionInputs,
        hexText,
        payDumpId: null,
      }
      workbench.constructionError = null
      // 15.3 / 15.2A 三个任务都要付款；没有可达补给站时 toggle 会给话术并保持关闭。
      if (!workbench.constructionPayPick) workbench.toggleConstructionPayPick()
      return true
    }
    if (intent.only === 'hedgehog') {
      const candidates = workbench.hedgehogCandidateHexes(workbench.hedgehogWindowTask)
      if (!candidates.some((item) => item.col === hex.col && item.row === hex.row)) return false
      workbench.hedgehogInputs = { ...workbench.hedgehogInputs, hexText, payDumpId: null }
      workbench.hedgehogError = null
      // 16.0c 缩减免费；16.0b 修建才需要付款站。
      if (workbench.hedgehogWindowTask === 'build' && !workbench.hedgehogPayPick)
        workbench.toggleHedgehogPayPick()
      return true
    }
    return false
  }

  /**
   * 点地图（地图优先交互的**唯一入口**）
   *
   * ★ B26 重排（用户报告「一次点击出现两个框」「点堆叠总是默认移动第一枚」「炮击选不中炮兵」）：
   *   修前的次序是「**先**交给操作台 `clickHex`（棋子语义：选中/取子/开拔）**再**决定摊开与小窗」，
   *   于是操作台的副作用总是先发生 —— 选中被写成"堆叠顶上一枚"、取子集被覆盖成整格、
   *   同一次点击既起了移动（会话框）又开了小窗。现在的次序：
   *
   *   ⓪ 已摊开 ⇒ 全交给展开态（点枚切换 / 翻页 / 点空白收起），**不再往下走**；
   *   ① 初设落位（IV）：点地图即落位；
   *   ② **模态待决**：位移 / 突袭 / 撤退 / 推进 / 战斗补给站 / 空军任务格 —— 玩家已明确表达"在选什么"；
   *   ③ 闲置态点到有堆叠的格 ⇒ **就地摊开**（"看这一格"优先于"开始移动"）；
   *   ④ 其余才交给 `clickHex`（选单位 / 开拔 / 走一步 / 打一仗）。
   *
   *   末尾的小窗再叠一道闸：**本击已经产生/切换了会话框，就不再开小窗**（一次点击只出一个 UI）。
   */
  function onHexClick(
    hex: HexRef,
    anchor?: { x: number; y: number },
    world?: { x: number; y: number },
    scale = 1,
  ): void {
    /*
     * 联机只读：这一击只允许“查看这一格”，不得进入任何动作分派。
     *
     * 必须排在突围/初设/待决/选源/摊开之前——那些分派都会写盘面或改选择集。
     * 2026-12-05（用户）：堆叠窗已删，只看这一格也走**下方堆叠栏**——
     * 把该格可见算子放进同一份 `stackSelection`（不碰 movePick，不写盘面）。
     */
    if (onlineViewerReadOnly.value) {
      const observerStack = stackTokensAt(hex).filter((token) => token.hiddenStack !== true)
      stackSelection.value = observerStack.map((token) => token.id)
      expandedStack.value = observerStack.length > 0 ? { hex, page: 0 } : null
      closePopup()
      return
    }
    /*
     * 2026-12-08（用户 2026-12-07 PvE 实测）：**上一笔移动已结束（finished）⇒ 这一击先把它收掉再干活**
     *
     * 修前 `moveInteraction` 在 `finishMove` 后仍以 `finished: true` 留在 store 里：
     *   · `isIdleForStack()` 判成"还有交互" ⇒ 点新格不走摊开/开窗分支，`activeHex` 不更新；
     *   · 只有 `clickHex` 里那句惰性 `clearMoveInteraction()` 在末尾收尾 —— 那一击已经用掉了。
     * 于是观感＝"行动完后点新格不出堆叠栏"，要点第二次（或长按某枚借 `popup` 的锚点）才出。
     *
     * 这里在入口处先把已结束的交互收掉（只收会话，不回滚：提交语义仍由 `finishMove` 保证），
     * 同一击继续按"闲置态点格"分派 ⇒ 新格的摊开/开窗/单枚设施捷径都能正常写 `activeHex`。
     */
    if (workbench.moveInteraction?.finished === true) workbench.dismissFinishedMoveNow()
    /*
     * 条 6（R3）：突围环节**点可突围的单位即自动结算**（12.8e）。
     * 排在 `handleStackClick` 之前：本环节不进"展开/选枚"那一套，点格直接当作"对这枚突围"——
     * 骰子缺省自动（`breakoutNow` 在 `breakoutInputs.die` 为空时自掷），故点一下即尝试一次突围。
     */
    if (isBreakoutSegment.value) {
      const target = breakoutUnitIdAt(hex)
      if (target !== null) {
        workbench.breakoutNow(target)
        return
      }
    }
    /*
     * 切格即收起（用户 2026-11-10）：摊开只属于当前那一格——点别的格先收掉，
     * 再由这一击自己的分派决定是否在**新格**自动摊开（点己方堆叠 ⇒ `openPopup` 里摊开）。
     */
    if (
      expandedStack.value !== null &&
      (expandedStack.value.hex.col !== hex.col || expandedStack.value.hex.row !== hex.row)
    )
      expandedStack.value = null
    /*
     * 2026-12-07：点到**没有可见算子**的格 ⇒ 堆叠栏清空（否则栏会停在上一格的名单上）。
     * 有算子的一律在下面各自的入口写 `activeHex`（点枚 / 点格面摊开 / 开窗 / 单枚设施捷径）。
     */
    if (stackTokensAt(hex).filter((token) => token.hiddenStack !== true).length === 0)
      activeHex.value = null
    /*
     * ⓪ 已摊开 ⇒ 展开态优先，且**不落到下面的既有分派**
     *
     * ★ 修（2026-10-30）：这一条原先排在**一切模态待点之前**，而 `expandedStack` 只在
     *   换回合/换段/换方时收起（展开态本身不随会话收起）。于是"先摊开某格、再打开一个
     *   要在地图上点格的动作"时，第一击被展开态吃掉：点在令牌上 ⇒ 改一个看不见的选择集；
     *   点在空白 ⇒ 只是把扇面收掉。玩家观感＝"点高亮的落点没反应"（初设落位 / 增援落点 /
     *   工事格 / 撤退落点 / 补给站付款全都踩）。
     *   口径：**只要此刻有一个"等玩家点格"的模态态**，这一击就归它，展开态让路。
     */
    const modalPickLive =
      setup.placing !== null ||
      setup.truckPickActive ||
      workbench.refitBase !== null ||
      workbench.hexPickView !== null ||
      workbench.constructionPayPick ||
      workbench.hedgehogPayPick ||
      workbench.fuelSubjectId !== null ||
      workbench.combatState?.step === 'options'
    /*
     * ⑦ 12.3 选源：点高亮的来源格即选定（再点同一格取消）。
     * 排在堆叠展开之前——来源格常与补给站/单位同格，这一击的意思明确是「选这个来源」；
     * 也只有补给检查正停在选源/已选步时才会吃掉这一击（其余情况交回常规分派）。
     */
    if (workbench.pickSupplySourceAtHexNow(hex)) {
      closePopup()
      return
    }
    // 专规 3.4b：点地图上高亮的「已预摆、尚未指定」德军 SP ⇒ 选中它，等待 Guderian / Hoth 二选一
    if (setup.pickPendingOwnershipHex(hex)) {
      closePopup()
      return
    }
    // 炮击第 2 步：点高亮的补给站即付款来源（10.1b；用户口径「点补给站支付」）
    if (pickOpsBarrageSupplyAt(hex)) {
      closePopup()
      return
    }
    /*
     * 15.3 / 15.2A / 16.0b / 12.5c：建造、工事、加油的付款站地图点选
     *
     * 与炮击/整备同一套：只在这一步开着时接管点击；未点中候选格则照常往下走（不吞点击）。
     */
    if (workbench.constructionPayPick) {
      const payDump = workbench.constructionPayDumps.find(
        (item) => item.hex.col === hex.col && item.hex.row === hex.row,
      )
      if (payDump !== undefined && workbench.pickConstructionPayDumpNow(payDump.id)) {
        closePopup()
        return
      }
    }
    if (workbench.hedgehogPayPick) {
      const payDump = workbench.hedgehogPayDumps.find(
        (item) => item.hex.col === hex.col && item.hex.row === hex.row,
      )
      if (payDump !== undefined && workbench.pickHedgehogPayDumpNow(payDump.id)) {
        closePopup()
        return
      }
    }
    // 2026-11-26：工程窗开着且尚未定目标 ⇒ 点高亮候选格即写目标并直接进入付款选站
    if (pickEngineerActionTargetAtHex(hex)) {
      closePopup()
      return
    }
    if (workbench.fuelSubjectId !== null) {
      const payDump = workbench.fuelDumpChoices.find(
        (item) => item.hex.col === hex.col && item.hex.row === hex.row,
      )
      if (payDump !== undefined && workbench.pickFuelDump(payDump.id)) {
        closePopup()
        return
      }
    }
    /*
     * 12.4：战斗补给选源 —— 与 12.3 选源同口径（见下一条注释），**排在堆叠展开之前**：
     * 实战里补给站常与部队同格，若先交给摊开态，这座站就永远点不中，攻方因此付不出 T
     * （12.4 要求全额付清才能攻击）⇒ 整场战斗被卡在补给步。
     */
    if (workbench.combatState?.step === 'combatSupply') {
      const dumpNow = supplyDumpAt(hex)
      if (dumpNow !== null) {
        workbench.pickCombatSupplyDump(dumpNow.side, dumpNow.id)
        closePopup()
        return
      }
    }
    /*
     * 专规 3.5：点建造标记的简易机场贴片 ⇒ 与普通空军基地同一入口（驻机名册 / 整备 / 任务）
     * 移动中的合法落点优先：贴片落在落点格上时这一击的意思是「走到这里」，不能被基地窗吞掉。
     */
    if (
      !modalPickLive &&
      world !== undefined &&
      !moveDestinationAt(hex) &&
      openConstructionMarkerAirstripAtPoint(world)
    )
      return
    if (!modalPickLive && rewoundToStart && !moveDestinationAt(hex)) reopenPickAfterRewind()
    if (!modalPickLive && world !== undefined && handleStackClick(hex, world, scale, anchor)) return
    /*
     * 2026-12-05（用户第二次收口）：移动中点**这一枚自己**＝它停下（与堆叠栏点同一枚同源）。
     * 合法落点优先——点别的格是「走过去」（`moveDestinationAt`）；点自己所在的这一格、
     * 且命中的是一枚仍在本次移动里的算子，才按"停"处理。
     */
    if (world !== undefined && workbench.moveInteraction !== null && !moveDestinationAt(hex)) {
      const movingHit = hitHexToken({
        hex,
        group: stackTokensAt(hex),
        page: stackFanPageAt(hex),
        point: world,
        scale,
      })
      if (movingHit !== null && stopMovingUnitNow(movingHit.id)) return
    }
    // 初设 †：已选中堆叠里的某一枚 ⇒ 点目标格即散开（越界/超堆叠由 store 拒绝并留原因）
    if (setup.stackDisperse !== null && setup.moveStackUnitAtHex(hex)) {
      closePopup()
      return
    }
    // W7 C14：初设放置中 ⇒ 点地图即落位（最高优先级；非候选格由 store 记拒绝，不开常规小窗）
    if (setup.placing !== null && setup.placeAtHex(hex)) {
      closePopup()
      return
    }
    /*
     * 第六批条 2（S2）：**卡车装载的地图点选** —— 点高亮的卡车即装载/卸载（13.2h）。
     * 与"落位"是两件事（不移动算子，只改 `loadedSpT`），故单列在初设落位之后。
     */
    if (setup.truckPickActive && setup.pickTruckAtHex(hex)) {
      closePopup()
      return
    }
    /*
     * B27：**通用待点格**——初设之外的一切"要一个格号"的动作都走这里
     * （增援落点 / 工事格 / 补给站 / 铁路卸货格 / 空军基地格 …）。
     * 它排在所有待决分派之前：玩家已经明确表达"我在选一个格"，这一击就该归它。
     */
    if (workbench.pickHexFor(hex)) {
      closePopup()
      return
    }
    /*
     * 条 15/16（批 F·F1）+ 用户 2026-11-18 第 3 条：
     * 选项页只保留「点本结算方参战单位 ⇒ 记 1 点军力损失」；
     * 撤退改为在战果窗口点单位（`applyOptionDraftRetreatFor`），地图上不再点格定撤退。
     * 点不中只当「取消选择」——不让这一击落到别的分派上。
     */
    if (workbench.combatState?.step === 'options') {
      const atHex = workbench.combatOptionLossTargets.filter(
        (item) => item.hex.col === hex.col && item.hex.row === hex.row,
      )
      // 9.11c：同一格可能只有部分单位还能记损（累计最少者）——地图一击优先命中合法目标
      const target = atHex.find((item) => workbench.canTakeOptionLossPoint(item.id)) ?? atHex[0]
      if (target !== undefined && workbench.applyOptionDraftLoss(target.id)) {
        closePopup()
        return
      }
      closePopup()
      return
    }
    // 会话框在这一击前后的"种类"（用来判"本击是不是刚开/换了会话"）
    const sessionKindBefore = session.value?.kind ?? ''
    // 展开只在「点之前就没有进行中的交互」时发生（此时 clickHex 还没跑，判据是干净的）
    const idleBefore = isIdleForStack()
    const isOverrunTarget = workbench.overrunTargets.some(
      (hint) => hint.hex.col === hex.col && hint.hex.row === hex.row,
    )
    const advanceHex = workbench.combatAdvanceHex
    /*
     * 9.2 一旦收束（finished=true），「撤退落点 / 战后推进」这两种会话分派就必须关掉：
     *   `combatRetreatPlans` / `combatAdvanceHex` 是按**旧战斗**的 resolution 算的，收束后仍非空，
     *   于是防御格（守方已撤退腾空）会被下面的分派吞掉这一击，永远到不了 clickHex → tryMoveTo。
     *   用户 2026-11-15 实测即此：突袭 19.27 攻方全灭后，该格对后续所有地图点击都是黑洞。
     */
    const combatLive = workbench.combatState !== null && workbench.combatState.finished !== true
    const specialItemNow = specialItem.value
    // 15.1：整备付款优先——正点着高亮的补给站即「用这个补给站付 1T」
    const refitDump = refitPayHints.value.find(
      (hint) => hint.hex.col === hex.col && hint.hex.row === hex.row,
    )
    let consumed = false
    /** 本击被「15.1 付款选站」吃掉：只用于选补给站，不再开格子内容小窗（见末尾闸） */
    let refitPayConsumed = false
    if (workbench.refitBase !== null && refitDump !== undefined) {
      const payDump = workbench.refitPayDumps.find(
        (item) => item.hex.col === hex.col && item.hex.row === hex.row,
      )
      if (payDump !== undefined) {
        workbench.pickRefitPayDump(payDump.id)
        consumed = true
        refitPayConsumed = true
      }
    }
    if (
      !consumed &&
      workbench.specialPending !== null &&
      specialDestinationAt(hex) &&
      specialItemNow !== null
    ) {
      // 9.14c/d：位移落点由原主在地图上点选（优先级最高——这是必须收束的待决）
      workbench.setSpecialDisplacement(specialItemNow.unitId, hex)
      specialUnitId.value = null
      consumed = true
    }
    if (!consumed && isOverrunTarget) {
      workbench.overrunNow(hex)
      consumed = true
    }
    if (!consumed && combatLive && retreatDestinationAt(hex) && retreatUnit.value !== null) {
      workbench.setRetreatDestinationNow(retreatUnit.value.unitId, hex)
      retreatUnitId.value = null
      consumed = true
    }
    if (
      !consumed &&
      combatLive &&
      advanceHex !== null &&
      advanceHex.col === hex.col &&
      advanceHex.row === hex.row
    ) {
      workbench.advanceNow(hex)
      consumed = true
    }
    /*
     * 14.2f-B：已点选飞机 / 一组飞机后，点目标格即定任务格。
     *
     * ★ 用户 2026-11-23（UI 泄露）：这一击必须限定在**任务尚未宣布**（`airState === null`）的那一段。
     *   修前只问「空军工具开着 + 编组里有飞机」：返航收束（`finished`）后编组还在，点别的格就
     *   `setAirTargetFromText` 把任务态复位成"未宣布"（`canReplace()` 在 finished 时放行）⇒
     *   空军任务会话凭空复活（结算完任务、飞机已返航，左键点哪都弹空军任务窗）。
     *   运行中的任务同样不该被这一击改任务格（那一击会只落一句"已宣布不可改"的拒绝）。
     */
    if (
      !consumed &&
      workbench.airActive &&
      workbench.airState === null &&
      workbench.airMissionAirIds.length > 0
    ) {
      workbench.setAirTargetFromText(`${hex.col}.${hex.row}`)
      consumed = true
    }
    if (!consumed) {
      /*
       * 9.2 会话进行中：地图这一击只服务**本步的落点/目标**（上面的分派已全部试过）。
       * 未命中的点击静默吞掉 —— 修前会落到 `clickHex` → `battleToolClick`，弹一句
       * 「本场战斗进行中：请先结算完 9.2」，而玩家本来就在这一步（观感＝"点了没反应"）。
       */
      if (workbench.combatState !== null && workbench.combatState.finished !== true) return
      /*
       * 条 12（M2）：**点非战斗单位 ⇒ 开对应动作会话**（SP 拖取 / 运输点装卸 / 延补队 / 基地整备 / 工事）。
       * 排在摊开 / 既有分派之前：这一击明确表达"对这枚非战斗单位做动作"，就开那一个会话
       * （右栏原可写面板已收进会话，右栏只读）。点别处则收掉（见下一行的清理）。
       */
      /*
       * ★ 用户 2026-10-25（渐进交互）：**点格先只摊堆叠**，由玩家在堆叠里点具体那一枚再进操作。
       *   只有"该格就这一枚可见本单位"时才省掉这一步（点它＝对它操作，没有可分辨的东西）。
       *   修前：格里有非战斗单位就**立刻**开整备/补给会话 ⇒ 玩家还没看清这格有什么就被推进下一步。
       */
      const soleNonCombat = ownNonCombatAt(hex)[0]
      /*
       * ★ 15.1（2026-11-17 收口）：整备段里"格内就一个基地"也**不能**走这个省步捷径，
       *   否则又会直接起基地动作会话，绕开"点格 → 堆叠 → 基地卡"的唯一入口。
       */
      const loneBaseInRefit =
        workbench.phase === 'aircraftRefit' && soleNonCombat?.noncombatKind === 'air_base'
      if (
        isIdleForStack() &&
        hasNonCombatUnitAt(hex) &&
        onlyOwnNonCombatAt(hex) &&
        !loneBaseInRefit
      ) {
        unitActionHex.value = { col: hex.col, row: hex.row }
        unitActionUnitId.value = soleNonCombat?.instanceId ?? null
        // 2026-12-07：这一击也是"点这一格"⇒ 堆叠栏跟着这一格（修前不建锚点，栏不出现）
        activeHex.value = { col: hex.col, row: hex.row }
        closePopup()
        return
      }
      /*
       * 用户 2026-11-12：**所有主动空军任务都以目标为主**，从右键目标格/目标算子进入；
       * 点空格不再开 target-first 会话（那会形成第二入口，且目标与任务类型不同源）。
       */
      // 点别处（战斗单位 / 空格 / 走一步）⇒ 收掉可能开着的单位会话 + 空军引导态
      if (unitActionHex.value !== null) unitActionHex.value = null
      unitActionUnitId.value = null
      unitActionIntent.value = null
      if (airEntryTarget.value !== null) airEntryTarget.value = null
      /*
       * ③ 闲置态点到**格内空白**（点具体某一枚已在 `handleStackClick` 消费）⇒ 整格全选 + 堆叠窗口
       *
       * 用户 2026-11-10：「点格弹出按该格单位排列的窗口（列表形态），供玩家成组选择」；
       * 摊开已是常态，窗口不再承担"摊开地图"的职责。敌方格只开只读窗口，不建取子清单。
       */
      const stack = stackTokensAt(hex).filter((token) => token.hiddenStack !== true)
      /*
       * 2026-11-18：目标格是移动的合法落点时，**不摊开/不弹堆叠窗**——这一击归"走到该格"。
       * 修前这里先摊开目标格的己方堆叠，`clickHex` 永远轮不到（用户走查①）。
       *
       * 用户 2026-11-18：点空白按「**能完整显示的地面枚数**」分两条分支——
       *   · ≤ 4（格内地面都能不重叠摆下）⇒ 整堆全选（沿用现有整堆选中），**不开窗**；
       *   · > 4（有地面只能靠窗口看全）⇒ 摊开堆叠窗，默认全选战斗单位 + 编内卡车。
       * 阈值取 `IN_HEX_GROUND_CAPACITY`（＝扇面单页枚数），与缩放/扇面状态无关。
       *
       * 空军基地格是例外：飞机不进地面堆叠，必须从「飞机堆叠窗」查看/整备（B3）。
       *
       * ★ 战斗环节例外（9.1b，2026-11-22）：本环节**点格面**必须落到 `workbench.clickHex`
       *   → `battleToolClick`（点己方格＝加入/移出攻方，点敌方格＝定防御格并直接进 9.2），
       *   不能被下面的摊开/开窗分支先吞掉。修前现场：`combat.combat` 环节（正式界面不切工具）
       *   点己方格面只摊开 ⇒ 攻方恒为空；再点敌方格面又只开窗 ⇒ `battleTarget` 仍 null，
       *   常规战斗发不起来。判据 `combatPickActive`＝闸门允许 `combat.declare`，只覆盖
       *   `combat.combat` / `exploitation.combat`，与 `clickHex` 的分派同源。
       */
      if (
        idleBefore &&
        isIdleForStack() &&
        stack.length > 0 &&
        !moveDestinationAt(hex) &&
        // 9.1b：战斗环节不摊开——格面点击交给 `clickHex`（己方加入攻方 / 敌方定防御格）
        !workbench.combatPickActive
      ) {
        const ownGround = stack.filter(
          (token) =>
            token.side === actingSide.value &&
            token.air !== true &&
            token.hq !== true &&
            !isFacilityToken(token),
        )
        const baseHere = stack.some(
          (token) => token.side === actingSide.value && token.noncombatKind === 'air_base',
        )
        const ownAirHere = stack.some(
          (token) => token.side === actingSide.value && token.air === true,
        )
        const airWindow = baseHere || ownAirHere
        // 摊开这一格（设施/基地也照旧进入"已摊开"档，扇面/角标据此显示）
        if (stack.some((token) => token.side === actingSide.value && token.air !== true)) {
          expandStackAt(hex)
        }
        if (ownGround.length > 0) {
          /*
           * 2026-12-05（用户「点格只看下方堆叠栏，别再拿窗挡屏幕」）：
           *   修前 >4 枚就弹「格 X」大窗（"地面摆不下所以要窗"的理由已不成立——
           *   堆叠栏按页横向排、能一直滚，玩家在那儿点枚/右键即可）；基地格也一样：
           *   只要**飞机此刻真能操作**（14.x 空军工具开着 / 15.1 整备段）才开飞机窗，
           *   其余环节点基地格也只摊开、看下方堆叠栏（基地卡从右键菜单进）。
           */
          if (airWindow && (workbench.phase === 'aircraftRefit' || workbench.airActive))
            openPopup(hex, anchor?.x ?? 0, anchor?.y ?? 0, 'content', { airFocus: true })
          return
        }
        // 没有本方地面单位：只读窗口；基地格/有飞机时直接摊开飞机堆叠窗
        openPopup(
          hex,
          anchor?.x ?? 0,
          anchor?.y ?? 0,
          'content',
          airWindow ? { airFocus: true } : undefined,
        )
        return
      }
      // ④ 其余交给操作台的既有分派（选单位 / 走一步 / 打一仗）
      /*
       * D1 扩展（用户 2026-11-17 实走）：A/B/D/F/H 没有移动环节，地图点击只是查看。
       * 修前这里无条件 `clickHex` ⇒ 顶栏挂「A 飞机整备段没有移动环节，不能移动（2.2）」，
       * 玩家只是点了一下基地/单位想看详情。例外保留真正的动作入口：
       * 增援重建段点回刚重建的算子（收回）、摆放工具、初设落子、手动战斗工具。
       */
      const stepId = workbench.segmentStep?.id ?? ''
      const needsActionApi =
        workbench.movementStepNow ||
        // 9.1b：战斗环节点地图就是"选攻方 / 定防御格"（正式界面不切工具，tool 恒为 move）
        workbench.combatPickActive ||
        stepId === 'reinforcement.rebuild' ||
        setup.placing !== null ||
        workbench.tool !== 'move'
      if (!needsActionApi) {
        if (stack.length > 0) openPopup(hex, anchor?.x ?? 0, anchor?.y ?? 0)
        return
      }
      workbench.clickHex(hex)
    }
    /*
     * 小窗闸（B26）：本击**刚产生或刚换了会话框**（例如点一枚己方单枚 ⇒ 起了移动结算）时不再开小窗，
     * 否则同一次点击会出现"移动结算 + 格子内容"两个框（用户报告 #17）。
     * 判据用"会话种类"而不是对象身份：`session` 是 computed，每次求值都是新对象。
     *
     * ★ 批 A 切片 3① 再补一道（同一口径的更严版本）：**会话在跑时**，只有"被**该会话自己的地图点选**
     *   消费掉的那一击"（`consumed`，例如点高亮的撤退落点 / 补给站 / 推进格 / 空军任务格）才开小窗
     *   —— 那是会话的辅助窗（就地点选的回执）；其余的点击（例如移动中踩一步、战斗中点别处）
     *   不再弹出"格子内容"窗，动作控件都在会话面板里（CombatPanel / MovePanel 各自齐全）。
     */
    const sessionKindAfter = session.value?.kind ?? ''
    if (sessionKindAfter !== sessionKindBefore) return
    if (sessionKindAfter !== '' && !consumed) return
    /*
     * 15.1（用户 2026-11-16）：付款这一击只用于「选这座补给站」，不是"看这一格内容"。
     * 补给站常与另一座空军基地同格；若照旧弹格子内容小窗，观感＝点站却把同格基地选中/开了面板。
     * 故付款消费掉的点击直接收尾，不开小窗（退出支付步后常规命中照旧）。
     */
    if (refitPayConsumed) {
      /*
       * 15.1B（2026-11-17 实走）：点补给站只是「选定付款来源」，后面还要点「确认支付」。
       * 修前这里 closePopup() ⇒ 确认按钮随整备小窗一起消失、入口又点不回来，整备永远结不掉。
       * 口径：付款这一击**不关**已经在屏上的整备小窗（本来没开窗时也不另开）。
       */
      return
    }
    /*
     * 战斗会话：地图点选只执行动作，不再弹只写内部状态的辅助窗。
     * 9.12g 推进的勾选与确认已收回 `CombatPanel`（用户 2026-11-12 第二批）⇒ 这里连"推进格小窗"也不开。
     */
    if (sessionKindAfter === 'combat') return
    /*
     * 条 25（D2 修订）：**空闲点空格不再弹窗** —— 格号改由地图的悬停提示给（随指针浮现、离格即消失）。
     * 只有两种情况仍开常规小窗：① 其它会话在跑（本击被该类会话当成"地图点选"消费掉，
     * 小窗是会话的辅助窗，例如炮击的目标格）；② 这一格**有可列内容**（算子 / 飞机）。
     */
    if (anchor !== undefined && (sessionKindAfter !== '' || stackTokensAt(hex).length > 0)) {
      openPopup(hex, anchor.x, anchor.y, 'content')
    }
  }

  /*
   * 3.6：补给列车的落点**不再**随窗口自动铺高亮（v7.1 第二段用户口径：判定阶段只出判定与回执，
   * 落点在放置阶段由统一手牌点一条 → 点格落地）。留此注释防止"自动开选格态"被加回来。
   */
  return {
    // 画什么
    overlay,
    // 联机只读视域：只保留盘面事实（tokens / 远端尾迹 / ZOC），清掉操作投影
    readOnlyOverlay,
    // 联机等待方：应用远端状态后把对方的移动做成短时尾迹（视图层据此播放）
    noteRemoteMoves,
    snapshotUnitHexes,
    clearRemoteMoves,
    // 只读暴露：测试与调试需要看当前尾迹（视图只用 `overlay.remoteMoves`）
    remoteMoveTrails,
    // 12.6：悬停那一格的补给线提示（只在悬停时现算；不参与盘面重绘）
    supplyLineHintAt,
    // 专规 5.0c：胜利格控制标记（地图事实层；不是交互覆盖层，也不可选中）
    boundary,
    teamBoundary,
    controlMarkers,
    // 13.3d：铁路端头标记（`mk-38`；地图事实层，与 controlMarkers 并列）
    railheadMarkers,
    edgeBands,
    // 用户口径：地图上方不放消息栏 ⇒ 这一行搬进流程条（方案 §4.5 的动作提示带）
    actionHint,
    // B17a-3：专规动作会话的开关（顶栏按钮打开）
    exclusiveOpen,
    setExclusiveOpen,
    fogVisibleTokens,
    // 4.5：ZOC 覆盖层（默认关；开启后铺出双方的 ZOC 覆盖格）
    zocLayerVisible,
    zocLayerFromTokens,
    // 战斗收尾（9.12 / 9.12g / 12.4）
    retreatSidePlan,
    retreatUnit,
    retreatUnitId,
    retreatHint,
    setRetreatUnit,
    combatSourceDumps,
    combatAttackerSide,
    viewerCombatRoles,
    canActCombatRole,
    resolverRole,
    canActResolver,
    // 9.14c/d 特殊战斗：位移落点（在地图上选）
    specialItem,
    specialUnitId,
    specialHint,
    setSpecialUnit,
    // B3：就地展开堆叠（点格摊开 / 点枚切换 / 收起）
    expandedStack,
    /** 2026-12-07：堆叠栏的独立锚点（点枚 / 点空白 / 开窗都写它；关窗不清） */
    activeHex,
    stackSelection,
    /** 2026-12-05：下方堆叠栏是唯一一份算子清单（列全 + 未选压暗） */
    stackTrayTokens,
    stackTraySelectableIds,
    stackTrayMovingIds,
    expandStackAt,
    collapseStack,
    clearStackSelection,
    isStackExpanded,
    handleStackClick,
    // 批 F：堆叠栏内直接点选 / 右键（多选出交集共用菜单）
    selectStackChip,
    openStackChipContext,
    // B4：唯一会话框（路由 + 唯一取消路径）
    session,
    cancelBlankPick,
    cancelSession,
    // U1-b：会话步骤投影（一次只暴露一个待决事项；面板用 `<SessionStep :item>` 对齐）
    sessionSteps,
    sessionStep,
    sessionStepCount,
    sessionExclusiveSection,
    // U1-b：突围会话的显式开关（点击环节操作才出现）
    breakoutOpen,
    openBreakoutNow,
    closeBreakoutNow,
    // 条 12（M2）：点非战斗单位开的动作会话（按类型分派到补给账本 / 空军整备 / 工事）
    unitActionHex,
    unitActionUnitId,
    unitActionIntent,
    clearUnitActionContext,
    actionBase,
    actionBaseAircraft,
    contextOptions,
    onHexContext,
    openUnitContext,
    openStackTrayContext,
    counterForBoxAt,
    counterForMoveDragAt,
    dropMovingCounterAt,
    // 用户 2026-11-18：拖动路径预览（只读，供画布画路径线 / 决定终点）
    previewMoveDragPath,
    cancelCounterDragNow,
    counterBoxTargets,
    dropCounterInBox,
    // 图外盒贴图：右键菜单（与地图空军菜单同源；能做的才出现）
    boxUnitActions,
    pickBoxUnitAtFace,
    runBoxUnitAction,
    openContextAction,
    // 14.11 转场（用户 2026-11-12）：基地窗勾机 → 选盒 / 选目的基地
    confirmTransferToBoxNow,
    beginTransferBasePickNow,
    startBoxTransfer,
    selectCounterAt,
    canSelectCounterAt,
    openUnitActionAt,
    unitActionAvailableAt,
    unitActionOptions,
    facilityActionKeys,
    unitActionFamily,
    airEntryTarget,
    // 2026-11-10 规格：三操作统一流程（右键敌方目标 → 炮击 / 轰炸 / 低空扫射）
    opsFlow,
    openOpsFlow,
    advanceOpsFlow,
    confirmOpsBarrageSupply,
    confirmOpsBarrageLoss,
    cancelOpsFlow,
    finishOpsFlow,
    // 炮击链路（2026-11-12 重做）：地图高亮与格上 SP 标注
    opsBarrageUnitHexes,
    opsBarrageSupplyHexes,
    mapHighlightHexes,
    mapHexLabels,
    // 点什么
    popup,
    popupContent,
    openPopup,
    closePopup,
    // 左键堆叠窗的选中集只有一份：`workbench.movePick`（chip 直接驱动它）
    onHexClick,
    onHexDoubleClick,
  }
})
