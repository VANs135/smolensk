import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import {
  pvpViewerLocked,
  setPvpViewerLocked,
  useGameSessionStore,
  useHotseatStore,
  useOnlineStore,
  useSetupStore,
  useWorkbenchStore,
} from '@/stores'
import type { OnlineRoomRecord } from '@/net/online-types'

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>()

  get length(): number {
    return this.values.size
  }

  clear(): void {
    this.values.clear()
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null
  }

  removeItem(key: string): void {
    this.values.delete(key)
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

function freshStores() {
  setActivePinia(createPinia())
  return {
    session: useGameSessionStore(),
    workbench: useWorkbenchStore(),
    setup: useSetupStore(),
    hotseat: useHotseatStore(),
    online: useOnlineStore(),
  }
}

describe('online store local transport', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: new MemoryStorage(),
    })
  })

  afterEach(() => {
    setPvpViewerLocked(false)
  })

  it('hands setup to each side in cursor order, then lets the host start the game', async () => {
    const host = freshStores()
    expect(
      await host.online.createRoom({
        name: '联机测试房',
        password: 'pass1234',
        side: 'axis',
        playerId: '房主',
      }),
    ).toBe(true)
    expect(host.online.active).toBe(true)
    expect(host.online.stage).toBe('lobby')
    expect(host.online.mySide).toBe('axis')
    expect(host.online.roomName).toBe('联机测试房')
    expect(host.online.room?.scenarioId).toBeNull()
    expect(host.online.room?.hostId).toBe('房主')
    expect(host.online.room?.guestId).toBeNull()
    expect(host.online.canWrite).toBe(true)
    // 联机外壳从建房起就锁本人阵营：初设也不能切到对方视角替其落子。
    host.online.reassertShell()
    expect(host.hotseat.viewerSide).toBe('axis')
    expect(host.hotseat.viewerLockedTo).toBe('axis')

    // 房主进入初设：先布设方是苏联（客人），房主此刻只读等待。
    host.session.$patch({ scenarioId: '1' })
    host.setup.$patch({
      applied: true,
      setupSideCursor: 'soviet',
      setupSideConfirmed: {},
      finished: false,
    })
    await host.online.publishNow()
    expect(host.online.stage).toBe('setup')
    expect(host.online.canWrite).toBe(false)
    expect(pvpViewerLocked.value).toBe(true)
    const setupState = host.online.room?.state
    if (setupState?.stage !== 'setup') throw new Error('expected setup state')

    const code = host.online.roomCode
    const token = host.online.roomToken
    expect(code).not.toBeNull()
    expect(token).not.toBeNull()

    // 客人加入就能拿到完整初设现场，并可直接操作本方苏联。
    const guest = freshStores()
    expect(
      await guest.online.joinRoom({
        code: code!,
        password: 'pass1234',
        playerId: '客人',
      }),
    ).toBe(true)
    expect(guest.online.active).toBe(true)
    expect(guest.online.stage).toBe('setup')
    expect(guest.online.mySide).toBe('soviet')
    expect(guest.online.roomGuestId).toBe('客人')
    expect(guest.online.canWrite).toBe(true)
    expect(pvpViewerLocked.value).toBe(false)
    expect(guest.session.session).toBeNull()
    expect(guest.setup.applied).toBe(true)
    expect(guest.setup.setupSideCursor).toBe('soviet')
    expect(guest.hotseat.viewerSide).toBe('soviet')
    expect(guest.hotseat.viewerLockedTo).toBe('soviet')
    expect(guest.hotseat.setViewerSide('axis')).toBe(false)

    await host.online.refreshNow()
    expect(host.online.roomGuestId).toBe('客人')
    expect(host.online.guestPresent).toBe(true)

    // 客人确认苏联布设 → 交棒给轴心房主；最后一包“苏联已完成”必须写进房间。
    guest.setup.$patch({
      setupSideConfirmed: { soviet: true },
      setupSideCursor: 'axis',
    })
    await guest.online.publishNow()
    await host.online.refreshNow()
    expect(host.setup.setupSideCursor).toBe('axis')
    expect(host.setup.setupSideConfirmed['soviet']).toBe(true)
    expect(host.online.canWrite).toBe(true)

    // 房主确认轴心 → 两方归位；房主收束初设并开局。
    host.setup.$patch({
      setupSideConfirmed: { soviet: true, axis: true },
      setupSideCursor: null,
    })
    await host.online.publishNow()
    await guest.online.refreshNow()
    expect(guest.setup.setupSideCursor).toBeNull()
    expect(guest.setup.setupSideConfirmed['axis']).toBe(true)
    expect(guest.online.canWrite).toBe(false)

    expect(host.session.startGame(host.workbench.seed)).toBe(true)
    host.setup.$patch({ finished: true })
    await host.online.publishNow()
    expect(host.online.stage).toBe('game')
    expect(host.hotseat.viewerLockedTo).toBe('axis')
    const hostState = host.online.room?.state
    if (hostState?.stage !== 'game') throw new Error('expected game state')
    expect(hostState.hotseat.mode).toBe('pvp')

    await guest.online.refreshNow()
    expect(guest.online.stage).toBe('game')
    expect(guest.session.session).not.toBeNull()
    expect(guest.hotseat.mode).toBe('pvp')
    expect(guest.hotseat.fogDisabled).toBe(false)
    expect(guest.hotseat.viewerSide).toBe('soviet')
    expect(guest.hotseat.viewerLockedTo).toBe('soviet')
    expect(guest.online.canWrite).toBe(false)
    expect(guest.session.session?.state.scenarioId).toBe(host.session.session?.state.scenarioId)
    expect(guest.hotseat.setViewerSide('axis')).toBe(false)

    host.online.leaveRoom()
    guest.online.leaveRoom()
    expect(guest.hotseat.viewerLockedTo).toBeNull()
  })
})

describe('online store team room projection', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: new MemoryStorage(),
    })
  })

  function teamRecord(setupSeatId?: string): OnlineRoomRecord {
    return {
      code: 'TEAM',
      mode: 'team-pvp',
      token: 'token',
      name: '四席房',
      hostId: '北霍特',
      guestId: null,
      hostSide: 'axis',
      guestSide: 'soviet',
      writerSide: 'axis',
      scenarioId: null,
      stage: 'setup',
      playerCount: 2,
      joinable: true,
      seq: 1,
      updatedAt: new Date().toISOString(),
      stateHash: 'hash',
      state: {
        stage: 'setup',
        protocol: 4,
        dataVersion: 'test',
        scenarioId: '1',
        team: setupSeatId === undefined ? {} : { setupSeatId },
      } as unknown as OnlineRoomRecord['state'],
      seats: [
        { seatId: 'axis-hoth', playerId: '北霍特', side: 'axis', command: 'north' },
        { seatId: 'axis-guderian', playerId: '南古德', side: 'axis', command: 'south' },
        { seatId: 'soviet-western', playerId: '西北方面', side: 'soviet', command: 'north' },
        { seatId: 'soviet-reserve', playerId: null, side: 'soviet', command: 'south' },
      ],
    }
  }

  it('团队房拦截模式按房间字段投影：新房默认北席，旧房缺省两席', () => {
    const stores = freshStores()
    const online = stores.online
    online.room = teamRecord()
    // 旧房间行没有 interceptionMode：按 both 兼容，避免正在 ask-secondary 的存档被截断。
    expect(online.teamInterceptionMode).toBe('both')
    online.room = { ...teamRecord(), interceptionMode: 'primary' }
    expect(online.teamInterceptionMode).toBe('primary')
    online.room = { ...teamRecord(), interceptionMode: 'both' }
    expect(online.teamInterceptionMode).toBe('both')
    online.room = { ...teamRecord(), mode: 'duel' }
    expect(online.teamInterceptionMode).toBe('primary')
    expect(online.isTeamRoom).toBe(false)
  })

  it('防空拦截固定守方北席：目标格在南也由北席应答', async () => {
    const stores = freshStores()
    const online = stores.online
    const record = teamRecord()
    record.interceptionMode = 'primary'
    record.state = {
      ...record.state,
      team: { turnSeatId: 'axis-hoth' },
    } as unknown as OnlineRoomRecord['state']
    online.setPlayerId('北霍特')
    online.room = record
    online.mySide = 'axis'
    online.seq = record.seq
    localStorage.setItem(
      'smolensk-online-room:TEAM',
      JSON.stringify({ ...record, password: 'pass1234', hostSecret: 'hs', guestSecret: null }),
    )
    stores.workbench.setScenarioId('1')
    stores.setup.$patch({
      applied: true,
      finished: true,
      setupSideCursor: null,
      setupSideConfirmed: { axis: true, soviet: true },
    })
    expect(stores.session.startGame(stores.workbench.seed)).toBe(true)
    // 先把房间推进到 game；`airInteractionFor` 只认房间已落地的 stage。
    await online.publishNow()
    // 14.5 的拦截对象是来袭任务，不是目标格地面单位；目标格在南不影响应答席。
    stores.workbench.airState = {
      step: 'interception',
      side: 'axis',
      phase: 'A',
      kind: 'barrage',
      targetHex: { col: 20, row: 50 },
      finished: false,
    } as unknown as NonNullable<typeof stores.workbench.airState>
    expect(stores.workbench.airState?.step).toBe('interception')

    await online.publishNow()

    const state = online.room?.state
    if (state?.stage !== 'game') throw new Error('expected game state')
    expect(state.team?.interaction?.targetSeatId).toBe('soviet-western')
    expect(state.team?.interaction?.activeSeatId).toBe('soviet-western')
    expect(state.team?.interaction?.step).toBe('ask-primary')
    expect(state.team?.interaction?.participantSeatIds).toEqual(['axis-hoth', 'soviet-western'])
  })

  it('团队房按席位投影阵营、席位与窗口闸门', () => {
    const stores = freshStores()
    const online = stores.online
    online.setPlayerId('南古德')
    online.room = teamRecord('soviet-western')
    online.mySide = 'axis'
    stores.setup.$patch({ applied: true, setupSideCursor: 'axis', setupSideConfirmed: {} })

    expect(online.roomMode).toBe('team-pvp')
    expect(online.isTeamRoom).toBe(true)
    expect(online.teamSeats).toHaveLength(4)
    expect(online.mySeat?.seatId).toBe('axis-guderian')
    expect(online.mySeatId).toBe('axis-guderian')
    expect(online.mySideLabel).toContain('第2装甲集群')
    expect(online.teamWindowSeatId).toBe('soviet-western')
    expect(online.isWindowSeat).toBe(false)
    expect(online.canWrite).toBe(false)
    expect(stores.workbench.teamModeActive).toBe(true)
    expect(stores.workbench.teamMySeatId).toBe('axis-guderian')

    // 窗口交给本席后，同样的盘面才允许写房。
    online.room = teamRecord('axis-guderian')
    expect(online.teamWindowSeatId).toBe('axis-guderian')
    expect(online.isWindowSeat).toBe(true)
    expect(online.canWrite).toBe(true)
    expect(online.isSetupSeat).toBe(true)

    // 交互激活时，主窗口席让位给交互席；非活动席只读。
    online.room = teamRecord('axis-guderian')
    online.room = {
      ...online.room,
      interaction: {
        id: 'i1',
        kind: 'combat',
        initiatorSeatId: 'axis-guderian',
        targetSeatId: 'soviet-western',
        activeSeatId: 'soviet-western',
        step: 'losses',
        participantSeatIds: ['axis-guderian', 'soviet-western'],
      },
    }
    expect(online.teamInteraction?.activeSeatId).toBe('soviet-western')
    expect(online.teamInteraction?.step).toBe('losses')
    expect(online.teamInteraction?.participantSeatIds).toEqual(['axis-guderian', 'soviet-western'])
    expect(online.isInteractionSeat).toBe(false)
    expect(online.isWindowSeat).toBe(false)
    expect(online.canWrite).toBe(false)
  })

  it('团队房无席位或非团队房不启用窗口闸门', () => {
    const stores = freshStores()
    const online = stores.online
    online.room = teamRecord()
    online.mySide = 'axis'
    expect(online.teamWindowSeatId).toBeNull()
    expect(online.isWindowSeat).toBe(true)
    expect(online.mySeat).toBeNull()
  })

  it('团队房保留已结束拦截的 lastInteraction 横幅数据', () => {
    const stores = freshStores()
    const online = stores.online
    const record = teamRecord()
    online.room = {
      ...record,
      state: {
        ...record.state,
        team: {
          lastInteraction: {
            id: 'interception:1',
            kind: 'interception',
            initiatorSeatId: 'axis-hoth',
            targetSeatId: 'soviet-western',
            activeSeatId: 'soviet-western',
            step: 'done',
            participantSeatIds: ['axis-hoth', 'soviet-western', 'soviet-reserve'],
            interceptorSeatId: 'soviet-reserve',
            interceptorUnitId: 'F-2',
          },
        },
      } as unknown as OnlineRoomRecord['state'],
    }
    expect(online.teamInteraction).toBeNull()
    expect(online.teamLastInteraction?.interceptorSeatId).toBe('soviet-reserve')
    expect(online.teamLastInteraction?.interceptorUnitId).toBe('F-2')
  })

  it('观察者按只读外壳投影双方盘面，不占席也不能写房/聊天', () => {
    const stores = freshStores()
    const online = stores.online
    const record = teamRecord('axis-hoth')
    record.observerId = '裁判'
    online.room = record
    online.mySide = 'axis'
    online.isObserver = true
    stores.hotseat.adoptObserverShell()

    expect(online.active).toBe(true)
    expect(online.isObserver).toBe(true)
    expect(online.observerPresent).toBe(true)
    expect(online.observerId).toBe('裁判')
    expect(online.mySeat).toBeNull()
    expect(online.mySideLabel).toBe('观察者 · 只读')
    expect(online.isSetupSeat).toBe(false)
    expect(online.isWindowSeat).toBe(false)
    expect(online.isInteractionSeat).toBe(false)
    expect(online.isReinforcementSeat).toBe(false)
    expect(online.canWrite).toBe(false)
    expect(online.canChat).toBe(false)
    expect(pvpViewerLocked.value).toBe(true)
    // 观察者能看双方内容，但视角锁定已解除，可手动切阵营核对盘面。
    expect(stores.hotseat.mode).toBe('solo')
    expect(stores.hotseat.fogDisabled).toBe(true)
    expect(stores.hotseat.viewerLockedTo).toBeNull()
    expect(stores.hotseat.setViewerSide('soviet')).toBe(true)
    expect(stores.hotseat.viewerSide).toBe('soviet')
  })

  it('团队房聊天表满 40 条后仍按最后一条 ID 追新', async () => {
    const stores = freshStores()
    const online = stores.online
    const record = teamRecord()
    const messages = Array.from({ length: 40 }, (_, index) => ({
      id: `c${String(index)}`,
      seatId: 'axis-hoth' as const,
      playerId: '北霍特',
      text: `第 ${String(index)} 条`,
      at: new Date().toISOString(),
    }))
    record.chat = messages
    online.setPlayerId('北霍特')
    online.room = record
    online.mySide = 'axis'
    online.seq = record.seq
    localStorage.setItem(
      'smolensk-online-room:TEAM',
      JSON.stringify({
        ...record,
        password: 'pass1234',
        hostSecret: 'hs',
        guestSecret: null,
        updatedAt: new Date(Date.now() + 1000).toISOString(),
        chat: [...messages.slice(1), { ...messages[39]!, id: 'c40', text: '第 40 条' }],
      }),
    )

    await online.refreshNow()

    expect(online.chatMessages).toHaveLength(40)
    expect(online.chatMessages[39]?.id).toBe('c40')
    expect(online.chatMessages[39]?.text).toBe('第 40 条')
  })

  it('拦截收束发布时把最后一帧留在 lastInteraction', async () => {
    const stores = freshStores()
    const online = stores.online
    const record = teamRecord('soviet-western')
    record.playerCount = 4
    record.joinable = false
    record.seats = (record.seats ?? []).map((seat) =>
      seat.seatId === 'soviet-reserve' ? { ...seat, playerId: '南预备' } : seat,
    )
    record.state = {
      ...record.state,
      team: {
        setupSeatId: 'soviet-western',
        interaction: {
          id: 'interception:1',
          kind: 'interception',
          initiatorSeatId: 'axis-hoth',
          targetSeatId: 'soviet-western',
          activeSeatId: 'soviet-western',
          step: 'done',
          participantSeatIds: ['axis-hoth', 'soviet-western', 'soviet-reserve'],
          interceptorSeatId: 'soviet-reserve',
          interceptorUnitId: 'F-2',
        },
      },
    } as unknown as OnlineRoomRecord['state']
    online.setPlayerId('北霍特')
    online.room = record
    online.mySide = 'axis'
    online.seq = record.seq
    localStorage.setItem(
      'smolensk-online-room:TEAM',
      JSON.stringify({ ...record, password: 'pass1234', hostSecret: 'hs', guestSecret: null }),
    )
    stores.workbench.setScenarioId('1')
    stores.setup.$patch({
      applied: true,
      finished: true,
      setupSideCursor: null,
      setupSideConfirmed: { axis: true, soviet: true },
    })
    expect(stores.session.startGame(stores.workbench.seed)).toBe(true)

    await online.publishNow()

    const state = online.room?.state
    if (state?.stage !== 'game') throw new Error('expected game state')
    expect(state.team?.interaction).toBeUndefined()
    expect(state.team?.lastInteraction?.interceptorSeatId).toBe('soviet-reserve')
    expect(state.team?.lastInteraction?.interceptorUnitId).toBe('F-2')
  })

  it('窗口落在对方/AI 席时本机只读；写权只含本席（补位席要凭证才生效）', () => {
    const stores = freshStores()
    const online = stores.online
    const record = teamRecord()
    record.seats = [
      { seatId: 'axis-hoth', playerId: '北霍特', side: 'axis', command: 'north' },
      { seatId: 'axis-guderian', playerId: null, side: 'axis', command: 'south' },
      { seatId: 'soviet-western', playerId: '西北方面', side: 'soviet', command: 'north' },
      {
        seatId: 'soviet-reserve',
        playerId: null,
        side: 'soviet',
        command: 'south',
        proxy: true,
        proxyOf: 'soviet-western',
      },
    ]
    online.setPlayerId('西北方面')
    online.room = record
    online.mySide = 'soviet'
    stores.setup.$patch({ applied: true, setupSideCursor: 'soviet', setupSideConfirmed: {} })

    expect(online.mySeatId).toBe('soviet-western')
    // 没有补位席凭证时，兼控席不并入写权（凭证缺失就不该代打）。
    expect(online.proxySeatIds).toEqual([])
    expect(online.aiSeatIds).toEqual([])
    expect(online.writableSeatIds).toEqual(['soviet-western'])

    // 初设席在本席：本人可写。
    expect(online.writeSeatId).toBe('soviet-western')
    expect(online.isSetupSeat).toBe(true)

    // 初设席在对方：本机只读，且不能冒用对方席位写房。
    online.room = {
      ...record,
      state: {
        ...record.state,
        team: { setupSeatId: 'axis-hoth' },
      } as unknown as OnlineRoomRecord['state'],
    }
    expect(online.writeSeatId).toBeNull()
    expect(online.isSetupSeat).toBe(false)
    expect(online.canWrite).toBe(false)

    // 对局窗口落在苏联南席（无凭证的兼控席）：本机同样只读，避免替空席写房。
    online.room = {
      ...record,
      stage: 'game',
      state: {
        ...record.state,
        stage: 'game',
        team: { turnSeatId: 'soviet-reserve', windowIndex: 1, segmentDone: false },
      } as unknown as OnlineRoomRecord['state'],
    }
    expect(online.teamWindowSeatId).toBe('soviet-reserve')
    expect(online.writeSeatId).toBeNull()
    expect(online.isWindowSeat).toBe(false)
    expect(online.canWrite).toBe(false)

    // 对局窗口落在本席：可写。
    online.room = {
      ...record,
      stage: 'game',
      state: {
        ...record.state,
        stage: 'game',
        team: { turnSeatId: 'soviet-western', windowIndex: 1, segmentDone: false },
      } as unknown as OnlineRoomRecord['state'],
    }
    expect(online.writeSeatId).toBe('soviet-western')
    expect(online.isWindowSeat).toBe(true)

    // AI 席接手时的状态投影：窗口 → 增援席 → 交互应答席 依次优先。
    const aiRecord = teamRecord()
    aiRecord.seats = [
      { seatId: 'axis-hoth', playerId: '北霍特', side: 'axis', command: 'north' },
      { seatId: 'axis-guderian', playerId: null, side: 'axis', command: 'south' },
      { seatId: 'soviet-western', playerId: null, side: 'soviet', command: 'north', ai: true },
      { seatId: 'soviet-reserve', playerId: null, side: 'soviet', command: 'south', ai: true },
    ]
    online.setPlayerId('北霍特')
    online.room = aiRecord
    online.mySide = 'axis'
    // 初设游标在 AI 方（此时还没有 `team.setupSeatId`）：按游标阵营北席兜底显示等待。
    expect(online.aiSeatPending).toBe('soviet-western')
    stores.setup.$patch({ setupSideCursor: 'axis' })
    expect(online.aiSeatPending).toBeNull()

    online.room = {
      ...aiRecord,
      stage: 'game',
      state: {
        ...aiRecord.state,
        stage: 'game',
        team: { turnSeatId: 'soviet-western', windowIndex: 1, segmentDone: false },
      } as unknown as OnlineRoomRecord['state'],
    }
    expect(online.aiSeatPending).toBe('soviet-western')

    online.room = {
      ...online.room,
      state: {
        ...online.room.state,
        team: {
          reinforcementSeatId: 'soviet-reserve',
          turnSeatId: null,
          windowIndex: 1,
          segmentDone: false,
        },
      } as unknown as OnlineRoomRecord['state'],
    }
    expect(online.aiSeatPending).toBe('soviet-reserve')

    online.room = {
      ...online.room,
      interaction: {
        id: 'i1',
        kind: 'combat',
        initiatorSeatId: 'axis-hoth',
        targetSeatId: 'soviet-western',
        activeSeatId: 'soviet-western',
        step: 'losses',
        participantSeatIds: ['axis-hoth', 'soviet-western'],
      },
    }
    expect(online.aiSeatPending).toBe('soviet-western')
    // 交互落在真人席时不再显示 AI 状态。
    online.room = {
      ...online.room,
      interaction: {
        id: 'i1',
        kind: 'combat',
        initiatorSeatId: 'axis-hoth',
        targetSeatId: 'soviet-western',
        activeSeatId: 'axis-hoth',
        step: 'losses',
        participantSeatIds: ['axis-hoth', 'soviet-western'],
      },
    }
    expect(online.aiSeatPending).toBeNull()
  })

  it('★ 初设已收束、房主发开局包时写权用本席（此刻房间还停在 setup）', () => {
    const stores = freshStores()
    const online = stores.online
    const record = teamRecord('axis-hoth')
    online.setPlayerId('西北方面')
    online.room = record
    online.mySide = 'soviet'
    localStorage.setItem(
      'smolensk-online-room:TEAM',
      JSON.stringify({ ...record, hostSecret: 'hs', guestSecret: 'gs' }),
    )
    stores.workbench.setScenarioId('1')
    // 房间还停在 setup 且初设窗口记在对面：本机确实不能按窗口写。
    expect(online.teamWindowSeatId).toBe('axis-hoth')
    expect(online.writeSeatId).toBeNull()

    // 本机收束初设并起局：服务端对 setup→game 的房主包走 hostStart 放行，凭证必须用本席。
    stores.setup.$patch({
      applied: true,
      finished: true,
      setupSideConfirmed: { axis: true, soviet: true },
    })
    expect(stores.session.startGame(stores.workbench.seed)).toBe(true)
    expect(online.writeSeatId).toBe('soviet-western')
  })

  it('★ 增援段换环节包带自己的段键（否则服务端按同段越窗退回）', async () => {
    const stores = freshStores()
    const online = stores.online
    const record = teamRecord('soviet-western')
    record.playerCount = 4
    record.joinable = false
    record.seats = (record.seats ?? []).map((seat) =>
      seat.seatId === 'soviet-reserve' ? { ...seat, playerId: '南预备' } : seat,
    )
    record.stage = 'game'
    record.state = {
      ...record.state,
      stage: 'game',
      team: { segmentKey: '1|axis|aircraftRefit', segmentDone: true, turnSeatId: null },
    } as unknown as OnlineRoomRecord['state']
    online.setPlayerId('北霍特')
    online.room = record
    online.mySide = 'axis'
    online.seq = record.seq
    localStorage.setItem(
      'smolensk-online-room:TEAM',
      JSON.stringify({ ...record, password: 'pass1234', hostSecret: 'hs', guestSecret: null }),
    )
    stores.workbench.setScenarioId('1')
    stores.setup.$patch({
      applied: true,
      finished: true,
      setupSideCursor: null,
      setupSideConfirmed: { axis: true, soviet: true },
    })
    expect(stores.session.startGame(stores.workbench.seed)).toBe(true)

    // 本段两个窗口交完 → 本机推进到 B 增援：这一包是“换环节包”，段键必须换新。
    stores.workbench.phase = 'reinforcement'
    expect(stores.workbench.phase).toBe('reinforcement')
    await online.publishNow()

    expect(online.errorLabel).toBeNull()
    const state = online.room?.state
    if (state?.stage !== 'game') throw new Error('expected game state')
    expect(state.team?.segmentKey).toBe('1|axis|reinforcement')
    expect(state.team?.segmentDone).toBe(false)
    expect(state.team?.turnSeatId).toBeNull()
    expect(state.team?.reinforcementSeatId).toBe('axis-hoth')
  })

  it('★ 房主在本机建立 session 后，即使不是初设/首窗席也能发布 game 首包', async () => {
    const stores = freshStores()
    const online = stores.online
    const record = teamRecord('soviet-western')
    record.playerCount = 4
    record.joinable = false
    record.seats = (record.seats ?? []).map((seat) =>
      seat.seatId === 'soviet-reserve' ? { ...seat, playerId: '南预备' } : seat,
    )
    online.setPlayerId('北霍特')
    online.room = record
    online.mySide = 'axis'
    online.seq = record.seq
    // 本机传输会从 localStorage 读房；先落一份与上面公开记录同源的存储行。
    localStorage.setItem(
      'smolensk-online-room:TEAM',
      JSON.stringify({ ...record, password: 'pass1234', hostSecret: 'hs', guestSecret: null }),
    )
    stores.workbench.setScenarioId('1')
    stores.setup.$patch({
      applied: true,
      finished: true,
      setupSideCursor: null,
      setupSideConfirmed: { axis: true, soviet: true },
    })
    expect(stores.session.startGame(stores.workbench.seed)).toBe(true)

    // 房间仍停在 setup，但 session 已建：这是 P1 里会被 `isWindowSeat` 静默拦掉的收束包。
    expect(online.stage).toBe('setup')
    expect(online.isWindowSeat).toBe(false)
    expect(online.host).toBe(true)
    expect(online.mySide).toBe('axis')
    expect(stores.session.session).not.toBeNull()
    await online.publishNow()

    expect(online.errorLabel).toBeNull()
    expect(online.stage).toBe('game')
    const state = online.room?.state
    if (state?.stage !== 'game') throw new Error('expected game state')
    expect(state.team?.turnSeatId).toBe('axis-hoth')
    expect(state.team?.setupSeatId).toBe('soviet-western')
    expect(online.errorLabel).toBeNull()
  })
})
