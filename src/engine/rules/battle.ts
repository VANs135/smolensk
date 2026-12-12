import { fail, succeed, type RuleOutcome } from '../result-types'
import type { GamePhase, InternalStocks } from '../state-types'
import { HEX_DIRECTIONS, hexDistance, hexesWithin, isOnMap, neighbor } from '../hex-geometry'
import { crtLookup } from '../tables/crt'
import {
  clampColumnIndex,
  resolveSurprise,
  surpriseColumnShift,
  type SurpriseAttackType,
  type SurpriseSide,
} from '../tables/surprise'
import {
  parseCrtResultCell,
  RETREAT_DG_MIN_HEXES,
  type CombatResult,
  type CrtTerrainLine,
} from './combat'
import { computeCombatSupplyCost } from './supply'
import {
  attackMultiplier,
  bestCombatTerrainForDefender,
  combatHexsideTerrains,
  combatLineOf,
  type AttackerType,
  type MobilityType,
} from './terrain'
import { modeEffect } from './modes'
import { canAttackAfterAirTransport, type AirUnitTransportState } from './air-unit-movement'

import type { HexRef, Side } from '@/data'

/**
 * 条文索引（本文件与本仓库实现的对应）
 *   通规：9.0–9.13 / 12.4 / 12.10
 *   专规：4.2b 四步步兵师判据；2.3b NKVD 判据；1.1b 安全边缘格不得推进
 */

/**
 * 战斗判定与结算（B12，OCS 9.0 章）
 *
 * 本模块只做**一次战斗**的判定与结算，逐步实现 9.2 的九步流程。每一步都是纯函数；玩家的决策
 * （补给取舍 / AR 宣布 / 地形宣布 / 选项与撤退 / 推进）作为**入参**给出，故热座与 AI 走同一条代码路径。
 * 掷骰由调用方注入骰面（种子化 RNG，可复算），本模块不含随机。
 *
 * ## 9.2 流程总结（结算顺序，顺序很重要）
 *   1) 攻方选择攻击格与防御格（9.1）                     → `validateBattleComposition`
 *   2) 双方消耗战斗补给（9.5 / 12.4）                    → `battleCombatSupply`
 *   3) 宣布行动值：攻方先、守方后（9.6）                  → `declareBattleAr`
 *   4) 守方宣布地形（9.3b/9.4b/9.4c）→ 初始攻防比（9.7）   → `declareBattleTerrain` + `battleRatioLabel`
 *   5) 用双方 AR 单位定 DRM（9.6）                       → `declareBattleAr` 返回的 `drm`
 *   6) 掷 2 骰判奇袭并按 9.8 横移纵列                     → `resolveBattleSurprise`
 *   7) 掷 2 骰 + DRM − 工事等级 → 查表（9.9）             → `resolveBattleDice`
 *   8) 结算结果：攻方先、守方后；自 AR 单位起算损失（9.10/9.11）
 *                                                        → `allocateBattleLosses` / `resolveOptionChoice`
 *   9) 防御格已空且攻方未在选项中撤退 ⇒ 战后推进（9.12g）  → `resolveAdvanceAfterCombat`
 *      随后按 9.13 判定进击标记                          → `exploitEligibility`
 *
 * ## 与既有模块的分工（不重复实现）
 *   - CRT 取表与结果记号解析：`combat.ts`（`resolveCombat` / `parseCrtResultCell`）
 *   - 奇袭表与其横移：`tables/surprise.ts`；CRT 行列定位：`tables/crt.ts`
 *   - 地形倍率（含 9.4d 方括号只作用攻方）与地形候选：`terrain.ts`
 *   - 战斗补给成本与「全额才可攻」：`supply.ts`（12.4）；部队储备可否动用：`supply.ts`（12.10a）
 */

/* ────────────────────────────── 常量与词表 ────────────────────────────── */

/** 9.10a：1 点选项 = 1 点军力损失**或** 1 格撤退 */
export const OPTION_POINT_UNIT = 1

/** 9.4e：反坦克等级（无 / 轻 / 重） */
export type AtLevel = 'none' | 'light' | 'heavy'

/** 9.4e：AT 等级的比较秩——守方 AT ≥ 攻方 AT 时把 ×2 降为 ×1.5 */
const AT_RANK: Record<AtLevel, number> = { none: 0, light: 1, heavy: 2 }

/** 战斗中的角色 */
export type CombatRole = 'attacker' | 'defender'

/** 战斗单位视图（字段名照 state-types。**战斗值按印值传入**：模式折算由 `unitBattleStrength` 按角色施加，见 通规 5.10b-A / 5.7 / 5.8） */
export interface BattleUnitView {
  id: string
  side: Side
  hex: HexRef
  /** 通规 3.2a：装甲 / 机械化 / 其他（决定地形倍率与 9.4e 的 AT 等级） */
  attackerType: AttackerType
  /** **模式折算后**的战斗值（调用方算好；本模块不做模式折算） */
  attack: number
  /** 印值行动值（通规 3.2c） */
  ar: number
  /** 是否 DG（9.6a：AR −1） */
  dg: boolean
  /** 基础模式（9.6a：战略模式 AR 归 0；9.1e：战略模式不能攻击） */
  mode: 'combat' | 'move' | 'strat' | 'reserve'
  /** 预备模式是否已释放（9.1e：未释放的预备不能攻击） */
  releasedFromReserve?: boolean
  /** 14.9d：普通单位在反应/进击中空运后不能攻击，但仍可防守。 */
  airTransportThisPhase?: AirUnitTransportState | null
  /** 印值军力点数与当前军力（9.11d：多军力单位的攻防减半） */
  printedSteps: number
  steps: number
  /**
   * 兵种（单位库 `branch`：`infantry` / `cavalry` / …）
   *
   * 专规 4.2b 的「4 步步兵师」判据取自此；缺省视为未知（不施加 4.2b）。
   */
  branch?: string | null
  /** 团级当量（通规 4.6） */
  re: number
  /** 部队储备（12.10） */
  internalStocks: InternalStocks
  /** 是否断补（9.5a） */
  outOfSupply: boolean
  /** 机动类型（9.1f/9.3a 的进入合法性） */
  mobility: MobilityType
  /** 通规 3.2b：战斗值带括号的单位只能防御 */
  attackCapable: boolean
  /**
   * 规则能力标签（数据层 `special_abilities`）
   *
   * 专规 2.3b 的 NKVD 判据取自此（`nkvd_border_forced_roll`）；缺省视为无能力标签。
   */
  specialAbilities?: readonly string[]
  /**
   * 9.12d：是否战斗单位（跟随撤退的判据之一）
   *
   * 缺省视为 true（旧调用方给出的视图都来自战斗构成，本就是战斗单位）。
   */
  isCombat?: boolean
  /**
   * 9.12d：非战斗单位类别（`organic_truck` 可跟随撤退；其余一律必须留在原格）
   *
   * 取自数据层的 `noncombat_kind`；战斗单位此字段无意义。
   */
  noncombatKind?: string | null
}

/**
 * 9.12d：该单位**是否可以跟随撤退**
 *
 * 「两个附加条件：未参加战斗的战斗单位和编内卡车可以在它们所在格中加入撤退。其他类型的单位
 *   （舰船、飞机、港口、环形工事、非编内卡车的运输点数及补给站）**不可跟随，必须留在所在格内**。」
 *
 * 判据：战斗单位 ✅；编内卡车（`organic_truck`）✅；其他非战斗单位 ❌。
 */
export function canJoinRetreat(unit: { isCombat?: boolean; noncombatKind?: string | null }): {
  ok: boolean
  rule: string
  reason?: string
} {
  if (unit.isCombat !== false) return { ok: true, rule: '9.12d' }
  if (unit.noncombatKind === 'organic_truck') return { ok: true, rule: '9.12d' }
  return { ok: false, rule: '9.12d', reason: 'neitherCombatUnitNorOrganicTruck' }
}

/** 战斗事实（注入；由调用方从地图与单位数据构造，保持本模块可独立测试） */
export interface BattleFacts {
  /** 9.1f/9.3a：该单位能否「移动进入」目标格（不能则不得攻击该格；只能沿路进入者不得突袭，见 8.1c） */
  canEnterForAttack(unit: BattleUnitView, from: HexRef, to: HexRef): boolean
  /** 9.9/9.14e：该格的环形工事等级（0＝无） */
  hedgehogLevelAt(hex: HexRef): number
  /** 9.4b：两格之间可选的**格边**地形（如小河的进攻减益）；无则空数组 */
  hexsideTerrainsBetween(from: HexRef, to: HexRef): readonly string[]
  /** 9.4b/9.4c：格内地形候选（契约：只含格内地形，城市/村庄的溢出符号由调用方按 9.3b 过滤） */
  hexTerrainsAt(hex: HexRef): readonly string[]
  /** 9.4e：防御格的 AT 等级 */
  defenderAtLevelAt(hex: HexRef): AtLevel
  /**
   * 9.1c 的**战斗环节攻击账本**（按环节，账本由调用方持有；本模块只问不记）
   *
   * 原文：「在一个战斗环节中，**同一个单位只能攻击一次，同一格只能被攻击一次**。一个格可以被
   * 任意数量的相邻格攻击，由攻击方玩家决定。」紧接的下一条括注把**移动环节的突袭**排除在外
   * ——「在一个移动环节中，同一个单位可以进行多次突袭，突袭同一个格的次数没有限制」。
   * ⇒ 这两条判据只在**常规战斗**（`attackType !== 'overrun'`）上生效，突袭不受限（见 `beginCombat`）。
   *
   * 为什么是**必填**：漏接线时若缺省为「没人攻击过」，9.1c 会**静默失效**（同一单位能在同一环节
   * 反复攻击）；宁可让每个构造点都显式给一份账本（空账本＝ `() => false`）。
   */
  attackedThisSegmentBy(unitId: string): boolean
  /** 9.1c：该格在本战斗环节是否**已被攻击过**（同上，突袭不受限） */
  attackedThisSegmentAt(hex: HexRef): boolean
}

/* ────────────────────────────── ① 9.1 战斗构成 ────────────────────────────── */

export interface BattleComposition {
  /** 防御格（9.1c：一次战斗只打一个格） */
  defendingHex: HexRef
  attackerIds: string[]
  defenderIds: string[]
  /** 参与攻击的格集合（9.13b-C「两个攻击堆叠须彼此相邻」用） */
  attackerHexes: HexRef[]
}

/**
 * 9.1 / 9.2-1：战斗构成校验
 *
 *   9.1a 只有当前阶段玩家的单位可以攻击；
 *   9.1c 一个单位不能拆分战斗值攻击多个格，一次战斗只打**一个**防御格（同格可被任意多相邻格攻击）；
 *   9.1d 防御格内**所有**战斗单位都必须参战（守方不能留人）；
 *   9.1e 战略模式、未释放的预备模式、只能防御（战斗值带括号）的单位不能攻击；
 *   9.1f / 9.3a 单位必须能「移动进入」被攻击格。
 */
export function validateBattleComposition(input: {
  attackers: readonly BattleUnitView[]
  defenders: readonly BattleUnitView[]
  facts: BattleFacts
}): RuleOutcome<BattleComposition> {
  const { attackers, defenders, facts } = input
  if (attackers.length === 0) return fail('9.1b', 'noAttacker')
  if (defenders.length === 0) return fail('9.1d', 'noDefender')

  const defendingHex = defenders[0]!.hex
  if (defenders.some((unit) => !sameHex(unit.hex, defendingHex)))
    return fail('9.1c', 'defendersInMultipleHexes')

  const seen = new Set<string>()
  for (const unit of attackers) {
    if (seen.has(unit.id)) return fail('9.1c', `duplicateAttacker:${unit.id}`)
    seen.add(unit.id)
    if (unit.side === defenders[0]!.side) return fail('9.1a', `friendlyFire:${unit.id}`)
    if (!canAttackAfterAirTransport(unit.airTransportThisPhase))
      return fail('14.9d', `airTransportForbidsAttack:${unit.id}`)
    if (unit.mode === 'strat') return fail('9.1e', `stratCannotAttack:${unit.id}`)
    if (unit.mode === 'reserve' && unit.releasedFromReserve !== true)
      return fail('9.1e', `unreleasedReserveCannotAttack:${unit.id}`)
    if (!unit.attackCapable) return fail('9.1e', `defenseOnlyUnit:${unit.id}`)
    // 通规 4.4a：攻击单位（包括战斗和突袭）必须是**可攻击单位**——原文 4.4a 的判据即此行；
    // 失败码沿用 9.1e（9.1 的攻击前置同源），两号并存以便追溯。
    if (!facts.canEnterForAttack(unit, unit.hex, defendingHex))
      return fail('9.1f', `cannotEnterDefendingHex:${unit.id}`)
  }

  const attackerHexes: HexRef[] = []
  for (const unit of attackers)
    if (!attackerHexes.some((hex) => sameHex(hex, unit.hex))) attackerHexes.push(unit.hex)

  return succeed('9.1', {
    defendingHex,
    attackerIds: attackers.map((unit) => unit.id),
    defenderIds: defenders.map((unit) => unit.id),
    attackerHexes,
  })
}

/* ────────────────────────────── ② 9.5 / 12.4 战斗补给 ────────────────────────────── */

export interface BattleSupplyResult {
  /** 12.4：攻方所需 T＝攻击军力点数 ×1T/step */
  attackerRequiredT: number
  /** 12.4：守方所需 T＝2T（守方总 RE ≤1 时 1T） */
  defenderRequiredT: number
  /** 攻方是否付足（12.4：不足则**不能攻击**） */
  attackerReady: boolean
  /** 守方实际是否支付（决定 9.5 的 ½ 战斗值） */
  defenderPaid: boolean
  /** 9.5：守方战斗值倍率（未付/无补给 ⇒ ½） */
  defenderMultiplier: number
}

/**
 * 9.5 / 12.4：战斗补给
 *
 * 「攻方需要先这样消耗战斗补给，如果他无法做到，则**取消攻击**，且防御方不需要消耗任何补给。
 *   如果防御方不消耗补给（或没有补给），攻击会继续，但防御方以**一半的战斗值**战斗。」
 */
export function battleCombatSupply(input: {
  attackers: readonly BattleUnitView[]
  defenders: readonly BattleUnitView[]
  /** 攻方本阶段可动用的 T（SP 与可动用的部队储备之和） */
  attackerAvailableT: number
  /** 守方是否愿意支付战斗补给（9.5-B：守方可选择不付） */
  defenderProvides: boolean
  /** 守方本阶段可动用的 T */
  defenderAvailableT: number
}): RuleOutcome<BattleSupplyResult> {
  const attackerSteps = input.attackers.reduce((sum, unit) => sum + unit.steps, 0)
  const defenderRE = input.defenders.reduce((sum, unit) => sum + unit.re, 0)
  /*
   * ★ 口径唯一（M2④）：成本算式只在 `supply.ts#computeCombatSupplyCost` 一处实现，且**走规则常量**
   *   （`COMBAT_SUPPLY_ATTACKER_T_PER_STEP` / `_DEFENDER_T` / `_DEFENDER_MIN_T`）。
   *   此前这里内联了 `attackerSteps` 与 `defenderRE <= 1 ? 1 : 2`，把 1 / 2 写死 ——
   *   常量一改（例如勘误调整 9.5 的守方消耗），本路径不会跟着变，而那份"看起来没人用"的
   *   函数才会变。同类隐患见 `air-interaction.ts` 里防空击落阈值的硬编码 11。
   */
  const { attackerT: attackerRequiredT, defenderT: defenderRequiredT } = computeCombatSupplyCost({
    attackerSteps,
    defenderRE,
  })
  const attackerReady = input.attackerAvailableT >= attackerRequiredT
  const defenderPaid = input.defenderProvides && input.defenderAvailableT >= defenderRequiredT

  if (!attackerReady) return fail('12.4', 'attackSupplyNotFull')
  return succeed('9.5', {
    attackerRequiredT,
    defenderRequiredT,
    attackerReady,
    defenderPaid,
    defenderMultiplier: defenderPaid ? 1 : 0.5,
  })
}

/* ────────────────────────────── ③ 9.6 行动值 ────────────────────────────── */

/** 9.6a：AR 的模式修正（DG −1；战略模式归 0） */
export function battleArOf(unit: {
  ar: number
  dg: boolean
  mode: BattleUnitView['mode']
}): number {
  if (unit.mode === 'strat') return 0
  return unit.dg ? unit.ar - 1 : unit.ar
}

/**
 * 9.6：宣布 AR 单位并得出 DRM（攻方先宣布、守方后宣布）
 *
 * 「每方只能选择一个单位，且该单位**必须参与战斗**。将攻击方的 AR 减去防御方的 AR，即等于 DRM」
 * 该 DRM 同时用于奇袭判定（9.8）与战斗结算（9.9）。
 */
export function declareBattleAr(input: {
  attackers: readonly BattleUnitView[]
  defenders: readonly BattleUnitView[]
  attackerUnitId: string
  defenderUnitId: string
}): RuleOutcome<{ attackerAr: number; defenderAr: number; drm: number }> {
  const attacker = input.attackers.find((unit) => unit.id === input.attackerUnitId)
  if (attacker === undefined)
    return fail('9.6', `attackerArUnitNotInBattle:${input.attackerUnitId}`)
  const defender = input.defenders.find((unit) => unit.id === input.defenderUnitId)
  if (defender === undefined)
    return fail('9.6', `defenderArUnitNotInBattle:${input.defenderUnitId}`)
  const attackerAr = battleArOf(attacker)
  const defenderAr = battleArOf(defender)
  return succeed('9.6', { attackerAr, defenderAr, drm: attackerAr - defenderAr })
}

/* ────────────────────────────── ④ 9.3b / 9.4 地形宣布 ────────────────────────────── */

/** 单个攻击堆叠的地形选择（9.4b：格内地形**或**穿越的格边地形，二选一，不累计） */
export interface StackTerrainChoice {
  hex: HexRef
  kind: 'hex' | 'hexside'
  terrain: string
}

export interface BattleTerrainResult {
  /** 9.4b：逐攻击堆叠地形（键＝该堆叠所在格） */
  attackerTerrainByHex: { hex: HexRef; terrain: string; kind: 'hex' | 'hexside' }[]
  /** 9.4c：守方格地形（决定战斗表横行） */
  defenderTerrain: string
  /** 战斗表横行（TEC 战斗线） */
  combatLine: CrtTerrainLine
  /** 攻方逐堆叠所用倍率（已含 9.4d：方括号只作用攻方） */
  attackerMultiplierByHex: { hex: HexRef; armor: number; mech: number; other: number }[]
}

/**
 * 9.3b / 9.4b / 9.4c：地形宣布
 *
 *   - 9.4b「防御方玩家可以为**每一个攻击中的堆叠**选择一种地形来进行修正：可以是防御格内的地形，
 *     或者是该堆叠的攻击穿越的格边地形……只能选择格内或格边地形；这些修正**不能累计**」；
 *   - 9.4c「防御方还可以选择一种地形来修正防御堆叠……**只能选择格内地形**，这一选择也决定了
 *     战斗表的横行使用哪种地形类别」；
 *   - 9.3b 攻击格内的地形**不重要**（末句）。
 */
export function declareBattleTerrain(input: {
  attackers: readonly BattleUnitView[]
  defenders: readonly BattleUnitView[]
  facts: BattleFacts
  /** 攻方逐堆叠宣布（9.4b）；缺省＝全部沿用守方格地形 */
  stackChoices?: readonly StackTerrainChoice[]
  /** 守方防御地形（9.4c）；缺省＝候选集中战斗线最重者（正式对局应由守方手选） */
  defenderTerrain?: string
}): RuleOutcome<BattleTerrainResult> {
  const defendingHex = input.defenders[0]!.hex
  const hexTerrains = [...input.facts.hexTerrainsAt(defendingHex)]

  const defenderTerrain =
    input.defenderTerrain ?? bestCombatTerrainForDefender({ terrainsPresent: hexTerrains })
  if (defenderTerrain === null || !hexTerrains.includes(defenderTerrain))
    return fail('9.4c', `defenderTerrainNotHexTerrain:${String(defenderTerrain)}`)
  const line = combatLineOf(defenderTerrain)
  if (line === null) return fail('9.3c', `noCombatLine:${defenderTerrain}`)

  const attackerTerrainByHex: BattleTerrainResult['attackerTerrainByHex'] = []
  const attackerMultiplierByHex: BattleTerrainResult['attackerMultiplierByHex'] = []
  for (const stack of input.attackers) {
    if (attackerTerrainByHex.some((item) => sameHex(item.hex, stack.hex))) continue
    const choice = input.stackChoices?.find((item) => sameHex(item.hex, stack.hex))
    const resolved =
      choice === undefined
        ? { hex: stack.hex, terrain: defenderTerrain, kind: 'hex' as const }
        : { hex: stack.hex, terrain: choice.terrain, kind: choice.kind }
    const candidates =
      resolved.kind === 'hex'
        ? hexTerrains
        : // 9.4b：格边候选只保留会产生战斗修正的格边地形（河/湖）；
          // 铁路/小路/大路的 TEC attack 行为 ot（不产生数值），只与移动与补给有关（用户 2026-09-13 裁定）
          combatHexsideTerrains(input.facts.hexsideTerrainsBetween(stack.hex, defendingHex))
    if (!candidates.includes(resolved.terrain))
      return fail('9.4b', `stackTerrainNotCandidate:${resolved.terrain}`)
    attackerTerrainByHex.push(resolved)
    attackerMultiplierByHex.push({
      hex: stack.hex,
      armor: attackMultiplier(resolved.terrain, 'armor', 'attacker'),
      mech: attackMultiplier(resolved.terrain, 'mech', 'attacker'),
      other: attackMultiplier(resolved.terrain, 'other', 'attacker'),
    })
  }

  return succeed('9.4', {
    attackerTerrainByHex,
    defenderTerrain,
    combatLine: line,
    attackerMultiplierByHex,
  })
}

/* ────────────────────────────── ⑤ 9.4 / 9.4e / 9.5a / 9.11d 单单位战力 ────────────────────────────── */

/**
 * 9.4e：反坦克效果
 *
 * 「攻击中的装甲或机械化单位的『×2』地形效果，有时会被降低为『×1.5』。当防御方的格内有**相同或更高**
 *   等级的反坦克效果时就会这样。」装甲单位视作重型 AT、不带坦克符号的红标（机械化）视作轻型 AT。
 * 规则书算例：守方只有轻型 AT 时，装甲仍 ×2、装甲掷弹兵改 ×1.5；守方有重型 AT 时两者都 ×1.5。
 */
export function antiTankMultiplier(
  base: number,
  attackerType: AttackerType,
  defenderAtLevel: AtLevel,
): number {
  if (base !== 2) return base
  if (attackerType !== 'armor' && attackerType !== 'mech') return base
  const needed: AtLevel = attackerType === 'armor' ? 'heavy' : 'light'
  return AT_RANK[defenderAtLevel] >= AT_RANK[needed] ? 1.5 : base
}

/**
 * 9.4 / 9.4d / 9.4e / 9.5 / 9.5a / 9.11d：单个单位的战斗值
 *
 * 次序即规则次序：印值 → **模式折算**（通规 5.10b-A / 5.7 / 5.8）→ 地形倍率（9.4d 方括号只作用攻方）
 * → 9.4e 反坦克 → 9.11d 多军力单位减半 → 9.5/9.5a 补给。
 * 9.5a 的三种组合：有战斗补给的断补单位 ×½；没有战斗补给的断补单位**完全无法攻击**、防御 ×¼；
 * 攻方没有战斗补给则**不能攻击**（9.5-A）。
 */
export function unitBattleStrength(input: {
  unit: BattleUnitView
  role: CombatRole
  /** 9.4b/9.4c：该单位适用的地形（攻方逐堆叠、守方用防御格地形） */
  terrain: string
  /** 9.4e：防御格 AT 等级（仅攻方需要） */
  defenderAtLevel?: AtLevel
  /** 9.5：该方本场是否付了战斗补给 */
  combatSupplyPaid: boolean
  /**
   * 专规 4.2b（可选）Effects of Losses：启用时，只剩最后一步的 4 步轴心步兵师
   * **攻 ×1/4、守 ×1/2**；未启用（缺省）⇒ 不加这条倍率
   */
  effectsOfLosses?: boolean
}): { strength: number; rule: string; cannotAttack: boolean } {
  const { unit, role } = input
  if (role === 'attacker' && !canAttackAfterAirTransport(unit.airTransportThisPhase))
    return { strength: 0, rule: '14.9d', cannotAttack: true }
  if (role === 'attacker' && !input.combatSupplyPaid)
    return { strength: 0, rule: '9.5-A', cannotAttack: true }

  /*
   * 通规 5.10b-A / 5.7 / 5.8：模式折算
   *
   * - 通规 5.10b-A：DG 单位的**战斗、轰炸与移动值**都减半（对攻守两个角色都生效）；
   * - 通规 5.7：**预备模式的守方**防御值减半（攻方不受影响）；
   * - 通规 5.8：战略模式的战斗值降为零。
   *
   * ★ 攻方取 `combatMult`、守方取 `defenseMult`——同一单位在两个角色上的倍率不同
   *   （预备守方 ×½ 而预备攻方不变），故**不能**预先折算成一个 `attack` 字段，
   *   必须在按角色取值时就地施加。倍率与后面的各次减半同为乘法，先后无关。
   */
  const effect = modeEffect({
    mode: unit.mode,
    dg: unit.dg,
    releasedFromReserve: unit.releasedFromReserve,
  })
  const modeMultiplier = role === 'attacker' ? effect.combatMult : effect.defenseMult

  const base = attackMultiplier(input.terrain, unit.attackerType, role)
  const terrainMultiplier =
    role === 'attacker'
      ? antiTankMultiplier(base, unit.attackerType, input.defenderAtLevel ?? 'none')
      : base

  let value = unit.attack * modeMultiplier * terrainMultiplier

  // 9.11d：多军力单位的减半（攻方只要有损失；守方损失 ≥ 印值一半）
  if (unit.printedSteps > 1) {
    const lost = unit.printedSteps - unit.steps
    if (role === 'attacker' && lost > 0) value *= 0.5
    if (role === 'defender' && lost >= unit.printedSteps / 2) value *= 0.5
  }

  /*
   * 专规 4.2b（可选）Effects of Losses：「一个 4 步轴心国步兵师在只剩最后一步时，
   * 进攻 ×1/4、防御 ×1/2」。
   * 判据三项：轴心方 ∧ 步兵 ∧ 印值 4 步；状态一项：当前只剩 1 步。
   * 未启用（缺省）⇒ 本段不执行，值与修前完全相同。
   */
  if (
    input.effectsOfLosses === true &&
    unit.side === 'axis' &&
    unit.branch === 'infantry' &&
    unit.printedSteps === 4 &&
    unit.steps === 1
  ) {
    value *= role === 'attacker' ? 0.25 : 0.5
  }

  // 9.5：守方未付（或无补给）⇒ ½；9.5a：断补 ⇒ 再 ½（无战斗补给的断补守方 = ¼）
  if (role === 'defender' && !input.combatSupplyPaid) value *= 0.5
  if (unit.outOfSupply) value *= 0.5

  return { strength: value, rule: '9.4', cannotAttack: false }
}

/* ────────────────────────────── ⑥ 9.7 攻防比与列位 ────────────────────────────── */
// 9.7 / 9.7a / 9.7b / 9.1g / 9.14a 的实现见 `combat.ts`，本模块直接复用，不自持第二份口径：
//   battleOdds             9.7 除以较小者 + 通规 4.2 四舍五入 → `N:1` / `1:N`
//   battleRatioLabel       同上口径的标签（显示/日志用）
//   resolveRatioColumnIndex 9.7a 取「≤ 取整后比值」的最大列
//   battleColumnIndex      叠加 9.14a 零战斗值的左右端列特例
// ★ 通规 4.2 是**四舍五入**（小数 ≥ .5 进位），不是向下取整——两处若口径不一，列位会系统性偏移。

/* ────────────────────────────── ⑦ 9.8 奇袭与横移 ────────────────────────────── */

export interface BattleSurpriseResult {
  side: SurpriseSide
  /** 带符号的横移列数（攻方奇袭为正，守方为负，未奇袭为 0） */
  shift: number
  /** 横移后夹取回表内的最终列位（9.1g） */
  columnIndex: number
  clamped: boolean
  detail: string
}

/** 9.8 / 9.1g：奇袭判定与纵列横移 */
export function resolveBattleSurprise(input: {
  die: number
  arDifferential: number
  attackType: SurpriseAttackType
  defenderInHedgehog: boolean
  /** 发生奇袭时的横移骰（1–6） */
  shiftDie?: number
  /** 初始列位（9.7a/9.14a 算出） */
  columnIndex: number
  columnCount: number
}): BattleSurpriseResult {
  const lookup = resolveSurprise({
    die: input.die,
    arDifferential: input.arDifferential,
    attackType: input.attackType,
    defenderInHedgehog: input.defenderInHedgehog,
  })
  const shift = surpriseColumnShift({
    side: lookup.side,
    ...(input.shiftDie === undefined ? {} : { shiftDie: input.shiftDie }),
  })
  const clamped = clampColumnIndex(input.columnIndex + shift.shift, input.columnCount)
  return {
    side: lookup.side,
    shift: shift.shift,
    columnIndex: clamped.index,
    clamped: clamped.clamped,
    detail: shift.detail,
  }
}

/* ────────────────────────────── ⑧ 9.9 战斗掷骰取表 ────────────────────────────── */

/** 9.9 重要提示：修正骰＝2d6 + 攻方 AR − 守方 AR − 环形工事**完整等级**（奇袭只 −1） */
export function battleModifiedDice(input: {
  die: number
  attackerAr: number
  defenderAr: number
  hedgehogLevel: number
}): { modifiedDice: number; rule: '9.9' } {
  if (!Number.isInteger(input.die) || input.die < 2 || input.die > 12)
    throw new RangeError(`[battle] 战斗骰应为 2–12 的两个骰之和，收到 ${input.die}`)
  return {
    modifiedDice: input.die + input.attackerAr - input.defenderAr - input.hedgehogLevel,
    rule: '9.9',
  }
}

/** 9.9：查表得结果（用横移后的列位标签直接取列） */
export function resolveBattleDice(input: {
  die: number
  attackerAr: number
  defenderAr: number
  hedgehogLevel: number
  combatLine: CrtTerrainLine
  /** 横移后的最终列位标签（如 `3:1`） */
  columnLabel: string
}): RuleOutcome<CombatResult> {
  const { modifiedDice } = battleModifiedDice(input)
  const lookup = crtLookup(modifiedDice, input.combatLine, input.columnLabel)
  const parsed = parseCrtResultCell(lookup.code)
  parsed.modifiedDice = modifiedDice
  parsed.terrainLine = input.combatLine
  parsed.ratio = lookup.columnLabel
  return succeed('9.9', parsed)
}

/* ────────────────────────────── ⑨ 9.11 损失 / 9.10 选项 ────────────────────────────── */

/**
 * 9.11 / 9.11a-c：战斗中的军力损失分配
 *
 * 「在战斗中，AR 单位（9.6）必须承受己方**第一点**军力损失。在有多点损失的情况下，所有单位
 *   必须先**各承受一点**损失，然后才能有单位承受第二点损失。」「任何单位承受的军力损失都不能超过
 *   它的可用军力总量」「超出承受范围的损失**忽略**」（9.11b）。
 * 故分布形状由规则锁定（谁先谁后无自由度），本函数给出规范分布。
 */
export function allocateBattleLosses(input: {
  required: number
  units: readonly { id: string; steps: number }[]
  /** 该方用于确定 AR 的单位（9.6）；缺省按输入顺序 */
  arUnitId?: string
  /**
   * 9.11c：此前已承受的军力损失（强制损失已让 AR 单位受过第一点时，选项损失从最少者起分）
   */
  priorLosses?: readonly { unitId: string; steps: number }[]
}): {
  rule: '9.11c'
  allocation: { unitId: string; steps: number }[]
  totalLost: number
  eliminated: string[]
  /** 因超出承受能力而被忽略的损失（9.11b） */
  ignored: number
} {
  const order = [...input.units]
  const priorOf = (unitId: string): number =>
    input.priorLosses?.find((item) => item.unitId === unitId)?.steps ?? 0
  const priorTotal = (input.priorLosses ?? []).reduce((sum, item) => sum + item.steps, 0)
  // 9.11c：只有「本场还没有任何人受过损」时，AR 单位才必须先吃第一点
  if (input.arUnitId !== undefined && priorTotal === 0) {
    const index = order.findIndex((unit) => unit.id === input.arUnitId)
    if (index > 0) order.unshift(order.splice(index, 1)[0]!)
  }
  const remaining = new Map(order.map((unit) => [unit.id, Math.max(0, unit.steps)]))
  const lost = new Map<string, number>()
  let owed = Math.max(0, Math.trunc(input.required))

  // 每一点都给「累计损失最少且还有军力」的单位（平分展开；9.11c）
  while (owed > 0) {
    let pick: (typeof order)[number] | undefined
    let min = Number.POSITIVE_INFINITY
    for (const unit of order) {
      if ((remaining.get(unit.id) ?? 0) <= 0) continue
      const cumulative = priorOf(unit.id) + (lost.get(unit.id) ?? 0)
      if (cumulative < min) {
        min = cumulative
        pick = unit
      }
    }
    if (pick === undefined) break
    remaining.set(pick.id, (remaining.get(pick.id) ?? 0) - 1)
    lost.set(pick.id, (lost.get(pick.id) ?? 0) + 1)
    owed -= 1
  }

  const allocation = order
    .map((unit) => ({ unitId: unit.id, steps: lost.get(unit.id) ?? 0 }))
    .filter((item) => item.steps > 0)
  return {
    rule: '9.11c',
    allocation,
    totalLost: allocation.reduce((sum, item) => sum + item.steps, 0),
    eliminated: order.filter((unit) => (remaining.get(unit.id) ?? 0) <= 0).map((unit) => unit.id),
    ignored: owed,
  }
}

/**
 * 9.10 / 9.10a：选项结算
 *
 * 「选项的数字为受影响的玩家提供了该数量的选择」「可将**撤退格数和损失军力数任意组合**，
 *   但选项总数必须**完全被满足**。例如，损失一点军力加上撤退一格可满足 `o2`。」
 */
export function resolveOptionChoice(input: {
  points: number
  retreatHexes: number
  lossPoints: number
}): RuleOutcome<{ points: number; retreatHexes: number; lossPoints: number }> {
  const { points, retreatHexes, lossPoints } = input
  if (!Number.isInteger(retreatHexes) || retreatHexes < 0)
    return fail('9.10a', `badRetreatHexes:${retreatHexes}`)
  if (!Number.isInteger(lossPoints) || lossPoints < 0)
    return fail('9.10a', `badLossPoints:${lossPoints}`)
  if (retreatHexes * OPTION_POINT_UNIT + lossPoints !== points)
    return fail('9.10a', `optionNotFullySatisfied:${retreatHexes}+${lossPoints}!=${points}`)
  return succeed('9.10a', { points, retreatHexes, lossPoints })
}

/**
 * 9.11a + 9.11c：校验玩家给出的军力损失分配
 *
 * 9.11a「**在 9.11c 的限制范围内**，由**拥有者玩家**决定由哪个或哪些单位承受军力损失。」
 * ⇒ 玩家确实有选择权，只是被 9.11c 的两条**约束**框住：
 *   ① **AR 单位必须承受己方第一点**（有 AR 单位且它还有可用军力时）；
 *   ② **多点损失时，所有单位必须先各承受一点，然后才能有单位承受第二点**（"均匀展开"）。
 * ⇒ 只要满足这两条，**谁多受那一点由拥有者选**（例：三点损失落在三个未受损单位上时，
 *   第一点归 AR 单位，第二、第三点分配给另外两枚中的哪一枚由拥有者定 —— 两种分配都合法）。
 *
 * ★ 批 F 切片 2 修正（§17.94 登记的**过度约束**）：修前本函数要求玩家提交的分配与
 *   「规范分配」**逐单位一致**（`normalized(player) === normalized(canonical)`），
 *   于是"同样是未受损单位之间选谁承受"会被误判违规并报 `9.11c` —— 与 9.11a 的授权冲突。
 *   现在改成**判约束**：
 *     · 逐单位不得超过其可用军力（9.11：「任何单位承受的军力损失都不能超过它的可用的军力总量」）；
 *     · **步数多重集**（把各单位的损失点数排序）必须与规范分配一致 —— 这就是 9.11c 的"均匀展开"；
 *     · AR 单位必须 ≥1（若它还有容量且总损失 ≥1）。
 * ★ 该约束**不适用于**轰炸与撤退造成的军力损失（9.11c 末段：那两种情形玩家可自由指定）。
 */
export function validateBattleLossAllocation(input: {
  required: number
  units: readonly { id: string; steps: number }[]
  arUnitId?: string
  allocation: readonly { unitId: string; steps: number }[]
  /**
   * 9.11c：本场战斗**此前已经承受**的军力损失（强制损失）
   *
   * 用户 2026-12-09 裁定：AR 单位若已在强制损失里受过第一点，选项损失不能再强压给 AR；
   * 均匀展开也要按「此前累计 + 本次分配」算，而不是只看本次分配。
   */
  priorLosses?: readonly { unitId: string; steps: number }[]
}): RuleOutcome<{ allocation: { unitId: string; steps: number }[]; eliminated: string[] }> {
  const known = new Set(input.units.map((unit) => unit.id))
  for (const item of input.allocation) {
    if (!known.has(item.unitId)) return fail('9.11a', `unknownUnit:${item.unitId}`)
    if (!Number.isInteger(item.steps) || item.steps < 0)
      return fail('9.11b', `badSteps:${item.unitId}:${item.steps}`)
  }
  const capacityOf = (unitId: string): number =>
    input.units.find((unit) => unit.id === unitId)?.steps ?? 0
  const priorOf = (unitId: string): number =>
    input.priorLosses?.find((item) => item.unitId === unitId)?.steps ?? 0
  const priorTotal = (input.priorLosses ?? []).reduce((sum, item) => sum + item.steps, 0)

  // ① 逐单位不得超过当前可用军力（9.11 末句；强制损失已从 `steps` 扣掉）
  for (const item of input.allocation) {
    if (item.steps > capacityOf(item.unitId))
      return fail(
        '9.11',
        `lossExceedsUnitSteps:${item.unitId}:${item.steps}>${capacityOf(item.unitId)}`,
      )
  }
  // ② 总量必须等于「本次应付」；9.11b 超出可用军力的部分被忽略，故按容量夹取
  const totalOf = (items: readonly { steps: number }[]): number =>
    items.reduce((sum, item) => sum + item.steps, 0)
  const capacityTotal = input.units.reduce((sum, unit) => sum + Math.max(0, unit.steps), 0)
  const expectedTotal = Math.min(input.required, capacityTotal)
  const chosen = input.allocation.filter((item) => item.steps > 0)
  if (totalOf(chosen) !== expectedTotal)
    return fail(
      '9.11c',
      `lossTotalMismatch:玩家 ${String(totalOf(chosen))} ≠ 应付 ${String(expectedTotal)}`,
    )
  // ③ 均匀展开：按「此前累计 + 本次分配」判，所有还有军力的单位最多只差 1 点
  const finalOf = (unitId: string): number =>
    priorOf(unitId) +
    (capacityOf(unitId) > 0
      ? (input.allocation.find((item) => item.unitId === unitId)?.steps ?? 0)
      : 0)
  const alive = input.units.filter((unit) => unit.steps > 0)
  const finals = alive.map((unit) => finalOf(unit.id))
  /*
   * 9.11c 的前半句是死的：只要有人已经受第二点，就不能还有单位一点没受。
   * 这一条不能靠下面的「吃满容量者豁免」代替 —— 一人吃满全部点数时，余下单位仍是 0，
   * 必须单独判掉（`{3,0,0}`）。
   */
  if (
    expectedTotal > 0 &&
    finals.some((steps) => steps === 0) &&
    finals.some((steps) => steps >= 2)
  )
    return fail('9.11c', `lossAllocationViolatesSpreadRule:${finals.join(',')}`)
  /*
   * 9.11c 的「均匀展开」只约束**还能继续承受损失的单位**：1-step 单位吃完第一点后已无容量，
   * 后续点数只能由其余单位吸收；若仍把它拉进 max−min，任何「1-step + 大单位」的合法分配
   * （包括 `allocateBattleLosses` 自己给出的规范分配）都会被误判违规。
   * 本次分配已吃满该单位剩余军力的，视为本步消灭，不参与均匀差。
   */
  const spreadFinals = alive.flatMap((unit) => {
    const allocated = input.allocation.find((item) => item.unitId === unit.id)?.steps ?? 0
    return allocated >= unit.steps ? [] : [finalOf(unit.id)]
  })
  if (
    expectedTotal > 0 &&
    spreadFinals.length > 1 &&
    Math.max(...spreadFinals) - Math.min(...spreadFinals) > 1
  )
    return fail('9.11c', `lossAllocationViolatesSpreadRule:${spreadFinals.join(',')}`)
  // ④ AR 单位必须承受**本场第一点**；强制损失已经让它受过时不再重复
  const arId = input.arUnitId
  if (arId !== undefined && priorTotal === 0 && expectedTotal >= 1 && capacityOf(arId) >= 1) {
    const arSteps = chosen.find((item) => item.unitId === arId)?.steps ?? 0
    if (arSteps < 1) return fail('9.11c', `arUnitMustTakeFirstLoss:${arId}`)
  }

  /*
   * 返回**玩家给的**分配（这是 9.11a 的授权所在）——只补上没提到的单位（0 点）。
   * `eliminated` 取"按这份分配结算后归零"的单位。
   */
  const eliminated = input.units
    .filter(
      (unit) =>
        (input.allocation.find((item) => item.unitId === unit.id)?.steps ?? 0) >= unit.steps,
    )
    .map((unit) => unit.id)
  return succeed('9.11c', {
    allocation: input.allocation.map((item) => ({ unitId: item.unitId, steps: item.steps })),
    eliminated,
  })
}

/**
 * 9.10c：守方是否可以忽略自己的选项
 *
 * 「如果攻击方已撤退，或无法完成所有选项，则防御方便可忽略他的选项。（但防御方主动希望撤退时，
 *   可以选择结算他的全部选项）。攻击方**始终**必须完成他的所有选项。」
 */
export function defenderMayIgnoreOptions(input: {
  attackerRetreated: boolean
  attackerCompleted: boolean
}): { mayIgnore: boolean; rule: '9.10c'; detail: string } {
  const mayIgnore = input.attackerRetreated || !input.attackerCompleted
  return {
    mayIgnore,
    rule: '9.10c',
    detail: mayIgnore
      ? '攻方已撤退或未能完成全部选项：守方可忽略自己的选项（也可主动结算全部）'
      : '攻方完成全部选项：守方必须结算自己的选项',
  }
}

/**
 * 9.10d / 9.13 / 9.13b：进击标记的判定（**逐单位**）
 *
 * 「9.10d 当战斗结果同时包含选项和进击数字时，攻击方必须把他的**全部选项选为军力损失**才能获得
 *   进击标记；如果攻击方在选项中选择撤退，则**必须忽略**所有的进击结果。」
 * 「9.13 只有实际参与了攻击、且可攻击的单位才能获得进击标记。」
 * 「9.13b 忽略进击结果的情形：A) 攻击单位处于 DG（**非 DG 的攻击单位可正常结算**）；
 *   B) 这次攻击是**突袭**，或是在**进击阶段**中的攻击；C) 攻击单位中任意**两个攻击堆叠不彼此相邻**
 *   ——故为获得进击结果最多只能有**两个**堆叠且必须相邻。」
 *
 * 图表第 2 页：`e# Attackers with action ratings of # or more are exploitation marked` —— 是
 * **逐单位**的判据：参战单位中 AR ≥ e# 且**自身未 DG**者各自获得进击标记。
 * 故本函数返回**可标记的 unitId 清单**，而不是一个总布尔。
 *
 * 战斗级的闸门（无 e# / 突袭 / 非战斗阶段 / 选项全为军力损失 / 攻击格数）先判：它们一旦不满足，
 * **没有**任何单位能获得标记；通过后再逐单位按「AR ≥ e# 且未 DG」判。
 */
export function exploitEligibility(input: {
  /** CRT 结果里的 e#（无则不判） */
  eThreshold: number | undefined
  /** 参战攻方单位及各自的 AR / DG（由调用方从参战单位取，9.13「实际参与攻击」） */
  attackers: readonly { unitId: string; ar: number; dg: boolean }[]
  attackerRetreatedInOptions: boolean
  /** 攻方是否把全部选项都选成了军力损失（9.10d） */
  attackerAllOptionsAsLosses: boolean
  attackType: SurpriseAttackType
  phase: GamePhase
  attackerHexes: readonly HexRef[]
}): RuleOutcome<{ granted: boolean; grantedUnitIds: string[]; reason: string }> {
  const none = (rule: string, reason: string) =>
    succeed(rule, { granted: false, grantedUnitIds: [], reason })

  if (input.eThreshold === undefined) return none('9.13', 'noEResult')
  // 通规 5.9a：原文「获得进击标记的限制见 9.13b」⇒ 本函数的全部限制都是 9.13b 的内容，5.9a 为自指。
  if (input.attackType === 'overrun') return none('9.13b-B', 'overrunNoExploit')
  // 9.13b-B + 辅助卡战斗结果说明：`e#` **只对战斗阶段发起的攻击生效**。
  // 进击阶段也有战斗环节（通规 2.2 的 G 段），但那里的攻击不给进击标记；反应阶段无战斗环节。
  if (input.phase !== 'combat') return none('9.13b-B', 'exploitOnlyInCombatPhase')
  if (input.attackerRetreatedInOptions) return none('9.10d', 'retreatedIgnoresExploit')
  if (!input.attackerAllOptionsAsLosses) return none('9.10d', 'optionsNotAllLosses')
  // 9.13b-C + 战斗结果说明注 4：「涉及**三个或更多攻击格**、或**任意两个不相邻的攻击格**的攻击
  //   永远不产生进击结果」。故为取得进击标记，攻击格至多两个且必须彼此相邻。
  if (input.attackerHexes.length > 2) return none('9.13b-C', 'moreThanTwoStacks')
  if (
    input.attackerHexes.length === 2 &&
    !areAdjacent(input.attackerHexes[0]!, input.attackerHexes[1]!)
  )
    return none('9.13b-C', 'twoStacksNotAdjacent')

  // 9.13 / 9.13b-A：逐单位判
  // 火炮的印刷攻击值为 0（无进攻能力），不会被列入参战攻方，故这里不需要额外的“火炮”分支
  const qualified = input.attackers.filter((unit) => unit.ar >= input.eThreshold!)
  const grantedUnitIds = qualified.filter((unit) => !unit.dg).map((unit) => unit.unitId)
  if (grantedUnitIds.length > 0)
    return succeed('9.13', { granted: true, grantedUnitIds, reason: 'ok' })
  if (qualified.length > 0) return none('9.13b-A', 'attackerDg')
  return none('9.13', 'arBelowThreshold')
}

/* ────────────────────────────── ⑩ 9.12 撤退与 9.12g 推进 ────────────────────────────── */

/** 撤退事实（注入） */
export interface RetreatFacts {
  /** 9.12f：该格是否有敌方战斗单位（撤退不可穿越战斗开始时含敌方战斗单位的格） */
  enemyCombatUnitAt(hex: HexRef, side: Side): boolean
  /**
   * 9.12f：该格在**战斗开始时**是否含敌方战斗单位
   *
   * ★ 用户 2026-11-12 裁定：**该格对撤退方是不可通行格**——撤退路径搜索直接排除，
   *   不是「穿越后判消灭」。理由：进入守方单位所在格叫挺进（advance），撤退不是挺进；
   *   对照 9.12 第三 bullet：「必须撤退时穿越敌方占据格 ⇒ 消灭该单位」，两者不冲突：
   *   先按「不可通行」找路，若排除后一个落点都没有，才走 9.12 的消灭兜底。
   *   未提供时视为无此信息（仅调用方没有战斗开始快照时）。
   */
  startOfCombatEnemyCombatUnitAt?(hex: HexRef, side: Side): boolean
  /** 9.12e：该格是否在敌方未抵消 ZOC 内 */
  inEnemyZocAt(hex: HexRef, side: Side): boolean
  /**
   * 9.12 / 9.1f：该格是否禁止该机动类型进入（穿禁入地形者被消灭）
   *
   * `from` 给出「从哪一格进入」，用于 9.1f 的「只能沿路进入」：沼泽等对轮式/履带是 P，
   * 但**该格边有可走的路时**允许沿路进入（TEC 星号 / 9.1f 原文）。省略 `from` 时按
   * 「不借道路」判（旧口径：一律禁入），供没有路径上下文的调用方使用。
   */
  prohibitedFor(mobility: MobilityType, hex: HexRef, from?: HexRef): boolean
  /** 9.12e：「恰好」在该格的友方战斗单位（一并 DG） */
  friendlyCombatUnitsAt(hex: HexRef, side: Side): readonly string[]
  /** 9.12b：该单位在任何模式下都不可移动（被迫撤退时直接摧毁） */
  immobile(unitId: string): boolean
  /**
   * 9.12c：**战斗开始时**敌方战斗单位所在格（方向判据的参考点）
   *
   * 原文：撤退「应大致背离参与本场战斗的敌方单位」。本函数用于排除「撤到进攻方背后」的落点：
   * 若起点→落点的最短路径必经某个敌方格，则该落点属于背后，规划时剔除。
   * 调用方给的是**战斗开始时该方全部敌方战斗单位**所在格（战斗开始时参战者的超集；
   * 非参战者若恰在撤退走廊上，其格本身也是 9.12f 的不可通行格，不会误放行）。
   * 省略即不做方向过滤（既有调用/单测行为不变）。
   */
  enemyCombatHexesAtStart?(side: Side): readonly HexRef[]
  /**
   * 剧本**活动区**（用户 2026-11-15 口径：范围外不可进入）
   *
   * ⇒ 撤退路径与落点一律排除活动区外的格（与禁入地形同级处理），不另造提示。
   * 省略即全图不限（既有剧本行为不变）。
   */
  outsidePlayArea?(hex: HexRef): boolean
}

export interface RetreatResult {
  rule: string
  unitId: string
  /** 撤退落点；null＝被消灭 */
  hex: HexRef | null
  destroyed: boolean
  /**
   * 被消灭的原因（仅 `destroyed: true` 时有值；供界面/日志明示）
   *
   * - `noLanding`：排除不可通行格后一个落点都没有，按 9.12 第三 bullet 兜底消灭；
   * - `mustCrossEnemyOrProhibited`：路径必须穿过当前敌方战斗单位格或禁入地形（9.12 第三 bullet）；
   * - `impassableStartOfCombat`：路径进入战斗开始时敌方战斗单位所在格（9.12f，用户 2026-11-12 裁定为不可通行）；
   * - `immobile`：任何模式下都不可移动（9.12b）；
   * - `stratZoc`：战略模式进入敌方 ZOC（通规 5.8a）。
   */
  reason?: RetreatDestructionReason
  /** 撤退后是否 DG（9.12a 的 2 格规则 / 9.12e 进入敌方 ZOC） */
  gainsDg: boolean
  /** 9.12e：与撤退单位同格的友方战斗单位一并 DG */
  dgCompanions: string[]
  /** 9.12e：撤退堆叠在进入 ZOC 前已有 DG 单位 ⇒ 额外损失 1 军力（由拥有者从这些单位中选） */
  extraLoss: number
  /**
   * 9.12：结束格与起始格的**直线距离**是否等于完整撤退距离
   *
   * 「撤退结束格与其开始撤退的格的**直线距离**，必须等于上述的格数，这被称为『完整撤退距离』；
   *   撤退的路径不一定要是直线，它可以之字形避开禁入地形，但**最后进入的格**必须满足该距离要求。」
   * 为 false 时该撤退不合法，命令层应拒绝该落点（本函数仍给出沿路径的中间态，便于界面提示）。
   */
  fullRetreatDistanceMet: boolean
}

/** 撤退被消灭的原因（见 `RetreatResult.reason`） */
export type RetreatDestructionReason =
  | 'noLanding'
  | 'mustCrossEnemyOrProhibited'
  | 'impassableStartOfCombat'
  | 'immobile'
  | 'stratZoc'
  /** 剧本活动区：撤退路径进入活动区外的格（用户 2026-11-15 口径：不可进入） */
  | 'outsidePlayArea'

/**
 * 9.12 / 9.12a-f：单个单位的撤退
 *
 *   9.12 撤退结束格与起始格的直线距离必须等于完整撤退距离；路径可之字形避开禁入地形；
 *        必须穿过**当前**敌方占据格或禁入地形者被**消灭**；
 *   9.12a 撤退 2 格及以上时，进入**第 2 格**的瞬间承受一次 DG；
 *   9.12b MA 为 0 的单位可先切到移动模式；在任何模式下都不可移动者**直接消灭**；
 *   9.12e 进入敌方 ZOC 立即 DG，且「恰好」在该格的友方战斗单位一并 DG；若撤退堆叠中任何单位在
 *         进入 ZOC **之前**已是 DG，则该堆叠**损失一点军力**（从这些 DG 单位中选）。
 *         ★ 次序要点：9.12a 的 DG 是在**进入第 2 格那一刻**才获得，故第 2 格本身即 ZOC 格时
 *         不构成「进入 ZOC 之前已 DG」，不触发该额外损失；且该损失是**每次撤退至多 1 点**
 *         （原文作「该堆栈损失一点军力」）；
 *   9.12f **战斗开始时**含敌方战斗单位的格对撤退方**不可通行**（用户 2026-11-12 裁定：
 *         进入守方单位所在格叫挺进，撤退不是挺进）。规划器不会产出这种路径；若直接调用本函数
 *         硬塞入这样的路径，按不可通行处理（`rule: '9.12f'`），不当作「穿越即消灭」的合法撤退。
 */
export function resolveRetreat(input: {
  unit: {
    id: string
    side: Side
    hex: HexRef
    mobility: MobilityType
    dg: boolean
    /** 通规 5.8a：该单位处于战略模式（不得撤退进入敌方 ZOC，被迫如此 ⇒ 被摧毁） */
    strat?: boolean
  }
  /**
   * 撤退路径（含落点、不含起始格）
   *
   * 9.12（用户 2026-11-12 裁定）：路径长度**可以大于**完整撤退距离 N（之字形避开禁入地形后
   * 延长到满足距离的格）；真正要校验的是**终点与起撤格的直线距离 === N**。
   * 未给 `distance` 时退回旧口径（N = 路径长度），供只测单步 DG/ZOC 的调用方使用。
   */
  path: readonly HexRef[]
  facts: RetreatFacts
  /** 完整撤退距离 N（9.10a 的撤退格数）；缺省＝路径长度（兼容旧调用） */
  distance?: number
}): RetreatResult {
  const { unit, path, facts } = input
  const requiredDistance = input.distance ?? path.length
  const lastHex = path.length === 0 ? unit.hex : path[path.length - 1]!
  // 9.12：结束格与起始格的**直线距离**必须等于完整撤退距离 N（不是路径长度）
  const fullRetreatDistanceMet = hexDistance(unit.hex, lastHex) === requiredDistance
  const base = {
    unitId: unit.id,
    dgCompanions: [] as string[],
    extraLoss: 0,
    fullRetreatDistanceMet,
  }
  if (facts.immobile(unit.id))
    return {
      ...base,
      rule: '9.12b',
      hex: null,
      destroyed: true,
      reason: 'immobile',
      gainsDg: false,
    }

  let current = unit.hex
  let dg = unit.dg
  let extraLoss = 0
  let dgCompanions: string[] = []

  for (let index = 0; index < path.length; index += 1) {
    const next = path[index]!
    // 剧本活动区（用户 2026-11-15 口径）：范围外不可进入 ⇒ 硬塞进来的路径按不可通行处理
    if (facts.outsidePlayArea?.(next) === true)
      return {
        ...base,
        rule: '剧本·活动区',
        hex: null,
        destroyed: true,
        reason: 'outsidePlayArea',
        gainsDg: false,
        extraLoss,
        dgCompanions,
      }
    // 9.12f（用户 2026-11-12 裁定）：战斗开始时敌方战斗单位所在格是**不可通行格**。
    // 规划器已排除；这里只防直接调用硬塞入这种路径。不按「9.12 穿越即消灭」记。
    if (facts.startOfCombatEnemyCombatUnitAt?.(next, unit.side) === true)
      return {
        ...base,
        rule: '9.12f',
        hex: null,
        destroyed: true,
        reason: 'impassableStartOfCombat',
        gainsDg: true,
        extraLoss,
        dgCompanions,
      }
    // 9.12 第三 bullet：必须穿过**当前**敌方占据格或禁入地形 ⇒ 消灭该单位
    if (
      facts.enemyCombatUnitAt(next, unit.side) ||
      facts.prohibitedFor(unit.mobility, next, current)
    )
      return {
        ...base,
        rule: '9.12',
        hex: null,
        destroyed: true,
        reason: 'mustCrossEnemyOrProhibited',
        gainsDg: true,
        extraLoss,
        dgCompanions,
      }
    // 通规 5.8a：「处于战略模式的单位不可移动或撤退进入敌方 ZOC。如果被迫这样做（在撤退中），
    //   则单位会被摧毁」⇒ 一旦路径进入未抵消 EZOC 即被消灭，不再走 9.12e 的 DG 后果。
    if (unit.strat === true && facts.inEnemyZocAt(next, unit.side))
      return {
        ...base,
        rule: '5.8a',
        hex: null,
        destroyed: true,
        reason: 'stratZoc',
        gainsDg: false,
        extraLoss,
        dgCompanions,
      }
    // ★ 次序：9.12e 的「进入 ZOC **之前**是否已 DG」须用进入该格前的状态判定
    //   （9.12a 的 DG 是在**进入该格那一刻**才获得，故第 2 格本身为 ZOC 格时不算「之前已 DG」）
    const dgBeforeEntering = dg
    if (facts.inEnemyZocAt(next, unit.side)) {
      // 9.12e：进入敌方 ZOC ⇒ 立刻 DG；同格友方战斗单位一并 DG；此前已 DG ⇒ 该堆叠损失 1 点军力
      dgCompanions = [...facts.friendlyCombatUnitsAt(next, unit.side)]
      if (dgBeforeEntering) extraLoss = 1
      dg = true
    }
    // 9.12a：进入第 2 格即 DG（放在 ZOC 判定之后，故不影响同格的「之前已 DG」判断）
    if (index + 1 >= RETREAT_DG_MIN_HEXES) dg = true
    current = next
  }

  return {
    rule: '9.12',
    unitId: unit.id,
    hex: current,
    destroyed: false,
    gainsDg: dg,
    dgCompanions,
    extraLoss,
    fullRetreatDistanceMet,
  }
}

/**
 * 9.12c / 9.12e：**堆叠**撤退
 *
 * 9.12c「双方玩家分别撤退自己的单位。撤退单位时，可以以**一整个堆叠**进行撤退，也可以将单位
 *   分开撤退」——故每个单位各给一条路径（整堆叠走同一条路径时各路径相同）。
 * 9.12e 的「额外损失」是**堆叠级**的：「如果撤退的堆叠中有任何单位在进入敌方 ZOC 之前是 DG 的，
 *   则该堆叠损失**一点**军力（由拥有者玩家从撤退中的 DG 单位中选择）」——故一个堆叠每次撤退至多
 *   损失 1 点，而不是逐单位各扣 1 点。**堆叠＝同一格内的单位（通规 4.8）**，故调用方须按起始格分组、
 *   每组调用一次；不要把多个起始格混进同一次调用，否则会把多个堆叠的点数合成 1 点。
 *
 * 调用约定：`facts.friendlyCombatUnitsAt` 只报**恰好在该格**的友方战斗单位（不含正在撤退的这些单位）。
 */
export function resolveStackRetreat(input: {
  units: readonly {
    id: string
    side: Side
    hex: HexRef
    mobility: MobilityType
    dg: boolean
    /** 通规 5.8a：战略模式（不得撤退进入敌方 ZOC，被迫如此 ⇒ 被摧毁） */
    strat?: boolean
  }[]
  /** 各单位的撤退路径（含落点、不含起始格）；长度可 ≥ 完整撤退距离（见 9.12 用户裁定） */
  paths: readonly { unitId: string; path: readonly HexRef[] }[]
  facts: RetreatFacts
  /** 完整撤退距离 N（9.10a 的撤退格数）；缺省时每个单位按自己的路径长度（兼容旧调用） */
  distance?: number
}): {
  rule: string
  results: RetreatResult[]
  /** 9.12e：整堆叠的额外军力损失（至多 1 点）；由拥有者从撤退中的 DG 单位中选承受者 */
  extraLoss: number
  /** 9.12e：与撤退单位同格、被一并 DG 的友方战斗单位（去重） */
  dgCompanions: string[]
} {
  const results: RetreatResult[] = []
  for (const unit of input.units) {
    const entry = input.paths.find((item) => item.unitId === unit.id)
    results.push(
      resolveRetreat({
        unit,
        path: entry?.path ?? [],
        facts: input.facts,
        ...(input.distance === undefined ? {} : { distance: input.distance }),
      }),
    )
  }
  const dgCompanions = [...new Set(results.flatMap((result) => result.dgCompanions))]
  return {
    rule: '9.12c',
    results,
    extraLoss: results.some((result) => result.extraLoss > 0) ? 1 : 0,
    dgCompanions,
  }
}

/**
 * 一个**可撤退落点**的规划结论（供界面把「能退到哪」画到地图上、并让玩家点格即选）
 *
 * 纪律：本类型只是**规划**，不是判定。落点与路径仍要交给 `resolveRetreat` 复核后才生效。
 */
export interface RetreatDestinationPlan {
  /** 落点格 */
  hex: HexRef
  /**
   * 9.12e：**该格**是否在敌方未抵消 ZOC 内（只看落点本身；路径上是否穿 ZOC 见 `outcome.zocEntries`）
   */
  inEnemyZoc: boolean
  /** 起始格 → 落点的合法路径（含落点、**不含**起始格；长度＝完整撤退距离） */
  path: HexRef[]
  /**
   * 9.12 / 9.12b / 通规 5.8a：选这个落点会**被消灭**
   *
   * 情形：撤退必然穿过敌方战斗单位/禁入地形（9.12：「则消灭这些单位」）、该单位在任何模式下
   * 都不可移动（9.12b：「在被迫撤退时会被直接摧毁」），或战略模式单位的路径进入敌方 ZOC
   * （通规 5.8a：「不可移动或撤退进入敌方 ZOC……被迫这样做则单位会被摧毁」）。界面须把这类落点
   * 单独标注，由玩家自负后果。
   */
  forcedDestruction: boolean
  /**
   * 到该落点的**最优结果**（用户 2026-12-12：「显示玩家可撤退的落点和到那一个格子最好的结果」）
   *
   * 玩家必然在规则内选最优路径 ⇒ `path` 即最优路径，这里给出沿该路径逐格结算的结果：
   * 9.12a 第 2 格 DG、9.12e 进 ZOC 的 DG / 堆叠额外损失、9.12 / 9.12b / 通规 5.8a 的消灭。
   * 界面按 `outcome` 上色（而不是只看落点是否在 ZOC），保证「画出来的」与「结算的」同源。
   */
  outcome: RetreatDestinationOutcome
}

/** 到某落点的最优撤退结果（判据与 `resolveRetreat` 同源，不另立一套） */
export interface RetreatDestinationOutcome {
  /** 该单位被消灭（原因见 `reason`，含义同 `RetreatResult.reason`） */
  destroyed: boolean
  reason?: RetreatDestructionReason
  /** 撤退结束时处于 DG（9.12a 的第 2 格 / 9.12e 进入敌方 ZOC） */
  dg: boolean
  /** 9.12e：进 ZOC 前已 DG ⇒ 撤退堆叠额外损失 1 点军力 */
  extraLoss: number
  /** 路径上进入敌方 ZOC 的格数（0＝全程绕开，9.12e 不触发） */
  zocEntries: number
}

/**
 * 9.12 绕行搜索的**确定性长度上限**（实现口径，原文未给上限）
 *
 * 用户 2026-11-12 裁定：
 *   · 撤退路径必须是**简单路径**（不重复经过同一格，禁止在相邻格之间来回踱步凑格数）；
 *   · 终点与起撤格的**直线距离必须正好等于完整撤退距离 N**；
 *   · 路径长度**可以大于 N**（之字形避开禁入地形后延长到满足距离的格）；
 *   · 逐格探索要有确定性上限，超出即判无解。
 *
 * 本实现取 `最长路径 = N + 6`。六格足够绕过一格宽的湖/河/敌方控制带来的常见障碍；
 * 若真实局面需要更长绕行，按「无解」处理并走 9.12 的消灭兜底。该值是实现口径，不是原文数值。
 */
export const RETREAT_PATH_EXTRA_STEPS = 6

/** 格坐标的稳定键（仅供简单路径 visited 集合使用） */
function retreatHexKey(hex: HexRef): string {
  return `${hex.col},${hex.row}`
}

/**
 * 简单路径搜索（私有）：长度在 `[minLength, maxLength]` 内、终点为 `to`、不重复格、全在图内
 *
 * - 先短后长（IDDFS）：第一个找到的长度即最短可行长度，结果确定；
 * - 每步按 `HEX_DIRECTIONS` 固定顺序展开，同一输入永远给同一条路径；
 * - `passable` 负责排除禁入地形 / 敌方格 / 起点；本函数只额外保证「不重复格 + 在图内」。
 */
function simplePathWithin(input: {
  from: HexRef
  to: HexRef
  minLength: number
  maxLength: number
  passable: (from: HexRef, to: HexRef) => boolean
}): HexRef[] | null {
  const { from, to, minLength, maxLength } = input
  if (minLength <= 0 || maxLength < minLength) return null
  /*
   * ★ 不做「终点自身是否可通行」的前置剪枝：9.1f 的禁入判据依赖**进入方向**
   *   （沼泽对履带只有沿路可入），同一个落点可能从一个邻格进得去、从另一个进不去。
   *   终点是否可进由 `walk` 的最后一步用 `passable(current, to)` 判定。
   */
  const path: HexRef[] = []
  const visited = new Set<string>([retreatHexKey(from)])

  const walk = (current: HexRef, depth: number, limit: number): boolean => {
    // 到达终点：只有路径长度达到下限才算数；否则不能再离开再回来（会重复终点）
    if (sameHex(current, to)) return depth >= minLength
    if (depth >= limit) return false
    const remaining = limit - depth
    // 剩余步数不足以走完到终点的直线距离 ⇒ 剪枝
    if (hexDistance(current, to) > remaining) return false
    for (const direction of HEX_DIRECTIONS) {
      const next = neighbor(current, direction)
      if (!isOnMap(next)) continue
      const key = retreatHexKey(next)
      if (visited.has(key)) continue
      if (!input.passable(current, next)) continue
      if (sameHex(next, to) && depth + 1 < minLength) continue
      visited.add(key)
      path.push(next)
      if (walk(next, depth + 1, limit)) return true
      path.pop()
      visited.delete(key)
    }
    return false
  }

  // IDDFS：长度从 minLength 逐格加长到 maxLength；第一个成功即最短
  for (let limit = minLength; limit <= maxLength; limit += 1) {
    path.length = 0
    visited.clear()
    visited.add(retreatHexKey(from))
    if (walk(from, 0, limit)) return [...path]
  }
  return null
}

/** 单调走法搜索（私有）：路径长度恰好 = 直线距离，`passable` 决定是否绕开禁入格 */
function monotonePath(input: {
  from: HexRef
  to: HexRef
  distance: number
  passable: (from: HexRef, to: HexRef) => boolean
}): HexRef[] | null {
  const { from, to, distance } = input
  if (distance <= 0) return null
  if (hexDistance(from, to) !== distance) return null
  // ★ 同 `simplePathWithin`：不再用「终点自身可通行」做前置剪枝（9.1f 的禁入取决于进入方向）
  const path: HexRef[] = []
  const walk = (current: HexRef, remaining: number): boolean => {
    if (remaining === 0) return sameHex(current, to)
    const currentGap = hexDistance(current, to)
    for (const direction of HEX_DIRECTIONS) {
      const next = neighbor(current, direction)
      // 必须更贴近落点一格（单调），保证路径长度恰好等于直线距离
      if (hexDistance(next, to) !== currentGap - 1) continue
      if (!isOnMap(next)) continue
      if (!input.passable(current, next)) continue
      path.push(next)
      if (walk(next, remaining - 1)) return true
      path.pop()
    }
    return false
  }
  return walk(from, distance) ? [...path] : null
}

/**
 * 9.12：求**一条**从 `from` 到 `to` 的合法撤退路径（纯函数，供地图点选落点用）
 *
 * 规则依据（原文 + 用户 2026-11-12 裁定）：
 *   · 「撤退结束格与其开始撤退的格的**直线距离**，必须等于上述的格数」⇒ 先要求
 *     `hexDistance(from, to) === distance`，否则根本不可能合法；
 *   · 「撤退的路径不一定要是直线，它可以之字形避开禁入地形，但最后进入的格必须满足完整撤退距离」
 *     ⇒ 路径长度**可以大于 N**；先找最短的 `N` 步路径（`monotonePath`），
 *     找不到再按 `N+1 … N+RETREAT_PATH_EXTRA_STEPS` 逐步加长（`simplePathWithin`）；
 *   · 简单路径：不重复经过同一格（用户裁定：禁止原地打转凑格数）；
 *   · 9.12f（用户 2026-11-12 裁定）：**战斗开始时**含敌方战斗单位的格是**不可通行格**，
 *     这里直接排除——不是「穿越后判消灭」；
 *   · 9.12 第三 bullet：「必须穿过**当前**敌方占据格或禁入地形者被消灭」⇒ 本函数只给
 *     **不会必死**的路径，找不到就返回 null（必死路径由 `planRetreatDestinations` 另行标注）。
 *
 * 走法顺序固定按 `HEX_DIRECTIONS`，故同一输入永远给出同一条路径（可复算、可测试）。
 * **最优口径**（用户 2026-12-12）：先求全程不进敌方 ZOC 的路径（必要时多走几格绕行），
 * 求不到才允许进 ZOC —— 撤退路径由玩家定，玩家必然在规则允许范围内取最优；故本函数给出的是
 * 「到该落点的最优路径」，而非「随便一条合法路径」。
 */
export function retreatPathTo(input: {
  from: HexRef
  to: HexRef
  /** 完整撤退距离（＝9.10a 选项里的撤退格数）；终点直线距离必须等于它 */
  distance: number
  mobility: MobilityType
  side: Side
  facts: RetreatFacts
}): HexRef[] | null {
  const { from, facts } = input
  if (hexDistance(input.from, input.to) !== input.distance) return null
  const passable = (fromHex: HexRef, toHex: HexRef): boolean =>
    isOnMap(toHex) &&
    !sameHex(toHex, from) &&
    !facts.prohibitedFor(input.mobility, toHex, fromHex) &&
    facts.outsidePlayArea?.(toHex) !== true &&
    !facts.enemyCombatUnitAt(toHex, input.side) &&
    facts.startOfCombatEnemyCombatUnitAt?.(toHex, input.side) !== true
  /*
   * 9.12 路线最优解（用户 2026-12-12）：「显示玩家可撤退的落点和到那一个格子最好的结果」——
   * 撤退路径本身由玩家定，玩家必然在规则允许范围内取最优 ⇒ 规划器直接给**最优路径**：
   *   1. 先求**全程不进敌方 ZOC** 的路径（9.12e 的 DG 与堆叠额外损失因此都不发生）；
   *   2. 求不到（落点本身在 ZOC 内、或 ZOC 封锁了全部走廊）才退回「允许进 ZOC」的路径。
   * 两种都仍是「不穿当前敌方战斗单位/禁入地形」的合法路径；必死路径由 `planRetreatDestinations`
   * 另用回退搜索给出，并逐格结算成 `outcome`。
   */
  const avoidZoc =
    facts.inEnemyZocAt(input.to, input.side) === true
      ? null
      : (monotonePath({
          from: input.from,
          to: input.to,
          distance: input.distance,
          passable: (fromHex, toHex) =>
            passable(fromHex, toHex) && !facts.inEnemyZocAt(toHex, input.side),
        }) ??
        simplePathWithin({
          from: input.from,
          to: input.to,
          minLength: input.distance + 1,
          maxLength: input.distance + RETREAT_PATH_EXTRA_STEPS,
          passable: (fromHex, toHex) =>
            passable(fromHex, toHex) && !facts.inEnemyZocAt(toHex, input.side),
        }))
  if (avoidZoc !== null) return avoidZoc

  const shortest = monotonePath({
    from: input.from,
    to: input.to,
    distance: input.distance,
    passable,
  })
  if (shortest !== null) return shortest
  return simplePathWithin({
    from: input.from,
    to: input.to,
    minLength: input.distance + 1,
    maxLength: input.distance + RETREAT_PATH_EXTRA_STEPS,
    passable,
  })
}

/**
 * 9.12 / 9.12a / 9.12b / 9.12e：罗列某单位在给定撤退格数下的**全部落点**（含路径）
 *
 * 用途：地图优先交互把「安全撤退格 / 有控制区影响的撤退格 / 必被消灭的落点」分别画出来，
 * 玩家点格即选定（`combatInputs.retreatPaths` 需要的就是这里的 `path` 文本）。
 *
 *   · 落点集合＝`hexesWithin(from, distance)` 中**直线距离恰为 distance** 的格（9.12 的完整撤退距离）；
 *   · 逐格先求**最优路径**（`retreatPathTo`：优先绕开敌方 ZOC，允许之字形延长，见其注释），
 *     再用 `resolveRetreat` 逐格结算成 `outcome`（界面显示的「到该格最好的结果」就是它）；
 *   · 求不出再求「只避开不可通行格」的回退路径并标 `forcedDestruction: true`：
 *       - 路径必须穿过**当前**敌方战斗单位格或禁入地形 ⇒ 9.12 第三 bullet 消灭该单位；
 *       - 9.12b 不可移动者被迫撤退 ⇒ 直接摧毁；
 *       - 通规 5.8a 战略模式进入敌方 ZOC ⇒ 摧毁；
 *     这些都属于**规则允许的结果**，故必须可选，否则玩家在「必须撤退」的局面下无路可走。
 *   · 回退路径同样**排除 9.12f 的不可通行格**（用户 2026-11-12 裁定：战斗开始时含敌方战斗单位
 *     的格连走都不能走，不是「穿越即消灭」）。
 *   · 两种路径都求不出者剔除；若某单位**一个落点都没有**，调用方应按 9.12 第三 bullet 走
 *     「无合法落点 ⇒ 消灭」兜底，并在界面明示原因。
 *
 * 结果按 距离 → 列 → 行 排序（与 `hexesWithin` 同口径，确定性）。
 */
export function planRetreatDestinations(input: {
  from: HexRef
  /** 完整撤退距离（＝9.10a 选项里的撤退格数）；≤0 时无落点 */
  distance: number
  mobility: MobilityType
  side: Side
  facts: RetreatFacts
  /**
   * 9.12b：该单位在任何模式下都不可移动
   *
   * ⇒ 它无法「走到」任何落点，但**被迫撤退时会被直接摧毁**（原文），故仍列出纯几何落点并全部
   * 标成 `forcedDestruction: true`，让界面能如实呈现「这一步只能是这个单位被消灭」。
   */
  immobile?: boolean
  /**
   * 通规 5.8a：该单位处于战略模式
   *
   * ⇒ 撤退路径一旦进入敌方 ZOC，该单位**被摧毁**（原文「不可移动或撤退进入敌方 ZOC；
   *   如果被迫这样做（在撤退中），则单位会被摧毁」）。故这类落点全部标 `forcedDestruction`，
   *   并让界面在提示里与 9.12e 的 DG 落点区分开。
   */
  strat?: boolean
  /**
   * 该单位当前是否已 DG（默认 false）
   *
   * 只影响 `outcome.extraLoss`：9.12e 的「进 ZOC 前已 DG ⇒ 堆叠再损 1 点」。落点与路径不受影响。
   */
  dg?: boolean
  /** 该单位 id（供 `facts.immobile` 判定；省略时只认 `immobile` 入参） */
  unitId?: string
  /** 可选的额外禁入判据（如落点已被堆叠占满；由调用方给） */
  blocked?: (hex: HexRef) => boolean
}): RetreatDestinationPlan[] {
  if (input.distance <= 0) return []
  /*
   * 同场复用：同一个 `facts`（一场战斗内由 `createRetreatFacts` 产出的同一对象）下，
   * 「起撤格 + 距离 + 机动 + 阵营 + 不可移动 + 战略」完全相同的单位落点与路径必然相同。
   * 攻方多单位同格撤退时，这一条把 N 份全组合路径搜索压成 1 份（9.12 的判据一处未改）。
   * `blocked` 是调用方给的额外禁入判据，无法用本缓存表达 ⇒ 带 `blocked` 时不走缓存。
   */
  const cacheable = input.blocked === undefined
  const cacheKey = cacheable ? retreatDestinationCacheKey(input) : ''
  if (cacheable) {
    const hit = retreatDestinationCache.get(input.facts)?.get(cacheKey)
    if (hit !== undefined) return hit
  }
  const plans: RetreatDestinationPlan[] = []
  const candidates = hexesWithin(input.from, input.distance, { onMapOnly: true }).filter(
    (hex) =>
      hexDistance(input.from, hex) === input.distance &&
      // 剧本活动区：范围外的格不能作为撤退落点
      input.facts.outsidePlayArea?.(hex) !== true,
  )
  // 回退路径（必死）仍须排除 9.12f 的不可通行格；当前敌方/禁入地形允许穿过（穿过后按 9.12 消灭）
  const doomedPassable = (_fromHex: HexRef, toHex: HexRef): boolean =>
    isOnMap(toHex) &&
    !sameHex(toHex, input.from) &&
    input.facts.outsidePlayArea?.(toHex) !== true &&
    input.facts.startOfCombatEnemyCombatUnitAt?.(toHex, input.side) !== true
  /*
   * 逐格结算用的事实：`outcome` 里的 9.12b 由 `resolveRetreat` 经 `facts.immobile(unit.id)` 判。
   * 调用方没给 `unitId` 时，实现层对未知 id 的默认值可能是 true（workbench 的 `immobileById`
   * 就按「查不到即不可移动」）⇒ 这里用入参 `immobile` 覆盖，避免把「不知道是谁」当成不可移动。
   */
  const settleFacts: RetreatFacts =
    input.unitId === undefined
      ? { ...input.facts, immobile: () => input.immobile === true }
      : input.facts
  for (const hex of candidates) {
    if (input.blocked?.(hex) === true) continue
    const clean = retreatPathTo({
      from: input.from,
      to: hex,
      distance: input.distance,
      mobility: input.mobility,
      side: input.side,
      facts: input.facts,
    })
    const path =
      clean ??
      monotonePath({
        from: input.from,
        to: hex,
        distance: input.distance,
        passable: doomedPassable,
      }) ??
      simplePathWithin({
        from: input.from,
        to: hex,
        minLength: input.distance + 1,
        maxLength: input.distance + RETREAT_PATH_EXTRA_STEPS,
        passable: doomedPassable,
      })
    if (path === null) continue
    /*
     * 逐格结算（用户 2026-12-12）：与确认撤退走**同一个** `resolveRetreat`，
     * 界面标出的「到该格最好的结果」＝实际结算所得（9.12a 第 2 格 DG、9.12e 的 DG/额外损失、
     * 9.12 / 9.12b / 通规 5.8a 的消灭），不再让界面自己按落点猜。
     */
    const settled = resolveRetreat({
      unit: {
        id: input.unitId ?? 'retreatPlan',
        side: input.side,
        hex: input.from,
        mobility: input.mobility,
        dg: input.dg === true,
        strat: input.strat,
      },
      path,
      facts: settleFacts,
      distance: input.distance,
    })
    const zocEntries = path.filter((step) => input.facts.inEnemyZocAt(step, input.side)).length
    const destroyed = settled.destroyed || input.immobile === true
    plans.push({
      hex,
      inEnemyZoc: input.facts.inEnemyZocAt(hex, input.side),
      path,
      forcedDestruction: clean === null || destroyed,
      outcome: {
        destroyed,
        ...(settled.reason === undefined ? {} : { reason: settled.reason }),
        dg: settled.gainsDg,
        extraLoss: settled.extraLoss,
        zocEntries,
      },
    })
  }
  const result = preferAwayFromEnemy(
    input.from,
    plans,
    input.facts.enemyCombatHexesAtStart?.(input.side) ?? [],
  )
  if (cacheable) {
    let byKey = retreatDestinationCache.get(input.facts)
    if (byKey === undefined) {
      byKey = new Map()
      retreatDestinationCache.set(input.facts, byKey)
    }
    byKey.set(cacheKey, result)
  }
  return result
}

/**
 * 9.12c：撤到「参战敌方单位背后」的落点剔除
 *
 * 判据：起点→落点的**最短路径必经**某个参战敌方战斗单位格（六角格三角等式取等）。
 * 例：守方 18.27、攻方 17.27，落点 16.27 满足 2 = 1 + 1 ⇒ 属于攻方背后，剔除。
 *
 * 只在**存在「非背后且不会必死」的落点**时才剔除；若剔除后一个可活命的落点都没有，
 * 按 9.12c「为避免损失，允许弯曲『本地后方』的定义」保留原表（含必死兜底与背后落点）。
 */
function preferAwayFromEnemy(
  from: HexRef,
  plans: RetreatDestinationPlan[],
  enemies: readonly HexRef[],
): RetreatDestinationPlan[] {
  if (enemies.length === 0) return plans
  const isBehind = (hex: HexRef): boolean =>
    enemies.some(
      (enemy) =>
        !sameHex(enemy, from) &&
        !sameHex(enemy, hex) &&
        hexDistance(from, hex) === hexDistance(from, enemy) + hexDistance(enemy, hex),
    )
  const cleanAway = plans.filter((plan) => plan.forcedDestruction !== true && !isBehind(plan.hex))
  if (cleanAway.length === 0) return plans
  return plans.filter((plan) => plan.forcedDestruction === true || !isBehind(plan.hex))
}

/**
 * 9.12 落点规划的**同场复用**缓存
 *
 * 值只按事实对象身份存放：`createRetreatFacts` 每次盘面/单位变化都产出**新对象**，
 * 因此「同一场战斗内同一份事实」必然对应同一批落点；对象被回收时缓存随之消失（WeakMap）。
 * 缓存里的数组只被读、不被改（调用方只做筛选与展示）。
 */
const retreatDestinationCache = new WeakMap<RetreatFacts, Map<string, RetreatDestinationPlan[]>>()

/** 缓存键：同一份事实下，这些输入相同 ⇒ 落点与路径必然相同 */
function retreatDestinationCacheKey(input: {
  from: HexRef
  distance: number
  mobility: MobilityType
  side: Side
  immobile?: boolean
  strat?: boolean
  dg?: boolean
}): string {
  return [
    `${String(input.from.col)},${String(input.from.row)}`,
    String(input.distance),
    input.mobility,
    input.side,
    input.immobile === true ? 'immobile' : '-',
    input.strat === true ? 'strat' : '-',
    // `outcome.extraLoss` 取决于该单位进 ZOC 前是否已 DG（9.12e）⇒ 必须入键
    input.dg === true ? 'dg' : '-',
  ].join('|')
}

/**
 * 9.12g：战后推进
 *
 * 「如果**所有**防御方单位都被摧毁或撤退，则攻击单位就可以进入防御方所在格。」
 *   A) 只有**消耗了战斗补给**的单位（含战斗值为零的）才能推进；
 *   B) 如果攻击方在**选项中选择了撤退**，则无法推进；
 *   C) 战后推进可夺取或摧毁敌方舰船、飞机与非战斗单位（走 9.14 判定）；
 *   D) **成功的突袭后必须**战后推进；常规战斗后由拥有者选择哪些攻击单位推进（可都不推）。
 *
 * 9.12b 末句：「在任何模式下都不可移动的单位，在被迫撤退时会被直接摧毁（**这种单位也无法
 *   战后推进**）」⇒ `candidates[].immobile` 为真者即便付过战斗补给也不得推进。
 */
export function resolveAdvanceAfterCombat(input: {
  attackType: SurpriseAttackType
  /** 防御格是否已无防御方单位（全被消灭或撤退） */
  defendingHexCleared: boolean
  /** 攻方是否在选项中选择了撤退 */
  attackerRetreated: boolean
  /** 候选推进单位（须为已付战斗补给者；`immobile` ＝ 9.12b 的不可移动单位） */
  candidates: readonly { id: string; paidCombatSupply: boolean; immobile?: boolean }[]
  /** 玩家选择的推进单位（常规战斗可省略＝不推进） */
  chosenUnitIds?: readonly string[]
  /**
   * 专规 1.1b：防御格是**敌方安全边缘格**（作为补给源的地图边格）⇒ 不得推进进去
   *
   * 该格「可以被常规战斗攻击，但不可被突袭（因为可能需要推进）」——故常规战斗下攻方只能不推进，
   * 而突袭本就不会被允许发起到这种格上（进入判据在 `move.isEnemySafeEdgeHex` 已拦）。
   */
  advanceIntoForbiddenHex?: boolean
  /**
   * 剧本活动区（用户 2026-11-15 口径）：防御格在活动区外 ⇒ 不得推进进去
   *
   * 与 `advanceIntoForbiddenHex` 同形：合法的「无人推进」结果，不是错误。
   */
  advanceIntoOutsidePlayArea?: boolean
}): RuleOutcome<{ advanceUnitIds: string[]; mandatory: boolean }> {
  if (input.attackerRetreated) return fail('9.12g-B', 'attackerRetreatedNoAdvance')
  if (!input.defendingHexCleared) return succeed('9.12g', { advanceUnitIds: [], mandatory: false })
  // 专规 1.1b：安全边缘格不可进入 ⇒ 不推进
  if (input.advanceIntoForbiddenHex === true)
    return succeed('专规 1.1b', { advanceUnitIds: [], mandatory: false })
  // 剧本活动区：范围外不可进入 ⇒ 不推进
  if (input.advanceIntoOutsidePlayArea === true)
    return succeed('剧本·活动区', { advanceUnitIds: [], mandatory: false })
  // 9.12g-A + 9.12b：付过战斗补给 **且** 并非「任何模式下都不可移动」
  const eligible = input.candidates.filter(
    (unit) => unit.paidCombatSupply && unit.immobile !== true,
  )
  const chosen = input.chosenUnitIds ?? []
  if (
    chosen.some((id) => input.candidates.some((unit) => unit.id === id && unit.immobile === true))
  )
    return fail('9.12b', 'immobileUnitCannotAdvance')
  if (input.attackType === 'overrun') {
    // ★ B33：无人可推（候选为空）是**合法结果**；有候选却没人付过补给才拒（见 9.12g-A）
    if (input.candidates.length === 0)
      return succeed('9.12g-D', { advanceUnitIds: [], mandatory: true })
    if (eligible.length === 0) return fail('9.12g-A', 'noUnitPaidCombatSupply')
    return succeed('9.12g-D', { advanceUnitIds: eligible.map((unit) => unit.id), mandatory: true })
  }
  if (chosen.some((id) => !eligible.some((unit) => unit.id === id)))
    return fail('9.12g-A', 'chosenUnitDidNotPayCombatSupply')
  return succeed('9.12g', { advanceUnitIds: [...chosen], mandatory: false })
}

/* ────────────────────────────── 工具与流程清单 ────────────────────────────── */

function sameHex(a: HexRef, b: HexRef): boolean {
  return a.col === b.col && a.row === b.row
}

/** 六角格邻接（复用 hex-geometry 的唯一几何实现） */
function areAdjacent(a: HexRef, b: HexRef): boolean {
  return HEX_DIRECTIONS.some((direction) => sameHex(neighbor(a, direction), b))
}

/** 9.2 九步流程的机器可读清单（供界面与日志按序提示；顺序即规则要求的结算顺序） */
export const BATTLE_SEQUENCE: readonly { step: string; rule: string; note: string }[] = [
  { step: 'composition', rule: '9.1', note: '攻方选择攻击格与防御格' },
  { step: 'combatSupply', rule: '9.5', note: '双方消耗战斗补给（守方可选择不付）' },
  { step: 'declareAr', rule: '9.6', note: '宣布 AR 单位：攻方先、守方后' },
  { step: 'declareTerrain', rule: '9.4', note: '守方宣布地形并确定初始攻防比' },
  { step: 'surprise', rule: '9.8', note: '掷 2 骰判奇袭并按 9.8 横移纵列' },
  { step: 'battleDice', rule: '9.9', note: '掷 2 骰 + DRM − 工事等级查战斗表' },
  { step: 'losses', rule: '9.11', note: '结算损失：攻方先、守方后，自 AR 单位起' },
  { step: 'options', rule: '9.10', note: '结算选项：撤退格数与损失军力任意组合' },
  { step: 'retreat', rule: '9.12', note: '撤退（含 DG 与敌方 ZOC 效果）' },
  { step: 'advance', rule: '9.12g', note: '防御格已空且攻方未撤退 ⇒ 战后推进' },
]
