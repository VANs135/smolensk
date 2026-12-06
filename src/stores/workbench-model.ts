/**
 * 骨架操作台（U0）的**纯逻辑**：摆子 → 引擎输入 → 引擎结论
 *
 * 分工（CODE_SPEC 分层）：
 *   - 本文件：**无状态**的换算，把操作台摆出的算子折成引擎能吃的视图/上下文，
 *     并把引擎结论（MP 消耗、骰点、战果）整理成可直接显示的形状；
 *   - 类型契约在 `./workbench-types`、通用小工具在 `./workbench-shared`、
 *     行动闸门在 `./workbench-action-gates`，三者由本文件统一 re-export，
 *     调用方仍可只 import `./workbench-model`；
 *   - stores/workbench.ts：持状态（摆子、当前方、日志、RNG）并调用本文件；
 *   - views/WorkbenchView.vue：只画图与收点击，**不做任何规则计算**。
 *
 * 「不得无中生有」的落法：操作台自己不定任何数值——MA/AR/战斗值取自单位库，
 * 取费/合法性/战果一律问引擎（evaluateStep / checkLegality / resolveCombat），
 * 本文件只做字段搬运与展示整形。
 */

import { aircraft, mapConfig, mapLayers, markers, unitsAxis, unitsSoviet } from '@/data'
import type { HexRef, Side } from '@/data'
import { areAdjacent, hexDistance } from '@/engine/hex-geometry'
import { roll2d6, type RngDraw } from '@/engine/rng'
import { turnDate } from '@/engine/turn-driver'
import type { AirStatus, GamePhase } from '@/engine/state-types'
import { canAttackAfterAirTransport } from '@/engine/rules/air-unit-movement'
import { tokenImageUrl } from '@/render/token-images'
import {
  availableMa,
  bestCombatTerrainForDefender,
  bridgedCrossing,
  canEngineer,
  canEnterForCombat,
  canonicalMode,
  canMoveInPhase,
  canReleaseReserve,
  combatTerrainCandidates,
  combatHexsideTerrains,
  computeReachableHexes,
  convertedRailRun,
  createMapFacts,
  createRailGraph,
  createTraceSupplyFacts,
  densityReOf,
  evaluateStep,
  exertsZoc,
  extenderConnectsBack,
  extenderRangeMpOf,
  inEnemyZocAt,
  inEnemyZocForAction,
  isCorrectSpotter,
  isInEnemyZoc,
  isMobileUnit,
  isOutOfSupplyNow,
  legMpDistanceWithinRadius,
  MINIMAL_FUEL_MA_FACTOR,
  overrunEligibility,
  requiresTraceSupply,
  needsFuelToMove,
  resolveCombat,
  resolveCombatTerrain,
  selectMovementTerrain,
  zocSourcesOf,
  type ActionKind,
  type AirBaseView,
  type AirMissionAircraftView,
  type AtLevel,
  type BarrageUnitRequest,
  type BaseMode,
  type BattleFacts,
  type BattleUnitView,
  type BreakdownSideView,
  type ConsolidationGroundView,
  type ExtenderView,
  type LegalityRequest,
  type LegalityUnit,
  type MoveContext,
  type MoveUnitRuntime,
  type MoveUnitView,
  type MovementSegmentPhase,
  type NkvdDefenseUnitView,
  type RailSupplyFacts,
  type RailNeighborSource,
  type ReachableHex,
  type RetreatFacts,
  type StepOutcome,
  type SupplyMobility,
  type TargetHexFacts,
  type ThrowHqView,
  type TraceSupplyFacts,
  type TraceSupplySourceView,
  type TraceSupplyUnitView,
} from '@/engine/rules'
import type {
  UnitRecordView,
  UnitFace,
  FaceFactors,
  ConsoleUnit,
  ReplKind,
  FeedbackRow,
  MapHint,
  SupplyStatusView,
  AttackForce,
  AircraftRecordView,
  ConsoleAirUnit,
  EarlyRailCorridor,
  BattleInput,
  BattleOutcome,
  ParticipationVerdict,
  ParticipationQuery,
  AirInputs,
} from './workbench-types'
import {
  MOBILITY_BY_CLASS,
  mobilityOf,
  isCombatUnit,
  isTransportUnit,
  reOf,
  replKindOfRecord,
  effectiveMobilityOf,
  gamePhaseOf,
  currentReOf,
  sameHexRef,
  opposingSide,
  airBarrageStrengthOf,
  airCombatRatingOf,
  isStrategicBomberAircraft,
  airRangeFromBase,
  throwRangeMpOf,
  isHqUnit,
  isExtenderUnit,
  combatClassOf,
  hexLabel,
  hasBarrageFactor,
  modeProfileOf,
  canBeAttacker,
} from './workbench-shared'
import { cannotParticipate } from './workbench-action-gates'

export * from './workbench-types'
export * from './workbench-shared'
export * from './workbench-action-gates'

/**
 * 取某面的印值（缺项按 0，**不做任何规则推演**）
 *
 * ★ **单面算子**（运输点数、延补队、各种中立标记：数据里 `images.back = null`，且没有
 *   `factors.move`）只有一面印值，两个朝向读到的都是它——否则强制「运输单位恒为移动模式」
 *   （13.0）后，`raw.ma` 会变成 0，运输点数会被自己定死不动。
 */
export function faceFactorsOf(record: UnitRecordView, face: UnitFace): FaceFactors {
  const both = record.factors ?? {}
  const isSingleFaced = both.move === undefined
  const factorSet =
    face === 'combat' ? (both.combat ?? both.move) : isSingleFaced ? both.combat : both.move
  const barrage = factorSet?.barrage ?? undefined
  const range = factorSet?.range ?? undefined
  return {
    attack: factorSet?.attack ?? 0,
    ar: factorSet?.ar ?? 0,
    ma: factorSet?.ma ?? 0,
    mobility: mobilityOf(record, face),
    ...(barrage === undefined ? {} : { barrage }),
    ...(range === undefined ? {} : { range }),
  }
}

/**
 * 单位记录的**显示名**（中文名 → 英文名 → **算子上的印刷名** → 主键）
 *
 * ★ 唯一实现：`toConsoleUnit` 的 `name`、到达卡的条目匹配、专规 2.3c 的编制转化对号都走这里，
 *   不得各处再写一遍（三处各写一遍时，专规 2.3c 的对号就与显示名漂移了）。
 * ★ `vassalName` 是**算子上印的名字**（如 `Ru 107 Mot Div`）：本作绝大多数记录没有 nameZh/nameEn，
 *   故必须在退回主键**之前**用它——否则界面会显示主键（`su-motorized-ru-107-mot-div`）这种
 *   对玩家无意义的字符串（实测专规 2.3c 的面板文本即如此）。
 */
export function recordNameOf(record: UnitRecordView): string {
  return record.nameZh ?? record.nameEn ?? record.vassalName ?? record.id
}

/** 由单位记录造一个操作台算子（默认朝向战斗面、战斗模式，补给与燃料视为已就绪） */
export function toConsoleUnit(input: {
  record: UnitRecordView
  instanceId: string
  hex: HexRef
  /** 归属方（中立算子 side='both' 时由调用方指定按哪一方上场） */
  side: Side
  face?: 'combat' | 'move'
}): ConsoleUnit {
  /*
   * 13.0（用户 2026-09-15 裁定）：**运输单位只有移动模式**，不因调用方传了 combat 面就变成战斗模式
   * 13.5（§5-D）：**补员算子同样恒为移动模式**——「补员永远无法进入战斗模式，但可以进入所有其他模式」。
   *   两条都写死在这里（创建即 move），切换面由 store 的 `switchUnitMode` 拒绝。
   */
  const face: UnitFace =
    isTransportUnit(input.record) || replKindOfRecord(input.record) !== null
      ? 'move'
      : (input.face ?? 'combat')
  const { record } = input
  const faces = { combat: faceFactorsOf(record, 'combat'), move: faceFactorsOf(record, 'move') }
  return {
    instanceId: input.instanceId,
    unitId: record.id,
    name: recordNameOf(record),
    images:
      record.images === undefined || record.images === null
        ? null
        : { front: record.images.front ?? null, back: record.images.back ?? null },
    side: input.side,
    hex: input.hex,
    isCombat: isCombatUnit(record),
    attackCapable: record.attackCapable === true,
    noncombatKind: record.noncombatKind ?? null,
    mobility: mobilityOf(record),
    combatClass: record.classes?.combatClass ?? 'other',
    branch: record.branch ?? null,
    re: reOf(record),
    mode: { mode: face, orientation: face, dg: false, exploit: false },
    raw: faces[face],
    faces,
    /*
     * 12.5a / 12.5c（用户 2026-09-16 指正）：**新上场的单位默认"未加注燃料"**。
     *
     * 修前这里是 `fuelled: true` 的便利缺省（注释写着"视为持续到本方清理阶段"）⇒
     * 后果是**燃料这条规则整局都不会被触发**：轮式/履带战斗单位随便动，12.5a 的
     * 「即使就移动一格也必须先付」永远不会问玩家，`payFuel` 也就没有存在的必要。
     * 12.5c 说得明确：「在发生燃料消耗的**任何阶段**，单位都应在**燃料消耗时**支付」
     * ⇒ 未付就是未加注，由玩家在耗 MP 的当口付（编队法/HQ 法/单独单位法三选一）。
     * 12.5f 亦同：增援部署不需燃料，但**移动离开入场格时**要付。
     * 需要"已加注"的场合（测试夹具 / 裁判订正）请**显式**写 `unit.fuelled = true`。
     */
    fuelled: false,
    fuelMethod: null,
    // 专规 4.2c（可选）：只有用「最省供油」加注时才置真；缺省不是"半开"的倍率
    minimalFuel: false,
    hasTraceSupply: true,
    /*
     * 12.8e / 12.6h（批 F 切片 5）：**断补状态的逐回合跟踪**——三件事分三个字段，互不覆盖：
     *   · `cutSinceTurn`：**连续无追溯补给的起点回合**（"发现自己没有追溯补给的第一个回合"）；
     *   · `airDropExemptTurn`：被空投的那一回合（12.6h：该回合**不需要**追溯补给）；
     *   · `sustainedBySpecialSupplyTurn`：本回合靠**特殊续命**维生（12.6c 吃图上补给 / 12.10e 部队储备 /
     *     21.10 补给缓存）——12.8e 括注明写这三种方式**不算**"被切断的第一个回合"。
     * 三个字段都由 `workbench.refreshTraceSupply` / 各自的落盘动作**当场算定**，不由玩家声明。
     */
    cutSinceTurn: null,
    airDropExemptTurn: null,
    sustainedBySpecialSupplyTurn: null,
    /*
     * 13.8a / 13.8 首段：**工程能力**的适格单位
     *
     * 「**指挥部和工程兵 (Engineer)** 是唯二可执行工程能力（架桥、建造和创建火车卸货格）的单位。
     *   相似的类型单位，如**铁路修理单位**、突击工兵单位、**工兵单位(Pioneer)** 和空降/滑翔机工程兵
     *   单位，**不能**执行本节所列的能力。」
     * ⇒ 本作单位库里 engineering 相关的算子只有 `Ge 43 Pioneer Bn`（Pioneer）与 `*-RR-*`（铁路修理），
     *   两者按原文**都不能**；本作**没有** Engineer 类型的算子 ⇒ 13.8 族只认**指挥部**。
     *   （铁路修理单位的那一族是 **13.3f/13.3g 换轨**，判据在 store 的 `isRailRepairUnit`，
     *     与 13.8 族是两回事 —— 修前这里把 `rail_repair` 也算进来，等于让 Pioneer/铁路修理也能施工。）
     * B43：本条即第三批方案 §2.3 C-1 的修复（先核过 13.3g 换轨：`legality.ts` 的 `railConversion`
     *   分支只认 `unit.railRepair`，故收窄本标志**不影响换轨**）。
     */
    engineerCapable: (record.specialized ?? []).includes('hq'),
    mpSpent: 0,
    airTransportThisPhase: null,
    movementEnded: false,
    // 8.1：环节起始格快照 —— 落位即视为「本环节开始就在这一格」
    phaseStartHex: { col: input.hex.col, row: input.hex.row },
    // 5.7a：进入预备的时点事实，仅在本移动阶段内有效
    reserveEnteredThisPhase: false,
    specialized: record.specialized ?? [],
    // 3.1c：编队归属由**数据**定死（缺键 ＝ 不属于任何多单位编队）；3.2f 的独立单位判据取此处
    formation: record.formation ?? null,
    printedSteps: record.steps?.total ?? 1,
    steps: record.steps?.total ?? 1,
    internalStocks: null,
    atEffects: record.atEffects ?? 'none',
    noncombatLevel: record.noncombatDetails?.level ?? 0,
    // 12.1a：SP 点数（渲染选图 + 拆并补给台用）
    noncombatSp: record.noncombatDetails?.spValue ?? 0,
    // 9.14c：运输点算子的**点数**与类别（卡车/马车）——夺取表按点数分组掷骰
    noncombatTransport: record.noncombatDetails?.transport ?? 0,
    noncombatTransportKind: record.noncombatDetails?.transportKind ?? null,
    // 13.2f：装卸 SP 的状态，初始为空载（13.6c 的「到货满载」由投放路径显式设定）
    loadedSpT: 0,
    // 13.1b：只对带印值投递距离的记录落值（其余为 null，避免把普通单位误当 HQ）
    throwRange: (() => {
      const range = record.throwRange
      if (range === undefined || range === null) return null
      return { combatFace: range.combatFace ?? 0, moveFace: range.moveFace ?? 0 }
    })(),
    /*
     * 12.3b / 12.3a：投递距离的移动类型（印值颜色），逐面。
     * 数据缺省 ⇒ null（`throwMobilityOf` 按 12.3a 默认口径取 `truck`；行为与此前逐字节一致）。
     * 后续作品若出现徒步/履带投递 HQ，只需在单位数据写 `throwMobility`，引擎无需另写代价表
     * （`supplyStepCost` 已经按该类型复用 `selectMovementTerrain`）。
     */
    throwMobility:
      record.throwMobility === undefined
        ? null
        : {
            combatFace:
              record.throwMobility.combatFace === undefined
                ? null
                : (MOBILITY_BY_CLASS[record.throwMobility.combatFace] ?? null),
            moveFace:
              record.throwMobility.moveFace === undefined
                ? null
                : (MOBILITY_BY_CLASS[record.throwMobility.moveFace] ?? null),
          },
    // 规则能力标签（专规 2.3b 的 NKVD 判据取自此）
    specialAbilities: record.specialAbilities ?? [],
    // 专规 2.4：锁定状态由裁判在 Slow Mobilization 期间逐个设置（缺省不锁）
    locked: false,
    slowMobilizationArmy: null,
    // 13.5c：AR 后有黄点的单位不可重建（数据层 rebuildable === false）
    rebuildable: record.rebuildable !== false,
    // 13.5e：卡车须「因敌方行动被摧毁/夺取」才可重建（由裁判在摧毁时置真）
    destroyedByEnemy: false,
    // 专规 3.4：装甲集群归属（取自素材库编队目录 ⇒ 落进单位数据；玩家不用设置）
    panzerGroup: record.panzerGroup ?? null,
    /*
     * 13.5 / §5-D：补员算子标记。
     * 补员记录（`branch === 'replacement'`）按 Pax / EQ 两族区分；**创建即移动模式**
     * （13.5「补员永远无法进入战斗模式」）——与运输点数同一处理（13.0 用户裁定）。
     */
    replKind: replKindOfRecord(record),
  }
}

/** §5-D：该方的补员算子记录（每点一枚；库里没有 ⇒ null，调用方据此拒绝摆放） */
export function replRecordOf(side: Side, kind: ReplKind): UnitRecordView | null {
  const wanted = kind === 'pax' ? 'pax' : 'eq'
  // 直取原始库（不经 `unitChoices`：那里按 §5-D 把补员滤掉了）
  const source = side === 'axis' ? unitsAxis.units : unitsSoviet.units
  return (
    source.find(
      (record) =>
        (record.status === 'valued' || record.status === 'verified') &&
        replKindOfRecord(record) === wanted,
    ) ?? null
  )
}

/** 摆子清单里可选的单位（按方取单位库；只列已落值/已核对的记录） */
export function unitChoices(side: Side): UnitRecordView[] {
  const source = side === 'axis' ? unitsAxis.units : unitsSoviet.units
  return source.filter(
    (record) =>
      (record.status === 'valued' || record.status === 'verified') &&
      /*
       * §5-D：**补员算子不进挑选清单**——它只由"掷可变补员表 → 放置"产生（13.5），
       * 不是裁判从库里挑来摆子的对象（到达/拆分/初设都不该出现它）。
       * ★ 也顺带避免夹具谓词误取：`Pax Repl` 同样是 leg/可攻击/MA 5，
       *   出现在通用清单里会让"随便挑一个步兵/摩托化单位"的测试挑到它。
       */
      record.branch !== 'replacement',
  )
}

/* ────────────────────────────── 操作反馈（M9②） ────────────────────────────── */

/**
 * 组装「操作反馈」区要显示的行（M9②）
 *
 * 两个来源合成一列，**最新的在最上面**：
 *   ① 当前被拒的一步（`moveBlocked`：移动/开拔被拒的原因代码 + 规则号）——置顶且标 danger；
 *   ② 操作台日志最近 `limit` 条（引擎落下的、带规则号的解释）。
 *
 * ★ 纯函数、只做取景与排序：文本与规则号都是引擎/store 已经算好的，界面不得改写判据。
 */
export function feedbackRowsOf(input: {
  log: readonly { id: string; kind: FeedbackRow['tone']; text: string; rule?: string }[]
  moveBlocked?: { rule: string; reason: string } | null
  limit?: number
}): FeedbackRow[] {
  const rows: FeedbackRow[] = []
  if (input.moveBlocked !== undefined && input.moveBlocked !== null) {
    rows.push({
      id: 'move-blocked',
      tone: 'danger',
      text: `这一步被拒：${input.moveBlocked.reason}`,
      rule: input.moveBlocked.rule,
    })
  }
  for (const entry of input.log.slice(0, input.limit ?? 6)) {
    rows.push({
      id: entry.id,
      tone: entry.kind,
      text: entry.text,
      rule: entry.rule ?? null,
    })
  }
  return rows
}

/* ────────────────────────────── 地图内就地提示（B9） ────────────────────────────── */

/**
 * 把"当前被拒的一步"折成**地图内一行提示**（B9）
 *
 * 用户口径：「任何被拒的操作都在**原地**给一行规则号提示（不弹窗、不离开地图）」——
 * 故这一行必须画在地图上，而不是只在侧栏反馈区里。两个来源，取更贴"刚发生的事"的那个：
 *   ① `refusal`（B8 的统一闸门）：说明"这个动作此刻只能在「X 段 · Y 环节」做"；
 *   ② `moveBlocked`：说明"这一格为什么走不到/开拔不了"。
 *
 * ★ 纯函数：文本与规则号都是 store 已经算好的，界面只做取舍与拼装。
 */
export function mapHintOf(input: {
  refusal?: { key: string; rule: string; reason: string } | null
  moveBlocked?: { rule: string; reason: string } | null
}): MapHint | null {
  const refusal = input.refusal ?? null
  if (refusal !== null) {
    return {
      text: `本环节不能做这一步：${refusal.reason}`,
      rule: refusal.rule,
      tone: 'warning',
    }
  }
  const blocked = input.moveBlocked ?? null
  if (blocked !== null) {
    return { text: `这一步被拒：${blocked.reason}`, rule: blocked.rule, tone: 'danger' }
  }
  return null
}

/* ────────────────────────────── 操作台算子 → 引擎视图 ────────────────────────────── */

/** 操作台算子 → 引擎移动视图（MoveUnitView） */
export function toMoveUnitView(
  unit: ConsoleUnit,
  options: { scenarioMaFactor?: number } = {},
): MoveUnitView {
  return {
    id: unit.instanceId,
    side: unit.side,
    isCombat: unit.isCombat,
    attackCapable: unit.attackCapable,
    hasTraceSupply: unit.hasTraceSupply,
    hex: unit.hex,
    mobility: effectiveMobilityOf(unit),
    ma: unit.raw.ma,
    re: unit.re,
    mode: unit.mode.mode,
    orientation: unit.mode.orientation,
    dg: unit.mode.dg,
    exploit: unit.mode.exploit,
    releasedFromReserve: unit.mode.releasedFromReserve === true,
    airTransportThisPhase: unit.airTransportThisPhase,
    fuelled: unit.fuelled,
    // 专规 4.2c（可选）：最省供油 ⇒ 本阶段 MA ×1/4（未用最省供油时为 1）
    fuelMaFactor: unit.minimalFuel === true ? MINIMAL_FUEL_MA_FACTOR : 1,
    // 专规 1.5 / 剧本 1–2：首回合苏军地面单位 ×1/2（由调用方注入，缺省 1）
    scenarioMaFactor: options.scenarioMaFactor ?? 1,
    // 12.7 的延补队面不由操作台模拟：摆上来的算子按运输点数面处理，故 isExtenderFace 缺省为 false
  }
}

/**
 * C5：参移单位的运行态（`move-interaction.ts` 的输入视图）
 *
 * 与 `state-types.Unit` 的对应：`spentMp`→（本阶段累计已耗 MP）、`ended`→`movementEnded`。
 */
export function toMoveRuntime(unit: ConsoleUnit): MoveUnitRuntime {
  return {
    unitId: unit.instanceId,
    hex: unit.hex,
    spentMp: unit.mpSpent,
    ended: unit.movementEnded,
  }
}

/** 12.5a：该单位要消耗 MP 是否必须先付燃料（轮式/履带 MP 的**战斗单位**） */
export function needsFuelOf(unit: ConsoleUnit): boolean {
  return needsFuelToMove(toMoveUnitView(unit))
}

/**
 * 13.8b：**架桥生效格**（按归属）——有工程能力的本方单位所在格 + 建造标记的「桥」面
 *
 * 「当与一个大河相邻时，具有工程能力的单位会自动将大河格边的 MP 消耗降至小河格边的 MP 消耗……
 *   只有友方单位移动**进入或离开**工程能力单位所在格时，移动消耗才能降低。」
 *
 * ★ 谁算「具有工程能力」，按 **13.8 首段**从严：「**指挥部和工程兵 (Engineer)** 是唯二可执行工程能力
 *   （架桥、建造和创建火车卸货格）的单位。相似的类型单位，如**铁路修理单位**、突击工兵单位、
 *   **工兵单位(Pioneer)** 和空降/滑翔机工程兵单位，**不能**执行本节所列的能力。」
 *   本作单位库里**没有** Engineer 类型的算子（engineering 相关的只有 `Ge 43 Pioneer Bn`＝Pioneer、
 *   `*-RR-*`＝铁路修理，两者按原文都**不能**）⇒ 架桥只有**指挥部**。专规 3.5 的建造标记「桥」面
 *   亦写明「按 OCS 13.8b 的 **HQ** 架桥处理」。
 *   ⇒ 故这里**不**复用 store 的 `engineerCapable`（它把 `rail_repair` 也算进来了，那是 13.3f 换轨
 *   那一族的口径，两者适用范围不同 —— 已在回执 §17.69 登记待单独核）。
 *
 * 模式门槛走 `canEngineer`（13.8a：战斗模式，或 DG 但朝向战斗面）；**不**用 `canEngineerInPhase` ——
 * 后者要 `moveContext` 当输入，而本函数的输出正是 `moveContext` 的一部分（会成环）。
 */
export function bridgedHexesBySide(
  units: readonly ConsoleUnit[],
  /** 专规 3.5：已放置的建造标记里**桥那一面**的格 */
  bridgeMarkerHexes: readonly HexRef[] = [],
): { axis: HexRef[]; soviet: HexRef[] } {
  const out: { axis: HexRef[]; soviet: HexRef[] } = { axis: [], soviet: [] }
  for (const unit of units) {
    if (!(unit.specialized ?? []).includes('hq')) continue
    if (!canEngineer(unit.mode)) continue
    out[unit.side].push(unit.hex)
  }
  // 专规 3.5：建造标记仅轴方可用（该规则的原文限制），故只进 axis 那一组
  for (const hex of bridgeMarkerHexes) out.axis.push(hex)
  return out
}

/** 构造移动上下文（B7）；地图事实用产品数据的默认实现 */
export function buildMoveContext(input: {
  units: readonly ConsoleUnit[]
  unitViews?: readonly MoveUnitView[] // 档1性能：按单位缓存的视图；须与 units 一一对应（hex 仍由本函数克隆）
  activeSide: Side
  phase: MoveContext['phase']
  /** 专规 1.1b：双方的安全边缘格（作为补给源的地图边格）——敌方地面单位不得进入 */
  safeEdgeHexesBySide?: { readonly axis: readonly HexRef[]; readonly soviet: readonly HexRef[] }
  /**
   * 13.8b：架桥生效格（见 `bridgedHexesBySide`）
   *
   * ★ 缺省**不注入** ⇒ 引擎视为无桥、河流按原价收费（宁可少判也不臆造桥）；
   * 调用方必须用 `bridgedHexesBySide(units, 建造标记的桥面格)` 注入，且与
   * `createBattleFacts` 用**同一份**（否则"能走过去"与"能打过去"会不一致）。
   */
  bridgedHexesBySide?: { readonly axis: readonly HexRef[]; readonly soviet: readonly HexRef[] }
  /**
   * 13.8b 末句例外：**按单位**的「自有桥格」（见 `MoveContext.ownBridgeHexByUnitId`）
   *
   * 缺省不注入 ⇒ 视为无此例外（不臆造）；调用方在模式/朝向切换致失能时记录、离开该格后清除。
   */
  ownBridgeHexByUnitId?: Readonly<Record<string, HexRef>>
  /**
   * 5.8b：该格此刻是否有**追溯补给**（引擎用它判「战略模式单位必须停在有补给的格」）
   *
   * ★ 缺省**不注入**，而 `move.ts` 的判据写成
   *   `if (mustEndMoveInSupply(state) && context.traceSupplyAt !== undefined)` ——
   *   于是不注入时那条规则**永远不生效**（实测：战略模式单位可以随便停在断补格）。
   *   调用方必须用与 12.6 同一份事实（`createTraceSupplyAt(supplyFacts)`）注入，
   *   不得另建一份。
   */
  traceSupplyAt?: (hex: HexRef, side: Side) => boolean
  /**
   * 5.7g：该格的环形工事等级（0＝无）；预备单位**不得进入**有工事的格（用户 2026-11-01 口径）
   *
   * ★ 缺省不注入 ⇒ 视为无工事（不臆造）；调用方用 `hedgehogLevelOf` 注入（印刷 + 已建 - 已降）。
   */
  hedgehogLevelAt?: (hex: HexRef) => number
  /**
   * 专规 1.5 / 剧本 1–2：逐单位的剧本移动力系数（首回合苏军 ×1/2）
   *
   * 缺省 1；调用方按剧本/回合/阵营算好后注入，保证引擎可达性/取费与界面显示同一口径。
   */
  maFactorOf?: (unit: ConsoleUnit) => number
  /**
   * 14.8b / 14.8c：运输破坏标记（按**放置方**分组，只给标记所在格）
   *
   * 缺省不注入 ⇒ 引擎视为无标记（不臆造）；调用方用 `trainbustingMarks` 注入。
   */
  trainbustingMarksBySide?: { readonly axis: readonly HexRef[]; readonly soviet: readonly HexRef[] }
  /**
   * 4.5a-A（R9）：突袭强行进入敌方 ZOC 后「不得离开」的单位与所在格
   *
   * 引擎不读 store，故由调用方把这一事实注入；缺省视为无此约束（不臆造）。
   */
  zocHeld?: { readonly hex: HexRef; readonly unitIds: readonly string[] }
  /**
   * 剧本活动区（用户 2026-11-15 口径）：格集来自剧本数据 `scenario.playArea.hexes`
   *
   * 缺省不注入 ⇒ 全图不限；注入后移动/突袭进格一律按不可进入处理（判据在 `play-area.ts`）。
   */
  playAreaHexes?: readonly HexRef[]
}): MoveContext {
  // 性能优化 A：上下文必须是 plain 快照——原样搬运 Pinia 的 `hex` 会让 BFS 每一步都走 Vue Proxy。
  const plain = (hex: HexRef): HexRef => ({ col: hex.col, row: hex.row })
  const viewOf = (unit: ConsoleUnit) =>
    toMoveUnitView(unit, { scenarioMaFactor: input.maFactorOf?.(unit) ?? 1 })
  const unitViews = input.unitViews ?? input.units.map(viewOf)
  return {
    phase: input.phase,
    activeSide: input.activeSide,
    map: createMapFacts(),
    units: unitViews.map((view) => (view.hex === null ? view : { ...view, hex: plain(view.hex) })),
    ...(input.safeEdgeHexesBySide === undefined
      ? {}
      : {
          safeEdgeHexesBySide: {
            axis: input.safeEdgeHexesBySide.axis.map(plain),
            soviet: input.safeEdgeHexesBySide.soviet.map(plain),
          },
        }),
    ...(input.bridgedHexesBySide === undefined
      ? {}
      : {
          bridgedHexesBySide: {
            axis: input.bridgedHexesBySide.axis.map(plain),
            soviet: input.bridgedHexesBySide.soviet.map(plain),
          },
        }),
    ...(input.ownBridgeHexByUnitId === undefined
      ? {}
      : {
          ownBridgeHexByUnitId: Object.fromEntries(
            Object.entries(input.ownBridgeHexByUnitId).map(([id, hex]) => [id, plain(hex)]),
          ),
        }),
    ...(input.traceSupplyAt === undefined ? {} : { traceSupplyAt: input.traceSupplyAt }),
    ...(input.playAreaHexes === undefined ? {} : { playAreaHexes: input.playAreaHexes.map(plain) }),
    ...(input.zocHeld === undefined
      ? {}
      : { zocHeld: { hex: plain(input.zocHeld.hex), unitIds: [...input.zocHeld.unitIds] } }),
    ...(input.hedgehogLevelAt === undefined ? {} : { hedgehogLevelAt: input.hedgehogLevelAt }),
    ...(input.trainbustingMarksBySide === undefined
      ? {}
      : {
          trainbustingMarksBySide: {
            axis: input.trainbustingMarksBySide.axis.map(plain),
            soviet: input.trainbustingMarksBySide.soviet.map(plain),
          },
        }),
  }
}

/** 走一步：**直接问引擎**（6.1/6.2/4.5a-A/12.5a…）；mpSpent 用于 6.1a/6.1b 的阶段额度判定 */
export function stepUnit(
  context: MoveContext,
  instanceId: string,
  to: HexRef,
  options: { mpSpent?: number } = {},
): StepOutcome {
  return evaluateStep(context, instanceId, to, options)
}

/** 本阶段该单位的可用 MA（6.1h 不取整；供界面显示额度） */
export function availableMaOf(
  unit: ConsoleUnit,
  phase: MovementSegmentPhase,
  scenarioMaFactor = 1,
): number {
  return availableMa(toMoveUnitView(unit, { scenarioMaFactor }), phase)
}

/**
 * 选中单位的**可到达格**（B7 的 UI 接口：点击单位后标识可到达格）
 *
 * 一律走引擎的 `computeReachableHexes`（与逐格 `evaluateStep` 同一套判据），
 * 故「高亮的格」与「真的能走进去」永远一致；不再用「相邻六格」冒充可到达格。
 *
 * ★ 6.1a：可到达格必须按**剩余额度**判——引擎的 BFS 以「本阶段起点」建模（`mpSpent` 从 0 起算），
 *   故这里按该单位已耗 MP 过滤：`节点累计消耗 ≤ 可用 MA − 已耗 MP`。
 *   （也正因为引擎在 `mpSpent === 0` 时才允许 6.1c 最小移动，已耗过 MP 时过滤会自然排除这类格。）
 *
 * 以下情形返回空集，由调用方决定是否再叠加阶段门槛（F 战斗段无移动环节）：
 *   - 未选中单位；
 *   - 本轮移动已结束（4.5a-A / 6.1c / 6.2b）；
 *   - 剩余额度为 0，或引擎判定该单位此刻不可移动（阶段/模式/燃料/MA，`computeReachableHexes` 失败）。
 */
export function reachableHexesOf(
  context: MoveContext,
  unit: ConsoleUnit | null,
): readonly ReachableHex[] {
  if (unit === null || unit.movementEnded) return []
  const result = computeReachableHexes(context, unit.instanceId)
  if (!result.ok) return []
  const remaining = result.ma - unit.mpSpent
  if (remaining <= 0) return []
  return result.reachable.filter((node) => node.mpSpent <= remaining)
}

/* ────────────────────────────── 合法性请求（B21） ────────────────────────────── */

/** 统计某格的堆叠与敌方占据事实（4.8 / 4.8c） */
export function targetHexFacts(
  units: readonly ConsoleUnit[],
  hex: HexRef,
  side: Side,
  excludeInstanceId?: string,
): TargetHexFacts {
  let friendlyCombatRe = 0
  let enemyCombatUnits = 0
  let enemyNonCombatUnits = 0
  let ports = 0
  let airBases = 0
  let hedgehogs = 0
  for (const unit of units) {
    if (unit.hex.col !== hex.col || unit.hex.row !== hex.row) continue
    if (unit.side === side) {
      // 9.11d：多步师按**当前 RE**（印刷 − 已损）计入 4.8 的 10 RE 上限
      if (unit.instanceId !== excludeInstanceId && unit.isCombat)
        friendlyCombatRe += currentReOf(unit)
      // 4.8 的「每格 1 港口」只对 port 成立；★ 本作无港口（TTW 专规 1.1c：无海运，港口仅作地形属性），
      //   故 ports 恒为 0；**不可**把补给点/运输点等非战斗单位算成港口（SP 本可任意堆叠）。
      if (unit.noncombatKind === 'port') ports += 1
      if (unit.noncombatKind === 'air_base') airBases += 1
      if (unit.noncombatKind === 'hedgehog') hedgehogs += 1
      continue
    }
    if (unit.isCombat) enemyCombatUnits += 1
    else enemyNonCombatUnits += 1
  }
  return {
    hex,
    friendlyCombatRe,
    enemyCombatUnits,
    enemyNonCombatUnits,
    ports,
    airBases,
    hedgehogs,
  }
}

/** 操作台算子 → 合法性层的单位视图 */
export function toLegalityUnit(unit: ConsoleUnit): LegalityUnit {
  return {
    id: unit.instanceId,
    airTransportThisPhase: unit.airTransportThisPhase,
    isCombat: unit.isCombat,
    attackCapable: unit.attackCapable,
    mobility: effectiveMobilityOf(unit),
    mode: unit.mode,
    // 9.11d：4.8 的堆叠判据（含突袭发起格）按当前 RE 计
    re: currentReOf(unit),
    raw: unit.raw,
    engineerCapable: unit.engineerCapable,
    noncombatKind: unit.noncombatKind ?? null,
  }
}

/**
 * 构造合法性请求（B21 的唯一入口 `checkLegality` 的输入）
 *
 * 「所在格是否处于未抵消的敌方 ZOC」直接问引擎（move.inEnemyZocAt），
 * 不在此重判 4.5/4.5b。
 */
export function buildLegalityRequest(input: {
  action: ActionKind
  unit: ConsoleUnit
  context: MoveContext
  units: readonly ConsoleUnit[]
  date: string
  /** 目标格（走一步/打一仗用）；省略表示对单位所在格自身判定 */
  target?: HexRef
  modeTarget?: BaseMode
  /** 移动/突袭所需燃料是否已付（12.5a/b）：U0 以单位的 fuelled 旗标为准 */
  fuelPaid?: boolean
  /**
   * 显式阶段（2.2 SOP 段）
   *
   * 默认取移动上下文的阶段；但 **F 战斗段没有移动环节**，移动上下文的 phase 只能是 C/E/G，
   * 故凡在移动环节之外发起动作（如 F 段进攻）必须显式给出，否则会被时机族误判成 C 段。
   */
  phase?: GamePhase
}): LegalityRequest {
  const hex = input.target ?? input.unit.hex
  return {
    action: input.action,
    side: input.unit.side,
    phase: input.phase ?? gamePhaseOf(input.context.phase),
    activeSide: input.context.activeSide,
    date: input.date,
    units: [toLegalityUnit(input.unit)],
    target: targetHexFacts(input.units, hex, input.unit.side, input.unit.instanceId),
    inEnemyZoc:
      input.modeTarget === 'reserve' || input.modeTarget === 'strat'
        ? inEnemyZocForAction(
            input.context,
            hex,
            input.unit.side,
            input.modeTarget === 'reserve' ? 'reserveMode' : 'stratMode',
            undefined,
            [input.unit.instanceId],
          )
        : // 4.5b 抵消不认本单位：被问的这枚单位自己的占格不算掩护自己
          inEnemyZocAt(input.context, hex, input.unit.side, undefined, [input.unit.instanceId]),
    ...(input.modeTarget === undefined ? {} : { modeTarget: input.modeTarget }),
    ...(input.fuelPaid === undefined ? {} : { fuelPaid: input.fuelPaid }),
  }
}

/* ────────────────────────────── C6 战斗交互：事实与视图 ────────────────────────────── */

/**
 * 操作台算子 → 战斗单位视图（9.1/9.4/9.5/9.6/9.11）
 *
 * ★ `attack` 必须是**已按模式折算**的战斗值（5.5–5.10）：本函数按朝向那一面的印值取，
 *   DG 由 `dg` 字段单独带出（引擎按 5.10b-A 处理减半的只有模式影响矩阵，见 battle.unitBattleStrength）。
 * ★ `re` 按 9.11d 取**当前值**：12.4 的守方战斗补给成本按守方总 RE 计（≤1 时 1T，否则 2T），
 *   损失后的师不能仍按印刷 RE 收钱。
 */
export function toBattleUnitView(unit: ConsoleUnit, turn: number): BattleUnitView {
  return {
    id: unit.instanceId,
    airTransportThisPhase: unit.airTransportThisPhase,
    side: unit.side,
    hex: unit.hex,
    attackerType: unit.combatClass,
    attack: unit.raw.attack,
    ar: unit.raw.ar,
    dg: unit.mode.dg,
    mode: unit.mode.mode,
    releasedFromReserve: unit.mode.releasedFromReserve === true,
    // 9.12d：跟随撤退的判据（战斗单位 ✅ / 编内卡车 ✅ / 其余非战斗单位 ❌）。
    // 引擎按缺省 true 处理，故必须把这两项原样带过去，否则任何跟随者都会被放行。
    isCombat: unit.isCombat,
    noncombatKind: unit.noncombatKind ?? null,
    printedSteps: unit.printedSteps,
    steps: unit.steps,
    branch: unit.branch,
    re: currentReOf(unit),
    internalStocks: unit.internalStocks,
    /*
     * 12.6c/d + 12.8e：断补＝无追溯补给 **且** 本回合不是靠吃图上/储备/缓存续命。
     * ★ 用户 2026-11-06 裁定：喂食不再写 `hasTraceSupply`，故此处不能直接取 `!hasTraceSupply`。
     * ★ 2026-11-13：判定与显示同源，统一取 `supplyStatusOf`（4.5 / 9.5a / 12.8d 都看 `marked`）。
     */
    outOfSupply: supplyStatusOf(unit, turn).marked,
    mobility: effectiveMobilityOf(unit),
    attackCapable: unit.attackCapable,
    // 规则能力标签（专规 2.3b 的 NKVD 判据取自此；引擎在 9.6 / 9.10 步消费）
    specialAbilities: unit.specialAbilities,
  }
}

export function supplyStatusOf(unit: ConsoleUnit, turn: number): SupplyStatusView {
  const marked = isOutOfSupplyNow(unit, turn)
  const trace = unit.hasTraceSupply
  const sustained = (unit.sustainedBySpecialSupplyTurn ?? null) === turn
  return {
    marked,
    trace,
    sustained,
    status: !requiresTraceSupply(unit)
      ? 'notRequired'
      : marked
        ? 'outOfSupply'
        : trace
          ? 'inSupply'
          : 'sustained',
  }
}

/**
 * 地图事实的**只读单例**
 *
 * `map-layers.json` 是静态产品数据（加载期已 Zod 校验并深度冻结），构建一次即可复用；
 * 战斗事实与格边地形名都从这里取，保证与引擎 `MapFacts.crossingBetween` 同一口径（不再自持映射表）。
 */
let cachedMapFacts: ReturnType<typeof createMapFacts> | null = null

export function mapFacts(): ReturnType<typeof createMapFacts> {
  cachedMapFacts ??= createMapFacts()
  return cachedMapFacts
}

/**
 * 13.8d：建造半径的**步行 MP** 距离（**无视敌方 ZOC**）
 *
 * 唯一实现是引擎的 `legMpDistanceWithinRadius`；本处只喂**地图事实只读单例**，
 * 保证「量半径用的地形」与「6.2 移动取费的地形」是同一份数据（不另建映射表）。
 * ★ 机动类型**不由调用方给**：13.8d 的 2 格一律按**步行价目**量（用户 2026-09-15 裁定：
 *   那是**专门针对工程能力**的限制，与 6.2「按该单位自身机动类型取费」是两套口径）——
 *   修前这里收 `mobility` 形参、调用方传执行者朝向面的机动类型，口径是错的。
 * 返回 `null` ＝ 在 2 格半径内不可达（含被禁入地形隔断）。
 */
export function constructionLegMpDistance(from: HexRef, to: HexRef): number | null {
  return legMpDistanceWithinRadius({ map: mapFacts(), from, to })
}

/**
 * 9.4b：攻方堆叠可选「所穿越的格边地形」作修正（无则空数组）
 *
 * ★ 只返回**会产生战斗修正**的格边地形——河 / 湖（TEC attack 行给出真实倍率）。
 *   **铁路 / 小路 / 大路**的 attack 行为 `ot`（不产生任何数值），它们只与移动消耗（6.2a）、
 *   9.1f「只能沿路进入并攻击」、补给路径（12.3d）有关，**不得**出现在 9.4b 的选项里
 *   （引擎 `combatHexsideTerrains` 是唯一筛法，界面与 `BattleFacts` 共用它 ⇒ 不会漂移）。
 */
export function hexsideTerrainNames(from: HexRef, to: HexRef): string[] {
  const crossing = mapFacts().crossingBetween(from, to)
  if (crossing === null) return []
  const names: string[] = []
  if (crossing.river !== undefined && crossing.river !== null) names.push(crossing.river)
  if (crossing.routes !== undefined) names.push(...crossing.routes)
  return combatHexsideTerrains(names)
}

/** 9.4e 的等级秩：无 < 轻 < 重 */
export const AT_RANK: Record<AtLevel, number> = { none: 0, light: 1, heavy: 2 }

/**
 * 9.4e：防御格的**反坦克等级** = 格内**防御方**单位中的最高者
 *
 * 「重型反坦克效果：所有黄色符号单位、带坦克标志的红色符号单位、带反坦克符号的单位、带防空符号的单位，
 *   以及**环形工事**都拥有此效果」——故格内有环形工事时直接是重型。
 *
 * 环形工事是格内设施（4.8：一格至多 1 个；可为中立算子），故工事判定看**全格**；
 * AT 等级只取 `defenderSide` 一方（攻方单位在防御格内的情况不存在，但接口保持严格）。
 */
export function defenderAtLevelAt(
  units: readonly ConsoleUnit[],
  hex: HexRef,
  defenderSide: Side,
): AtLevel {
  if (hedgehogLevelAt(units, hex) > 0) return 'heavy'
  let best: AtLevel = 'none'
  for (const unit of units) {
    if (!sameHexRef(unit.hex, hex)) continue
    if (unit.side !== defenderSide) continue
    if (AT_RANK[unit.atEffects] > AT_RANK[best]) best = unit.atEffects
  }
  return best
}

/**
 * 构造战斗事实（9.1f / 9.4b / 9.4c / 9.4e / 9.9）
 *
 * 全部取自地图产物与单位库，不臆造：地形名一律用 TEC 名（`charts-tec.json` 的 feature）。
 */
export function createBattleFacts(input: {
  units: readonly ConsoleUnit[]
  /** 防御方阵营（9.4e 只取防御方单位的 AT 等级） */
  defenderSide: Side
  /**
   * 13.8b：架桥生效格（与 `buildMoveContext` 用**同一份**，由 `bridgedHexesBySide` 产出）
   *
   * 「架桥对**战斗地形效果**没有影响，但在**没有桥就无法攻击**的情况下，可通过架桥能力而**允许发动攻击**。」
   * ⇒ 这里只把降级后的 crossing 交给「能否进入」这一判（9.1f 的门槛），列位/地形效果仍按原格边算
   * （`hexsideTerrainsBetween` / `hexTerrainsAt` 一律不降级）。
   */
  bridgedHexesBySide?: { readonly axis: readonly HexRef[]; readonly soviet: readonly HexRef[] }
  /**
   * 9.1c：本**战斗环节**已攻击过的单位 id / 已**被攻击**过的格（账本由调用方持有，空＝尚未开打）
   *
   * 与 10.0e-A/B 的轰炸账本同一口径：格用 `列.行` 键（`barragedHexesThisPhase` 就是这么存的）。
   * 缺省＝空账本 ⇒ 本环节的第一仗照常放行；一旦调用方喂进来，`beginCombat` 就会拒
   * 「同一单位第二次攻击」与「同一格第二次被攻击」。
   */
  attackedUnitIdsThisSegment?: readonly string[]
  attackedHexesThisSegment?: readonly string[]
}): BattleFacts {
  const map = mapFacts()
  /** 13.8b：攻方这一侧的架桥格（空 ⇒ 无桥，取原 crossing） */
  const bridgedFor = (side: Side): ReadonlySet<string> =>
    new Set((input.bridgedHexesBySide?.[side] ?? []).map((hex) => `${hex.col}.${hex.row}`))
  // 9.1c：两个账本各折成一个 Set（判据在构成校验里逐单位跑，每次线性扫数组会白费）
  const attackedUnits = new Set(input.attackedUnitIdsThisSegment ?? [])
  const attackedHexes = new Set(input.attackedHexesThisSegment ?? [])
  return {
    /**
     * 9.1f：不能进入的格不得攻击；只能沿路进入者仍可常规战斗（8.1c 只禁突袭）。
     *
     * 正向用 `canEnterForCombat` 区分 `normal` / `roadOnly`；`roadOnly` 在这里照常放行
     * （常规战斗允许沿路进攻），突袭一侧由 `move.ts#canOverrun` 用 `forOverrun` 计费拦下。
     *
     * 6.1d（9.1f 明文点名）：正向能进、反向却被禁止的格同样不能攻击 —— 与移动/突袭
     * 共用同一条互逆性口径（反向沿同一条路时仍按沿路计）。
     */
    canEnterForAttack: (view, from, to) => {
      const keys = bridgedFor(view.side)
      const touchesEngineerHex =
        keys.has(`${from.col}.${from.row}`) || keys.has(`${to.col}.${to.row}`)
      const crossing = bridgedCrossing(map.crossingBetween(from, to), {
        touchesEngineerHex,
        bridgePresent: true,
        // 13.8b / 8.1c：攻击单位不得借架桥过河**突袭**；本判只问"能否攻击"，
        // 故按常规战斗（forOverrun: false）——突袭那一侧由 8.1b/8.1c 的地形判据另行拦下。
        forOverrun: false,
      })
      const forward = canEnterForCombat({
        terrainsPresent: map.terrainsAt(to),
        mobility: view.mobility,
        crossing,
        followingRoad: true,
      })
      if (!forward.ok) return false
      const routes = crossing?.routes ?? []
      const back = selectMovementTerrain({
        terrainsPresent: map.terrainsAt(from),
        mobility: view.mobility,
        crossing,
        followingRoad: routes.length > 0,
        forOverrun: false,
      })
      return back.ok || back.reason !== 'prohibited'
    },
    // 9.9：环形工事完整等级（印刷工事 + 摆上的工事算子，取高者）
    hedgehogLevelAt: (hex) =>
      Math.max(printedHedgehogLevelAt(hex), hedgehogLevelAt(input.units, hex)),
    // 9.4b：攻方堆叠可改用所穿越的格边地形
    hexsideTerrainsBetween: (from, to) => hexsideTerrainNames(from, to),
    // 9.4b/9.4c：格内地形候选
    hexTerrainsAt: (hex) => map.terrainsAt(hex),
    // 9.4e：防御格反坦克等级（工事看全格，AT 只取防御方）
    defenderAtLevelAt: (hex) => defenderAtLevelAt(input.units, hex, input.defenderSide),
    // 9.1c：本战斗环节的攻击账本（只读查询；记账在会话层，见 `attackedUnitIdsThisPhase`）
    attackedThisSegmentBy: (unitId) => attackedUnits.has(unitId),
    attackedThisSegmentAt: (hex) => attackedHexes.has(`${hex.col}.${hex.row}`),
  }
}

/** 印刷永久工事等级（专规 1.3a；无则 0） */
export function printedHedgehogLevelAt(hex: HexRef): number {
  const found = mapLayers.printedHedgehogs.find(
    (item) => item.col === hex.col && item.row === hex.row,
  )
  return found?.level ?? 0
}

/**
 * 9.1e：**模式层面**的攻击否决（战略模式 / 未释放的预备）；`null`＝该模式可以进攻。
 *
 * 自动带攻方（`attackersForHex`）与手动点选（`workbench.toggleCombatAttacker`）共用这一条，
 * 免得出现「自动收进来、开战才被引擎打回」与「手动能加、开战才报原因码」两套口径。
 */
export function combatModeAttackBlocked(
  unit: Pick<ConsoleUnit, 'mode'>,
): 'strat' | 'unreleasedReserve' | null {
  if (unit.mode.mode === 'strat') return 'strat'
  if (unit.mode.mode === 'reserve' && unit.mode.releasedFromReserve !== true)
    return 'unreleasedReserve'
  return null
}

export function attackForceForHex(input: {
  attackType: 'regular' | 'overrun'
  side: Side
  hex: HexRef
  candidates: readonly ConsoleUnit[]
  /** `attackType='overrun'` 时必给 */
  overrun?: {
    context: MoveContext
    phase: MovementSegmentPhase
    defenders: readonly { id: string; isCombat: boolean }[]
    /** 8.1：这些单位本环节开始时是否同格堆叠（纯时点事实） */
    startedStackedTogether: (ids: readonly string[]) => boolean
    /** 8.1a：该候选在本步之后剩余的 MP */
    mpRemainingOf: (unit: ConsoleUnit) => number
  }
}): AttackForce | null {
  if (input.attackType === 'regular') {
    const unitIds = input.candidates
      .filter(
        (unit) =>
          unit.side === input.side &&
          unit.isCombat &&
          unit.attackCapable &&
          canAttackAfterAirTransport(unit.airTransportThisPhase) &&
          // 9.1e：战略模式、以及未释放的预备不能进攻 ⇒ 自动带攻方时就不收进来，
          // 免得「开始战斗」才被引擎拒（原先是全收，再由 9.1e 打回）。
          combatModeAttackBlocked(unit) === null &&
          areAdjacent(unit.hex, input.hex),
      )
      .map((unit) => unit.instanceId)
    return unitIds.length === 0 ? null : { attackType: 'regular', unitIds }
  }
  const overrun = input.overrun
  if (overrun === undefined || overrun.defenders.length === 0) return null
  // 8.1h：不合格单位（DG / MP 不足 / 不可攻击）不参突、也不阻塞其余单位 ⇒ 按人取合格子集
  const eligible: { id: string; mp: number }[] = []
  /** 8.1b：仅因自身进格费不够而落下的 id（DG / MP<3 等不算「落下」，照旧可普通移动） */
  const entryExcludedIds: string[] = []
  for (const unit of input.candidates) {
    const mp = overrun.mpRemainingOf(unit)
    if (mp < 1) continue
    const verdict = overrunEligibility({
      phase: overrun.phase,
      context: overrun.context,
      unitIds: [unit.instanceId],
      target: input.hex,
      mpRemaining: mp,
      startedStackedTogether: overrun.startedStackedTogether([unit.instanceId]),
      defenders: [...overrun.defenders],
    })
    if (verdict.ok) eligible.push({ id: unit.instanceId, mp })
    else if (verdict.rule === '8.1b' || verdict.rule.startsWith('6.1d'))
      entryExcludedIds.push(unit.instanceId)
  }
  if (eligible.length === 0) return null
  // 8.1 / 4.8a / 8.1b：整组复判（同格、发起格 RE、进格费都按整堆叠口径）
  const mpRemaining = Math.min(...eligible.map((item) => item.mp))
  const verdict = overrunEligibility({
    phase: overrun.phase,
    context: overrun.context,
    unitIds: eligible.map((item) => item.id),
    target: input.hex,
    mpRemaining,
    startedStackedTogether: overrun.startedStackedTogether(eligible.map((item) => item.id)),
    defenders: [...overrun.defenders],
  })
  if (!verdict.ok) return null
  /*
   * 8.1b（用户 2026-11-13 裁定）：整组复判会逐单位再算一次进格费，不够进格的成员被剔出
   * `participantIds`（留原格、不参突）。故最终名单以引擎返回的 participantIds 为准，
   * 剩余 MP 也按**这个名单**重算——不能用全部 eligible 的最紧值代表整堆。
   */
  const mpById = new Map(eligible.map((item) => [item.id, item.mp]))
  const participantIds = verdict.participantIds
  if (participantIds.length === 0) return null
  // 整组复判再筛掉的（通常与逐人复判一致）也并入落下名单：它们自身进格费不够
  for (const item of eligible) if (!participantIds.includes(item.id)) entryExcludedIds.push(item.id)
  return {
    attackType: 'overrun',
    unitIds: participantIds,
    mpRemaining: Math.min(...participantIds.map((id) => mpById.get(id) ?? 0)),
    mpCost: verdict.mpCost,
    entryCost: verdict.entryCost,
    entryExcludedIds,
  }
}

/**
 * 9.1a / 9.0：能攻击 `defenderHex` 的己方单位
 *
 * 「要进行战斗的话，**攻击单位必须与被攻击的格相邻**」（9.0）；只列可攻击（3.2b 带括号者只能防御）
 * 且相邻的单位，供界面「一键取全部相邻攻方」用（9.1c：一个格可被任意数量相邻格攻击）。
 * 判据与突袭共用 `attackForceForHex`（P2）。
 */
export function attackersForHex(
  units: readonly ConsoleUnit[],
  defenderHex: HexRef,
  activeSide: Side,
): ConsoleUnit[] {
  const force = attackForceForHex({
    attackType: 'regular',
    side: activeSide,
    hex: defenderHex,
    candidates: units,
  })
  if (force === null) return []
  const picked = new Set(force.unitIds)
  return units.filter((unit) => picked.has(unit.instanceId))
}

/**
 * 9.12 撤退事实（注入 `battle.ts` 的 `RetreatFacts`）
 *
 * 全部取自摆子与移动上下文，不臆造：
 *   - 9.12f「撤退不可穿越**在战斗开始时**包含敌方战斗单位的格（因此撤退不能穿越攻击单位承受
 *     损失或选项后空出的格）」→ 由调用方传 `combatStartSnapshot`（战斗开始那一刻的盘面快照）；
 *     缺省退回「当前盘面」（仅供不涉及该条的调用方使用）；
 *   - 9.12e「进入敌方 ZOC」→ 用引擎 `inEnemyZocForRetreat`：**不计 4.5b 抵消**
 *     （原文：「此 ZOC 效果无法被友方战斗单位『抵消』，也不受地形影响」）；
 *   - 9.12「禁止进入的地形」→ 复用引擎 `selectMovementTerrain`（只把 `prohibited` 当禁入，
 *     未知地形等数据问题不在此冒充规则禁入）；
 *   - 9.12e「恰好在该格的友方战斗单位一并 DG」→ 排除正在撤退的这些单位；
 *   - 9.12b「在任何模式下都不可移动者直接消灭」→ 两个面的 MA 均为 0 即视为不可移动。
 */
export function createRetreatFacts(input: {
  units: readonly ConsoleUnit[]
  context: MoveContext
  /** 正在撤退的单位 id（9.12e 的「同格友军」不含它们自身） */
  retreatingUnitIds: readonly string[]
  /**
   * 9.12f：**战斗开始时**的盘面快照（只用到「格 / 归属 / 是否战斗单位」三件事）
   *
   * 给了就用它判「战斗开始时该格是否有敌方战斗单位」；未给则退回当前盘面。
   * 这正是原文强调的那条：攻方被打空后腾出的格**仍然**挡住撤退。
   */
  combatStartSnapshot?: readonly {
    hex: HexRef
    side: Side
    isCombat: boolean
  }[]
}): RetreatFacts {
  /*
   * 全部事实在**构造时**一次建好索引（下面的逐格判据只做 O(1) 查表）：
   *
   *   · 生成快照：此前每个闭包都现扫盘面（`some` / `filter`），而 9.12 的落点枚举是
   *     「每单位 × 每候选落点 × 路径每个节点」反复调用这些闭包 ⇒ 多单位撤退时被放大成
   *     O(单位数 × 落点数 × 路径节点 × 全盘单位数)。改成一次性建表后，单次判据是常量时间。
   *   · 副作用：这些 `unit.hex / side / isCombat / ...` 的读取发生在 `combatRetreatFacts`
   *     computed 求值内 ⇒ 任一单位位置/模式变化都会让事实对象**换新对象**，
   *     这正是 `planRetreatDestinations` 同场缓存（按事实对象身份）的失效依据。
   */
  const hexKeyOf = (hex: HexRef): string => `${String(hex.col)},${String(hex.row)}`
  /** 9.12f 的判定源：战斗开始快照（优先）或当前盘面 */
  const enemyCombatSources: readonly { hex: HexRef; side: Side; isCombat: boolean }[] =
    input.combatStartSnapshot ??
    input.units.map((unit) => ({ hex: unit.hex, side: unit.side, isCombat: unit.isCombat }))
  const axisCombatAt = new Set<string>()
  const sovietCombatAt = new Set<string>()
  /** 9.12c：战斗开始时的敌方战斗单位所在格（方向判据用；按格去重） */
  const axisCombatHexes: HexRef[] = []
  const sovietCombatHexes: HexRef[] = []
  const axisSeen = new Set<string>()
  const sovietSeen = new Set<string>()
  for (const item of enemyCombatSources) {
    if (!item.isCombat) continue
    const key = hexKeyOf(item.hex)
    const combatAt = item.side === 'axis' ? axisCombatAt : sovietCombatAt
    combatAt.add(key)
    const hexes = item.side === 'axis' ? axisCombatHexes : sovietCombatHexes
    const seen = item.side === 'axis' ? axisSeen : sovietSeen
    if (!seen.has(key)) {
      seen.add(key)
      hexes.push({ col: item.hex.col, row: item.hex.row })
    }
  }
  /** 9.12e：9.12 的 ZOC 判据不看 4.5b 抵消 ⇒ 只需一张「谁投射 ZOC」的表 */
  const zocSources = zocSourcesOf(input.context.units)
  const retreating = new Set(input.retreatingUnitIds)
  const friendlyCombatBySideHex = new Map<string, string[]>()
  const immobileById = new Map<string, boolean>()
  for (const unit of input.units) {
    immobileById.set(unit.instanceId, unit.faces.combat.ma === 0 && unit.faces.move.ma === 0)
    if (!unit.isCombat || retreating.has(unit.instanceId)) continue
    const key = `${unit.side}|${hexKeyOf(unit.hex)}`
    const list = friendlyCombatBySideHex.get(key)
    if (list === undefined) friendlyCombatBySideHex.set(key, [unit.instanceId])
    else list.push(unit.instanceId)
  }
  /** 9.12「禁止进入的地形」：同一次事实里同格同机动只算一次 */
  const prohibitedByMobilityHex = new Map<string, boolean>()
  // 剧本活动区：与移动共用同一份格集（`moveContext.playAreaHexes`），不另建判据
  const playArea = input.context.playAreaHexes
  const playAreaKeys = playArea === undefined ? null : new Set(playArea.map(hexKeyOf))
  const enemyHexesOf = (side: Side, hex: HexRef): boolean =>
    (side === 'axis' ? sovietCombatAt : axisCombatAt).has(hexKeyOf(hex))
  return {
    enemyCombatUnitAt: (hex, side) => enemyHexesOf(side, hex),
    // 9.12f 的绝对禁穿：只认战斗开始快照（无快照 ⇒ 无此信息，不臆造）
    startOfCombatEnemyCombatUnitAt: (hex, side) =>
      input.combatStartSnapshot !== undefined && enemyHexesOf(side, hex),
    inEnemyZocAt: (hex, side) => isInEnemyZoc(hex, side === 'axis' ? 'soviet' : 'axis', zocSources),
    // 9.12c：撤退应大致背离参战敌军；「起点→落点的最短路径必经某个敌方格」即算撤到背后
    enemyCombatHexesAtStart: (side) => (side === 'axis' ? sovietCombatHexes : axisCombatHexes),
    prohibitedFor: (mobility, hex, from) => {
      // 9.1f：禁入判据依赖**进入方向**——沼泽对轮式/履带是 P，但该格边有可走的路时允许沿路进入
      const fromKey = from === undefined ? '' : hexKeyOf(from)
      const key = `${mobility}|${fromKey}|${hexKeyOf(hex)}`
      const cached = prohibitedByMobilityHex.get(key)
      if (cached !== undefined) return cached
      const result = selectMovementTerrain({
        terrainsPresent: terrainsAt(hex),
        mobility,
        crossing: from === undefined ? null : mapFacts().crossingBetween(from, hex),
        // 有格边道路时按「沿路进入」计；没有道路时仍回落到格内地形判 P
        followingRoad: from !== undefined,
        forOverrun: false,
      })
      const value = !result.ok && result.reason === 'prohibited'
      prohibitedByMobilityHex.set(key, value)
      return value
    },
    friendlyCombatUnitsAt: (hex, side) =>
      friendlyCombatBySideHex.get(`${side}|${hexKeyOf(hex)}`) ?? [],
    immobile: (unitId) => immobileById.get(unitId) ?? true,
    outsidePlayArea: (hex) => playAreaKeys !== null && !playAreaKeys.has(hexKeyOf(hex)),
  }
}

/**
 * 撤退路径文本 → 格序列（界面输入解析）
 *
 * 约定格式：`列.行` 以逗号/空格分隔，如 `36.12,36.11`（**不含起始格**；长度即完整撤退距离）。
 * 非法片段直接跳过（由引擎按长度不符报 9.12 拒绝，不在 UI 里另造一套校验）。
 */
export function parseHexPath(text: string): HexRef[] {
  const path: HexRef[] = []
  for (const part of text.split(/[,\s;，、]+/)) {
    const trimmed = part.trim()
    if (trimmed === '') continue
    const [colText, rowText] = trimmed.split('.')
    const col = Number(colText)
    const row = Number(rowText)
    if (!Number.isInteger(col) || !Number.isInteger(row)) continue
    path.push({ col, row })
  }
  return path
}

/* ────────────────────────────── C7 轰炸交互：事实与视图 ────────────────────────────── */

/**
 * 13.4a：该单位此刻是否处于**预备或战略模式**（火炮处于这两种模式不得轰炸）
 *
 * 判据只有这一处：`toBarrageUnitRequest` 的 `inReserveOrStrat` 与面板的灰显说明共用它，
 * 免得两边各写一遍 `mode === 'reserve' || mode === 'strat'`（那种重复迟早一边漏改）。
 */
export function isInReserveOrStrat(unit: ConsoleUnit): boolean {
  /*
   * 5.7b：释放后的预备「只需移除它的预备标记」⇒ 表示法仍是 reserve + 旗标，但不再是预备模式。
   * 13.4a 禁的是**正处于**预备/战略模式的火炮；按规范模式判，已释放的预备火炮可以轰炸。
   */
  const mode = canonicalMode(unit.mode)
  return mode === 'reserve' || mode === 'strat'
}

/**
 * 操作台算子 → 参炸单位请求（10.0e-B / 10.1a / 13.4a）
 *
 *   - `printedValue` 取**当前朝向面**的印刷轰炸值（10.0e-B：不得以低于印刷值轰炸）；
 *   - `dg` / `mode` / `releasedFromReserve` 供 5.10b-A / 5.8 在引擎内折算（**此处不折半**，
 *     否则会折两次；DG 印值 5 ⇒ 引擎合并后得 2.5 ⇒ 按 4.2 取整为 3）；
 *   - `distanceHexes` 取到目标格的**格距**（10.1a：火炮射程以格为单位、不受天气与地形影响）；
 *   - `inReserveOrStrat` 对应 13.4a（火炮处于预备/战略模式不得轰炸）；
 *   - `rangeFromBase`（10.2b 短程 +1）与 `strategicBomber` 需要「飞机归属哪个基地」这一运行期事实，
 *     操作台当前没有该数据源，故**留空**（即不享短程加成）——宁可少给，不做臆造；数据补齐后由调用方传入。
 *
 * ★ 本函数不传 `assignedValue` / `splitValue` / `belowPrintedValue`：界面当前没有「分配轰炸值」入口，
 *   故 10.0e-B 的两条禁令（不得拆分、不得低于印刷值）恒被满足。**若将来加入该入口**，
 *   这两项必须按**折算后**的有效印值比较（DG 的有效印值是折半的），不能比原始印值。
 */
export function toBarrageUnitRequest(unit: ConsoleUnit, targetHex: HexRef): BarrageUnitRequest {
  return {
    unitId: unit.instanceId,
    airTransportThisPhase: unit.airTransportThisPhase,
    printedValue: unit.raw.barrage ?? 0,
    dg: unit.mode.dg,
    mode: unit.mode.mode,
    releasedFromReserve: unit.mode.releasedFromReserve === true,
    inReserveOrStrat: isInReserveOrStrat(unit),
    distanceHexes: hexDistance(unit.hex, targetHex),
    rangeHexes: unit.raw.range ?? 0,
    // 专规 2.3d（第五批 A4）：所在格 + `sov_artillery_stack_to_combine` 标签 ⇒
    // 引擎判"带标签苏军炮兵 ≥2 时须同堆叠"（Smolensk_Rules_v1.1.txt:329-331）
    hex: unit.hex,
    sovArtilleryStackToCombine: (unit.specialAbilities ?? []).includes(
      'sov_artillery_stack_to_combine',
    ),
  }
}

/**
 * 10.0b：`activeSide`（**轰炸方**）在目标格是否有「正确的观察员」
 *
 * 「与目标格**相邻**的，且未装载于登陆艇的任何**友方战斗单位**」——友方＝轰炸方，故按轰炸方逐个筛。
 */
export function barrageSpotterAt(
  units: readonly ConsoleUnit[],
  targetHex: HexRef,
  activeSide: Side,
): boolean {
  return units.some((unit) =>
    isCorrectSpotter({
      side: unit.side,
      hex: unit.hex,
      targetHex,
      isCombat: unit.isCombat,
      friendlySide: activeSide,
    }),
  )
}

/**
 * 10.0a：目标格内**战斗单位**的密度 RE（只算战斗单位；单个师/编队计入密度时封顶 3 RE）
 *
 * 「单独一个师（即使是**多单位编队**）……永远不会算作超过 3RE」⇒ 先按 `formation` 分组合并，
 * 再由 `densityReOf` 逐组封顶 3 RE。本作多单位编队（如 3PZ）在单位库里就是共享同一 `formation`
 * 的多个单步算子；没有 `formation` 的独立师各成一组（同样封顶）。
 *
 * 「如果少于 3RE，则使用**实际数量**即可」⇒ 减员的师按 9.11d 的**当前 RE**（印刷 RE − 已损军力）
 * 计，而不是印刷值：4RE 师剩 2 步时按 2 RE 进密度表。
 */
export function barrageDensityReIn(units: readonly ConsoleUnit[], hex: HexRef, side: Side): number {
  return densityReOf(
    units
      .filter((unit) => unit.side === side && sameHexRef(unit.hex, hex))
      .map((unit) => ({
        isCombat: unit.isCombat,
        re: currentReOf(unit),
        formationId: unit.formation ?? undefined,
      })),
  )
}

/**
 * 构造轰炸事实（10.0a / 10.0b）
 *
 * 与 C6 的 `createBattleFacts` 同规：一律取自地图产物与操作台算子，不臆造；
 * 环形工事等级取「印刷永久工事（专规 1.3a）」与「摆上的工事算子」之**高者**（与 9.9 口径一致）。
 */
export function createBarrageFacts(input: {
  units: readonly ConsoleUnit[]
  /** **轰炸方**阵营 */
  activeSide: Side
}): {
  /** 10.0a：目标格内战斗单位的密度 RE */
  enemyREInHex: (hex: HexRef) => number
  /** 10.0a：目标格环形工事等级（任意等级 ⇒ 左移 1 列） */
  hedgehogLevelInHex: (hex: HexRef) => number
  /** 10.0a：目标格内是否有单位为战略模式（有 ⇒ 右移 3 列） */
  stratModeInHex: (hex: HexRef) => boolean
  /** 10.0b：轰炸方在目标格是否有正确的观察员 */
  hasSpotter: (hex: HexRef) => boolean
} {
  const targetSide = opposingSide(input.activeSide)
  return {
    enemyREInHex: (hex) => barrageDensityReIn(input.units, hex, targetSide),
    hedgehogLevelInHex: (hex) =>
      Math.max(printedHedgehogLevelAt(hex), hedgehogLevelAt(input.units, hex)),
    stratModeInHex: (hex) =>
      input.units.some((unit) => sameHexRef(unit.hex, hex) && unit.mode.mode === 'strat'),
    hasSpotter: (hex) => barrageSpotterAt(input.units, hex, input.activeSide),
  }
}

/* ────────────────────────────── C7 空军：10.2b 短程加成的数据源（A5 空军专表 + 14.1） ────────────────────────────── */

/** 该方可选机型（A5 空军专表） */
export function aircraftChoices(side: Side): AircraftRecordView[] {
  return aircraft.aircraft.filter((item) => item.side === side)
}

/** 机型记录 → 空军算子（摆放时调用；位置即其基地格，见 14.1a） */
export function toConsoleAirUnit(input: {
  aircraft: AircraftRecordView
  instanceId: string
  hex: HexRef
  side: Side
  /** 14.1a：摆放时的激活状态（缺省非激活——须经整备 15.1 才能出击） */
  airStatus?: AirStatus
}): ConsoleAirUnit {
  const record = input.aircraft
  const abilities = record.airAbilities ?? {}
  return {
    instanceId: input.instanceId,
    aircraftId: record.aircraftId,
    name: record.name ?? record.aircraftId,
    images:
      record.images === undefined || record.images === null
        ? null
        : { front: record.images.front ?? null, back: record.images.back ?? null },
    side: input.side,
    hex: { ...input.hex },
    aircraftType: record.aircraftType ?? '',
    // 14.1a：默认非激活（新到的飞机须在整备阶段整备后才激活）
    airStatus: input.airStatus ?? 'inactive',
    missionsFlownThisPhase: 0,
    airCombatRating: record.airCombatRating ?? 0,
    airCombatRatingBack: record.airCombatRatingBack ?? null,
    // 14.3a：能力位缺席时按「空战值 0 视为带括号」保守处理（宁可少给，不做臆造）
    canInitiateAirCombat: abilities.canInitiateAirCombat ?? (record.airCombatRating ?? 0) > 0,
    canPatrolZone: abilities.canPatrolZone ?? false,
    canBarrage: abilities.canBarrage ?? (record.barrageStrength ?? 0) > 0,
    canHipShoot: abilities.canHipShoot ?? false,
    canAirDrop: abilities.canAirDrop ?? false,
    barrageStrength: record.barrageStrength ?? 0,
    barrageStrengthBack: record.barrageStrengthBack ?? null,
    rangeHexes: record.rangeHexes ?? 0,
    transportCapacity: record.transportCapacity ?? 0,
    transportCapacityBack: record.transportCapacityBack ?? null,
    steps: record.steps ?? 2,
    printedSteps: record.steps ?? 2,
  }
}

/* ────────────────────────────── 14.1b：减损面取值（第五批批 C 切片 1） ────────────────────────────── */

/**
 * 空军算子 → 参炸单位请求（10.0e-B 印刷轰炸值 / 10.2b 距基地格数 / 14.1e 战略轰炸机）
 *
 * 与 `toBarrageUnitRequest`（地面）的分工：只有空军带 `rangeFromBase`（10.2b），
 * 火炮的射程由 10.1a 的 `canBarrageAtRange` 另判，不在此处冒充。
 */
export function toAirBarrageUnitRequest(
  air: ConsoleAirUnit,
  targetHex: HexRef,
  /**
   * 10.2b 的「距基地格数」由调用方覆盖（专规 1.4a：驻**图外空军盒**的飞机，
   * 基地就是盒本身 ⇒ 距离是"盒到连接列 20/30 格 + 列差"）
   *
   * 不给则按 `air.hex`（即图上基地格）算，与修前一致。
   */
  rangeFromBase?: number,
): BarrageUnitRequest {
  return {
    unitId: air.instanceId,
    // 14.1b/14.4f：减损机用**减损面**的轰炸值（`airBarrageStrengthOf` 唯一判据）
    printedValue: airBarrageStrengthOf(air),
    ...(isStrategicBomberAircraft(air.aircraftType) ? { strategicBomber: true } : {}),
    rangeFromBase: rangeFromBase ?? airRangeFromBase(air, targetHex),
  }
}

/** 操作台算子 → 13.9 合并视图（带**两面**印值；13.9 要比的是两个单位之间的一致，不是同一单位两面） */
export function toConsolidationGroundView(unit: ConsoleUnit): ConsolidationGroundView {
  return {
    id: unit.instanceId,
    combatFace: {
      attack: unit.faces.combat.attack,
      ar: unit.faces.combat.ar,
      ma: unit.faces.combat.ma,
      ...(unit.faces.combat.barrage === undefined ? {} : { barrage: unit.faces.combat.barrage }),
    },
    moveFace: {
      attack: unit.faces.move.attack,
      ar: unit.faces.move.ar,
      ma: unit.faces.move.ma,
      ...(unit.faces.move.barrage === undefined ? {} : { barrage: unit.faces.move.barrage }),
    },
    internalStocks: unit.internalStocks,
    dg: unit.mode.dg,
    locationKey: `${unit.hex.col}.${unit.hex.row}`,
    steps: unit.steps,
    printedSteps: unit.printedSteps,
    // 13.9-2/3：所属多单位编队（本作操作台不模拟编队标记 ⇒ 一律视为独立单位）
    formationId: null,
    isOrganicTruck: unit.noncombatKind === 'organic_truck',
  }
}

/** 操作台算子 → 20.0 拆分/吸收视图（类型用 3.2a 的 `combatClass`） */
export function toBreakdownSideView(unit: ConsoleUnit, nationality: string): BreakdownSideView {
  return {
    id: unit.instanceId,
    side: unit.side,
    nationality,
    classKind: unit.combatClass,
    ar: unit.raw.ar,
    steps: unit.steps,
    printedSteps: unit.printedSteps,
    dg: unit.mode.dg,
    internalStocks: unit.internalStocks,
    mode: unit.mode.mode,
  }
}

/**
 * 战斗视图 → 专规 2.3b 的防御单位视图
 *
 * 判据只取数据层的能力标签（`special_abilities: ["nkvd_border_forced_roll"]`），
 * 与 `specialized`（模式/规模分类）分开保留，避免把分类当能力用。
 */
export function toNkvdDefenseView(unit: {
  id?: string
  instanceId?: string
  specialAbilities?: readonly string[] | null
  specialized?: readonly string[] | null
}): NkvdDefenseUnitView {
  return {
    // 操作台算子用 instanceId、战斗视图用 id，二者在引擎里都是同一个单位标识
    id: unit.id ?? unit.instanceId ?? '',
    specialAbilities: unit.specialAbilities ?? [],
    specialized: unit.specialized ?? [],
  }
}

/**
 * 操作台算子 → 追溯补给单位视图（B10 的 `TraceSupplyFacts` 输入）
 *
 *   - 4.5 的「是否处于战斗模式」统一交 `modes.exertsZoc` 裁定（勿传原始模式字段）；
 *   - 4.5b 的抵消由 trace-supply 内部按「格内有己方战斗单位」处理，无需在此表达；
 *   - 4.5 的 `hasTraceSupply` 取**是否被标记断补**的反面（`supplyStatusOf(unit, turn).marked`）：
 *     12.8e 的续命当回合不算断补，故不能直接搬 `unit.hasTraceSupply`（用户 2026-11-13 口径）。
 */
export function toTraceSupplyUnitView(unit: ConsoleUnit, turn: number): TraceSupplyUnitView {
  return {
    id: unit.instanceId,
    side: unit.side,
    hex: unit.hex,
    isCombat: unit.isCombat,
    attackCapable: unit.attackCapable,
    inCombatMode: exertsZoc(unit.mode),
    hasTraceSupply: !supplyStatusOf(unit, turn).marked,
  }
}

/**
 * 12.3b / 12.3a：当前朝上的那一面所印的**投递移动类型**（印值颜色）
 *
 * 12.3a 原文：计算到补给站的距离「**始终要使用轮式 MP**（例外：对于投递距离为步行或履带的指挥部，
 * 则使用对应的移动类型）」；12.3b：「投递距离印值的**颜色**表示其移动类型」。
 * ⇒ 数据缺省时取 `truck`（本作算子库未标注颜色 ⇒ 按默认口径；与修前逐字节一致）。
 */
export function throwMobilityOf(unit: ConsoleUnit): SupplyMobility {
  const face =
    unit.mode.orientation === 'move' ? unit.throwMobility?.moveFace : unit.throwMobility?.combatFace
  return face ?? 'truck'
}

/**
 * 操作台算子 → 可投递的指挥部视图（12.3b）
 *
 * 投递距离取 13.1b 印值（`throwRangeMpOf`，按当前面）；移动类型取 `throwMobilityOf`（缺省轮式）。
 *
 * ★ 12.3b-D（B2 定案 2026-11-24）：这里**不填 `receivedByThrow`**，也不由实时判定反推 —— 原文 D 项是
 *   「来源」约束（不能把别人投给它的那份补给再投出），不是「回合取得方式台账」（无"当回合锁定"字样）；
 *   常规后果已由 `trace-supply#computeHqCanThrow` 的结构判定覆盖（能直拖 dump 或自有基础源 ⇒ 可投，
 *   都没有 ⇒ 只能靠投递供补给 ⇒ 不可投）。本字段只留给场景/专规显式声明；当前无写入者。
 */
export function toThrowHqView(
  unit: ConsoleUnit,
  options: { throwMobility?: SupplyMobility } = {},
): ThrowHqView {
  return {
    hex: unit.hex,
    side: unit.side,
    mode: unit.mode.mode,
    mobility: effectiveMobilityOf(unit),
    throwRangeMp: throwRangeMpOf(unit),
    throwMobility: options.throwMobility ?? throwMobilityOf(unit),
  }
}

/**
 * 操作台算子 → 延补队视图（12.7b：距离＝印值 MA）
 *
 * 「延补队印在 5 点运输点算子的背面，其距离就是该算子印的 MA」⇒ 取 `factors.combat.ma`
 * （本作 `*-extender-truck` MA 20 / 轮式，`*-extender-wagon` MA 10 / 徒步），由
 * `trace-supply#extenderRangeMpOf` 校验后使用，不另造数字。
 */
export function toExtenderView(unit: ConsoleUnit): ExtenderView {
  return {
    hex: unit.hex,
    side: unit.side,
    mobility: effectiveMobilityOf(unit),
    rangeMp: extenderRangeMpOf({ ma: unit.faces.combat.ma }),
  }
}

/**
 * 构造追溯补给事实（C8 的判定与可视化**共用同一份事实**）
 *
 * 输入分工（「不得无中生有」）：
 *   - **dumps**（12.1b 含 SP 的位置）：操作台的 SP 账本（玩家可编辑）；
 *   - **throwHqs**（12.3b）：摆上来的 HQ 算子（投递距离取 13.1b 印值）；
 *   - **extenders**（12.7）：摆上来的延补队算子（距离取印值 MA）；
 *   - **sources**（12.6a①②）：基础补给源格必须由调用方给出——它们来自**专规/剧本**，
 *     单位库里没有，故不在此臆造（操作台由玩家声明后传入）。
 */
export function createSupplyFacts(input: {
  units: readonly ConsoleUnit[]
  /** 当前回合号（4.5 / 12.8e：续命当回合不算断补） */
  turn: number
  /** 12.1b：含 SP 的位置 */
  dumps: readonly { hex: HexRef; side: Side }[]
  /** 12.6a①②：基础补给源格（专规/剧本数据；无则空数组） */
  sources?: readonly TraceSupplySourceView[]
  /** 12.3a 例外：各 HQ 投递距离所用的机动类型（缺省轮式） */
  throwMobilityByHq?: (unit: ConsoleUnit) => SupplyMobility | undefined
}): TraceSupplyFacts {
  return createTraceSupplyFacts({
    units: input.units.map((unit) => toTraceSupplyUnitView(unit, input.turn)),
    dumps: input.dumps,
    throwHqs: input.units.filter(isHqUnit).map((unit) => {
      const mobility = input.throwMobilityByHq?.(unit)
      return toThrowHqView(unit, mobility === undefined ? {} : { throwMobility: mobility })
    }),
    extenders: input.units.filter(isExtenderUnit).map(toExtenderView),
    sources: input.sources ?? [],
  })
}

/* ────────────────────────────── C9 空军交互：事实与视图 ────────────────────────────── */

/** 空军算子 → 任务机视图（C9 引擎输入；字段一一对应，不做换算） */
export function toAirMissionAircraftView(
  air: ConsoleAirUnit,
  /**
   * 专规 1.4a：该机驻在**图外空军盒**时的入场参数（连接列 + 固定航程代价）
   *
   * 由调用方（操作台）按盒成员名单给，不是本函数去猜——`airBoxMembers` 是盘面账本。
   */
  offMap?: { edgeCol: number; rangeCost: number } | null,
): AirMissionAircraftView {
  return {
    id: air.instanceId,
    side: air.side,
    airStatus: air.airStatus,
    // 14.1a：飞机所在格即其空军基地格（本作不为飞机另存基地字段）
    baseHex: air.hex,
    missionsFlownThisPhase: air.missionsFlownThisPhase,
    aircraftType: air.aircraftType,
    // 14.1b/14.3e：减损机用**减损面**的空战值（14.4f 的"使用其减少后的数值"同源一处判据）
    airCombatRating: airCombatRatingOf(air),
    canInitiateAirCombat: air.canInitiateAirCombat,
    rangeHexes: air.rangeHexes,
    steps: air.steps,
    canBarrage: air.canBarrage,
    canHipShoot: air.canHipShoot,
    canAirDrop: air.canAirDrop,
    canPatrolZone: air.canPatrolZone,
    transportCapacity: air.transportCapacity,
    transportCapacityBack: air.transportCapacityBack,
    isStrategicBomber: isStrategicBomberAircraft(air.aircraftType),
    ...(offMap === undefined || offMap === null ? {} : { offMap }),
  }
}

/**
 * 操作台算子 → 空军基地视图（15.0）
 *
 * ★ **基地归属权**：空军基地在单位库里是**中立算子**（`side='both'`），其运行期归属＝该算子被摆放时
 *   指定的那一方（`ConsoleUnit.side`）——被 9.14f 夺取后翻面即改这一项。本函数只做搬运，不猜归属。
 *
 * 15.2 的**简易机场**在本作单位库里没有独立算子（它由 15.2A 的工程作业修建），故本函数不产出
 * `isAirstrip`；需要时由调用方按「本局已修建的简易机场格」显式覆盖（对象展开即可）。
 */
export function toAirBaseView(unit: ConsoleUnit): AirBaseView {
  return {
    id: unit.instanceId,
    hex: unit.hex,
    // ★ 归属方＝该空军基地算子当前的归属（摆放时按己方、被夺取后翻面）
    side: unit.side,
    level: unit.noncombatLevel,
  }
}

/* ────────────────────────────── C9 铁路补给：13.3c / 12.7a-B/C ────────────────────────────── */

/**
 * 铁路邻接索引（13.3a）：**唯一实现**在引擎 `rail.ts#createRailGraph`，本处只做一次性缓存
 *
 * 修前这里自建了一份「筛 `rail === true` 再连边」的表，与 `createRailFacts` 内部那份并存——
 * 同一条「哪格有铁路、谁与谁以铁路相接」的规则抄了两遍。
 */
let railAdjacency: ReturnType<typeof createRailGraph> | null = null

export function railGraph(): ReturnType<typeof createRailGraph> {
  railAdjacency ??= createRailGraph(mapLayers)
  return railAdjacency
}

/** 该格是否有铁路格边（13.3a：至少一条格边有轨即为铁路格） */
export function isRailHexAt(hex: HexRef): boolean {
  return railGraph().isRailHex(hex)
}

/** 与 `hex` 有铁路格边相连的邻格（13.3a） */
export function railNeighborHexes(hex: HexRef): HexRef[] {
  return [...railGraph().railNeighbors(hex)]
}

/** 铁路邻接来源（`engine/rules/rail.ts#convertedRailRun` 的静态图层注入点） */
export const railNeighborSource: RailNeighborSource = { railNeighbors: railNeighborHexes }

/* ────────────────────── 专规 4.1c：两条早期换轨走廊 ────────────────────── */

/** 专规 4.1c 的两条走廊：单位记录 id →（入口字母, 目标城市） */
export const EARLY_RAIL_ROUTES = [
  { unitId: 'ax-engineer-ge-i-2-rr-bn', entry: 'H', city: 'Mogilev' },
  { unitId: 'ax-engineer-ge-ii-2-rr-bn', entry: 'J', city: 'Orsha' },
] as const

let earlyRailCorridorCache: readonly EarlyRailCorridor[] | null = null

/** 城市名 → 格（`mapLayers.hexes` 的 `city.name`；找不到返回 null） */
export function cityHexByName(name: string): HexRef | null {
  for (const record of mapLayers.hexes) {
    const city = (record as { city?: { name?: string } }).city
    if (city?.name === name) return { col: record.col, row: record.row }
  }
  return null
}

/**
 * 专规 4.1c（可选）：两条早期换轨走廊 —— `Entry H → Mogilev`、`Entry J → Orsha`
 *
 * 原文（errata）：两个轴心 RR Repair「改为在 Any hexes in 01.xx row 入场，并受早期路线限制——
 * 一支必须沿铁路赶到 Entry H 并把该线从地图边缘换轨到 Mogilev，另一支……到 Orsha；
 * 抵达后才按该规则正常行动」。
 *
 * 走廊复用引擎 `convertedRailRun`（与专规 1.2 的初设换轨同源）在铁路邻接图上取**唯一最短路**：
 * 断线或多条等长路径时不猜——`unresolved` 写明原因，调用方据此**不做限制**。
 */
export function earlyRailCorridors(): readonly EarlyRailCorridor[] {
  if (earlyRailCorridorCache !== null) return earlyRailCorridorCache
  earlyRailCorridorCache = EARLY_RAIL_ROUTES.map((route) => {
    const objective = cityHexByName(route.city)
    const label = `Entry ${route.entry} → ${route.city}`
    if (objective === null)
      return {
        unitId: route.unitId,
        label,
        objectiveHexKey: null,
        hexKeys: [],
        unresolved: `地图上找不到 ${route.city} 的城市格`,
      }
    for (const from of mapConfig.entryHexes?.[route.entry] ?? []) {
      const run = convertedRailRun(railNeighborSource, { from, to: objective })
      if (run.ok)
        return {
          unitId: route.unitId,
          label,
          objectiveHexKey: hexLabel(objective),
          hexKeys: run.data.hexes.map((hex) => hexLabel(hex)),
          unresolved: null,
        }
    }
    return {
      unitId: route.unitId,
      label,
      objectiveHexKey: hexLabel(objective),
      hexKeys: [],
      unresolved: `铁路走廊不能从 Entry ${route.entry} 唯一解到 ${route.city}`,
    }
  })
  return earlyRailCorridorCache
}

/**
 * 专规 4.1c：「Any hexes in 01.xx row」＝地图**列 01** 的全部格（入口 H–K 都在 col 1）
 *
 * 按行号升序，供到达卡把这两个 RR 单位的入场区从「西边缘任意格」换成这一列。
 */
export function columnOneHexes(): HexRef[] {
  return mapLayers.hexes
    .filter((record) => record.col === 1)
    .map((record) => ({ col: record.col, row: record.row }))
    .sort((a, b) => a.row - b.row)
}

/**
 * 专规 1.2 剧本页的换轨走线原文 → 两个端点
 *
 * 原文形如 `'01.03 to 2.02'`（「列.行」，行可补零也可不补；大小写与多余空白容忍）。
 * 解析不出来即返回 `null`——由调用方决定报错还是跳过，**不猜**。
 */
export function parseConvertedRailRun(text: string): { from: HexRef; to: HexRef } | null {
  const parts = text.split(/\s+to\s+/i)
  if (parts.length !== 2) return null
  const endpoints = parts.map((part) => /^(\d{1,2})\.(\d{1,2})$/.exec(part.trim()))
  if (endpoints.some((match) => match === null)) return null
  const [from, to] = endpoints.map((match) => ({
    col: Number(match![1]),
    row: Number(match![2]),
  }))
  return { from: from!, to: to! }
}

/**
 * 构造铁路补给事实（13.3c / 12.7a-B/C）——判定与界面共用
 *
 * 输入分工（「不得无中生有」）：
 *   - **sources**（12.6a①）：边缘铁路格 / 专规补给源格 —— 来自专规与剧本，由玩家声明；
 *   - **extenders**（12.7）：摆上来的延补队算子（距离取印值 MA，12.7b）；
 *   - **enemyOccupies**（阻断②）：该格是否有敌方单位 —— 铁路没有归属/控制/占领，
 *     故不再有 `controlByHex`；「同格卸货城镇被敌占」也用这一项判（阻断③）；
 *   - **zocAt**（13.3c③）：**未被抵消**的敌方 ZOC —— 调用方须按 4.5b 抵消后给出；
 *   - **railGaugeUsable**（13.3f／专规 1.2）：该格轨距是否为本方可用 —— 缺省**全部不可用**
 *     （宁可少给：轨距账本未接线时不得凭空放行，否则整条宽轨网都会白送给轴方）；
 *   - **railEdgeUsable**（13.3f）：**逐边**判本方能否通过 —— 缺省**全部不可用**（同上）。
 */
export function createRailSupplyFacts(input: {
  sources: readonly { hex: HexRef; side: Side }[]
  extenders: readonly ExtenderView[]
  /** 阻断②/③：该格是否被敌方单位占据 */
  enemyOccupies: (hex: HexRef, side: Side) => boolean
  zocAt?: (hex: HexRef, side: Side) => boolean
  /**
   * 13.3f／专规 1.2：该铁路格的轨距是否为本方可用
   *
   * 缺省 `() => false`（**宁少勿多**）：本字段缺失意味着调用方没有轨距账本，
   * 此时若默认放行，苏方的宽轨网就会被轴方按「可用」消费掉。
   */
  railGaugeUsable?: (hex: HexRef, side: Side) => boolean
  /**
   * 13.3f：本方能否沿 `from`–`to` 这条**铁路格边**通过（逐边查 gauge）
   *
   * 缺省 `() => false`（**宁少勿多**）：与 `railGaugeUsable` 同一条规则，
   * 但判的是**边**而不是格（一条边两端轨距不一致时本方不得通过）。
   */
  railEdgeUsable?: (from: HexRef, to: HexRef, side: Side) => boolean
  /**
   * 13.3c①后半：该格是否有港口或本方具工程能力的指挥部（13.8a）
   *
   * 缺省视为无（**宁少勿多**）：不注入即意味着该类格永久不可卸货。
   * 工程 HQ 一侧由 store 用 `engineerCapableHqAt` 注入（同格 ∧ 本方 ∧ 工程模式 13.8a ∧ 指挥部）。
   * ★ 港口一侧恒 false 属**预期**：本作无港口地形与港口专规（用户裁定 2026-11-05），非遗漏。
   */
  hasPortOrEngineerHqAt?: (hex: HexRef, side: Side) => boolean
  /**
   * 12.7b：延补队回连距离的**唯一实现**来源
   *
   * `rail-supply` 不得自持"格数 ≤ rangeMp"那套口径——本字段把 trace-supply 的
   * `extenderConnectsBack`（MP 沿补给路径、含 12.7g「相邻即可」）注入进去，
   * 使 12.7b 在整仓只有一条实现。
   */
  traceFacts: TraceSupplyFacts
}): RailSupplyFacts {
  return {
    terrainsPresentAt: (hex) => hexRecordAt(hex)?.terrainsPresent ?? [],
    enemyOccupies: (hex, side) => input.enemyOccupies(hex, side),
    isRailHex: (hex) => isRailHexAt(hex),
    railNeighbors: (hex) => railNeighborHexes(hex),
    railEdgeUsable: (from, to, side) => input.railEdgeUsable?.(from, to, side) ?? false,
    hasPortOrEngineerHqAt: (hex, side) => input.hasPortOrEngineerHqAt?.(hex, side) ?? false,
    inUnnegatedEnemyZoc: (hex, side) => input.zocAt?.(hex, side) ?? false,
    railGaugeUsable: (hex, side) => input.railGaugeUsable?.(hex, side) ?? false,
    baseSourceHexes: (side) =>
      input.sources.filter((source) => source.side === side).map((source) => source.hex),
    extenderLinks: (side) =>
      input.extenders
        .filter((extender) => extender.side === side)
        .map((extender) => ({
          hex: extender.hex,
          rangeMp: extender.rangeMp,
          mobility: extender.mobility,
        })),
    extenderConnectsBack: ({ extenderHex, hex, side, mobility, rangeMp }) =>
      extenderConnectsBack(input.traceFacts, {
        extenderHex,
        hex,
        side,
        mobility,
        rangeMp,
      }),
  }
}

/* ────────────────────────────── 打一仗（9.0） ────────────────────────────── */

/** 参与单位中最高行动值（9.6 由玩家指定其一；操作台默认取最高） */
export function bestAr(units: readonly ConsoleUnit[]): number {
  return units.reduce((best, unit) => Math.max(best, unit.raw.ar), 0)
}

/**
 * 该格环形工事等级（16.0 / 9.9）
 *
 * 环形工事是格内设施（4.8：一格至多 1 个），其等级由 CRT 修正骰「− 守方工事等级」体现。
 */
export function hedgehogLevelAt(units: readonly ConsoleUnit[], hex: HexRef): number {
  let level = 0
  for (const unit of units) {
    if (unit.hex.col !== hex.col || unit.hex.row !== hex.row) continue
    if (unit.noncombatKind === 'hedgehog') level = Math.max(level, unit.noncombatLevel)
  }
  return level
}

/**
 * 打一仗：掷 2d6 → 按 9.3b 取列位、9.4d 修军力 → 查 9.9 战斗表
 *
 * 随机数一律走引擎 RNG（B2：种子入存档、可复算），**不碰 Math.random**。
 *
 * ★ 这是「一键查表」的便捷入口（供 U0 快速看战果）；**完整的 9.2 九步流程**（补给 → 行动值 →
 *   逐堆叠地形 → 奇袭 → 结果 → 选项 → 撤退 → 推进）在 `engine/rules/combat-interaction.ts`，
 *   C6 的战斗面板走那条路径。两条路径共用 `resolveCombat` 的取列与查表，故不会口径漂移。
 */
export function resolveBattle(input: BattleInput): BattleOutcome {
  if (input.attackers.length === 0 || input.defenders.length === 0)
    return { ok: false, reason: '攻守双方都必须至少有一个单位' }
  if (input.attackers.some((unit) => !canAttackAfterAirTransport(unit.airTransportThisPhase)))
    return { ok: false, reason: '14.9d：本阶段空运时未释放预备的单位不能攻击' }

  const defenderHex = input.defenders[0]!.hex
  const terrainsPresent = terrainsAt(defenderHex)
  const terrain = resolveCombatTerrain({
    terrainsPresent,
    // 9.3b：格内印有城市/村庄符号即按城市格计入候选，否则视为溢出而忽略
    cityHex: isCityHex(defenderHex),
    chosen: input.chosenTerrain,
  })
  if (terrain.ok === false)
    return { ok: false, reason: `地形不能作为防御地形：${input.chosenTerrain}` }

  // 9.4d：地形倍率修正攻方军力（按攻方部队类别逐单位乘）
  const multipliers = input.attackers.map(
    (unit) => terrain.attackerMultipliers[combatClassOf(unit)] ?? 1,
  )
  const attackerStrength = input.attackers.reduce(
    (sum, unit, index) => sum + unit.raw.attack * multipliers[index]!,
    0,
  )
  const defenderStrength = input.defenders.reduce((sum, unit) => sum + unit.raw.attack, 0)

  const draw: RngDraw<{ count: number; faces: number[]; total: number }> = roll2d6(input.rng)
  // 9.6：行动值由双方各自指定参战单位；调用方未指定时退回「取最高」供默认展示
  const attackerAR = input.attackerAr ?? bestAr(input.attackers)
  const defenderAR = input.defenderAr ?? bestAr(input.defenders)

  const rule = resolveCombat({
    die: draw.value.total,
    attackerAR,
    defenderAR,
    hedgehogLevel: input.hedgehogLevel ?? 0,
    terrainLine: terrain.combatLine,
    attackerA: attackerStrength,
    defenderA: defenderStrength,
  })

  return {
    ok: true,
    rng: draw.rng,
    report: {
      rule,
      dice: draw.value,
      attackerStrength,
      defenderStrength,
      multipliers,
      terrain: terrain.terrain,
      terrainLine: terrain.combatLine,
      attackerAR,
      defenderAR,
      hedgehogLevel: input.hedgehogLevel ?? 0,
    },
  }
}

/**
 * 地图格记录索引（`mapLayers.hexes` 是**静态产物**，逐格 `find` 每次 O(n)）
 *
 * 建一次 `Map` 供全仓 O(1) 读取；命中结果与 `mapLayers.hexes.find(...)` 逐字等价。
 */
export const hexRecordById = new Map<number, (typeof mapLayers)['hexes'][number]>()
for (const record of mapLayers.hexes) hexRecordById.set(record.col * 128 + record.row, record)

/** 取该格的地图记录（无记录 ⇒ undefined） */
export function hexRecordAt(hex: HexRef): (typeof mapLayers)['hexes'][number] | undefined {
  return hexRecordById.get(hex.col * 128 + hex.row)
}

/** 某格格内地形（取自地图产物；无记录时为空数组） */
export function terrainsAt(hex: HexRef): readonly string[] {
  return hexRecordAt(hex)?.terrainsPresent ?? []
}

/** 该格是否为城市/村庄格（9.3b：非城市格的城/村符号视为溢出而忽略） */
export function isCityHex(hex: HexRef): boolean {
  return terrainsAt(hex).some((name) => name.includes('City') || name === 'Village')
}

/** 防御地形候选（9.3b：河/湖/路/铁是格边地形，永不进候选） */
export function defenseTerrainChoices(hex: HexRef): string[] {
  return combatTerrainCandidates({
    terrainsPresent: terrainsAt(hex),
    cityHex: isCityHex(hex),
  })
}

/**
 * 该格默认防御地形（9.3b）
 *
 * 9.3b 规定地形由**防御方**从候选集中选；操作台给一个「对防御方最有利」的初始值
 * （问引擎的 bestCombatTerrainForDefender，**不用 6.2d 的移动取费口径**），玩家可在界面上改。
 */
export function defaultDefenseTerrain(hex: HexRef): string {
  const input = { terrainsPresent: terrainsAt(hex), cityHex: isCityHex(hex) }
  return bestCombatTerrainForDefender(input) ?? combatTerrainCandidates(input)[0] ?? ''
}

/** 地图尺寸（供视口与缩放滑杆显示） */
export const MAP_META = {
  bounds: mapConfig.bounds,
  entryLetters: Object.keys(mapConfig.entryHexes ?? {}),
  victoryLocations: mapConfig.victoryLocations,
} as const

/* ────────────────────────────── 回合轨（2.2） ────────────────────────────── */

/**
 * 回合轨：turn → ISO 日期
 *
 * ★ 唯一来源是工程数据 markers.json 的 turnTrack（半周日号，1–19）。**不可自行按固定天数推算**：
 *   日号 `1-5-8-12-15-19-22-26-29` **每月重复**（回合1=07-08、2=07-12、3=07-15、4=07-19、
 *   5=07-22、8=**08-01**、17=**09-01**、19=09-08，游戏自 8 Jul 起、至 8 Sep 止），
 *   而日期是专规闸门的唯一输入（专规 2.3e 苏军 08-01 起可战略模式；专规 1.2 铁路容量 07-19 提升）。
 */
export const TURN_TRACK: readonly { turn: number; date: string }[] = markers.turnTrack

/* ────────────────────────────── 面板选图（B13） ────────────────────────────── */

/**
 * 算子 → 算子图 URL（**面板侧**选图的唯一入口）
 *
 * 与地图的 `token-layer` 走**同一条**选图实现（`token-images#tokenImageUrl`）：
 * SP 按当前点数、空军基地按当前等级、编内卡车按装载面、其余按朝向那一面。
 * 为什么要有这一层：地图那边从 `UnitToken` 选图，而面板手上是 `ConsoleUnit`——
 * 两边各拼一次文件名迟早会漂移（选错面正是最容易出的那种错）。
 *
 * 取不到图（记录里没有图档名）返回 null：调用方退回"只写名字"，不臆造文件名。
 */
export function counterImageUrlOf(unit: ConsoleUnit | ConsoleAirUnit): string | null {
  return tokenImageUrl({
    side: unit.side,
    face: orientationFaceOf(unit),
    images: unit.images ?? null,
    noncombatKind: 'noncombatKind' in unit ? (unit.noncombatKind ?? null) : null,
    spPoints: 'noncombatSp' in unit ? (unit.noncombatSp ?? null) : null,
    noncombatLevel: 'noncombatLevel' in unit ? (unit.noncombatLevel ?? null) : null,
    loadedSpT: 'loadedSpT' in unit ? (unit.loadedSpT ?? null) : null,
  })
}

/** 地面算子的当前朝向（5.4a：图随朝向那一面）；飞机与其它无朝向的恒取正面 */
export function orientationFaceOf(unit: ConsoleUnit | ConsoleAirUnit): 'combat' | 'move' {
  return 'mode' in unit && unit.mode.orientation === 'move' ? 'move' : 'combat'
}

/**
 * **SP 账本条目** → 算子图 URL（B14：补给站也是"选一枚算子"的位置）
 *
 * 补给站在操作台里是**账本条目**（`SpDump`），没有实例、也没有单位库记录，
 * 但 12.1a 的拆并本来就是"多枚等额 SP 算子"的抽象 ⇒ 图上就用**当前点数的 SP 算子图**
 * （点数不同图不同，与地图上的 SP 算子同口径）。结构化入参，免得为此把 `SpDump` 搬进本模块。
 */
export function spDumpImageUrlOf(dump: { side: Side; sp: number; t?: number }): string | null {
  // 与地图令牌同口径（`spDumpTokens`）：有整 SP 用补给面 F；只剩 T 用运输面 B（12.1a：1 SP = 4 T）。
  const hasSp = dump.sp > 0
  const points = hasSp ? dump.sp : (dump.t ?? 0)
  return tokenImageUrl({
    side: dump.side,
    face: hasSp ? 'combat' : 'move',
    noncombatKind: 'sp',
    spPoints: points,
  })
}

/**
 * **机型库记录** → 算子图 URL（B14：空军面板的「摆放飞机」手上是**库记录**、不是实例）
 *
 * 与 `counterImageUrlOf` 走同一条 `tokenImageUrl`（面板侧选图的唯一入口仍是它）：
 * 飞机没有朝向（恒取正面）、也没有 SP/基地等级这类「图随当前数值走」的属性，
 * 故只透传 `side` 与 `images` 两项。`side` 由调用方给——记录视图的字段可缺省，
 * 而选图必须知道去哪个图档目录取文件（`axis` / `soviet`）。
 */
export function aircraftRecordImageUrlOf(record: AircraftRecordView, side: Side): string | null {
  return tokenImageUrl({ side, face: 'combat', images: record.images ?? null })
}

/**
 * 第 n 回合的日期（越界时收敛到轨内首/末回合）
 *
 * ★ 口径唯一（M2①）：**回合 → 日期的映射只有引擎 `turn-driver.ts#turnDate` 一处实现**，
 *   本函数只额外做「越界夹取」（操作台的回合号可由界面随手拨动，夹取比抛错更合用），
 *   然后把映射本身交给引擎。此前这里另有一份 `TURN_TRACK.find(...)`，与引擎那份并存 ——
 *   两处都读同一份 `markers.turnTrack`，但**越界行为相反**（本处夹取、引擎抛错），
 *   而日期是专规闸门（专规 1.2 铁路容量、专规 2.3e 战略模式）的**唯一输入**，不得有两套。
 */
export function turnDateOf(turn: number): string {
  const first = TURN_TRACK[0]
  const last = TURN_TRACK[TURN_TRACK.length - 1]
  if (first === undefined || last === undefined) return ''
  const clamped = Math.min(last.turn, Math.max(first.turn, Math.trunc(turn)))
  return turnDate(clamped)
}

/* ────────────────────────────── 阶段闸门（B7：动作族 × 环节） ────────────────────────────── */

/**
 * **算子在本环节是否参与**（B7；§4.1.7）
 *
 * 这是**第一层**资格（能不能被拾起）。刻意做**粗**且**可读**：
 *   · 第二层＝具体动作的闸门（B8 给每个动作补 `requirePhase`，按 `ActionKey` 判）；
 *   · 第三层＝引擎既有的细判（`canOverrun` / `canBreakout` / `checkLegality` … 在动作真正执行时判）。
 * 粗判必须**保守**（绝不放行明显不该点的东西），但不必**完备**——故每一处都用引擎已有的谓词
 * （`canMoveInPhase` / `canReleaseReserve` / `isMobileUnit` / `canEngineer` …）拼装，不另立判据。
 */
export function participatesIn(query: ParticipationQuery): ParticipationVerdict {
  const { unit, phase, segment, activeSide } = query
  const friendly = unit.side === activeSide

  // 2.2 / 2.3：判定与清理环节没有可动的算子
  if (phase === 'preTurn' || phase === 'cleanUp' || phase === 'turnEnd') {
    return cannotParticipate(
      '2.2',
      '本环节没有可动的算子（天气 / 先手判定 / 清理都是引擎自动结算）',
    )
  }

  // 专规 2.4：被锁定的师一概不能动（也不能拆出 breakdown）
  if (unit.locked) return cannotParticipate('专规 2.4', '该师处于 Slow Mobilization 锁定状态')

  // 14.9d：界面和正式动作读取同一份阶段运输义务，不能在进击后续环节重新取得攻击资格。
  if (
    ['reaction.barrage', 'exploitation.barrage', 'exploitation.combat'].includes(segment) &&
    !canAttackAfterAirTransport(unit.airTransportThisPhase)
  )
    return cannotParticipate('14.9d', '本阶段空运时未释放预备，该单位不能攻击或轰炸')
  if (
    unit.airTransportThisPhase != null &&
    ['movement.modeAndMovement', 'reaction.movement', 'exploitation.movement'].includes(segment) &&
    availableMa(toMoveUnitView(unit), phase as MovementSegmentPhase) <= 0
  )
    return cannotParticipate('14.9d / 4.7d', '该单位本阶段运输后没有地面移动额度')

  switch (segment) {
    /* ── A 飞机整备：只点基地与飞机，**地面单位一律不可点**（备忘 #4 的原话） ── */
    case 'aircraftRefit.refit':
      return unit.noncombatKind === 'air_base'
        ? { ok: true, rule: '15.1' }
        : cannotParticipate('15.1', '整备段只点空军基地（与基地内的飞机）；地面单位本环节不参与')

    /* ── B 增援：本环节的对象是"待入场的条目"，故图上算子不可点 ──
     *    v7.1 第二段：宿主环（掷骰与统一放置）与段内其余环节同样不以图上算子为对象 */
    case 'reinforcement.replRoll':
    case 'reinforcement.randomEvent':
    case 'reinforcement.supplyTrain':
    case 'reinforcement.variableExit':
    case 'reinforcement.arrival':
    case 'reinforcement.rebuild':
    case 'reinforcement.absorbBreakdown':
    case 'reinforcement.specialRepl':
    case 'reinforcement.frontalReserves':
    case 'reinforcement.slowMobilization':
      return cannotParticipate('13.6', '增援段的对象是待入场条目与盒内算子，图上算子本环节不参与')

    /* ── C 移动 · 突围（12.8e：只有**无追溯补给**的战斗单位可尝试） ── */
    case 'movement.breakout':
      if (!friendly) return cannotParticipate('6.0', '突围只能由当前阶段玩家的单位尝试')
      if (unit.hasTraceSupply)
        return cannotParticipate('12.8e', '该单位有追溯补给，无从突围（12.8e 只对断补单位）')
      if (!unit.isCombat) return cannotParticipate('12.8e', '非战斗单位不能突围')
      return { ok: true, rule: '12.8e' }

    /* ── C 移动 · 模式与移动（6.0 / 5.4a / 13.x / 16.0 / 20.0a） ── */
    case 'movement.modeAndMovement': {
      const verdict = canMoveInPhase({ state: unit.mode, side: unit.side, activeSide }, 'movement')
      if (!verdict.ok) return cannotParticipate(verdict.rule, verdict.reason)
      if (!isMobileUnit(modeProfileOf(unit)))
        return cannotParticipate('6.1b', '该算子没有 MA（设施类不可移动）')
      if (unit.movementEnded) return cannotParticipate('6.1', '该单位本轮移动已结束')
      return { ok: true, rule: '6.0' }
    }

    /* ── C 移动 · 轰炸（SOP 原文：air only，本作无海军）⇒ 地面算子不参与 ── */
    case 'movement.barrage':
      return cannotParticipate('10.0', '移动段的轰炸限空中（SOP 原文），地面算子不参与')

    /* ── D 补给 · 第一环：恢复部队储备（12.10e） ── */
    case 'supply.recovery':
      /*
       * 12.10e：恢复的**对象**是带 low/exhausted 标志的单位，但本环同时承担 12.10e-B 的
       * 直接拖取 / 指挥部投递（SP 可能由 HQ 投给那些单位）⇒ 参与集合**不**收窄到"只有低/耗尽单位"
       * 之外的判据（谁低谁耗尽由计划与落盘点名，界面只负责让人点得到它们与投入 SP 的指挥部）。
       */
      if (!friendly) return cannotParticipate('12.10e', '只能为本方单位恢复部队储备')
      return { ok: true, rule: '12.10e' }

    /* ── D 补给 · 第二环：补给检定（12.6 判定 → 12.6c/d 处置 → 12.8 损耗） ── */
    case 'supply.check': {
      if (!friendly) return cannotParticipate('12.6', '只能对本方单位做补给检定')
      /*
       * 12.6 要求**每个**战斗单位都检一遍（不是只有断补的才检）；12.8 的损耗只落在断补堆叠上，
       * 但那一步的名单由 `oosAttritionDuty` 这类计划给出，不在"谁能点"这一层收窄。
       */
      return { ok: true, rule: '12.6' }
    }

    /* ── E 反应 · 反应移动（6.3a：非行动方；7.0a：已释放预备） ── */
    case 'reaction.movement': {
      const verdict = canMoveInPhase({ state: unit.mode, side: unit.side, activeSide }, 'reaction')
      if (!verdict.ok) return cannotParticipate(verdict.rule, verdict.reason)
      if (!isMobileUnit(modeProfileOf(unit)))
        return cannotParticipate('6.1b', '该算子没有 MA（设施类不可移动）')
      if (unit.movementEnded) return cannotParticipate('6.1', '该单位本轮移动已结束')
      return { ok: true, rule: '7.0a' }
    }
    /* ── E 反应 · 反应轰炸（非行动方的炮兵 / 空中） ── */
    case 'reaction.barrage':
      if (friendly) return cannotParticipate('6.3a', '反应段由非阶段玩家行动')
      if (!hasBarrageFactor(unit)) return cannotParticipate('10.0', '该单位没有轰炸值')
      // 2.2 反应·射击：地面射击只认「释放预备模式的地面单位」
      if (unit.mode.releasedFromReserve !== true)
        return cannotParticipate('7.0a', '反应段的地面射击须先释放预备（2.2 / 7.0a）')
      return { ok: true, rule: '10.0' }

    /* ── F 战斗 · 炮击环节（SOP 原文：artillery only） ── */
    case 'combat.barrage':
      if (!friendly) return cannotParticipate('9.0', '战斗段由当前阶段玩家行动')
      if (!hasBarrageFactor(unit)) return cannotParticipate('10.0', '炮击环节只点有轰炸值的炮兵')
      return { ok: true, rule: '10.0' }

    /* ── F 战斗 · 战斗环节（9.1e：可攻击 + 印刷战斗值；9.1c：本环节未攻击过） ── */
    case 'combat.combat':
      if (!friendly) return cannotParticipate('9.1b', '敌方算子只读（4.9a）')
      if (query.attackedUnitIds?.includes(unit.instanceId) === true)
        return cannotParticipate('9.1c', '该单位在本战斗环节已攻击过（一个单位只能攻击一次）')
      if (!canBeAttacker(unit))
        return cannotParticipate('9.1b', '该单位不可进攻（attackCapable 为否，或印刷攻击值为 0）')
      return { ok: true, rule: '9.1b' }

    /* ── G 进击（11.0a：进击标记单位或已释放预备） ── */
    case 'exploitation.movement': {
      const verdict = canMoveInPhase(
        { state: unit.mode, side: unit.side, activeSide },
        'exploitation',
      )
      if (!verdict.ok) return cannotParticipate(verdict.rule, verdict.reason)
      if (!isMobileUnit(modeProfileOf(unit)))
        return cannotParticipate('6.1b', '该算子没有 MA（设施类不可移动）')
      if (unit.movementEnded) return cannotParticipate('6.1', '该单位本轮移动已结束')
      return { ok: true, rule: '11.0a' }
    }
    case 'exploitation.barrage':
      if (!friendly) return cannotParticipate('11.0', '进击段由当前阶段玩家行动')
      if (!hasBarrageFactor(unit)) return cannotParticipate('10.0', '该单位没有轰炸值')
      // 2.2 进击·射击：地面射击只认「释放预备模式的火炮单位」
      if (unit.mode.releasedFromReserve !== true)
        return cannotParticipate('11.0a', '进击段的地面射击只认已释放的预备火炮（2.2 / 11.0a）')
      return { ok: true, rule: '10.0' }
    case 'exploitation.combat':
      if (!friendly) return cannotParticipate('11.0', '进击段由当前阶段玩家行动')
      // 11.0a：本阶段可以战斗的地面单位只有进击模式单位与从预备模式中释放的单位
      if (!unit.mode.exploit && unit.mode.releasedFromReserve !== true)
        return cannotParticipate('11.0a', '进击段只有进击模式单位或已释放的预备可以战斗')
      if (query.attackedUnitIds?.includes(unit.instanceId) === true)
        return cannotParticipate('9.1c', '该单位在本战斗环节已攻击过（一个单位只能攻击一次）')
      if (!canBeAttacker(unit))
        return cannotParticipate('11.0', '该单位不可进攻（attackCapable 为否，或印刷攻击值为 0）')
      return { ok: true, rule: '11.0' }

    default:
      // 未登记的环节＝本批没做判定：**明确拒绝**并指向环节表，不静默放行
      return cannotParticipate('B7', `未登记的环节 ${segment}：请在 sop-segments.ts 里登记后补判定`)
  }
}

/**
 * **释放预备**是否可做（5.7b；E 反应 / G 进击两段专用）
 *
 * 与 `participatesIn` 分开：释放是"把预备标记摘掉"这个**动作**的资格，不是"这枚算子能不能被拾起"。
 * 判据直接走引擎的 `canReleaseReserve`（5.7b-A/B 的 MA 倍率也由它给）。
 */
export function canReleaseReserveNow(
  unit: ConsoleUnit,
  phase: GamePhase,
  activeSide: Side,
): ParticipationVerdict {
  if (phase !== 'reaction' && phase !== 'exploitation') {
    return cannotParticipate('5.7b', '只有反应 / 进击阶段能释放预备')
  }
  const verdict = canReleaseReserve({
    state: unit.mode,
    side: unit.side,
    activeSide,
    phase,
  })
  if (!verdict.ok) return cannotParticipate(verdict.rule, verdict.reason)
  return { ok: true, rule: verdict.rule }
}

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * P2-1（2026-11-20）：从 `workbench.ts` 迁出的**共享类型**
 *
 * 动机：三个已切出的域切片（`workbench-core` / `workbench-gates` /
 * `workbench-barrage`）都要用下面这几个类型，而它们原先住在 facade 里 ⇒ 每个切片
 * 都留了一条 `import type … from './workbench'` 的**回边**（类型环）。类型在编译期
 * 擦除、运行时不炸，但代价是：
 *   · `tsc` 要顺着环再解析一遍 facade（B1 实测过一次 2,611 errors 的类型退化事故）；
 *   · 环里的类型一旦被 facade 的局部别名展开，`checker.typeToString` 会给出 5–15KB 的
 *     结构串（B1 生成 ports 时踩过，见解构 spec §6）。
 *
 * 放在 `workbench-model.ts` 是安全的：它只 import `@/data` / `@/engine/*` / `@/render`，
 * **不 import 任何 slice 或 facade**，所以这条边是单向的。
 * facade 仍以 `export type { … } from './workbench-model'` 原样转出，外部导入路径不变。
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** C9：本次空军交互的初始输入（数值一律由玩家填入，界面不代猜） */
export function createAirInputs(): AirInputs {
  return {
    flyingAllowed: true,
    weatherNormal: true,
    targetHexText: '',
    interceptDeclared: false,
    namedDefenderId: null,
    airCombatPicks: [],
    airCombatDice: null,
    interceptorId: null,
    interceptDie: null,
    interceptLossDie: null,
    flakDie: null,
    lossDie: null,
    targetHasHQ: false,
    printedFlakValue: 0,
    missionNote: '',
    refitCount: 1,
    refitAircraftIds: [],
    refitDumpId: null,
    transferToHexText: '',
    reductionUnitIds: [],
    returnHexText: {},
    returnToBox: {},
    cargoSpT: 0,
    cargoByAircraft: null,
    unloadOverLimitInactive: false,
    unloadCargoIds: null,
    cargoUnitIds: [],
    airdropPlannedTurn: 0,
    airdropScheduledTurn: 0,
    cargoDice: null,
    targetFriendlyAtPhaseStart: true,
    gliderLanding: false,
    optionalTerrainDrm: 0,
    enemyCombatUnitInTarget: false,
    baseCaptureByAdvance: false,
    baseCaptureDice: null,
  }
}
