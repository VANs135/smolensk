import { rulesConstants } from '@/data'
import type { Side } from '@/data'

import { HEX_DIRECTIONS, areAdjacent, hexDistance, neighbor, sameHex } from '../hex-geometry'
import { OVERRUN_MP_COST } from './combat'
import { bridgedCrossing } from './construction'
import type {
  MoveContext,
  MoveRejectReason,
  MoveUnitView,
  ReachableHex,
  ReachabilityResult,
  StepFailure,
  StepOutcome,
} from './move-types'
import {
  canMoveInPhase,
  exertsZoc,
  hasMarker,
  maMultiplier,
  mustEndMoveInSupply,
  type ModeState,
  type MovementSegmentPhase,
} from './modes'
import { STACKING_LIMIT_RE } from './movement'
import { insidePlayArea } from './play-area'
import { limitAirTransportMa } from './air-unit-movement'
import { checkLegality, type LegalityUnit, type LegalityViolation } from './legality'
import { selectMovementTerrain, type HexsideCrossing } from './terrain'
import { isInEnemyZoc, projectsZoc, zocEntryEffect, type ZocSource } from './zoc'
import { zocAffectsAction, type ZocAction } from './zoc-effects'

/**
 * 地面移动的执行与可达性（OCS 6.0 / 6.1 / 6.2 + 通规 4.5a-A + 4.5b + 8.1）
 *
 * 本模块只做**移动**：取费、逐步合法性、可达格集合、突袭资格（突袭的战斗结算属 8.0/9.x）。
 * 一律纯函数；地图事实由 MapFacts 注入（默认实现 map-facts.ts）；数值全部来自 rules-constants.json。
 *
 * ## 条文索引（中文规则书）
 *   - 6.0    移动阶段/反应阶段/进击阶段各有移动环节；满足 MA、模式、燃料、地形才可移动
 *   - 6.1a   MP：每进入一格、每穿越一格边都要消耗 MP
 *   - 6.1b   MA：一个阶段可消耗的 MP 总量；SP/港口/空军基地/环形工事无 MA，不可移动或撤退
 *   - 6.1c   最小移动：允许移动且 MA>0 时，MP 不足也总能走一格；不能用于突袭、不能违反模式限制、不能进/穿禁入地形
 *   - 6.1d   互逆性：能从 A 进 B ⇔ 能从 B 进 A
 *   - 6.1h   减少后的 MA 永不取整
 *   - 6.2a   沿连续道路移动 → 付道路费率并忽略格/格边其他地形（同格内所有道路铁路视为相连）
 *   - 6.2b   格边地形消耗与进入格消耗相加；沿路时忽略格边地形
 *   - 6.2c   不能进入或穿越禁入的格与格边（除非桥梁或道路）；被迫者摧毁
 *   - 6.2d   格内多地形取最贵；符号有无即算
 *   - 通规 4.5a-A 轮式 MP 单位进入未抵消敌方 ZOC 必须停止或突袭
 *   - 通规 4.5b   抵消：格内有友方战斗单位（该单位本阶段起不得再消耗 MP）
 *   - 8.1/8.1a/8.1b/8.1c  突袭资格：阶段开始时同格堆叠的可攻击单位、战斗/移动/进击模式、
 *                          3 MP/次、进入格 MP ≤ 3、不得借道路桥梁降费或否定禁入地形
 *   - 12.5a  使用轮式/履带 MP 的战斗单位要消耗 MP 必须先付燃料
 *   - 通规 5.8b   战略模式单位必须在当前拥有追溯补给的格内结束移动
 */

/* ────────────────────────────── 常量 ────────────────────────────── */

/** 突袭允许的「进入格」MP 上限（8.1b；突袭每次 3 MP 的费用见 combat.ts 的 OVERRUN_MP_COST） */
export const OVERRUN_MAX_ENTRY_MP = rulesConstants.combat.overrunMaxEntryMp

/* ────────────────────────────── 基础视图工具 ────────────────────────────── */

/** 单位 → 模式状态（与 state-types 字段一一对应） */
function modeStateOf(unit: MoveUnitView): ModeState {
  return {
    mode: unit.mode,
    orientation: unit.orientation,
    dg: unit.dg,
    exploit: unit.exploit,
    releasedFromReserve: unit.releasedFromReserve,
  }
}

/** 本阶段该单位的可用 MA（模式修正 + 剧本修正 + 专规 4.2c 最省供油修正；6.1h 永不取整） */
export function availableMa(unit: MoveUnitView, phase: MovementSegmentPhase): number {
  return limitAirTransportMa(
    unit.ma *
      maMultiplier(modeStateOf(unit), phase) *
      (unit.scenarioMaFactor ?? 1) *
      (unit.fuelMaFactor ?? 1),
    unit.airTransportThisPhase,
  )
}

/**
 * 12.5a：是否需要燃料才能消耗 MP
 *
 * 「使用轮式 MP 或履带 MP 的**战斗单位**要消耗 MP 的话，玩家必须消耗燃料补给，否则不能消耗任何 MP」；
 * 「其他类型的单位或功能（如步行单位、卡车、舰船、飞机、补给拖取、补给投递）永远不需要消耗燃料补给」。
 * 故判据 = 战斗单位 ∧ 机动类型为 truck/track。
 */
export function requiresFuel(unit: MoveUnitView): boolean {
  return unit.isCombat && (unit.mobility === 'truck' || unit.mobility === 'track')
}

/**
 * 由单位视图汇总 ZOC 来源（通规 4.5：战斗模式 + 可攻击 + 非断补）
 *
 * ★ 「是否处于战斗模式」一律交给 modes.exertsZoc 裁定（基础模式 + 层叠标记 → ZOC 规则），
 *   本处不自行从 `unit.mode` 推导：那样会漏掉 **进击保留基础模式**（通规 5.9c），
 *   也会把**已释放的预备**误判成仍在预备模式（通规 5.7b 释放即回战斗/移动模式）。
 */
export function zocSourcesOf(units: readonly MoveUnitView[]): ZocSource[] {
  const sources: ZocSource[] = []
  for (const unit of units) {
    if (unit.hex === null) continue
    sources.push({
      hex: unit.hex,
      side: unit.side,
      attackCapable: unit.attackCapable,
      inCombatMode: exertsZoc(modeStateOf(unit)),
      hasTraceSupply: unit.hasTraceSupply,
    })
  }
  return sources
}

/**
 * 通规 4.5b：该格的敌方 ZOC 是否被己方战斗单位抵消
 *
 * 「如果某一格内包含友方战斗单位，则该格内的敌方 ZOC 会被抵消。」
 *
 * ★ 用户 2026-11-30 裁定：取消“垫人承诺”这道前台开关——进入敌方 ZOC 的移动本来就被
 *   通规 4.5a 强制停止，站在这格里的己方战斗单位本身就是抵消者，按钮只是把既成事实再登记一遍。
 *   故判据回到条文原样：**格内有己方战斗单位即抵消**（与 `trace-supply` 同一口径）。
 * ★ `excludeIds`：正在被判定/正在移动的单位不算自己的抵消者。否则站进敌 ZOC 的轮式单位
 *   会抵消自己的 ZOC，「通规 4.5a：进入后须停 / 突袭挺进后不得离开」整条失效。
 */
export function zocNegatedAt(
  context: MoveContext,
  hex: { col: number; row: number },
  movingSide: Side,
  excludeIds: readonly string[] = [],
): boolean {
  return context.units.some(
    (unit) =>
      unit.side === movingSide &&
      unit.isCombat &&
      unit.hex !== null &&
      !excludeIds.includes(unit.id) &&
      sameHex(unit.hex, hex),
  )
}

/**
 * 该格是否处于敌方 ZOC（通规 4.5），已计入 4.5b 抵消
 *
 * 注意 通规 4.5a-A 的另一半：「在某个阶段开始时就在敌方 ZOC 内的单位，可以使用轮式 MP 离开该格」
 * —— 那只影响「进入」判定，不影响本函数对格的描述。
 */
export function inEnemyZocAt(
  context: MoveContext,
  hex: { col: number; row: number },
  movingSide: Side,
  facts?: MoveStepFacts,
  excludeIds: readonly string[] = [],
): boolean {
  return inEnemyZocForAction(context, hex, movingSide, 'truckMovement', facts, excludeIds)
}

/** 通规 4.5a：原始投射与合法抵消分别保留，再按动作类别裁决。 */
export function inEnemyZocForAction(
  context: MoveContext,
  hex: { col: number; row: number },
  side: Side,
  action: ZocAction,
  facts?: MoveStepFacts,
  excludeIds: readonly string[] = [],
): boolean {
  if (facts !== undefined && facts.side === side) {
    return zocAffectsAction(action, facts.rawEnemyZocAt(hex), facts.zocNegatedAt(hex, excludeIds))
  }
  const enemySide = side === 'axis' ? 'soviet' : 'axis'
  return zocAffectsAction(
    action,
    isInEnemyZoc(hex, enemySide, zocSourcesOf(context.units)),
    zocNegatedAt(context, hex, side, excludeIds),
  )
}

/**
 * 专规 1.1b：该格是否为「**敌方**安全边缘格」（对 `movingSide` 而言不可进入）
 *
 * 数据来自剧本给出的补给源清单（专规 2.1/3.1），由调用方按归属分成两组放进 `MoveContext`；
 * 未提供即不施加该检查（宁可少判，也不臆造一张边缘格表）。
 */
export function isEnemySafeEdgeHex(
  context: MoveContext,
  hex: { col: number; row: number },
  movingSide: Side,
): boolean {
  const lists = context.safeEdgeHexesBySide
  if (lists === undefined) return false
  const enemySide: Side = movingSide === 'axis' ? 'soviet' : 'axis'
  const list = enemySide === 'axis' ? lists.axis : lists.soviet
  return list.some((item) => sameHex(item, hex))
}

/**
 * 该格是否处于敌方 ZOC（通规 4.5）**且不计 4.5b 抵消**（9.12e 专用）
 *
 * 9.12e：「当一个战斗单位撤退进入一个敌方 ZOC 时，会立即切换为 DG 模式……此 ZOC 效果
 *   **无法被友方战斗单位『抵消』**，也不受地形影响。」
 *
 * ⇒ 撤退判定必须绕开 通规 4.5b 的抵消（撤退是无计划移动，友军「保护」并不能避免混乱），
 *   故本函数与 `inEnemyZocAt` 的唯一差别就是**不接受** `friendlyCombatUnitInHex` 抵消。
 */
export function inEnemyZocForRetreat(
  context: MoveContext,
  hex: { col: number; row: number },
  movingSide: Side,
): boolean {
  return inEnemyZocForAction(context, hex, movingSide, 'retreat')
}

/**
 * 格内**同方战斗单位**的 RE 合计（通规 4.8 / 4.8a）
 *
 * 「在一个格中，允许堆叠的**战斗单位**合计上限为 10RE。任意数量的 SP 或运输点数都可以堆叠在
 *   同一格中」→ 只计战斗单位，且只计请求方自己的单位（敌我同格属 通规 4.8c 的极少数情形）。
 */
function stackCombatReAt(
  context: MoveContext,
  hex: { col: number; row: number },
  side: Side,
  excludeUnitId?: string,
): number {
  let total = 0
  for (const unit of context.units) {
    if (unit.hex === null || unit.id === excludeUnitId) continue
    if (!unit.isCombat || unit.side !== side) continue
    if (sameHex(unit.hex, hex)) total += unit.re
  }
  return total
}

/** 格内是否有敌方**战斗**单位（6.3b/8.0：须以突袭处理，不能直接走进） */
function hasEnemyCombatUnit(
  context: MoveContext,
  hex: { col: number; row: number },
  movingSide: Side,
): boolean {
  return context.units.some(
    (unit) =>
      unit.hex !== null && sameHex(unit.hex, hex) && unit.side !== movingSide && unit.isCombat,
  )
}

function reject(reason: MoveRejectReason, rule: string, detail?: string): StepFailure {
  return detail === undefined ? { ok: false, reason, rule } : { ok: false, reason, rule, detail }
}

/* ────────────────────── BFS 步进事实（性能优化 A：等价变换） ────────────────────── */

/** 格 → 数字键：地图列/行都在 ±64 内，128 进制定长编码不会碰撞 */
function hexIdOf(hex: { col: number; row: number }): number {
  return hex.col * 128 + hex.row
}

const PAIR_OFFSET = 1 << 14
const PAIR_SPAN = 1 << 15

/** 无序格边键（`hexsideOf` 把 (a,b) 与 (b,a) 归一到同一条边） */
function pairIdOf(a: number, b: number): number {
  const low = Math.min(a, b) + PAIR_OFFSET
  const high = Math.max(a, b) + PAIR_OFFSET
  return low * PAIR_SPAN + high
}

/**
 * 一次 BFS 内复用的**静态步进事实**
 *
 * ★ 等价性：这里只把「同一批事实」算一次，判据仍由 §4.5 / §4.5b / §6.3b / §4.8a /
 *   专规 1.1b / §13.8b 的既有函数给出；`evaluateStepFrom` 在**不传** `facts` 时逐项现算，
 *   单步点击（`evaluateStep`）路径与原实现逐字节一致。
 * ★ 不缓存任何随「时点」变化的事实：`traceSupplyAt` / `hedgehogLevelAt` 仍逐格现问。
 */
export interface MoveStepFacts {
  /** 这份事实属于哪一方（只在 `evaluateStepFrom` 的单位的同方时采用） */
  readonly side: Side
  /** 六邻（不滤边界，顺序同 `HEX_DIRECTIONS`） */
  neighborsOf(hex: { col: number; row: number }): readonly { col: number; row: number }[]
  /** 6.3b：该格有敌方战斗单位 */
  enemyOccupiedAt(hex: { col: number; row: number }): boolean
  /** 通规 4.8a：该格本方战斗单位 RE 合计 */
  friendlyCombatReAt(hex: { col: number; row: number }): number
  /** 通规 4.5：该格处于敌方 ZOC（未计 4.5b 抵消） */
  rawEnemyZocAt(hex: { col: number; row: number }): boolean
  /** 通规 4.5b：该格敌方 ZOC 被本方战斗单位抵消（`excludeIds` 里的单位不算抵消者） */
  zocNegatedAt(hex: { col: number; row: number }, excludeIds?: readonly string[]): boolean
  /** 专规 1.1b：该格是敌方安全边缘格 */
  isEnemySafeEdge(hex: { col: number; row: number }): boolean
  /** 13.8b：该格在本方架桥生效格清单里 */
  isBridgedHex(hex: { col: number; row: number }): boolean
  /** 13.8b 末句：该格是**本单位自己**的桥格 */
  isOwnBridgeHex(hex: { col: number; row: number }): boolean
  /** 记忆化的地图事实 */
  terrainsAt(hex: { col: number; row: number }): readonly string[]
  crossingBetween(
    a: { col: number; row: number },
    b: { col: number; row: number },
  ): HexsideCrossing | null
}

/**
 * 为一次 BFS（或一批只读查询）建一份步进事实
 *
 * @param unitId 只有 13.8b 的「自己架的桥」需要它；缺省时不认这一例外
 */
export function buildStepFacts(context: MoveContext, side: Side, unitId?: string): MoveStepFacts {
  const enemySide: Side = side === 'axis' ? 'soviet' : 'axis'

  // 通规 4.5：投射单位的**六邻格**（不含自身格；原文明确不论格内地形与格边）
  const zocCovered = new Set<number>()
  for (const source of zocSourcesOf(context.units)) {
    if (source.side !== enemySide || !projectsZoc(source)) continue
    for (const direction of HEX_DIRECTIONS) {
      zocCovered.add(hexIdOf(neighbor(source.hex, direction)))
    }
  }

  // 通规 4.8a 堆叠 / 6.3b 敌方占据 / 4.5b 抵消者（同一趟扫描，一次算定）
  const friendlyCombatRe = new Map<number, number>()
  const negators = new Map<number, string[]>()
  const enemyOccupied = new Set<number>()
  for (const unit of context.units) {
    if (unit.hex === null) continue
    const id = hexIdOf(unit.hex)
    if (unit.side === side) {
      if (!unit.isCombat) continue
      friendlyCombatRe.set(id, (friendlyCombatRe.get(id) ?? 0) + unit.re)
      // 通规 4.5b：格内有己方战斗单位即抵消（用户 2026-11-30：不再要求"垫人承诺"）
      const list = negators.get(id)
      if (list === undefined) negators.set(id, [unit.id])
      else list.push(unit.id)
    } else if (unit.isCombat) {
      enemyOccupied.add(id)
    }
  }

  const lists = context.safeEdgeHexesBySide
  const safeEdge = new Set<number>(
    lists === undefined ? [] : (enemySide === 'axis' ? lists.axis : lists.soviet).map(hexIdOf),
  )
  const hasSafeEdge = lists !== undefined
  const bridged = new Set<number>((context.bridgedHexesBySide?.[side] ?? []).map(hexIdOf))
  const ownBridge = unitId === undefined ? undefined : context.ownBridgeHexByUnitId?.[unitId]
  const ownBridgeKey = ownBridge === undefined ? null : hexIdOf(ownBridge)

  const neighbors = new Map<number, readonly { col: number; row: number }[]>()
  const terrains = new Map<number, readonly string[]>()
  const crossings = new Map<number, HexsideCrossing | null>()

  return {
    side,
    neighborsOf(hex) {
      const id = hexIdOf(hex)
      const cached = neighbors.get(id)
      if (cached !== undefined) return cached
      const list = HEX_DIRECTIONS.map((direction) => neighbor(hex, direction))
      neighbors.set(id, list)
      return list
    },
    enemyOccupiedAt(hex) {
      return enemyOccupied.has(hexIdOf(hex))
    },
    friendlyCombatReAt(hex) {
      return friendlyCombatRe.get(hexIdOf(hex)) ?? 0
    },
    rawEnemyZocAt(hex) {
      return zocCovered.has(hexIdOf(hex))
    },
    zocNegatedAt(hex, excludeIds = []) {
      const list = negators.get(hexIdOf(hex))
      if (list === undefined) return false
      if (excludeIds.length === 0) return true
      return list.some((id) => !excludeIds.includes(id))
    },
    isEnemySafeEdge(hex) {
      return hasSafeEdge && safeEdge.has(hexIdOf(hex))
    },
    isBridgedHex(hex) {
      return bridged.has(hexIdOf(hex))
    },
    isOwnBridgeHex(hex) {
      return ownBridgeKey !== null && ownBridgeKey === hexIdOf(hex)
    },
    terrainsAt(hex) {
      const id = hexIdOf(hex)
      const cached = terrains.get(id)
      if (cached !== undefined) return cached
      const value = context.map.terrainsAt(hex)
      terrains.set(id, value)
      return value
    },
    crossingBetween(a, b) {
      const key = pairIdOf(hexIdOf(a), hexIdOf(b))
      const cached = crossings.get(key)
      if (cached !== undefined) return cached
      const value = context.map.crossingBetween(a, b)
      crossings.set(key, value)
      return value
    },
  }
}

/**
 * 可达格结果记忆化（性能优化 A）
 *
 * 键是 `MoveContext` 的对象身份：调用方（`workbench` 的 computed）在
 * 「起点 / 模式 / 盘面 / 地形版本」任一变化时重建上下文 ⇒ 天然换键。
 * 只缓存非战略、非预备单位（见 `computeReachableHexes` 的 `cacheable`）。
 */
const reachabilityMemo = new WeakMap<MoveContext, Map<string, ReachabilityResult>>()

/* ────────────────────────────── 单步移动 ────────────────────────────── */

/** 单步判定选项 */
export interface StepOptions {
  /** 本轮已消耗的 MP（6.1a 预算；6.1c 最小移动只允许出现在起点格） */
  mpSpent?: number
  /** 是否用于突袭判定（8.1c：不得用道路/桥梁降费，也不得否定禁入地形；不计 MP 预算） */
  forOverrun?: boolean
  /**
   * 批量预计算的步进事实（性能优化 A；BFS 专用）
   *
   * 不传时逐项现算，行为与旧实现完全一致；传入且 `facts.side === unit.side` 时走索引。
   */
  facts?: MoveStepFacts
}

/** 定位单位；找不到返回失败 */
export function findMoveUnit(context: MoveContext, unitId: string): MoveUnitView | null {
  return context.units.find((unit) => unit.id === unitId) ?? null
}

/** 单步取费结果（不含 MP 预算判定） */
interface StepCost {
  ok: true
  cost: number
  hexCost: number
  hexsideCost: number
  /** 14.8c：进入运输破坏区追加的 MP（已计入 `cost`） */
  trainbustingCost: number
  roadOverride: boolean
  crossedOnBridge: boolean
  spendsAllMp: boolean
}

/**
 * 13.8b：**本步取费用**的格边（架桥降级之后）
 *
 * 「当与一个大河相邻时，具有工程能力的单位会自动将大河格边的 MP 消耗降至小河格边的 MP 消耗。……
 *   只有友方单位移动**进入或离开**工程能力单位所在格时，移动消耗才能降低。」
 * ⇒ 判据只有一条：本步的**出格或入格**在 `bridgedHexesBySide[本方]` 里。
 *
 * 「攻击单位不能使用架桥能力跨越格边来过河突袭」⇒ `forOverrun` 步骤一律不降级（8.1c）。
 * 湖/禁入不在降级范围（条文只说大河与小河），由 `bridgedCrossing` 内部原样保留。
 */
function crossingForStep(
  context: MoveContext,
  unit: MoveUnitView,
  from: { col: number; row: number },
  to: { col: number; row: number },
  forOverrun: boolean,
  facts?: MoveStepFacts,
): ReturnType<typeof bridgedCrossing> {
  const crossing =
    facts === undefined ? context.map.crossingBetween(from, to) : facts.crossingBetween(from, to)
  if (crossing === null) return crossing
  let touchesEngineerHex: boolean
  let leavingOwnBridge: boolean
  if (facts !== undefined) {
    touchesEngineerHex = facts.isBridgedHex(from) || facts.isBridgedHex(to)
    leavingOwnBridge = facts.isOwnBridgeHex(from)
  } else {
    const keyOf = (hex: { col: number; row: number }): string => `${hex.col}.${hex.row}`
    const keys = new Set((context.bridgedHexesBySide?.[unit.side] ?? []).map(keyOf))
    touchesEngineerHex = keys.has(keyOf(from)) || keys.has(keyOf(to))
    // 13.8b 末句例外：该单位失去工程能力后，**可以用自己架的桥离开该格**
    // （只有该单位、只有"离开"这一方向；同格其它单位不能用这座已消失的桥）
    const ownBridgeHex = context.ownBridgeHexByUnitId?.[unit.id]
    leavingOwnBridge = ownBridgeHex !== undefined && sameHex(ownBridgeHex, from)
  }
  if (!touchesEngineerHex && !leavingOwnBridge) return crossing
  return bridgedCrossing(crossing, {
    touchesEngineerHex: true,
    // 「当单位不再具备工程能力时，架的桥就会消失」⇒ 调用方给出的格**就是**此刻仍有桥的格
    // （含例外：失去能力者离开自己架的桥那一格时，那一格仍在清单里）
    bridgePresent: true,
    forOverrun,
  })
}

/**
 * 14.8c：进入运输破坏区（TZ）的追加 MP
 *
 * 原文：「运输破坏区会影响**敌方**地面单位的移动……**地面单位每进入一个处于 TZ 中的格，
 * 地形消耗必须增加 1MP**」；14.8b「（例外：使用**步行 MP** 移动时，运输破坏区**仅限于标记
 * 所在格**）」；末句「绝不会因为多个 TZ 重叠而对一个格产生额外效果，而且 TZ 对**撤退**也没有影响」
 * （撤退在 `battle.ts` 的另一条路径，不经过本函数）。
 *
 * ⇒ 判据落在「移动方 ≠ 标记放置方」的**地面移动步**上（含 8.1 突袭进格，8.1b 的进入格 MP
 *   本就写作「格内＋格边＋运输破坏」）：标记格 +1；相邻六格 +1，但步行 MP 只认标记格。
 *   重叠多个 TZ 不叠计 ⇒ 返回 0 / 1。
 */
function trainbustingSurcharge(
  context: MoveContext,
  unit: MoveUnitView,
  to: { col: number; row: number },
): number {
  const marks = context.trainbustingMarksBySide?.[unit.side === 'axis' ? 'soviet' : 'axis']
  if (marks === undefined || marks.length === 0) return 0
  if (marks.some((hex) => sameHex(hex, to))) return 1
  // 14.8b 例外：步行 MP 的 TZ 只到标记所在格为止
  if (unit.mobility === 'leg') return 0
  return marks.some((hex) => areAdjacent(hex, to)) ? 1 : 0
}

/** 计算一步的取费（不含 MP 预算判定） */
function costOfStep(
  context: MoveContext,
  unit: MoveUnitView,
  from: { col: number; row: number },
  to: { col: number; row: number },
  forOverrun: boolean,
  facts?: MoveStepFacts,
): StepCost | StepFailure {
  // 13.8b：本步的出/入格若在**本方**架桥生效格里，这条格边的河流降一级（突袭步不降）
  const crossing = crossingForStep(context, unit, from, to, forOverrun, facts)
  // 6.2a：沿连续道路移动 → 付道路费率并忽略格/格边其他地形。
  // 判据落到「本步穿越的格边是否承载道路/铁路」——因为同格内所有道路与铁路视为相连，
  // 只要这一步是沿路迈出的，就是「沿一条连续道路移动」；不是沿路迈出即按格内地形计费。
  const followingRoad = !forOverrun && (crossing?.routes ?? []).length > 0
  const result = selectMovementTerrain({
    terrainsPresent: facts === undefined ? context.map.terrainsAt(to) : facts.terrainsAt(to),
    mobility: unit.mobility,
    crossing,
    followingRoad,
    forOverrun,
  })
  if (!result.ok) {
    if (result.reason === 'prohibited')
      // 突袭下「禁入/All」都表现为不可突袭：8.1b 的 All 与 8.1c 的禁入地形
      return reject('prohibited', forOverrun ? '8.1b' : '6.2c', result.terrain)
    if (result.reason === 'unknownTerrain') return reject('unknownTerrain', '6.2', result.terrain)
    return reject('noTerrain', '6.2d', `${to.col}.${to.row}`)
  }
  const trainbustingCost = trainbustingSurcharge(context, unit, to)
  return {
    ok: true,
    cost: result.totalMp + trainbustingCost,
    hexCost: result.mp,
    hexsideCost: result.hexsideDelta,
    trainbustingCost,
    roadOverride: result.roadOverride,
    crossedOnBridge: result.crossedOnBridge,
    spendsAllMp: result.spendsAllMp,
  }
}

/**
 * 6.1d 互逆性：能从 A 进 B ⇔ 能从 B 进 A
 *
 * 只把「反向为禁入」判为不合法（规则举的例子即禁入地形）；反向的数据缺失不在此拦，
 * 避免把数据问题误判成规则限制。
 *
 * ★ 反向判定必须与正向同口径地带上「是否沿路进入」：正向计费（`costOfStep`）用
 *   `crossing.routes` 判定是否沿路，6.2a/9.1f 允许「沿路进入否则禁入的格」。若反向写死
 *   `followingRoad: false`，则「身处禁入地形格、沿同一条路离开」会被误判为违反互逆性
 *   ——而它恰恰是对称的（反向沿同一条路也进得来），结果是单位**永久卡死**：
 *   任何方向都走不出去（可达格 BFS 同判据，高亮集为空）。
 */
function violatesReciprocity(
  context: MoveContext,
  unit: MoveUnitView,
  from: { col: number; row: number },
  to: { col: number; row: number },
  facts?: MoveStepFacts,
): boolean {
  // 格边是无序对（`hexsideOf` 归一），故 (from, to) 与 (to, from) 取到同一条边；
  // 13.8b 的架桥降级也用同一口径（否则「借自己架的桥离开」会被误判成违反互逆性 ⇒ 单位卡死）
  const crossing = crossingForStep(context, unit, from, to, false, facts)
  const followingRoad = (crossing?.routes ?? []).length > 0
  const back = selectMovementTerrain({
    terrainsPresent: facts === undefined ? context.map.terrainsAt(from) : facts.terrainsAt(from),
    mobility: unit.mobility,
    crossing,
    followingRoad,
    forOverrun: false,
  })
  return !back.ok && back.reason === 'prohibited'
}

/**
 * 逐步移动判定（6.1a/6.1c/6.1d/6.2/ 通规 4.5a-A/4.5b/12.5a/5.8b）
 *
 * 这是「单位可逐格移动」的唯一入口：UI 每次点一格都调它；
 * 可达格 BFS 走 `evaluateStepFrom`（同一套判据，只是起点由模拟路径给出），
 * 保证「高亮的格」与「真的能走进去」永远一致。
 */
export function evaluateStep(
  context: MoveContext,
  unitId: string,
  to: { col: number; row: number },
  options: StepOptions = {},
): StepOutcome {
  const unit = findMoveUnit(context, unitId)
  if (unit === null) return reject('unitNotFound', '—', unitId)
  if (unit.hex === null) return reject('notOnMap', '6.0', unitId)
  return evaluateStepFrom(context, unit, unit.hex, to, options)
}

/**
 * 从显式起点判定一步（BFS 模拟中间位置用）
 *
 * `from` 由调用方给出，单位视图本身仍保留其真实位置——故堆叠统计、敌方占据与 ZOC 判定
 * 都以**运行状态**为准，只有「这一步从哪里迈出」由参数决定。
 */
export function evaluateStepFrom(
  context: MoveContext,
  unit: MoveUnitView,
  from: { col: number; row: number },
  to: { col: number; row: number },
  options: StepOptions = {},
): StepOutcome {
  const forOverrun = options.forOverrun === true
  const mpSpent = options.mpSpent ?? 0
  const state = modeStateOf(unit)
  // 性能优化 A：BFS 传入的批量事实只在本方单位上采用（异方一律回落到逐项现算）
  const facts =
    options.facts !== undefined && options.facts.side === unit.side ? options.facts : undefined

  // 6.0 / 6.3a / 7.0a / 11.0a：该阶段的行动权
  const phaseCheck = canMoveInPhase(
    { state, side: unit.side, activeSide: context.activeSide },
    context.phase,
  )
  if (!phaseCheck.ok) return reject('phaseNotAllowed', phaseCheck.rule, phaseCheck.reason)

  if (unit.airTransportThisPhase != null && availableMa(unit, context.phase) <= 0)
    return reject('noMa', '14.9d', `${unit.id} 本阶段空运后没有地面移动额度`)
  // 6.1b：无 MA（SP/港口/空军基地/环形工事）不可移动；MA 为 0 同理
  if (unit.ma <= 0) return reject('immobile', '6.1b', unit.id)

  // 12.7：延补队面不可移动——「延补队不能移动」；12.7d 要求先翻回运输点数面（翻面耗半个 MA）
  if (unit.isExtenderFace === true) return reject('extenderCannotMove', '12.7', unit.id)

  // 12.5a：轮式/履带战斗单位要消耗 MP 必须先付燃料
  if (requiresFuel(unit) && !unit.fuelled) return reject('needsFuel', '12.5a', unit.id)

  if (sameHex(from, to)) return reject('notAdjacent', '6.1', `${to.col}.${to.row}`)
  if (!areAdjacent(from, to)) return reject('notAdjacent', '6.1', `${to.col}.${to.row}`)
  if (!context.map.onMap(to)) return reject('destinationOffMap', '专规 1.4', `${to.col}.${to.row}`)

  // 剧本活动区（用户 2026-11-15 口径）：范围外的格任何单位都不能进入。
  // 判据只看格集（剧本读数），对普通移动与突袭进格一体生效；缺省不注入即全图不限。
  if (!insidePlayArea(context.playAreaHexes, to))
    return reject('outsidePlayArea', '剧本·活动区', `${to.col}.${to.row}`)

  /*
   * 通规 4.5a-A（R9）：突袭强行进入敌方 ZOC 后，该格单位**不得离开**——只能就地再突袭，或停止。
   * 事实由操作台在突袭收束后注入 `context.zocHeld`；再突袭走 `forOverrun`，故不在此限。
   *
   * 通规 4.5a-A 原文只约束 Truck MP：「movement using Leg or Track MP is unaffected by ZOCs」
   * ⇒ 名单之外还要按单位机动类型收口，履带/徒步即便被列进同一事实也不受限。
   */
  const held = context.zocHeld
  if (
    !forOverrun &&
    unit.mobility === 'truck' &&
    held !== undefined &&
    held.unitIds.includes(unit.id) &&
    sameHex(from, held.hex) &&
    !sameHex(to, held.hex)
  )
    return reject('prohibited', '4.5a', `${unit.id} 在敌方 ZOC 内突袭后不得离开，须再突袭或停`)

  // 专规 1.1b：敌方**安全边缘格**（作为补给源的地图边格）不得被敌方地面单位进入；
  // 规则明文「可以被常规战斗攻击，但**不可被突袭**（因为可能需要推进）」⇒ 本判据对普通移动与
  // 突袭一体生效（突袭也要进格）。
  if (facts === undefined ? isEnemySafeEdgeHex(context, to, unit.side) : facts.isEnemySafeEdge(to))
    return reject('enemySafeEdge', '专规 1.1b', `${to.col}.${to.row}`)

  // 6.3b / 8.0：敌方战斗单位占据的格不能直接走进（须以突袭处理）
  if (
    !forOverrun &&
    (facts === undefined ? hasEnemyCombatUnit(context, to, unit.side) : facts.enemyOccupiedAt(to))
  )
    return reject('enemyOccupied', '6.3b', `${to.col}.${to.row}`)

  const cost = costOfStep(context, unit, from, to, forOverrun, facts)
  if (!cost.ok) return cost
  if (violatesReciprocity(context, unit, from, to, facts))
    return reject('reciprocity', '6.1d', `${to.col}.${to.row}`)

  // 6.2b：TEC 写 All 的格边（本作即无桥大河对步行）买的是「把本轮**全部剩余** MA 一次花掉」，
  //   前提是**本轮尚未消耗 MP**——已经走过路的单位不能再拿它过河（用户 2026-11-30 裁定）。
  //   必须在下面的 6.1c 最小移动之前判，否则「剩余不够目标格费率」会绕开这条前提。
  if (cost.spendsAllMp && mpSpent !== 0)
    return reject('allTerrainAfterMove', '6.2b', `${to.col}.${to.row}`)

  // 通规 4.8a：堆叠上限**不是逐步禁令**——「超堆叠，是指在任何环节或阶段结束时，某一格内的战斗单位
  //   超过 10RE」且「单位在移动过程中可以暂时地超堆叠」。故此处只如实标记「本步造成暂时超堆叠」，
  //   由合法性校验层（legality.stackingObligations）在环节/阶段结束时结算义务。
  //   唯一在本步就要拦的堆叠例外是**突袭**（见 canOverrun）。
  const stackedRe =
    facts === undefined ? stackCombatReAt(context, to, unit.side) : facts.friendlyCombatReAt(to)
  const createsOverstack = stackedRe + (unit.isCombat ? unit.re : 0) > STACKING_LIMIT_RE

  // 通规 4.5a-A：进入未抵消敌方 ZOC 后，轮式必须停止（或突袭）
  //   ★ 通规 4.5b 抵消者不含本单位（否则站进敌 ZOC 的单位会抵消自己的 ZOC，「须停」失效）
  const zocAt = (action: ZocAction): boolean =>
    facts === undefined
      ? inEnemyZocForAction(context, to, unit.side, action, undefined, [unit.id])
      : zocAffectsAction(action, facts.rawEnemyZocAt(to), facts.zocNegatedAt(to, [unit.id]))
  const enteringEnemyZoc = zocAt('truckMovement')
  // 通规 5.8a：战略模式单位**不可移动进入敌方 ZOC**（与 4.5a-A 的「进入后可停」不同，这里是禁止进入）。
  //   注意只约束「进入」：若单位在本阶段开始时已在敌方 ZOC 内（敌方后来靠上来的情形，通规 5.8a 括注
  //   「如果是敌方单位移动到它们相邻处，不会发生任何特殊情况」），它仍可以走出该 ZOC。
  if (hasMarker(state, 'strat') && zocAt('stratMovement'))
    return reject('stratIntoEzoc', '5.8a', `${to.col}.${to.row}`)
  const forcedStop = enteringEnemyZoc && zocEntryEffect(unit.mobility) === 'mustStopOrOverrun'

  /*
   * 通规 5.7g：「在任何移动环节结束时，处于预备模式内的单位都不可与环形工事堆叠在一起。」
   * ★ 用户 2026-11-01 口径（按此执行）：**预备单位可以路过工事格，但不得停在工事格内**。
   *   故本步**不拦**预备进工事格——"进不进得去、停不停得下"由 `computeReachableHexes`
   *   在 BFS 末段统一裁决：工事格只作**中转节点**（能扩展过去＝可路过），但**不进可停列表**
   *   ＝不能停；移动力不足以"进得去也出得来"时，BFS 不会产生任何经该格的可停终点 ⇒ 等于进不去。
   *   只约束**进入即停**：本阶段开始时已在工事格里（异常状态）的单位仍可走出去。
   */

  // 6.2a/6.2b：MP 预算
  const ma = availableMa(unit, context.phase)
  const remaining = ma - mpSpent
  let minimumMove = false
  if (!forOverrun && cost.cost > remaining) {
    // 6.1c（★ 用户裁定口径）：只要允许移动且 MA > 0，单位**总能进入一格**——即使该格的移动力消耗
    // 大于它剩余（甚至大于印制）的 MA；代价是把剩余的 MP 用完并就此结束本轮。
    // 三个例外照规则书原文：不能用于突袭、不能违反模式限制、不能进入/穿越禁入地形。
    if (mpSpent !== 0 || ma <= 0)
      return reject('notEnoughMp', '6.1a', `${cost.cost} MP > 剩余 ${remaining}`)
    minimumMove = true
  }

  // 6.1c 的最小移动会把剩余 MA 用尽 → 本轮移动结束；通规 4.5a-A 强制停止；6.2b 的 All 亦然
  let mustEndMove = forcedStop || cost.spendsAllMp || minimumMove
  // 通规 5.8b：战略模式单位必须在当前拥有追溯补给的格内结束移动（补齐补给模块前不施加）
  if (mustEndMoveInSupply(state) && context.traceSupplyAt !== undefined) {
    if (!context.traceSupplyAt(to, unit.side)) mustEndMove = true
  }

  // 6.1c：最小移动只把「剩余的 MP 用完」（地形实际要多少由 hexCost/hexsideCost 如实带出）。
  // 6.2b：All 不是目标格的普通费率，而是**耗尽全部剩余 MA**；否则 mpSpent 会只记目标格 1 MP。
  const chargedCost = minimumMove
    ? Math.min(cost.cost, remaining)
    : cost.spendsAllMp
      ? Math.max(0, remaining)
      : cost.cost
  return {
    ok: true,
    cost: chargedCost,
    hexCost: cost.hexCost,
    hexsideCost: cost.hexsideCost,
    trainbustingCost: cost.trainbustingCost,
    roadOverride: cost.roadOverride,
    crossedOnBridge: cost.crossedOnBridge,
    minimumMove,
    spendsAllMp: cost.spendsAllMp,
    forcedStop,
    mustEndMove,
    // 通规 4.8a：是否造成「暂时超堆叠」——由合法性校验层在环节/阶段末结算义务，此处只记录事实
    createsOverstack,
  }
}

/* ────────────────────────────── 可达格查询（UI 接口） ────────────────────────────── */

/** 定位单位并给出「能不能动 + 可用 MA」前的公共校验 */
function prepareMove(
  context: MoveContext,
  unitId: string,
): { ok: true; unit: MoveUnitView; ma: number; start: { col: number; row: number } } | StepFailure {
  const unit = findMoveUnit(context, unitId)
  if (unit === null) return reject('unitNotFound', '—', unitId)
  if (unit.hex === null) return reject('notOnMap', '6.0', unitId)
  const phaseCheck = canMoveInPhase(
    { state: modeStateOf(unit), side: unit.side, activeSide: context.activeSide },
    context.phase,
  )
  if (!phaseCheck.ok) return reject('phaseNotAllowed', phaseCheck.rule, phaseCheck.reason)
  if (unit.airTransportThisPhase != null && availableMa(unit, context.phase) <= 0)
    return reject('noMa', '14.9d', `${unit.id} 本阶段空运后没有地面移动额度`)
  if (unit.ma <= 0) return reject('immobile', '6.1b', unitId)
  // 12.7：延补队面不可移动（高亮可到达格的查询也必须一致地拒绝）
  if (unit.isExtenderFace === true) return reject('extenderCannotMove', '12.7', unitId)
  if (requiresFuel(unit) && !unit.fuelled) return reject('needsFuel', '12.5a', unitId)
  return { ok: true, unit, ma: availableMa(unit, context.phase), start: unit.hex }
}

/**
 * 单位当前可到达的全部格（UI 接口：点击单位后标识可到达格）
 *
 * 算法：以「格 → 最小已耗 MP」为状态做 Dijkstra/BFS（每步取费为正且离散，故用最小堆式松弛）。
 *   ① 每步都走 `evaluateStep` —— 与逐格点击同一套判据，高亮与实走不会不一致；
 *   ② `mustEndMove`（通规 4.5a-A 强制停止 / 6.2b All 地形 / 5.8b 战略补给）标为终点不继续扩展；
 *   ③ 6.1c 最小移动只在起点格生效，故它只贡献「邻格可达」这一条，不递归。
 *
 * 返回值按「距起点格数 → MP → 列 → 行」升序，保证 UI 与回归测试确定性。
 */
export function computeReachableHexes(context: MoveContext, unitId: string): ReachabilityResult {
  const prepared = prepareMove(context, unitId)
  if (!prepared.ok) return prepared
  const { unit, ma, start } = prepared
  const state = modeStateOf(unit)
  // 通规 5.7g（用户 2026-11-01 口径）：预备（未释放）单位不得**停在**环形工事格——
  // 工事格只作 BFS 中转节点（可路过），不进最终可停列表（不能停）。
  const isReserve = hasMarker(state, 'reserve')
  // 记忆化只对「结果只取决于上下文静态事实」的单位启用：战略要看 `traceSupplyAt`、
  // 预备要看 `hedgehogLevelAt`，两者都是调用方**当场**回答的活事实，故不缓存。
  const cacheable = !isReserve && !hasMarker(state, 'strat')
  if (cacheable) {
    const cached = reachabilityMemo.get(context)?.get(unitId)
    if (cached !== undefined) return cached
  }

  // 性能优化 A：一次 BFS 只建一份步进事实（单位索引 / ZOC 覆盖格 / 架桥格 / 地图事实记忆化）
  const facts = buildStepFacts(context, unit.side, unit.id)

  /** BFS 内部节点：只存父指针，输出时一次性回溯成 path（避免逐节点复制整条路径） */
  interface Node {
    readonly hex: { col: number; row: number }
    readonly mpSpent: number
    readonly minimumMove: boolean
    readonly forcedStop: boolean
    readonly parent: Node | null
  }

  const startNode: Node = {
    hex: start,
    mpSpent: 0,
    minimumMove: false,
    forcedStop: false,
    parent: null,
  }
  const startKey = hexIdOf(start)
  const best = new Map<number, Node>([[startKey, startNode]])
  const queue: Node[] = [startNode]
  // 读指针出队（FIFO 顺序与 `shift()` 完全一致，但不再 O(n) 挪动数组）
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]!
    if (current.forcedStop) continue
    for (const step of facts.neighborsOf(current.hex)) {
      const outcome = evaluateStepFrom(context, unit, current.hex, step, {
        mpSpent: current.mpSpent,
        facts,
      })
      if (!outcome.ok) continue
      const nextMp = current.mpSpent + outcome.cost
      if (nextMp > ma) continue
      const key = hexIdOf(step)
      const existing = best.get(key)
      const better =
        existing === undefined ||
        nextMp < existing.mpSpent ||
        (nextMp === existing.mpSpent && existing.minimumMove && !outcome.minimumMove)
      if (!better) continue
      const node: Node = {
        hex: step,
        mpSpent: nextMp,
        minimumMove: outcome.minimumMove,
        forcedStop: outcome.mustEndMove || nextMp >= ma,
        parent: current,
      }
      best.set(key, node)
      queue.push(node)
    }
  }

  const pathOf = (node: Node): { col: number; row: number }[] => {
    const path: { col: number; row: number }[] = []
    for (let cursor: Node | null = node; cursor !== null; cursor = cursor.parent)
      path.push(cursor.hex)
    return path.reverse()
  }

  best.delete(startKey)
  let finalNodes = [...best.values()].map((node): ReachableHex => ({
    hex: node.hex,
    mpSpent: node.mpSpent,
    minimumMove: node.minimumMove,
    forcedStop: node.forcedStop,
    path: pathOf(node),
  }))
  // 通规 5.7g（用户 2026-11-01 口径）：预备单位不得**停在**环形工事格。
  // 工事格只作 BFS 中转（能扩展过去＝可路过），但**不进可停列表**＝不能停；
  // 于是预备单位只能穿过工事格到达另一侧，落地必在非工事格。移动力不足以"进得去也出得来"时，
  // BFS 不会产生任何经该格的可停终点 ⇒ 等于进不去。非预备单位不受影响。
  if (isReserve) {
    finalNodes = finalNodes.filter((node) => (context.hedgehogLevelAt?.(node.hex) ?? 0) <= 0)
  }
  const reachable = finalNodes.sort(
    (a, b) =>
      hexDistance(start, a.hex) - hexDistance(start, b.hex) ||
      a.mpSpent - b.mpSpent ||
      a.hex.col - b.hex.col ||
      a.hex.row - b.hex.row,
  )

  const result: ReachabilityResult = { ok: true, ma, mpSpent: 0, mpRemaining: ma, reachable }
  if (cacheable) {
    let byUnit = reachabilityMemo.get(context)
    if (byUnit === undefined) {
      byUnit = new Map()
      reachabilityMemo.set(context, byUnit)
    }
    byUnit.set(unitId, result)
  }
  return result
}

/* ────────────────────────────── 突袭资格（8.1） ────────────────────────────── */

/** 突袭资格判定输入 */
export interface OverrunCheckInput {
  context: MoveContext
  /** 参与突袭的单位 id；须同格、须在本阶段开始时即同格堆叠（8.1） */
  unitIds: readonly string[]
  /** 目标格（相邻的敌方战斗单位格） */
  target: { col: number; row: number }
  /** 这些单位在本阶段开始时是否同格堆叠（8.1：只有此阶段开始时就堆叠在一起的可攻击单位才能突袭） */
  startedStackedTogether: boolean
  /** 该堆叠当前剩余 MP */
  mpRemaining: number
}

/** 突袭资格结果 */
export type OverrunCheck =
  | {
      ok: true
      mpCost: number
      entryCost: number
      /**
       * 8.1b：逐单位通过进格费（≤3 MP）的参突者。
       *
       * 用户 2026-11-13 裁定「混合堆叠逐单位独立计算」：进格费不够（自身费率 >3 或地形禁入）
       * 的成员不进格、留在原格，也不参突；其余成员照常。调用方以此为准，不再假设 `unitIds` 全员参突。
       */
      participantIds: string[]
    }
  | StepFailure

/**
 * 移动期单位视图 → 合法性层单位视图（8.1 资格统一委托 `checkLegality('overrun')`）
 *
 * `raw` 只给 `ma`：突袭资格读的是模式能力（通规 5.5–5.10）、6.1b 的 MA 与 14.9d 的空运额度，
 * 攻击/防御/轰炸值不参与（战斗值在 9.x 由 `battle.ts` 按各自单位视图取）。
 */
function legalityUnitOf(unit: MoveUnitView): LegalityUnit {
  return {
    id: unit.id,
    isCombat: unit.isCombat,
    attackCapable: unit.attackCapable,
    mobility: unit.mobility,
    mode: modeStateOf(unit),
    re: unit.re,
    raw: { attack: 0, ar: 0, ma: unit.ma },
    airTransportThisPhase: unit.airTransportThisPhase,
    isExtenderFace: unit.isExtenderFace,
  }
}

/**
 * 合法性层的原因码 → 移动层的稳定原因码
 *
 * 两层的词表各自对外（界面/日志已按移动层的 `MoveRejectReason` 展示），故按「同一规则」
 * 一一映射，而不是把合法性层的原因码直接透传出去。
 */
function overrunRejectReason(violation: LegalityViolation): MoveRejectReason {
  switch (violation.reason) {
    case 'fuelNotPaid':
      return 'needsFuel'
    case 'airTransportForbidsAttack':
      return 'notAttackCapable'
    case 'airTransportForbidsMovement':
      return 'noMa'
    case 'dgCannotOverrun':
    case 'modeForbidsOverrun':
    case 'actionNotInSegment':
    case 'notActiveSide':
    case 'activeSideInReaction':
    case 'reserveNotReleased':
    case 'notExploitOrReleased':
      return 'phaseNotAllowed'
    case 'stackingLimit':
      return 'stackingLimit'
    case 'notAttackCapable':
    case 'immobile':
    case 'extenderCannotMove':
      return violation.reason
    default:
      return 'prohibited'
  }
}

/**
 * 能否突袭（8.0/8.1/8.1a/8.1b/8.1c/8.1d + 4.8a + 专规 1.1b）
 *
 * 只判**资格与费用**，不结算战斗（战斗在 8.0 指向 9.2 流程）。
 * 8.1h（出发格可另有友军）不在此判——用户裁定：突袭由玩家选部分单位作为堆叠发起，
 * 选子集即自然满足 8.1h。
 *
 * ★ **单一判据**：单位资格（模式 / DG / 攻击能力 / MA / 燃料 / 空运 / 12.7 / 通规 4.5b）与 4.8a
 *   一律问 `checkLegality('overrun')`，本函数不再自己重算一份（P3 合并，K6 的根因）；
 *   这里只保留 8.1 的「同格 + 阶段开始即同格」、8.1a 的 3 MP、8.1b/8.1c 的进格费用与
 *   专规 1.1b 的安全边缘格禁令。
 */
export function canOverrun(input: OverrunCheckInput): OverrunCheck {
  const { context, unitIds, target, mpRemaining } = input
  if (unitIds.length === 0) return reject('unitNotFound', '8.1')
  const units: MoveUnitView[] = []
  for (const id of unitIds) {
    const unit = findMoveUnit(context, id)
    if (unit === null) return reject('unitNotFound', '8.1', id)
    if (unit.hex === null) return reject('notOnMap', '8.1', id)
    units.push(unit)
  }
  const from = units[0]!.hex!
  if (!units.every((unit) => unit.hex !== null && sameHex(unit.hex, from)))
    return reject('notAdjacent', '8.1', '参突单位不在同一格')

  // 8.1：只有在此阶段开始时就堆叠在一起的可攻击单位才能突袭（纯时点事实，由移动会话给出）
  if (!input.startedStackedTogether)
    return reject('phaseNotAllowed', '8.1', '参突单位本阶段开始时未同格堆叠')

  const side = units[0]!.side
  const verdict = checkLegality({
    action: 'overrun',
    side,
    // 三个移动环节名与 GamePhase 同名，故 MovementSegmentPhase 可原样交出
    phase: context.phase,
    activeSide: context.activeSide,
    units: units.map((unit) => legalityUnitOf(unit)),
    // 12.5b：突袭需要燃料（常规攻击不需要）；逐单位判据仍是 fuel.ts 的单一出处
    fuelPaid: units.every((unit) => !requiresFuel(unit) || unit.fuelled),
    // 通规 4.8a：突袭发起格此刻就必须 ≤10RE（不能等环节末）
    overrun: { originCombatRe: stackCombatReAt(context, from, side) },
  })
  if (!verdict.ok) {
    const primary = verdict.violations[0]!
    return reject(overrunRejectReason(primary), primary.rule, primary.detail)
  }

  // 8.1a：每突袭一次消耗 3 MP；剩余 MP 不足 3 的单位不能突袭
  if (mpRemaining < OVERRUN_MP_COST)
    return reject('notEnoughMp', '8.1a', `剩余 ${mpRemaining} MP < ${OVERRUN_MP_COST} MP`)

  // 8.0/8.1d：从相邻格发起
  if (!areAdjacent(from, target))
    return reject('notAdjacent', '8.1d', `${target.col}.${target.row}`)
  if (!context.map.onMap(target))
    return reject('destinationOffMap', '专规 1.4', `${target.col}.${target.row}`)

  // 专规 1.1b：敌方安全边缘格「可以被常规战斗攻击，但不可被突袭」——突袭也要进格，故在此拦
  if (isEnemySafeEdgeHex(context, target, side))
    return reject('enemySafeEdge', '专规 1.1b', `${target.col}.${target.row}`)

  // 8.1b：进入格 MP（格内＋格边＋运输破坏）≤ 3；地形为 All 不可突袭
  // 8.1c：不得用道路/桥梁降费、不得否定禁入地形、不得满足 6.1d → 统一用 forOverrun 计费
  //
  // 用户 2026-11-13 裁定：混合堆叠**逐单位独立计算**——每枚按自己的费率判进格费；
  // 不够（>3 MP / All / 禁入 / 违反 6.1d 对等）的成员留在原格、不随堆叠进格，
  // 不再让 `units[0]` 代表整堆（G5/U5 的根因）。全员都不够才算整堆不可突袭。
  const participants: MoveUnitView[] = []
  let firstEntryReject: StepFailure | null = null
  let entryCost = 0
  for (const unit of units) {
    const entry = costOfStep(context, unit, from, target, true)
    if (!entry.ok) {
      firstEntryReject ??= entry
      continue
    }
    if (entry.spendsAllMp) {
      firstEntryReject ??= reject('prohibited', '8.1b', '地形消耗为 All，不可突袭')
      continue
    }
    if (entry.cost > OVERRUN_MAX_ENTRY_MP) {
      firstEntryReject ??= reject(
        'prohibited',
        '8.1b',
        `进入格 ${entry.cost} MP > ${OVERRUN_MAX_ENTRY_MP} MP`,
      )
      continue
    }
    // 8.1c：突袭不得借道路/桥梁把该格 MP 压低（forOverrun 计费已忽略道路；此处再挡一次禁入）
    if (violatesReciprocity(context, unit, from, target)) {
      firstEntryReject ??= reject('reciprocity', '6.1d 引 8.1c', `${target.col}.${target.row}`)
      continue
    }
    participants.push(unit)
    entryCost = Math.max(entryCost, entry.cost)
  }
  if (participants.length === 0) {
    return firstEntryReject ?? reject('prohibited', '8.1b', `进入格超过 ${OVERRUN_MAX_ENTRY_MP} MP`)
  }

  return {
    ok: true,
    mpCost: OVERRUN_MP_COST,
    entryCost,
    participantIds: participants.map((unit) => unit.id),
  }
}
