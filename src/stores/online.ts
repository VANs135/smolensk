import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'

import { DATA_VERSION } from '@/data'
import { allocateBattleLosses } from '@/engine/rules'
import { resolveRoomTransport } from '@/net'
import { hashOnlineState } from '@/net/hash'
import {
  ONLINE_PROTOCOL_VERSION,
  ONLINE_SEATS,
  ONLINE_SEAT_META,
  ONLINE_SIDE_LABEL,
  OnlineError,
  RoomConflictError,
  isOnlineLiveState,
  onlineSeatOfPlayer,
  onlineTeamInteractionOf,
  onlineTeamWindowSeatId,
  otherOnlineSide,
  teamBarrageActiveSeat,
  teamCombatActiveSeat,
  teamCombatRetreatComplete,
  teamFirstWindowCommand,
  teamInterceptionAfterChoice,
  teamInterceptionAfterResponse,
  type OnlineLobbyState,
  type OnlineRoomMode,
  type OnlineRoomRecord,
  type OnlineRoomSummary,
  type OnlineSeatId,
  type OnlineSide,
  type OnlineStage,
  type OnlineState,
  type OnlineTeamInteraction,
  type OnlineTeamInterceptionResponse,
  type OnlineTeamWindowState,
  type OnlineTeamSeat,
} from '@/net/online-types'

import { useGameSessionStore } from './session'
import { useHotseatStore } from './hotseat'
import { useMapViewStore } from './map-view'
import { useSetupStore } from './setup'
import { useWorkbenchStore } from './workbench'
import { applyOnlineState, captureOnlineState } from './online-snapshot'
import { setPvpRetreatLocked, setPvpViewerLocked } from './pvp-gate'

const PLAYER_ID_KEY = 'smolensk-online-player-id'
const HOST_SECRET_PREFIX = 'smolensk-online-host-secret:'
const GUEST_SECRET_PREFIX = 'smolensk-online-guest-secret:'
const TEAM_SEAT_SECRET_PREFIX = 'smolensk-online-team-seat-secret:'
const CURRENT_ROOM_KEY = 'smolensk-online-current-room'
const CURRENT_SEAT_KEY = 'smolensk-online-current-seat'
const ROOM_PASSWORD_PREFIX = 'smolensk-online-room-password:'
const PLAYER_ID_MAX = 16

/** 上次落座的房间摘要；只用于同一标签刷新后自动恢复。 */
interface OnlineResumeInfo {
  code: string
  password: string
  /** team-pvp 上次落座的席；duel 缺省 */
  seatId?: OnlineSeatId
}

function loadRoomPassword(code: string): string | null {
  try {
    const value = globalThis.sessionStorage?.getItem(
      `${ROOM_PASSWORD_PREFIX}${code.trim().toUpperCase()}`,
    )
    return value === undefined || value === null || value === '' ? null : value
  } catch {
    return null
  }
}

function saveRoomPassword(code: string, password: string): void {
  try {
    globalThis.sessionStorage?.setItem(
      `${ROOM_PASSWORD_PREFIX}${code.trim().toUpperCase()}`,
      password,
    )
  } catch {
    // 无 sessionStorage 时只影响刷新后的自动恢复，不阻止本次对局。
  }
}

function clearRoomPassword(code: string): void {
  try {
    globalThis.sessionStorage?.removeItem(`${ROOM_PASSWORD_PREFIX}${code.trim().toUpperCase()}`)
  } catch {
    // 同上
  }
}

function loadSeatSecret(prefix: string, code: string): string | null {
  try {
    const value = globalThis.sessionStorage?.getItem(`${prefix}${code.trim().toUpperCase()}`)
    return value === undefined || value === null || value === '' ? null : value
  } catch {
    return null
  }
}

function saveSeatSecret(prefix: string, code: string, secret: string | null): void {
  try {
    const key = `${prefix}${code.trim().toUpperCase()}`
    if (secret === null) globalThis.sessionStorage?.removeItem(key)
    else globalThis.sessionStorage?.setItem(key, secret)
  } catch {
    // 无 sessionStorage 时座位凭证只在当前页面生命周期内有效。
  }
}

function randomPlayerSuffix(): string {
  try {
    const bytes = new Uint8Array(2)
    globalThis.crypto.getRandomValues(bytes)
    return String((bytes[0]! * 256 + bytes[1]!) % 10000).padStart(4, '0')
  } catch {
    return String(Date.now() % 10000).padStart(4, '0')
  }
}

function loadPlayerId(): string {
  try {
    // 用 sessionStorage 而不是 localStorage：同一浏览器开两个标签测试/本机联机时，
    // 每个标签必须能设成不同的玩家 ID；刷新当前标签仍保留。
    const stored = globalThis.sessionStorage?.getItem(PLAYER_ID_KEY)?.trim() ?? ''
    if (stored !== '') return stored.slice(0, PLAYER_ID_MAX)
  } catch {
    // 存储不可用时退回临时 ID；建房/加入时仍会要求填写。
  }
  return `玩家${randomPlayerSuffix()}`
}

/**
 * 读“上次房间”：
 *   · 房间码与密码放 sessionStorage ⇒ 只恢复当前标签页刷新/重开，不会让新标签自动顶座；
 *   · 还必须有该房间的座位凭证（房主或客人），否则 join 会被服务端拒绝。
 */
function loadResumeInfo(): OnlineResumeInfo | null {
  try {
    const code = globalThis.sessionStorage?.getItem(CURRENT_ROOM_KEY)?.trim().toUpperCase() ?? ''
    if (code === '') return null
    const password = loadRoomPassword(code)
    if (password === null) return null
    const hasSeat =
      loadSeatSecret(HOST_SECRET_PREFIX, code) !== null ||
      loadSeatSecret(GUEST_SECRET_PREFIX, code) !== null ||
      loadSeatSecret(TEAM_SEAT_SECRET_PREFIX, code) !== null
    if (!hasSeat) return null
    const seatRaw = globalThis.sessionStorage?.getItem(CURRENT_SEAT_KEY) ?? ''
    const seatId =
      seatRaw !== '' && (ONLINE_SEATS as readonly string[]).includes(seatRaw)
        ? (seatRaw as OnlineSeatId)
        : undefined
    return { code, password, ...(seatId === undefined ? {} : { seatId }) }
  } catch {
    return null
  }
}

export type OnlineStatus =
  'idle' | 'creating' | 'joining' | 'waiting' | 'synced' | 'offline' | 'error'

/**
 * 双人联机的页面驻留状态
 *
 * ## 边界
 *   · 每个客户端只认一个 `mySide`；`viewerSide` 被 `hotseat.lockViewer` 固定；
 *   · 房间只保存一份完整状态；写入用 `seq` CAS，读用轮询；
 *   · **不做服务端反作弊**（用户 2026-11-27 口径），所以状态对服务端是不透明 JSON，
 *     信任双方不手改。
 *
 * ## 为什么是全量状态而不是存档
 *   存档契约在战斗进行中会拒绝捕获（`assertCompleteSettlement`），而守方的 AR/地形/损失/
 *   撤退必须在自己的设备上完成。全量状态复制把 `combatState` / `combatInputs` 一并带走，
 *   同时保留 `session`（记录轨、日志、RNG）与 `setup`（初设进度）。
 */
export const useOnlineStore = defineStore('online', () => {
  const session = useGameSessionStore()
  const workbench = useWorkbenchStore()
  const setup = useSetupStore()
  const hotseat = useHotseatStore()
  const mapView = useMapViewStore()

  const { transport, endpoint } = resolveRoomTransport()

  const playerId = ref<string>(loadPlayerId())
  /** 上次落座的房间（同一标签刷新后可一键/自动恢复）；离开房间时清空。 */
  const resume = ref<OnlineResumeInfo | null>(loadResumeInfo())
  const rooms = ref<OnlineRoomSummary[]>([])
  const directoryLoading = ref(false)
  const directoryError = ref<string | null>(null)
  const room = ref<OnlineRoomRecord | null>(null)
  const mySide = ref<OnlineSide | null>(null)
  const seq = ref(0)
  const lastHash = ref('')
  const status = ref<OnlineStatus>('idle')
  const error = ref<string | null>(null)
  const notice = ref<string | null>(null)
  const applyingRemote = ref(false)
  /**
   * 离房时要用密码释放座位/关闭房间；只在当前房间生命周期内保留，不持久化、不显示。
   */
  const roomPassword = ref<string | null>(null)
  /** 当前座位的私有重连凭证；只存 sessionStorage 与内存，不进入公开房间摘要。 */
  const hostSecret = ref<string | null>(null)
  const guestSecret = ref<string | null>(null)
  /** `team-pvp` 本席凭证；与 host/guest 凭证互斥。 */
  const teamSeatSecret = ref<string | null>(null)
  /**
   * 初设交棒后的一次性写权
   *
   * 当前布设方点“确认本方布设”时，游标会**在同一动作里**交给对方；等 watcher 触发发布，
   * `setup.setupSideCursor` 已经不是自己了。若只看游标，最后一份“本方已完成”的初设状态
   * 永远写不出去。此标记只允许该方补写一次，成功后清空，避免退到等待方后仍覆盖对方。
   */
  const pendingSetupWriteSide = ref<OnlineSide | null>(null)
  /**
   * 交互应答的本地草稿。
   *
   * 两席各自只持有自己的提名；先把“下一份交互指针”作为草稿带进 `publishNow`，
   * 服务端确认后才由房间回包覆盖。它不改变 `airState`，因此不会在第二席应答前
   * 提前把任务推进到 flak。
   */
  const teamInteractionDraft = ref<OnlineTeamInteraction | null>(null)
  /**
   * 混编守方逐席确认草稿；只覆盖当前战斗步骤，成功后由房间回包接管。
   *
   * 与 `teamInteractionDraft` 分开：确认不改变交互步骤/应答席，只把“这一席已经看过
   * 并接受本方损失/撤退”写进共享状态，待所有拥有席确认后才允许目标主守席提交引擎。
   */
  const combatConfirmationDraft = ref<{
    step: string
    interactionId?: string
    seatIds: OnlineSeatId[]
  } | null>(null)

  /**
   * 混编守方选项草稿：目标主守席先写“损失点数/撤退格数”，再由各拥有席确认。
   * 与确认草稿分开，避免把“点数分配”和“已确认席”混成同一个生命周期。
   */
  const combatOptionDraft = ref<{
    step: string
    interactionId?: string
    lossPoints: number
    retreatHexes: number
  } | null>(null)

  let pollTimer: ReturnType<typeof setTimeout> | null = null
  let publishTimer: ReturnType<typeof setTimeout> | null = null
  let publishing = false
  let pendingPublish = false
  let polling = false
  let attached = false
  let detachWatchers: (() => void)[] = []
  /** 房间生命周期代际：离开/创建/加入后递增，丢弃上一房间的在途回包。 */
  let lifecycleEpoch = 0

  const active = computed<boolean>(() => room.value !== null && mySide.value !== null)
  const roomCode = computed<string | null>(() => room.value?.code ?? null)
  const roomName = computed<string | null>(() => room.value?.name ?? null)
  const roomGuestId = computed<string | null>(() => room.value?.guestId ?? null)
  const guestPresent = computed<boolean>(() => room.value?.guestId !== null)
  const roomPlayerCount = computed<number>(() => room.value?.playerCount ?? 0)
  const roomMode = computed<OnlineRoomMode>(() => room.value?.mode ?? 'duel')
  const isTeamRoom = computed<boolean>(() => roomMode.value === 'team-pvp')
  const teamSeats = computed<readonly OnlineTeamSeat[]>(() => room.value?.seats ?? [])
  /** 同方另一名已落座玩家；没有第二席时返回主席本身。 */
  const otherTeamSeatFor = (seatId: OnlineSeatId): OnlineSeatId => {
    const side = ONLINE_SEAT_META[seatId].side
    const other = teamSeats.value.find(
      (seat) =>
        ONLINE_SEAT_META[seat.seatId].side === side &&
        seat.seatId !== seatId &&
        typeof seat.playerId === 'string',
    )
    return other?.seatId ?? seatId
  }
  const mySeat = computed<OnlineTeamSeat | null>(() =>
    onlineSeatOfPlayer(room.value, playerId.value),
  )
  const mySeatId = computed<OnlineSeatId | null>(() => mySeat.value?.seatId ?? null)

  /** 把团队模式/本席写进工作台；工作台籍此决定 2v2 线、归属与单位写权限。 */
  function syncTeamControl(): void {
    const on = active.value && isTeamRoom.value
    workbench.setTeamModeActive(on)
    workbench.setTeamMySeatId(on ? mySeatId.value : null)
  }
  const teamWindowSeatId = computed<OnlineSeatId | null>(() =>
    onlineTeamWindowSeatId(room.value?.state),
  )
  const teamInteraction = computed(() => onlineTeamInteractionOf(room.value))
  /** 上一次已完成拦截的持久横幅来源；没有活动交互时也保留。 */
  const teamLastInteraction = computed<OnlineTeamInteraction | null>(() => {
    const state = room.value?.state
    if (state === undefined || state === null || !('team' in state)) return null
    return state.team?.lastInteraction ?? null
  })
  const isInteractionSeat = computed<boolean>(() => {
    if (!isTeamRoom.value) return true
    const interaction = teamInteraction.value
    return interaction === null || interaction.activeSeatId === mySeatId.value
  })
  /** 当前战斗步骤已确认的混编守方席；步骤变化时旧确认自动作废。 */
  const teamCombatConfirmedSeatIds = computed<readonly OnlineSeatId[]>(() => {
    const combat = workbench.combatState
    if (combat === null) return []
    const draft = combatConfirmationDraft.value
    if (draft !== null && draft.step === combat.step) return draft.seatIds
    const state = room.value?.state
    const team = state !== undefined && 'team' in state ? state.team : undefined
    if (team?.combatConfirmStep !== combat.step) return []
    return team.combatConfirmedSeatIds ?? []
  })
  /** 目标格守方是否由两个席混编；界面据此锁掉整方改派。 */
  const teamCombatMixedDefender = computed<boolean>(() => {
    const combat = workbench.combatState
    if (!isTeamRoom.value || combat === null) return false
    return combatSeatsForUnits(combat.composition.defenderIds).length > 1
  })
  /**
   * 混编守方选项：目标主守席选出的“损失点数/撤退格数”。
   *
   * 本机草稿优先，其次读房间根；只认当前 `combat.step === 'options'`，
   * 避免上一场/下一步的旧数值把新选项窗顶掉。
   */
  const combatOptionLossPoints = computed<number>(() => {
    const combat = workbench.combatState
    if (!isTeamRoom.value || combat === null || combat.step !== 'options') return 0
    const draft = combatOptionDraft.value
    const interactionId = teamInteraction.value?.id
    if (draft !== null && draft.step === combat.step && draft.interactionId === interactionId)
      return Math.max(0, draft.lossPoints)
    const state = room.value?.state
    const team = state !== undefined && 'team' in state ? state.team : undefined
    if (team?.combatConfirmStep !== combat.step) return 0
    return Math.max(0, team.combatOptionLossPoints ?? 0)
  })
  const combatOptionRetreatHexes = computed<number>(() => {
    const combat = workbench.combatState
    if (!isTeamRoom.value || combat === null || combat.step !== 'options') return 0
    const draft = combatOptionDraft.value
    const interactionId = teamInteraction.value?.id
    if (draft !== null && draft.step === combat.step && draft.interactionId === interactionId)
      return Math.max(0, draft.retreatHexes)
    const state = room.value?.state
    const team = state !== undefined && 'team' in state ? state.team : undefined
    if (team?.combatConfirmStep !== combat.step) return 0
    return Math.max(0, team.combatOptionRetreatHexes ?? 0)
  })
  /** 选项损失按 9.11c 规范分配（AR 先受第一点，之后均匀展开）。 */
  const combatOptionLossAllocation = computed<{ unitId: string; steps: number }[]>(() => {
    const points = combatOptionLossPoints.value
    const combat = workbench.combatState
    if (points <= 0 || combat === null || combat.step !== 'options') return []
    return allocateBattleLosses({
      required: points,
      units: workbench.combatDefenderViews.map((unit) => ({ id: unit.id, steps: unit.steps })),
      ...(combat.ar?.defenderUnitId === undefined ? {} : { arUnitId: combat.ar.defenderUnitId }),
    }).allocation
  })
  /** 选项损失分配里实际会掉军的拥有席；全规范分配为空时没有子窗口。 */
  const combatOptionLossSeatIds = computed<OnlineSeatId[]>(() =>
    combatSeatsForUnits(
      combatOptionLossAllocation.value.filter((item) => item.steps > 0).map((item) => item.unitId),
    ),
  )
  /**
   * 混编守方的逐单位子窗口。
   *
   * 只在强制损失/撤退两步、且当前应答席仍有一个未确认的拥有席时出现；全部确认后
   * 返回 null，界面回到目标主守席的正常“确认损失/确认撤退”入口。
   */
  const teamCombatSubwindow = computed<{
    step: 'losses' | 'options' | 'retreat'
    seatId: OnlineSeatId
    seatLabel: string
    unitIds: string[]
  } | null>(() => {
    const combat = workbench.combatState
    const interaction = teamInteraction.value
    if (
      !isTeamRoom.value ||
      stage.value !== 'game' ||
      combat === null ||
      combat.finished ||
      interaction === null ||
      interaction.kind !== 'combat'
    ) {
      return null
    }
    const step = combat.step
    if (step !== 'losses' && step !== 'options' && step !== 'retreat') return null
    const defenderSeatIds = combatSeatsForUnits(combat.composition.defenderIds)
    if (defenderSeatIds.length <= 1) return null
    const relevantSeatIds =
      step === 'losses'
        ? combatLossSeatIds()
        : step === 'options'
          ? combat.resolution.stage === 'defenderOptions'
            ? combatOptionLossSeatIds.value
            : []
          : mapView.retreatSidePlan?.side === 'defender'
            ? combatRetreatSeatIds()
            : []
    if (relevantSeatIds.length === 0) return null
    const confirmedSeatIds = teamCombatConfirmedSeatIds.value
    const pendingSeatIds = relevantSeatIds.filter((seatId) => !confirmedSeatIds.includes(seatId))
    if (pendingSeatIds.length === 0) return null
    const seatId = interaction.activeSeatId
    if (!pendingSeatIds.includes(seatId)) return null
    const unitIds =
      step === 'losses'
        ? workbench.combatCanonicalLosses
            .filter((item) => item.steps > 0 && workbench.teamUnitSeat(item.unitId) === seatId)
            .map((item) => item.unitId)
        : step === 'options'
          ? combatOptionLossAllocation.value
              .filter((item) => item.steps > 0 && workbench.teamUnitSeat(item.unitId) === seatId)
              .map((item) => item.unitId)
          : (combatDefenderRetreatPlan()?.units ?? [])
              .filter((unit) => workbench.teamUnitSeat(unit.unitId) === seatId)
              .map((unit) => unit.unitId)
    if (unitIds.length === 0) return null
    return {
      step,
      seatId,
      seatLabel: ONLINE_SEAT_META[seatId].label,
      unitIds,
    }
  })
  /** 本席撤退子窗口是否已选齐；非撤退子窗口恒为 true。 */
  const teamCombatOwnRetreatComplete = computed<boolean>(() => {
    const subwindow = teamCombatSubwindow.value
    if (subwindow === null || subwindow.step !== 'retreat') return true
    const plan = combatDefenderRetreatPlan()
    if (plan === null) return true
    return teamCombatRetreatComplete(plan.units, subwindow.unitIds)
  })
  const isSetupSeat = computed<boolean>(() => {
    if (!isTeamRoom.value) return true
    const windowSeatId = teamWindowSeatId.value
    if (windowSeatId !== null) return windowSeatId === mySeatId.value
    /*
     * 团队房的首包还没有 `team.setupSeatId`：按本阵营北席兜底。
     * 不能让南北两席同时拿到初设写权——这会重演“同方两人同时写状态”的旧坑。
     */
    return mySeatId.value !== null && ONLINE_SEAT_META[mySeatId.value].command === 'north'
  })
  const teamSetupReadySides = computed<Partial<Record<OnlineSide, boolean>>>(() => {
    const state = room.value?.state
    return state !== undefined && 'team' in state ? (state.team?.setupReadySides ?? {}) : {}
  })
  const isReinforcementSeat = computed<boolean>(() => {
    if (!isTeamRoom.value) return true
    const state = room.value?.state
    return (
      state !== undefined && 'team' in state && state.team?.reinforcementSeatId === mySeatId.value
    )
  })
  /** 团队房里当前窗口是否属于本席；双人房恒为 true。 */
  const isWindowSeat = computed<boolean>(() => {
    if (!isTeamRoom.value) return true
    const interaction = teamInteraction.value
    if (interaction !== null) return interaction.activeSeatId === mySeatId.value
    const windowSeatId = teamWindowSeatId.value
    return windowSeatId === null || windowSeatId === mySeatId.value
  })
  const roomToken = computed<string | null>(() => room.value?.token ?? null)
  const remote = computed<boolean>(() => transport.kind === 'remote')
  const transportKind = computed<string>(() =>
    transport.kind === 'remote' ? '远程房间' : '本机双标签',
  )
  const mySideLabel = computed<string>(() => {
    if (isTeamRoom.value && mySeat.value !== null) {
      return `${ONLINE_SEAT_META[mySeat.value.seatId].commandLabel} · ${ONLINE_SEAT_META[mySeat.value.seatId].label}`
    }
    return mySide.value === null ? '未落座' : ONLINE_SIDE_LABEL[mySide.value]
  })
  const host = computed<boolean>(() => room.value !== null && room.value.hostId === playerId.value)
  const stage = computed<OnlineStage | null>(() => room.value?.state.stage ?? null)
  const lobbyScenarioId = computed<string | null>(() => room.value?.scenarioId ?? null)

  /**
   * 当前是否轮到本人**操作**
   *
   * 只用现有界面闸门的同源投影：初设看游标；待答问题看 responder；战斗/轰炸看
   * `engagementDecisionRole`（与 `viewerCombatRoles` 同一对攻守角色）；常规环节看
   * `segmentGateQuery.side`。它同时用于界面按钮与发布闸门，但不是规则判据。
   *
   * `lobby` 阶段没有会话，房主负责选剧本；`setup` 阶段双方各自布设本方，游标在谁身上
   * 就只有谁能动——房主不能替客人布设，客人也不能替房主布设。
   */
  const canWrite = computed<boolean>(() => {
    const side = mySide.value
    if (side === null) return false
    if (!isWindowSeat.value) return false
    if (stage.value === 'lobby') return host.value
    if (stage.value === 'setup') return isSetupSeat.value && setup.setupSideCursor === side
    if (!setup.finished) return isSetupSeat.value && setup.setupSideCursor === side
    // 交互席在交互期间拥有写权，不再套主窗口/当前环节阵营判据。
    if (isTeamRoom.value && teamInteraction.value !== null) return true
    if (session.question !== null) return session.question.responder === side
    if (workbench.combatState !== null || workbench.barrageState !== null) {
      return mapView.viewerCombatRoles.includes(workbench.engagementDecisionRole)
    }
    return (workbench.segmentGateQuery.side ?? workbench.activeSide) === side
  })

  /*
   * PVP 零泄露的总闸：把“本机当前能否写盘面”投影成一个全局只读位。
   *
   * 所有地图/操作台入口都只认这一位，不再各自拿 `viewerSide === actingSide` 猜。
   * 切换环节、换席、进入战斗应答、初设交棒都会经由 `canWrite` 重新求值；
   * 离开房间（`active=false`）立即解锁，本机热座/PVE 不受影响。
   */
  watch(
    () => [active.value, canWrite.value] as const,
    ([on, canWriteNow]) => setPvpViewerLocked(on && !canWriteNow),
    { immediate: true, flush: 'sync' },
  )

  /**
   * 当前是否允许把本机状态写进房间
   *
   * 与 `canWrite` 分开的两个例外：
   *   · `lobby` 房主刚进初设时，游标可能停在客人一侧，房主仍须把第一份完整初设发出去；
   *   · 当前方确认后游标已交棒，须补写最后一份“本方完成”的状态（`pendingSetupWriteSide`）。
   * 其余时刻仍只允许当前操作方写，防止挂机方因本地鼠标/浮窗变化覆盖对方正在进行的初设。
   */
  const canPublish = computed<boolean>(() => {
    const side = mySide.value
    if (side === null) return false
    if (stage.value === 'lobby') return host.value
    if (stage.value === 'setup') {
      // 双方确认完毕、房主已在本机建立 session：这一包实际会捕获成 `game`，必须放行。
      // 此时房主可能不是首窗席（例如苏方最后写初设、房主为轴心南席），不能再先套
      // `isWindowSeat`，否则收束包会被静默吞掉。
      if (session.session !== null) return host.value
      if (!isWindowSeat.value) return false
      return setup.setupSideCursor === side || pendingSetupWriteSide.value === side
    }
    return canWrite.value
  })

  const turnLabel = computed<string>(() => {
    if (stage.value === 'setup') {
      if (setup.setupSideCursor === null) {
        return host.value ? '轮到你完成初设' : '等待房主开局'
      }
      return canWrite.value ? '轮到你布设' : '等待对方布设'
    }
    return canWrite.value ? '轮到你操作' : '等待对方操作'
  })

  const statusLabel = computed<string>(() => {
    if (status.value === 'creating') return '正在创建房间…'
    if (status.value === 'joining') return '正在加入房间…'
    if (stage.value === 'lobby') {
      if (mySide.value === null) return '未联机'
      return host.value ? '房间已建立 · 等待进入初设' : '已加入房间 · 等待房主选剧本'
    }
    if (stage.value === 'setup') {
      if (mySide.value === null) return '未联机'
      return `同步初设 · ${turnLabel.value}`
    }
    if (status.value === 'waiting') return '已连接，等待对方落座…'
    if (status.value === 'synced') return `已同步 · ${turnLabel.value}`
    if (status.value === 'offline') return '连接中断，正在重试…'
    if (status.value === 'error') return '联机出错'
    return '未联机'
  })

  const errorLabel = computed<string | null>(() => error.value)

  function fail(cause: unknown, fallback = '联机操作失败'): void {
    const message = cause instanceof Error ? cause.message : fallback
    error.value = message
    status.value = 'error'
  }

  function clearError(): void {
    error.value = null
  }

  function isSameRoom(code: string, epoch: number): boolean {
    return lifecycleEpoch === epoch && room.value !== null && room.value.code === code
  }

  function hasHostSecret(code: string): boolean {
    const normalized = code.trim().toUpperCase()
    if (room.value?.code === normalized && hostSecret.value !== null) return true
    return loadSeatSecret(HOST_SECRET_PREFIX, normalized) !== null
  }

  function hasGuestSecret(code: string): boolean {
    const normalized = code.trim().toUpperCase()
    if (room.value?.code === normalized && guestSecret.value !== null) return true
    return loadSeatSecret(GUEST_SECRET_PREFIX, normalized) !== null
  }

  function hasTeamSeatSecret(code: string): boolean {
    const normalized = code.trim().toUpperCase()
    if (room.value?.code === normalized && teamSeatSecret.value !== null) return true
    return loadSeatSecret(TEAM_SEAT_SECRET_PREFIX, normalized) !== null
  }

  function setSeatSecrets(code: string, host: string | null, guest: string | null): void {
    hostSecret.value = host
    guestSecret.value = guest
    saveSeatSecret(HOST_SECRET_PREFIX, code, host)
    saveSeatSecret(GUEST_SECRET_PREFIX, code, guest)
  }

  function setTeamSeatSecret(code: string, secret: string | null): void {
    teamSeatSecret.value = secret
    saveSeatSecret(TEAM_SEAT_SECRET_PREFIX, code, secret)
  }

  /** 当前团队房的本席凭证；内存没有时从当前标签存储补读。 */
  function currentTeamSeatSecret(code: string): string | null {
    return teamSeatSecret.value ?? loadSeatSecret(TEAM_SEAT_SECRET_PREFIX, code)
  }

  function setPlayerId(value: string): void {
    const next = value.trim().slice(0, PLAYER_ID_MAX)
    playerId.value = next
    try {
      if (next === '') globalThis.sessionStorage?.removeItem(PLAYER_ID_KEY)
      else globalThis.sessionStorage?.setItem(PLAYER_ID_KEY, next)
    } catch {
      // 存储不可用只影响当前标签的预填，不阻止本次对局。
    }
  }

  function rememberResume(code: string, password: string, seatId?: OnlineSeatId): void {
    try {
      globalThis.sessionStorage?.setItem(CURRENT_ROOM_KEY, code)
      if (seatId === undefined) globalThis.sessionStorage?.removeItem(CURRENT_SEAT_KEY)
      else globalThis.sessionStorage?.setItem(CURRENT_SEAT_KEY, seatId)
    } catch {
      // 无 sessionStorage 时只影响刷新恢复。
    }
    saveRoomPassword(code, password)
    resume.value = { code, password, ...(seatId === undefined ? {} : { seatId }) }
  }

  function forgetResume(code?: string): void {
    try {
      const current =
        globalThis.sessionStorage?.getItem(CURRENT_ROOM_KEY)?.trim().toUpperCase() ?? ''
      if (code === undefined || current === code.toUpperCase()) {
        globalThis.sessionStorage?.removeItem(CURRENT_ROOM_KEY)
        globalThis.sessionStorage?.removeItem(CURRENT_SEAT_KEY)
      }
    } catch {
      // 同上
    }
    if (code !== undefined) clearRoomPassword(code)
    resume.value = null
  }

  function discardResume(): void {
    forgetResume(resume.value?.code)
  }

  /**
   * 恢复上次房间：复用大厅 join 流程（密码 + 本机座位凭证）。
   * 失败（房间过期/密码变了/凭证没了）即清掉恢复信息，避免每次刷新都重试。
   */
  async function restoreLastRoom(): Promise<boolean> {
    const info = resume.value
    if (info === null || active.value) return false
    const ok = await joinRoom({
      code: info.code,
      password: info.password,
      playerId: playerId.value,
    })
    if (ok) {
      notice.value = '已恢复上次房间'
      return true
    }
    forgetResume(info.code)
    return false
  }

  async function refreshDirectory(): Promise<void> {
    directoryLoading.value = true
    try {
      rooms.value = await transport.listRooms()
      directoryError.value = null
    } catch (cause) {
      directoryError.value = cause instanceof Error ? cause.message : '无法获取房间列表'
    } finally {
      directoryLoading.value = false
    }
  }

  function schedulePublish(delay = 180): void {
    if (!active.value || applyingRemote.value) return
    if (publishTimer !== null) clearTimeout(publishTimer)
    publishTimer = setTimeout(() => {
      publishTimer = null
      void publishNow()
    }, delay)
  }

  async function acceptLatest(record: OnlineRoomRecord, note?: string): Promise<void> {
    if (room.value === null || record.code !== room.value.code) return
    if (!active.value || record.seq <= seq.value) return
    if (mySide.value === null) return
    // 先记 hash/seq 再改 store：远程 patch 触发的订阅回调之后会看到 hash 相同而跳过回写
    const side = mySide.value
    seq.value = record.seq
    lastHash.value = record.stateHash
    room.value = record
    if (!isOnlineLiveState(record.state)) {
      status.value = 'synced'
      if (note !== undefined) notice.value = note
      error.value = null
      return
    }
    applyingRemote.value = true
    try {
      applyOnlineState({ session, workbench, setup, hotseat }, record.state, side)
      hotseat.lockViewer(side)
      syncTeamControl()
      status.value = 'synced'
      if (note !== undefined) notice.value = note
      error.value = null
    } catch (cause) {
      fail(cause, '房间状态无法应用')
      throw cause
    } finally {
      applyingRemote.value = false
    }
  }

  async function publishNow(): Promise<void> {
    const current = room.value
    const side = mySide.value
    if (current === null || side === null || !canPublish.value) return
    const epoch = lifecycleEpoch
    const finishingSetup = pendingSetupWriteSide.value === side
    if (publishing) {
      pendingPublish = true
      return
    }
    let state: OnlineState
    let hash: string
    try {
      state = captureOnlineState({
        session,
        workbench,
        setup,
        hotseat,
        team: currentTeamWindowState(),
      })
      hash = await hashOnlineState(state)
    } catch (cause) {
      fail(cause, '无法捕获对局状态')
      return
    }
    if (!isSameRoom(current.code, epoch)) return
    if (hash === lastHash.value) {
      teamInteractionDraft.value = null
      combatConfirmationDraft.value = null
      combatOptionDraft.value = null
      if (finishingSetup) pendingSetupWriteSide.value = null
      return
    }
    publishing = true
    try {
      const seatId = mySeatId.value
      const seatSecret =
        isTeamRoom.value && seatId !== null ? currentTeamSeatSecret(current.code) : null
      const record = await transport.writeRoom({
        code: current.code,
        token: current.token,
        expectedSeq: seq.value,
        state,
        stateHash: hash,
        writerSide: side,
        writerSeatId: isTeamRoom.value && seatId !== null ? seatId : undefined,
        seatSecret: seatSecret ?? undefined,
      })
      if (!isSameRoom(current.code, epoch)) return
      room.value = record
      seq.value = record.seq
      lastHash.value = record.stateHash
      status.value = 'synced'
      error.value = null
      teamInteractionDraft.value = null
      combatConfirmationDraft.value = null
      combatOptionDraft.value = null
      if (finishingSetup) pendingSetupWriteSide.value = null
    } catch (cause) {
      if (!isSameRoom(current.code, epoch)) return
      if (cause instanceof RoomConflictError) {
        const latest = cause.latest
        const latestHash = latest.stateHash
        if (latestHash === hash) {
          // 同一份内容被对方先提交：接受序号，不重复落值
          room.value = latest
          seq.value = latest.seq
          lastHash.value = latestHash
          status.value = 'synced'
          teamInteractionDraft.value = null
          combatConfirmationDraft.value = null
          combatOptionDraft.value = null
          if (finishingSetup) pendingSetupWriteSide.value = null
        } else {
          try {
            await acceptLatest(latest, '对方先提交了一步，已同步到最新局面；请重新操作刚才的步骤')
            combatConfirmationDraft.value = null
            combatOptionDraft.value = null
            if (finishingSetup) pendingSetupWriteSide.value = null
          } catch {
            status.value = 'error'
          }
        }
      } else {
        fail(cause, '联机写入失败')
        status.value = 'offline'
      }
    } finally {
      publishing = false
      if (pendingPublish) {
        pendingPublish = false
        schedulePublish()
      }
    }
  }

  async function pollOnce(force = false): Promise<void> {
    const current = room.value
    if (current === null || polling) return
    const epoch = lifecycleEpoch
    polling = true
    try {
      // 带上本机已读游标：房间无变化时服务端回 204（本机通道回 null），不再传整包状态。
      const latest = await transport.readRoom(
        current.code,
        current.token,
        force ? undefined : { seq: seq.value, updatedAt: current.updatedAt },
      )
      if (!isSameRoom(current.code, epoch)) return
      if (latest === null) {
        if (status.value === 'offline') {
          status.value = 'synced'
          error.value = null
        }
        return
      }
      if (latest.seq > seq.value) await acceptLatest(latest)
      else {
        // 加入/离开只改房间元信息，不推进 seq；房主也要在大厅里看到座位变化。
        if (
          latest.guestId !== current.guestId ||
          latest.name !== current.name ||
          latest.joinable !== current.joinable ||
          latest.playerCount !== current.playerCount
        ) {
          room.value = latest
        }
        if (status.value === 'offline') {
          status.value = 'synced'
          error.value = null
        }
      }
    } catch (cause) {
      if (!isSameRoom(current.code, epoch)) return
      if (status.value !== 'error') status.value = 'offline'
      if (cause instanceof OnlineError) error.value = cause.message
    } finally {
      polling = false
    }
  }

  function planPoll(delay: number): void {
    if (!active.value) return
    if (pollTimer !== null) clearTimeout(pollTimer)
    pollTimer = setTimeout(() => {
      pollTimer = null
      void pollOnce().finally(() => planPoll(status.value === 'offline' ? 3000 : 900))
    }, delay)
  }

  function attachWatchers(): void {
    if (attached) return
    attached = true
    const workbenchStop = workbench.$subscribe(() => schedulePublish(), {
      detached: true,
      deep: true,
    })
    const sessionStop = session.$subscribe(() => schedulePublish(), { detached: true, deep: true })
    const setupStop = setup.$subscribe(() => schedulePublish(), { detached: true, deep: true })
    detachWatchers = [workbenchStop, sessionStop, setupStop]
  }

  function start(): void {
    attachWatchers()
    planPoll(500)
  }

  /**
   * 在大厅建房
   *
   * 房主先在开始台设置显示 ID、房间名、房间密码与阵营，再选剧本。此时**不复制本机任何
   * 盘面/会话**，房间先是 `lobby`；房主随后去选剧本、完成初设，开局时再由 watcher 把
   * 完整 `game` 状态写进同一间房。大厅列表只暴露房名/房主/人数，密码只私下发给对手。
   */
  async function createRoom(input: {
    name: string
    password: string
    side: OnlineSide
    playerId?: string
    mode?: OnlineRoomMode
    hostSeatId?: OnlineSeatId
  }): Promise<boolean> {
    clearError()
    notice.value = null
    status.value = 'creating'
    const name = input.name.trim()
    const password = input.password.trim()
    const id = (input.playerId ?? playerId.value).trim()
    if (name === '' || name.length > 24) {
      fail(new OnlineError('invalidInput', '房间名需为 1–24 个字符'), '创建房间失败')
      return false
    }
    if (password.length < 4 || password.length > 64) {
      fail(new OnlineError('invalidInput', '房间密码需为 4–64 个字符'), '创建房间失败')
      return false
    }
    if (id === '' || id.length > PLAYER_ID_MAX) {
      fail(new OnlineError('invalidInput', '请先填写 1–16 个字符的玩家 ID'), '创建房间失败')
      return false
    }
    const mode: OnlineRoomMode = input.mode ?? 'duel'
    if (mode === 'team-pvp') {
      if (!remote.value) {
        fail(
          new OnlineError('transportUnavailable', '2v2 团队房需要远程中继，本机双标签通道不支持'),
          '创建房间失败',
        )
        return false
      }
      if (
        input.hostSeatId === undefined ||
        ONLINE_SEAT_META[input.hostSeatId].side !== input.side
      ) {
        fail(new OnlineError('invalidInput', '请选择与房主阵营一致的席位'), '创建房间失败')
        return false
      }
    }
    setPlayerId(id)
    lifecycleEpoch += 1
    pendingPublish = false
    try {
      const state: OnlineLobbyState = {
        stage: 'lobby',
        protocol: ONLINE_PROTOCOL_VERSION,
        dataVersion: DATA_VERSION,
        scenarioId: null,
      }
      const hash = await hashOnlineState(state)
      const record = await transport.createRoom({
        name,
        password,
        hostId: id,
        scenarioId: null,
        hostSide: input.side,
        mode,
        hostSeatId: mode === 'team-pvp' ? input.hostSeatId : undefined,
        state,
        stateHash: hash,
      })
      if (mode === 'team-pvp') {
        if (typeof record.seatSecret !== 'string' || record.seatSecret === '') {
          throw new OnlineError('badSeatClaim', '房间创建响应缺少席位凭证，请重新建房')
        }
        setTeamSeatSecret(record.code, record.seatSecret)
        setSeatSecrets(record.code, null, null)
      } else {
        if (typeof record.hostSecret !== 'string' || record.hostSecret === '') {
          throw new OnlineError('badHostClaim', '房间创建响应缺少房主凭证，请重新建房')
        }
        setSeatSecrets(record.code, record.hostSecret, null)
      }
      room.value = record
      mySide.value = input.side
      roomPassword.value = password
      rememberResume(record.code, password, mode === 'team-pvp' ? record.seatId : undefined)
      seq.value = record.seq
      lastHash.value = hash
      pendingSetupWriteSide.value = null
      status.value = 'synced'
      start()
      return true
    } catch (cause) {
      fail(cause, '创建房间失败')
      return false
    }
  }

  async function joinRoom(input: {
    code: string
    password: string
    playerId?: string
    seatId?: OnlineSeatId
  }): Promise<boolean> {
    clearError()
    notice.value = null
    status.value = 'joining'
    const code = input.code.trim().toUpperCase()
    const password = input.password.trim()
    const id = (input.playerId ?? playerId.value).trim()
    if (password === '') {
      fail(new OnlineError('badPassword', '请输入房间密码'), '加入房间失败')
      return false
    }
    if (id === '') {
      fail(new OnlineError('invalidInput', '请先填写你的玩家 ID'), '加入房间失败')
      return false
    }
    setPlayerId(id)
    lifecycleEpoch += 1
    pendingPublish = false
    try {
      const requestedSeat =
        input.seatId ?? (resume.value?.code === code ? resume.value.seatId : undefined)
      const record = await transport.joinRoom({
        code,
        password,
        playerId: id,
        hostSecret: loadSeatSecret(HOST_SECRET_PREFIX, code) ?? undefined,
        guestSecret: loadSeatSecret(GUEST_SECRET_PREFIX, code) ?? undefined,
        seatId: requestedSeat,
        seatSecret:
          loadSeatSecret(TEAM_SEAT_SECRET_PREFIX, code) ??
          (room.value?.code === code ? teamSeatSecret.value : null) ??
          undefined,
      })
      const teamSeat = onlineSeatOfPlayer(record, id)
      if (record.mode === 'team-pvp') {
        if (teamSeat === null) {
          throw new OnlineError('badSeatClaim', '房间响应没有你的席位，请重新选席加入')
        }
        if (typeof record.seatSecret !== 'string' || record.seatSecret === '') {
          throw new OnlineError('badSeatClaim', '房间响应缺少席位凭证，请重新选席加入')
        }
        setTeamSeatSecret(record.code, record.seatSecret)
        setSeatSecrets(record.code, null, null)
      } else {
        const isHost = record.hostId === id
        if (isHost) {
          if (typeof record.hostSecret !== 'string' || record.hostSecret === '') {
            throw new OnlineError('badHostClaim', '房间响应缺少房主凭证，请重新建房')
          }
          setSeatSecrets(record.code, record.hostSecret, null)
        } else {
          if (typeof record.guestSecret !== 'string' || record.guestSecret === '') {
            throw new OnlineError('badGuestClaim', '房间响应缺少客人凭证，请重新加入')
          }
          setSeatSecrets(record.code, null, record.guestSecret)
        }
      }
      rememberResume(record.code, password, teamSeat?.seatId)
      // 团队房按席位阵营；双人房按房主/客人凭证。
      const side =
        teamSeat?.side ??
        (record.hostId === id ? record.hostSide : otherOnlineSide(record.hostSide))
      room.value = record
      mySide.value = side
      roomPassword.value = password
      seq.value = record.seq
      lastHash.value = record.stateHash
      pendingSetupWriteSide.value = null
      if (!isOnlineLiveState(record.state)) {
        // lobby 阶段不碰本机盘面：对方还没进入初设/开局，加入只是占座等待。
        status.value = 'synced'
      } else {
        hotseat.adoptOnlineShell(side)
        applyingRemote.value = true
        try {
          applyOnlineState({ session, workbench, setup, hotseat }, record.state, side)
          hotseat.lockViewer(side)
        } finally {
          applyingRemote.value = false
        }
        status.value = 'synced'
      }
      start()
      return true
    } catch (cause) {
      fail(cause, '加入房间失败')
      return false
    }
  }

  /**
   * 把本机组织方式重新收成联机外壳；开始台建房/换到选剧本页后调用。
   *
   * 初设阶段也锁在本人阵营：双方各自布设本方，不能靠切换视角替对方落子。
   */
  function reassertShell(): void {
    const side = mySide.value
    if (side === null) return
    hotseat.adoptOnlineShell(side)
  }

  /**
   * 战斗 9.2 的当前应答方：发起席、目标主守席，或混编守方的逐单位确认席。
   *
   * `teamCombatActiveSeat` 是纯投影；本函数只补当前战斗的拥有席/确认上下文。
   */
  function combatActiveSeat(
    combat: NonNullable<typeof workbench.combatState>,
    initiator: OnlineSeatId,
    target: OnlineSeatId,
    confirmedSeatIds: readonly OnlineSeatId[],
  ): OnlineSeatId {
    return teamCombatActiveSeat(combat, initiator, target, {
      defenderSeatIds: combatSeatsForUnits(combat.composition.defenderIds),
      lossSeatIds: combatLossSeatIds(),
      optionLossSeatIds: combatOptionLossSeatIds.value,
      retreatSeatIds: combatRetreatSeatIds(),
      confirmedSeatIds,
      retreatSide: mapView.retreatSidePlan?.side ?? null,
    })
  }

  /** 战斗单位的归属席；读档缺归属时略过，不把空席写进参与者。 */
  function combatSeatsForUnits(unitIds: readonly string[]): OnlineSeatId[] {
    const seats = new Set<OnlineSeatId>()
    for (const unitId of unitIds) {
      const seat = workbench.teamUnitSeat(unitId)
      if (seat !== null) seats.add(seat)
    }
    return [...seats]
  }

  /** 规范分配里确实要承受至少 1 点损失的单位所属席。 */
  function combatLossSeatIds(): OnlineSeatId[] {
    return combatSeatsForUnits(
      workbench.combatCanonicalLosses.filter((item) => item.steps > 0).map((item) => item.unitId),
    )
  }

  /** 守方撤退计划；没有计划或尚未进入守方撤退时返回 null。 */
  function combatDefenderRetreatPlan() {
    return workbench.combatRetreatPlans.find((plan) => plan.side === 'defender') ?? null
  }

  /** 守方撤退计划里需要选落点的单位所属席。 */
  function combatRetreatSeatIds(): OnlineSeatId[] {
    const plan = combatDefenderRetreatPlan()
    return plan === null ? [] : combatSeatsForUnits(plan.units.map((unit) => unit.unitId))
  }

  /**
   * 2v2 战斗交互指针：战斗一开始就固定目标主守席，之后只按 9.2 步骤切换当前应答席。
   *
   * 只由本机当前战斗状态投影；`battleTarget` 不同步，故目标格取同步后的
   * `combatState.composition.defendingHex`，两边算出同一个主守席。
   */
  function combatInteractionFor(
    existing: OnlineTeamWindowState,
    confirmedSeatIds: readonly OnlineSeatId[],
  ): OnlineTeamInteraction | undefined {
    const combat = workbench.combatState
    if (stage.value !== 'game' || combat === null || combat.finished) {
      return existing.interaction?.kind === 'combat' ? undefined : existing.interaction
    }
    if (existing.interaction !== undefined && existing.interaction.kind !== 'combat') {
      return existing.interaction
    }
    const initiator = existing.interaction?.initiatorSeatId ?? existing.turnSeatId ?? null
    if (initiator === null) return undefined
    const target =
      existing.interaction?.targetSeatId ??
      workbench.teamTargetSeatOf(combat.composition.defendingHex, workbench.combatDefenderSide)
        ?.seatId ??
      null
    if (target === null) return undefined
    const attackerSeatIds = combatSeatsForUnits(combat.composition.attackerIds)
    const defenderSeatIds = combatSeatsForUnits(combat.composition.defenderIds)
    const participants = [
      ...new Set<OnlineSeatId>([initiator, target, ...attackerSeatIds, ...defenderSeatIds]),
    ]
    return {
      id:
        existing.interaction?.id ??
        `combat:${workbench.turn}:${workbench.phase}:${combat.composition.defendingHex.col}.${combat.composition.defendingHex.row}`,
      kind: 'combat',
      initiatorSeatId: initiator,
      targetSeatId: target,
      activeSeatId: combatActiveSeat(combat, initiator, target, confirmedSeatIds),
      step: combat.step,
      participantSeatIds: participants,
      ...(attackerSeatIds.length === 0 ? {} : { attackerSeatIds }),
    }
  }

  /**
   * 2v2 当前窗口指针
   *
   * 初设：本方由北席包办（后续 M3 允许房主改角色席）；开局：B 段由增援席，
   * 其他环节按 A/C/E/G 北、D/F 南起手，同一阵营每过一个玩家回合反向；再由
   * `window/advance` 交同方另一席。`segmentKey` 变化时重置，同一环节的第二次写入
   * 保留服务端已交棒的指针。
   */
  function currentTeamWindowState(): OnlineTeamWindowState | undefined {
    if (!isTeamRoom.value) return undefined
    const state = room.value?.state
    const stored = state !== undefined && 'team' in state ? (state.team ?? {}) : {}
    const existing =
      teamInteractionDraft.value === null
        ? stored
        : { ...stored, interaction: teamInteractionDraft.value }
    const combat = workbench.combatState
    const confirmationDraft = combatConfirmationDraft.value
    const currentInteractionId = teamInteractionDraft.value?.id ?? existing.interaction?.id
    const confirmedSeatIds: readonly OnlineSeatId[] =
      combat === null
        ? []
        : confirmationDraft !== null &&
            confirmationDraft.step === combat.step &&
            confirmationDraft.interactionId === currentInteractionId
          ? confirmationDraft.seatIds
          : stored.combatConfirmStep === combat.step
            ? (stored.combatConfirmedSeatIds ?? [])
            : []
    const seats = room.value?.seats ?? []
    const occupiedSeatIds = new Set(
      seats.filter((seat) => typeof seat.playerId === 'string').map((seat) => seat.seatId),
    )
    /**
     * 空席不能承接初设/增援/首窗：优先取本阵营的指定方向席，该席空缺时退回
     * 同阵营另一名已落座玩家。房间还没有席位投影时（纯离线/旧记录）沿用静态映射。
     */
    const seatOf = (side: OnlineSide, command: 'north' | 'south'): OnlineSeatId => {
      const preferred =
        ONLINE_SEATS.find(
          (seatId) =>
            ONLINE_SEAT_META[seatId].side === side && ONLINE_SEAT_META[seatId].command === command,
        ) ?? (side === 'axis' ? 'axis-hoth' : 'soviet-western')
      if (seats.length === 0 || occupiedSeatIds.has(preferred)) return preferred
      const other = ONLINE_SEATS.find(
        (seatId) =>
          ONLINE_SEAT_META[seatId].side === side && ONLINE_SEAT_META[seatId].command !== command,
      )
      return other !== undefined && occupiedSeatIds.has(other) ? other : preferred
    }
    // 服务端房主迁移/占位补席可能把初设席改到南席；只要该席仍有玩家就沿用，
    // 避免客户端每包都按“北席优先”把服务端的显式选择改回去。
    const explicitSetupSeatId =
      existing.setupSeatId !== undefined &&
      ONLINE_SEAT_META[existing.setupSeatId]?.side ===
        (setup.setupSideCursor ?? mySide.value ?? 'axis') &&
      (seats.length === 0 || occupiedSeatIds.has(existing.setupSeatId))
        ? existing.setupSeatId
        : undefined
    /** 同阵营另一名已落座席；没有第二席时返回主席本身，交互按单席收束。 */
    const otherOccupiedSeat = (seatId: OnlineSeatId): OnlineSeatId => {
      const side = ONLINE_SEAT_META[seatId].side
      return (
        ONLINE_SEATS.find(
          (candidate) =>
            ONLINE_SEAT_META[candidate].side === side &&
            candidate !== seatId &&
            occupiedSeatIds.has(candidate),
        ) ?? seatId
      )
    }
    /**
     * 防空拦截交互：目标主守席先问，随后同方另一席再问；两席都接受才让目标席
     * 在两项提名里二选一，实际仍只升空 1 架。
     *
     * 目标格无地面单位时 `teamTargetSeatOf` 按本地段主方席回退；若该席空缺，
     * 再退回同方另一名已落座席，避免把询问交给空席。
     */
    const airInteractionFor = (state: OnlineTeamWindowState): OnlineTeamInteraction | undefined => {
      const air = workbench.airState
      if (
        stage.value !== 'game' ||
        air === null ||
        air.finished === true ||
        air.step !== 'interception'
      ) {
        return state.interaction?.kind === 'interception' ? undefined : state.interaction
      }
      if (state.interaction !== undefined && state.interaction.kind !== 'interception') {
        return state.interaction
      }
      const initiator = state.interaction?.initiatorSeatId ?? state.turnSeatId ?? null
      if (initiator === null) return undefined
      const targetSide = otherOnlineSide(air.side)
      const preferredTarget =
        state.interaction?.targetSeatId ??
        workbench.teamTargetSeatOf(air.targetHex, targetSide)?.seatId ??
        null
      if (preferredTarget === null) return undefined
      const target = seatOf(targetSide, ONLINE_SEAT_META[preferredTarget].command)
      const secondary = otherOccupiedSeat(target)
      const step = state.interaction?.step ?? 'ask-primary'
      const activeSeatId =
        step === 'ask-secondary' ? secondary : step === 'ask-primary' ? target : target
      return {
        ...state.interaction,
        id:
          state.interaction?.id ??
          `interception:${workbench.turn}:${workbench.phase}:${air.kind}:${air.targetHex.col}.${air.targetHex.row}`,
        kind: 'interception',
        initiatorSeatId: initiator,
        targetSeatId: target,
        activeSeatId,
        step,
        participantSeatIds: [...new Set<OnlineSeatId>([initiator, target, secondary])],
      }
    }

    /**
     * 轰炸交互：10.0a 的横移/结果由目标玩家作答，宣布、付补给、掷骰由发起席操作。
     *
     * 目标格里的混编守方全部进 `participantSeatIds`；10.0a 不做逐单位拥有席拆分，
     * 目标格内单位更多的玩家统一分配全部战果，只有数量相同才由主位席分配。
     */
    const barrageInteractionFor = (
      state: OnlineTeamWindowState,
    ): OnlineTeamInteraction | undefined => {
      const barrage = workbench.barrageState
      if (stage.value !== 'game' || barrage === null || barrage.finished === true) {
        return state.interaction?.kind === 'barrage' ? undefined : state.interaction
      }
      if (state.interaction !== undefined && state.interaction.kind !== 'barrage') {
        return state.interaction
      }
      const initiator = state.interaction?.initiatorSeatId ?? state.turnSeatId ?? null
      if (initiator === null) return undefined
      const targetSide = otherOnlineSide(barrage.side ?? workbench.activeSide)
      const preferredTarget =
        state.interaction?.targetSeatId ??
        workbench.teamTargetSeatOf(barrage.targetHex, targetSide)?.seatId ??
        null
      if (preferredTarget === null) return undefined
      const target = seatOf(targetSide, ONLINE_SEAT_META[preferredTarget].command)
      const firingSeatIds = combatSeatsForUnits(barrage.units.map((unit) => unit.unitId))
      const targetSeatIds = combatSeatsForUnits(
        workbench.units
          .filter(
            (unit) =>
              unit.hex.col === barrage.targetHex.col && unit.hex.row === barrage.targetHex.row,
          )
          .map((unit) => unit.instanceId),
      )
      return {
        ...state.interaction,
        id:
          state.interaction?.id ??
          `barrage:${workbench.turn}:${workbench.phase}:${barrage.kind}:${barrage.targetHex.col}.${barrage.targetHex.row}`,
        kind: 'barrage',
        initiatorSeatId: initiator,
        targetSeatId: target,
        activeSeatId: teamBarrageActiveSeat(barrage.step, initiator, target),
        step: barrage.step,
        participantSeatIds: [
          ...new Set<OnlineSeatId>([initiator, target, ...firingSeatIds, ...targetSeatIds]),
        ],
      }
    }

    const effectiveStage = session.session !== null ? 'game' : stage.value
    if (effectiveStage === 'setup') {
      const side = setup.setupSideCursor ?? mySide.value ?? 'axis'
      return {
        ...existing,
        combatConfirmStep: undefined,
        combatConfirmedSeatIds: [],
        combatOptionLossPoints: undefined,
        combatOptionRetreatHexes: undefined,
        setupSeatId: explicitSetupSeatId ?? seatOf(side, 'north'),
      }
    }
    if (effectiveStage !== 'game') return undefined
    const airInterceptionStep =
      workbench.airState !== null &&
      workbench.airState.finished !== true &&
      workbench.airState.step === 'interception'
    const barrageStep =
      workbench.barrageState !== null &&
      workbench.barrageState.finished !== true &&
      workbench.barrageState.step !== 'done'
    const interaction =
      existing.interaction?.kind === 'interception' || airInterceptionStep
        ? airInteractionFor(existing)
        : existing.interaction?.kind === 'barrage' || barrageStep
          ? barrageInteractionFor(existing)
          : combatInteractionFor(existing, confirmedSeatIds)
    /**
     * 逐席确认只对当前战斗步骤有效；交互消失或步骤切换时显式清空，
     * 避免房间根上的旧数组在下一场/下一步被当成“已确认”。
     */
    const optionDraft = combatOptionDraft.value
    const optionDraftValid =
      optionDraft !== null &&
      optionDraft.step === combat?.step &&
      optionDraft.interactionId === interaction?.id
    const combatConfirmState =
      interaction?.kind === 'combat' && combat !== null
        ? {
            combatConfirmStep: combat.step,
            combatConfirmedSeatIds: confirmedSeatIds.filter(
              (seatId) =>
                interaction.participantSeatIds === undefined ||
                interaction.participantSeatIds.includes(seatId),
            ),
            combatOptionLossPoints:
              combat.step === 'options' && optionDraftValid
                ? optionDraft.lossPoints
                : combat.step === 'options'
                  ? stored.combatOptionLossPoints
                  : undefined,
            combatOptionRetreatHexes:
              combat.step === 'options' && optionDraftValid
                ? optionDraft.retreatHexes
                : combat.step === 'options'
                  ? stored.combatOptionRetreatHexes
                  : undefined,
          }
        : {
            combatConfirmStep: undefined,
            combatConfirmedSeatIds: [],
            combatOptionLossPoints: undefined,
            combatOptionRetreatHexes: undefined,
          }
    /** 拦截刚收束时把最后一帧留在 `lastInteraction`，房间栏据此续显实际拦截席。 */
    const endedInterception =
      existing.interaction?.kind === 'interception' && interaction === undefined
        ? existing.interaction
        : undefined
    const carriedLastInteraction =
      endedInterception === undefined ? {} : { lastInteraction: endedInterception }
    const side = workbench.segmentGateQuery.side ?? workbench.activeSide
    if (workbench.phase === 'reinforcement') {
      return {
        ...existing,
        interaction,
        ...combatConfirmState,
        ...carriedLastInteraction,
        reinforcementSeatId: seatOf(side, 'north'),
        turnSeatId: null,
        windowIndex: 1,
        segmentDone: false,
      }
    }
    const segmentKey = `${workbench.turn}|${side}|${workbench.phase}`
    if (existing.segmentKey === segmentKey) {
      return {
        ...existing,
        interaction,
        ...combatConfirmState,
        ...carriedLastInteraction,
        reinforcementSeatId: undefined,
      }
    }
    const firstWindow = teamFirstWindowCommand({
      side,
      phase: workbench.phase,
      turn: workbench.turn,
    })
    return {
      ...existing,
      interaction,
      ...combatConfirmState,
      ...carriedLastInteraction,
      reinforcementSeatId: undefined,
      turnSeatId: seatOf(side, firstWindow),
      windowIndex: 1,
      segmentDone: false,
      segmentKey,
    }
  }

  /** 手动刷新（设置面板「立即同步」）；不改变本地方向，强制读一次完整房间。 */
  async function refreshNow(): Promise<void> {
    await pollOnce(true)
  }

  /**
   * 团队房端点共用收包：服务端只改 `team` 指针，本地盘面不重放；
   * 回包仍按生命周期代际校验，避免离开/换房后的旧响应覆盖新房间。
   */
  async function applyTeamAction(
    action: (
      code: string,
      token: string,
      seatId: OnlineSeatId,
      secret: string,
    ) => Promise<OnlineRoomRecord>,
  ): Promise<boolean> {
    clearError()
    const current = room.value
    const token = roomToken.value
    const seatId = mySeatId.value
    const secret = current === null ? null : currentTeamSeatSecret(current.code)
    if (
      !isTeamRoom.value ||
      current === null ||
      token === null ||
      seatId === null ||
      secret === null
    ) {
      fail(new OnlineError('badSeatClaim', '当前席位没有团队房凭证'), '团队房操作失败')
      return false
    }
    const epoch = lifecycleEpoch
    try {
      const record = await action(current.code, token, seatId, secret)
      if (!isSameRoom(record.code, epoch)) return false
      room.value = record
      seq.value = record.seq
      lastHash.value = record.stateHash
      status.value = 'synced'
      return true
    } catch (cause) {
      fail(cause, '团队房操作失败')
      return false
    }
  }

  function advanceTeamWindow(): Promise<boolean> {
    return applyTeamAction((code, token, seatId, secret) =>
      transport.advanceWindow(code, token, seatId, secret),
    )
  }

  function completeTeamReinforcement(): Promise<boolean> {
    return applyTeamAction((code, token, seatId, secret) =>
      transport.completeReinforcement(code, token, seatId, secret),
    )
  }

  function failTeamInteraction(message: string): false {
    error.value = message
    status.value = 'error'
    return false
  }

  /** 把一份待写的交互指针放进 `publishNow` 的捕获；服务端确认后由回包覆盖。 */
  async function publishTeamInteraction(next: OnlineTeamInteraction): Promise<boolean> {
    if (!canPublish.value) return failTeamInteraction('当前席位没有交互写权')
    clearError()
    teamInteractionDraft.value = next
    await publishNow()
    // 本地传输会立即用回包覆盖草稿；远程写入失败时草稿保留，供玩家重试。
    return error.value === null
  }

  /**
   * 混编守方逐席确认：只写“本席已看过本方损失/撤退”，不提前调用引擎。
   *
   * 所有拥有席都确认后，`teamCombatActiveSeat` 会把应答席切回目标主守席；
   * 由目标席点正常的“确认强制损失/确认撤退”做最后一次整方提交。
   */
  async function confirmTeamCombatSubwindow(): Promise<boolean> {
    const interaction = teamInteraction.value
    const combat = workbench.combatState
    const seatId = mySeatId.value
    if (
      !isTeamRoom.value ||
      interaction === null ||
      interaction.kind !== 'combat' ||
      combat === null ||
      seatId === null ||
      !isInteractionSeat.value ||
      interaction.activeSeatId !== seatId
    ) {
      return false
    }
    const subwindow = teamCombatSubwindow.value
    if (subwindow === null || subwindow.seatId !== seatId) return false
    if (subwindow.step === 'retreat' && !teamCombatOwnRetreatComplete.value) {
      return failTeamInteraction('本席撤退落点尚未选齐')
    }
    const confirmed = teamCombatConfirmedSeatIds.value
    if (confirmed.includes(seatId)) return true
    combatConfirmationDraft.value = {
      step: combat.step,
      interactionId: interaction.id,
      seatIds: [...confirmed, seatId],
    }
    clearError()
    await publishNow()
    return error.value === null
  }

  /**
   * 混编守方选项：目标主守席先选“损失点数/撤退格数”。损失点数只记总数，
   * 不在这里指定单位——具体单位由拥有席在子窗口里按规范分配确认。
   */
  function adjustTeamCombatOptionLossPoint(delta: number): boolean {
    const combat = workbench.combatState
    if (
      !isTeamRoom.value ||
      combat === null ||
      combat.step !== 'options' ||
      combat.resolution.stage !== 'defenderOptions' ||
      !teamCombatMixedDefender.value ||
      combatOptionLossPoints.value > 0
    ) {
      return false
    }
    if (delta > 0 && workbench.optionDraftRemaining <= 0) return false
    const capacity = workbench.combatDefenderViews.reduce(
      (sum, unit) => sum + Math.max(0, unit.steps),
      0,
    )
    if (delta > 0 && workbench.combatInputs.optionLossPoints >= capacity) return false
    workbench.combatInputs.optionLossPoints = Math.max(
      0,
      workbench.combatInputs.optionLossPoints + Math.trunc(delta),
    )
    return true
  }

  /** 目标主守席把选项损失点数交给各拥有席；确认完再回来做最终提交。 */
  async function confirmTeamCombatOptionMix(): Promise<boolean> {
    const interaction = teamInteraction.value
    const combat = workbench.combatState
    const seatId = mySeatId.value
    if (
      !isTeamRoom.value ||
      interaction === null ||
      interaction.kind !== 'combat' ||
      combat === null ||
      seatId === null ||
      interaction.activeSeatId !== seatId ||
      interaction.targetSeatId !== seatId ||
      combat.step !== 'options' ||
      combat.resolution.stage !== 'defenderOptions' ||
      !teamCombatMixedDefender.value ||
      combatOptionLossPoints.value > 0 ||
      workbench.combatInputs.optionLossPoints <= 0 ||
      workbench.optionDraftRemaining > 0 ||
      workbench.combatInputs.ignoreOptions
    ) {
      return false
    }
    combatOptionDraft.value = {
      step: combat.step,
      interactionId: interaction.id,
      lossPoints: workbench.combatInputs.optionLossPoints,
      retreatHexes: workbench.combatInputs.optionRetreatHexes,
    }
    combatConfirmationDraft.value = {
      step: combat.step,
      interactionId: interaction.id,
      seatIds: [],
    }
    clearError()
    await publishNow()
    return error.value === null
  }

  /**
   * 目标主守席最终提交选项：套用各席已确认的规范损失分配，再调用引擎。
   *
   * 这一步只发生在所有选项损失拥有席都确认之后；没有损失点数的普通选项
   * 仍走原来的 `confirmCombatOptions`。
   */
  async function confirmTeamCombatOptionFinal(): Promise<boolean> {
    const interaction = teamInteraction.value
    const combat = workbench.combatState
    const seatId = mySeatId.value
    if (
      !isTeamRoom.value ||
      interaction === null ||
      interaction.kind !== 'combat' ||
      combat === null ||
      seatId === null ||
      interaction.activeSeatId !== seatId ||
      interaction.targetSeatId !== seatId ||
      combat.step !== 'options' ||
      combat.resolution.stage !== 'defenderOptions' ||
      !teamCombatMixedDefender.value
    ) {
      return false
    }
    const optionSeats = combatOptionLossSeatIds.value
    const confirmed = teamCombatConfirmedSeatIds.value
    if (optionSeats.some((optionSeatId) => !confirmed.includes(optionSeatId))) {
      return failTeamInteraction('各拥有席尚未确认选项损失')
    }
    const lossPoints = combatOptionLossPoints.value
    if (lossPoints > 0) {
      workbench.combatInputs.optionLossPoints = lossPoints
      workbench.combatInputs.optionRetreatHexes = combatOptionRetreatHexes.value
      workbench.combatInputs.optionLossAllocation = Object.fromEntries(
        combatOptionLossAllocation.value.map((item) => [item.unitId, item.steps]),
      )
    }
    if (!workbench.confirmCombatOptions()) return false
    combatOptionDraft.value = null
    clearError()
    await publishNow()
    return error.value === null
  }

  /**
   * 防空拦截：目标主守席先答，随后同方另一席再答。
   *
   * 两席都接受时只产生两项提名，不在这里决定实际升空机；由目标主守席在
   * `chooseTeamInterceptor` 里二选一。无候选时也要求点一次“放弃”，保证
   * 第二席仍会收到询问，而不是第一席放弃就跳过去。
   */
  async function respondTeamInterception(
    declared: boolean,
    fighterId: string | null,
  ): Promise<boolean> {
    const interaction = teamInteraction.value
    const seatId = mySeatId.value
    if (
      !isTeamRoom.value ||
      interaction === null ||
      interaction.kind !== 'interception' ||
      seatId === null ||
      !isInteractionSeat.value
    ) {
      return false
    }
    const step = interaction.step
    if (step !== 'ask-primary' && step !== 'ask-secondary') return false
    const targetSeatId = interaction.targetSeatId
    const secondarySeatId = otherTeamSeatFor(targetSeatId)
    if (step === 'ask-primary' && seatId !== targetSeatId) return false
    if (step === 'ask-secondary' && seatId !== secondarySeatId) return false
    if (
      declared &&
      (fighterId === null ||
        !workbench.airInterceptorCandidates.some((air) => air.instanceId === fighterId))
    ) {
      return failTeamInteraction('请选择本方可用的激活战斗机')
    }
    const response: OnlineTeamInterceptionResponse = {
      seatId,
      declared,
      ...(declared && fighterId !== null ? { fighterId } : {}),
    }
    const next = teamInterceptionAfterResponse(interaction, response, targetSeatId, secondarySeatId)
    return publishTeamInteraction(next)
  }

  /** 两席都接受后，目标主守席从两项提名中二选一；仍只升空 1 架。 */
  async function chooseTeamInterceptor(fighterId: string): Promise<boolean> {
    const interaction = teamInteraction.value
    const seatId = mySeatId.value
    if (
      !isTeamRoom.value ||
      interaction === null ||
      interaction.kind !== 'interception' ||
      interaction.step !== 'choose-interceptor' ||
      seatId === null ||
      seatId !== interaction.targetSeatId ||
      !isInteractionSeat.value
    ) {
      return false
    }
    if (
      !(interaction.interceptionResponses ?? []).some(
        (response) => response.declared && response.fighterId === fighterId,
      )
    ) {
      return failTeamInteraction('该架战斗机不在两席提名中')
    }
    const next = teamInterceptionAfterChoice(interaction, fighterId, interaction.targetSeatId)
    return publishTeamInteraction(next)
  }

  /**
   * 交互收束：目标主守席按最终指针写入真实拦截决定，然后清空交互回到主窗口。
   *
   * 0 席接受时 `interceptorUnitId` 不存在，`declareInterceptionNow()` 会按放弃处理并
   * 进入自动 flak；只有 1/2 席接受时由此前的二选一结果指定唯一一架。
   */
  async function finalizeTeamInterception(): Promise<boolean> {
    const interaction = teamInteraction.value
    const seatId = mySeatId.value
    if (
      !isTeamRoom.value ||
      interaction === null ||
      interaction.kind !== 'interception' ||
      interaction.step !== 'done' ||
      seatId === null ||
      seatId !== interaction.targetSeatId ||
      !isInteractionSeat.value
    ) {
      return false
    }
    const interceptorId = interaction.interceptorUnitId ?? null
    const declared = interceptorId !== null
    workbench.airInputs = {
      ...workbench.airInputs,
      interceptDeclared: declared,
      interceptorId,
    }
    if (!workbench.declareInterceptionNow()) {
      return failTeamInteraction(workbench.airErrorLine ?? '拦截应答未能提交')
    }
    clearError()
    teamInteractionDraft.value = null
    await publishNow()
    return error.value === null
  }

  function markSetupReady(): Promise<boolean> {
    const side = mySide.value
    if (side === null) return Promise.resolve(false)
    return applyTeamAction((code, token, seatId, secret) =>
      transport.markReady(code, token, seatId, secret, side),
    )
  }

  function leaveRoom(): void {
    const beforeGame =
      (stage.value === 'lobby' || stage.value === 'setup') && session.session === null
    const current = room.value
    const password = roomPassword.value
    const isHost = current !== null && current.hostId === playerId.value
    lifecycleEpoch += 1
    pendingPublish = false
    if (current !== null && password !== null) {
      // 房主离开 = 关闭房间；客人离开 = 释放座位。失败不阻塞本地退出，TTL 会兜底清理。
      void transport
        .leaveRoom({
          code: current.code,
          password,
          playerId: playerId.value,
          hostSecret: isHost
            ? (hostSecret.value ?? loadSeatSecret(HOST_SECRET_PREFIX, current.code) ?? undefined)
            : undefined,
          guestSecret: !isHost
            ? (guestSecret.value ?? loadSeatSecret(GUEST_SECRET_PREFIX, current.code) ?? undefined)
            : undefined,
          seatSecret:
            current.mode === 'team-pvp'
              ? (currentTeamSeatSecret(current.code) ?? undefined)
              : undefined,
        })
        .catch(() => undefined)
    }
    if (current !== null) {
      setSeatSecrets(current.code, null, null)
      setTeamSeatSecret(current.code, null)
    }
    if (current !== null) forgetResume(current.code)
    if (pollTimer !== null) clearTimeout(pollTimer)
    if (publishTimer !== null) clearTimeout(publishTimer)
    pollTimer = null
    publishTimer = null
    for (const stop of detachWatchers) stop()
    detachWatchers = []
    attached = false
    room.value = null
    mySide.value = null
    roomPassword.value = null
    hostSecret.value = null
    guestSecret.value = null
    teamSeatSecret.value = null
    seq.value = 0
    lastHash.value = ''
    pendingSetupWriteSide.value = null
    teamInteractionDraft.value = null
    combatConfirmationDraft.value = null
    combatOptionDraft.value = null
    status.value = 'idle'
    error.value = null
    notice.value = null
    hotseat.unlockViewer()
    setPvpRetreatLocked(false)
    // 还没开局就退出：把初设模式锁也解开，别让任何一方卡在不可改的 PVP 外壳里。
    if (beforeGame) hotseat.resetModeLock()
  }

  /*
   * 2v2：进入团队房即打开团队模式（63 格线与逐单位归属），离开即关闭；
   * `mySeatId` 变化也要重设，否则刷新后短暂的“无席”会把单位放行。
   */
  watch([active, isTeamRoom, mySeatId], syncTeamControl, { flush: 'sync' })

  /** 战斗一结束（clearCombat / 换局），逐席草稿不能留到下一场。 */
  watch(
    () => workbench.combatState,
    (combat) => {
      if (combat !== null) return
      combatConfirmationDraft.value = null
      combatOptionDraft.value = null
    },
    { flush: 'sync' },
  )

  /*
   * 混编守方撤退全部拥有席确认后，只剩目标主守席合并提交；此时地图落点必须只读，
   * 避免主守席在最后一击把从席已确认的路径点掉。确认按钮仍由 `canWrite` 放行。
   */
  watch(
    () =>
      [
        isTeamRoom.value,
        workbench.combatState?.step,
        teamCombatMixedDefender.value,
        teamCombatSubwindow.value === null,
        mapView.retreatSidePlan?.side,
      ] as const,
    () => {
      setPvpRetreatLocked(
        isTeamRoom.value &&
          workbench.combatState?.step === 'retreat' &&
          teamCombatMixedDefender.value &&
          mapView.retreatSidePlan?.side === 'defender' &&
          teamCombatSubwindow.value === null,
      )
    },
    { flush: 'sync', immediate: true },
  )

  /*
   * 2v2：每个玩家回合开始时只重算本方地面单位的过线归属。
   * 用整轮 key（回合号 + 阵营）去重，避免阶段切换时在同一回合反复重算；
   * 只处理本阵营，避免对手回合提前把刚过线的单位换席。
   */
  let lastTeamTransferTurn: string | null = null
  watch(
    () =>
      [active.value, stage.value, workbench.turn, workbench.activeSide, workbench.phase] as const,
    () => {
      if (
        !active.value ||
        stage.value !== 'game' ||
        !isTeamRoom.value ||
        !workbench.teamModeActive ||
        workbench.teamAssignmentBaseline === null ||
        workbench.activeSide === null
      ) {
        lastTeamTransferTurn = null
        return
      }
      const key = `${workbench.turn}|${workbench.activeSide}`
      if (key === lastTeamTransferTurn) return
      lastTeamTransferTurn = key
      const changed = workbench.applyTeamTransfers(
        workbench.activeSide,
        workbench.date,
        session.rule4On('ignorePanzerGroupConstraints'),
      )
      if (changed.length > 0) {
        workbench.pushLog('info', `2v2 过线移交：${changed.length} 个算子改归同方另一席`)
      }
    },
    { flush: 'sync' },
  )

  /*
   * 初设交棒：当前方确认后游标会立刻交给对方，给刚才那一方留一次补写权，
   * 让“本方已完成”的最后一份状态能写进房间；成功后由 `publishNow` 清空。
   * 远程应用时（`applyingRemote`）不设标记，避免把对方的交棒当成自己的。
   */
  watch(
    () => setup.setupSideCursor,
    (cursor, previous) => {
      const side = mySide.value
      if (!active.value || applyingRemote.value || side === null) return
      if (stage.value !== 'setup' || setup.finished) return
      if (previous !== side || cursor === side) return
      if (setup.setupSideConfirmed[side] !== true) return
      pendingSetupWriteSide.value = side
      schedulePublish(120)
    },
    { flush: 'sync' },
  )

  return {
    // 大厅 / 玩家
    playerId,
    setPlayerId,
    hasHostSecret,
    hasGuestSecret,
    hasTeamSeatSecret,
    resume,
    restoreLastRoom,
    discardResume,
    rooms,
    directoryLoading,
    directoryError,
    refreshDirectory,
    // 状态
    room,
    active,
    roomCode,
    roomName,
    roomGuestId,
    guestPresent,
    roomPlayerCount,
    roomMode,
    isTeamRoom,
    teamSeats,
    teamWindowSeatId,
    teamInteraction,
    teamLastInteraction,
    teamCombatConfirmedSeatIds,
    teamCombatMixedDefender,
    teamCombatSubwindow,
    teamCombatOwnRetreatComplete,
    combatOptionLossPoints,
    combatOptionLossAllocation,
    isWindowSeat,
    isInteractionSeat,
    isSetupSeat,
    isReinforcementSeat,
    teamSetupReadySides,
    mySeat,
    mySeatId,
    roomToken,
    mySide,
    mySideLabel,
    host,
    stage,
    lobbyScenarioId,
    seq,
    status,
    statusLabel,
    turnLabel,
    errorLabel,
    notice,
    canWrite,
    transportKind,
    endpoint,
    remote,
    dataVersion: DATA_VERSION,
    // 动作
    createRoom,
    joinRoom,
    reassertShell,
    publishNow,
    refreshNow,
    advanceTeamWindow,
    completeTeamReinforcement,
    confirmTeamCombatSubwindow,
    adjustTeamCombatOptionLossPoint,
    confirmTeamCombatOptionMix,
    confirmTeamCombatOptionFinal,
    respondTeamInterception,
    chooseTeamInterceptor,
    finalizeTeamInterception,
    markSetupReady,
    leaveRoom,
  }
})
