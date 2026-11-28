import { computed, ref, type Ref } from 'vue'
import { mapConfig } from '@/data'
import type { HexRef } from '@/data'
import type { BoundaryLine } from '@/render/map-render'
import {
  assignInitialTeamSeats,
  createMultiTrackRailFacts,
  panzerGroupBoundaryPath,
  teamBoundaryPath,
  type PanzerGroupBoundary,
  type TeamAssignment,
  type TeamBalanceChoice,
  type TeamBoundary,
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

  const teamSetupAssignment = computed(() =>
    assignInitialTeamSeats({
      boundary: teamBoundaryWithPath.value,
      balanceChoices: teamBalanceChoices.value,
      units: units.value.map((unit) => ({
        id: unit.instanceId,
        side: unit.side,
        hex: unit.hex,
        panzerGroup: unit.panzerGroup,
        formation: unit.formation,
        kind:
          unit.noncombatKind === 'sp'
            ? ('sp' as const)
            : unit.noncombatKind === 'air_base' ||
                unit.noncombatKind === 'hedgehog' ||
                unit.noncombatKind === 'port'
              ? ('other' as const)
              : ('ground' as const),
      })),
    }),
  )

  const teamAssignment = computed<TeamAssignment>(() => teamSetupAssignment.value.assignment)

  const teamBalanceGroups = computed(() => teamSetupAssignment.value.balanceGroups)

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
      teamModeActive,
      teamBoundaryView,
      teamAssignmentBaseline,
      setTeamModeActive,
      setTeamBalanceChoice,
      clearTeamBalanceChoices,
      commitTeamAssignment,
    },
  }
}
