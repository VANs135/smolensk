import { describe, expect, it } from 'vitest'

import { createMultiTrackRailFacts, findUnitRecord, setupEntryViews } from '@/engine/rules'
import { assignInitialTeamSeats, type TeamUnitView } from '@/engine/rules/team-assignment'
import { teamBoundaryPath } from '@/engine/rules/team-boundary'

/**
 * 真实剧本 1 / 3 / 5 的初设归属计数（M1）
 *
 * 数据范围：`scenario-setup.json` 里能落到印刷格的**地面算子**，一格格展开；
 * 不含死亡堆、空军、SP、无锚点的自由项。剧本 2 / 4 / 6 分别共用初设 1 / 3 / 5。
 *
 * ★ 关键口径：`TeamUnitView.id` 是**盘上实例 id**，不是单位库记录 id。
 *   初设数据里同一记录会出现多份（例：`su-artillery-ru-arty-bde` 在初设 1 有 3 份、
 *   初设 3 有 11 份）；若拿记录 id 当归属键，`TeamAssignment.units` 会把它们互相覆盖，
 *   盘上真实棋子数就会少算。这里按 `记录 id#条目-序号` 造实例键。
 */

const TEAM_BOUNDARY = {
  west: { col: 1, row: 19 },
  east: { col: 62, row: 23 },
  path: teamBoundaryPath({
    from: { col: 1, row: 19 },
    to: { col: 62, row: 23 },
    facts: createMultiTrackRailFacts(),
  })!,
}

function setupTeamUnits(scenarioId: string): TeamUnitView[] {
  const units: TeamUnitView[] = []
  for (const entry of setupEntryViews(scenarioId)) {
    if (entry.anchors.length === 0) continue
    for (const [pieceIndex, piece] of entry.pieces.entries()) {
      if (piece.unitId === null) continue
      const record = findUnitRecord(piece.unitId)
      if (record === undefined || record.unitFamily === 'air') continue
      units.push({
        id: `${piece.unitId}#${entry.index}-${pieceIndex}`,
        side: entry.side,
        hex: entry.anchors[pieceIndex % entry.anchors.length]!,
        panzerGroup:
          record.panzerGroup === 'hoth' || record.panzerGroup === 'guderian'
            ? record.panzerGroup
            : null,
        formation: record.formation ?? null,
        kind: 'ground',
      })
    }
  }
  return units
}

function assignScenario(scenarioId: string) {
  const units = setupTeamUnits(scenarioId)
  const result = assignInitialTeamSeats({ units, boundary: TEAM_BOUNDARY })
  const seats: Record<string, number> = {}
  for (const seat of Object.values(result.assignment.units)) {
    seats[seat] = (seats[seat] ?? 0) + 1
  }
  const groups = result.balanceGroups
    .map((group) => `${group.id}:${group.unitIds.length}`)
    .sort((left, right) => left.localeCompare(right, 'en'))
  return { units, result, seats, groups }
}

const CASES = [
  {
    scenarioId: '1',
    total: 184,
    seats: {
      'axis-hoth': 30,
      'axis-guderian': 56,
      'soviet-western': 42,
      'soviet-reserve': 56,
    },
    groups: [
      'axis|4.18:1',
      'soviet|12.18:1',
      'soviet|15.19:1',
      'soviet|17.19:2',
      'soviet|18.18:2',
      'soviet|22.19:1',
      'soviet|23.20:2',
      'soviet|26.19:3',
    ],
  },
  {
    scenarioId: '3',
    total: 287,
    seats: {
      'axis-hoth': 64,
      'axis-guderian': 104,
      'soviet-western': 57,
      'soviet-reserve': 62,
    },
    groups: [
      'axis|11.18:1',
      'axis|18.18:3',
      'axis|22.19:3',
      'axis|25.20:1',
      'axis|4.18:1',
      'soviet|29.19:2',
      'soviet|31.19:1',
      'soviet|33.19:1',
      'soviet|35.19:1',
      'soviet|36.18:1',
      'soviet|42.20:3',
      'soviet|46.20:4',
      'soviet|49.20:1',
      'soviet|52.20:1',
      'soviet|54.19:1',
      'soviet|56.20:5',
      'soviet|27.20:1',
    ].sort((left, right) => left.localeCompare(right, 'en')),
  },
  {
    scenarioId: '5',
    total: 327,
    seats: {
      'axis-hoth': 68,
      'axis-guderian': 112,
      'soviet-western': 72,
      'soviet-reserve': 75,
    },
    groups: [
      'axis|18.18:1',
      'axis|24.19:1',
      'axis|34.18:7',
      'axis|37.18:3',
      'soviet|41.21:2',
      'soviet|42.20:1',
      'soviet|44.20:4',
      'soviet|46.20:3',
      'soviet|49.20:2',
      'soviet|54.19:2',
      'soviet|56.20:6',
    ].sort((left, right) => left.localeCompare(right, 'en')),
  },
]

describe('2v2 真实剧本初设归属', () => {
  for (const testCase of CASES) {
    it(`剧本 ${testCase.scenarioId}：逐实例归属与平衡池计数`, () => {
      const { units, result, seats, groups } = assignScenario(testCase.scenarioId)

      expect(units).toHaveLength(testCase.total)
      // 每个可落格地面实例都恰好拿到一个席，不丢不重。
      expect(Object.keys(result.assignment.units)).toHaveLength(testCase.total)
      expect(result.unresolvedUnitIds).toEqual([])
      expect(seats).toEqual(testCase.seats)
      expect(groups).toEqual(testCase.groups)

      // 轴心 panzerGroup 整组按集群，与所在格无关。
      for (const unit of units) {
        if (unit.side !== 'axis' || unit.panzerGroup === null) continue
        expect(result.assignment.units[unit.id]).toBe(
          unit.panzerGroup === 'hoth' ? 'axis-hoth' : 'axis-guderian',
        )
      }
    })
  }

  it('同一单位库记录的多份初设互不覆盖', () => {
    const { units, result } = assignScenario('3')
    const artillery = units.filter((unit) => unit.id.startsWith('su-artillery-ru-arty-bde#'))
    expect(artillery.length).toBeGreaterThan(1)
    for (const unit of artillery) expect(result.assignment.units[unit.id]).toBeDefined()
  })
})
