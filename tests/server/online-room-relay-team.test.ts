import { spawn, type ChildProcess } from 'node:child_process'
import http from 'node:http'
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
  seats?: readonly {
    seatId: SeatId
    playerId: string | null
    side: string
    command: string
    ai?: boolean
    proxy?: boolean
    proxyOf?: SeatId
  }[]
  token: string
  seq: number
  writerSide: string
  writerSeatId: string | null
  state: Record<string, unknown>
  seatId?: SeatId
  seatSecret?: string
  observerId?: string | null
  observerSecret?: string
  interceptionMode?: 'primary' | 'both'
  interaction?: { activeSeatId?: string }
  chat?: readonly {
    id: string
    seatId: SeatId
    playerId: string
    text: string
    at: string
  }[]
  error?: string
  rooms?: readonly WireRoom[]
}

interface LobbyState {
  stage: 'lobby'
  protocol: number
  dataVersion: string
  scenarioId: null
}

function setupState(setupSeatId: SeatId, scenarioId = '1', cursor?: 'axis' | 'soviet') {
  return {
    stage: 'setup',
    protocol: 4,
    dataVersion: 'test',
    scenarioId,
    session: {},
    workbench: {},
    setup: cursor === undefined ? {} : { setupSideCursor: cursor },
    hotseat: { mode: null, aiSide: null, setupLocked: false, scriptedSide: null },
    team: { setupSeatId },
  }
}

function gameState(team: Record<string, unknown>, scenarioId = '1') {
  return {
    stage: 'game',
    protocol: 4,
    dataVersion: 'test',
    scenarioId,
    session: {},
    workbench: {},
    setup: {},
    hotseat: { mode: 'pvp', aiSide: null, setupLocked: false, scriptedSide: null },
    team,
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

/** 先发请求头、延迟发 body；用于让聊天/写房在服务端读体阶段交错。 */
function delayedRequest(
  path: string,
  headers: Record<string, string>,
  bodyText: string,
  delayMs: number,
  method: 'POST' | 'PUT' = 'POST',
): Promise<{ status: number; body: WireRoom & Record<string, unknown> }> {
  const target = new URL(`${baseUrl}${path}`)
  const body = Buffer.byteLength(bodyText)
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method,
        headers: {
          'content-type': 'application/json',
          'content-length': String(body),
          ...headers,
        },
      },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          const parsed = (text === '' ? {} : JSON.parse(text)) as WireRoom & Record<string, unknown>
          resolve({ status: response.statusCode ?? 0, body: parsed })
        })
      },
    )
    request.on('error', reject)
    request.flushHeaders()
    setTimeout(() => request.end(bodyText), delayMs)
  })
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
  it('建房可选两席应答，非法拦截模式拒绝', async () => {
    const lobby: LobbyState = {
      stage: 'lobby',
      protocol: 4,
      dataVersion: 'test',
      scenarioId: null,
    }
    const both = await call('/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name: '两席拦截模式房',
        password: 'team-pass',
        hostId: 'HOTH',
        mode: 'team-pvp',
        hostSeatId: 'axis-hoth',
        hostSide: 'axis',
        interceptionMode: 'both',
        scenarioId: null,
        state: lobby,
        stateHash: 'h0',
      }),
    })
    expect(both.status).toBe(201)
    expect(both.body.interceptionMode).toBe('both')

    const invalid = await call('/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name: '非法拦截模式房',
        password: 'team-pass',
        hostId: 'HOTH',
        mode: 'team-pvp',
        hostSeatId: 'axis-hoth',
        hostSide: 'axis',
        interceptionMode: 'sometimes',
        scenarioId: null,
        state: lobby,
        stateHash: 'h0',
      }),
    })
    expect(invalid.status).toBe(400)
    expect(invalid.body.error).toBe('invalidRoomInput')
  })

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
    expect(created.body.interceptionMode).toBe('primary')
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

    // 2v2 聊天：按席位凭证认发送人，不推进写房 seq；空文本拒绝。
    const chat = await call(`/rooms/${code}/chat`, {
      method: 'POST',
      headers: {
        'x-room-token': token,
        'x-seat-id': 'axis-guderian',
        'x-seat-secret': joined['axis-guderian']!.secret,
      },
      body: JSON.stringify({ text: '  南集群已就位  ' }),
    })
    expect(chat.status).toBe(200)
    expect(chat.body.seq).toBe(1)
    expect(chat.body.chat).toHaveLength(1)
    expect(chat.body.chat?.[0]).toMatchObject({
      seatId: 'axis-guderian',
      playerId: 'GUDER',
      text: '南集群已就位',
    })
    const badChatSecret = await call(`/rooms/${code}/chat`, {
      method: 'POST',
      headers: {
        'x-room-token': token,
        'x-seat-id': 'axis-guderian',
        'x-seat-secret': 'not-a-secret',
      },
      body: JSON.stringify({ text: '冒充' }),
    })
    expect(badChatSecret.status).toBe(403)
    const emptyChat = await call(`/rooms/${code}/chat`, {
      method: 'POST',
      headers: {
        'x-room-token': token,
        'x-seat-id': 'axis-guderian',
        'x-seat-secret': joined['axis-guderian']!.secret,
      },
      body: JSON.stringify({ text: '   ' }),
    })
    expect(emptyChat.status).toBe(400)
    expect(emptyChat.body.error).toBe('invalidChatText')
    const readChat = await call(`/rooms/${code}`, {
      headers: { 'x-room-token': token },
    })
    expect(readChat.body.chat?.[0]?.text).toBe('南集群已就位')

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

    // 房间还在 lobby：第一包由发起进入初设的席写入。
    const hostWrite = await write('axis-hoth', hostSecret, setupState('axis-hoth'))
    expect(hostWrite.status).toBe(200)
    expect(hostWrite.body.seq).toBe(2)
    expect(hostWrite.body.writerSeatId).toBe('axis-hoth')
    seq = 2

    // 房间已进入初设：当前窗口是 axis-hoth，axis-guderian 不能写。
    const wrongWindow = await write(
      'axis-guderian',
      joined['axis-guderian']!.secret,
      setupState('axis-hoth'),
    )
    expect(wrongWindow.status).toBe(409)
    expect(wrongWindow.body.error).toBe('notSetupSeat')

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

  it('观察者满房加入、只读、重连与离开释放槽', async () => {
    const password = 'observer-pass'
    const lobby: LobbyState = {
      stage: 'lobby',
      protocol: 4,
      dataVersion: 'test',
      scenarioId: null,
    }
    const created = await call('/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name: '观察者测试',
        password,
        hostId: 'HOTH',
        hostSide: 'axis',
        mode: 'team-pvp',
        hostSeatId: 'axis-hoth',
        scenarioId: null,
        state: lobby,
        stateHash: 'h0',
      }),
    })
    expect(created.status).toBe(201)
    const code = created.body.code
    const token = created.body.token
    const seats: readonly [SeatId, string][] = [
      ['axis-guderian', 'GUDER'],
      ['soviet-western', 'WESTERN'],
      ['soviet-reserve', 'RESERVE'],
    ]
    for (const [seatId, playerId] of seats) {
      const response = await call(`/rooms/${code}/join`, {
        method: 'POST',
        body: JSON.stringify({ password, playerId, seatId }),
      })
      expect(response.status).toBe(200)
    }
    const full = await call(`/rooms/${code}`, { headers: { 'x-room-token': token } })
    expect(full.body.playerCount).toBe(4)
    expect(full.body.joinable).toBe(false)
    expect(full.body.observerId).toBeNull()

    const joinedObserver = await call(`/rooms/${code}/join`, {
      method: 'POST',
      body: JSON.stringify({ password, playerId: 'REF', role: 'observer' }),
    })
    expect(joinedObserver.status).toBe(200)
    expect(joinedObserver.body.observerId).toBe('REF')
    expect(joinedObserver.body.observerSecret).toEqual(expect.any(String))
    expect(joinedObserver.body.seatId).toBeUndefined()
    expect(joinedObserver.body.seatSecret).toBeUndefined()
    // 观察席不占四席：房间仍是四人满席，不能从公开入口再进第五名玩家。
    expect(joinedObserver.body.playerCount).toBe(4)
    expect(joinedObserver.body.joinable).toBe(false)
    const observerSecret = joinedObserver.body.observerSecret!

    const read = await call(`/rooms/${code}`, { headers: { 'x-room-token': token } })
    expect(read.body.observerId).toBe('REF')
    expect(read.body.observerSecret).toBeUndefined()
    expect(read.body.seats?.every((seat) => seat.playerId !== 'REF')).toBe(true)

    // 观察者拿房间 token 只能读；任何写房/聊天仍按四席凭证鉴权。
    const observerWrite = await call(`/rooms/${code}`, {
      method: 'PUT',
      headers: {
        'x-room-token': token,
        'x-seat-id': 'axis-hoth',
        'x-seat-secret': observerSecret,
        'if-match': '1',
      },
      body: JSON.stringify({
        state: setupState('axis-hoth'),
        stateHash: 'observer-write',
        writerSide: 'axis',
      }),
    })
    expect(observerWrite.status).toBe(403)
    expect(observerWrite.body.error).toBe('badSeatClaim')
    const observerChat = await call(`/rooms/${code}/chat`, {
      method: 'POST',
      headers: {
        'x-room-token': token,
        'x-seat-id': 'axis-hoth',
        'x-seat-secret': observerSecret,
      },
      body: JSON.stringify({ text: '观察者不应发消息' }),
    })
    expect(observerChat.status).toBe(403)
    expect(observerChat.body.error).toBe('badSeatClaim')

    // 观察席单占：同 ID 无凭证不能重连，异 ID 不能顶替。
    const badReclaim = await call(`/rooms/${code}/join`, {
      method: 'POST',
      body: JSON.stringify({ password, playerId: 'REF', role: 'observer' }),
    })
    expect(badReclaim.status).toBe(403)
    expect(badReclaim.body.error).toBe('badObserverClaim')
    const taken = await call(`/rooms/${code}/join`, {
      method: 'POST',
      body: JSON.stringify({ password, playerId: 'OTHER-REF', role: 'observer' }),
    })
    expect(taken.status).toBe(409)
    expect(taken.body.error).toBe('observerTaken')
    const resumed = await call(`/rooms/${code}/join`, {
      method: 'POST',
      body: JSON.stringify({
        password,
        playerId: 'REF',
        role: 'observer',
        observerSecret,
      }),
    })
    expect(resumed.status).toBe(200)
    expect(resumed.body.observerId).toBe('REF')

    // 观察者离开不释放四席，也不触发房主迁移；槽位可被新观察者接管。
    const badLeave = await call(`/rooms/${code}/leave`, {
      method: 'POST',
      body: JSON.stringify({ password, playerId: 'REF', role: 'observer', observerSecret: 'bad' }),
    })
    expect(badLeave.status).toBe(403)
    expect(badLeave.body.error).toBe('badObserverClaim')
    const leave = await call(`/rooms/${code}/leave`, {
      method: 'POST',
      body: JSON.stringify({ password, playerId: 'REF', role: 'observer', observerSecret }),
    })
    expect(leave.status).toBe(200)
    const after = await call(`/rooms/${code}`, { headers: { 'x-room-token': token } })
    expect(after.body.hostId).toBe('HOTH')
    expect(after.body.playerCount).toBe(4)
    expect(after.body.observerId).toBeNull()
    const replacement = await call(`/rooms/${code}/join`, {
      method: 'POST',
      body: JSON.stringify({ password, playerId: 'REF2', role: 'observer' }),
    })
    expect(replacement.status).toBe(200)
    expect(replacement.body.observerId).toBe('REF2')
  }, 12_000)

  it('聊天与写房读体交错时不丢聊天也不回退对局状态', async () => {
    const password = 'race-pass'
    const lobby: LobbyState = {
      stage: 'lobby',
      protocol: 4,
      dataVersion: 'test',
      scenarioId: null,
    }

    async function makeRaceRoom(name: string) {
      const created = await call('/rooms', {
        method: 'POST',
        body: JSON.stringify({
          name,
          password,
          hostId: 'HOST',
          hostSide: 'axis',
          mode: 'team-pvp',
          hostSeatId: 'axis-hoth',
          scenarioId: null,
          state: lobby,
          stateHash: 'h0',
        }),
      })
      expect(created.status).toBe(201)
      const joined = await call(`/rooms/${created.body.code}/join`, {
        method: 'POST',
        body: JSON.stringify({ password, playerId: 'GUEST', seatId: 'axis-guderian' }),
      })
      expect(joined.status).toBe(200)
      return {
        code: created.body.code,
        token: created.body.token,
        hostSecret: created.body.seatSecret!,
        guestSecret: joined.body.seatSecret!,
      }
    }

    const putBody = (marker: string) =>
      JSON.stringify({
        expectedSeq: 1,
        state: { ...lobby, marker },
        stateHash: 'h2',
        writerSide: 'axis',
        writerSeatId: 'axis-hoth',
      })

    const readFinal = async (room: Awaited<ReturnType<typeof makeRaceRoom>>) =>
      call(`/rooms/${room.code}`, { headers: { 'x-room-token': room.token } })

    // A：聊天先完成、PUT 后完成。修复前 PUT 会用读体前快照把聊天抹掉。
    const chatFirst = await makeRaceRoom('读体交错A')
    const slowPut = delayedRequest(
      `/rooms/${chatFirst.code}`,
      {
        'x-room-token': chatFirst.token,
        'x-seat-id': 'axis-hoth',
        'x-seat-secret': chatFirst.hostSecret,
        'if-match': '1',
      },
      putBody('PUT_STATE'),
      50,
      'PUT',
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    const chat = await call(`/rooms/${chatFirst.code}/chat`, {
      method: 'POST',
      headers: {
        'x-room-token': chatFirst.token,
        'x-seat-id': 'axis-guderian',
        'x-seat-secret': chatFirst.guestSecret,
      },
      body: JSON.stringify({ text: '聊天先完成' }),
    })
    expect(chat.status).toBe(200)
    expect((await slowPut).status).toBe(200)
    const afterChatFirst = await readFinal(chatFirst)
    expect(afterChatFirst.body.seq).toBe(2)
    expect((afterChatFirst.body.state as { marker?: string }).marker).toBe('PUT_STATE')
    expect(afterChatFirst.body.chat?.map((message) => message.text)).toEqual(['聊天先完成'])

    // B：PUT 先完成、聊天后完成。修复前聊天会用旧快照把 seq/state 回退。
    const putFirst = await makeRaceRoom('读体交错B')
    const slowChat = delayedRequest(
      `/rooms/${putFirst.code}/chat`,
      {
        'x-room-token': putFirst.token,
        'x-seat-id': 'axis-guderian',
        'x-seat-secret': putFirst.guestSecret,
      },
      JSON.stringify({ text: '聊天后完成' }),
      50,
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    const put = await call(`/rooms/${putFirst.code}`, {
      method: 'PUT',
      headers: {
        'x-room-token': putFirst.token,
        'x-seat-id': 'axis-hoth',
        'x-seat-secret': putFirst.hostSecret,
        'if-match': '1',
      },
      body: putBody('PUT_STATE'),
    })
    expect(put.status).toBe(200)
    expect((await slowChat).status).toBe(200)
    const afterPutFirst = await readFinal(putFirst)
    expect(afterPutFirst.body.seq).toBe(2)
    expect((afterPutFirst.body.state as { marker?: string }).marker).toBe('PUT_STATE')
    expect(afterPutFirst.body.chat?.map((message) => message.text)).toEqual(['聊天后完成'])
  }, 12_000)

  it('lobby→setup 首包允许非当前初设阵营的发起席写入，之后恢复初设闸门', async () => {
    const password = 'bootstrap-pass'
    const created = await call('/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name: '首包测试',
        password,
        hostId: 'HOTH',
        mode: 'team-pvp',
        hostSeatId: 'axis-hoth',
        hostSide: 'axis',
        scenarioId: null,
        state: { stage: 'lobby', protocol: 4, dataVersion: 'test', scenarioId: null },
        stateHash: 'e0',
      }),
    })
    expect(created.status).toBe(201)
    const code = created.body.code
    const token = created.body.token
    const put = (state: ReturnType<typeof setupState>, seq: number) =>
      call(`/rooms/${code}`, {
        method: 'PUT',
        headers: {
          'x-room-token': token,
          'x-seat-id': 'axis-hoth',
          'x-seat-secret': created.body.seatSecret!,
          'if-match': String(seq),
        },
        body: JSON.stringify({
          state,
          stateHash: `axis-hoth-${seq}`,
          writerSide: 'axis',
        }),
      })
    // 场景 1 苏方先布设：房主（轴心北）仍负责把首包 lobby→setup 写上去。
    const bootstrap = await put(setupState('soviet-western', '1', 'soviet'), 1)
    expect(bootstrap.status).toBe(200)
    expect(bootstrap.body.seq).toBe(2)
    // 房间已进入初设后，轴心席不得再写苏方初设包。
    const locked = await put(setupState('soviet-western', '1', 'soviet'), 2)
    expect(locked.status).toBe(409)
    expect(locked.body.error).toBe('notYourWindow')
  }, 12_000)

  it('四席未满不得开局；房主不是首窗席也能收束初设并发布 game', async () => {
    const password = 'host-start-pass'
    const created = await call('/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name: '房主收束测试',
        password,
        hostId: 'GUDER',
        mode: 'team-pvp',
        hostSeatId: 'axis-guderian',
        hostSide: 'axis',
        scenarioId: null,
        state: { stage: 'lobby', protocol: 4, dataVersion: 'test', scenarioId: null },
        stateHash: 'e0',
      }),
    })
    expect(created.status).toBe(201)
    const code = created.body.code
    const token = created.body.token
    const secrets: Record<string, string> = { 'axis-guderian': created.body.seatSecret! }
    const join = async (playerId: string, seatId: SeatId) => {
      const response = await call(`/rooms/${code}/join`, {
        method: 'POST',
        body: JSON.stringify({ password, playerId, seatId }),
      })
      expect(response.status).toBe(200)
      secrets[seatId] = response.body.seatSecret!
    }
    await join('HOTH', 'axis-hoth')
    await join('WESTERN', 'soviet-western')

    let seq = 1
    const put = (state: ReturnType<typeof setupState> | ReturnType<typeof gameState>) =>
      call(`/rooms/${code}`, {
        method: 'PUT',
        headers: {
          'x-room-token': token,
          'x-seat-id': 'axis-guderian',
          'x-seat-secret': secrets['axis-guderian']!,
          'if-match': String(seq),
        },
        body: JSON.stringify({
          state,
          stateHash: `guder-${seq}`,
          writerSide: 'axis',
        }),
      })

    const bootstrap = await put(setupState('axis-guderian', '1', 'axis'))
    expect(bootstrap.status).toBe(200)
    expect(bootstrap.body.state.stage).toBe('setup')
    seq = 2

    // 只有三席（苏联南席仍空）：房主不能把房间推进到 game。
    const notFull = await put(
      gameState({ turnSeatId: 'axis-hoth', windowIndex: 1, segmentDone: false }),
    )
    expect(notFull.status).toBe(409)
    expect(notFull.body.error).toBe('teamRoomNotFull')

    await join('RESERVE', 'soviet-reserve')
    // 房主坐轴心南席，而首窗指针在轴心北席：这一包 setup→game 必须由房主放行。
    const started = await put(
      gameState({ turnSeatId: 'axis-hoth', windowIndex: 1, segmentDone: false }),
    )
    expect(started.status).toBe(200)
    expect(started.body.state.stage).toBe('game')
    expect((started.body.state.team as Record<string, unknown>).turnSeatId).toBe('axis-hoth')
  }, 12_000)

  it('窗口交棒、增援完成、初设就绪与单交互闸门', async () => {
    const password = 'endpoint-pass'
    const created = await call('/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name: '端点测试',
        password,
        hostId: 'HOTH',
        mode: 'team-pvp',
        hostSeatId: 'axis-hoth',
        hostSide: 'axis',
        scenarioId: null,
        state: { stage: 'lobby', protocol: 4, dataVersion: 'test', scenarioId: null },
        stateHash: 'e0',
      }),
    })
    const code = created.body.code
    const token = created.body.token
    const secrets: Record<string, string> = { 'axis-hoth': created.body.seatSecret! }
    for (const [playerId, seatId] of [
      ['GUDER', 'axis-guderian'],
      ['WESTERN', 'soviet-western'],
      ['RESERVE', 'soviet-reserve'],
    ] as const) {
      const response = await call(`/rooms/${code}/join`, {
        method: 'POST',
        body: JSON.stringify({ password, playerId, seatId }),
      })
      secrets[seatId] = response.body.seatSecret!
    }

    let seq = 1
    const put = (
      seatId: SeatId,
      state: ReturnType<typeof gameState> | ReturnType<typeof setupState>,
    ) =>
      call(`/rooms/${code}`, {
        method: 'PUT',
        headers: {
          'x-room-token': token,
          'x-seat-id': seatId,
          'x-seat-secret': secrets[seatId]!,
          'if-match': String(seq),
        },
        body: JSON.stringify({
          state,
          stateHash: `${seatId}-${seq}`,
          writerSide: seatId.startsWith('axis') ? 'axis' : 'soviet',
        }),
      })
    const post = (path: string, seatId: SeatId, body: Record<string, unknown> = {}) =>
      call(`/rooms/${code}${path}`, {
        method: 'POST',
        headers: {
          'x-room-token': token,
          'x-seat-id': seatId,
          'x-seat-secret': secrets[seatId]!,
        },
        body: JSON.stringify(body),
      })

    // 初设：非本方 setup 席被拒；北席确认本方。
    const wrongReady = await post('/ready', 'axis-guderian', { side: 'axis' })
    expect(wrongReady.status).toBe(409)
    expect(wrongReady.body.error).toBe('notSetupSeat')
    const ready = await post('/ready', 'axis-hoth', { side: 'axis' })
    expect(ready.status).toBe(200)
    expect(ready.body.seq).toBe(2)

    seq = 2
    const firstWindow = gameState({
      turnSeatId: 'axis-hoth',
      windowIndex: 1,
      segmentDone: false,
    })
    const writeFirst = await put('axis-hoth', firstWindow)
    expect(writeFirst.status).toBe(200)
    seq = 3

    const wrongAdvance = await post('/window/advance', 'axis-guderian')
    expect(wrongAdvance.status).toBe(409)
    expect(wrongAdvance.body.error).toBe('notYourWindow')
    const advance1 = await post('/window/advance', 'axis-hoth')
    expect(advance1.status).toBe(200)
    expect((advance1.body.state.team as Record<string, unknown>).turnSeatId).toBe('axis-guderian')
    expect((advance1.body.state.team as Record<string, unknown>).windowIndex).toBe(2)

    const advance2 = await post('/window/advance', 'axis-guderian')
    expect(advance2.status).toBe(200)
    expect((advance2.body.state.team as Record<string, unknown>).turnSeatId).toBeNull()
    expect((advance2.body.state.team as Record<string, unknown>).segmentDone).toBe(true)

    // 交互：发起席先占 active，再由守方席接手；其他席写同一交互被拒。
    // 先写一份新环节的第一窗口（上一环节两窗口已 segmentDone）。
    seq = 5
    const reopen = await put(
      'axis-hoth',
      gameState({ turnSeatId: 'axis-hoth', windowIndex: 1, segmentDone: false }),
    )
    expect(reopen.status).toBe(200)
    seq = 6
    const interactionBase = {
      id: 'i1',
      kind: 'combat',
      initiatorSeatId: 'axis-hoth',
      targetSeatId: 'soviet-western',
      activeSeatId: 'axis-hoth',
    }
    const start = await put(
      'axis-hoth',
      gameState({ turnSeatId: 'axis-hoth', windowIndex: 1, interaction: interactionBase }),
    )
    expect(start.status).toBe(200)
    seq = 7
    // 发起席把 active 交给目标主守席：同一 id 的交接允许由当前 active 写出。
    const handoff = await put(
      'axis-hoth',
      gameState({
        turnSeatId: 'axis-hoth',
        windowIndex: 1,
        interaction: { ...interactionBase, activeSeatId: 'soviet-western' },
      }),
    )
    expect(handoff.status).toBe(200)
    expect(handoff.body.interaction?.activeSeatId).toBe('soviet-western')
    seq = 8
    const defense = await put(
      'soviet-western',
      gameState({
        turnSeatId: 'axis-hoth',
        windowIndex: 1,
        interaction: { ...interactionBase, activeSeatId: 'soviet-western' },
      }),
    )
    expect(defense.status).toBe(200)
    expect(defense.body.interaction?.activeSeatId).toBe('soviet-western')
    seq = 9
    const wrongInteractionSeat = await put(
      'axis-guderian',
      gameState({
        turnSeatId: 'axis-hoth',
        windowIndex: 1,
        interaction: { ...interactionBase, activeSeatId: 'soviet-western' },
      }),
    )
    expect(wrongInteractionSeat.status).toBe(409)
    expect(wrongInteractionSeat.body.error).toBe('notInteractionSeat')
    const secondInteraction = await put(
      'axis-guderian',
      gameState({
        turnSeatId: 'axis-hoth',
        windowIndex: 1,
        interaction: {
          ...interactionBase,
          id: 'i2',
          activeSeatId: 'axis-guderian',
        },
      }),
    )
    expect(secondInteraction.status).toBe(409)
    expect(secondInteraction.body.error).toBe('interactionAlreadyActive')

    // 交互：守方席清空交互，回到主窗口。
    seq = 9
    const clearInteraction = await put(
      'soviet-western',
      gameState({ turnSeatId: 'axis-hoth', windowIndex: 1, segmentDone: false }),
    )
    expect(clearInteraction.status).toBe(200)
    expect(clearInteraction.body.interaction).toBeUndefined()

    // 增援段：只有本方增援席能提交完成。
    seq = 10
    const reinforcementState = gameState({
      reinforcementSeatId: 'axis-hoth',
      turnSeatId: null,
      windowIndex: 1,
    })
    const writeReinforcement = await put('axis-hoth', reinforcementState)
    expect(writeReinforcement.status).toBe(200)
    seq = 10
    const wrongComplete = await post('/reinforcement/complete', 'axis-guderian')
    expect(wrongComplete.status).toBe(409)
    expect(wrongComplete.body.error).toBe('notReinforcementSeat')
    const complete = await post('/reinforcement/complete', 'axis-hoth')
    expect(complete.status).toBe(200)
    expect((complete.body.state.team as Record<string, unknown>).segmentDone).toBe(true)
    // segmentDone 后仍保留 reinforcementSeatId，服务端必须自己拒绝重复完成，不能靠 UI。
    const again = await post('/reinforcement/complete', 'axis-hoth')
    expect(again.status).toBe(409)
    expect(again.body.error).toBe('reinforcementDone')
  }, 12_000)

  it('交互窗保留步骤与两席拦截应答，active 按目标席交接', async () => {
    const password = 'interception-pass'
    const created = await call('/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name: '拦截交接测试',
        password,
        hostId: 'HOTH',
        mode: 'team-pvp',
        hostSeatId: 'axis-hoth',
        hostSide: 'axis',
        scenarioId: null,
        state: { stage: 'lobby', protocol: 4, dataVersion: 'test', scenarioId: null },
        stateHash: 'i0',
      }),
    })
    expect(created.status).toBe(201)
    const code = created.body.code
    const token = created.body.token
    const secrets: Record<string, string> = { 'axis-hoth': created.body.seatSecret! }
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
      secrets[seatId] = response.body.seatSecret!
    }

    let seq = 1
    const put = (seatId: SeatId, state: ReturnType<typeof gameState>) =>
      call(`/rooms/${code}`, {
        method: 'PUT',
        headers: {
          'x-room-token': token,
          'x-seat-id': seatId,
          'x-seat-secret': secrets[seatId]!,
          'if-match': String(seq),
        },
        body: JSON.stringify({
          state,
          stateHash: `${seatId}-${seq}`,
          writerSide: seatId.startsWith('axis') ? 'axis' : 'soviet',
        }),
      })

    // 四席已满，房主可直接从 lobby 发 game 首包。
    const first = await put(
      'axis-hoth',
      gameState({ turnSeatId: 'axis-hoth', windowIndex: 1, segmentDone: false }),
    )
    expect(first.status).toBe(200)
    seq = 2

    const base = {
      id: 'aa1',
      kind: 'interception',
      initiatorSeatId: 'axis-hoth' as const,
      targetSeatId: 'soviet-western' as const,
      participantSeatIds: ['axis-hoth', 'soviet-western', 'soviet-reserve'] as const,
      step: 'ask-primary',
      activeSeatId: 'soviet-western' as const,
    }
    // 发起席在同一包里把 active 交给目标主守席；新建交互允许这种交接。
    const start = await put(
      'axis-hoth',
      gameState({ turnSeatId: 'axis-hoth', windowIndex: 1, segmentDone: false, interaction: base }),
    )
    expect(start.status).toBe(200)
    expect(start.body.interaction?.activeSeatId).toBe('soviet-western')
    expect(start.body.state).toMatchObject({
      team: { interaction: { step: 'ask-primary', participantSeatIds: base.participantSeatIds } },
    })
    seq = 3

    // 目标主守席接受并提名；active 交同方另一席，仍必须再问一次。
    const primary = await put(
      'soviet-western',
      gameState({
        turnSeatId: 'axis-hoth',
        windowIndex: 1,
        segmentDone: false,
        interaction: {
          ...base,
          step: 'ask-secondary',
          activeSeatId: 'soviet-reserve',
          interceptionResponses: [{ seatId: 'soviet-western', declared: true, fighterId: 'F-1' }],
        },
      }),
    )
    expect(primary.status).toBe(200)
    expect(primary.body.interaction).toMatchObject({
      activeSeatId: 'soviet-reserve',
      step: 'ask-secondary',
      interceptionResponses: [{ seatId: 'soviet-western', declared: true, fighterId: 'F-1' }],
    })
    seq = 4

    // 第二席也接受；两项提名都保留，进入 choose-interceptor。
    const secondary = await put(
      'soviet-reserve',
      gameState({
        turnSeatId: 'axis-hoth',
        windowIndex: 1,
        segmentDone: false,
        interaction: {
          ...base,
          step: 'choose-interceptor',
          activeSeatId: 'soviet-western',
          interceptionResponses: [
            { seatId: 'soviet-western', declared: true, fighterId: 'F-1' },
            { seatId: 'soviet-reserve', declared: true, fighterId: 'F-2' },
          ],
        },
      }),
    )
    expect(secondary.status).toBe(200)
    expect(secondary.body.interaction).toMatchObject({
      activeSeatId: 'soviet-western',
      step: 'choose-interceptor',
      interceptionResponses: [
        { seatId: 'soviet-western', declared: true, fighterId: 'F-1' },
        { seatId: 'soviet-reserve', declared: true, fighterId: 'F-2' },
      ],
    })
    seq = 5

    // 目标席二选一；实际拦截席与飞机都写进交互，再由同一席清空交互。
    const chosen = await put(
      'soviet-western',
      gameState({
        turnSeatId: 'axis-hoth',
        windowIndex: 1,
        segmentDone: false,
        interaction: {
          ...base,
          step: 'done',
          activeSeatId: 'soviet-western',
          interceptionResponses: [
            { seatId: 'soviet-western', declared: true, fighterId: 'F-1' },
            { seatId: 'soviet-reserve', declared: true, fighterId: 'F-2' },
          ],
          interceptorSeatId: 'soviet-reserve',
          interceptorUnitId: 'F-2',
        },
      }),
    )
    expect(chosen.status).toBe(200)
    expect(chosen.body.interaction).toMatchObject({
      step: 'done',
      interceptorSeatId: 'soviet-reserve',
      interceptorUnitId: 'F-2',
    })
    seq = 6
    const final = await put(
      'soviet-western',
      gameState({ turnSeatId: 'axis-hoth', windowIndex: 1, segmentDone: false }),
    )
    expect(final.status).toBe(200)
    expect(final.body.interaction).toBeUndefined()
  }, 12_000)

  it('空席 AI / 同方兼控补位：整方规则、凭证写房与跨方换环节放行', async () => {
    const password = 'seat-agent-pass'
    const created = await call('/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name: '补位测试',
        password,
        hostId: 'HOTH',
        mode: 'team-pvp',
        hostSeatId: 'axis-hoth',
        hostSide: 'axis',
        scenarioId: null,
        state: { stage: 'lobby', protocol: 4, dataVersion: 'test', scenarioId: null },
        stateHash: 'a0',
      }),
    })
    expect(created.status).toBe(201)
    const code = created.body.code
    const token = created.body.token
    let seq = 1
    const hostSecret = created.body.seatSecret!
    const claim = (seatId: SeatId, kind: 'ai' | 'proxy', secret: string, by: SeatId = seatId) =>
      call(`/rooms/${code}/seat/claim`, {
        method: 'POST',
        headers: {
          'x-room-token': token,
          'x-seat-id': by,
          'x-seat-secret': by === 'axis-hoth' ? hostSecret : secret,
        },
        body: JSON.stringify({
          seatId,
          kind,
          ...(kind === 'ai' ? { hostSecret } : { seatSecret: secret }),
        }),
      })

    // 同方已有真人时不能补 AI：AI 与真人共用窗口会替人动另一席单位。
    const mixed = await claim('axis-guderian', 'ai', hostSecret)
    expect(mixed.status).toBe(409)
    expect(mixed.body.error).toBe('seatAgentMixedSide')

    // 非房主不能补 AI。
    const sovietAi = await claim('soviet-western', 'ai', hostSecret)
    expect(sovietAi.status).toBe(200)
    expect(sovietAi.body.seatSecret).toEqual(expect.any(String))
    expect(sovietAi.body.seats?.find((seat) => seat.seatId === 'soviet-western')?.ai).toBe(true)
    const westernSecret = sovietAi.body.seatSecret!
    const reserveAi = await claim('soviet-reserve', 'ai', hostSecret)
    expect(reserveAi.status).toBe(200)
    const reserveSecret = reserveAi.body.seatSecret!
    // 三席已占（房主 + 两个 AI 席），本方另一席还空着。
    expect(reserveAi.body.playerCount).toBe(3)
    expect(reserveAi.body.joinable).toBe(true)

    // 同方唯一人类把本方空席补成兼控席：用本席凭证，席位标记 proxyOf。
    const proxy = await claim('axis-guderian', 'proxy', hostSecret)
    expect(proxy.status).toBe(200)
    expect(proxy.body.seats?.find((seat) => seat.seatId === 'axis-guderian')?.proxy).toBe(true)
    expect(proxy.body.seats?.find((seat) => seat.seatId === 'axis-guderian')?.proxyOf).toBe(
      'axis-hoth',
    )
    const proxySecret = proxy.body.seatSecret!
    expect(proxy.body.playerCount).toBe(4)
    expect(proxy.body.joinable).toBe(false)

    const secrets: Record<string, string> = {
      'axis-hoth': hostSecret,
      'axis-guderian': proxySecret,
      'soviet-western': westernSecret,
      'soviet-reserve': reserveSecret,
    }
    const put = (seatId: SeatId, state: Record<string, unknown>, hash: string) =>
      call(`/rooms/${code}`, {
        method: 'PUT',
        headers: {
          'x-room-token': token,
          'x-seat-id': seatId,
          'x-seat-secret': secrets[seatId]!,
          'if-match': String(seq),
        },
        body: JSON.stringify({
          state,
          stateHash: hash,
          writerSide: seatId.startsWith('axis') ? 'axis' : 'soviet',
        }),
      })

    const boot = await put('axis-hoth', setupState('axis-hoth', '1', 'axis'), 's1')
    expect(boot.status).toBe(200)
    seq = 2

    // 初设确认：两方各由本方初设席提交；AI 席用自己的凭证。
    const readyAxis = await call(`/rooms/${code}/ready`, {
      method: 'POST',
      headers: { 'x-room-token': token, 'x-seat-id': 'axis-hoth', 'x-seat-secret': hostSecret },
      body: JSON.stringify({ side: 'axis' }),
    })
    expect(readyAxis.status).toBe(200)
    seq = 3
    const readySoviet = await call(`/rooms/${code}/ready`, {
      method: 'POST',
      headers: {
        'x-room-token': token,
        'x-seat-id': 'soviet-western',
        'x-seat-secret': westernSecret,
      },
      body: JSON.stringify({ side: 'soviet' }),
    })
    expect(readySoviet.status).toBe(200)
    seq = 4

    // 四席已满（含 AI/兼控），房主收束初设进入 game：首窗给苏联北 AI 席。
    const start = await put(
      'axis-hoth',
      gameState(
        { turnSeatId: 'soviet-western', windowIndex: 1, segmentDone: false, segmentKey: 'k1' },
        '1',
      ),
      's4',
    )
    expect(start.status).toBe(200)
    seq = 5

    // AI 席用该席凭证写房；房主自己的凭证在同一窗口被拒。
    const aiWrite = await put(
      'soviet-western',
      gameState(
        { turnSeatId: 'soviet-western', windowIndex: 1, segmentDone: false, segmentKey: 'k1' },
        '1',
      ),
      's5',
    )
    expect(aiWrite.status).toBe(200)
    seq = 6
    const wrongSeat = await put(
      'axis-hoth',
      gameState(
        { turnSeatId: 'soviet-western', windowIndex: 1, segmentDone: false, segmentKey: 'k1' },
        '1',
      ),
      's6',
    )
    expect(wrongSeat.status).toBe(409)
    expect(wrongSeat.body.error).toBe('notYourWindow')

    // 两窗口完成（segmentDone）后换环节：新环节首窗可能落到对面席，
    // 刚打完本环节的一方必须能把新环节开出来，否则 2v2 跨方换环节死锁。
    const advance1 = await call(`/rooms/${code}/window/advance`, {
      method: 'POST',
      headers: {
        'x-room-token': token,
        'x-seat-id': 'soviet-western',
        'x-seat-secret': westernSecret,
      },
    })
    expect(advance1.status).toBe(200)
    seq = 7
    const advance2 = await call(`/rooms/${code}/window/advance`, {
      method: 'POST',
      headers: {
        'x-room-token': token,
        'x-seat-id': 'soviet-reserve',
        'x-seat-secret': reserveSecret,
      },
    })
    expect(advance2.status).toBe(200)
    expect((advance2.body.state.team as Record<string, unknown>).segmentDone).toBe(true)
    seq = 8

    // 苏联（上一笔写房方）把新环节开成轴心首窗：放行。
    const openNext = await put(
      'soviet-reserve',
      gameState(
        { turnSeatId: 'axis-hoth', windowIndex: 1, segmentDone: false, segmentKey: 'k2' },
        '1',
      ),
      's8',
    )
    expect(openNext.status).toBe(200)
    seq = 9

    // 反向：轴心不是上一笔写房方，不能替苏联开环节。
    const steal = await put(
      'axis-hoth',
      gameState(
        { turnSeatId: 'soviet-western', windowIndex: 1, segmentDone: false, segmentKey: 'k3' },
        '1',
      ),
      's9',
    )
    expect(steal.status).toBe(409)
    expect(steal.body.error).toBe('notYourWindow')

    /*
     * 空档期不得放成“谁都能写”：本段两窗口已完成、下一段还没开时包内 `turnSeatId` 为 null，
     * `teamWindowSeatId` 随之返回 null；旧口径直接跳过窗口校验，任何席都能写任意盘面。
     */
    const gapSteal = await put(
      'axis-hoth',
      gameState({ turnSeatId: null, windowIndex: 1, segmentDone: true, segmentKey: 'k2' }, '1'),
      's9',
    )
    expect(gapSteal.status).toBe(409)
    expect(gapSteal.body.error).toBe('notYourWindow')

    // 上一笔写房的那一席（这里 `soviet-reserve` 刚写过换环节包）自己的收尾包仍放行。
    const gapFinish = await put(
      'soviet-reserve',
      gameState({ turnSeatId: null, windowIndex: 2, segmentDone: true, segmentKey: 'k2' }, '1'),
      's9',
    )
    expect(gapFinish.status).toBe(200)
  }, 20_000)

  it('初设交棒包由刚确认的一方写出，之后恢复初设游标闸门', async () => {
    const password = 'handoff-pass'
    const created = await call('/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name: '交棒测试',
        password,
        hostId: 'HOTH',
        mode: 'team-pvp',
        hostSeatId: 'axis-hoth',
        hostSide: 'axis',
        scenarioId: null,
        state: { stage: 'lobby', protocol: 4, dataVersion: 'test', scenarioId: null },
        stateHash: 'h0',
      }),
    })
    const code = created.body.code
    const token = created.body.token
    const secrets: Record<string, string> = { 'axis-hoth': created.body.seatSecret! }
    for (const [playerId, seatId] of [
      ['GUDER', 'axis-guderian'],
      ['WESTERN', 'soviet-western'],
    ] as const) {
      const response = await call(`/rooms/${code}/join`, {
        method: 'POST',
        body: JSON.stringify({ password, playerId, seatId }),
      })
      expect(response.status).toBe(200)
      secrets[seatId] = response.body.seatSecret!
    }
    let seq = 1
    const put = (seatId: SeatId, state: Record<string, unknown>) =>
      call(`/rooms/${code}`, {
        method: 'PUT',
        headers: {
          'x-room-token': token,
          'x-seat-id': seatId,
          'x-seat-secret': secrets[seatId]!,
          'if-match': String(seq),
        },
        body: JSON.stringify({
          state,
          stateHash: `${seatId}-${seq}`,
          writerSide: seatId.startsWith('axis') ? 'axis' : 'soviet',
        }),
      })

    const boot = await put('axis-hoth', setupState('axis-hoth', '1', 'axis'))
    expect(boot.status).toBe(200)
    seq = 2

    // 轴心确认：游标切到苏联，这一包仍由刚确认的轴心初设席写。
    const finishing = await put('axis-hoth', {
      ...setupState('soviet-western', '1', 'soviet'),
      setup: { setupSideCursor: 'soviet', setupSideConfirmed: { axis: true } },
    })
    expect(finishing.status).toBe(200)
    seq = 3

    // 轮到苏联：苏联初设席正常写。
    const soviet = await put('soviet-western', {
      ...setupState('soviet-western', '1', 'soviet'),
      setup: { setupSideCursor: 'soviet', setupSideConfirmed: { axis: true } },
    })
    expect(soviet.status).toBe(200)
    seq = 4

    // 游标已在苏联后，轴心再拿同形状的包写就要按初始游标闸门拒绝。
    const stale = await put('axis-hoth', {
      ...setupState('soviet-western', '1', 'soviet'),
      setup: { setupSideCursor: 'soviet', setupSideConfirmed: { axis: true } },
    })
    expect(stale.status).toBe(409)
    expect(stale.body.error).toBe('notYourWindow')
  }, 12_000)

  it('有 AI 补位的阵营不接受真人直接接管（先撤销补位再落座）', async () => {
    const password = 'takeover-pass'
    const created = await call('/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name: '接管测试',
        password,
        hostId: 'HOTH',
        mode: 'team-pvp',
        hostSeatId: 'axis-hoth',
        hostSide: 'axis',
        scenarioId: null,
        state: { stage: 'lobby', protocol: 4, dataVersion: 'test', scenarioId: null },
        stateHash: 't0',
      }),
    })
    const code = created.body.code
    const hostSecret = created.body.seatSecret!
    const claim = (seatId: SeatId) =>
      call(`/rooms/${code}/seat/claim`, {
        method: 'POST',
        headers: { 'x-room-token': created.body.token },
        body: JSON.stringify({ seatId, kind: 'ai', hostSecret }),
      })
    expect((await claim('soviet-western')).status).toBe(200)
    expect((await claim('soviet-reserve')).status).toBe(200)

    const takeover = await call(`/rooms/${code}/join`, {
      method: 'POST',
      body: JSON.stringify({ password, playerId: 'WESTERN', seatId: 'soviet-western' }),
    })
    expect(takeover.status).toBe(409)
    expect(takeover.body.error).toBe('seatAgentMixedSide')

    // 房主先撤销本方补位，真人才能落座。
    for (const seatId of ['soviet-western', 'soviet-reserve'] as const) {
      const released = await call(`/rooms/${code}/seat/release`, {
        method: 'POST',
        headers: { 'x-room-token': created.body.token },
        body: JSON.stringify({ seatId, kind: 'ai', hostSecret }),
      })
      expect(released.status).toBe(200)
    }
    const joined = await call(`/rooms/${code}/join`, {
      method: 'POST',
      body: JSON.stringify({ password, playerId: 'WESTERN', seatId: 'soviet-western' }),
    })
    expect(joined.status).toBe(200)

    // 新真人可以把本方另一席补成兼控。
    const proxy = await call(`/rooms/${code}/seat/claim`, {
      method: 'POST',
      headers: { 'x-room-token': created.body.token },
      body: JSON.stringify({
        seatId: 'soviet-reserve',
        kind: 'proxy',
        seatSecret: joined.body.seatSecret,
      }),
    })
    expect(proxy.status).toBe(200)
    expect(proxy.body.seats?.find((seat) => seat.seatId === 'soviet-reserve')?.proxyOf).toBe(
      'soviet-western',
    )
  }, 12_000)

  it('开局后不接受任何写回初设的包（AI 席在途初设包不得把房间退回 setup）', async () => {
    const password = 'regress-pass'
    const created = await call('/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name: '退回初设测试',
        password,
        hostId: 'HOST',
        mode: 'team-pvp',
        hostSeatId: 'axis-hoth',
        hostSide: 'axis',
        scenarioId: null,
        state: { stage: 'lobby', protocol: 4, dataVersion: 'test', scenarioId: null },
        stateHash: 'r0',
      }),
    })
    const code = created.body.code
    const token = created.body.token
    const secrets: Record<string, string> = { 'axis-hoth': created.body.seatSecret! }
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
      secrets[seatId] = response.body.seatSecret!
    }
    let seq = 1
    const put = (seatId: SeatId, state: Record<string, unknown>) =>
      call(`/rooms/${code}`, {
        method: 'PUT',
        headers: {
          'x-room-token': token,
          'x-seat-id': seatId,
          'x-seat-secret': secrets[seatId]!,
          'if-match': String(seq),
        },
        body: JSON.stringify({
          state,
          stateHash: `${seatId}-${seq}`,
          writerSide: seatId.startsWith('axis') ? 'axis' : 'soviet',
        }),
      })

    const boot = await put('axis-hoth', setupState('axis-hoth', '1', 'axis'))
    expect(boot.status).toBe(200)
    seq = 2
    const started = await put(
      'axis-hoth',
      gameState({ turnSeatId: 'axis-hoth', windowIndex: 1, segmentDone: false }),
    )
    expect(started.status).toBe(200)
    seq = 3

    // 同席再发一包初设状态（模拟 AI 循环的初设包晚到）：必须拒收，房间仍停在 game。
    const regressed = await put('axis-hoth', setupState('axis-hoth', '1', 'axis'))
    expect(regressed.status).toBe(409)
    expect(regressed.body.error).toBe('stageRegressed')

    const latest = await call(`/rooms/${code}`, { headers: { 'x-room-token': token } })
    expect((latest.body.state as Record<string, unknown>).stage).toBe('game')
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
