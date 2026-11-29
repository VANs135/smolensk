import { describe, expect, it } from 'vitest'

import { mergeChatMessages, mergeChatRoom } from '@/net/online-chat'
import type { OnlineChatMessage, OnlineRoomRecord } from '@/net/online-types'

function message(id: string, at: string): OnlineChatMessage {
  return { id, seatId: 'axis-hoth', playerId: 'HOST', text: id, at }
}

function record(
  seq: number,
  marker: string,
  chat: readonly OnlineChatMessage[],
  updatedAt: string,
): OnlineRoomRecord {
  return {
    code: 'TEAM',
    name: '聊天合并测试',
    mode: 'team-pvp',
    hostId: 'HOST',
    guestId: null,
    hostSide: 'axis',
    guestSide: 'soviet',
    scenarioId: null,
    stage: 'lobby',
    playerCount: 2,
    joinable: true,
    token: 'token',
    seq,
    writerSide: 'axis',
    stateHash: `hash-${seq}`,
    state: { stage: 'lobby', marker },
    updatedAt,
    chat,
  } as unknown as OnlineRoomRecord
}

describe('mergeChatMessages', () => {
  it('按 id 合并双方消息，保留本地已有行并追加新行', () => {
    const current = [
      message('a', '2026-11-29T00:00:01.000Z'),
      message('b', '2026-11-29T00:00:02.000Z'),
    ]
    const incoming = [
      message('b', '2026-11-29T00:00:02.000Z'),
      message('c', '2026-11-29T00:00:03.000Z'),
    ]

    expect(mergeChatMessages(current, incoming).map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })

  it('迟到回包只有旧行时不会抹掉本地新行', () => {
    const current = [
      message('a', '2026-11-29T00:00:01.000Z'),
      message('b', '2026-11-29T00:00:02.000Z'),
    ]
    const incoming = [message('a', '2026-11-29T00:00:01.000Z')]

    expect(mergeChatMessages(current, incoming).map((item) => item.id)).toEqual(['a', 'b'])
  })

  it('保留最近 40 条', () => {
    const current = Array.from({ length: 40 }, (_, index) =>
      message(`old-${index}`, `2026-11-29T00:00:${String(index).padStart(2, '0')}.000Z`),
    )
    const incoming = [message('new', '2026-11-29T00:01:00.000Z')]

    expect(mergeChatMessages(current, incoming).map((item) => item.id)).toEqual([
      ...current.slice(-39).map((item) => item.id),
      'new',
    ])
  })
})

describe('mergeChatRoom', () => {
  it('只合并聊天表，保留本地更高的 seq、state 与 stateHash', () => {
    const latest = record(
      2,
      '本地新状态',
      [message('a', '2026-11-29T00:00:01.000Z'), message('b', '2026-11-29T00:00:02.000Z')],
      '2026-11-29T00:00:05.000Z',
    )
    const incoming = record(
      1,
      '聊天请求读取的旧状态',
      [message('b', '2026-11-29T00:00:02.000Z'), message('c', '2026-11-29T00:00:03.000Z')],
      '2026-11-29T00:00:04.000Z',
    )

    const merged = mergeChatRoom(latest, incoming)
    expect(merged.seq).toBe(2)
    expect(merged.state).toEqual(latest.state)
    expect(merged.stateHash).toBe('hash-2')
    expect(merged.updatedAt).toBe('2026-11-29T00:00:05.000Z')
    expect(merged.chat?.map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })
})
