import { describe, expect, it } from 'vitest'

import {
  assignInitialTeamSeats,
  panzerGroupTransferFrozen,
  resolveTargetSeat,
  resolveTeamTransfers,
  targetSeatId,
  teamTransferHint,
  type TeamAssignment,
  type TeamBoundary,
  type TeamUnitView,
} from '@/engine/rules'

/**
 * 2v2 铁路分区 M1：初设归属、平衡池与过线移交。
 *
 * 测法边界：
 *   · 用 3 列简化多轨线做**纯函数夹具**，只验规则分支；
 *     真实 63 格路径由 `boundary-polyline-flow.test.ts` 钉住。
 *   · 不验 UI / 联机写入；那属于 M2。
 */

const BOUNDARY: TeamBoundary = {
  west: { col: 1, row: 19 },
  east: { col: 3, row: 19 },
  path: [
    { col: 1, row: 19 },
    { col: 2, row: 19 },
    { col: 3, row: 19 },
  ],
}

const axisUnit = (
  id: string,
  hex: TeamUnitView['hex'],
  extra: Partial<TeamUnitView> = {},
): TeamUnitView => ({ id, side: 'axis', hex, ...extra })

const sovietUnit = (
  id: string,
  hex: TeamUnitView['hex'],
  extra: Partial<TeamUnitView> = {},
): TeamUnitView => ({ id, side: 'soviet', hex, ...extra })

describe('2v2 初设归属', () => {
  it('★ 轴心 panzerGroup 整组按集群，越线也不看线', () => {
    const result = assignInitialTeamSeats({
      boundary: BOUNDARY,
      units: [
        axisUnit('hoth-south', { col: 2, row: 18 }, { panzerGroup: 'hoth' }),
        axisUnit('guderian-north', { col: 2, row: 20 }, { panzerGroup: 'guderian' }),
      ],
    })
    expect(result.assignment.units['hoth-south']).toBe('axis-hoth')
    expect(result.assignment.units['guderian-north']).toBe('axis-guderian')
    expect(result.balanceGroups).toHaveLength(0)
  })

  it('★ 苏联 formation 不整组：线上默认北，进线只按逐单位侧别', () => {
    const result = assignInitialTeamSeats({
      boundary: BOUNDARY,
      units: [
        sovietUnit('form-online', { col: 2, row: 19 }, { formation: '1.Mot' }),
        sovietUnit('form-north', { col: 2, row: 20 }, { formation: '1.Mot' }),
        sovietUnit('form-south', { col: 2, row: 18 }, { formation: '1.Mot' }),
      ],
    })
    expect(result.assignment.units['form-online']).toBe('soviet-western')
    expect(result.assignment.units['form-north']).toBe('soviet-western')
    expect(result.assignment.units['form-south']).toBe('soviet-reserve')
    // 苏联 formation 不进平衡池
    expect(result.balanceGroups).toHaveLength(0)
  })

  it('★ 线上独立单位进平衡池；同一格同组不拆散，默认补少席', () => {
    const result = assignInitialTeamSeats({
      boundary: BOUNDARY,
      units: [
        // 轴心固定：北 2（Hoth + 独立北）、南 1（Guderian）
        axisUnit('hoth', { col: 2, row: 18 }, { panzerGroup: 'hoth' }),
        axisUnit('axis-north', { col: 1, row: 20 }),
        axisUnit('guderian', { col: 2, row: 20 }, { panzerGroup: 'guderian' }),
        // 同格 2 个线上独立单位 ⇒ 一组，补少的南侧
        axisUnit('pool-a', { col: 2, row: 19 }),
        axisUnit('pool-b', { col: 2, row: 19 }),
      ],
    })
    expect(result.balanceGroups).toHaveLength(1)
    const group = result.balanceGroups[0]!
    expect(group.unitIds).toEqual(['pool-a', 'pool-b'])
    expect(group.defaultSeatId).toBe('axis-guderian')
    expect(result.assignment.units['pool-a']).toBe('axis-guderian')
    expect(result.assignment.units['pool-b']).toBe('axis-guderian')
  })

  it('★ 南北一样多时平衡池归北（持平归北）', () => {
    const result = assignInitialTeamSeats({
      boundary: BOUNDARY,
      units: [
        axisUnit('hoth', { col: 2, row: 18 }, { panzerGroup: 'hoth' }),
        axisUnit('guderian', { col: 2, row: 20 }, { panzerGroup: 'guderian' }),
        axisUnit('pool', { col: 2, row: 19 }),
      ],
    })
    expect(result.balanceGroups[0]!.defaultSeatId).toBe('axis-hoth')
    expect(result.assignment.units['pool']).toBe('axis-hoth')
  })

  it('★ 手动改选只改平衡组，同组仍不拆散', () => {
    const units = [
      axisUnit('hoth', { col: 2, row: 18 }, { panzerGroup: 'hoth' }),
      axisUnit('axis-north', { col: 1, row: 20 }),
      axisUnit('guderian', { col: 2, row: 20 }, { panzerGroup: 'guderian' }),
      axisUnit('pool-a', { col: 2, row: 19 }),
      axisUnit('pool-b', { col: 2, row: 19 }),
    ]
    const groupId = 'axis|2.19'
    const result = assignInitialTeamSeats({
      boundary: BOUNDARY,
      units,
      balanceChoices: [{ groupId, command: 'north' }],
    })
    const group = result.balanceGroups[0]!
    expect(group.defaultSeatId).toBe('axis-guderian')
    expect(result.assignment.units['pool-a']).toBe('axis-hoth')
    expect(result.assignment.units['pool-b']).toBe('axis-hoth')
  })

  it('★ 无格/无路径：非集群单位归北并记 unresolved；轴心集群仍固定', () => {
    const noHex = assignInitialTeamSeats({
      boundary: BOUNDARY,
      units: [axisUnit('lost', null), sovietUnit('lost-s', null)],
    })
    expect(noHex.assignment.units['lost']).toBe('axis-hoth')
    expect(noHex.assignment.units['lost-s']).toBe('soviet-western')
    expect(noHex.unresolvedUnitIds).toEqual(['lost', 'lost-s'])

    const noBoundary = assignInitialTeamSeats({
      boundary: null,
      units: [
        axisUnit('hoth', { col: 2, row: 18 }, { panzerGroup: 'hoth' }),
        axisUnit('guderian', { col: 2, row: 20 }, { panzerGroup: 'guderian' }),
        axisUnit('ind', { col: 2, row: 20 }),
      ],
    })
    expect(noBoundary.assignment.units['hoth']).toBe('axis-hoth')
    expect(noBoundary.assignment.units['guderian']).toBe('axis-guderian')
    expect(noBoundary.assignment.units['ind']).toBe('axis-hoth')
    expect(noBoundary.unresolvedUnitIds).toEqual(['ind'])
  })

  it('★ 空军/SP 不进入地面归属表', () => {
    const result = assignInitialTeamSeats({
      boundary: BOUNDARY,
      units: [
        axisUnit('air', { col: 2, row: 20 }, { kind: 'air' }),
        axisUnit('sp', { col: 2, row: 20 }, { kind: 'sp' }),
        axisUnit('ground', { col: 2, row: 20 }),
      ],
    })
    expect(result.assignment.units['air']).toBeUndefined()
    expect(result.assignment.units['sp']).toBeUndefined()
    expect(result.assignment.units['ground']).toBe('axis-hoth')
  })
})

describe('2v2 目标主守席', () => {
  const target = (col: number, row: number) => ({ col, row })
  const assignmentOf = (
    units: Record<string, TeamAssignment['units'][string]>,
  ): TeamAssignment => ({
    units,
  })

  it('★ 目标格 2 西方面军 + 1 预备方面军 ⇒ 西方面军为主', () => {
    const units = [
      sovietUnit('w1', target(2, 20), { formation: '西方面军' }),
      sovietUnit('w2', target(2, 20), { formation: '西方面军' }),
      sovietUnit('r1', target(2, 20), { formation: '预备方面军' }),
    ]
    const result = resolveTargetSeat({
      defenderSide: 'soviet',
      targetHex: target(2, 20),
      boundary: BOUNDARY,
      units,
      assignment: assignmentOf({
        w1: 'soviet-western',
        w2: 'soviet-western',
        r1: 'soviet-reserve',
      }),
    })
    expect(result.seatId).toBe('soviet-western')
    expect(result.counts).toEqual({ north: 2, south: 1 })
    expect(result.source).toBe('unit-count')
  })

  it('★ 1:1 平局 ⇒ 目标格所在段的本地主方席；南段归预备方面军', () => {
    const units = [
      sovietUnit('w1', target(2, 18), { formation: '西方面军' }),
      sovietUnit('r1', target(2, 18), { formation: '预备方面军' }),
    ]
    const result = resolveTargetSeat({
      defenderSide: 'soviet',
      targetHex: target(2, 18),
      boundary: BOUNDARY,
      units,
      assignment: assignmentOf({ w1: 'soviet-western', r1: 'soviet-reserve' }),
    })
    expect(result.seatId).toBe('soviet-reserve')
    expect(result.source).toBe('tie')
  })

  it('★ 线上 1:1 ⇒ 北先；0:0 线上也归北', () => {
    const tie = resolveTargetSeat({
      defenderSide: 'soviet',
      targetHex: target(2, 19),
      boundary: BOUNDARY,
      units: [
        sovietUnit('w1', target(2, 19), { formation: '西方面军' }),
        sovietUnit('r1', target(2, 19), { formation: '预备方面军' }),
      ],
      assignment: assignmentOf({ w1: 'soviet-western', r1: 'soviet-reserve' }),
    })
    expect(tie.seatId).toBe('soviet-western')
    expect(tie.source).toBe('tie')
    expect(tie.onLine).toBe(true)

    const empty = resolveTargetSeat({
      defenderSide: 'soviet',
      targetHex: target(2, 19),
      boundary: BOUNDARY,
      units: [],
    })
    expect(empty.seatId).toBe('soviet-western')
    expect(empty.source).toBe('empty')
  })

  it('★ 目标格无地面单位 ⇒ 按段本地主方席；南段归预备方面军', () => {
    const result = resolveTargetSeat({
      defenderSide: 'soviet',
      targetHex: target(2, 18),
      boundary: BOUNDARY,
      units: [sovietUnit('air', target(2, 18), { kind: 'air' })],
    })
    expect(result.seatId).toBe('soviet-reserve')
    expect(result.source).toBe('empty')
    expect(result.counts).toEqual({ north: 0, south: 0 })
  })

  it('★ HQ 计入个数；空军/SP/设施不计入', () => {
    const result = resolveTargetSeat({
      defenderSide: 'axis',
      targetHex: target(2, 18),
      boundary: BOUNDARY,
      units: [
        axisUnit('hq', target(2, 18), { formation: 'HQ' }),
        axisUnit('air', target(2, 18), { kind: 'air' }),
        axisUnit('sp', target(2, 18), { kind: 'sp' }),
        axisUnit('other', target(2, 18), { kind: 'other' }),
      ],
      assignment: assignmentOf({ hq: 'axis-hoth' }),
    })
    expect(result.counts).toEqual({ north: 1, south: 0 })
    expect(result.seatId).toBe('axis-hoth')
  })

  it('★ 无路径/无格 ⇒ 北席并标 no-boundary', () => {
    expect(
      targetSeatId({ defenderSide: 'soviet', targetHex: null, units: [], boundary: null }),
    ).toBe('soviet-western')
    const result = resolveTargetSeat({
      defenderSide: 'soviet',
      targetHex: null,
      units: [],
      boundary: null,
    })
    expect(result.source).toBe('no-boundary')
  })
})

describe('2v2 过线移交', () => {
  it('★ 普通单位按 63 格线换手；线上保留；空军跳过', () => {
    const result = resolveTeamTransfers({
      boundary: BOUNDARY,
      assignment: {
        units: {
          'axis-ind': 'axis-hoth',
          'soviet-ind': 'soviet-reserve',
          online: 'soviet-western',
        },
      },
      units: [
        axisUnit('axis-ind', { col: 2, row: 18 }),
        sovietUnit('soviet-ind', { col: 2, row: 20 }),
        sovietUnit('online', { col: 2, row: 19 }),
        axisUnit('air', { col: 2, row: 18 }, { kind: 'air' }),
      ],
    })
    expect(result.assignment.units['axis-ind']).toBe('axis-guderian')
    expect(result.assignment.units['soviet-ind']).toBe('soviet-western')
    expect(result.assignment.units['online']).toBe('soviet-western')
    expect(result.assignment.units['air']).toBeUndefined()
    expect(result.changed.map((item) => item.unitId).sort()).toEqual(['axis-ind', 'soviet-ind'])
    expect(result.keptOnLine).toEqual(['online'])
  })

  it('★ 3.4 冻结只停轴心 panzerGroup，普通轴心单位照常移交', () => {
    const result = resolveTeamTransfers({
      boundary: BOUNDARY,
      panzerGroupTransferFrozen: true,
      assignment: {
        units: {
          hoth: 'axis-hoth',
          guderian: 'axis-guderian',
          'axis-ind': 'axis-hoth',
        },
      },
      units: [
        axisUnit('hoth', { col: 2, row: 18 }, { panzerGroup: 'hoth' }),
        axisUnit('guderian', { col: 2, row: 20 }, { panzerGroup: 'guderian' }),
        axisUnit('axis-ind', { col: 2, row: 18 }),
      ],
    })
    expect(result.assignment.units['hoth']).toBe('axis-hoth')
    expect(result.assignment.units['guderian']).toBe('axis-guderian')
    expect(result.assignment.units['axis-ind']).toBe('axis-guderian')
    expect(result.keptFrozen).toEqual(['hoth', 'guderian'])
    expect(result.changed.map((item) => item.unitId)).toEqual(['axis-ind'])
  })

  it('★ 冻结到期后轴心 panzerGroup 也按线换手', () => {
    const result = resolveTeamTransfers({
      boundary: BOUNDARY,
      panzerGroupTransferFrozen: false,
      assignment: { units: { hoth: 'axis-hoth' } },
      units: [axisUnit('hoth', { col: 2, row: 18 }, { panzerGroup: 'hoth' })],
    })
    expect(result.assignment.units['hoth']).toBe('axis-guderian')
    expect(result.changed[0]).toMatchObject({
      unitId: 'hoth',
      fromSeatId: 'axis-hoth',
      toSeatId: 'axis-guderian',
    })
  })

  it('★ 无格/无路径保留原席并记录，不猜一侧', () => {
    const result = resolveTeamTransfers({
      boundary: null,
      assignment: { units: { lost: 'axis-guderian', hoth: 'axis-hoth' } },
      units: [
        axisUnit('lost', null),
        axisUnit('hoth', { col: 2, row: 18 }, { panzerGroup: 'hoth' }),
      ],
    })
    expect(result.assignment.units['lost']).toBe('axis-guderian')
    expect(result.assignment.units['hoth']).toBe('axis-hoth')
    expect(result.unresolvedUnitIds).toEqual(['lost', 'hoth'])
  })

  it('★ 3.4 冻结日期：8/18 冻结、8/19 不冻结；4.1a 忽略时无冻结', () => {
    expect(panzerGroupTransferFrozen({ date: '1941-08-18' })).toBe(true)
    expect(panzerGroupTransferFrozen({ date: '1941-08-19' })).toBe(false)
    expect(
      panzerGroupTransferFrozen({ date: '1941-08-18', ignorePanzerGroupConstraints: true }),
    ).toBe(false)
  })

  it('★ UI 提示：冻结 / 线上 / 将移交 / 无变化', () => {
    const hoth = axisUnit('hoth', { col: 2, row: 18 }, { panzerGroup: 'hoth' })
    expect(
      teamTransferHint({
        unit: hoth,
        currentSeatId: 'axis-hoth',
        boundary: BOUNDARY,
        panzerGroupTransferFrozen: true,
      }),
    ).toBe('frozen')
    expect(teamTransferHint({ unit: hoth, currentSeatId: 'axis-hoth', boundary: BOUNDARY })).toBe(
      'willTransfer',
    )
    expect(
      teamTransferHint({
        unit: sovietUnit('online', { col: 2, row: 19 }),
        currentSeatId: 'soviet-western',
        boundary: BOUNDARY,
      }),
    ).toBe('onLine')
    expect(
      teamTransferHint({
        unit: axisUnit('north', { col: 2, row: 20 }),
        currentSeatId: 'axis-hoth',
        boundary: BOUNDARY,
      }),
    ).toBeNull()
  })
})
