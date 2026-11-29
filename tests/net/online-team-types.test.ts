import { describe, expect, it } from 'vitest'

import {
  ONLINE_SEATS,
  ONLINE_SEAT_META,
  onlineSeatOfPlayer,
  onlineTeamSeatOccupied,
  onlineTeamWindowSeatId,
  teamBarrageActiveSeat,
  teamCombatActiveSeat,
  teamCombatDominantSeat,
  teamFirstWindowCommand,
  teamInterceptionAfterChoice,
  teamInterceptionAfterResponse,
  teamInterceptionSecondarySeat,
  teamOtherActorSeat,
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

  it('AI / 同方兼控席的 playerId 为 null 但仍算已占用，不能当成空席', () => {
    const filled = teamRoom({
      seats: [
        { seatId: 'axis-hoth', playerId: '北霍特', side: 'axis', command: 'north' },
        { seatId: 'axis-guderian', playerId: null, proxy: true, side: 'axis', command: 'south' },
        { seatId: 'soviet-western', playerId: null, ai: true, side: 'soviet', command: 'north' },
        { seatId: 'soviet-reserve', playerId: null, ai: true, side: 'soviet', command: 'south' },
      ],
    })
    expect(filled.seats?.every((seat) => onlineTeamSeatOccupied(seat))).toBe(true)

    const empty = teamRoom()
    expect(empty.seats?.every((seat) => onlineTeamSeatOccupied(seat))).toBe(false)
    expect(empty.seats?.filter((seat) => !onlineTeamSeatOccupied(seat))).toHaveLength(2)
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

  it('北席模式只问北席一次，答完直接收束；旧房间缺省仍按两席', () => {
    const primarySeat = 'soviet-western'
    const other = 'soviet-reserve'
    expect(teamInterceptionSecondarySeat('primary', primarySeat, other)).toBe(primarySeat)
    expect(teamInterceptionSecondarySeat('both', primarySeat, other)).toBe(other)
    // 旧房间没有 `interceptionMode` 字段时按 both 兼容，避免错过 `ask-secondary`。
    expect(teamInterceptionSecondarySeat(undefined, primarySeat, other)).toBe(other)

    const primary = teamInterceptionAfterResponse(
      interceptionWindow(),
      { seatId: primarySeat, declared: true, fighterId: 'F-1' },
      primarySeat,
      teamInterceptionSecondarySeat('primary', primarySeat, other),
    )
    expect(primary.step).toBe('done')
    expect(primary.activeSeatId).toBe(primarySeat)
    expect(primary.interceptorSeatId).toBe(primarySeat)
    expect(primary.interceptorUnitId).toBe('F-1')
    expect(primary.interceptionResponses).toHaveLength(1)

    const declined = teamInterceptionAfterResponse(
      interceptionWindow(),
      { seatId: primarySeat, declared: false },
      primarySeat,
      teamInterceptionSecondarySeat('primary', primarySeat, other),
    )
    expect(declined.step).toBe('done')
    expect(declined.interceptorSeatId).toBeUndefined()
    expect(declined.interceptorUnitId).toBeUndefined()
    expect(declined.interceptionResponses).toHaveLength(1)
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

  it('14.5 第二席判据算 AI 补位席，不算同方兼控席', () => {
    const seats = teamRoom().seats ?? []
    // 两名真人：取同方另一席。
    expect(teamOtherActorSeat('axis-hoth', seats)).toBe('axis-guderian')

    // 第二席是 AI 补位（playerId 为 null、ai: true）：它是独立对手方，必须算第二席。
    const withAi = seats.map((seat) =>
      seat.seatId === 'axis-guderian' ? { ...seat, playerId: null, ai: true } : seat,
    )
    expect(teamOtherActorSeat('axis-hoth', withAi)).toBe('axis-guderian')

    // 同方兼控席是同一个真人在操作两席：不另计，仍按单席问一次。
    const withProxy = seats.map((seat) =>
      seat.seatId === 'axis-guderian'
        ? { ...seat, playerId: null, proxy: true, proxyOf: 'axis-hoth' as const }
        : seat,
    )
    expect(teamOtherActorSeat('axis-hoth', withProxy)).toBe('axis-hoth')

    // 同方只有一席：返回主席本身，交互按单席收束。
    expect(
      teamOtherActorSeat(
        'soviet-western',
        seats.filter((seat) => seat.seatId === 'soviet-western'),
      ),
    ).toBe('soviet-western')
  })

  it('轰炸步骤把横移/结果交给目标席，其余步骤留给发起席', () => {
    expect(teamBarrageActiveSeat('supply', 'axis-hoth', 'soviet-western')).toBe('axis-hoth')
    expect(teamBarrageActiveSeat('dice', 'axis-hoth', 'soviet-western')).toBe('axis-hoth')
    expect(teamBarrageActiveSeat('shifts', 'axis-hoth', 'soviet-western')).toBe('soviet-western')
    expect(teamBarrageActiveSeat('outcome', 'axis-hoth', 'soviet-western')).toBe('soviet-western')
    expect(teamBarrageActiveSeat('done', 'axis-hoth', 'soviet-western')).toBe('soviet-western')
  })

  it('主导席按参战单位数量选：多者全拿，平局归该方主位', () => {
    expect(
      teamCombatDominantSeat(
        ['soviet-western', 'soviet-western', 'soviet-reserve'],
        'soviet-reserve',
      ),
    ).toBe('soviet-western')
    expect(teamCombatDominantSeat(['soviet-western', 'soviet-reserve'], 'soviet-western')).toBe(
      'soviet-western',
    )
    expect(teamCombatDominantSeat(['soviet-western', 'soviet-reserve'], 'soviet-reserve')).toBe(
      'soviet-reserve',
    )
    // 主位没有参战单位时，不能把整方战果交给零单位席；按固定四席顺序取第一个并列最多席。
    expect(teamCombatDominantSeat(['axis-hoth', 'axis-guderian'], 'soviet-western')).toBe(
      'axis-hoth',
    )
    expect(teamCombatDominantSeat([], 'soviet-western')).toBe('soviet-western')
    expect(
      teamCombatDominantSeat(['axis-hoth', 'axis-hoth', 'axis-guderian'], 'axis-guderian'),
    ).toBe('axis-hoth')
  })

  it('混编攻方/守方的强制损失与选项战果都由该方主导席统一处理', () => {
    const losses = { step: 'losses', resolution: { stage: 'defenderLosses' } }
    const options = { step: 'options', resolution: { stage: 'defenderOptions' } }
    const context = {
      attackerSeatIds: ['axis-hoth', 'axis-hoth', 'axis-guderian'] as const,
      defenderSeatIds: ['soviet-western', 'soviet-western', 'soviet-reserve'] as const,
    }
    // 守方西方面军 2 个单位多于预备方面军 1 个：西方面军统一分配守方全部损失。
    expect(teamCombatActiveSeat(losses, 'axis-hoth', 'soviet-western', context)).toBe(
      'soviet-western',
    )
    expect(teamCombatActiveSeat(options, 'axis-hoth', 'soviet-western', context)).toBe(
      'soviet-western',
    )
    // 守方预备方面军 2 个单位多于西方面军 1 个：预备方面军统一分配。
    expect(
      teamCombatActiveSeat(losses, 'axis-hoth', 'soviet-western', {
        attackerSeatIds: ['axis-hoth', 'axis-guderian'],
        defenderSeatIds: ['soviet-western', 'soviet-reserve', 'soviet-reserve'],
      }),
    ).toBe('soviet-reserve')
    // 攻方北霍特 2 个单位多于古德里安 1 个：攻方损失归北霍特。
    expect(
      teamCombatActiveSeat(
        { step: 'losses', resolution: { stage: 'attackerLosses' } },
        'axis-hoth',
        'soviet-western',
        context,
      ),
    ).toBe('axis-hoth')
    // 攻方 1:1 平局：归发起席（主位）。
    expect(
      teamCombatActiveSeat(
        { step: 'options', resolution: { stage: 'attackerOptions' } },
        'axis-hoth',
        'soviet-western',
        {
          attackerSeatIds: ['axis-hoth', 'axis-guderian'],
          defenderSeatIds: ['soviet-western', 'soviet-reserve'],
        },
      ),
    ).toBe('axis-hoth')
    // 守方 1:1 平局：归目标主守席。
    expect(
      teamCombatActiveSeat(losses, 'axis-hoth', 'soviet-western', {
        attackerSeatIds: ['axis-hoth', 'axis-guderian'],
        defenderSeatIds: ['soviet-western', 'soviet-reserve'],
      }),
    ).toBe('soviet-western')
  })

  it('守方撤退也归守方主导席，攻方撤退归攻方主导席', () => {
    const retreat = { step: 'retreat', resolution: { stage: 'done' } }
    const context = {
      attackerSeatIds: ['axis-hoth', 'axis-hoth', 'axis-guderian'] as const,
      defenderSeatIds: ['soviet-western', 'soviet-reserve'] as const,
      retreatSide: 'defender' as const,
    }
    expect(teamCombatActiveSeat(retreat, 'axis-hoth', 'soviet-western', context)).toBe(
      'soviet-western',
    )
    expect(
      teamCombatActiveSeat(retreat, 'axis-hoth', 'soviet-western', {
        attackerSeatIds: ['axis-guderian', 'axis-guderian', 'axis-hoth'],
        retreatSide: 'attacker',
      }),
    ).toBe('axis-guderian')
    // 攻方单席撤退仍回发起席，守方单席仍由该守方席处理。
    expect(
      teamCombatActiveSeat(retreat, 'axis-hoth', 'soviet-western', {
        defenderSeatIds: ['soviet-reserve'],
        retreatSide: 'defender',
      }),
    ).toBe('soviet-reserve')
  })

  it('战斗主步骤仍按发起席/目标席切换，混编时改由两方主导席处理', () => {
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
        { step: 'declareTerrain', resolution: { stage: 'none' } },
        'axis-hoth',
        'soviet-western',
        {
          defenderSeatIds: ['soviet-western', 'soviet-reserve', 'soviet-reserve'],
        },
      ),
    ).toBe('soviet-reserve')
    expect(
      teamCombatActiveSeat(
        {
          step: 'combatSupply',
          supply: { attacker: { paid: false, requiredT: 1 } },
          resolution: { stage: 'none' },
        },
        'axis-hoth',
        'soviet-western',
        {
          attackerSeatIds: ['axis-hoth', 'axis-guderian', 'axis-guderian'],
        },
      ),
    ).toBe('axis-guderian')
  })

  it('9.5 攻方先确认：引擎尚未落 supply 时也要把应答席交给守方', () => {
    // 真机复现：真人攻（soviet-western）确认补给后，引擎等守方，但 supply 还没写进 state，
    // 若只认 state.supply，应答席会一直挂在攻方席 ⇒ AI 守方永远拿不到窗口。
    expect(
      teamCombatActiveSeat(
        { step: 'combatSupply', resolution: { stage: 'none' } },
        'soviet-western',
        'axis-guderian',
        { attackerSupplyConfirmed: true },
      ),
    ).toBe('axis-guderian')
    // 攻方还没确认时仍由攻方席应答。
    expect(
      teamCombatActiveSeat(
        { step: 'combatSupply', resolution: { stage: 'none' } },
        'soviet-western',
        'axis-guderian',
        { attackerSupplyConfirmed: false, defenderSupplyConfirmed: true },
      ),
    ).toBe('soviet-western')
    // 引擎已落 supply 的旧口径不变：攻方付了或本来不需要付 ⇒ 交给守方。
    expect(
      teamCombatActiveSeat(
        {
          step: 'combatSupply',
          supply: { attacker: { paid: true, requiredT: 2 } },
          resolution: { stage: 'none' },
        },
        'soviet-western',
        'axis-guderian',
      ),
    ).toBe('axis-guderian')
  })
})
