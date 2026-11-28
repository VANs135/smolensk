import type { HexRef } from '@/data'

import { type PanzerGroup, boundarySideOf } from './panzer-groups'
import { PANZER_GROUP_CONSTRAINT_END } from './timing'
import type { TeamBoundary } from './team-boundary'

/**
 * 2v2 团队席位归属（M1 纯逻辑）
 *
 * 规则依据见 `docs/2026-11-28-2v2-铁路分区联机方案.md` §4：
 *   · 轴心 `panzerGroup` 编队整组按 Hoth / Guderian，不看线；
 *   · 苏联所有单位（含 `formation`）按 63 格全图线逐单位分，`formation` 不整组；
 *   · 线上独立单位进 `balancePool`，默认补本方少席、同格同组、持平归北，可手动改选；
 *   · 开局后普通单位过线次回合移交；轴心 `panzerGroup` 在专规 3.4 有效期内冻结；
 *   · 空军 / SP / 运输点不走地面归属。
 */

export const TEAM_SEATS = [
  'axis-hoth',
  'axis-guderian',
  'soviet-western',
  'soviet-reserve',
] as const
export type TeamSeatId = (typeof TEAM_SEATS)[number]

export type TeamSide = 'axis' | 'soviet'
export type TeamCommand = 'north' | 'south'

export const TEAM_SEAT_BY_SIDE_COMMAND: Record<TeamSide, Record<TeamCommand, TeamSeatId>> = {
  axis: { north: 'axis-hoth', south: 'axis-guderian' },
  soviet: { north: 'soviet-western', south: 'soviet-reserve' },
}

/** 只参与地面归属的单位视图；`kind` 缺省按 ground 处理 */
export interface TeamUnitView {
  /**
   * **盘上实例 id**，不是单位库记录 id。
   *
   * 初设数据会为同一记录展开多份棋子（如 `su-artillery-ru-arty-bde` 一份初设 11 份），
   * 用记录 id 当键会让 `TeamAssignment.units` 互相覆盖；调用方须传 `instanceId`。
   */
  id: string
  side: TeamSide
  hex: HexRef | null
  panzerGroup?: PanzerGroup | null
  formation?: string | null
  kind?: 'ground' | 'air' | 'sp' | 'other'
}

/** 2026-11-28 方案 §4.1 的归属表 */
export interface TeamAssignment {
  /** unitInstanceId -> 当前归属席 */
  units: Record<string, TeamSeatId>
}

/** 线上独立单位的平衡组：同方、同格/同堆叠为一组，不拆散 */
export interface TeamBalanceGroup {
  id: string
  side: TeamSide
  hex: HexRef | null
  unitIds: readonly string[]
  /** 默认按“补本方少席、持平归北”算出的席 */
  defaultSeatId: TeamSeatId
}

/** 手动改选：把某组改到北/南；不能跨方 */
export interface TeamBalanceChoice {
  groupId: string
  command: TeamCommand
}

export interface InitialTeamAssignment {
  assignment: TeamAssignment
  balanceGroups: readonly TeamBalanceGroup[]
  /** 无格/无路径/无法判定的单位：按规则归北并记录 */
  unresolvedUnitIds: readonly string[]
}

export const sideCommandSeat = (side: TeamSide, command: TeamCommand): TeamSeatId =>
  TEAM_SEAT_BY_SIDE_COMMAND[side][command]

const commandOfSeat = (seatId: TeamSeatId): TeamCommand =>
  seatId === 'axis-hoth' || seatId === 'soviet-western' ? 'north' : 'south'

const isGround = (unit: TeamUnitView): boolean => (unit.kind ?? 'ground') === 'ground'
const isAxisPanzerGroup = (unit: TeamUnitView): boolean =>
  unit.side === 'axis' && (unit.panzerGroup === 'hoth' || unit.panzerGroup === 'guderian')

/** 独立单位：既无 `formation` 也无 `panzerGroup` */
const isIndependent = (unit: TeamUnitView): boolean =>
  (unit.formation ?? null) === null && (unit.panzerGroup ?? null) === null

const hexKey = (hex: HexRef | null): string => (hex === null ? 'none' : `${hex.col}.${hex.row}`)

const unitKey = (unit: TeamUnitView): string => `${unit.side}|${hexKey(unit.hex)}`

type Counts = Record<TeamSide, Record<TeamCommand, number>>
const zeroCounts = (): Counts => ({
  axis: { north: 0, south: 0 },
  soviet: { north: 0, south: 0 },
})

const addCount = (counts: Counts, side: TeamSide, command: TeamCommand): void => {
  counts[side][command] += 1
}

const chooseDefault = (counts: Counts, side: TeamSide): TeamCommand =>
  counts[side].north <= counts[side].south ? 'north' : 'south'

/**
 * 初设默认归属（含平衡池默认分配与可选手动改选）。
 *
 * 先命中的规则先定，互不覆盖：
 *   1. 轴心 `panzerGroup` → 整组 Hoth/Guderian；
 *   2. 线上独立单位 → 平衡池（按组默认补少席，可手动）；
 *   3. 其余（苏联 `formation`、苏联独立、轴心无集群地面单位）→ 按 63 格线；
 *      线上苏联 `formation` / 其他非独立单位默认北；
 *   4. 无格/无路径 → 北 + unresolved。
 */
export function assignInitialTeamSeats(input: {
  units: readonly TeamUnitView[]
  boundary: TeamBoundary | null
  balanceChoices?: readonly TeamBalanceChoice[]
}): InitialTeamAssignment {
  const counts = zeroCounts()
  const assignment: TeamAssignment = { units: {} }
  const unresolvedUnitIds: string[] = []
  const poolUnits: TeamUnitView[] = []

  for (const unit of input.units) {
    if (!isGround(unit)) continue

    // 1. 轴心 panzerGroup 整组固定；即使越线也不看线
    if (isAxisPanzerGroup(unit)) {
      const command: TeamCommand = unit.panzerGroup === 'hoth' ? 'north' : 'south'
      assignment.units[unit.id] = sideCommandSeat('axis', command)
      addCount(counts, 'axis', command)
      continue
    }

    // 4. 无格/无路径：先记 unresolved，按北席
    if (unit.hex === null || input.boundary === null) {
      assignment.units[unit.id] = sideCommandSeat(unit.side, 'north')
      addCount(counts, unit.side, 'north')
      unresolvedUnitIds.push(unit.id)
      continue
    }

    const side = boundarySideOf(unit.hex, input.boundary)

    // 2. 线上独立单位：进平衡池，不先计入南北总数
    if (side === 'onLine' && isIndependent(unit)) {
      poolUnits.push(unit)
      continue
    }

    // 3. 线上苏联 formation / 其他非独立单位：默认北；其余按线
    const command: TeamCommand = side === 'north' ? 'north' : side === 'south' ? 'south' : 'north'
    assignment.units[unit.id] = sideCommandSeat(unit.side, command)
    addCount(counts, unit.side, command)
  }

  // 平衡池按同方、同格/同堆叠组分组，从大到小补少席；同组不拆散
  const groups = new Map<string, TeamUnitView[]>()
  for (const unit of poolUnits) {
    const key = unitKey(unit)
    const list = groups.get(key)
    if (list === undefined) groups.set(key, [unit])
    else list.push(unit)
  }

  const balanceGroups: TeamBalanceGroup[] = []
  const sorted = [...groups.entries()].sort((a, b) => {
    if (b[1].length !== a[1].length) return b[1].length - a[1].length
    return a[0].localeCompare(b[0])
  })

  const choiceByGroup = new Map(
    (input.balanceChoices ?? []).map((choice) => [choice.groupId, choice.command]),
  )

  for (const [key, groupUnits] of sorted) {
    const first = groupUnits[0]!
    const side = first.side
    const manual = choiceByGroup.get(key)
    const command: TeamCommand = manual ?? chooseDefault(counts, side)
    const defaultCommand = chooseDefault(counts, side)
    const seatId = sideCommandSeat(side, command)
    for (const unit of groupUnits) {
      assignment.units[unit.id] = seatId
      addCount(counts, side, command)
    }
    balanceGroups.push({
      id: key,
      side,
      hex: first.hex === null ? null : { ...first.hex },
      unitIds: groupUnits.map((unit) => unit.id),
      defaultSeatId: sideCommandSeat(side, defaultCommand),
    })
  }

  return {
    assignment,
    balanceGroups,
    unresolvedUnitIds,
  }
}

/** 专规 3.4 有效期内轴心 `panzerGroup` 冻结交接 */
export function panzerGroupTransferFrozen(input: {
  date: string
  ignorePanzerGroupConstraints?: boolean
}): boolean {
  return input.ignorePanzerGroupConstraints !== true && input.date < PANZER_GROUP_CONSTRAINT_END
}

export interface TeamTargetSeat {
  seatId: TeamSeatId
  command: TeamCommand
  /** 判据来源：单位数量多者 / 1:1 或 0:0 平局 / 目标格无地面单位 / 无格无路径 */
  source: 'unit-count' | 'tie' | 'empty' | 'no-boundary'
  /** 目标格上守方两席的地面单位数（含 HQ，不含空军/SP/设施） */
  counts: Record<TeamCommand, number>
  /** 目标格落在 63 格线上：本地主方席按北先南后 */
  onLine: boolean
}

/**
 * 战斗/轰炸目标的主守席（交互开始时算一次，之后不因损失/撤退/堆叠顺序重算）。
 *
 * 优先级：
 *   1. 目标格上守方地面单位多的一席为主；
 *   2. 1:1 或 0:0 平局 → 目标格所在 63 格段的本地主方席；
 *   3. 线上 → 北席；无格/无路径 → 北席。
 *
 * 只数目标格、只数 `defenderSide` 的地面单位；空军、SP、设施不参与计数。
 */
export function resolveTargetSeat(input: {
  defenderSide: TeamSide
  targetHex: HexRef | null
  units: readonly TeamUnitView[]
  boundary: TeamBoundary | null
  /** 当前归属表；缺省时退化为按单位所在格判侧（仅用于纯函数夹具） */
  assignment?: TeamAssignment
}): TeamTargetSeat {
  const counts: Record<TeamCommand, number> = { north: 0, south: 0 }
  const targetKey = hexKey(input.targetHex)
  for (const unit of input.units) {
    if (!isGround(unit) || unit.side !== input.defenderSide) continue
    if (hexKey(unit.hex) !== targetKey) continue
    const assignedSeat = input.assignment?.units[unit.id]
    const command =
      assignedSeat === undefined
        ? input.targetHex === null || input.boundary === null
          ? 'north'
          : boundarySideOf(unit.hex ?? input.targetHex, input.boundary) === 'south'
            ? 'south'
            : 'north'
        : commandOfSeat(assignedSeat)
    counts[command] += 1
  }

  const boundarySide =
    input.targetHex === null || input.boundary === null
      ? null
      : boundarySideOf(input.targetHex, input.boundary)
  const localCommand: TeamCommand = boundarySide === 'south' ? 'south' : 'north'

  let command: TeamCommand
  let source: TeamTargetSeat['source']
  if (counts.north > counts.south) {
    command = 'north'
    source = 'unit-count'
  } else if (counts.south > counts.north) {
    command = 'south'
    source = 'unit-count'
  } else {
    command = localCommand
    source =
      input.targetHex === null || input.boundary === null
        ? 'no-boundary'
        : counts.north + counts.south === 0
          ? 'empty'
          : 'tie'
  }

  return {
    seatId: sideCommandSeat(input.defenderSide, command),
    command,
    source,
    counts,
    onLine: boundarySide === 'onLine',
  }
}

/** 只要主守席 id 的薄包装；交互开始时把返回值存下来，后续不再重算。 */
export function targetSeatId(input: {
  defenderSide: TeamSide
  targetHex: HexRef | null
  units: readonly TeamUnitView[]
  boundary: TeamBoundary | null
  assignment?: TeamAssignment
}): TeamSeatId {
  return resolveTargetSeat(input).seatId
}

export interface TeamTransferRecord {
  unitId: string
  fromSeatId: TeamSeatId | null
  toSeatId: TeamSeatId
}

export interface TeamTransferResult {
  assignment: TeamAssignment
  changed: readonly TeamTransferRecord[]
  /** 线上保留原席的单位 */
  keptOnLine: readonly string[]
  /** 专规 3.4 冻结保留原席的轴心 panzerGroup 单位 */
  keptFrozen: readonly string[]
  /** 无格/无路径/无法判定的单位：保留原席并记录 */
  unresolvedUnitIds: readonly string[]
}

/**
 * 玩家回合开始时的过线重算（方案 §4.3）。
 *
 * 只处理地面单位；空军 / SP / 运输点由调用方排除或不传入。
 */
export function resolveTeamTransfers(input: {
  assignment: TeamAssignment
  units: readonly TeamUnitView[]
  boundary: TeamBoundary | null
  panzerGroupTransferFrozen?: boolean
}): TeamTransferResult {
  const assignment: TeamAssignment = { units: { ...input.assignment.units } }
  const changed: TeamTransferRecord[] = []
  const keptOnLine: string[] = []
  const keptFrozen: string[] = []
  const unresolvedUnitIds: string[] = []
  const frozen = input.panzerGroupTransferFrozen === true

  for (const unit of input.units) {
    if (!isGround(unit)) continue
    if (isAxisPanzerGroup(unit) && frozen) {
      keptFrozen.push(unit.id)
      continue
    }
    if (unit.hex === null || input.boundary === null) {
      unresolvedUnitIds.push(unit.id)
      continue
    }
    const side = boundarySideOf(unit.hex, input.boundary)
    if (side === 'onLine') {
      keptOnLine.push(unit.id)
      continue
    }
    const toSeatId = sideCommandSeat(unit.side, side)
    const fromSeatId = assignment.units[unit.id] ?? null
    if (fromSeatId === toSeatId) continue
    assignment.units[unit.id] = toSeatId
    changed.push({ unitId: unit.id, fromSeatId, toSeatId })
  }

  return { assignment, changed, keptOnLine, keptFrozen, unresolvedUnitIds }
}

/** 当前格若不触发移交，给 UI 的投影原因；`null` 表示不显示 */
export function teamTransferHint(input: {
  unit: TeamUnitView
  currentSeatId: TeamSeatId
  boundary: TeamBoundary | null
  panzerGroupTransferFrozen?: boolean
}): 'onLine' | 'frozen' | 'unresolved' | 'willTransfer' | null {
  if (!isGround(input.unit)) return null
  if (isAxisPanzerGroup(input.unit) && input.panzerGroupTransferFrozen === true) return 'frozen'
  if (input.unit.hex === null || input.boundary === null) return 'unresolved'
  const side = boundarySideOf(input.unit.hex, input.boundary)
  if (side === 'onLine') return 'onLine'
  const target = sideCommandSeat(input.unit.side, side)
  return target === input.currentSeatId ? null : 'willTransfer'
}
