import { describe, expect, it } from 'vitest'

import {
  ONLINE_SEATS,
  ONLINE_SEAT_META,
  onlineSeatOfPlayer,
  onlineTeamWindowSeatId,
  teamBarrageActiveSeat,
  teamCombatActiveSeat,
  teamCombatRetreatComplete,
  teamFirstWindowCommand,
  teamInterceptionAfterChoice,
  teamInterceptionAfterResponse,
  type OnlineRoomRecord,
  type OnlineState,
  type OnlineTeamInteraction,
} from '@/net/online-types'

function interceptionWindow(): OnlineTeamInteraction {
  return {
    id: 'aa1',
    kind: 'interception',
    initiatorSeatId: 'axis-hoth',
    targetSeatId: 'soviet-western',
    activeSeatId: 'soviet-western',
    step: 'ask-primary',
    participantSeatIds: ['axis-hoth', 'soviet-western', 'soviet-reserve'],
  }
}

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

  it('防空拦截两席都问，两席都接受仍只升空 1 架并记实际拦截席', () => {
    const primary = teamInterceptionAfterResponse(
      interceptionWindow(),
      { seatId: 'soviet-western', declared: true, fighterId: 'F-1' },
      'soviet-western',
      'soviet-reserve',
    )
    expect(primary.step).toBe('ask-secondary')
    expect(primary.activeSeatId).toBe('soviet-reserve')
    expect(primary.interceptionResponses).toHaveLength(1)

    const both = teamInterceptionAfterResponse(
      primary,
      { seatId: 'soviet-reserve', declared: true, fighterId: 'F-2' },
      'soviet-western',
      'soviet-reserve',
    )
    expect(both.step).toBe('choose-interceptor')
    expect(both.activeSeatId).toBe('soviet-western')
    expect(both.interceptionResponses).toHaveLength(2)

    const chosen = teamInterceptionAfterChoice(both, 'F-2', 'soviet-western')
    expect(chosen.step).toBe('done')
    expect(chosen.activeSeatId).toBe('soviet-western')
    expect(chosen.interceptorSeatId).toBe('soviet-reserve')
    expect(chosen.interceptorUnitId).toBe('F-2')
  })

  it('只一席接受/两席放弃时收束；无第二席不空等；同名提名归目标席', () => {
    const primaryOnly = teamInterceptionAfterResponse(
      interceptionWindow(),
      { seatId: 'soviet-western', declared: true, fighterId: 'F-1' },
      'soviet-western',
      'soviet-reserve',
    )
    const reserveDeclines = teamInterceptionAfterResponse(
      primaryOnly,
      { seatId: 'soviet-reserve', declared: false },
      'soviet-western',
      'soviet-reserve',
    )
    expect(reserveDeclines.step).toBe('done')
    expect(reserveDeclines.interceptorSeatId).toBe('soviet-western')
    expect(reserveDeclines.interceptorUnitId).toBe('F-1')

    const primaryDeclines = teamInterceptionAfterResponse(
      interceptionWindow(),
      { seatId: 'soviet-western', declared: false },
      'soviet-western',
      'soviet-reserve',
    )
    const reserveOnly = teamInterceptionAfterResponse(
      primaryDeclines,
      { seatId: 'soviet-reserve', declared: true, fighterId: 'F-2' },
      'soviet-western',
      'soviet-reserve',
    )
    expect(reserveOnly.step).toBe('done')
    expect(reserveOnly.interceptorSeatId).toBe('soviet-reserve')
    expect(reserveOnly.interceptorUnitId).toBe('F-2')

    const noSecondary = teamInterceptionAfterResponse(
      interceptionWindow(),
      { seatId: 'soviet-western', declared: false },
      'soviet-western',
      'soviet-western',
    )
    expect(noSecondary.step).toBe('done')
    expect(noSecondary.activeSeatId).toBe('soviet-western')

    const duplicate = {
      ...interceptionWindow(),
      step: 'choose-interceptor',
      interceptionResponses: [
        { seatId: 'soviet-western' as const, declared: true, fighterId: 'F-1' },
        { seatId: 'soviet-reserve' as const, declared: true, fighterId: 'F-1' },
      ],
    }
    const chosen = teamInterceptionAfterChoice(duplicate, 'F-1', 'soviet-western')
    expect(chosen.interceptorSeatId).toBe('soviet-western')
  })

  it('轰炸步骤把横移/结果交给目标席，其余步骤留给发起席', () => {
    expect(teamBarrageActiveSeat('supply', 'axis-hoth', 'soviet-western')).toBe('axis-hoth')
    expect(teamBarrageActiveSeat('dice', 'axis-hoth', 'soviet-western')).toBe('axis-hoth')
    expect(teamBarrageActiveSeat('shifts', 'axis-hoth', 'soviet-western')).toBe('soviet-western')
    expect(teamBarrageActiveSeat('outcome', 'axis-hoth', 'soviet-western')).toBe('soviet-western')
    expect(teamBarrageActiveSeat('done', 'axis-hoth', 'soviet-western')).toBe('soviet-western')
  })

  it('混编守方逐单位损失：目标席先确认，未确认的从席接手，全部确认后回目标席收束', () => {
    const losses = {
      step: 'losses',
      resolution: { stage: 'defenderLosses' },
    }
    const context = {
      defenderSeatIds: ['soviet-western', 'soviet-reserve'] as const,
      lossSeatIds: ['soviet-western', 'soviet-reserve'] as const,
      retreatSeatIds: [] as const,
      retreatSide: null,
    }
    expect(teamCombatActiveSeat(losses, 'axis-hoth', 'soviet-western', context)).toBe(
      'soviet-western',
    )
    expect(
      teamCombatActiveSeat(losses, 'axis-hoth', 'soviet-western', {
        ...context,
        confirmedSeatIds: ['soviet-western'],
      }),
    ).toBe('soviet-reserve')
    expect(
      teamCombatActiveSeat(losses, 'axis-hoth', 'soviet-western', {
        ...context,
        confirmedSeatIds: ['soviet-western', 'soviet-reserve'],
      }),
    ).toBe('soviet-western')
    // 只有从席有损失时不让目标席空等，从席确认后由目标席收束。
    expect(
      teamCombatActiveSeat(losses, 'axis-hoth', 'soviet-western', {
        ...context,
        lossSeatIds: ['soviet-reserve'],
      }),
    ).toBe('soviet-reserve')
    expect(
      teamCombatActiveSeat(losses, 'axis-hoth', 'soviet-western', {
        ...context,
        lossSeatIds: ['soviet-reserve'],
        confirmedSeatIds: ['soviet-reserve'],
      }),
    ).toBe('soviet-western')
  })

  it('守方撤退按拥有席轮转；单席守方与攻方撤退不误落到发起席', () => {
    const retreat = { step: 'retreat', resolution: { stage: 'done' } }
    const context = {
      defenderSeatIds: ['soviet-western', 'soviet-reserve'] as const,
      lossSeatIds: [] as const,
      retreatSeatIds: ['soviet-western', 'soviet-reserve'] as const,
      retreatSide: 'defender' as const,
    }
    expect(teamCombatActiveSeat(retreat, 'axis-hoth', 'soviet-western', context)).toBe(
      'soviet-western',
    )
    expect(
      teamCombatActiveSeat(retreat, 'axis-hoth', 'soviet-western', {
        ...context,
        confirmedSeatIds: ['soviet-western'],
      }),
    ).toBe('soviet-reserve')
    expect(
      teamCombatActiveSeat(retreat, 'axis-hoth', 'soviet-western', {
        ...context,
        confirmedSeatIds: ['soviet-western', 'soviet-reserve'],
      }),
    ).toBe('soviet-western')
    // 攻方撤退必须先回发起席；守方单席也不该由发起席代选。
    expect(
      teamCombatActiveSeat(retreat, 'axis-hoth', 'soviet-western', {
        ...context,
        retreatSide: 'attacker',
      }),
    ).toBe('axis-hoth')
    expect(
      teamCombatActiveSeat(retreat, 'axis-hoth', 'soviet-western', {
        ...context,
        defenderSeatIds: ['soviet-western'],
        retreatSeatIds: ['soviet-western'],
      }),
    ).toBe('soviet-western')
  })

  it('逐席撤退只有本席单位全部有落点或在 9.12 无落点名单里才允许交棒', () => {
    const units = [
      { unitId: 'd1', chosen: null },
      { unitId: 'd2', chosen: { col: 12, row: 8 } },
      { unitId: 'd3', chosen: null, noLanding: true },
    ]
    expect(teamCombatRetreatComplete(units, ['d2', 'd3'])).toBe(true)
    expect(teamCombatRetreatComplete(units, ['d1', 'd2'])).toBe(false)
    expect(teamCombatRetreatComplete(units, [])).toBe(false)
  })

  it('战斗主步骤仍按发起席/目标席切换，守方选项按损失拥有席逐席确认', () => {
    expect(
      teamCombatActiveSeat(
        { step: 'declareTerrain', resolution: { stage: 'none' } },
        'axis-hoth',
        'soviet-western',
      ),
    ).toBe('soviet-western')
    expect(
      teamCombatActiveSeat(
        {
          step: 'combatSupply',
          supply: { attacker: { paid: false, requiredT: 1 } },
          resolution: { stage: 'none' },
        },
        'axis-hoth',
        'soviet-western',
      ),
    ).toBe('axis-hoth')
    expect(
      teamCombatActiveSeat(
        {
          step: 'combatSupply',
          supply: { attacker: { paid: true, requiredT: 1 } },
          resolution: { stage: 'none' },
        },
        'axis-hoth',
        'soviet-western',
      ),
    ).toBe('soviet-western')
    expect(
      teamCombatActiveSeat(
        { step: 'options', resolution: { stage: 'defenderOptions' } },
        'axis-hoth',
        'soviet-western',
        {
          defenderSeatIds: ['soviet-western', 'soviet-reserve'],
          lossSeatIds: ['soviet-reserve'],
        },
      ),
    ).toBe('soviet-western')
    // 目标主守席没有选项损失时，先交给真正要掉军的从席。
    expect(
      teamCombatActiveSeat(
        { step: 'options', resolution: { stage: 'defenderOptions' } },
        'axis-hoth',
        'soviet-western',
        {
          defenderSeatIds: ['soviet-western', 'soviet-reserve'],
          optionLossSeatIds: ['soviet-reserve'],
        },
      ),
    ).toBe('soviet-reserve')
    // 主席自己也承担选项损失时，主席先确认本席，再交从席。
    expect(
      teamCombatActiveSeat(
        { step: 'options', resolution: { stage: 'defenderOptions' } },
        'axis-hoth',
        'soviet-western',
        {
          defenderSeatIds: ['soviet-western', 'soviet-reserve'],
          optionLossSeatIds: ['soviet-western', 'soviet-reserve'],
        },
      ),
    ).toBe('soviet-western')
    expect(
      teamCombatActiveSeat(
        { step: 'options', resolution: { stage: 'defenderOptions' } },
        'axis-hoth',
        'soviet-western',
        {
          defenderSeatIds: ['soviet-western', 'soviet-reserve'],
          optionLossSeatIds: ['soviet-western', 'soviet-reserve'],
          confirmedSeatIds: ['soviet-western'],
        },
      ),
    ).toBe('soviet-reserve')
  })
})
