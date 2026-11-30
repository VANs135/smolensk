#!/usr/bin/env node
/**
 * OCS 斯摩棱斯克 · 联机房间中继（大厅版）
 *
 * 职责：房间名/密码托管、加入校验、房间码分配、`seq` CAS。对局内容是**不透明 JSON**，
 * 服务端不解释规则、不做反作弊（用户 2026-11-27 口径：玩家可信，只隔离 UI）。
 *
 * 大厅模型：
 *   · 房主自带显示 ID、房间名、房间密码建房；密码只存 scrypt 哈希；
 *   · 大厅 `GET /rooms` 只返回房名/房主 ID/人数/阶段，不返回密码或写房令牌；
 *   · 加入者 `POST /rooms/:code/join` 提交密码与自己的 ID，服务端校验后下发令牌；
 *   · 每个座位有独立凭证：房主建房时拿到 hostSecret，客人首次加入时拿到 guestSecret；
 *     同一 ID 但没有对应凭证不能恢复座位（公开 ID 不再当作权限）。
 *   · 每间房最多两人；房主/客人同一浏览器标签内可用 ID + 密码 + 座位凭证重连；
 *   · 房主离开会关闭房间，客人离开会释放座位；超过 TTL 未活动的房间自动清理。
 *
 * 2v2 团队房（`mode: 'team-pvp'`，协议 v4）：
 *   · 固定 4 席：`axis-hoth` / `axis-guderian` / `soviet-western` / `soviet-reserve`；
 *   · 每席独立 `seatSecret`，加入时必须选席；公开 ID 不是权限；
 *   · 写房除共享 token 外还要 `x-seat-id` + `x-seat-secret`，且只允许当前窗口席写；
 *   · 房主离开时把房主身份迁给仍在座的第一席，房间不因单席离开而关闭；
 *   · 全部座位空出后才删除房间。旧双人房（`mode` 缺省 `duel`）字段与行为不变。
 *
 * 观察者/裁判席（`role: 'observer'`，仅 team-pvp）：
 *   · 不占四席，最多 1 人；满房也可加入，带独立 `observerSecret`；
 *   · 只能凭共享 token 读取房间，不能 PUT / 交棒 / 初设确认 / 发聊天；
 *   · 离开时凭 `observerSecret` 释放，不影响四席与房主迁移。
 *
 * 运行：
 *   node server/online-room-relay.mjs
 *   PORT=8787 ROOMS_FILE=./server/online-rooms.json node server/online-room-relay.mjs
 *
 * 生产必须在 HTTPS 反向代理后面（静态站点是 https，浏览器会拦截 http 请求）。
 * 也可直接提供证书：
 *   TLS_CERT=/path/fullchain.pem TLS_KEY=/path/privkey.pem node server/online-room-relay.mjs
 */
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { fileURLToPath, URL } from 'node:url'

const PORT = Number.parseInt(process.env.PORT ?? '8787', 10)
const ROOMS_FILE =
  process.env.ROOMS_FILE ??
  path.join(path.dirname(fileURLToPath(import.meta.url)), 'online-rooms.json')
const MAX_BODY = 12 * 1024 * 1024
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const ROOM_TTL_MS = (Number.parseInt(process.env.ROOM_TTL_HOURS ?? '24', 10) || 24) * 3_600_000
const NAME_MAX = 24
const PLAYER_ID_MAX = 16
const SECRET_MAX = 128
const PASSWORD_MIN = 4
const PASSWORD_MAX = 64
const JOIN_FAIL_LIMIT = 8
const JOIN_FAIL_WINDOW_MS = 60_000
/** 2v2 房间聊天：单条上限与保留条数；聊天不进入对局 state，也不推进 seq。 */
const CHAT_TEXT_MAX = 120
const CHAT_KEEP = 40

/**
 * 2v2 固定席位；与 `src/engine/rules/team-assignment.ts` 的 `TEAM_SEATS` 同序同义。
 * 中继只存席位与凭证，不解释玩家是否真的控制该席单位。
 */
const TEAM_SEATS = {
  'axis-hoth': { side: 'axis', command: 'north' },
  'axis-guderian': { side: 'axis', command: 'south' },
  'soviet-western': { side: 'soviet', command: 'north' },
  'soviet-reserve': { side: 'soviet', command: 'south' },
}
const TEAM_SEAT_IDS = Object.keys(TEAM_SEATS)

function isTeamSeatId(value) {
  return typeof value === 'string' && Object.hasOwn(TEAM_SEATS, value)
}

function teamSeatSide(seatId) {
  return isTeamSeatId(seatId) ? TEAM_SEATS[seatId].side : null
}

function emptyTeamSeats() {
  return Object.fromEntries(
    TEAM_SEAT_IDS.map((seatId) => [seatId, { playerId: null, secret: null }]),
  )
}

function isTeamRoom(room) {
  return room?.mode === 'team-pvp'
}

/** 2v2 防空拦截应答模式；旧房间行没有该字段时按 `both` 兼容。 */
const TEAM_INTERCEPTION_MODES = new Set(['primary', 'both'])
function teamInterceptionModeOf(room) {
  const mode = room?.interceptionMode
  return TEAM_INTERCEPTION_MODES.has(mode) ? mode : 'both'
}

/** 队伍房唯一观察者；旧记录没有该字段时按空位处理。 */
function teamObserverOf(room) {
  const observer = room?.observer
  return typeof observer?.playerId === 'string' ? observer : null
}

/** 席位是否已被占用：真人、AI 补位、同方兼控都算；空席才 false。 */
function seatOccupied(seat) {
  return typeof seat?.playerId === 'string' || seat?.ai === true || seat?.proxy === true
}

function occupiedTeamSeats(room) {
  return TEAM_SEAT_IDS.filter((seatId) => seatOccupied(room.seats?.[seatId]))
}

function humanSeatsOfSide(room, side) {
  return occupiedTeamSeats(room).filter(
    (seatId) => TEAM_SEATS[seatId].side === side && typeof room.seats[seatId].playerId === 'string',
  )
}

function teamSeatOfPlayer(room, playerId) {
  return occupiedTeamSeats(room).find((seatId) => room.seats[seatId].playerId === playerId) ?? null
}

/** 同阵营另一席；用于环节第二窗口与角色席离开后的交棒。 */
function otherTeamSeatId(seatId) {
  if (!isTeamSeatId(seatId)) return null
  return TEAM_SEAT_IDS.find(
    (other) => TEAM_SEATS[other].side === TEAM_SEATS[seatId].side && other !== seatId,
  )
}

/** 每方默认北席承担初设/增援角色；显式 `setupSeatId` 只在同方且该席已落座时覆盖。 */
function teamSetupSeatForSide(team, side, room = null) {
  const explicit = team?.setupSeatId
  const explicitOccupied =
    room === null || (isTeamSeatId(explicit) && occupiedTeamSeats(room).includes(explicit))
  if (isTeamSeatId(explicit) && TEAM_SEATS[explicit].side === side && explicitOccupied) {
    return explicit
  }
  const preferred = side === 'axis' ? 'axis-hoth' : 'soviet-western'
  if (room === null) return preferred
  const occupied = occupiedTeamSeats(room).filter((seatId) => TEAM_SEATS[seatId].side === side)
  // 指定方向席尚无人时，交给同方另一名已落座玩家；全空才退回静态默认，
  // 让服务端保持“每方至少一名玩家才能初设”的最小不变量。
  return occupied.includes(preferred) ? preferred : (occupied[0] ?? preferred)
}

/**
 * 席位变空（离开 / 撤销补位）后修团队指针
 *
 * 初设席、增援席、主窗口席先交同方另一已占席，没有就置空；交互直接取消。
 * 否则指针会停在一个没有任何客户端能提交的空席上，把整局锁死。
 */
function repairTeamPointersAfterVacancy(room, seatId) {
  const team =
    typeof room.state?.team === 'object' && room.state.team !== null ? room.state.team : null
  if (team === null) return
  const otherSeatId = otherTeamSeatId(seatId)
  const otherOccupied = otherSeatId !== null && seatOccupied(room.seats[otherSeatId])
  for (const role of ['setupSeatId', 'reinforcementSeatId', 'turnSeatId']) {
    if (team[role] === seatId) team[role] = otherOccupied ? otherSeatId : null
  }
  if (typeof team.interaction === 'object' && team.interaction !== null) {
    team.interaction = undefined
  }
  if (team.turnSeatId === null) {
    team.windowIndex = 1
    team.segmentDone = otherOccupied ? false : true
  }
}

/** 交互里的席位数组：只保留合法席、去重、最多四席。 */
function teamSeatList(value) {
  if (!Array.isArray(value)) return undefined
  const seats = [...new Set(value.filter((seat) => isTeamSeatId(seat)))].slice(0, 4)
  return seats.length === 0 ? undefined : seats
}

/** 防空拦截两席应答；只保留合法席、布尔与文本字段，最多两条。 */
function teamInterceptionResponsesOf(value) {
  if (!Array.isArray(value)) return undefined
  const responses = value
    .slice(0, 2)
    .map((item) => {
      if (typeof item !== 'object' || item === null || !isTeamSeatId(item.seatId)) return null
      const fighterId = normalizeText(item.fighterId, 64)
      return {
        seatId: item.seatId,
        declared: item.declared === true,
        ...(fighterId === '' ? {} : { fighterId }),
      }
    })
    .filter((item) => item !== null)
  return responses.length === 0 ? undefined : responses
}

/** 状态里的交互指针；只认合法席与固定字段。 */
function teamInteractionOf(state) {
  const team = typeof state?.team === 'object' && state.team !== null ? state.team : null
  const interaction = team?.interaction
  if (typeof interaction !== 'object' || interaction === null) return null
  if (
    !isTeamSeatId(interaction.initiatorSeatId) ||
    !isTeamSeatId(interaction.targetSeatId) ||
    !isTeamSeatId(interaction.activeSeatId)
  ) {
    return null
  }
  const participantSeatIds = teamSeatList(interaction.participantSeatIds)
  const attackerSeatIds = teamSeatList(interaction.attackerSeatIds)
  const interceptionResponses = teamInterceptionResponsesOf(interaction.interceptionResponses)
  const step = normalizeText(interaction.step, 32)
  const interceptorSeatId = isTeamSeatId(interaction.interceptorSeatId)
    ? interaction.interceptorSeatId
    : undefined
  const interceptorUnitId = normalizeText(interaction.interceptorUnitId, 64)
  return {
    id:
      normalizeText(interaction.id, 64) ||
      `${interaction.initiatorSeatId}:${interaction.targetSeatId}`,
    kind: normalizeText(interaction.kind, 32) || 'combat',
    initiatorSeatId: interaction.initiatorSeatId,
    targetSeatId: interaction.targetSeatId,
    activeSeatId: interaction.activeSeatId,
    ...(participantSeatIds === undefined ? {} : { participantSeatIds }),
    ...(attackerSeatIds === undefined ? {} : { attackerSeatIds }),
    ...(step === '' ? {} : { step }),
    ...(interceptionResponses === undefined ? {} : { interceptionResponses }),
    ...(interceptorSeatId === undefined ? {} : { interceptorSeatId }),
    ...(interceptorUnitId === '' ? {} : { interceptorUnitId }),
  }
}

function validInteraction(interaction) {
  if (
    interaction === null ||
    TEAM_SEATS[interaction.initiatorSeatId].side === TEAM_SEATS[interaction.targetSeatId].side
  ) {
    return false
  }
  // 交互席必须是参与席；旧记录未带 participantSeatIds 时保持兼容。
  if (
    interaction.participantSeatIds !== undefined &&
    !interaction.participantSeatIds.includes(interaction.activeSeatId)
  ) {
    return false
  }
  // 拦截应答只允许来自目标方两席，实际拦截席也必须在目标方。
  const targetSide = TEAM_SEATS[interaction.targetSeatId].side
  if (
    interaction.interceptionResponses?.some(
      (item) => TEAM_SEATS[item.seatId].side !== targetSide,
    ) === true
  ) {
    return false
  }
  if (
    interaction.interceptorSeatId !== undefined &&
    TEAM_SEATS[interaction.interceptorSeatId].side !== targetSide
  ) {
    return false
  }
  return true
}

/** 从 body/header 取本席凭证；失败时已写响应并返回 null。 */
function readTeamSeat(request, body, room, response) {
  const seatId =
    normalizeText(request.headers['x-seat-id'], 32) || normalizeText(body.writerSeatId, 32)
  const seatSecret =
    normalizeSecret(request.headers['x-seat-secret']) || normalizeSecret(body.seatSecret)
  if (!isTeamSeatId(seatId)) {
    fail(response, 400, 'seatRequired')
    return null
  }
  const occupant = room.seats?.[seatId]
  if (!seatOccupied(occupant) || !verifySeatSecret(seatSecret, occupant.secret)) {
    fail(response, 403, 'badSeatClaim')
    return null
  }
  return seatId
}

function publicTeamSeats(room) {
  return TEAM_SEAT_IDS.map((seatId) => ({
    seatId,
    playerId:
      typeof room.seats?.[seatId]?.playerId === 'string' ? room.seats[seatId].playerId : null,
    side: TEAM_SEATS[seatId].side,
    command: TEAM_SEATS[seatId].command,
    ...(room.seats?.[seatId]?.ai === true
      ? { ai: true }
      : room.seats?.[seatId]?.proxy === true
        ? {
            proxy: true,
            ...(isTeamSeatId(room.seats[seatId].proxyOf)
              ? { proxyOf: room.seats[seatId].proxyOf }
              : {}),
          }
        : {}),
  }))
}

/** 当前允许写对局的席：初设看 `setupSeatId`，开局看 `turnSeatId`；未带窗口时放行全部席。 */
function teamWindowSeatId(state) {
  const team = typeof state?.team === 'object' && state.team !== null ? state.team : null
  if (team === null) return null
  if (state.stage === 'setup') return isTeamSeatId(team.setupSeatId) ? team.setupSeatId : null
  if (state.stage === 'game') {
    const windowSeat = isTeamSeatId(team.reinforcementSeatId)
      ? team.reinforcementSeatId
      : team.turnSeatId
    return isTeamSeatId(windowSeat) ? windowSeat : null
  }
  return null
}

/** @type {Map<string, object>} */
const rooms = new Map()
/** @type {Map<string, { count: number, resetAt: number }>} */
const joinFailures = new Map()

function loadRooms() {
  try {
    const raw = fs.readFileSync(ROOMS_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      for (const room of parsed) {
        if (
          typeof room?.code === 'string' &&
          typeof room?.name === 'string' &&
          typeof room?.hostId === 'string' &&
          typeof room?.hostSecret === 'string' &&
          (room?.guestSecret === null || typeof room?.guestSecret === 'string') &&
          typeof room?.passwordHash === 'string' &&
          typeof room?.passwordSalt === 'string'
        ) {
          rooms.set(room.code, room)
        }
      }
    }
  } catch {
    // 首次运行或文件损坏：从空房间表开始，不阻止启动
  }
}

function persistRooms() {
  try {
    fs.mkdirSync(path.dirname(ROOMS_FILE), { recursive: true })
    fs.writeFileSync(ROOMS_FILE, JSON.stringify([...rooms.values()], null, 2), 'utf8')
  } catch (error) {
    console.error(`room relay: persist failed: ${error.message}`)
  }
}

function randomToken() {
  return randomBytes(18).toString('base64url')
}

function randomCode() {
  const bytes = randomBytes(6)
  let code = ''
  for (const byte of bytes) code += CODE_ALPHABET[byte % CODE_ALPHABET.length]
  return rooms.has(code) ? randomCode() : code
}

function normalizeText(value, maxLength) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (text.length === 0 || text.length > maxLength) return ''
  return text
}

/** 聊天单行化：换行折叠为空格，保留文字但不接受空串/超长。 */
function normalizeChatText(value) {
  if (typeof value !== 'string') return ''
  const text = value.replace(/\s+/gu, ' ').trim()
  if (text.length === 0 || text.length > CHAT_TEXT_MAX) return ''
  return text
}

function normalizePassword(value) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (text.length < PASSWORD_MIN || text.length > PASSWORD_MAX) return ''
  return text
}

function normalizeSecret(value) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (text.length === 0 || text.length > SECRET_MAX) return ''
  return text
}

function verifySeatSecret(candidate, expected) {
  if (typeof expected !== 'string' || candidate === '') return false
  const actual = Buffer.from(candidate, 'utf8')
  const wanted = Buffer.from(expected, 'utf8')
  return actual.length === wanted.length && timingSafeEqual(actual, wanted)
}

function hashPassword(password, salt) {
  return scryptSync(password, salt, 32).toString('hex')
}

function verifyPassword(password, room) {
  if (typeof room.passwordHash !== 'string' || typeof room.passwordSalt !== 'string') return false
  const candidate = scryptSync(password, room.passwordSalt, 32)
  const expected = Buffer.from(room.passwordHash, 'hex')
  return candidate.length === expected.length && timingSafeEqual(candidate, expected)
}

function now() {
  return Date.now()
}

function isExpired(room) {
  const updated = Date.parse(String(room.updatedAt ?? ''))
  return !Number.isFinite(updated) || now() - updated > ROOM_TTL_MS
}

function pruneExpired() {
  let changed = false
  for (const [code, room] of rooms) {
    if (isExpired(room)) {
      rooms.delete(code)
      changed = true
    }
  }
  if (changed) persistRooms()
}

function publicRoom(room) {
  const team = isTeamRoom(room)
  const publicSeats = team ? publicTeamSeats(room) : []
  const occupied = team ? publicSeats.filter((seat) => seatOccupied(seat)).length : 0
  const observer = team ? teamObserverOf(room) : null
  return {
    code: room.code,
    name: room.name,
    mode: team ? 'team-pvp' : 'duel',
    hostId: room.hostId,
    guestId: typeof room.guestId === 'string' ? room.guestId : null,
    hostSide: room.hostSide,
    guestSide: room.guestSide,
    scenarioId: room.scenarioId ?? null,
    stage: room.state?.stage ?? 'lobby',
    playerCount: team ? occupied : typeof room.guestId === 'string' ? 2 : 1,
    joinable: team ? occupied < TEAM_SEAT_IDS.length : typeof room.guestId !== 'string',
    ...(team
      ? {
          seats: publicSeats,
          observerId: observer?.playerId ?? null,
          interceptionMode: teamInterceptionModeOf(room),
        }
      : {}),
    updatedAt: room.updatedAt,
  }
}

/**
 * 公共房间行；`seat` 指定时才附上该座位凭证。
 * 普通 GET/PUT 响应永远不带 hostSecret / guestSecret / seatSecret。
 */
function wireRoom(room, seat = null) {
  const wire = {
    ...publicRoom(room),
    token: room.token,
    seq: room.seq,
    writerSide: room.writerSide,
    writerSeatId: room.writerSeatId ?? null,
    stateHash: room.stateHash,
    state: room.state,
    ...(Array.isArray(room.chat) && room.chat.length > 0 ? { chat: room.chat } : {}),
    ...(typeof room.interaction === 'object' && room.interaction !== null
      ? { interaction: room.interaction }
      : {}),
  }
  if (isTeamRoom(room)) {
    if (seat === 'observer') {
      const observer = teamObserverOf(room)
      if (observer !== null) {
        wire.seatId = undefined
        wire.seatSecret = undefined
        wire.observerId = observer.playerId
        wire.observerSecret = observer.secret
      }
      return wire
    }
    if (typeof seat === 'string' && isTeamSeatId(seat)) {
      const occupant = room.seats?.[seat]
      wire.seatId = seat
      if (typeof occupant?.secret === 'string') wire.seatSecret = occupant.secret
      /*
       * 房主凭证只回给**房主自己的席位**持有者：空席 AI 补位要它（`hostSecret`），
       * 别的席/公开轮询都拿不到。团队房没有 host/guest 外壳，凭证必须随席发。
       */
      if (typeof occupant?.playerId === 'string' && occupant.playerId === room.hostId) {
        wire.hostSecret = room.hostSecret
      }
    }
    return wire
  }
  if (seat === 'host') wire.hostSecret = room.hostSecret
  if (seat === 'guest' && typeof room.guestSecret === 'string') wire.guestSecret = room.guestSecret
  return wire
}

function cors(response) {
  response.setHeader('access-control-allow-origin', '*')
  response.setHeader(
    'access-control-allow-headers',
    'content-type, x-room-token, if-match, x-seat-id, x-seat-secret',
  )
  response.setHeader('access-control-allow-methods', 'GET, POST, PUT, OPTIONS')
  response.setHeader('access-control-max-age', '86400')
}

function json(response, status, body) {
  const text = JSON.stringify(body)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  })
  response.end(text)
}

function fail(response, status, error) {
  json(response, status, { error })
}

async function readBody(request) {
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_BODY) throw new Error('bodyTooLarge')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '') return {}
  return JSON.parse(text)
}

function validSide(side) {
  return side === 'axis' || side === 'soviet'
}

function validState(state) {
  if (
    typeof state !== 'object' ||
    state === null ||
    typeof state.protocol !== 'number' ||
    typeof state.dataVersion !== 'string'
  ) {
    return false
  }
  if (state.stage === 'lobby') {
    return state.scenarioId === null || typeof state.scenarioId === 'string'
  }
  if (state.stage !== 'setup' && state.stage !== 'game') return false
  return (
    typeof state.scenarioId === 'string' &&
    typeof state.session === 'object' &&
    state.session !== null &&
    typeof state.workbench === 'object' &&
    state.workbench !== null &&
    typeof state.setup === 'object' &&
    state.setup !== null &&
    typeof state.hotseat === 'object' &&
    state.hotseat !== null
  )
}

function readAuthedRoom(request, response, code) {
  pruneExpired()
  const room = rooms.get(code)
  if (room === undefined) {
    fail(response, 404, 'roomNotFound')
    return null
  }
  const token = String(request.headers['x-room-token'] ?? '')
  if (room.token !== token) {
    fail(response, 403, 'badToken')
    return null
  }
  return room
}

function roomNameTaken(name, exceptCode) {
  const normalized = name.toLocaleLowerCase()
  for (const [code, room] of rooms) {
    if (code === exceptCode || isExpired(room)) continue
    if (String(room.name).trim().toLocaleLowerCase() === normalized) return true
  }
  return false
}

function clientIp(request) {
  // 反向代理部署时取原始客户端；直接暴露时该头可伪造，但只影响本机限流桶。
  const forwarded = request.headers['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded.trim() !== '') {
    return forwarded.split(',')[0].trim()
  }
  const real = request.headers['x-real-ip']
  if (typeof real === 'string' && real.trim() !== '') return real.trim()
  return request.socket.remoteAddress ?? 'unknown'
}

function joinFailureState(ip) {
  const current = joinFailures.get(ip)
  if (current === undefined || current.resetAt <= now()) {
    const fresh = { count: 0, resetAt: now() + JOIN_FAIL_WINDOW_MS }
    joinFailures.set(ip, fresh)
    return fresh
  }
  return current
}

function noteJoinFailure(ip) {
  const state = joinFailureState(ip)
  state.count += 1
}

function clearJoinFailures(ip) {
  joinFailures.delete(ip)
}

const server = http.createServer(async (request, response) => {
  cors(response)
  if (request.method === 'OPTIONS') {
    response.writeHead(204)
    response.end()
    return
  }

  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`)
  if (url.pathname === '/health') {
    pruneExpired()
    json(response, 200, { ok: true, rooms: rooms.size })
    return
  }

  if (url.pathname === '/rooms' && request.method === 'GET') {
    pruneExpired()
    const visible = [...rooms.values()]
      .filter((room) => !isExpired(room))
      .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)))
      .map(publicRoom)
    json(response, 200, { rooms: visible })
    return
  }

  if (url.pathname === '/rooms' && request.method === 'POST') {
    try {
      const body = await readBody(request)
      const name = normalizeText(body.name, NAME_MAX)
      const password = normalizePassword(body.password)
      const hostId = normalizeText(body.hostId, PLAYER_ID_MAX)
      const mode = body.mode === 'team-pvp' ? 'team-pvp' : 'duel'
      const hostSeatId = normalizeText(body.hostSeatId, 32)
      if (
        name === '' ||
        password === '' ||
        hostId === '' ||
        !validSide(body.hostSide) ||
        !validState(body.state) ||
        typeof body.stateHash !== 'string' ||
        (mode === 'team-pvp' &&
          (!isTeamSeatId(hostSeatId) || teamSeatSide(hostSeatId) !== body.hostSide)) ||
        (mode === 'team-pvp' &&
          body.interceptionMode !== undefined &&
          !TEAM_INTERCEPTION_MODES.has(body.interceptionMode))
      ) {
        fail(response, 400, 'invalidRoomInput')
        return
      }
      if (
        (body.scenarioId !== null && typeof body.scenarioId !== 'string') ||
        body.state.scenarioId !== body.scenarioId
      ) {
        fail(response, 400, 'scenarioMismatch')
        return
      }
      pruneExpired()
      if (roomNameTaken(name)) {
        fail(response, 409, 'roomNameTaken')
        return
      }
      const salt = randomBytes(16).toString('hex')
      const record = {
        code: randomCode(),
        token: randomToken(),
        hostSecret: null,
        mode,
        name,
        hostId,
        guestId: null,
        guestSecret: null,
        hostSide: body.hostSide,
        guestSide: body.hostSide === 'axis' ? 'soviet' : 'axis',
        scenarioId: body.scenarioId,
        passwordSalt: salt,
        passwordHash: hashPassword(password, salt),
        seq: 1,
        writerSide: body.hostSide,
        updatedAt: new Date().toISOString(),
        stateHash: body.stateHash,
        state: body.state,
      }
      if (mode === 'team-pvp') {
        const hostSeatSecret = randomToken()
        record.hostSecret = hostSeatSecret
        record.hostSeatId = hostSeatId
        record.interceptionMode = body.interceptionMode ?? 'primary'
        record.seats = emptyTeamSeats()
        record.seats[hostSeatId] = { playerId: hostId, secret: hostSeatSecret }
        record.observer = null
      } else {
        record.hostSecret = randomToken()
      }
      rooms.set(record.code, record)
      persistRooms()
      json(response, 201, wireRoom(record, mode === 'team-pvp' ? hostSeatId : 'host'))
    } catch (error) {
      fail(response, error.message === 'bodyTooLarge' ? 413 : 400, error.message)
    }
    return
  }

  const joinMatch = url.pathname.match(/^\/rooms\/([A-Za-z0-9]+)\/join$/u)
  if (joinMatch !== null && request.method === 'POST') {
    const code = joinMatch[1].toUpperCase()
    const ip = clientIp(request)
    try {
      const body = await readBody(request)
      pruneExpired()
      const room = rooms.get(code)
      if (room === undefined) {
        fail(response, 404, 'roomNotFound')
        return
      }
      const failure = joinFailureState(ip)
      if (failure.count >= JOIN_FAIL_LIMIT) {
        fail(response, 429, 'joinRateLimited')
        return
      }
      const password = normalizePassword(body.password)
      const playerId = normalizeText(body.playerId, PLAYER_ID_MAX)
      const hostSecret = normalizeSecret(body.hostSecret)
      const guestSecret = normalizeSecret(body.guestSecret)
      if (password === '' || playerId === '') {
        fail(response, 400, 'invalidInput')
        return
      }
      if (!verifyPassword(password, room)) {
        noteJoinFailure(ip)
        fail(response, 401, 'badPassword')
        return
      }
      clearJoinFailures(ip)
      const role = normalizeText(body.role, 16)
      if (role !== '' && role !== 'observer' && role !== 'player') {
        fail(response, 400, 'invalidInput')
        return
      }
      if (role === 'observer' && !isTeamRoom(room)) {
        fail(response, 400, 'teamRoomRequired')
        return
      }
      if (isTeamRoom(room)) {
        if (role === 'observer') {
          const observerSecret = normalizeSecret(body.observerSecret)
          const existing = teamObserverOf(room)
          if (existing !== null) {
            if (existing.playerId !== playerId) {
              fail(response, 409, 'observerTaken')
              return
            }
            if (!verifySeatSecret(observerSecret, existing.secret)) {
              fail(response, 403, 'badObserverClaim')
              return
            }
            json(response, 200, wireRoom(room, 'observer'))
            return
          }
          if (teamSeatOfPlayer(room, playerId) !== null) {
            fail(response, 409, 'playerIdTaken')
            return
          }
          room.observer = { playerId, secret: randomToken() }
          room.updatedAt = new Date().toISOString()
          persistRooms()
          json(response, 200, wireRoom(room, 'observer'))
          return
        }
        const seatId = normalizeText(body.seatId, 32)
        const seatSecret = normalizeSecret(body.seatSecret)
        if (!isTeamSeatId(seatId)) {
          fail(response, 400, 'seatRequired')
          return
        }
        const seat = room.seats[seatId]
        if (typeof seat?.playerId === 'string') {
          // 已落座的席只能凭该席凭证重连；公开 ID 不能顶替。
          if (seat.playerId !== playerId) {
            fail(response, 409, 'seatTaken')
            return
          }
          if (!verifySeatSecret(seatSecret, seat.secret)) {
            fail(response, 403, 'badSeatClaim')
            return
          }
          json(response, 200, wireRoom(room, seatId))
          return
        }
        if (teamSeatOfPlayer(room, playerId) !== null) {
          fail(response, 409, 'playerIdTaken')
          return
        }
        if (teamObserverOf(room)?.playerId === playerId) {
          fail(response, 409, 'playerIdTaken')
          return
        }
        // AI / 同方兼控席在开局前可以被真人接管：人来即撤补位，凭证换成新人的。
        // 但**整方规则**不能被接管打破：本方只要还有别的 AI/兼控席，接管就会变成
        // 一真人 + 一 AI 混编（同一窗口既有人玩又有 AI 玩）。这种局面要求房主先撤销本方
        // 补位，再让人坐下，然后再按“同方唯一人类”给另一席补兼控。
        const sideAgentSeats = TEAM_SEAT_IDS.filter(
          (candidate) =>
            TEAM_SEATS[candidate].side === TEAM_SEATS[seatId].side &&
            (room.seats?.[candidate]?.ai === true || room.seats?.[candidate]?.proxy === true),
        )
        if (sideAgentSeats.length > 0) {
          fail(response, 409, 'seatAgentMixedSide')
          return
        }
        // 开局后接管会让窗口指针与 AI 凭证悬空，直接按占席拒绝。
        if (seatOccupied(seat) && room.state?.stage === 'game') {
          fail(response, 409, 'seatTaken')
          return
        }
        delete seat.ai
        delete seat.proxy
        delete seat.proxyOf
        delete seat.agentBy
        seat.playerId = playerId
        seat.secret = randomToken()
        room.updatedAt = new Date().toISOString()
        persistRooms()
        json(response, 200, wireRoom(room, seatId))
        return
      }
      if (playerId === room.hostId) {
        // 公开的显示 ID 不是权限；必须带建房时只给房主的座位凭证。
        if (!verifySeatSecret(hostSecret, room.hostSecret)) {
          fail(response, 403, 'badHostClaim')
          return
        }
        json(response, 200, wireRoom(room, 'host'))
        return
      }
      if (typeof room.guestId === 'string' && room.guestId !== playerId) {
        fail(response, 409, 'roomFull')
        return
      }
      if (typeof room.guestId === 'string') {
        // 已落座的客人重连；没有 guestSecret 不能凭公开客人 ID 顶替。
        if (!verifySeatSecret(guestSecret, room.guestSecret)) {
          fail(response, 403, 'badGuestClaim')
          return
        }
        json(response, 200, wireRoom(room, 'guest'))
        return
      }
      room.guestId = playerId
      room.guestSecret = randomToken()
      room.updatedAt = new Date().toISOString()
      persistRooms()
      json(response, 200, wireRoom(room, 'guest'))
    } catch (error) {
      fail(response, error.message === 'bodyTooLarge' ? 413 : 400, error.message)
    }
    return
  }

  const leaveMatch = url.pathname.match(/^\/rooms\/([A-Za-z0-9]+)\/leave$/u)
  if (leaveMatch !== null && request.method === 'POST') {
    const code = leaveMatch[1].toUpperCase()
    try {
      const body = await readBody(request)
      pruneExpired()
      const room = rooms.get(code)
      if (room === undefined) {
        fail(response, 404, 'roomNotFound')
        return
      }
      const password = normalizePassword(body.password)
      const playerId = normalizeText(body.playerId, PLAYER_ID_MAX)
      const hostSecret = normalizeSecret(body.hostSecret)
      const guestSecret = normalizeSecret(body.guestSecret)
      if (password === '' || playerId === '' || !verifyPassword(password, room)) {
        fail(response, 401, 'badPassword')
        return
      }
      if (isTeamRoom(room)) {
        const role = normalizeText(body.role, 16)
        const observerSecret = normalizeSecret(body.observerSecret)
        if (role === 'observer' || observerSecret !== '') {
          const observer = teamObserverOf(room)
          if (
            observer === null ||
            observer.playerId !== playerId ||
            !verifySeatSecret(observerSecret, observer.secret)
          ) {
            fail(response, 403, 'badObserverClaim')
            return
          }
          room.observer = null
          room.updatedAt = new Date().toISOString()
          if (occupiedTeamSeats(room).length === 0) rooms.delete(code)
          persistRooms()
          json(response, 200, { ok: true })
          return
        }
        const seatSecret = normalizeSecret(body.seatSecret)
        const seatId = teamSeatOfPlayer(room, playerId)
        if (seatId === null || !verifySeatSecret(seatSecret, room.seats[seatId].secret)) {
          fail(response, 403, 'badSeatClaim')
          return
        }
        room.seats[seatId] = { playerId: null, secret: null }
        // 该玩家亲手补位的 AI / 兼控席随人一起撤销：这些席位没有别的客户端能驱动，
        // 留着会占住窗口把剩下的人锁死。
        for (const [agentSeatId, agentSeat] of Object.entries(room.seats)) {
          if (agentSeat?.agentBy === playerId) {
            room.seats[agentSeatId] = { playerId: null, secret: null }
          }
        }
        const otherSeatId = otherTeamSeatId(seatId)
        const otherOccupied = otherSeatId !== null && seatOccupied(room.seats[otherSeatId])
        const team = typeof room.state?.team === 'object' ? room.state.team : null
        if (team !== null) {
          for (const role of ['setupSeatId', 'reinforcementSeatId', 'turnSeatId']) {
            if (team[role] === seatId) {
              team[role] = otherOccupied ? otherSeatId : null
            }
          }
          if (typeof team.interaction === 'object' && team.interaction !== null) {
            // 交互席离开时直接取消；参与席回到主窗口，避免把写权悬空。
            team.interaction = undefined
          }
          if (team.turnSeatId === null) {
            team.windowIndex = 1
            team.segmentDone = otherOccupied ? false : true
          }
        }
        const remaining = occupiedTeamSeats(room)
        const remainingHumans = remaining.filter(
          (remainingSeatId) => typeof room.seats[remainingSeatId]?.playerId === 'string',
        )
        if (remainingHumans.length === 0) {
          rooms.delete(code)
        } else {
          if (playerId === room.hostId || seatId === room.hostSeatId) {
            const nextSeatId = remainingHumans[0]
            room.hostId = room.seats[nextSeatId].playerId
            room.hostSide = TEAM_SEATS[nextSeatId].side
            room.guestSide = room.hostSide === 'axis' ? 'soviet' : 'axis'
            room.hostSeatId = nextSeatId
            room.hostSecret = room.seats[nextSeatId].secret
            room.writerSide = room.hostSide
          }
          room.updatedAt = new Date().toISOString()
        }
        persistRooms()
        json(response, 200, { ok: true })
        return
      }
      if (playerId === room.hostId) {
        if (!verifySeatSecret(hostSecret, room.hostSecret)) {
          fail(response, 403, 'badHostClaim')
          return
        }
        rooms.delete(code)
      } else if (room.guestId === playerId) {
        if (!verifySeatSecret(guestSecret, room.guestSecret)) {
          fail(response, 403, 'badGuestClaim')
          return
        }
        room.guestId = null
        room.guestSecret = null
        room.updatedAt = new Date().toISOString()
      } else {
        fail(response, 403, 'badToken')
        return
      }
      persistRooms()
      json(response, 200, { ok: true })
    } catch (error) {
      fail(response, error.message === 'bodyTooLarge' ? 413 : 400, error.message)
    }
    return
  }

  const windowMatch = url.pathname.match(/^\/rooms\/([A-Za-z0-9]+)\/window\/advance$/u)
  if (windowMatch !== null && request.method === 'POST') {
    const code = windowMatch[1].toUpperCase()
    try {
      const body = await readBody(request)
      // 必须先读完请求体再取房间：读体期间其他请求可能推进 seq/state，
      // 用读体前快照回写会把那笔写房覆盖掉。
      const room = readAuthedRoom(request, response, code)
      if (room === null) return
      if (!isTeamRoom(room)) {
        fail(response, 400, 'teamRoomRequired')
        return
      }
      const seatId = readTeamSeat(request, body, room, response)
      if (seatId === null) return
      const team = room.state?.team ?? {}
      if (typeof team.interaction === 'object' && team.interaction !== null) {
        fail(response, 409, 'interactionActive')
        return
      }
      if (!isTeamSeatId(team.turnSeatId) || team.turnSeatId !== seatId) {
        fail(response, 409, 'notYourWindow')
        return
      }
      const otherSeatId = otherTeamSeatId(seatId)
      const otherOccupied = otherSeatId !== null && occupiedTeamSeats(room).includes(otherSeatId)
      // 同方另一席空缺时不再把窗口交给空席；直接收束本环节，避免四席房掉人后死锁。
      const secondWindow = team.windowIndex !== 2 && otherOccupied
      const nextTeam = {
        ...team,
        turnSeatId: secondWindow ? otherSeatId : null,
        windowIndex: secondWindow ? 2 : 1,
        segmentDone: secondWindow ? false : true,
      }
      const next = {
        ...room,
        seq: room.seq + 1,
        writerSide: TEAM_SEATS[seatId].side,
        writerSeatId: seatId,
        updatedAt: new Date().toISOString(),
        state: { ...room.state, team: nextTeam },
      }
      delete next.interaction
      rooms.set(code, next)
      persistRooms()
      json(response, 200, wireRoom(next))
    } catch (error) {
      fail(response, error.message === 'bodyTooLarge' ? 413 : 400, error.message)
    }
    return
  }

  const reinforcementMatch = url.pathname.match(
    /^\/rooms\/([A-Za-z0-9]+)\/reinforcement\/complete$/u,
  )
  if (reinforcementMatch !== null && request.method === 'POST') {
    const code = reinforcementMatch[1].toUpperCase()
    try {
      const body = await readBody(request)
      const room = readAuthedRoom(request, response, code)
      if (room === null) return
      if (!isTeamRoom(room)) {
        fail(response, 400, 'teamRoomRequired')
        return
      }
      const seatId = readTeamSeat(request, body, room, response)
      if (seatId === null) return
      const team = room.state?.team ?? {}
      if (typeof team.interaction === 'object' && team.interaction !== null) {
        fail(response, 409, 'interactionActive')
        return
      }
      if (team.segmentDone === true) {
        fail(response, 409, 'reinforcementDone')
        return
      }
      if (!isTeamSeatId(team.reinforcementSeatId) || team.reinforcementSeatId !== seatId) {
        fail(response, 409, 'notReinforcementSeat')
        return
      }
      const next = {
        ...room,
        seq: room.seq + 1,
        writerSide: TEAM_SEATS[seatId].side,
        writerSeatId: seatId,
        updatedAt: new Date().toISOString(),
        state: {
          ...room.state,
          team: { ...team, turnSeatId: null, windowIndex: 1, segmentDone: true },
        },
      }
      delete next.interaction
      rooms.set(code, next)
      persistRooms()
      json(response, 200, wireRoom(next))
    } catch (error) {
      fail(response, error.message === 'bodyTooLarge' ? 413 : 400, error.message)
    }
    return
  }

  const readyMatch = url.pathname.match(/^\/rooms\/([A-Za-z0-9]+)\/ready$/u)
  if (readyMatch !== null && request.method === 'POST') {
    const code = readyMatch[1].toUpperCase()
    try {
      const body = await readBody(request)
      const room = readAuthedRoom(request, response, code)
      if (room === null) return
      if (!isTeamRoom(room)) {
        fail(response, 400, 'teamRoomRequired')
        return
      }
      const seatId = readTeamSeat(request, body, room, response)
      if (seatId === null) return
      const side = body.side
      if (!validSide(side) || TEAM_SEATS[seatId].side !== side) {
        fail(response, 400, 'seatSideMismatch')
        return
      }
      const team = room.state?.team ?? {}
      if (teamSetupSeatForSide(team, side, room) !== seatId) {
        fail(response, 409, 'notSetupSeat')
        return
      }
      const next = {
        ...room,
        seq: room.seq + 1,
        writerSide: side,
        writerSeatId: seatId,
        updatedAt: new Date().toISOString(),
        state: {
          ...room.state,
          team: {
            ...team,
            setupReadySides: { ...(team.setupReadySides ?? {}), [side]: true },
          },
        },
      }
      rooms.set(code, next)
      persistRooms()
      json(response, 200, wireRoom(next))
    } catch (error) {
      fail(response, error.message === 'bodyTooLarge' ? 413 : 400, error.message)
    }
    return
  }

  const chatMatch = url.pathname.match(/^\/rooms\/([A-Za-z0-9]+)\/chat$/u)
  if (chatMatch !== null && request.method === 'POST') {
    const code = chatMatch[1].toUpperCase()
    try {
      const body = await readBody(request)
      // 读体期间对局可能已写入新 state/chat；这里必须基于最新房间追加。
      const room = readAuthedRoom(request, response, code)
      if (room === null) return
      if (!isTeamRoom(room)) {
        fail(response, 400, 'teamRoomRequired')
        return
      }
      const seatId = readTeamSeat(request, body, room, response)
      if (seatId === null) return
      const text = normalizeChatText(body.text)
      if (text === '') {
        fail(response, 400, 'invalidChatText')
        return
      }
      const at = new Date().toISOString()
      const message = {
        id: randomToken(),
        seatId,
        playerId:
          room.seats[seatId].playerId ?? (room.seats[seatId].ai === true ? 'AI' : '同方兼控'),
        text,
        at,
      }
      const previous = Array.isArray(room.chat) ? room.chat : []
      const next = {
        ...room,
        // 聊天只刷新 updatedAt，让其他席的轮询取到新行；不改 seq，避免打乱写房 CAS。
        updatedAt: at,
        chat: [...previous, message].slice(-CHAT_KEEP),
      }
      rooms.set(code, next)
      persistRooms()
      json(response, 200, wireRoom(next))
    } catch (error) {
      fail(response, error.message === 'bodyTooLarge' ? 413 : 400, error.message)
    }
    return
  }

  const seatAgentMatch = url.pathname.match(/^\/rooms\/([A-Za-z0-9]+)\/seat\/(claim|release)$/u)
  if (seatAgentMatch !== null && request.method === 'POST') {
    const code = seatAgentMatch[1].toUpperCase()
    const action = seatAgentMatch[2]
    try {
      const body = await readBody(request)
      const room = readAuthedRoom(request, response, code)
      if (room === null) return
      if (!isTeamRoom(room)) {
        fail(response, 400, 'teamRoomRequired')
        return
      }
      if (room.state?.stage === 'game') {
        fail(response, 409, 'seatAgentStageLocked')
        return
      }
      const seatId = normalizeText(body.seatId, 32)
      const kind = body.kind === 'proxy' ? 'proxy' : body.kind === 'ai' ? 'ai' : null
      if (!isTeamSeatId(seatId) || kind === null) {
        fail(response, 400, 'invalidInput')
        return
      }
      const side = TEAM_SEATS[seatId].side
      const seat = room.seats[seatId]
      const hostSecret = normalizeSecret(body.hostSecret)
      const seatSecret = normalizeSecret(body.seatSecret)

      if (action === 'release') {
        if (!seatOccupied(seat) || seat[kind] !== true) {
          fail(response, 409, 'seatAgentNotOwner')
          return
        }
        const ownerOk =
          kind === 'ai'
            ? verifySeatSecret(hostSecret, room.hostSecret)
            : isTeamSeatId(seat.proxyOf) &&
              verifySeatSecret(seatSecret, room.seats[seat.proxyOf]?.secret)
        if (!ownerOk) {
          fail(response, 403, 'seatAgentNotOwner')
          return
        }
        room.seats[seatId] = { playerId: null, secret: null }
        repairTeamPointersAfterVacancy(room, seatId)
      } else {
        if (seatOccupied(seat)) {
          fail(response, 409, 'seatTaken')
          return
        }
        const humans = humanSeatsOfSide(room, side)
        if (kind === 'ai') {
          // AI 补位只用于整方无人：同方只要有一名真人，空席就必须由该玩家兼控，
          // 否则 AI 与真人共用一个窗口，AI 会替人动同方另一席的单位。
          if (!verifySeatSecret(hostSecret, room.hostSecret)) {
            fail(response, 403, 'badHostClaim')
            return
          }
          if (humans.length > 0) {
            fail(response, 409, 'seatAgentMixedSide')
            return
          }
          room.seats[seatId] = {
            playerId: null,
            secret: randomToken(),
            ai: true,
            agentBy: room.hostId,
          }
        } else {
          // 同方兼控：同方必须恰好一名真人；由该真人本席凭证授权。
          if (humans.length !== 1) {
            fail(response, 409, 'seatAgentMixedSide')
            return
          }
          const humanSeatId = humans[0]
          if (!verifySeatSecret(seatSecret, room.seats[humanSeatId]?.secret)) {
            fail(response, 403, 'badSeatClaim')
            return
          }
          room.seats[seatId] = {
            playerId: null,
            secret: randomToken(),
            proxy: true,
            proxyOf: humanSeatId,
            agentBy: room.seats[humanSeatId].playerId,
          }
        }
      }
      room.updatedAt = new Date().toISOString()
      persistRooms()
      json(response, 200, wireRoom(room, seatId))
    } catch (error) {
      fail(response, error.message === 'bodyTooLarge' ? 413 : 400, error.message)
    }
    return
  }

  const match = url.pathname.match(/^\/rooms\/([A-Za-z0-9]+)$/u)
  if (match === null) {
    fail(response, 404, 'notFound')
    return
  }
  const code = match[1].toUpperCase()

  if (request.method === 'GET') {
    const room = readAuthedRoom(request, response, code)
    if (room === null) return
    const sinceSeq = Number.parseInt(url.searchParams.get('since') ?? '', 10)
    const sinceUpdatedAt = url.searchParams.get('sinceUpdatedAt')
    if (Number.isFinite(sinceSeq) && sinceSeq === room.seq && sinceUpdatedAt === room.updatedAt) {
      // 轮询无变化：只回 204，不重复传整包状态。
      response.writeHead(204, { 'cache-control': 'no-store' })
      response.end()
      return
    }
    json(response, 200, wireRoom(room))
    return
  }

  if (request.method === 'DELETE') {
    // 删房必须用 `/leave` 带玩家 ID 与密码；这里不接受仅凭共享写房令牌关房。
    fail(response, 405, 'methodNotAllowed')
    return
  }

  if (request.method === 'PUT') {
    try {
      const body = await readBody(request)
      // 读体期间其他席可能已经写房；必须用读体后的最新房间做 if-match，
      // 否则旧快照会覆盖别人的成功写房，或把旧 chat 回写。
      const room = readAuthedRoom(request, response, code)
      if (room === null) return
      const expectedSeq =
        Number.parseInt(String(request.headers['if-match'] ?? body.expectedSeq), 10) || 0
      if (expectedSeq !== room.seq) {
        json(response, 409, { error: 'roomSeqConflict', latest: wireRoom(room) })
        return
      }
      if (
        !validState(body.state) ||
        typeof body.stateHash !== 'string' ||
        !validSide(body.writerSide)
      ) {
        fail(response, 400, 'invalidRoomInput')
        return
      }
      let writerSeatId = null
      let nextInteraction = null
      if (isTeamRoom(room)) {
        writerSeatId =
          normalizeText(request.headers['x-seat-id'], 32) || normalizeText(body.writerSeatId, 32)
        const seatSecret =
          normalizeSecret(request.headers['x-seat-secret']) || normalizeSecret(body.seatSecret)
        if (!isTeamSeatId(writerSeatId)) {
          fail(response, 400, 'seatRequired')
          return
        }
        const occupant = room.seats?.[writerSeatId]
        if (!seatOccupied(occupant) || !verifySeatSecret(seatSecret, occupant.secret)) {
          fail(response, 403, 'badSeatClaim')
          return
        }
        if (TEAM_SEATS[writerSeatId].side !== body.writerSide) {
          fail(response, 400, 'seatSideMismatch')
          return
        }
        const startingGame = body.state.stage === 'game' && room.state?.stage !== 'game'
        // 开局之后任何席都不许把房间写回初设：AI 席或旧客户端的在途初设包晚到会把整房退回 setup。
        if (room.state?.stage === 'game' && body.state.stage === 'setup') {
          fail(response, 409, 'stageRegressed')
          return
        }
        if (startingGame && occupiedTeamSeats(room).length < TEAM_SEAT_IDS.length) {
          fail(response, 409, 'teamRoomNotFull')
          return
        }
        const previousInteraction = teamInteractionOf(room.state)
        nextInteraction = teamInteractionOf(body.state)
        if (nextInteraction !== null) {
          if (!validInteraction(nextInteraction)) {
            fail(response, 400, 'invalidInteractionInput')
            return
          }
          if (previousInteraction !== null && previousInteraction.id !== nextInteraction.id) {
            fail(response, 409, 'interactionAlreadyActive')
            return
          }
          if (
            previousInteraction === null &&
            (nextInteraction.initiatorSeatId !== writerSeatId ||
              nextInteraction.initiatorSeatId !== teamWindowSeatId(room.state))
          ) {
            fail(response, 409, 'invalidInteractionInitiator')
            return
          }
          if (
            nextInteraction.activeSeatId !== writerSeatId &&
            !(
              previousInteraction !== null &&
              previousInteraction.id === nextInteraction.id &&
              previousInteraction.activeSeatId === writerSeatId
            )
          ) {
            // 新建交互的发起席可以在同一包里把当前应答席直接交给目标主守席
            // （防空拦截 ask-primary 就是这种形状）；已有交互的交接仍只认旧 active。
            const newInteractionHandoff =
              previousInteraction === null && nextInteraction.initiatorSeatId === writerSeatId
            if (!newInteractionHandoff) {
              fail(response, 409, 'notInteractionSeat')
              return
            }
          }
        } else {
          if (previousInteraction !== null && previousInteraction.activeSeatId !== writerSeatId) {
            fail(response, 409, 'notInteractionSeat')
            return
          }
          // 无交互时按主窗口/角色闸门；交互席清空交互时不再套主窗口。
          if (previousInteraction === null) {
            const stage = body.state.stage
            const side = TEAM_SEATS[writerSeatId].side
            if (stage === 'setup') {
              // 首次 lobby→setup 的写房由发起进入初设的任一已落座席提交（房主通常不是先布设方）；
              // 一旦房间已进入初设，后续只允许当前初设阵营/初设席写。
              const bootstrapping = room.state?.stage !== 'setup'
              const previousCursor = room.state?.setup?.setupSideCursor
              const cursor = body.state.setup?.setupSideCursor
              /**
               * 交棒包放行：本方确认后 `setupSideCursor` 立刻切给对方，这一包仍由**刚提交完的
               * 那一方**写（否则服务端会按新手游标把“本方已完成”退回，双方永远换不了手）。
               * 判据：上一包游标在本方 + 本方 `setupSideConfirmed` 已置真 + 新游标已不是本方。
               */
              const finishingSetup =
                validSide(previousCursor) &&
                previousCursor === side &&
                body.state.setup?.setupSideConfirmed?.[side] === true &&
                cursor !== side
              if (!bootstrapping && !finishingSetup && validSide(cursor) && cursor !== side) {
                fail(response, 409, 'notYourWindow')
                return
              }
              // 交棒包沿用**上一包**的初设席判据：新包里的 `team.setupSeatId` 已指向对方。
              const setupSeatId = finishingSetup
                ? isTeamSeatId(room.state?.team?.setupSeatId)
                  ? room.state.team.setupSeatId
                  : teamSetupSeatForSide(body.state.team ?? {}, side, room)
                : teamSetupSeatForSide(body.state.team ?? {}, side, room)
              if (!bootstrapping && setupSeatId !== null && setupSeatId !== writerSeatId) {
                fail(response, 409, 'notSetupSeat')
                return
              }
            } else {
              // 初设收束由房主发起，但房主不必是游戏首窗席（例如先布设方为苏方，
              // 房主坐轴心北席）。只对这一包 setup→game 的房主写发放行，之后恢复窗口闸门。
              const hostStart = startingGame && teamSeatOfPlayer(room, room.hostId) === writerSeatId
              /**
               * 换环节放行：两窗口已完成（`segmentDone`）后，下一环节的首窗可能落到对方席。
               * 若仍按新指针校验，刚打完本环节的一方永远交不出去（2v2 跨方换环节即死锁）。
               * 只对“上一笔写房同一方 + `segmentKey` 已变”的换环节包放行，单元动作仍走窗口闸门。
               */
              const previousSegmentKey = room.state?.team?.segmentKey
              const nextSegmentKey = body.state.team?.segmentKey
              const openingSegment =
                room.state?.team?.segmentDone === true &&
                typeof previousSegmentKey === 'string' &&
                typeof nextSegmentKey === 'string' &&
                previousSegmentKey !== nextSegmentKey &&
                room.writerSide === body.writerSide
              /*
               * 只有 `game` 阶段有“当前窗口”概念：`lobby` 的写房（改选剧本、广播大厅态）本来就没有窗口，
               * `setup` 走上面的初设游标分支。这里只收紧 `game`。
               */
              if (body.state.stage === 'game' && !hostStart && !openingSegment) {
                const windowSeatId = teamWindowSeatId(body.state)
                /*
                 * 空档期不得放成“谁都能写”：本段两窗口已完成（`segmentDone`）、下一段还没开，
                 * 包内既无 `turnSeatId` 也无 `reinforcementSeatId` ⇒ `teamWindowSeatId` 为 null，
                 * 旧口径直接跳过窗口校验，对方席可以把任意盘面写进房间。
                 *
                 * 这里只额外放行「上一笔写房那一方自己的收尾包」；真正换环节仍走 `openingSegment`
                 * （它要求 `segmentKey` 已变 + 上一写方同方），单元动作照旧卡窗口席。
                 */
                const sameSideFinish =
                  windowSeatId === null &&
                  validSide(body.writerSide) &&
                  room.writerSide === body.writerSide &&
                  body.state?.team?.segmentDone === true
                if (!sameSideFinish && windowSeatId !== writerSeatId) {
                  fail(response, 409, 'notYourWindow')
                  return
                }
              }
            }
          }
        }
      }
      // 进入初设后剧本固定、阶段只许前进：lobby → setup → game，不允许 game/setup 回退。
      // lobby 阶段允许房主改选剧本；一旦带完整初设状态，换剧本会让对方的布设落在错误盘面上。
      if (room.state?.stage === 'setup') {
        if (
          (body.state.stage !== 'setup' && body.state.stage !== 'game') ||
          body.state.scenarioId !== room.scenarioId
        ) {
          fail(response, 400, 'scenarioMismatch')
          return
        }
      }
      if (room.state?.stage === 'game') {
        if (body.state.stage !== 'game' || body.state.scenarioId !== room.scenarioId) {
          fail(response, 400, 'scenarioMismatch')
          return
        }
      }
      const next = {
        ...room,
        seq: room.seq + 1,
        scenarioId: body.state.scenarioId,
        writerSide: body.writerSide,
        writerSeatId,
        updatedAt: new Date().toISOString(),
        stateHash: body.stateHash,
        state: body.state,
        interaction: nextInteraction ?? undefined,
      }
      rooms.set(code, next)
      persistRooms()
      json(response, 200, wireRoom(next))
    } catch (error) {
      fail(response, error.message === 'bodyTooLarge' ? 413 : 400, error.message)
    }
    return
  }

  fail(response, 405, 'methodNotAllowed')
})

const cert = process.env.TLS_CERT
const key = process.env.TLS_KEY
const listener =
  cert !== undefined && key !== undefined
    ? https.createServer(
        { cert: fs.readFileSync(cert, 'utf8'), key: fs.readFileSync(key, 'utf8') },
        server.listeners('request')[0],
      )
    : server

loadRooms()
listener.listen(PORT, '0.0.0.0', () => {
  const address = listener.address()
  const actualPort = typeof address === 'object' && address !== null ? address.port : PORT
  console.log(
    `OCS online room relay listening on ${cert !== undefined ? 'https' : 'http'}://0.0.0.0:${actualPort}`,
  )
  console.log(`rooms file: ${ROOMS_FILE}`)
})
