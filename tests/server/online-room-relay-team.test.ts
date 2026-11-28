import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * 中继 2v2 四席房回归（M2 服务端半段）
 *
 * 真起一个 `PORT=0` 的中继子进程，走 HTTP 完成：
 * 建房 → 四席加入 → 重连/占席拒绝 → 窗口校验 → 写房 → 房主离开后的房主迁移。
 * 状态内容仍是中继不解释的不透明 JSON，测试只给 `validState()` 要求的最小形状。
 */

let child: ChildProcess | null = null
let baseUrl = ''
let tempDir = ''

type SeatId = 'axis-hoth' | 'axis-guderian' | 'soviet-western' | 'soviet-reserve'

interface WireRoom {
  code: string
  name: string
  mode: 'duel' | 'team-pvp'
  hostId: string
  playerCount: number
  joinable: boolean
  seats?: readonly { seatId: SeatId; playerId: string | null; side: string; command: string }[]
  token: string
  seq: number
  writerSide: string
  writerSeatId: string | null
  state: Record<string, unknown>
  seatId?: SeatId
  seatSecret?: string
  error?: string
  rooms?: readonly WireRoom[]
}

interface LobbyState {
  stage: 'lobby'
  protocol: number
  dataVersion: string
  scenarioId: null
}

function setupState(setupSeatId: SeatId, scenarioId = '1') {
  return {
    stage: 'setup',
    protocol: 4,
    dataVersion: 'test',
    scenarioId,
    session: {},
    workbench: {},
    setup: {},
    hotseat: { mode: null, aiSide: null, setupLocked: false, scriptedSide: null },
    team: { setupSeatId },
  }
}

async function call(path: string, init: RequestInit = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  })
  const text = await response.text()
  const body = (text === '' ? {} : JSON.parse(text)) as WireRoom & Record<string, unknown>
  return { status: response.status, body }
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'ocs-team-relay-'))
  const relay = spawn(process.execPath, ['server/online-room-relay.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: '0', ROOMS_FILE: join(tempDir, 'rooms.json') },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child = relay
  relay.stdout.setEncoding('utf8')
  let stderr = ''
  relay.stderr.setEncoding('utf8')
  relay.stderr.on('data', (chunk: string) => {
    stderr += chunk
  })
  baseUrl = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`relay start timeout: ${stderr}`)), 8000)
    relay.stdout.on('data', (chunk: string) => {
      const match = chunk.match(/listening on (https?:\/\/[^:]+:(\d+))/u)
      if (match === null) return
      clearTimeout(timer)
      resolve(match[1]!)
    })
    relay.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`relay exited early: ${code} ${stderr}`))
    })
  })
}, 15_000)

afterAll(() => {
  child?.kill()
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true })
})

describe('中继 team-pvp 四席房', () => {
  it('四席加入、窗口闸门、写房与房主迁移', async () => {
    const password = 'team-pass'
    const lobby: LobbyState = {
      stage: 'lobby',
      protocol: 4,
      dataVersion: 'test',
      scenarioId: null,
    }
    const created = await call('/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name: '四席测试',
        password,
        hostId: 'HOTH',
        mode: 'team-pvp',
        hostSeatId: 'axis-hoth',
        hostSide: 'axis',
        scenarioId: null,
        state: lobby,
        stateHash: 'h0',
      }),
    })
    expect(created.status).toBe(201)
    expect(created.body.mode).toBe('team-pvp')
    expect(created.body.seatId).toBe('axis-hoth')
    expect(created.body.seatSecret).toEqual(expect.any(String))
    expect(created.body.seats).toHaveLength(4)
    expect(created.body.playerCount).toBe(1)
    expect(created.body.joinable).toBe(true)
    const code = created.body.code
    const token = created.body.token
    const hostSecret = created.body.seatSecret!

    const joined: Record<string, { secret: string; token: string }> = {
      'axis-hoth': { secret: hostSecret, token },
    }
    // 同一玩家不能换到另一个空席。
    const earlyDouble = await call(`/rooms/${code}/join`, {
      method: 'POST',
      body: JSON.stringify({ password, playerId: 'HOTH', seatId: 'axis-guderian' }),
    })
    expect(earlyDouble.status).toBe(409)
    expect(earlyDouble.body.error).toBe('playerIdTaken')
    for (const [playerId, seatId] of [
      ['GUDER', 'axis-guderian'],
      ['WESTERN', 'soviet-western'],
      ['RESERVE', 'soviet-reserve'],
    ] as const) {
      const response = await call(`/rooms/${code}/join`, {
        method: 'POST',
        body: JSON.stringify({ password, playerId, seatId }),
      })
      expect(response.status).toBe(200)
      expect(response.body.seatId).toBe(seatId)
      expect(response.body.playerCount).toBeGreaterThanOrEqual(2)
      joined[seatId] = { secret: response.body.seatSecret!, token: response.body.token }
    }

    const listed = await call('/rooms')
    const row = listed.body.rooms?.find((room: { code: string }) => room.code === code) as
      WireRoom | undefined
    expect(row?.playerCount).toBe(4)
    expect(row?.joinable).toBe(false)

    // 同席被他人占用 / 同一玩家占两席都要拒绝。
    const occupied = await call(`/rooms/${code}/join`, {
      method: 'POST',
      body: JSON.stringify({ password, playerId: 'OTHER', seatId: 'axis-guderian' }),
    })
    expect(occupied.status).toBe(409)
    expect(occupied.body.error).toBe('seatTaken')

    let seq = 1
    const write = (seatId: SeatId, secret: string, state: ReturnType<typeof setupState>) =>
      call(`/rooms/${code}`, {
        method: 'PUT',
        headers: {
          'x-room-token': token,
          'x-seat-id': seatId,
          'x-seat-secret': secret,
          'if-match': String(seq),
        },
        body: JSON.stringify({
          state,
          stateHash: `${seatId}-${seq}`,
          writerSide: seatId.startsWith('axis') ? 'axis' : 'soviet',
        }),
      })

    // 错误凭证先于窗口校验被拒。
    const badSecret = await write('axis-guderian', 'not-a-secret', setupState('axis-hoth'))
    expect(badSecret.status).toBe(403)
    expect(badSecret.body.error).toBe('badSeatClaim')

    // 当前窗口是 axis-hoth，axis-guderian 不能写。
    const wrongWindow = await write(
      'axis-guderian',
      joined['axis-guderian']!.secret,
      setupState('axis-hoth'),
    )
    expect(wrongWindow.status).toBe(409)
    expect(wrongWindow.body.error).toBe('notYourWindow')

    const hostWrite = await write('axis-hoth', hostSecret, setupState('axis-hoth'))
    expect(hostWrite.status).toBe(200)
    expect(hostWrite.body.seq).toBe(2)
    expect(hostWrite.body.writerSeatId).toBe('axis-hoth')
    seq = 2

    // 交棒后另一席可写；旧席再写会被窗口拒绝。
    const nextWindow = await write(
      'axis-guderian',
      joined['axis-guderian']!.secret,
      setupState('axis-guderian'),
    )
    expect(nextWindow.status).toBe(200)
    expect(nextWindow.body.seq).toBe(3)

    // 房主离开：房主身份迁给仍在座的第一席，房间不关闭。
    const leave = await call(`/rooms/${code}/leave`, {
      method: 'POST',
      body: JSON.stringify({ password, playerId: 'HOTH', seatSecret: hostSecret }),
    })
    expect(leave.status).toBe(200)
    const after = await call(`/rooms/${code}`, {
      headers: { 'x-room-token': token },
    })
    expect(after.status).toBe(200)
    expect(after.body.hostId).toBe('GUDER')
    expect(after.body.playerCount).toBe(3)
    expect(after.body.joinable).toBe(true)
    expect(after.body.seatSecret).toBeUndefined()
    expect(after.body.seats?.find((seat) => seat.seatId === 'axis-hoth')?.playerId).toBeNull()
    expect(after.body.seats?.find((seat) => seat.seatId === 'axis-guderian')?.playerId).toBe(
      'GUDER',
    )
  }, 12_000)

  it('旧双人房（无 mode）行为不变', async () => {
    const password = 'duel-pass'
    const lobby: LobbyState = {
      stage: 'lobby',
      protocol: 3,
      dataVersion: 'test',
      scenarioId: null,
    }
    const created = await call('/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name: '双人回归',
        password,
        hostId: 'DUEL-HOST',
        hostSide: 'axis',
        scenarioId: null,
        state: lobby,
        stateHash: 'd0',
      }),
    })
    expect(created.status).toBe(201)
    expect(created.body.mode).toBe('duel')
    expect(created.body.seatSecret).toBeUndefined()
    expect(created.body.hostSecret).toEqual(expect.any(String))

    const guest = await call(`/rooms/${created.body.code}/join`, {
      method: 'POST',
      body: JSON.stringify({ password, playerId: 'DUEL-GUEST' }),
    })
    expect(guest.status).toBe(200)
    expect(guest.body.guestSecret).toEqual(expect.any(String))
    expect(guest.body.playerCount).toBe(2)

    const leave = await call(`/rooms/${created.body.code}/leave`, {
      method: 'POST',
      body: JSON.stringify({
        password,
        playerId: 'DUEL-HOST',
        hostSecret: created.body.hostSecret,
      }),
    })
    expect(leave.status).toBe(200)
    const gone = await call(`/rooms/${created.body.code}`, {
      headers: { 'x-room-token': created.body.token },
    })
    expect(gone.status).toBe(404)
  })
})
