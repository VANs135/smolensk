import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import type { OnlineRoomRecord, OnlineTeamSeat } from '@/net/online-types'
import { useOnlineStore } from '@/stores'

const SEATS: OnlineTeamSeat[] = [
  { seatId: 'axis-hoth', playerId: 'H', side: 'axis', command: 'north' },
  { seatId: 'axis-guderian', playerId: 'A', side: 'axis', command: 'south' },
  { seatId: 'soviet-western', playerId: 'G', side: 'soviet', command: 'north' },
  { seatId: 'soviet-reserve', playerId: 'S', side: 'soviet', command: 'south' },
]

function setRoom(mode: 'duel' | 'team-pvp', seats: OnlineTeamSeat[]): void {
  useOnlineStore().room = {
    code: 'R',
    mode,
    token: 't',
    name: 'r',
    hostId: 'H',
    guestId: 'G',
    hostSide: 'axis',
    guestSide: 'soviet',
    scenarioId: '3',
    stage: 'setup',
    playerCount: 4,
    joinable: false,
    seq: 1,
    updatedAt: new Date().toISOString(),
    stateHash: 'h',
    seats,
    state: { stage: 'setup', protocol: 4, dataVersion: 'test', scenarioId: '3' },
  } as unknown as OnlineRoomRecord
}

describe('联机 2v2 四席落座判据', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('非团队房恒为真（不被这一条拦住）', () => {
    setRoom('duel', [])
    expect(useOnlineStore().teamRosterFull).toBe(true)
  })

  it('四席全空 / 缺一席为假；AI、同方兼控也算落座', () => {
    setRoom(
      'team-pvp',
      SEATS.map((seat) => ({ ...seat, playerId: null })),
    )
    expect(useOnlineStore().teamRosterFull).toBe(false)

    setRoom('team-pvp', SEATS.slice(0, 3))
    expect(useOnlineStore().teamRosterFull).toBe(false)

    const withEmptySouth: OnlineTeamSeat[] = SEATS.map((seat) =>
      seat.seatId === 'soviet-reserve' ? { ...seat, playerId: null } : seat,
    )
    setRoom('team-pvp', withEmptySouth)
    expect(useOnlineStore().teamRosterFull).toBe(false)

    setRoom(
      'team-pvp',
      withEmptySouth.map((seat) =>
        seat.seatId === 'soviet-reserve' ? { ...seat, ai: true } : seat,
      ),
    )
    expect(useOnlineStore().teamRosterFull).toBe(true)

    setRoom('team-pvp', SEATS)
    expect(useOnlineStore().teamRosterFull).toBe(true)
  })
})
