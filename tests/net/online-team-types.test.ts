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

  it('普通环节首窗按 A/C/E/G 北、D/F 南起手，每过一个玩家回合反向', () => {
    const first = (turn: number, phase: string, side: 'axis' | 'soviet' = 'axis') =>
      teamFirstWindowCommand({ side, phase, turn })
    expect(first(1, 'aircraftRefit')).toBe('north')
    expect(first(1, 'movement')).toBe('north')
    expect(first(1, 'supply')).toBe('south')
    expect(first(1, 'combat')).toBe('south')
    expect(first(1, 'exploitation')).toBe('north')
    // `turn` 是完整对局回合；第 2 回合是轴心自己的第 2 个玩家回合、苏方的第 2 个，
    // 两边同时反向，不能再用先手方把两个阵营折进同一个 ceil/floor 序列。
    expect(first(2, 'movement')).toBe('south')
    expect(first(3, 'aircraftRefit')).toBe('north')
    expect(first(3, 'supply')).toBe('south')
    expect(first(3, 'combat', 'soviet')).toBe('south')
    expect(first(2, 'aircraftRefit', 'soviet')).toBe('south')
    expect(first(1, 'movement', 'soviet')).toBe('north')
    expect(first(2, 'movement', 'soviet')).toBe('south')
    expect(first(3, 'movement', 'soviet')).toBe('north')
  })
})
