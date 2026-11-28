import { describe, expect, it } from 'vitest'

import {
  ONLINE_SEATS,
  ONLINE_SEAT_META,
  onlineSeatOfPlayer,
  onlineTeamWindowSeatId,
  teamFirstWindowCommand,
  type OnlineRoomRecord,
  type OnlineState,
} from '@/net/online-types'

function teamRoom(overrides: Partial<OnlineRoomRecord> = {}): OnlineRoomRecord {
  return {
    code: 'ABCD',
    mode: 'team-pvp',
    token: 'token',
    name: '2v2',
    hostId: '北霍特',
    guestId: null,
    hostSide: 'axis',
    guestSide: 'soviet',
    writerSide: 'axis',
    scenarioId: null,
    stage: 'lobby',
    playerCount: 2,
    joinable: true,
    seq: 1,
    updatedAt: '2026-11-28T00:00:00.000Z',
    stateHash: 'hash',
    state: {
      stage: 'lobby',
      protocol: 4,
      dataVersion: 'test',
      scenarioId: null,
    },
    seats: [
      { seatId: 'axis-hoth', playerId: '北霍特', side: 'axis', command: 'north' },
      { seatId: 'axis-guderian', playerId: '南古德', side: 'axis', command: 'south' },
      { seatId: 'soviet-western', playerId: null, side: 'soviet', command: 'north' },
      { seatId: 'soviet-reserve', playerId: null, side: 'soviet', command: 'south' },
    ],
    ...overrides,
  }
}

describe('online 2v2 seat helpers', () => {
  it('固定四席顺序与阵营命令一致', () => {
    expect(ONLINE_SEATS).toEqual(['axis-hoth', 'axis-guderian', 'soviet-western', 'soviet-reserve'])
    expect(ONLINE_SEAT_META['axis-hoth']).toMatchObject({ side: 'axis', command: 'north' })
    expect(ONLINE_SEAT_META['axis-guderian']).toMatchObject({ side: 'axis', command: 'south' })
    expect(ONLINE_SEAT_META['soviet-western']).toMatchObject({ side: 'soviet', command: 'north' })
    expect(ONLINE_SEAT_META['soviet-reserve']).toMatchObject({ side: 'soviet', command: 'south' })
  })

  it('按玩家 ID 找到团队房席位，双人房不返回席位', () => {
    expect(onlineSeatOfPlayer(teamRoom(), '南古德')?.seatId).toBe('axis-guderian')
    expect(onlineSeatOfPlayer(teamRoom(), '路人')).toBeNull()
    expect(onlineSeatOfPlayer(teamRoom({ mode: 'duel' }), '北霍特')).toBeNull()
    expect(onlineSeatOfPlayer(null, '北霍特')).toBeNull()
  })

  it('读取团队房窗口席；非团队房或缺窗口返回 null', () => {
    const room = teamRoom({
      state: {
        stage: 'setup',
        protocol: 4,
        dataVersion: 'test',
        scenarioId: '1',
        team: { setupSeatId: 'soviet-western', turnSeatId: 'axis-guderian' },
      } as unknown as OnlineState,
    })
    expect(onlineTeamWindowSeatId(room.state)).toBe('soviet-western')
    expect(onlineTeamWindowSeatId(teamRoom().state)).toBeNull()
    expect(
      onlineTeamWindowSeatId({
        stage: 'lobby',
        protocol: 4,
        dataVersion: 'test',
        scenarioId: null,
      }),
    ).toBeNull()
  })

  it('窗口席优先 setup，其次 reinforcement，最后 turn', () => {
    const base = {
      stage: 'game' as const,
      protocol: 4,
      dataVersion: 'test',
      scenarioId: '1',
    } as unknown as Extract<OnlineState, { stage: 'game' }>
    expect(
      onlineTeamWindowSeatId({
        ...base,
        team: { turnSeatId: 'axis-hoth', reinforcementSeatId: 'axis-guderian' },
      }),
    ).toBe('axis-guderian')
    expect(
      onlineTeamWindowSeatId({
        ...base,
        team: { turnSeatId: 'axis-hoth', setupSeatId: 'soviet-reserve' },
      }),
    ).toBe('axis-hoth')
  })

  it('普通环节首窗按 A/C/E/G 北、D/F 南起手，下一玩家回合反向', () => {
    const firstAxis = (turn: number, phase: string, side: 'axis' | 'soviet' = 'axis') =>
      teamFirstWindowCommand({ side, phase, turn, firstPlayer: 'axis' })
    expect(firstAxis(1, 'aircraftRefit')).toBe('north')
    expect(firstAxis(1, 'movement')).toBe('north')
    expect(firstAxis(1, 'supply')).toBe('south')
    expect(firstAxis(1, 'combat')).toBe('south')
    expect(firstAxis(1, 'exploitation')).toBe('north')
    expect(firstAxis(3, 'aircraftRefit')).toBe('south')
    expect(firstAxis(3, 'supply')).toBe('north')
    expect(firstAxis(3, 'combat', 'soviet')).toBe('south')
    expect(firstAxis(2, 'aircraftRefit', 'soviet')).toBe('north')
    expect(
      teamFirstWindowCommand({
        side: 'axis',
        phase: 'movement',
        turn: 2,
        firstPlayer: 'soviet',
      }),
    ).toBe('north')
    expect(
      teamFirstWindowCommand({
        side: 'soviet',
        phase: 'movement',
        turn: 3,
        firstPlayer: 'soviet',
      }),
    ).toBe('south')
  })
})
