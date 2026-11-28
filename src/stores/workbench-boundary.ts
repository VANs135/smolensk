import { computed, type Ref } from 'vue'
import { mapConfig } from '@/data'
import type { HexRef } from '@/data'
import {
  assignInitialTeamSeats,
  createMultiTrackRailFacts,
  panzerGroupBoundaryPath,
  teamBoundaryPath,
  type PanzerGroupBoundary,
  type TeamAssignment,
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

  return {
    panzerBoundaryPath,
    panzerGroupBoundaryWithPath,
    teamBoundary,
    teamBoundaryPathValue,
    teamBoundaryWithPath,
    teamSetupAssignment,
    teamAssignment,
  }
}
