import { computed, ref, type Ref } from 'vue'
import { mapConfig } from '@/data'
import type { HexRef } from '@/data'
import type { BoundaryLine } from '@/render/map-render'
import {
  assignInitialTeamSeats,
  createMultiTrackRailFacts,
  boundarySideOf,
  panzerGroupBoundaryPath,
  panzerGroupTransferFrozen,
  resolveTargetSeat,
  resolveTeamTransfers,
  sideCommandSeat,
  teamBoundaryPath,
  type PanzerGroupBoundary,
  type TeamAssignment,
  type TeamBalanceChoice,
  type TeamBoundary,
  type TeamSeatId,
  type TeamTargetSeat,
  type TeamTransferRecord,
  type TeamUnitView,
} from '@/engine/rules'
import type { ConsoleUnit } from './workbench-model'

/**
 * 分界线投影：专规 3.4a 的 45 格线 + 2v2 全图 63 格线。
 *
 * 从 `workbench.ts` 拆出，避免主 store 越过 `max-lines`；所有值仍是 computed，
 * 判据与渲染共用同一条路径，不在这里做第二套几何。
 */
export function createBoundaryProjection(
  panzerGroupBoundary: Ref<PanzerGroupBoundary | null>,
  units: Ref<ConsoleUnit[]>,
) {
  const teamModeActive = ref(false)
  /** 初设平衡池的手动改选；仅 team-pvp 生效，清盘时由初设层清空 */
  const teamBalanceChoices = ref<readonly TeamBalanceChoice[]>([])
  /** 初设收束时冻结的归属快照；过线移交只改这份，不重算初设 */
  const teamAssignmentBaseline = ref<TeamAssignment | null>(null)
  /** 最近一次玩家回合开始的过线移交记录（仅本机显示，不改归属表以外的东西） */
  const teamTransferRecords = ref<readonly TeamTransferRecord[]>([])
  /** 最近一次重算里因 3.4 冻结而未移交的轴心编队算子 */
  const teamFrozenUnitIds = ref<readonly string[]>([])
  /** 本机玩家所在团队席；只用于写操作闸门，不随房间同步 */
  const teamMySeatId = ref<TeamSeatId | null>(null)
  /**
   * 本机玩家控制的多席（PVE 四席演练：本方北/南）。
   *
   * 联机四席房一人一席，保持空数组，仍走 `teamMySeatId`；两席同控时
   * 以本表为准，避免把同一方的第二席当敌方单位挡掉。
   */
  const teamControlledSeatIds = ref<readonly TeamSeatId[]>([])

  const panzerBoundaryPath = computed<readonly HexRef[] | null>(() =>
    panzerGroupBoundary.value === null
      ? null
      : panzerGroupBoundaryPath({
          from: panzerGroupBoundary.value.west,
          to: panzerGroupBoundary.value.east,
          facts: createMultiTrackRailFacts(),
        }),
  )

  const panzerGroupBoundaryWithPath = computed<PanzerGroupBoundary | null>(() => {
    const boundary = panzerGroupBoundary.value
    if (boundary === null) return null
    const path = panzerBoundaryPath.value
    return path === null ? boundary : { ...boundary, path }
  })

  const teamBoundary = computed<TeamBoundary | null>(() => {
    const pair = mapConfig.teamBoundary?.[0]
    if (pair === undefined) return null
    const [west, east] = pair
    if (west === undefined || east === undefined) return null
    return { west: { ...west }, east: { ...east } }
  })

  const teamBoundaryPathValue = computed<readonly HexRef[] | null>(() =>
    teamBoundary.value === null
      ? null
      : teamBoundaryPath({
          from: teamBoundary.value.west,
          to: teamBoundary.value.east,
          facts: createMultiTrackRailFacts(),
        }),
  )

  const teamBoundaryWithPath = computed<TeamBoundary | null>(() => {
    const boundary = teamBoundary.value
    if (boundary === null) return null
    const path = teamBoundaryPathValue.value
    return path === null ? boundary : { ...boundary, path }
  })

  const teamUnitViews = computed<TeamUnitView[]>(() =>
    units.value.map((unit) => ({
      id: unit.instanceId,
      side: unit.side,
      hex: unit.hex,
      panzerGroup: unit.panzerGroup,
      formation: unit.formation,
      kind:
        unit.noncombatKind === 'sp'
          ? ('sp' as const)
          : /*
             * 运输点/补给延伸点是标记，不参与地面归属与目标主守席计数；
             * 有机卡车仍按地面非战斗单位处理（它有编队/机动，不等于标记）。
             */
            unit.noncombatKind == null || unit.noncombatKind === 'organic_truck'
            ? ('ground' as const)
            : ('other' as const),
    })),
  )

  const teamSetupAssignment = computed(() =>
    assignInitialTeamSeats({
      boundary: teamBoundaryWithPath.value,
      balanceChoices: teamBalanceChoices.value,
      units: teamUnitViews.value,
    }),
  )

  const teamAssignment = computed<TeamAssignment>(() => teamSetupAssignment.value.assignment)

  const teamBalanceGroups = computed(() => teamSetupAssignment.value.balanceGroups)

  /** 当前生效的归属：初设收束后读冻结快照，收束前读实时投影。 */
  const teamCurrentAssignment = computed<TeamAssignment>(
    () => teamAssignmentBaseline.value ?? teamAssignment.value,
  )

  /** 每席当前存活地面单位数；初设面板与顶部席位条共用。 */
  const teamSeatCounts = computed<Record<TeamSeatId, number>>(() => {
    const counts: Record<TeamSeatId, number> = {
      'axis-hoth': 0,
      'axis-guderian': 0,
      'soviet-western': 0,
      'soviet-reserve': 0,
    }
    // 快照在初设收束时冻结，战损/撤退会从 `units` 拿掉算子但不会改快照；
    // 用当前存活地面单位做一次交集，避免席位条继续显示已阵亡单位。
    const liveGroundIds = new Set(
      teamUnitViews.value.filter((unit) => unit.kind === 'ground').map((unit) => unit.id),
    )
    for (const [instanceId, seatId] of Object.entries(teamCurrentAssignment.value.units)) {
      if (liveGroundIds.has(instanceId)) counts[seatId] += 1
    }
    return counts
  })

  /** 单位当前归属席；不在归属表里返回 null。 */
  function teamUnitSeat(instanceId: string): TeamSeatId | null {
    return teamCurrentAssignment.value.units[instanceId] ?? null
  }

  /**
   * 本席是否可以对该单位做写操作（移动 / 战斗 / 炮击等）。
   *
   * 团队模式未激活、或本机尚未确定席位时放行；归属表里查不到的单位也放行，
   * 避免一张残缺的归属快照把整盘锁死。只读查看不经过这里。
   */
  function canControlUnit(instanceId: string): boolean {
    if (!teamModeActive.value) return true
    const controlled = teamControlledSeatIds.value
    /*
     * PVE 四席演练：本机控制本方两席。归属快照可能尚未提交（读档/初设），
     * 但两席名单是同一方的完整集合，直接按当前归属表过滤即可；否则
     * 未提交快照会把同方第二席的单位当成“非本席”一并放行。
     */
    if (controlled.length > 1) {
      const seat = teamUnitSeat(instanceId)
      return seat === null || controlled.includes(seat)
    }
    if (teamAssignmentBaseline.value === null) return true
    const own = teamMySeatId.value
    if (own === null) return true
    const seat = teamUnitSeat(instanceId)
    return seat === null || seat === own
  }

  function setTeamMySeatId(seatId: TeamSeatId | null): void {
    teamMySeatId.value = seatId
  }

  /** 本机控制多席；传空数组恢复单席/未设席的旧路径 */
  function setTeamControlledSeats(seatIds: readonly TeamSeatId[]): void {
    teamControlledSeatIds.value = [...new Set(seatIds)]
  }

  /**
   * 2v2 目标格主守席：按目标格守方地面单位数判定，平局归本地段主方席。
   *
   * 团队模式未激活、目标为空或边界不可解析时返回 null；只读投影，不改盘面。
   */
  function teamTargetSeatOf(
    targetHex: HexRef | null,
    defenderSide: TeamUnitView['side'],
  ): TeamTargetSeat | null {
    const boundary = teamBoundaryWithPath.value
    if (!teamModeActive.value || boundary === null || targetHex === null) return null
    return resolveTargetSeat({
      defenderSide,
      targetHex,
      units: teamUnitViews.value,
      boundary,
      assignment: teamCurrentAssignment.value,
    })
  }

  /**
   * 本方玩家回合开始的过线重算（方案 §4.3）。
   *
   * 只重算 `side` 自己的地面单位，避免在对手回合提前把刚过线的单位换席；
   * 轴心 `panzerGroup` 在专规 3.4 有效期内冻结，`ignore` 由 4.1a 选项传入。
   */
  function applyTeamTransfers(
    side: TeamUnitView['side'],
    date: string,
    ignorePanzerGroupConstraints: boolean,
  ): readonly TeamTransferRecord[] {
    const boundary = teamBoundaryWithPath.value
    const baseline = teamAssignmentBaseline.value
    if (!teamModeActive.value || boundary === null || baseline === null) return []
    const result = resolveTeamTransfers({
      assignment: baseline,
      units: teamUnitViews.value.filter((unit) => unit.side === side),
      boundary,
      panzerGroupTransferFrozen: panzerGroupTransferFrozen({
        date,
        ignorePanzerGroupConstraints,
      }),
    })
    teamAssignmentBaseline.value = result.assignment
    teamTransferRecords.value = [...result.changed]
    teamFrozenUnitIds.value = [...result.keptFrozen]
    return result.changed
  }

  /** 目标格按团队线应归的席；只用于 2v2 视图提示，不写归属。 */
  function teamSeatAtHex(
    side: TeamUnitView['side'],
    hex: { col: number; row: number },
  ): TeamSeatId | null {
    const boundary = teamBoundaryWithPath.value
    if (!teamModeActive.value || boundary === null) return null
    const boundarySide = boundarySideOf(hex, boundary)
    if (boundarySide === 'onLine') return null
    return sideCommandSeat(side, boundarySide)
  }

  /** 2v2 全图团队线（63 格）的渲染投影；团队模式未激活时返回 null。 */
  const teamBoundaryView = computed<BoundaryLine | null>(() => {
    if (!teamModeActive.value) return null
    const boundary = teamBoundary.value
    if (boundary === null) return null
    return {
      from: { ...boundary.west },
      to: { ...boundary.east },
      ...(teamBoundaryPathValue.value === null ? {} : { path: teamBoundaryPathValue.value }),
    }
  })

  /** 2v2：切换团队模式（联机层进入/退出 team-pvp 房间时调用） */
  function setTeamModeActive(active: boolean): void {
    teamModeActive.value = active
    if (!active) {
      teamBalanceChoices.value = []
      teamAssignmentBaseline.value = null
      teamTransferRecords.value = []
      teamFrozenUnitIds.value = []
      teamMySeatId.value = null
      teamControlledSeatIds.value = []
    }
  }

  /** 2v2：平衡池逐组改选；组必须存在，命令只在本方北/南内选 */
  function setTeamBalanceChoice(groupId: string, command: TeamBalanceChoice['command']): boolean {
    if (!teamBalanceGroups.value.some((item) => item.id === groupId)) return false
    teamBalanceChoices.value = [
      ...teamBalanceChoices.value.filter((choice) => choice.groupId !== groupId),
      { groupId, command },
    ]
    return true
  }

  /** 2v2：清空平衡池改选（重开初设/清盘时调用） */
  function clearTeamBalanceChoices(): void {
    teamBalanceChoices.value = []
  }

  /**
   * 2v2：初设收束时冻结归属快照。
   *
   * 之后的对局只在这份快照上做过线移交；不再按单位当前位置重算初设归属。
   */
  function commitTeamAssignment(): TeamAssignment {
    const snapshot: TeamAssignment = { units: { ...teamAssignment.value.units } }
    teamAssignmentBaseline.value = snapshot
    return snapshot
  }

  /** 新局/换剧本：清空 2v2 归属快照与过线留痕，保留当前席位身份。 */
  function clearTeamRuntime(): void {
    teamAssignmentBaseline.value = null
    teamTransferRecords.value = []
    teamFrozenUnitIds.value = []
  }

  return {
    panzerBoundaryPath,
    panzerGroupBoundaryWithPath,
    teamBoundary,
    teamBoundaryPathValue,
    teamBoundaryWithPath,
    teamSetupAssignment,
    teamAssignment,
    teamPublic: {
      teamBalanceGroups,
      teamBalanceChoices,
      teamCurrentAssignment,
      teamSeatCounts,
      teamMySeatId,
      teamControlledSeatIds,
      teamUnitSeat,
      canControlUnit,
      teamTargetSeatOf,
      teamSeatAtHex,
      applyTeamTransfers,
      teamTransferRecords,
      teamFrozenUnitIds,
      teamModeActive,
      teamBoundaryView,
      teamAssignmentBaseline,
      setTeamModeActive,
      setTeamMySeatId,
      setTeamControlledSeats,
      setTeamBalanceChoice,
      clearTeamBalanceChoices,
      commitTeamAssignment,
      clearTeamRuntime,
    },
  }
}
