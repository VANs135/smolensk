import {
  OnlineError,
  RoomConflictError,
  type CreateRoomInput,
  type JoinRoomInput,
  type LeaveRoomInput,
  type OnlineRoomRecord,
  type OnlineRoomSummary,
  type RoomPollCursor,
  type RoomTransport,
  type SeatAgentClaimInput,
  type WriteRoomInput,
} from './online-types'

/**
 * 自建房间中继客户端
 *
 * 服务端只存 `OnlineRoomRecord` 并做 `seq` CAS；对局内容对服务端是不透明 JSON。
 * 房间密码只在 `createRoom` / `joinRoom` 的请求体里出现，服务端校验后只下发写房令牌。
 * 部署说明见 `docs/online/README.md`。静态站点必须使用 HTTPS 地址（不能在 HTTPS 页面
 * 里请求 HTTP 中继，浏览器会按 mixed content 拦截）。
 */
export class HttpRoomTransport implements RoomTransport {
  readonly kind = 'remote' as const
  private readonly baseUrl: string

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '')
  }

  private async request(path: string, init: RequestInit): Promise<Response> {
    let response: Response
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        credentials: 'omit',
        headers: { 'content-type': 'application/json', ...init.headers },
      })
    } catch {
      throw new OnlineError('transportUnavailable', '联机服务不可达')
    }
    return response
  }

  private async readJson<T>(response: Response): Promise<T> {
    try {
      return (await response.json()) as T
    } catch {
      throw new OnlineError('transportUnavailable', '联机服务返回了无法解析的内容')
    }
  }

  private errorFromBody(status: number, body: Record<string, unknown>): OnlineError {
    const error = typeof body.error === 'string' ? body.error : ''
    if (error === 'roomNotFound' || status === 404) {
      return new OnlineError('roomNotFound', '房间不存在或已经关闭')
    }
    if (error === 'badHostClaim') {
      return new OnlineError(
        'badHostClaim',
        '房主座位凭证不匹配；请用原浏览器标签重连，或换一个 ID 以客人加入',
      )
    }
    if (error === 'badGuestClaim') {
      return new OnlineError(
        'badGuestClaim',
        '客人座位凭证不匹配；请用原浏览器标签重连，或换一个 ID 重新加入',
      )
    }
    if (error === 'badSeatClaim') {
      return new OnlineError('badSeatClaim', '该席凭证不匹配；请用原浏览器标签重连，或换一个空席')
    }
    if (error === 'badObserverClaim') {
      return new OnlineError(
        'badObserverClaim',
        '观察者凭证不匹配；请用原浏览器标签重连，或换一个 ID 重新观察',
      )
    }
    if (error === 'observerTaken') {
      return new OnlineError('observerTaken', '观察席已经有人了；请换一个房间或等其离开')
    }
    if (error === 'seatRequired') {
      return new OnlineError('seatRequired', '2v2 房间必须选择一个席位')
    }
    if (error === 'seatTaken') {
      return new OnlineError('seatTaken', '该席位已经有人了，请换一个空席')
    }
    if (error === 'seatAgentMixedSide') {
      return new OnlineError(
        'seatAgentMixedSide',
        '同方已有真人玩家，空席只能由该玩家兼控；AI 补位只用于整方无人的情况',
      )
    }
    if (error === 'seatAgentNotOwner') {
      return new OnlineError('seatAgentNotOwner', '这个补位席不是你发起的，不能撤销')
    }
    if (error === 'seatAgentStageLocked') {
      return new OnlineError('seatAgentStageLocked', '开局后不能再补位或撤销补位')
    }
    if (error === 'playerIdTaken') {
      return new OnlineError('playerIdTaken', '这个玩家 ID 已经坐在另一席，不能重复占席')
    }
    if (error === 'seatSideMismatch') {
      return new OnlineError('seatSideMismatch', '写房阵营与席位阵营不一致')
    }
    if (error === 'notYourWindow') {
      return new OnlineError('notYourWindow', '当前不是你的操作窗口，等对方交棒后再提交')
    }
    if (error === 'notSetupSeat') {
      return new OnlineError('notSetupSeat', '本方的初设由指定席包办，另一席只读')
    }
    if (error === 'notReinforcementSeat') {
      return new OnlineError('notReinforcementSeat', 'B 增援段由本方增援席包办，另一席只读')
    }
    if (error === 'notInteractionSeat') {
      return new OnlineError('notInteractionSeat', '当前交互由另一席作答，请等待')
    }
    if (error === 'invalidInteractionInitiator') {
      return new OnlineError('invalidInteractionInitiator', '只有当前主窗口席能发起交互')
    }
    if (error === 'invalidInteractionInput') {
      return new OnlineError('invalidInteractionInput', '交互席位信息不完整')
    }
    if (error === 'interactionActive') {
      return new OnlineError('interactionActive', '已有交互进行中，先完成当前交互')
    }
    if (error === 'interactionAlreadyActive') {
      return new OnlineError('interactionAlreadyActive', '同一时间只允许一个交互')
    }
    if (error === 'reinforcementDone') {
      return new OnlineError('reinforcementDone', '增援段已经完成，等待进入下一环节')
    }
    if (error === 'teamRoomRequired') {
      return new OnlineError('teamRoomRequired', '这个操作只适用于 2v2 团队房')
    }
    if (error === 'badToken' || status === 403) {
      return new OnlineError('badToken', '房间令牌不匹配')
    }
    if (error === 'badPassword' || status === 401) {
      return new OnlineError('badPassword', '房间密码不正确')
    }
    if (error === 'roomFull') {
      return new OnlineError('roomFull', '房间已经坐满，只有房主和已加入的玩家能重连')
    }
    if (error === 'roomNameTaken') {
      return new OnlineError('roomNameTaken', '这个房间名已经有人用了，请换一个')
    }
    if (error === 'invalidChatText') {
      return new OnlineError('invalidChatText', '聊天内容为空或超过 120 字')
    }
    if (error === 'invalidRoomInput' || error === 'invalidInput' || status === 400) {
      return new OnlineError('invalidInput', '房间信息不完整或格式不正确')
    }
    if (status === 429 || error === 'joinRateLimited') {
      return new OnlineError('transportUnavailable', '密码尝试过多，请稍后再试')
    }
    return new OnlineError('transportUnavailable', '联机服务请求失败')
  }

  private async assertRoomResponse(response: Response): Promise<OnlineRoomRecord> {
    const body = await this.readJson<Record<string, unknown>>(response)
    if (!response.ok) {
      if (response.status === 409 && body.latest !== undefined) {
        throw new RoomConflictError(body.latest as OnlineRoomRecord)
      }
      throw this.errorFromBody(response.status, body)
    }
    return body as unknown as OnlineRoomRecord
  }

  async listRooms(): Promise<OnlineRoomSummary[]> {
    const response = await this.request('/rooms', { method: 'GET' })
    const body = await this.readJson<{ rooms?: unknown }>(response)
    if (!response.ok) throw this.errorFromBody(response.status, body as Record<string, unknown>)
    if (!Array.isArray(body.rooms)) {
      throw new OnlineError('transportUnavailable', '联机服务返回的房间列表格式不正确')
    }
    return body.rooms as OnlineRoomSummary[]
  }

  async createRoom(input: CreateRoomInput): Promise<OnlineRoomRecord> {
    const response = await this.request('/rooms', {
      method: 'POST',
      body: JSON.stringify(input),
    })
    return this.assertRoomResponse(response)
  }

  async joinRoom(input: JoinRoomInput): Promise<OnlineRoomRecord> {
    const response = await this.request(`/rooms/${encodeURIComponent(input.code)}/join`, {
      method: 'POST',
      body: JSON.stringify({
        password: input.password,
        playerId: input.playerId,
        role: input.role,
        hostSecret: input.hostSecret,
        guestSecret: input.guestSecret,
        seatId: input.seatId,
        seatSecret: input.seatSecret,
        observerSecret: input.observerSecret,
      }),
    })
    return this.assertRoomResponse(response)
  }

  async readRoom(
    code: string,
    token: string,
    since?: RoomPollCursor,
  ): Promise<OnlineRoomRecord | null> {
    const query =
      since === undefined
        ? ''
        : `?since=${String(since.seq)}&sinceUpdatedAt=${encodeURIComponent(since.updatedAt)}`
    const response = await this.request(`/rooms/${encodeURIComponent(code)}${query}`, {
      method: 'GET',
      headers: { 'x-room-token': token },
    })
    if (response.status === 204) return null
    return this.assertRoomResponse(response)
  }

  async leaveRoom(input: LeaveRoomInput): Promise<void> {
    const response = await this.request(`/rooms/${encodeURIComponent(input.code)}/leave`, {
      method: 'POST',
      body: JSON.stringify({
        password: input.password,
        playerId: input.playerId,
        role: input.role,
        hostSecret: input.hostSecret,
        guestSecret: input.guestSecret,
        seatSecret: input.seatSecret,
        observerSecret: input.observerSecret,
      }),
    })
    if (!response.ok) {
      const body = await this.readJson<Record<string, unknown>>(response)
      throw this.errorFromBody(response.status, body)
    }
  }

  async writeRoom(input: WriteRoomInput): Promise<OnlineRoomRecord> {
    const response = await this.request(`/rooms/${encodeURIComponent(input.code)}`, {
      method: 'PUT',
      headers: {
        'x-room-token': input.token,
        'if-match': String(input.expectedSeq),
        ...(input.writerSeatId === undefined ? {} : { 'x-seat-id': input.writerSeatId }),
        ...(input.seatSecret === undefined ? {} : { 'x-seat-secret': input.seatSecret }),
      },
      body: JSON.stringify({
        expectedSeq: input.expectedSeq,
        state: input.state,
        stateHash: input.stateHash,
        writerSide: input.writerSide,
        writerSeatId: input.writerSeatId,
      }),
    })
    return this.assertRoomResponse(response)
  }

  private async teamAction(
    path: string,
    token: string,
    seatId: string,
    seatSecret: string,
    body: Record<string, unknown> = {},
  ): Promise<OnlineRoomRecord> {
    const response = await this.request(path, {
      method: 'POST',
      headers: {
        'x-room-token': token,
        'x-seat-id': seatId,
        'x-seat-secret': seatSecret,
      },
      body: JSON.stringify(body),
    })
    return this.assertRoomResponse(response)
  }

  async advanceWindow(
    code: string,
    token: string,
    seatId: string,
    seatSecret: string,
  ): Promise<OnlineRoomRecord> {
    return this.teamAction(
      `/rooms/${encodeURIComponent(code)}/window/advance`,
      token,
      seatId,
      seatSecret,
    )
  }

  async completeReinforcement(
    code: string,
    token: string,
    seatId: string,
    seatSecret: string,
  ): Promise<OnlineRoomRecord> {
    return this.teamAction(
      `/rooms/${encodeURIComponent(code)}/reinforcement/complete`,
      token,
      seatId,
      seatSecret,
    )
  }

  async markReady(
    code: string,
    token: string,
    seatId: string,
    seatSecret: string,
    side: 'axis' | 'soviet',
  ): Promise<OnlineRoomRecord> {
    return this.teamAction(`/rooms/${encodeURIComponent(code)}/ready`, token, seatId, seatSecret, {
      side,
    })
  }

  async appendChat(
    code: string,
    token: string,
    seatId: string,
    seatSecret: string,
    text: string,
  ): Promise<OnlineRoomRecord> {
    return this.teamAction(`/rooms/${encodeURIComponent(code)}/chat`, token, seatId, seatSecret, {
      text,
    })
  }

  async claimSeat(input: SeatAgentClaimInput): Promise<OnlineRoomRecord> {
    return this.teamAction(
      `/rooms/${encodeURIComponent(input.code)}/seat/claim`,
      input.token,
      input.seatId,
      input.seatSecret ?? '',
      {
        seatId: input.seatId,
        kind: input.kind,
        ...(input.hostSecret === undefined ? {} : { hostSecret: input.hostSecret }),
        ...(input.seatSecret === undefined ? {} : { seatSecret: input.seatSecret }),
      },
    )
  }

  async releaseSeat(input: SeatAgentClaimInput): Promise<OnlineRoomRecord> {
    return this.teamAction(
      `/rooms/${encodeURIComponent(input.code)}/seat/release`,
      input.token,
      input.seatId,
      input.seatSecret ?? '',
      {
        seatId: input.seatId,
        kind: input.kind,
        ...(input.hostSecret === undefined ? {} : { hostSecret: input.hostSecret }),
        ...(input.seatSecret === undefined ? {} : { seatSecret: input.seatSecret }),
      },
    )
  }
}
