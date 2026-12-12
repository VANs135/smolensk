/**
 * 战斗投影（C6）：9.2 九步流程的派生视图与就地动作，不含补给/到货等其它域。
 *
 * 解构二期 B1（`docs/specs/2026-12-01-workbench解构-二期/方案.md`）：
 * 这一整块（原 `workbench.ts` 2755–3712 行，44 个派生 + 少量纯动作）横跨战斗事实、
 * 攻守方视图、撤退计划与战斗补给投影，端口只能直接读 facade 内部状态。
 * 现在收成域工厂：facade 只按名解构，`return` 键与公开面一个不变。
 *
 * ★ 依赖一律传**引用或函数**，不传 `.value` 快照 —— 传值会让 Pinia 解包后失去响应性
 *   （同 `root-state.ts` 注释）。`battleTarget` / `combatInputs` 等状态对象仍归 facade 所有。
 */

import { computed, ref, type ComputedRef, type Ref } from 'vue'

import type { HexRef, Side } from '@/data'
import { sameHex } from '@/engine/hex-geometry'
import type { Derivation } from '@/engine/derivation'
import { combatDerivation, surpriseDerivation } from '@/engine/derivation-builders'
import { actingSideFor } from '@/engine/game-lifecycle'
import type { SpDump } from './supply-types'
import { battleArOf } from '@/engine/rules'
import {
  allocateBattleLosses,
  canJoinRetreat,
  nkvdArRequired,
  computeCombatSupplyCost,
  currentResolver,
  isEnemySafeEdgeHex,
  liveRetreatSides,
  lossesOf,
  needsRetreat,
  optionsOf,
  planRetreatDestinations,
  resolveRetreats,
  retreatingSideOf,
  stepChecklist,
  type BattleUnitView,
  type CombatStep,
  type CombatRole,
  type RetreatFacts,
  type OptionLadderStep,
  type OptionRetreatLadder,
  type OptionSplit,
  planOptionSplits,
} from '@/engine/rules'
import {
  createBattleFacts,
  createRetreatFacts,
  effectiveMobilityOf,
  hexLabel,
  hexsideTerrainNames,
  parseHexPath,
  toBattleUnitView,
  toNkvdDefenseView,
  type ConsoleUnit,
} from './workbench-model'
import type { CombatInteractionState } from '@/engine/rules'
import type { MoveContext } from '@/engine/rules'
import type { DiceRoll } from '@/engine/state-types'
import type { CombatInputs } from './engagement-inputs'
import type { BattleTarget } from './workbench-model'
import type { ConsolePhase } from './workbench-model'
import type { WorkbenchLogEntry } from './workbench-model'
import type { RetreatDestinationPlan } from '@/engine/rules'
import type { OptionLanding } from '@/engine/rules'
import { isNkvdBorderRegiment } from '@/engine/rules'

/**
 * W7 C16：**一名**需撤退单位的落点规划（9.12；地图优先交互）
 *
 * `destinations` 来自引擎 `planRetreatDestinations`（已在完整撤退距离上的合法落点），
 * `chosen` 是玩家当前已点选的落点（null＝未选）。
 */
export interface CombatRetreatUnitPlan {
  unitId: string
  label: string
  /** 起始格（撤退格号的起点） */
  from: HexRef
  /** 已选落点（null＝未选） */
  chosen: HexRef | null
  /** 该单位可选的落点（含路径、是否在敌方 ZOC 内、是否会被消灭） */
  destinations: RetreatDestinationPlan[]
  /**
   * 9.12 第三 bullet：排除 9.12f 不可通行格后**一个落点都没有**
   *
   * ⇒ 第 9 步不再要求点落点，确认后按「无合法落点 ⇒ 消灭」兜底（界面必须红字明示）。
   */
  noLanding?: boolean
  /**
   * 9.12d：本行是**加入撤退的跟随者**（未参战战斗单位 / 编内卡车），不是参战者
   *
   * 跟随者与参战者一样**各选各的落点**：9.12d 只规定「可以在它们所在格中加入撤退」，
   * 没有规定必须跟着哪一枚走；9.12c「双方玩家分别撤退自己的单位」⇒ 逐格方向由拥有者选。
   */
  tagalong?: boolean
}
/**
 * W7 C16 + 9.12d：已点选「加入撤退」的跟随者
 *
 * 9.12d 只说「可以在它们所在格中加入撤退」；9.12c 把撤退交给拥有者逐格执行，
 * 故跟随者的落点与路径同样由玩家选（本项只做名单与可用性展示，落点行见 `units`）。
 */
export interface CombatRetreatTagalongPlan {
  unitId: string
  label: string
  /** 该跟随者是否有合法撤退落点（无 ⇒ 不能加入，面板红字要求取消加入） */
  joinable: boolean
}
/**
 * W7 C16：**一方**的撤退落点规划（9.12c：双方各自撤自己的单位；攻方先、守方后）
 *
 * `safe` / `zoc` / `doomed` 是该方全部参与者落点的并集：界面据此在地图上分别渲染
 * 「安全撤退格」「有控制区影响的撤退格」（9.12e）与「选了会被消灭的落点」（9.12/9.12b）。
 */
export interface CombatRetreatSidePlan {
  side: CombatRole
  /** 9.12：该方需要的撤退格数（＝9.10a 选项里的撤退格数） */
  distance: number
  units: CombatRetreatUnitPlan[]
  /** 9.12d：已点选随该方撤退的跟随者 */
  tagalongs: CombatRetreatTagalongPlan[]
  /** 该方是否每个单位都已选好落点（齐了才允许确认撤退） */
  complete: boolean
  safe: HexRef[]
  zoc: HexRef[]
  /** 9.12 / 9.12b：选了会被消灭的落点（界面单独标注） */
  doomed: HexRef[]
}

/** 战斗投影的端口：全部为引用或稳定函数 */
export interface CombatModelDeps {
  units: Ref<ConsoleUnit[]>
  combatState: Ref<CombatInteractionState | null>
  combatInputs: Ref<CombatInputs>
  battleTarget: Ref<BattleTarget | null>
  combatAttackerIds: Ref<string[]>
  activeSide: ComputedRef<Side>
  phase: ComputedRef<ConsolePhase>
  turn: ComputedRef<number>
  bridgedHexes: ComputedRef<{ axis: HexRef[]; soviet: HexRef[] }>
  moveContext: ComputedRef<MoveContext>
  attackedUnitIdsThisPhase: Ref<string[]>
  attackedHexesThisPhase: Ref<string[]>
  combatSurpriseDie: Ref<number | null>
  combatSurpriseRoll: Ref<DiceRoll | null>
  combatShiftRoll: Ref<DiceRoll | null>
  combatDiceRoll: Ref<DiceRoll | null>
  nameOf: (unitId: string) => string
  pushLog: (
    kind: WorkbenchLogEntry['kind'],
    text: string,
    rule?: string,
    derivation?: Derivation,
  ) => void
  retreatResolutionInput: () => Parameters<typeof resolveRetreats>[1] | null
  deliverableDumpsFor: (
    side: Side,
    beneficiaries: readonly ConsoleUnit[],
    perUnit?: boolean,
  ) => SpDump[]
  combatBeneficiariesOf: (side: Side, attackerSide: Side) => ConsoleUnit[]
}

export function createCombatModelDomain(deps: CombatModelDeps) {
  const {
    units,
    combatState,
    combatInputs,
    battleTarget,
    combatAttackerIds,
    activeSide,
    phase,
    turn,
    bridgedHexes,
    moveContext,
    attackedUnitIdsThisPhase,
    attackedHexesThisPhase,
    combatSurpriseDie,
    combatSurpriseRoll,
    combatShiftRoll,
    combatDiceRoll,
    nameOf,
    pushLog,
    retreatResolutionInput,
    deliverableDumpsFor,
    combatBeneficiariesOf,
  } = deps

  const battleDefenders = computed<ConsoleUnit[]>(() => {
    const state = combatState.value
    const target = state === null ? battleTarget.value : null
    const ids = state?.composition.defenderIds ?? target?.defenderIds ?? []
    return ids
      .map((id) => units.value.find((unit) => unit.instanceId === id))
      .filter((unit): unit is ConsoleUnit => unit !== undefined)
  })

  /* ── C6 战斗交互：派生（一切结论来自引擎；此处只做视图整形） ── */

  /**
   * C6：参战攻方单位
   *
   * 未开始时＝玩家点选集合（9.1b 可取堆叠的一部分）；已开始时＝构成锁定后的名单
   * （9.5b 允许在付不出全额补给时**减少参战单位**，故以 `composition` 为准）。
   */
  const combatAttackers = computed<ConsoleUnit[]>(() => {
    const state = combatState.value
    const ids = state === null ? combatAttackerIds.value : state.composition.attackerIds
    return ids
      .map((id) => units.value.find((unit) => unit.instanceId === id))
      .filter((unit): unit is ConsoleUnit => unit !== undefined)
  })

  /** C6：防御方阵营（9.4e 的 AT 判定只取该方单位；攻方即当前方，故守方为其对手） */
  const combatDefenderSide = computed<Side>(() => {
    const first = battleDefenders.value[0]
    if (first !== undefined) return first.side
    return activeSide.value === 'axis' ? 'soviet' : 'axis'
  })

  /**
   * 6.3a / 7.0a：本阶段**行动方**
   *
   * 反应段由**非**阶段玩家行动（`activeSide` 仍是阶段玩家），其余段两者相同。
   * 突袭的「我方/敌方」取子、4.5a 的 ZOC 判定、推进的安全边缘格与 9.14 结算都必须用它，
   * 不能用 `activeSide`——否则反应段会把阶段玩家的守军滤掉（7.0b 的突袭走不通）。
   * 与 `segmentGateQuery.side` 同源（`actingSideFor` 是唯一实现）。
   */
  const actingSide = computed<Side>(
    () => actingSideFor({ phase: phase.value, activeSide: activeSide.value }) ?? activeSide.value,
  )

  /** C6：攻方/守方单位视图（引擎 `BattleUnitView`；随落盘自动刷新） */
  const combatAttackerViews = computed<BattleUnitView[]>(() =>
    combatAttackers.value.map((unit) => toBattleUnitView(unit, turn.value)),
  )
  const combatDefenderViews = computed<BattleUnitView[]>(() =>
    battleDefenders.value.map((unit) => toBattleUnitView(unit, turn.value)),
  )

  /** C6：战斗事实（9.1f/9.4b/9.4c/9.4e/9.9）——取自地图产物与单位库，不臆造 */
  const combatFacts = computed(() =>
    createBattleFacts({
      units: units.value,
      defenderSide: combatDefenderSide.value,
      // 13.8b：与 moveContext 用**同一份**架桥格（否则"能走过去"与"能打过去"会不一致）
      bridgedHexesBySide: bridgedHexes.value,
      /*
       * 9.1c：本战斗环节的攻击账本 ⇒ 引擎在 `beginCombat` 里拒"同一单位第二次攻击 / 同一格第二次被攻击"。
       * 账本是 store 事实（引擎不持状态），故在这里喂进去——**判据只有一处**，界面不另写一份。
       */
      attackedUnitIdsThisSegment: attackedUnitIdsThisPhase.value,
      attackedHexesThisSegment: attackedHexesThisPhase.value,
    }),
  )

  /** C6：9.2 九步清单（含本步已否；供界面按规则顺序提示） */
  const combatChecklist = computed(() =>
    combatState.value === null ? [] : stepChecklist(combatState.value),
  )

  /** C6：当前该由哪一方结算（9.10b：攻方先、守方后） */
  const combatResolver = computed<CombatRole | null>(() =>
    combatState.value === null ? null : currentResolver(combatState.value),
  )

  /** C6：本步所需的强制损失点数与选项点数（当前结算方） */
  const combatRequirement = computed<{
    side: CombatRole
    losses: number
    options: number
  } | null>(() => {
    const state = combatState.value
    if (state === null || state.dice === undefined) return null
    const side = currentResolver(state)
    return {
      side,
      losses: lossesOf(state.dice.result, side),
      options: optionsOf(state.dice.result, side),
    }
  })

  /**
   * C6：当前结算方的**规范损失分配**（9.11c）
   *
   * 9.11c 的两条限制（AR 单位先受第一点；每人各受一点后才有人受第二点）在给定各单位军力后
   * 唯一确定分布，故界面直接展示引擎给出的规范值（9.11a 的「拥有者选择」在此只剩确认）。
   *
   * 强制损失步与选项步共用：选项步按 `optionsOf` 取应付点数，并把**强制损失**作为
   * `priorLosses` 传入（AR 已受过第一点时不再重复；专规 2.3b 的 NKVD 只读回执也读这一份）。
   */
  const combatCanonicalLosses = computed<{ unitId: string; steps: number }[]>(() => {
    const state = combatState.value
    if (state === null || state.dice === undefined) return []
    const stage = state.resolution.stage
    const atLosses = stage === 'attackerLosses' || stage === 'defenderLosses'
    const atOptions = stage === 'attackerOptions' || stage === 'defenderOptions'
    if (!atLosses && !atOptions) return []
    const side = currentResolver(state)
    const views = side === 'attacker' ? combatAttackerViews.value : combatDefenderViews.value
    const arUnitId = side === 'attacker' ? state.ar?.attackerUnitId : state.ar?.defenderUnitId
    return allocateBattleLosses({
      required: atLosses ? lossesOf(state.dice.result, side) : optionsOf(state.dice.result, side),
      units: views.map((unit) => ({ id: unit.id, steps: unit.steps })),
      ...(arUnitId === undefined ? {} : { arUnitId }),
      ...(atOptions ? { priorLosses: state.resolution[side].forcedLosses ?? [] } : {}),
    }).allocation
  })

  /**
   * 9.11a（批 F 切片 2）：**能把"多受的那一点"改派给谁**（拥有者的选择权）
   *
   * 原文：「**在 9.11c 的限制范围内**，由**拥有者玩家**决定由哪个或哪些单位承受军力损失」；
   * 9.11c 的两条约束是"AR 单位先受第一点"与"各受一点之后才有人受第二点"。
   * ⇒ 当规范分配里**某单位受 2 点**而有**别的单位只受 1 点**时，把那一点**换一枚单位承受**
   *   （两枚互换点数）仍是合规分配 —— 这就是玩家可选的余地。
   * 候选＝「规范分配里点数＝最多者 − 1」的那些单位（互换后步数多重集不变）；没有这种单位时为空。
   */
  const combatLossSwapChoices = computed<{ unitId: string; label: string }[]>(() => {
    const canonical = combatCanonicalLosses.value
    if (canonical.length === 0) return []
    const max = Math.max(...canonical.map((item) => item.steps))
    if (max < 2) return []
    const extras = canonical.filter((item) => item.steps === max)
    // 多受者只有一枚时，"改成谁"＝点数＝max−1 的那些单位；多受者有多枚时，让玩家在多受者之间对调没有意义 ⇒ 仍给 max−1 的候选
    return canonical
      .filter((item) => item.steps === max - 1 && item.steps >= 1)
      .filter((item) => !extras.some((extra) => extra.unitId === item.unitId))
      .map((item) => ({ unitId: item.unitId, label: nameOf(item.unitId) }))
  })

  /**
   * 9.11a：把规范分配按"玩家指定的承受者"改派 —— 从**点数最多**的那一枚移一点给指定单位
   *
   * 只做"平移一点"（不改总量、不改多重集），故一定满足 9.11c 的两条约束；
   * 引擎侧仍会再校验一遍（`validateBattleLossAllocation`），界面不代它下结论。
   */
  function combatLossAllocationNow(): { unitId: string; steps: number }[] | undefined {
    const canonical = combatCanonicalLosses.value
    /*
     * 9.11a：调用方**直接给出整套分配**时优先用它（AI / 桥接端就是这条路）——
     * 例如"第一点归 AR 单位，其余丢给最弱的单位"。这里只做形状转换，
     * 9.11c 的两条约束与逐单位容量仍由引擎 `validateBattleLossAllocation` 校验。
     */
    const explicit = Object.entries(combatInputs.value.forcedLossAllocation ?? {})
    if (explicit.length > 0)
      return explicit
        .filter(([, steps]) => Number.isInteger(steps) && steps > 0)
        .map(([unitId, steps]) => ({ unitId, steps }))
    const chosen = combatInputs.value.lossTakerId
    if (chosen === null || canonical.length === 0) return undefined
    if (!combatLossSwapChoices.value.some((item) => item.unitId === chosen)) return undefined
    const max = Math.max(...canonical.map((item) => item.steps))
    const extra = canonical.find((item) => item.steps === max)
    if (extra === undefined) return undefined
    return canonical.map((item) => {
      if (item.unitId === extra.unitId) return { ...item, steps: item.steps - 1 }
      if (item.unitId === chosen) return { ...item, steps: item.steps + 1 }
      return { ...item }
    })
  }

  /** C6：CRT 结果摘要（9.9；可直接显示） */
  const combatSummary = computed(() => {
    const state = combatState.value
    if (state === null || state.dice === undefined) return null
    const result = state.dice.result
    return {
      die: state.dice.die,
      modifiedDice: state.dice.modifiedDice,
      raw: result.raw,
      terrainLine: state.odds?.terrain.combatLine ?? '',
      ratio: state.surprise?.finalColumnLabel ?? state.odds?.oddsLabel ?? '',
      surprise: state.surprise ?? null,
      attacker: {
        losses: lossesOf(result, 'attacker'),
        options: optionsOf(result, 'attacker'),
        exploit: result.attacker.exploitationAR,
        notation: result.attacker.notation,
        optionTaken: state.resolution.attacker.option ?? null,
      },
      defender: {
        losses: lossesOf(result, 'defender'),
        options: optionsOf(result, 'defender'),
        dg: result.defender.disorganized,
        notation: result.defender.notation,
        optionTaken: state.resolution.defender.option ?? null,
        ignorable: state.resolution.defender.optionIgnorable === true,
        ignored: state.resolution.defender.optionIgnored === true,
      },
    }
  })

  /**
   * C6：本次战斗的**结算复核过程**（W7 C11）
   *
   * 奇袭已判 ⇒ 给奇袭段；战斗骰已掷 ⇒ 给战斗段（含取列与查表）。
   * 逐项字段全部取自引擎已算出的结论（`state.ar` / `state.odds` / `state.surprise` / `state.dice`），
   * 骰面取自本 store 的真实掷骰记录 —— 界面据此展开复核，不重算任何规则。
   */
  const combatReview = computed<Derivation | null>(() => {
    const state = combatState.value
    if (state === null) return null

    if (state.dice !== undefined) {
      const ar = state.ar
      return combatDerivation({
        roll: combatDiceRoll.value,
        die: state.dice.die,
        attackerAr: ar?.attackerAr ?? 0,
        attackerArSource:
          ar === undefined
            ? '未指定'
            : ar.attackerUnitId === ''
              ? '攻方 AR 单位已被消灭（无领队，9.6）'
              : `攻方 AR 单位 ${nameOf(ar.attackerUnitId)}`,
        defenderAr: ar?.defenderAr ?? 0,
        defenderArSource:
          ar === undefined
            ? '未指定'
            : ar.defenderUnitId === ''
              ? '守方 AR 单位已被消灭（无领队，9.6）'
              : `守方 AR 单位 ${nameOf(ar.defenderUnitId)}`,
        hedgehogLevel: state.hedgehogLevel,
        modifiedDice: state.dice.modifiedDice,
        raw: state.dice.result.raw,
        terrainLine: state.dice.result.terrainLine,
        columnLabel: state.surprise?.finalColumnLabel ?? state.odds?.columnLabel ?? '',
        ...(state.odds === undefined ? {} : { oddsLabel: state.odds.oddsLabel }),
        ...(state.odds === undefined ? {} : { terrain: state.odds.terrain.defenderTerrain }),
        ...(state.odds === undefined
          ? {}
          : {
              attackerStrength: state.odds.attackerTotal,
              defenderStrength: state.odds.defenderTotal,
              attackerStrengthById: state.odds.attackerStrengthById.map((item) => ({
                unitId: item.unitId,
                strength: item.strength,
              })),
            }),
      })
    }

    if (state.surprise !== undefined) {
      return surpriseDerivation({
        roll: combatSurpriseRoll.value,
        die: combatSurpriseDie.value ?? 0,
        arDifferential: state.ar?.drm ?? 0,
        defenderInHedgehog: state.defenderInHedgehog,
        side: state.surprise.side,
        shiftRoll: combatShiftRoll.value,
        shift: state.surprise.shift,
      })
    }

    return null
  })

  /** 9.6a：AR 候选/默认值统一用**有效** AR（DG −1、战略 0），与引擎 `battleArOf` 同源 */
  function effectiveArOf(unit: ConsoleUnit): number {
    return battleArOf({ ar: unit.raw.ar, dg: unit.mode.dg, mode: unit.mode.mode })
  }

  /** C6：攻方/守方的 AR 候选（9.6：每方只能选一个参战单位） */
  const combatAttackerArOptions = computed(() =>
    combatAttackers.value.map((unit) => ({
      id: unit.instanceId,
      label: `${unit.name}（AR${effectiveArOf(unit)}）`,
    })),
  )
  const combatDefenderArOptions = computed(() =>
    battleDefenders.value.map((unit) => ({
      id: unit.instanceId,
      label: `${unit.name}（AR${effectiveArOf(unit)}）`,
    })),
  )

  /**
   * 专规 2.3b：守方堆叠内是否有 **NKVD 边防团**（有则行动值单位必须由它担任）
   *
   * 取引擎的 `nkvdArRequired`（判据即 专规 2.3b 的强制候选集）；并据此把**候选表收窄到那几个单位**——
   * 界面上于是根本选不出违规的行动值单位（权威否决仍是引擎的 `checkDefenderArChoice`）。
   */
  const nkvdArRequiredNow = computed<boolean>(() =>
    nkvdArRequired(combatNkvdDefenders.value.map(toNkvdDefenseView)),
  )

  /** 专规 2.3b：守方**可选的**行动值单位（被迫时只剩 NKVD 边防团） */
  const combatDefenderArChoices = computed(() =>
    nkvdArRequiredNow.value
      ? combatDefenderArOptions.value.filter((option) =>
          combatNkvdDefenders.value.some((unit) => unit.instanceId === option.id),
        )
      : combatDefenderArOptions.value,
  )

  /**
   * B30：**默认的行动值单位**（9.6；用户口径 2026-09-16 #19「可选的前提下默认选交战双方 AR 最高的单位」）
   *
   * 判据：取该方**可选集合**里**有效** AR 最大者（DG −1、战略 0，与引擎 `battleArOf` 同源）；
   * 同 AR 取战斗力（印值 attack）**最小**者（少牺牲强单位），再按实例 id 稳定排序兜底。
   * 守方走 `combatDefenderArChoices`——那一条已经把专规 2.3b（NKVD 在场时行动值单位必须由它担任）
   * 收窄过了，故默认值天然合法。默认值只影响开战时的预选，玩家仍可换。
   *
   * `unitIds` 用于**本场战斗内部**改名单后重算（9.5b 减员）：此时 `composition` 还是旧的
   * （提交补给才落盘），默认值必须按玩家**当前意图**的名单取，而不是按 `combatAttackers`。
   */
  function defaultArUnitIdOf(side: CombatRole, unitIds?: readonly string[]): string | null {
    const rows =
      unitIds ??
      (side === 'attacker'
        ? combatAttackerArOptions.value.map((row) => row.id)
        : combatDefenderArChoices.value.map((row) => row.id))
    const pool = rows
      .map((id) => units.value.find((unit) => unit.instanceId === id))
      .filter((unit): unit is ConsoleUnit => unit !== undefined)
    if (pool.length === 0) return null
    return pool.slice().sort((a, b) => {
      const arDiff = effectiveArOf(b) - effectiveArOf(a)
      if (arDiff !== 0) return arDiff
      const strengthDiff = a.raw.attack - b.raw.attack
      if (strengthDiff !== 0) return strengthDiff
      return a.instanceId < b.instanceId ? -1 : a.instanceId > b.instanceId ? 1 : 0
    })[0]!.instanceId
  }

  /** C6：守方格的地形候选（9.4c：**只能**格内地形） */
  const combatDefenderTerrainOptions = computed<string[]>(() => {
    // PVP 守方没有本机 `battleTarget`；防御格以战斗构成（随快照下发）为准
    const target = combatState.value?.composition.defendingHex ?? battleTarget.value?.hex ?? null
    if (target === null) return []
    return [...combatFacts.value.hexTerrainsAt(target)]
  })

  /**
   * C6：逐**攻击堆叠**的地形候选（9.4b）
   *
   * 9.4b 的选地形者是**守方**：为每一个攻击中的堆叠选择防御格内地形或该堆叠穿越的格边地形。
   * 故这里按格分组（同一格多枚＝一个堆叠），并带上该堆叠印值战斗力合计，供守方窗口显示；
   * 候选 = 防御格内地形 ∪ 该堆叠与防御格之间的格边地形（二者只能选其一，不累计）。
   */
  const combatStackTerrainOptions = computed<
    {
      key: string
      label: string
      strength: number
      options: { kind: 'hex' | 'hexside'; terrain: string }[]
    }[]
  >(() => {
    const target = combatState.value?.composition.defendingHex ?? battleTarget.value?.hex ?? null
    if (target === null) return []
    const groups = new Map<string, { hex: HexRef; units: ConsoleUnit[] }>()
    for (const unit of combatAttackers.value) {
      const key = `${unit.hex.col}.${unit.hex.row}`
      const group = groups.get(key)
      if (group === undefined) groups.set(key, { hex: unit.hex, units: [unit] })
      else group.units.push(unit)
    }
    return [...groups.entries()].map(([key, group]) => {
      const seen = new Set<string>()
      const options: { kind: 'hex' | 'hexside'; terrain: string }[] = []
      const add = (kind: 'hex' | 'hexside', terrain: string): void => {
        const optionKey = `${kind}|${terrain}`
        if (seen.has(optionKey)) return
        seen.add(optionKey)
        options.push({ kind, terrain })
      }
      for (const terrain of combatDefenderTerrainOptions.value) add('hex', terrain)
      for (const terrain of hexsideTerrainNames(group.hex, target)) add('hexside', terrain)
      return {
        key,
        label: hexLabel(group.hex),
        strength: group.units.reduce((sum, unit) => sum + Math.max(0, unit.raw.attack), 0),
        options,
      }
    })
  })

  /**
   * 9.12g-B：**攻方把选项当撤退**（哪怕只有 1 格）⇒ 本场不推进。
   * 引擎 `resolveAdvance` 已按此收口（成功但推进 0 单位）；这里把同一条事实供给三个派生，
   * 免得界面继续铺推进格/候选，把玩家引到一张只能空点的卡上。
   */
  const combatAttackerRetreated = computed<boolean>(() => {
    const state = combatState.value
    if (state === null) return false
    return (state.resolution.attacker.option?.retreatHexes ?? 0) > 0
  })

  /**
   * B33（9.12g-D）：这次的战后推进是不是**强制**的
   *
   * 突袭成功后**必须**推进（规则原文 9.12g-D）；常规战斗由拥有者选择（可都不推）。
   * 界面据此隐藏「不推进」，并把按钮改成"必须推进并收束"。
   */
  const combatAdvanceMandatory = computed<boolean>(() => {
    const state = combatState.value
    if (state === null) return false
    // 9.12g-B 优先于 9.12g-D：攻方已撤退 ⇒ 突袭也不推进
    if (combatAttackerRetreated.value) return false
    return state.attackType === 'overrun'
  })

  /**
   * C6：**仍在进行中的**战斗步（已收束 ⇒ null）—— 界面渲染战斗块时只读它
   *
   * 为什么需要它（2026-09-18 修，用户报「战斗框里的『确认推进并收束』点了没反应、会话框一直在」）：
   * 引擎在推进步把 `finished` 置真，但**刻意不改写 `step`**（仍是 `advance`，历史与既有用例都依赖它）——
   * 于是"按 `combatState?.step` 渲染"的就近小窗会在战斗**已收束**之后继续挂着推进块与收束按钮；
   * 再点一次只是把同一笔推进又跑一遍（幂等、界面无变化）⇒ 看起来"点了没反应"。
   * ★ 判据只有这一处：`combatState === null || finished ⇒ null`。
   */
  const combatLiveStep = computed<CombatStep | null>(() => {
    const state = combatState.value
    if (state === null || state.finished) return null
    return state.step
  })

  /** C6：需要撤退的格数（9.12：撤退格数＝剩余选项数） */
  const combatRetreatRequirement = computed(() => {
    const state = combatState.value
    if (state === null) return { attacker: 0, defender: 0 }
    return {
      attacker: state.resolution.attacker.option?.retreatHexes ?? 0,
      defender: state.resolution.defender.option?.retreatHexes ?? 0,
    }
  })

  /*
   * ★ 已删（2026-09-16）`combatRetreatingUnits`：它是给战斗面板那一列 `列.行,列.行` 文本框
   *   准备的扁名单。撤退改成**地图点格**后（用户口径），面板读的是 `combatRetreatPlans`
   *   （含每人的候选落点与已选落点），这份只够显示名字的名单没有调用方了 ⇒ 删掉，
   *   免得留一条"无人使用的第二口径"。
   */

  /**
   * 9.12f：**战斗开始时**的盘面快照（格/归属/是否战斗单位）——「撤退不可穿越战斗开始时含敌方
   * 战斗单位的格」的唯一依据（因此不能穿越攻方承受损失或选项后腾空的格）
   */
  const combatStartSnapshot = ref<
    { hex: HexRef; side: Side; isCombat: boolean; instanceId: string; name: string }[]
  >([])

  /** 拍下 9.12f 的战斗开始快照（9.2 第 1 步成立时调用；此后任意损失都不影响它） */
  function captureCombatStartSnapshot(): void {
    combatStartSnapshot.value = units.value.map((unit) => ({
      hex: { col: unit.hex.col, row: unit.hex.row },
      side: unit.side,
      isCombat: unit.isCombat,
      instanceId: unit.instanceId,
      name: unit.name,
    }))
  }

  /** C6（9.12d）：已点选「加入撤退」的跟随者（未参战战斗单位 / 编内卡车） */
  const combatTagalongIds = ref<string[]>([])

  /**
   * C6（9.12d）：**可以跟随撤退**的候选
   *
   * 「未参加战斗的战斗单位和编内卡车可以在它们所在格中加入撤退」⇒ 候选须同时满足：
   *   ① 与该方某一**参战撤退单位同格**；② 不是参战者本人；③ 是战斗单位或编内卡车
   *   （`canJoinRetreat`，其余非战斗单位必须留在原格）。
   */
  const combatTagalongCandidates = computed<{ unit: ConsoleUnit; side: CombatRole }[]>(() => {
    const state = combatState.value
    if (state === null) return []
    const out: { unit: ConsoleUnit; side: CombatRole }[] = []
    for (const side of ['attacker', 'defender'] as const) {
      if (!needsRetreat(state, side)) continue
      // 9.12 以单位为对象：军力归零/已进死亡堆的参战者不再是「可动作对象」
      const stack = (side === 'attacker' ? combatAttackers.value : battleDefenders.value).filter(
        (unit) => unit.steps > 0,
      )
      const participantIds = new Set(stack.map((unit) => unit.instanceId))
      for (const unit of units.value) {
        if (participantIds.has(unit.instanceId)) continue
        if (!canJoinRetreat(unit).ok) continue
        const host = stack.find(
          (item) => item.hex.col === unit.hex.col && item.hex.row === unit.hex.row,
        )
        if (host === undefined) continue
        out.push({ unit, side })
      }
    }
    return out
  })

  /** C6（9.12d）：加入/移出「跟随撤退」名单 */
  function toggleCombatTagalong(unitId: string): void {
    if (combatTagalongIds.value.includes(unitId)) {
      combatTagalongIds.value = combatTagalongIds.value.filter((id) => id !== unitId)
      return
    }
    const candidate = combatTagalongCandidates.value.find((item) => item.unit.instanceId === unitId)
    if (candidate === undefined) {
      pushLog('warning', '该单位不能跟随撤退（9.12d：仅未参战战斗单位与编内卡车可加入）', '9.12d')
      return
    }
    combatTagalongIds.value = [...combatTagalongIds.value, unitId]
    pushLog('info', `${candidate.unit.name} 加入撤退（9.12d：在所在格加入；落点由玩家选）`, '9.12d')
  }

  /** C6：撤退事实（9.12/9.12b/9.12e/9.12f；注入引擎） */
  const combatRetreatFacts = computed<RetreatFacts>(() => {
    const state = combatState.value
    const liveIds = new Set(
      units.value.filter((unit) => unit.steps > 0).map((unit) => unit.instanceId),
    )
    // 9.12 以单位为对象：已进死亡堆的成员不再参与撤退事实（其位置/ZOC 不得继续阻挡）
    const retreating: string[] = []
    if (state !== null) {
      if (needsRetreat(state, 'attacker'))
        retreating.push(...state.composition.attackerIds.filter((id) => liveIds.has(id)))
      if (needsRetreat(state, 'defender'))
        retreating.push(...state.composition.defenderIds.filter((id) => liveIds.has(id)))
    }
    // 9.12d：跟随撤退的单位也参与「撤退中的这一堆」
    retreating.push(...combatTagalongIds.value.filter((id) => liveIds.has(id)))
    return createRetreatFacts({
      units: units.value,
      context: moveContext.value,
      retreatingUnitIds: retreating,
      // 9.12f：用「战斗开始时」的快照判「该格当时是否有敌方战斗单位」
      combatStartSnapshot: combatStartSnapshot.value,
    })
  })

  /** C6：防御格是否已空（9.12g：全被消灭或撤退才可推进） */
  const combatDefendingHexCleared = computed(() => {
    /*
     * 防御格以**战斗会话自己记录的 `composition.defendingHex`** 为准。
     * `battleTarget` 只是发起那台机器上的“工具态”（点了哪一格），不进联机快照 ⇒ 应答端
     * （PVP 的守方 / 断线重连后的另一端）恒为 null，于是 9.12g 的“防御格已空”永远是 false、
     * 战后推进被判成不可推进（2026-12-05 PVP 实测）。这里连同下面几处一起改用会话事实。
     */
    const hex = combatState.value?.composition.defendingHex ?? battleTarget.value?.hex ?? null
    if (hex === null) return false
    return !units.value.some(
      (unit) =>
        unit.side === combatDefenderSide.value &&
        unit.isCombat &&
        unit.steps > 0 &&
        unit.hex.col === hex.col &&
        unit.hex.row === hex.row,
    )
  })

  /** C6：可推进的候选单位（9.12g-A：只有付了战斗补给的攻击单位才能推进；9.12b：不可移动者不能） */
  const combatAdvanceCandidates = computed<
    { id: string; label: string; paid: boolean; immobile: boolean }[]
  >(() => {
    const state = combatState.value
    if (state === null) return []
    // 9.12g-B：攻方在选项中撤退 ⇒ 没有可推进者（连候选都不列）
    if (combatAttackerRetreated.value) return []
    const paid = state.supply?.attacker.paid === true
    return combatAttackers.value
      .filter((unit) => unit.steps > 0)
      .map((unit) => ({
        id: unit.instanceId,
        label: unit.name,
        paid,
        // 9.12b 末句：在任何模式下都不可移动的单位也无法战后推进
        immobile: combatRetreatFacts.value.immobile(unit.instanceId),
      }))
  })

  /**
   * B14c（用户口径⑪）：**战后推进**的算子图阵列数据（9.12g-A / 9.12b 的两条否决转成人话）
   *
   * 候选就是 `combatAdvanceCandidates`（`paid` / `immobile` 两个事实已经算好），
   * 本 getter 只把两条否决翻成给玩家看的原因：
   *   · **9.12g-A** 未付战斗补给的单位不得推进（含战斗值为零者）；
   *   · **9.12b** 末句「在任何模式下都不可移动的单位」也不得推进。
   * 两条否决都由引擎在 `confirmCombatAdvance` 里裁定（灰显只是提前告知）。
   */
  const combatAdvanceChoices = computed<
    readonly { unit: ConsoleUnit; selected: boolean; disabledReason: string | null }[]
  >(() => {
    /*
     * 9.12g：没有推进格（防御格未空 / 攻方已撤 / 专规 1.1b 禁入）⇒ 这件事不存在，
     * 面板一枚都不给（引擎本来就会忽略勾选，摆出按钮只会造成"点了没用"的假入口）。
     * 与地图同源：推进格由 `combatAdvanceHex` 唯一给出。
     */
    if (combatAdvanceHex.value === null) return []
    return combatAdvanceCandidates.value.flatMap((candidate) => {
      const unit = units.value.find((item) => item.instanceId === candidate.id)
      if (unit === undefined) return []
      return [
        {
          unit,
          selected: combatInputs.value.advanceUnitIds.includes(candidate.id),
          disabledReason: !candidate.paid
            ? '9.12g-A：该单位未付战斗补给 ⇒ 不得推进'
            : candidate.immobile
              ? '9.12b：在任何模式下都不可移动的单位不得推进'
              : null,
        },
      ]
    })
  })

  /* ──────────── W7 C16：战斗收尾的**地图优先**交互（撤退落点 / 推进格 / 补给站） ──────────── */

  /**
   * 9.12g：战后推进格（防御格已清空 ⇒ 攻方可推进到这里；否则 null）
   *
   * 数据来源：`combatDefendingHexCleared`（9.12g 的「全被消灭或撤退」事实）+ 选定的防御格坐标；
   * 是否**可以**推进仍由引擎 `resolveAdvance` 在下一步裁决（本项只是把它画到地图上）。
   * 专规 1.1b：防御格若是敌方安全边缘格（补给源边格）⇒ 不可进入，故不给推进格。
   */
  const combatAdvanceHex = computed<HexRef | null>(() => {
    /*
     * 9.2 收束（finished=true）后本场不再铺推进格：引擎在推进结果里把 `step` 留在 'advance'，
     * 只看 step 会把收束后的防御格继续涂成暗绿（用户 2026-11-16 报的突袭残留）；
     * 突袭自动推进与常规战斗确认推进两条路径都以 finished=true 收尾，这一道门同时覆盖。
     */
    const state = combatState.value
    if (state !== null && state.finished === true) return null
    const target = battleTarget.value
    if (target === null) return null
    // 9.12g-B：攻方撤退 ⇒ 防御格再空也不铺推进格
    if (combatAttackerRetreated.value) return null
    if (!combatDefendingHexCleared.value) return null
    const hex = { col: target.hex.col, row: target.hex.row }
    if (isEnemySafeEdgeHex(moveContext.value, hex, activeSide.value)) return null
    return hex
  })

  /** 9.12：某方需撤退的单位的落点规划（地图优先交互数据源） */
  const combatRetreatPlans = computed<CombatRetreatSidePlan[]>(() => {
    const state = combatState.value
    // 9.2 收束后同 `combatAdvanceHex`：旧战斗的撤退计划不再对外给（落点图层 / 提示 / 点格分派）
    if (state === null || state.finished === true) return []
    const plans: CombatRetreatSidePlan[] = []
    const onlySide = retreatingSideOf(state)
    for (const side of onlySide === null ? (['attacker', 'defender'] as const) : [onlySide]) {
      // 9.10b：攻方选项后的撤退先收；守方选项后才收守方。`needsRetreat` 已排除已收过的一方。
      if (!needsRetreat(state, side)) continue
      const record = side === 'attacker' ? state.resolution.attacker : state.resolution.defender
      const distance = record.option?.retreatHexes ?? 0
      if (distance <= 0) continue
      const composition =
        side === 'attacker' ? state.composition.attackerIds : state.composition.defenderIds
      /*
       * 20.0a：在战后撤退窗口拆出的子单位不在 composition，但已与母单位同格；
       * 撤退计划必须把它单列一行，否则玩家无法给它选不同落点。
       */
      const extras = (combatInputs.value.retreatExtraIds ?? [])
        .filter((id) => !composition.includes(id))
        .map((id) => units.value.find((unit) => unit.instanceId === id))
        .filter(
          (unit): unit is ConsoleUnit =>
            unit !== undefined &&
            unit.steps > 0 &&
            // 构成里任意一枚的实际阵营＝本方；别阵营的残留子单位不得混进本行
            unit.side === units.value.find((item) => composition.includes(item.instanceId))?.side,
        )
      const sideUnits = [
        ...(side === 'attacker' ? combatAttackers.value : battleDefenders.value),
        ...extras,
      ].filter((unit) => unit.steps > 0)
      // 9.12 以单位为对象：该方已无存活参战单位 ⇒ 不建「空计划」，
      // 否则 `complete = rows.every(...)` 会在空数组上恒为 true，界面误以为已选齐。
      if (sideUnits.length === 0) continue
      const rows: CombatRetreatUnitPlan[] = sideUnits.map((unit) => {
        const escaped = combatInputs.value.retreatPaths[unit.instanceId] ?? ''
        const chosen = parseHexPath(escaped)
        const destinations = planRetreatDestinations({
          from: unit.hex,
          distance,
          mobility: effectiveMobilityOf(unit),
          side: unit.side,
          facts: combatRetreatFacts.value,
          immobile: combatRetreatFacts.value.immobile(unit.instanceId),
          // 5.8a：战略模式单位撤退路径进入敌方 ZOC ⇒ 被摧毁
          strat: unit.mode.mode === 'strat',
          // 9.12e：进 ZOC 前是否已 DG 决定「额外损失 1 点」是否发生
          dg: unit.mode.dg === true,
          unitId: unit.instanceId,
        })
        return {
          unitId: unit.instanceId,
          label: unit.name,
          from: { col: unit.hex.col, row: unit.hex.row },
          chosen: chosen.length > 0 ? chosen[chosen.length - 1]! : null,
          destinations,
          // 9.12 第三 bullet：排除 9.12f 不可通行格后一个落点都没有 ⇒ 确认后兜底消灭
          ...(destinations.length === 0 ? { noLanding: true } : {}),
        }
      })
      // 地图上画「该方能退到哪」的并集：安全格 / 会进 ZOC 的格 / 选了会被消灭的格
      // （用户 2026-12-12：按「到该格的最优结果」分类，与结算同源 —— 不再只看落点是否在 ZOC）
      const safe: HexRef[] = []
      const zoc: HexRef[] = []
      const doomed: HexRef[] = []
      /*
       * 9.12d：加入撤退的跟随者（未参战战斗单位 / 编内卡车）**也是独立的落点行**。
       * 9.12d 只说「可以在它们所在格中加入撤退」，没有规定必须跟着哪一枚主撤退单位走；
       * 9.12c 把逐格方向交给拥有者玩家 ⇒ 跟随者的落点/路径由玩家自己选，不和任何宿主绑定。
       */
      const tagalongs: CombatRetreatTagalongPlan[] = combatTagalongIds.value.flatMap((id) => {
        const candidate = combatTagalongCandidates.value.find(
          (item) => item.unit.instanceId === id && item.side === side,
        )
        if (candidate === undefined) return []
        const unit = candidate.unit
        if (unit.steps <= 0) return []
        const escaped = combatInputs.value.retreatPaths[unit.instanceId] ?? ''
        const chosen = parseHexPath(escaped)
        const destinations = planRetreatDestinations({
          from: unit.hex,
          distance,
          mobility: effectiveMobilityOf(unit),
          side: unit.side,
          facts: combatRetreatFacts.value,
          immobile: combatRetreatFacts.value.immobile(unit.instanceId),
          strat: unit.mode.mode === 'strat',
          dg: unit.mode.dg === true,
          unitId: unit.instanceId,
        })
        const joinable = destinations.length > 0
        if (joinable) {
          rows.push({
            unitId: unit.instanceId,
            label: unit.name,
            from: { col: unit.hex.col, row: unit.hex.row },
            chosen: chosen.length > 0 ? chosen[chosen.length - 1]! : null,
            destinations,
            tagalong: true,
          })
        }
        return [{ unitId: unit.instanceId, label: unit.name, joinable }]
      })
      for (const row of rows) {
        for (const destination of row.destinations) {
          const bucket =
            destination.outcome.destroyed === true
              ? doomed
              : destination.outcome.zocEntries > 0
                ? zoc
                : safe
          if (!bucket.some((hex) => sameHex(hex, destination.hex))) bucket.push(destination.hex)
        }
      }
      plans.push({
        side,
        distance,
        units: rows,
        tagalongs,
        complete:
          rows.every((row) => row.chosen !== null || row.noLanding === true) &&
          // 9.12d：跟随者无合法落点 ⇒ 不能加入（取消勾选即留在原格），不得放行确认
          tagalongs.every((item) => item.joinable),
        safe,
        zoc,
        doomed,
      })
    }
    return plans
  })

  /**
   * 9.10a / 9.12：**选项步**的撤退事实（「假设该方把本步选项全选成撤退」）
   *
   * `combatRetreatFacts` 的 `retreating` 名单来自 `needsRetreat`（＝选项已落盘），而选项面板上
   * 恰恰还没落盘。这里按「本步选项全退」重算同一份事实：判据仍是 `createRetreatFacts`，
   * 只把成员的归属换成「当前结算方一定在撤退集合里」。只预演，不落盘、不改 `combatInputs`。
   */
  const combatOptionRetreatFacts = computed<RetreatFacts | null>(() => {
    const state = combatState.value
    const requirement = combatRequirement.value
    if (state === null || state.step !== 'options' || requirement === null) return null
    if (requirement.options <= 0) return null
    const liveIds = new Set(
      units.value.filter((unit) => unit.steps > 0).map((unit) => unit.instanceId),
    )
    const retreating: string[] = []
    for (const role of ['attacker', 'defender'] as const) {
      // 9.10c：对手的选项可能已落盘（攻方先），据此判它是否也在撤退集合里
      const retreats =
        role === requirement.side ? true : (state.resolution[role].option?.retreatHexes ?? 0) > 0
      if (!retreats) continue
      const ids =
        role === 'attacker' ? state.composition.attackerIds : state.composition.defenderIds
      retreating.push(...ids.filter((id) => liveIds.has(id)))
    }
    retreating.push(...combatTagalongIds.value.filter((id) => liveIds.has(id)))
    return createRetreatFacts({
      units: units.value,
      context: moveContext.value,
      retreatingUnitIds: retreating,
      combatStartSnapshot: combatStartSnapshot.value,
    })
  })

  /**
   * 9.10a / 9.12：选项步「退 k 格」的整侧预演（k = 1..选项数）
   *
   * 修前 AI 判断「能不能安全撤退」用的是 `combatRetreatPlans` —— 那份计划要等选项落盘后才建，
   * 在选项面板上恒为空 ⇒ 判定退化成常量「一律吃损失」。这里在选项步就按单位预演落点，
   * 落点判据与 9.12 撤退步同一出处（`planRetreatDestinations`，含 9.12b/5.8a/9.12f 三条否决）。
   */
  const combatOptionRetreatLadder = computed<OptionRetreatLadder>(() => {
    const state = combatState.value
    const requirement = combatRequirement.value
    const facts = combatOptionRetreatFacts.value
    if (state === null || state.step !== 'options' || requirement === null || facts === null)
      return []
    const sideUnits = (
      requirement.side === 'attacker' ? combatAttackers.value : battleDefenders.value
    ).filter((unit) => unit.steps > 0)
    if (sideUnits.length === 0) return []
    const ladder: OptionLadderStep[] = []
    for (let distance = 1; distance <= requirement.options; distance += 1) {
      const rows = sideUnits.map((unit) => {
        const landings = planRetreatDestinations({
          from: unit.hex,
          distance,
          mobility: effectiveMobilityOf(unit),
          side: unit.side,
          facts,
          immobile: facts.immobile(unit.instanceId),
          // 5.8a：战略模式撤退路径进入敌方 ZOC ⇒ 被摧毁
          strat: unit.mode.mode === 'strat',
          dg: unit.mode.dg === true,
          unitId: unit.instanceId,
        })
        const landing: OptionLanding =
          landings.length === 0
            ? 'none'
            : landings.some((item) => !item.forcedDestruction)
              ? 'safe'
              : 'doomed'
        return { unitId: unit.instanceId, landing }
      })
      ladder.push({
        distance,
        units: rows,
        allSafe: rows.every((row) => row.landing === 'safe'),
        allHaveLanding: rows.every((row) => row.landing !== 'none'),
      })
    }
    return ladder
  })

  /** 9.11：当前结算方的可用军力总量（选项损失不得超过它；「退 k + 吃 N-k」据此选 k） */
  const combatOptionCapacity = computed<number>(() => {
    const requirement = combatRequirement.value
    if (requirement === null) return 0
    const sideUnits =
      requirement.side === 'attacker' ? combatAttackers.value : battleDefenders.value
    return sideUnits.reduce((sum, unit) => sum + Math.max(0, unit.steps), 0)
  })

  /** 9.10a：选项的候选切分（AI 的首选与驱动兜底共用同一份顺序） */
  const combatOptionAttempts = computed<OptionSplit[]>(() => {
    const requirement = combatRequirement.value
    if (requirement === null) return []
    return planOptionSplits({
      options: requirement.options,
      capacity: combatOptionCapacity.value,
      ladder: combatOptionRetreatLadder.value,
    })
  })

  /**
   * 9.12e：额外 1 点军力损失的**承受者候选**（撤退步、落点选齐后才算）
   *
   * 「由拥有者玩家从撤退中的 DG 单位中选择承受损失」⇒ 候选必须与确认时引擎认的那一份同源：
   * 这里用 `retreatResolutionInput` + `resolveRetreats` 做**纯预演**，不落盘、不改状态；
   * 落点没选齐时返回 null（不猜）。
   */
  const combatExtraLossPreview = computed<{
    points: number
    /** 逐堆叠的候选组：第 i 组对应引擎 `extraLoss.groups[i]`（同一方可有多个堆叠各 1 点） */
    groups: {
      index: number
      hex: { col: number; row: number }
      /** 该堆叠是否已由拥有者选过承受者（未选 ⇒ 确认撤退被拒，界面标「待选」） */
      picked: boolean
      choices: { unit: ConsoleUnit; selected: boolean }[]
    }[]
    /** 所有组的候选并集（AI 快照 / 培训候选仍按平面列表读） */
    choices: { unit: ConsoleUnit; selected: boolean }[]
  } | null>(() => {
    const state = combatState.value
    if (state === null || state.step !== 'retreat') return null
    if (combatRetreatPlans.value.some((plan) => !plan.complete)) return null
    const input = retreatResolutionInput()
    if (input === null) return null
    const outcome = resolveRetreats(state, input)
    if (!outcome.ok) return null
    const extra = outcome.data.extraLoss
    if (extra.points <= 0 || extra.groups.length === 0) return null
    const picks = combatInputs.value.extraLossTakerIds ?? []
    const choicesOf = (index: number, ids: readonly string[]) => {
      /*
       * 9.12e：承受者「由拥有者玩家从撤退中的 DG 单位中选择」⇒ 没选就是没选，**不预设默认**。
       * 修前这里把未选状态显示成第一枚已选、确认时也退到第一枚 ⇒ 玩家没做决定也被代码代选。
       */
      const chosen = picks[index]
      const picked = chosen !== undefined && ids.includes(chosen)
      return ids.flatMap((id) => {
        const unit = units.value.find((item) => item.instanceId === id)
        return unit === undefined ? [] : [{ unit, selected: picked && id === chosen }]
      })
    }
    const groups = extra.groups.map((group, index) => {
      const choices = choicesOf(index, group.unitIds)
      return {
        index,
        hex: { ...group.hex },
        picked: choices.some((choice) => choice.selected),
        choices,
      }
    })
    return { points: extra.points, groups, choices: groups.flatMap((group) => group.choices) }
  })

  /** 9.12e：点选额外损失的承受者（只写玩家意图；候选以预演为界，最终由引擎仲裁） */
  function chooseExtraLossTaker(unitId: string): boolean {
    const preview = combatExtraLossPreview.value
    if (preview === null) return false
    // 一个单位只可能属于一个堆叠 ⇒ 找到它所在的那一组，按组写入
    const group = preview.groups.find((item) =>
      item.choices.some((choice) => choice.unit.instanceId === unitId),
    )
    if (group === undefined) return false
    const picks = [...(combatInputs.value.extraLossTakerIds ?? [])]
    picks[group.index] = unitId
    combatInputs.value = { ...combatInputs.value, extraLossTakerIds: picks }
    return true
  }

  /**
   * 9.12（C1）：选项步的**当场提示**——按当前撤退格数，逐单位预演第 9 步落点
   *
   * `doomed`：只有必被消灭的落点；`noLanding`：排除 9.12f 不可通行格后一个落点都没有
   * （确认撤退后按 9.12 第三 bullet 兜底消灭）。选项步与撤退步共用同一套判据，避免先放行后灰显。
   */
  const combatOptionRetreatWarning = computed<
    { unitId: string; label: string; kind: 'doomed' | 'noLanding' }[]
  >(() => {
    const state = combatState.value
    if (state === null || state.step !== 'options' || state.dice === undefined) return []
    const side = currentResolver(state)
    // 用户 2026-12-09：未点损失的选项点自动转成撤退 ⇒ 撤退距离＝剩余点数
    const distance = Math.max(
      0,
      optionsOf(state.dice.result, side) - combatInputs.value.optionLossPoints,
    )
    if (distance <= 0) return []
    const sideUnits = (side === 'attacker' ? combatAttackers.value : battleDefenders.value).filter(
      (unit) => unit.steps > 0,
    )
    return sideUnits.flatMap(
      (unit): { unitId: string; label: string; kind: 'doomed' | 'noLanding' }[] => {
        const landings = planRetreatDestinations({
          from: unit.hex,
          distance,
          mobility: effectiveMobilityOf(unit),
          side: unit.side,
          facts: combatRetreatFacts.value,
          immobile: combatRetreatFacts.value.immobile(unit.instanceId),
          strat: unit.mode.mode === 'strat',
          dg: unit.mode.dg === true,
          unitId: unit.instanceId,
        })
        if (landings.length === 0)
          return [{ unitId: unit.instanceId, label: unit.name, kind: 'noLanding' as const }]
        if (landings.every((landing) => landing.forcedDestruction))
          return [{ unitId: unit.instanceId, label: unit.name, kind: 'doomed' as const }]
        return []
      },
    )
  })

  /**
   * 9.12：点名要撤退、但该方**已无存活参战单位**（9.10a 的义务在、9.12 的对象不在）
   *
   * 与 `combatRetreatPlans` 同口径：该方不建计划、撤退格数记 0；面板只在标签后注明。
   */
  const combatRetreatSkippedSides = computed<CombatRole[]>(() => {
    const state = combatState.value
    if (state === null) return []
    const steps = new Map(units.value.map((unit) => [unit.instanceId, unit.steps]))
    const live = liveRetreatSides(state, steps)
    return (['attacker', 'defender'] as const).filter(
      (side) => needsRetreat(state, side) && !live.includes(side),
    )
  })

  /*
   * ★ 已删（2026-09-16）`combatRetreatSide`：它取 `combatRetreatPlans[0]`（永远是攻方），
   *   而界面真正该跟着走的是「**第一个未选齐的一方**」（`map-view.retreatSidePlan`）——
   *   两个口径并存时，攻方选齐后"地图已切到守方、小窗还列攻方"。现在只留一处（在 map-view）。
   */

  /**
   * C16：战斗补给按方给出的**可动用补给站**
   *
   * 条文（12.4 前段）：「**直接拖取(12.3a)和指挥部投递(12.3b)都可用于接收及分配战斗补给(9.5)**」
   * ⇒ 该方在**本战斗格**能取到的 SP 来源有两类：
   *   - **12.3a 直接拖取**：本格（或其相邻格，12.3c）在拖取距离内能直接拖到的补给站；
   *   - **12.3b HQ 投递**：本方可投递的 HQ 能拖到、且能把补给**投递到本格**的那些补给站
   *     （HQ 自身须能拖取、非战略模式、且非"由别的 HQ 投递获得"，12.3b-C/D）。
   *
   * ★ 原实现只写「该方**全部**补给站」：既不校验距离（可在全图任意远处付款，违反 12.3a），
   *   也**完全漏掉 HQ 投递**这条合法途径。
   */
  const combatSupplyDumps = computed<{ side: CombatRole; dumps: SpDump[] }[]>(() => {
    const defenderSide = combatDefenderSide.value
    // 7.0a：反应段的突袭由非阶段玩家发起 ⇒ 攻方是 `actingSide`，不是 `activeSide`
    const attackerSide = actingSide.value

    /**
     * 该方在本次战斗能动员的补给站（12.3a ∪ 12.3b；13.2g-B 的编内卡车资格在
     * `deliverableDumpsFor` 里按受益单位判定）
     *
     * ★ G②（2026-09-19）：改用**受益单位**（参战的那一叠）而不是"防御格及其邻格"作锚点 ——
     *   12.3b 的投递距离是"从指挥部到**需要补给的部队**处"算的，且 13.2g-B 的编队资格也是**按单位**写的。
     *   编内卡车在攻方候选中按“任一受益单位可拖”取并集，真正扣款时仍由 `assignDumpsToUnits`
     *   逐单位再验一次编队资格（独立单位拖不到任何编队的卡车）。
     */
    const fundableDumps = (side: Side): SpDump[] => {
      const beneficiaries = combatBeneficiariesOf(side, attackerSide)
      /*
       * 12.4：攻方逐单位付款 ⇒ 不同编队/独立单位可用各自的 HQ 投递、各拖自己编队的编内卡车，
       * 候选取并集。守方 12.4 是“每场 2T”的一次性整笔（`allocateLump`），仍按同源候选保守处理。
       */
      return deliverableDumpsFor(side, beneficiaries, side === attackerSide)
    }

    return [
      { side: 'attacker' as const, dumps: fundableDumps(attackerSide) },
      { side: 'defender' as const, dumps: fundableDumps(defenderSide) },
    ]
  })

  /** C16：已点选为战斗补给来源的补给站 id（null＝未选；保留单值以兼容既有界面/测试） */
  const combatSupplyDumpIds = ref<{ attacker: string | null; defender: string | null }>({
    attacker: null,
    defender: null,
  })

  /**
   * 12.4：本次战斗各方的**需求 T**（供「可选补给源」角标区分"本次可付 / 不够付"）
   *
   * 攻方每攻击军力 1T；守方每次战斗 2T（≤1RE 为 1T）——与 `confirmCombatSupply` 同一成本函数。
   */
  const combatSupplyNeedT = computed<{ attacker: number; defender: number }>(() => {
    const attacker = combatAttackers.value.reduce((sum, unit) => sum + unit.steps, 0)
    const defenderRe = combatDefenderViews.value.reduce((sum, unit) => sum + unit.re, 0)
    return {
      attacker,
      defender: computeCombatSupplyCost({ attackerSteps: 0, defenderRE: defenderRe }).defenderT,
    }
  })

  /**
   * 12.4：战斗补给允许**各单位分别取源**（原文未写「必须同源」，10.1b-A 的同源只约束炮击）。
   *
   * 每个阵营可点选多座补给站；落盘时按单位逐个分配到他真正拖得到的那一座。
   * `combatSupplyDumpIds` 仍记第一座，供既有单源界面/测试读取。
   */
  const combatSupplyDumpPicks = ref<{ attacker: string[]; defender: string[] }>({
    attacker: [],
    defender: [],
  })

  /** 专规 2.3b：守方本场战斗中的 NKVD 边防团（必须担任行动值单位） */
  const combatNkvdDefenders = computed<ConsoleUnit[]>(() =>
    battleDefenders.value.filter((unit) => isNkvdBorderRegiment(toNkvdDefenseView(unit))),
  )

  return {
    battleDefenders,
    combatAttackers,
    combatDefenderSide,
    actingSide,
    combatAttackerViews,
    combatDefenderViews,
    combatFacts,
    combatChecklist,
    combatResolver,
    combatRequirement,
    combatCanonicalLosses,
    combatLossSwapChoices,
    combatLossAllocationNow,
    combatSummary,
    combatReview,
    combatAttackerArOptions,
    combatDefenderArOptions,
    nkvdArRequiredNow,
    combatDefenderArChoices,
    defaultArUnitIdOf,
    combatDefenderTerrainOptions,
    combatStackTerrainOptions,
    combatAttackerRetreated,
    combatAdvanceMandatory,
    combatLiveStep,
    combatRetreatRequirement,
    combatStartSnapshot,
    captureCombatStartSnapshot,
    combatTagalongIds,
    combatTagalongCandidates,
    toggleCombatTagalong,
    combatRetreatFacts,
    combatDefendingHexCleared,
    combatAdvanceCandidates,
    combatAdvanceChoices,
    combatAdvanceHex,
    combatRetreatPlans,
    combatOptionRetreatLadder,
    combatOptionCapacity,
    combatOptionAttempts,
    combatExtraLossPreview,
    chooseExtraLossTaker,
    combatOptionRetreatWarning,
    combatRetreatSkippedSides,
    combatSupplyDumps,
    combatSupplyDumpIds,
    combatSupplyNeedT,
    combatSupplyDumpPicks,
    combatNkvdDefenders,
  }
}
