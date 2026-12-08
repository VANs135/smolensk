import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'

import { DATA_VERSION } from '@/data'
import { resolveRoomTransport } from '@/net'
import { mergeChatRoom } from '@/net/online-chat'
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
  onlineTeamSeatOccupied,
  onlineTeamWindowSeatId,
  otherOnlineSide,
  teamBarrageActiveSeat,
  teamCombatActiveSeat,
  teamCombatDominantSeat,
  teamFirstWindowCommand,
  teamInterceptionAfterChoice,
  teamInterceptionAfterResponse,
  teamInterceptionSecondarySeat,
  teamOtherActorSeat,
  type OnlineLobbyState,
  type OnlineChatMessage,
  type OnlineRoomMode,
  type OnlineRoomRecord,
  type OnlineRoomSummary,
  type OnlineSeatId,
  type OnlineSide,
  type OnlineStage,
  type OnlineState,
  type OnlineTeamInteraction,
  type OnlineTeamInterceptionMode,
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
import { setPvpAiActing, setPvpViewerLocked } from './pvp-gate'

const PLAYER_ID_KEY = 'smolensk-online-player-id'
const HOST_SECRET_PREFIX = 'smolensk-online-host-secret:'
const GUEST_SECRET_PREFIX = 'smolensk-online-guest-secret:'
const TEAM_SEAT_SECRET_PREFIX = 'smolensk-online-team-seat-secret:'
/** 本客户端代打的补位席凭证（AI / 同方兼控）；按房间 + 席位存，不进公开房间行。 */
const SEAT_AGENT_SECRET_PREFIX = 'smolensk-online-seat-agent:'
const OBSERVER_SECRET_PREFIX = 'smolensk-online-observer-secret:'
const CURRENT_ROOM_KEY = 'smolensk-online-current-room'
const CURRENT_SEAT_KEY = 'smolensk-online-current-seat'
const CURRENT_ROLE_KEY = 'smolensk-online-current-role'
const ROOM_PASSWORD_PREFIX = 'smolensk-online-room-password:'
const PLAYER_ID_MAX = 16

/** 上次落座的房间摘要；只用于同一标签刷新后自动恢复。 */
interface OnlineResumeInfo {
  code: string
  password: string
  /** team-pvp 上次落座的席；duel 缺省 */
  seatId?: OnlineSeatId
  /** `observer` 表示上次是观察者；缺省为四席玩家/双人房 */
  role?: 'observer'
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
      loadSeatSecret(TEAM_SEAT_SECRET_PREFIX, code) !== null ||
      loadSeatSecret(OBSERVER_SECRET_PREFIX, code) !== null
    if (!hasSeat) return null
    const seatRaw = globalThis.sessionStorage?.getItem(CURRENT_SEAT_KEY) ?? ''
    const seatId =
      seatRaw !== '' && (ONLINE_SEATS as readonly string[]).includes(seatRaw)
        ? (seatRaw as OnlineSeatId)
        : undefined
    const roleRaw = globalThis.sessionStorage?.getItem(CURRENT_ROLE_KEY) ?? ''
    return {
      code,
      password,
      ...(seatId === undefined ? {} : { seatId }),
      ...(roleRaw === 'observer' ? { role: 'observer' as const } : {}),
    }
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
  /**
   * 本地改动计数 / 已同步到的计数（**不持久化，只管“有没有还没发出去的一手”**）
   *
   * 写权 `canWrite` 是**动作后**求值的：应答方确认完那一步，环节可能立刻翻给对方
   * （10.0a 的"横移确认"→掷骰、交棒步等），于是"我这一手"的包在落地前就丢了写权、
   * 被 `canPublish` 静默吞掉 ⇒ 房间停在上一环节（2026-12-05 PVP 炮击实测：B 端横移确认
   * 返 ok、本地已到 dice，A 端 6 s 后仍停在 shifts）。
   *
   * 现在只要**本机在最后一次同步之后还改过盘面**，就允许把这一包补发出去；收包/发成功
   * 都会把 `syncedRev` 追平，故不会反复重发，也不会覆盖对方的新局面（hash 相同直接跳过）。
   */
  const localRev = ref(0)
  const syncedRev = ref(0)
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
  /** `team-pvp` 观察者/裁判席凭证；不占四席，拿到房间 token 也只读。 */
  const observerSecret = ref<string | null>(null)
  /**
   * 本客户端代打的补位席
   *
   * `ai`：整方无人的空席，由房主客户端跑 AI 并按该席凭证写房；
   * `proxy`：同方唯一人类替本方另一席出牌（在线版“单人控两席”），人玩、不跑 AI。
   * 只保存在本标签的 sessionStorage；别的客户端拿不到该席凭证，也就驱动不了。
   */
  const seatAgentSecrets = ref<
    Partial<Record<OnlineSeatId, { secret: string; kind: 'ai' | 'proxy' }>>
  >({})
  /** 本客户端正在代 AI 席出牌：暂停自动发布，改由 AI 循环按该席凭证显式提交。 */
  const aiActing = ref<boolean>(false)
  /** 当前客户端是否以观察者身份加入；观察者没有 `mySeatId`，也不能写房。 */
  const isObserver = ref<boolean>(loadResumeInfo()?.role === 'observer')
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

  let pollTimer: ReturnType<typeof setTimeout> | null = null
  let publishTimer: ReturnType<typeof setTimeout> | null = null
  let publishing = false
  let pendingPublish = false
  /**
   * 发布队列：`publishNow` 并发的两包按调用顺序串起来，而不是把后一包丢掉
   * （2026-12-06：等 `publishNow` 的调用方必须能确定“我这一手真的进房了”）。
   */
  let publishTail: Promise<void> = Promise.resolve()
  /** 在途轮询的收尾闸：`refreshNow` 撞上后台 500ms 轮询时等它落地再补读一次。 */
  let pollGate: Promise<void> | null = null
  let releasePollGate: (() => void) | null = null
  let polling = false
  let attached = false
  let detachWatchers: (() => void)[] = []
  /** 房间生命周期代际：离开/创建/加入后递增，丢弃上一房间的在途回包。 */
  let lifecycleEpoch = 0

  const active = computed<boolean>(
    () => room.value !== null && (mySide.value !== null || isObserver.value),
  )
  const roomCode = computed<string | null>(() => room.value?.code ?? null)
  const roomName = computed<string | null>(() => room.value?.name ?? null)
  const roomGuestId = computed<string | null>(() => room.value?.guestId ?? null)
  const guestPresent = computed<boolean>(() => room.value?.guestId !== null)
  const roomPlayerCount = computed<number>(() => room.value?.playerCount ?? 0)
  const observerId = computed<string | null>(() => room.value?.observerId ?? null)
  const observerPresent = computed<boolean>(() => observerId.value !== null)
  const roomMode = computed<OnlineRoomMode>(() => room.value?.mode ?? 'duel')
  const isTeamRoom = computed<boolean>(() => roomMode.value === 'team-pvp')
  /**
   * 防空拦截应答模式。
   *
   * 新房间默认 `primary`（只问守方固定北席）；旧房间行没有字段时按 `both` 兼容，
   * 避免正在 `ask-secondary` 的存档被新默认值截断。
   */
  const teamInterceptionMode = computed<OnlineTeamInterceptionMode>(() =>
    isTeamRoom.value ? (room.value?.interceptionMode ?? 'both') : 'primary',
  )
  const teamSeats = computed<readonly OnlineTeamSeat[]>(() => room.value?.seats ?? [])
  /**
   * 2v2 四席是否全部有操作者（真人 / AI 补位 / 同方兼控都算）；非团队房恒为 true。
   *
   * 底栏「开始游戏」与房间面板的等待文案共用这一条：空席还在时不能亮灯，
   * 否则两边初设席确认完就能在没有第四席的情况下收束。
   */
  const teamRosterFull = computed<boolean>(
    () =>
      !isTeamRoom.value ||
      (teamSeats.value.length === ONLINE_SEATS.length &&
        teamSeats.value.every((seat) => onlineTeamSeatOccupied(seat))),
  )
  /** 2v2 房间聊天；旧房间行没有 `chat` 字段按空表处理。 */
  const chatMessages = computed<readonly OnlineChatMessage[]>(() => room.value?.chat ?? [])
  /**
   * 同方另一名独立操作者的席；没有第二席时返回主席本身。
   *
   * 判据见 `teamOtherActorSeat`：AI 补位席（`playerId` 为 null、`ai: true`）必须算第二席，
   * 否则 14.5 两席询问会退化成单席（真机 smoke 复现：ask-primary 一问即到 flak）。
   */
  const otherTeamSeatFor = (seatId: OnlineSeatId): OnlineSeatId =>
    teamOtherActorSeat(seatId, teamSeats.value)
  const mySeat = computed<OnlineTeamSeat | null>(() =>
    onlineSeatOfPlayer(room.value, playerId.value),
  )
  const mySeatId = computed<OnlineSeatId | null>(() => mySeat.value?.seatId ?? null)

  /** 把团队模式/本席写进工作台；工作台籍此决定 2v2 线、归属与单位写权限。 */
  function syncTeamControl(): void {
    const on = active.value && isTeamRoom.value
    workbench.setTeamModeActive(on)
    /*
     * 联机四席原则上仍是一人一席；只有“同方唯一人类兼控本方另一席”时把代打席并进
     * 控制投影，让该玩家能操作两席单位（在线版单人控两席）。AI 席永远不并入。
     */
    workbench.setTeamControlledSeats(on ? writableSeatIds.value : [])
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
    if (isObserver.value) return false
    if (!isTeamRoom.value) return true
    const interaction = teamInteraction.value
    if (interaction === null) return true
    return writeSeatId.value === interaction.activeSeatId
  })
  const isSetupSeat = computed<boolean>(() => {
    if (isObserver.value) return false
    if (!isTeamRoom.value) return true
    /*
     * `writeSeatId` 已按初设席解析：本席或同方兼控席持有初设席时非空。
     * 团队房首包还没有 `team.setupSeatId` 时它按本侧北席兜底，不让南北两席
     * 同时拿到初设写权（旧坑：同方两人同时写状态）。
     */
    return writeSeatId.value !== null
  })
  const teamSetupReadySides = computed<Partial<Record<OnlineSide, boolean>>>(() => {
    const state = room.value?.state
    return state !== undefined && 'team' in state ? (state.team?.setupReadySides ?? {}) : {}
  })
  /** 增援段那一席（`null` 表示不在增援段）。 */
  const teamReinforcementSeat = computed<OnlineSeatId | null>(() => {
    const state = room.value?.state
    if (state === undefined || !('team' in state)) return null
    const seat = state.team?.reinforcementSeatId
    return seat !== undefined && seat !== null ? seat : null
  })
  const isReinforcementSeat = computed<boolean>(() => {
    if (isObserver.value) return false
    if (!isTeamRoom.value) return true
    const state = room.value?.state
    return (
      state !== undefined &&
      'team' in state &&
      state.team?.reinforcementSeatId !== undefined &&
      state.team.reinforcementSeatId !== null &&
      state.team.reinforcementSeatId === writeSeatId.value
    )
  })
  /** 团队房里当前窗口是否属于本客户端（本席或同方兼控席）；双人房恒为 true。 */
  const isWindowSeat = computed<boolean>(() => {
    if (isObserver.value) return false
    if (!isTeamRoom.value) return true
    const interaction = teamInteraction.value
    if (interaction !== null) return writeSeatId.value === interaction.activeSeatId
    const windowSeatId = teamWindowSeatId.value
    // 还没开窗（旧记录/换环节空档）不按窗口闸门限制；有窗口才要求一致。
    if (windowSeatId === null) return true
    return writeSeatId.value === windowSeatId
  })
  const canChat = computed<boolean>(
    () => active.value && isTeamRoom.value && !isObserver.value && mySeatId.value !== null,
  )
  const roomToken = computed<string | null>(() => room.value?.token ?? null)
  const remote = computed<boolean>(() => transport.kind === 'remote')
  const transportKind = computed<string>(() =>
    transport.kind === 'remote' ? '远程房间' : '本机双标签',
  )
  const mySideLabel = computed<string>(() => {
    if (isObserver.value) return '观察者 · 只读'
    if (isTeamRoom.value && mySeat.value !== null) {
      return `${ONLINE_SEAT_META[mySeat.value.seatId].commandLabel} · ${ONLINE_SEAT_META[mySeat.value.seatId].label}`
    }
    return mySide.value === null ? '未落座' : ONLINE_SIDE_LABEL[mySide.value]
  })
  const host = computed<boolean>(() => room.value !== null && room.value.hostId === playerId.value)
  const stage = computed<OnlineStage | null>(() => room.value?.state.stage ?? null)
  const lobbyScenarioId = computed<string | null>(() => room.value?.scenarioId ?? null)

  /*
   * 初设收束只归房主（用户 2026-12-05）
   *
   * 修前客人点底栏「完成初设 / 确认放弃并开局」也会走 `setup.startGameNow()` 并成功，
   * 本机把 stage 写成 `game` 发出去 ⇒ 房主看到的就是「对方刚布完就自动开局了」。
   * 闸口注册在 setup store，客人任何路径（面板、AI 代打、放弃项）都会被挡下并写 `lastAction`。
   */
  setup.setSetupCloseGuard(() => {
    if (!active.value || stage.value !== 'setup') return null
    if (isObserver.value) return '观战者不能收束初设：等房主点「开始游戏」'
    if (host.value) {
      /*
       * 2v2 空席补位前不许收束：闸口已拦按钮，这里再拦一层，
       * 防止点击前最后一刻有人离席、或绕过面板直接调用 startGameNow。
       */
      if (!teamRosterFull.value) return '2v2 还有空席未补位：四席全部落座后才能开始游戏'
      return null
    }
    return '初设收束由房主执行：你的初设已确认，等房主点「开始游戏」'
  })

  /*
   * 「确认本方布设」只归本方（用户 2026-12-05）
   *
   * 游标停在谁身上就确认谁，所以远端同步把游标推到对方时，本机点「确认」会替对方签字；
   * 双方一路被标成已确认，就是"房主先初设、对方后完成后立即开局"的另一条路径。
   */
  setup.setSetupConfirmSideGuard(() => {
    if (!active.value || stage.value !== 'setup') return null
    if (isObserver.value) return null
    return mySide.value
  })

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
    if (isObserver.value) return false
    const side = mySide.value
    if (side === null) return false
    if (!isWindowSeat.value) return false
    if (stage.value === 'lobby') return host.value
    if (stage.value === 'setup') return isSetupSeat.value && setup.setupSideCursor === side
    if (!setup.finished) return isSetupSeat.value && setup.setupSideCursor === side
    // 交互席在交互期间拥有写权，不再套主窗口/当前环节阵营判据。
    if (isTeamRoom.value && teamInteraction.value !== null) return true
    // `question` 为 `undefined`（本体丢了题）时不该抛，按"没有题"继续往下判。
    const pending = session.question
    if (pending != null) return pending.responder === side
    if (workbench.combatState !== null || workbench.barrageState !== null) {
      /*
       * 9.5：**战斗补给是双方同时表态**的一步（攻方：付图上补给 / 动用部队储备 / 减少参战单位；
       * 守方：付补给，或声明不付、以一半战斗值防御）。修前这一步只按 `engagementDecisionRole`
       * 放行——该步恒为 `attacker` ⇒ 守方既丢了写权、又被 `onlineWaiting` 摘掉整个会话面板，
       * 连自己那句"付/不付"都没地方点，也发不出去 ⇒ 房间永远停在 combatSupply，双端一起卡死
       * （2026-12-05 PVP 实测：A 端只剩「确认攻方补给」，B 端一个战斗按钮都没有）。
       *
       * 这一步对**参战双方**同时放行；具体能点哪些块仍由 `viewerCombatRoles` /
       * `canActCombatRole` 按攻守角色收口，非参战方（roles 为空）依旧只读。
       */
      if (
        workbench.combatState !== null &&
        !workbench.combatState.finished &&
        workbench.combatState.step === 'combatSupply'
      ) {
        return mapView.viewerCombatRoles.length > 0
      }
      /*
       * 10.0a：**打战斗单位**的炮击里，「列横移确认 / 结果确认」两步由受炸方表态
       * （`engagementDecisionRole` 返 defender）。修前这里一律走 `viewerCombatRoles`，
       * 而该集合只从 `combatState` 推攻守阵营——炮击期间没有战斗会话 ⇒ 集合里只剩轰炸方
       * 一侧，受炸方拿不到写权、`onlineWaiting` 又把整个会话面板摘掉 ⇒ 10.0a 双端一起卡死。
       * 改为按**炮击会话自己记的阵营**放行：宣布方全程可写，另一方只在这两步可写。
       */
      if (workbench.barrageState !== null && !workbench.barrageState.finished) {
        const b = workbench.barrageState
        if (b.side === side) return true
        return b.targetKind === 'combatUnits' && (b.step === 'shifts' || b.step === 'outcome')
      }
      return mapView.viewerCombatRoles.includes(workbench.engagementDecisionRole)
    }
    return (workbench.segmentGateQuery.side ?? workbench.activeSide) === side
  })

  /*
   * PVP 零泄露的总闸：把“本机当前能否写盘面”投影成一个全局只读位。
   *   * 所有地图/操作台入口都只认这一位，不再各自拿 `viewerSide === actingSide` 猜。
   * 切换环节、换席、进入战斗应答、初设交棒都会经由 `canWrite` 重新求值；
   * 离开房间（`active=false`）立即解锁，本机热座/PVE 不受影响。
   */
  watch(
    () => [active.value, canWrite.value] as const,
    ([on, canWriteNow]) => {
      setPvpViewerLocked(on && !canWriteNow)
      // 拿回写权 / 离开房间：上一次对方移动的尾迹不该继续挂在自己的操作画面上
      if (!on || canWriteNow) mapView.clearRemoteMoves()
    },
    { immediate: true, flush: 'sync' },
  )

  /*
   * 联机视角钉在本席位（用户 2026-12-05 实测）
   *
   * `hotseat.resetModeLock()` 是换剧本/新局的入口，`setup.enterSetup` 里会走到它；它清
   * `viewerLockedTo` 后紧跟 `lockMode()` → `syncViewerToDefault()`，而 `pvp` 的默认视角是
   * `workbench.activeSide`（开局前恒为 axis）。房主若是苏联，初设一开始视角就跑到轴心，
   * 战雾投影、可点判据、开局闸口里的 `peer` 全部按错的一方算。
   *
   * 盯锁本身而不是盯 `mySide`：锁被清或写成别的阵营时立刻钉回；`lockViewer` 会同步校正
   * `viewerSide`，回写后再触发一次即相等返回，不成环。
   */
  watch(
    () => hotseat.viewerLockedTo,
    (locked) => {
      const side = mySide.value
      if (!active.value || isObserver.value || side === null) return
      if (locked !== side) hotseat.lockViewer(side)
    },
    { flush: 'sync' },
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
    if (isObserver.value) return false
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
    if (canWrite.value) return true
    /*
     * 交棒尾包（2026-12-05 PVP 实测）：把回合交给对方的那一步，落盘后 `activeSide` /
     * `segmentGate.side` 已指向对方 ⇒ `canWrite` 立即翻成 false。若仍按它卡发布，
     * "我结束回合"这一包永远发不出去，房间停在上一环节，等待方卡死（实测 A 端已在
     * 轴心改装、B 端仍停在苏联清场 6 s 不追）。
     *
     * 判据改为“本机是房间当前记录的写方”：只有刚合法操作过的一方能补这一包；
     * 对方拿到写权后写一次即成新 writerSide，本机随即失去资格。
     */
    if (room.value !== null && room.value.writerSide === side) return true
    /*
     * 应答方那一手（2026-12-05 PVP 炮击实测）：写权在**动作后**才翻给对方，于是
     * “横移确认 / 交棒确认”这类一步到位的动作，本地已经推进、包却被这里吞掉。
     * 只要本机在最后一次同步之后确实改过盘面（`localRev > syncedRev`），就允许补发。
     */
    return localRev.value > syncedRev.value
  })

  const turnLabel = computed<string>(() => {
    if (isObserver.value) return '观察者只读'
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
    if (isObserver.value) {
      if (stage.value === 'lobby') return '观察者已加入 · 等待房主选剧本'
      if (stage.value === 'setup') return '观察者只读 · 同步初设'
      if (stage.value === 'game') return '观察者只读 · 同步对局'
      return '观察者'
    }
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

  function hasObserverSecret(code: string): boolean {
    const normalized = code.trim().toUpperCase()
    if (room.value?.code === normalized && observerSecret.value !== null) return true
    return loadSeatSecret(OBSERVER_SECRET_PREFIX, normalized) !== null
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

  function setObserverSecret(code: string, secret: string | null): void {
    observerSecret.value = secret
    saveSeatSecret(OBSERVER_SECRET_PREFIX, code, secret)
  }

  /** 当前团队房的本席凭证；内存没有时从当前标签存储补读。 */
  function currentTeamSeatSecret(code: string): string | null {
    return teamSeatSecret.value ?? loadSeatSecret(TEAM_SEAT_SECRET_PREFIX, code)
  }

  /** 房主凭证：补位 AI 席要的是建房/接管时发给房主的 `hostSecret`，不是本席凭证。 */
  function currentHostSecret(code: string): string | null {
    const normalized = code.trim().toUpperCase()
    const live = room.value?.code === normalized ? hostSecret.value : null
    return live ?? loadSeatSecret(HOST_SECRET_PREFIX, normalized)
  }

  function currentObserverSecret(code: string): string | null {
    return observerSecret.value ?? loadSeatSecret(OBSERVER_SECRET_PREFIX, code)
  }

  /** 补位席凭证在标签存储里的键：一个房间一个席一条，避免和本席凭证混用。 */
  function seatAgentKey(code: string, seatId: OnlineSeatId): string {
    return `${SEAT_AGENT_SECRET_PREFIX}${code.trim().toUpperCase()}:${seatId}`
  }

  function loadSeatAgentSecrets(
    code: string,
  ): Partial<Record<OnlineSeatId, { secret: string; kind: 'ai' | 'proxy' }>> {
    const loaded: Partial<Record<OnlineSeatId, { secret: string; kind: 'ai' | 'proxy' }>> = {}
    for (const seatId of ONLINE_SEATS) {
      try {
        const raw = globalThis.sessionStorage?.getItem(seatAgentKey(code, seatId))
        if (raw === undefined || raw === null || raw === '') continue
        const parsed = JSON.parse(raw) as { secret?: unknown; kind?: unknown }
        if (
          typeof parsed.secret === 'string' &&
          parsed.secret !== '' &&
          (parsed.kind === 'ai' || parsed.kind === 'proxy')
        ) {
          loaded[seatId] = { secret: parsed.secret, kind: parsed.kind }
        }
      } catch {
        // 存储不可用时补位席只在当前页面生命周期内有效。
      }
    }
    return loaded
  }

  function saveSeatAgentSecret(
    code: string,
    seatId: OnlineSeatId,
    agent: { secret: string; kind: 'ai' | 'proxy' } | null,
  ): void {
    try {
      const key = seatAgentKey(code, seatId)
      if (agent === null) globalThis.sessionStorage?.removeItem(key)
      else globalThis.sessionStorage?.setItem(key, JSON.stringify(agent))
    } catch {
      // 同上
    }
  }

  function setSeatAgentSecrets(
    code: string,
    agents: Partial<Record<OnlineSeatId, { secret: string; kind: 'ai' | 'proxy' }>>,
  ): void {
    for (const seatId of ONLINE_SEATS) saveSeatAgentSecret(code, seatId, null)
    for (const [seatId, agent] of Object.entries(agents)) {
      if (agent !== undefined) saveSeatAgentSecret(code, seatId as OnlineSeatId, agent)
    }
  }

  /** 本席 + 同方兼控席；这是真人这一侧能写房的全部席位。AI 席不并入，避免误触 AI 窗口。 */
  const seatAgentEntries = computed<
    readonly { seatId: OnlineSeatId; secret: string; kind: 'ai' | 'proxy' }[]
  >(() => {
    const entries: { seatId: OnlineSeatId; secret: string; kind: 'ai' | 'proxy' }[] = []
    for (const seat of teamSeats.value) {
      const kind = seat.ai === true ? 'ai' : seat.proxy === true ? 'proxy' : null
      if (kind === null) continue
      const agent = seatAgentSecrets.value[seat.seatId]
      if (agent === undefined || agent.kind !== kind) continue
      // 同方兼控席只在本人仍是该席的代打人时有效（房主迁移/真人接管后自动失效）。
      if (kind === 'proxy' && seat.proxyOf !== mySeatId.value) continue
      entries.push({ seatId: seat.seatId, secret: agent.secret, kind })
    }
    return entries
  })
  const aiSeatIds = computed<readonly OnlineSeatId[]>(() =>
    seatAgentEntries.value.filter((entry) => entry.kind === 'ai').map((entry) => entry.seatId),
  )
  const proxySeatIds = computed<readonly OnlineSeatId[]>(() =>
    seatAgentEntries.value.filter((entry) => entry.kind === 'proxy').map((entry) => entry.seatId),
  )
  /** 本客户端可写的席位：本席 + 同方兼控席。 */
  const writableSeatIds = computed<readonly OnlineSeatId[]>(() => {
    const ids: OnlineSeatId[] = []
    if (mySeatId.value !== null) ids.push(mySeatId.value)
    for (const seatId of proxySeatIds.value) if (!ids.includes(seatId)) ids.push(seatId)
    return ids
  })
  /** 该席的写房凭证：本席 / 兼控席 / AI 席。 */
  function seatSecretFor(seatId: OnlineSeatId, code: string): string | null {
    if (seatId === mySeatId.value) return currentTeamSeatSecret(code)
    const agent = seatAgentSecrets.value[seatId]
    if (agent !== undefined) return agent.secret
    return null
  }
  /**
   * 本客户端此刻应当以哪一席写房
   *
   * 预备顺序：初设席 → 交互应答席 → 主窗口席 → 本席（无窗口的换环节包）。
   * 窗口落在对方席或 AI 席时返回 null：真人 UI 只读，AI 席由 AI 循环单独提交。
   */
  const writeSeatId = computed<OnlineSeatId | null>(() => {
    if (isObserver.value) return null
    const ids = writableSeatIds.value
    if (ids.length === 0) return null
    const interaction = teamInteraction.value
    if (interaction !== null) {
      return ids.includes(interaction.activeSeatId) ? interaction.activeSeatId : null
    }
    if (stage.value === 'setup' && setup.finished && session.session !== null) {
      /*
       * 初设已在本机收束、房主正在发开局包：此刻房间还停在 setup，初设窗口可能落在
       * 对面席（`teamWindowSeatId` 解析不到本席），但那不改变“这一手是本席的”。
       * 服务端对 setup→game 的房主包本来就走 `hostStart` 放行，凭证必须用本席。
       */
      return mySeatId.value
    }
    if (stage.value === 'setup') {
      const windowSeatId = teamWindowSeatId.value
      if (windowSeatId !== null) return ids.includes(windowSeatId) ? windowSeatId : null
      // 首包还没有 `team.setupSeatId`：本侧北席兜底（兼控席时就是代打的那一席）。
      return ids.find((seatId) => ONLINE_SEAT_META[seatId].command === 'north') ?? null
    }
    const windowSeatId = teamWindowSeatId.value
    if (windowSeatId !== null) return ids.includes(windowSeatId) ? windowSeatId : null
    return mySeatId.value
  })

  /**
   * 当前由 AI 席接手的那一席（等待它行动时非空）
   *
   * 只做“本轮该谁出牌”的只读投影：交互应答席 → 增援席 → 主窗口席。给界面用
   * “等待 AI 席（霍特）行动…”这类文案；AI 是否真的会走由房主客户端的 AI 循环负责，
   * 观察者/非房主席也能看到这条状态。
   */
  const aiSeatPending = computed<OnlineSeatId | null>(() => {
    if (isObserver.value || !isTeamRoom.value) return null
    const seats = teamSeats.value
    if (seats.length === 0) return null
    let seatId: OnlineSeatId | null =
      teamInteraction.value?.activeSeatId ?? teamReinforcementSeat.value ?? teamWindowSeatId.value
    // 初设首包还没有 `team.setupSeatId`：按游标阵营的北席兜底（与 `writeSeatId` 同一口径）。
    if (seatId === null && stage.value === 'setup') {
      const cursor = setup.setupSideCursor
      seatId =
        cursor === null
          ? null
          : (seats.find((seat) => seat.side === cursor && seat.command === 'north')?.seatId ?? null)
    }
    if (seatId === null) return null
    const occupant = seats.find((seat) => seat.seatId === seatId)
    return occupant?.ai === true ? seatId : null
  })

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

  function rememberResume(
    code: string,
    password: string,
    seatId?: OnlineSeatId,
    role?: 'observer',
  ): void {
    try {
      globalThis.sessionStorage?.setItem(CURRENT_ROOM_KEY, code)
      if (seatId === undefined) globalThis.sessionStorage?.removeItem(CURRENT_SEAT_KEY)
      else globalThis.sessionStorage?.setItem(CURRENT_SEAT_KEY, seatId)
      if (role === 'observer') globalThis.sessionStorage?.setItem(CURRENT_ROLE_KEY, 'observer')
      else globalThis.sessionStorage?.removeItem(CURRENT_ROLE_KEY)
    } catch {
      // 无 sessionStorage 时只影响刷新恢复。
    }
    saveRoomPassword(code, password)
    resume.value = {
      code,
      password,
      ...(seatId === undefined ? {} : { seatId }),
      ...(role === undefined ? {} : { role }),
    }
  }

  function forgetResume(code?: string): void {
    try {
      const current =
        globalThis.sessionStorage?.getItem(CURRENT_ROOM_KEY)?.trim().toUpperCase() ?? ''
      if (code === undefined || current === code.toUpperCase()) {
        globalThis.sessionStorage?.removeItem(CURRENT_ROOM_KEY)
        globalThis.sessionStorage?.removeItem(CURRENT_SEAT_KEY)
        globalThis.sessionStorage?.removeItem(CURRENT_ROLE_KEY)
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
      role: info.role,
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
    // AI 席行动期间由 AI 循环攒完一步、按该席凭证显式提交；自动发布会把
    // AI 的改动错记到本席，服务端会按窗口闸门退回。
    if (aiActing.value) return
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
    // 收到对方这一包后，本机与房间同版；本地未发的一手到此为止
    syncedRev.value = localRev.value
    if (!isOnlineLiveState(record.state)) {
      status.value = 'synced'
      if (note !== undefined) notice.value = note
      error.value = null
      return
    }
    /*
     * 本机已收束初设（真人刚点开局）时，对面/旧客户端的在途初设包晚到不能把本机退回 setup：
     * 只吃掉序号与哈希，不应用内容，随后按新序号把本机 game 状态补发一次。
     */
    if (setup.finished && record.state.stage === 'setup') {
      status.value = 'synced'
      if (note !== undefined) notice.value = note
      error.value = null
      void publishNow()
      return
    }
    applyingRemote.value = true
    try {
      /*
       * 联机只读（用户 2026-12-05）：先记下对方单位此刻的坐标，应用后把这一包带来的移动
       * 画成短时尾迹 —— 等待方才能看见"对面在动"，而不是整盘瞬间跳格。
       * 观察者是 solo 全可见，不需要尾迹提示。
       */
      const beforeHexes = isObserver.value ? null : mapView.snapshotUnitHexes()
      applyOnlineState({ session, workbench, setup, hotseat }, record.state, side, {
        observer: isObserver.value,
      })
      if (beforeHexes !== null) mapView.noteRemoteMoves(beforeHexes)
      if (!isObserver.value) hotseat.lockViewer(side)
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

  /**
   * 把本机状态写进房间
   *
   * `asSeat` 只由 AI 席循环使用：房主客户端替 AI 席出牌后，必须按**该席凭证**写房，
   * 否则服务端会按窗口闸门退回，或把 AI 的动作错记到房主自己那一席。
   */
  async function publishOnce(asSeat?: OnlineSeatId): Promise<void> {
    const current = room.value
    const side = mySide.value
    if (current === null || side === null) return
    const writingAs = asSeat ?? writeSeatId.value
    if (asSeat === undefined) {
      /*
       * AI 席正在跑一步时，本机此刻的发布会把 AI 还没提交的中间态记到**本席**。
       * 但真人刚点的按钮（开局/确认）也不能就此丢掉：排到 AI 收工后由
       * `setAiActing(false)` 补发，而不是静默 return。
       */
      if (aiActing.value) {
        pendingPublish = true
        return
      }
      if (!canPublish.value) return
    } else if (seatSecretFor(asSeat, current.code) === null) {
      return
    }
    const writerSide = writingAs === null ? side : ONLINE_SEAT_META[writingAs].side
    const epoch = lifecycleEpoch
    const finishingSetup = asSeat === undefined && pendingSetupWriteSide.value === side
    let state: OnlineState
    let hash: string
    /*
     * 拍快照时的“版本”：`captureOnlineState` 之后还要 await 哈希（整份局面的 SHA-256），
     * 这段时间里本地再推进一步、或对方先写了一包，本包就成了过期货。过期货若照写，
     * `expectedSeq` 是**哈希之后**才读的 ⇒ 它能抢到下一个序号，把房间写回上一步
     * （2026-12-06 抓到的联机回退：房主已到 9.12 撤退，守方发布后被旧 package 顶回
     * 9.12 选项，随后 confirmCombatRetreats 被 `notAtRetreatStep` 拒）。
     */
    let capturedSeq = -1
    let capturedRev = -1
    try {
      /*
       * 房间里还没被答掉的题是**权威**：本机副本若已降级成 `{form:'awaiting'}`（丢 question），
       * 直接发布就会把对方的 2.3 先手待答抹掉，双端一起没法作答（2026-12-05 PVP 实测：
       * A 端 seq 48 用 `{form:'awaiting'}` 覆盖了 B 端 seq 47 带题的正确包）。
       * 只补回房间里已有的那道题，不凭空造题；本机已 advancing（已作答）时不动。
       */
      const prevSession = (room.value?.state as { session?: { session?: unknown } } | undefined)
        ?.session?.session as { status?: { form?: string; question?: unknown } } | null | undefined
      const prevQuestion =
        prevSession?.status?.form === 'awaiting' ? prevSession.status.question : null
      if (prevQuestion != null) {
        session.restorePendingQuestion(
          prevQuestion as Parameters<typeof session.restorePendingQuestion>[0],
        )
      }
      capturedSeq = seq.value
      capturedRev = localRev.value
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
    if (seq.value !== capturedSeq || localRev.value !== capturedRev) {
      // 本包已过期：让新状态自己发一次，绝不拿旧局面去抢下一个序号
      schedulePublish(0)
      return
    }
    if (hash === lastHash.value) {
      teamInteractionDraft.value = null
      if (finishingSetup) pendingSetupWriteSide.value = null
      syncedRev.value = localRev.value
      return
    }
    publishing = true
    try {
      const seatId = isTeamRoom.value ? writingAs : null
      const seatSecret = seatId === null ? null : seatSecretFor(seatId, current.code)
      const record = await transport.writeRoom({
        code: current.code,
        token: current.token,
        expectedSeq: seq.value,
        state,
        stateHash: hash,
        writerSide,
        writerSeatId: seatId ?? undefined,
        seatSecret: seatSecret ?? undefined,
      })
      if (!isSameRoom(current.code, epoch)) return
      room.value = record
      seq.value = record.seq
      lastHash.value = record.stateHash
      syncedRev.value = localRev.value
      status.value = 'synced'
      error.value = null
      teamInteractionDraft.value = null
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
          syncedRev.value = localRev.value
          status.value = 'synced'
          teamInteractionDraft.value = null
          if (finishingSetup) pendingSetupWriteSide.value = null
        } else {
          try {
            await acceptLatest(latest, '对方先提交了一步，已同步到最新局面；请重新操作刚才的步骤')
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

  /**
   * 把本机状态写进房间（对外入口）
   *
   * 串行化：上一包还在途时，这一包**排在它后面**再发一次，而不是静默 return ——
   * 否则 `await publishNow()` 的调用方（补发、同步按钮、联机测试的逐步收敛）会误以为
   * “已经发出去了”，而房间其实还差一手。状态取自真正开跑的那一刻，故不会写入旧快照。
   */
  function publishNow(asSeat?: OnlineSeatId): Promise<void> {
    const run = publishTail.then(() => publishOnce(asSeat))
    publishTail = run.then(
      () => undefined,
      () => undefined,
    )
    return publishTail
  }

  async function pollOnce(force = false): Promise<void> {
    if (room.value === null) return
    if (polling) {
      // 后台 500ms 轮询在途：普通的定时轮询让位，强制刷新等它收尾后自己再读一次
      if (!force) return
      const gate = pollGate
      if (gate !== null) await gate
    }
    if (polling || room.value === null) return
    const current = room.value
    const epoch = lifecycleEpoch
    polling = true
    pollGate = new Promise<void>((resolve) => {
      releasePollGate = resolve
    })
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
          latest.playerCount !== current.playerCount ||
          (latest.observerId ?? null) !== (current.observerId ?? null) ||
          (latest.chat?.[latest.chat.length - 1]?.id ?? '') !==
            (current.chat?.[current.chat.length - 1]?.id ?? '')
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
      if (releasePollGate !== null) {
        releasePollGate()
        releasePollGate = null
        pollGate = null
      }
    }
  }

  function planPoll(delay: number): void {
    if (!active.value) return
    if (pollTimer !== null) clearTimeout(pollTimer)
    pollTimer = setTimeout(() => {
      pollTimer = null
      void pollOnce().finally(() => planPoll(status.value === 'offline' ? 3000 : 500))
    }, delay)
  }

  function attachWatchers(): void {
    if (attached) return
    attached = true
    /*
     * 每次**本地**盘面变动记一手（`localRev`），给 `canPublish` 判“还有没发出去的一手”。
     * 远端补丁期间 `applyingRemote` 为真，不计；补丁落地后 `acceptLatest` 会把
     * `syncedRev` 追平，所以远端改动不会把本地误判成“欠一手”。
     */
    const track = () => {
      if (!applyingRemote.value) localRev.value += 1
      schedulePublish()
    }
    const workbenchStop = workbench.$subscribe(track, {
      detached: true,
      deep: true,
    })
    const sessionStop = session.$subscribe(track, { detached: true, deep: true })
    const setupStop = setup.$subscribe(track, { detached: true, deep: true })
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
    interceptionMode?: OnlineTeamInterceptionMode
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
        interceptionMode: mode === 'team-pvp' ? (input.interceptionMode ?? 'primary') : undefined,
        state,
        stateHash: hash,
      })
      if (mode === 'team-pvp') {
        if (typeof record.seatSecret !== 'string' || record.seatSecret === '') {
          throw new OnlineError('badSeatClaim', '房间创建响应缺少席位凭证，请重新建房')
        }
        setTeamSeatSecret(record.code, record.seatSecret)
        // 房主席位会额外带回 `hostSecret`（空席 AI 补位要用）；普通队友没有这一项。
        setSeatSecrets(record.code, record.hostSecret ?? null, null)
        setObserverSecret(record.code, null)
      } else {
        if (typeof record.hostSecret !== 'string' || record.hostSecret === '') {
          throw new OnlineError('badHostClaim', '房间创建响应缺少房主凭证，请重新建房')
        }
        setSeatSecrets(record.code, record.hostSecret, null)
        setObserverSecret(record.code, null)
      }
      isObserver.value = false
      room.value = record
      // 新房没有历史补位席；旧房间残留的 AI/兼控凭证一律作废。
      seatAgentSecrets.value = {}
      setSeatAgentSecrets(record.code, {})
      mySide.value = input.side
      /*
       * 落座即锁视角（用户 2026-12-05 实测）：lobby 阶段不锁的话，`viewerSide` 会停在
       * 模式默认值（行动方），房主进初设时视角与自己席位不一致——迷雾按对方阵营裁、
       * 底栏「开始对局」也按错的一方算待落位。
       */
      hotseat.lockViewer(input.side)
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
    /** `observer` 时以不占四席的只读观察者/裁判席加入 */
    role?: 'observer'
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
      const requestedRole =
        input.role ?? (resume.value?.code === code ? resume.value.role : undefined)
      const requestedSeat =
        requestedRole === 'observer'
          ? undefined
          : (input.seatId ?? (resume.value?.code === code ? resume.value.seatId : undefined))
      const record = await transport.joinRoom({
        code,
        password,
        playerId: id,
        role: requestedRole,
        hostSecret: loadSeatSecret(HOST_SECRET_PREFIX, code) ?? undefined,
        guestSecret: loadSeatSecret(GUEST_SECRET_PREFIX, code) ?? undefined,
        seatId: requestedSeat,
        seatSecret:
          loadSeatSecret(TEAM_SEAT_SECRET_PREFIX, code) ??
          (room.value?.code === code ? teamSeatSecret.value : null) ??
          undefined,
        observerSecret: loadSeatSecret(OBSERVER_SECRET_PREFIX, code) ?? undefined,
      })
      const joinedAsObserver =
        record.mode === 'team-pvp' &&
        (requestedRole === 'observer' ||
          (record.observerId === id && typeof record.observerSecret === 'string'))
      const teamSeat = joinedAsObserver ? null : onlineSeatOfPlayer(record, id)
      isObserver.value = joinedAsObserver
      if (joinedAsObserver) {
        if (typeof record.observerSecret !== 'string' || record.observerSecret === '') {
          throw new OnlineError('badObserverClaim', '房间响应缺少观察者凭证，请重新加入')
        }
        setObserverSecret(record.code, record.observerSecret)
        setTeamSeatSecret(record.code, null)
        setSeatSecrets(record.code, null, null)
        rememberResume(record.code, password, undefined, 'observer')
      } else if (record.mode === 'team-pvp') {
        setObserverSecret(record.code, null)
        if (teamSeat === null) {
          throw new OnlineError('badSeatClaim', '房间响应没有你的席位，请重新选席加入')
        }
        if (typeof record.seatSecret !== 'string' || record.seatSecret === '') {
          throw new OnlineError('badSeatClaim', '房间响应缺少席位凭证，请重新选席加入')
        }
        setTeamSeatSecret(record.code, record.seatSecret)
        // 房主换席/重连时同样要拿回房主凭证，否则补位能力会随刷新丢失。
        setSeatSecrets(record.code, record.hostSecret ?? null, null)
        rememberResume(record.code, password, teamSeat.seatId)
      } else {
        setObserverSecret(record.code, null)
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
        rememberResume(record.code, password, undefined)
      }
      // 团队房按席位阵营；观察者按房主阵营落一个本地兜底视角（不参与写权判定）。
      const side =
        teamSeat?.side ??
        (joinedAsObserver || record.hostId === id
          ? record.hostSide
          : otherOnlineSide(record.hostSide))
      room.value = record
      // 同一标签刷新/重连时复用本机补位席凭证；换房后由房间号隔离。
      seatAgentSecrets.value = loadSeatAgentSecrets(record.code)
      mySide.value = side
      roomPassword.value = password
      seq.value = record.seq
      lastHash.value = record.stateHash
      pendingSetupWriteSide.value = null
      if (joinedAsObserver) {
        hotseat.adoptObserverShell()
        // 首次进入观察席时落到房主阵营作起点；后续轮询不覆盖，观察者可自行切双方视角。
        hotseat.setViewerSide(side)
      } else {
        // lobby 阶段同样要锁视角：初设还没开始＝没有任何远端包能触发 `lockViewer`，
        // 不锁就会停在默认行动方，与本机席位不符（2026-12-05 实测）。
        hotseat.lockViewer(side)
      }
      if (!isOnlineLiveState(record.state)) {
        // lobby 阶段不碰本机盘面：对方还没进入初设/开局，加入只是占座等待。
        status.value = 'synced'
      } else {
        if (!joinedAsObserver) hotseat.adoptOnlineShell(side)
        applyingRemote.value = true
        try {
          applyOnlineState({ session, workbench, setup, hotseat }, record.state, side, {
            observer: joinedAsObserver,
          })
          if (!joinedAsObserver) hotseat.lockViewer(side)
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
    if (isObserver.value) {
      hotseat.adoptObserverShell()
      return
    }
    const side = mySide.value
    if (side === null) return
    hotseat.adoptOnlineShell(side)
  }

  /**
   * 战斗 9.2 的当前应答方。
   *
   * 每方参战单位更多的席主导该方全部战果；`teamCombatActiveSeat` 是纯投影，本函数只补
   * 两方参战单位的逐单位席位与撤退方。
   */
  function combatActiveSeat(
    combat: NonNullable<typeof workbench.combatState>,
    initiator: OnlineSeatId,
    target: OnlineSeatId,
  ): OnlineSeatId {
    return teamCombatActiveSeat(combat, initiator, target, {
      attackerSeatIds: combatUnitSeatIds(combat.composition.attackerIds),
      defenderSeatIds: combatUnitSeatIds(combat.composition.defenderIds),
      retreatSide: mapView.retreatSidePlan?.side ?? null,
      attackerSupplyConfirmed: workbench.combatInputs.supplyConfirmed.attacker,
      defenderSupplyConfirmed: workbench.combatInputs.supplyConfirmed.defender,
    })
  }

  /** 战斗单位的归属席；**每个单位一条**，用于按单位数量判定主导席。 */
  function combatUnitSeatIds(unitIds: readonly string[]): OnlineSeatId[] {
    const seats: OnlineSeatId[] = []
    for (const unitId of unitIds) {
      const seat = workbench.teamUnitSeat(unitId)
      if (seat !== null) seats.push(seat)
    }
    return seats
  }

  /** 战斗单位的归属席（去重）；只用于参与者名单，不用于数量判定。 */
  function combatSeatsForUnits(unitIds: readonly string[]): OnlineSeatId[] {
    return [...new Set(combatUnitSeatIds(unitIds))]
  }

  /**
   * 2v2 战斗交互指针：战斗开始时按守方参战单位数量确定目标席，之后 9.2 各步
   * 按两方主导席切换当前应答席；不拆逐单位拥有席子窗口。
   *
   * 只由本机当前战斗状态投影；`battleTarget` 不同步，故目标格取同步后的
   * `combatState.composition.defendingHex`，两边算出同一个主导席。
   */
  function combatInteractionFor(
    existing: OnlineTeamWindowState,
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
    const targetBase =
      workbench.teamTargetSeatOf(combat.composition.defendingHex, workbench.combatDefenderSide)
        ?.seatId ?? null
    if (targetBase === null) return undefined
    const target =
      existing.interaction?.targetSeatId ??
      teamCombatDominantSeat(combatUnitSeatIds(combat.composition.defenderIds), targetBase)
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
      activeSeatId: combatActiveSeat(combat, initiator, target),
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
    const seats = room.value?.seats ?? []
    const occupiedSeatIds = new Set(
      seats.filter((seat) => onlineTeamSeatOccupied(seat)).map((seat) => seat.seatId),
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
     * 防空拦截交互：14.5 空袭没有“目标主守席”这个可判定对象，固定由守方北席
     * 先答；`primary` 模式答完直接收束，`both` 模式再问同方另一席。两席都接受
     * 仍只升空 1 架，由北席二选一。
     *
     * 旧档已有 interaction 时沿用其 `targetSeatId`，避免把进行中的 `ask-secondary`
     * 改到别的席；新交互一律从守方北席起问，北席空缺时 `seatOf` 回退到同方已落座席。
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
      const target = state.interaction?.targetSeatId ?? seatOf(targetSide, 'north')
      const secondary = teamInterceptionMode.value === 'both' ? otherOccupiedSeat(target) : target
      const step = state.interaction?.step ?? 'ask-primary'
      const activeSeatId = step === 'ask-secondary' ? secondary : target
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
        participantSeatIds: [
          ...new Set<OnlineSeatId>([
            initiator,
            target,
            ...(secondary === target ? [] : [secondary]),
          ]),
        ],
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
          : combatInteractionFor(existing)
    /** 拦截刚收束时把最后一帧留在 `lastInteraction`，房间栏据此续显实际拦截席。 */
    const endedInterception =
      existing.interaction?.kind === 'interception' && interaction === undefined
        ? existing.interaction
        : undefined
    const carriedLastInteraction =
      endedInterception === undefined ? {} : { lastInteraction: endedInterception }
    const side = workbench.segmentGateQuery.side ?? workbench.activeSide
    /*
     * 增援段没有主窗口，只有 `reinforcementSeatId` 一席；但**段键必须照旧前进**：
     * 换环节包靠 `segmentKey` 变化在服务端放行，缺键会被当成“同一环节”的越窗写入退回。
     * 同键重发（例如 AI 落完补员再写一次）保留 `existing` 的 `segmentDone`，别把服务端的
     * “本段已完成”重置回 false。
     */
    if (workbench.phase === 'reinforcement') {
      const reinforcementSeatId = seatOf(side, 'north')
      const segmentKey = `${workbench.turn}|${side}|${workbench.phase}`
      if (existing.segmentKey === segmentKey) {
        return {
          ...existing,
          interaction,
          ...carriedLastInteraction,
          reinforcementSeatId,
        }
      }
      return {
        ...existing,
        interaction,
        ...carriedLastInteraction,
        reinforcementSeatId,
        turnSeatId: null,
        windowIndex: 1,
        segmentDone: false,
        segmentKey,
      }
    }
    const segmentKey = `${workbench.turn}|${side}|${workbench.phase}`
    if (existing.segmentKey === segmentKey) {
      return {
        ...existing,
        interaction,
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
    asSeat?: OnlineSeatId,
  ): Promise<boolean> {
    clearError()
    const current = room.value
    const token = roomToken.value
    const seatId = asSeat ?? writeSeatId.value
    const secret = current === null || seatId === null ? null : seatSecretFor(seatId, current.code)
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

  function advanceTeamWindow(asSeat?: OnlineSeatId): Promise<boolean> {
    return applyTeamAction(
      (code, token, seatId, secret) => transport.advanceWindow(code, token, seatId, secret),
      asSeat,
    )
  }

  function completeTeamReinforcement(asSeat?: OnlineSeatId): Promise<boolean> {
    return applyTeamAction(
      (code, token, seatId, secret) => transport.completeReinforcement(code, token, seatId, secret),
      asSeat,
    )
  }

  /**
   * 聊天的专用收包：只合并 `chat`，绝不把回包的 `seq/state/lastHash` 写回。
   *
   * 聊天服务端不推进 `seq`，而请求/响应可能与写房交错；若复用
   * `applyTeamAction` 的整包覆盖，迟到的聊天回包会把已同步到更高 seq 的对局状态回退。
   */
  async function applyChatResult(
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
    // 聊天永远用本人本席：兼控席也以本席身份发言，不替 AI / 代打席说话。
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
      const latest = room.value
      if (latest === null) return false
      room.value = mergeChatRoom(latest, record)
      status.value = 'synced'
      return true
    } catch (cause) {
      fail(cause, '团队房操作失败')
      return false
    }
  }

  function sendTeamChat(text: string): Promise<boolean> {
    if (isObserver.value) return Promise.resolve(false)
    const body = text.trim()
    if (body === '') return Promise.resolve(false)
    return applyChatResult((code, token, seatId, secret) =>
      transport.appendChat(code, token, seatId, secret, body),
    )
  }

  function failTeamInteraction(message: string): false {
    error.value = message
    status.value = 'error'
    return false
  }

  /** 把一份待写的交互指针放进 `publishNow` 的捕获；服务端确认后由回包覆盖。 */
  async function publishTeamInteraction(
    next: OnlineTeamInteraction,
    asSeat?: OnlineSeatId,
  ): Promise<boolean> {
    if (asSeat === undefined && !canPublish.value)
      return failTeamInteraction('当前席位没有交互写权')
    clearError()
    teamInteractionDraft.value = next
    await publishNow(asSeat)
    // 本地传输会立即用回包覆盖草稿；远程写入失败时草稿保留，供玩家重试。
    return error.value === null
  }

  /**
   * 防空拦截应答。
   *
   * `primary` 模式只由守方固定北席答一次，答完直接进入 `done`；
   * `both` 模式仍先问北席、再问同方另一席，两席都接受才进入二选一。
   * 无候选时也要求点一次“放弃”，保证 `both` 模式第二席仍会收到询问。
   */
  async function respondTeamInterception(
    declared: boolean,
    fighterId: string | null,
    asSeat?: OnlineSeatId,
  ): Promise<boolean> {
    const interaction = teamInteraction.value
    const seatId = asSeat ?? writeSeatId.value
    if (
      !isTeamRoom.value ||
      interaction === null ||
      interaction.kind !== 'interception' ||
      seatId === null ||
      (asSeat === undefined && !isInteractionSeat.value)
    ) {
      return false
    }
    const step = interaction.step
    if (step !== 'ask-primary' && step !== 'ask-secondary') return false
    const targetSeatId = interaction.targetSeatId
    const secondarySeatId = teamInterceptionSecondarySeat(
      teamInterceptionMode.value,
      targetSeatId,
      otherTeamSeatFor(targetSeatId),
    )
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
    return publishTeamInteraction(next, asSeat)
  }

  /** 两席都接受后，守方固定北席从两项提名中二选一；仍只升空 1 架。 */
  async function chooseTeamInterceptor(fighterId: string, asSeat?: OnlineSeatId): Promise<boolean> {
    const interaction = teamInteraction.value
    const seatId = asSeat ?? writeSeatId.value
    if (
      !isTeamRoom.value ||
      interaction === null ||
      interaction.kind !== 'interception' ||
      interaction.step !== 'choose-interceptor' ||
      seatId === null ||
      seatId !== interaction.targetSeatId ||
      (asSeat === undefined && !isInteractionSeat.value)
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
    return publishTeamInteraction(next, asSeat)
  }

  /**
   * 交互收束：守方固定北席按最终指针写入真实拦截决定，然后清空交互回到主窗口。
   *
   * 0 席接受时 `interceptorUnitId` 不存在，`declareInterceptionNow()` 会按放弃处理并
   * 进入自动 flak；只有 1/2 席接受时由此前的二选一结果指定唯一一架。
   */
  async function finalizeTeamInterception(asSeat?: OnlineSeatId): Promise<boolean> {
    const interaction = teamInteraction.value
    const seatId = asSeat ?? writeSeatId.value
    if (
      !isTeamRoom.value ||
      interaction === null ||
      interaction.kind !== 'interception' ||
      interaction.step !== 'done' ||
      seatId === null ||
      seatId !== interaction.targetSeatId ||
      (asSeat === undefined && !isInteractionSeat.value)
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
    await publishNow(asSeat)
    return error.value === null
  }

  function markSetupReady(asSeat?: OnlineSeatId): Promise<boolean> {
    const side = asSeat === undefined ? mySide.value : ONLINE_SEAT_META[asSeat].side
    if (side === null) return Promise.resolve(false)
    return applyTeamAction(
      (code, token, seatId, secret) => transport.markReady(code, token, seatId, secret, side),
      asSeat,
    )
  }

  /**
   * 空席补位
   *
   * 规则：一方要么全人、要么全 AI；同方只剩一名真人时，本方空席补成该玩家的兼控席。
   * 这样 AI 席永远独占整方，不会出现“AI 与真人共用一个窗口，AI 替人动同方另一席单位”。
   */
  async function fillEmptySeats(): Promise<boolean> {
    clearError()
    const epoch = lifecycleEpoch
    if (!isTeamRoom.value || stage.value === 'game' || isObserver.value) return false
    const initial = room.value
    if (initial === null) return false
    try {
      for (const side of ['axis', 'soviet'] as const) {
        let current = room.value
        if (current === null) return false
        const sideSeats = (current.seats ?? []).filter((seat) => seat.side === side)
        const empties = sideSeats.filter((seat) => !onlineTeamSeatOccupied(seat))
        if (empties.length === 0) continue
        const humans = sideSeats.filter((seat) => typeof seat.playerId === 'string')
        if (humans.length > 1) continue
        if (humans.length === 1) {
          // 兼控只能由该真人本人发起；别人的客户端没有他的席位凭证。
          if (humans[0]!.seatId !== mySeatId.value) continue
        } else if (!host.value) {
          // AI 补位用房主凭证，只有房主能补整方无人的席。
          continue
        }
        const kind: 'ai' | 'proxy' = humans.length === 0 ? 'ai' : 'proxy'
        for (const seat of empties) {
          current = room.value
          if (current === null || !isSameRoom(initial.code, epoch)) return false
          const auth =
            kind === 'ai'
              ? { hostSecret: currentHostSecret(current.code) ?? undefined }
              : { seatSecret: currentTeamSeatSecret(current.code) ?? undefined }
          if (kind === 'ai' && auth.hostSecret === undefined) return false
          if (kind === 'proxy' && auth.seatSecret === undefined) return false
          const record = await transport.claimSeat({
            code: current.code,
            token: current.token,
            seatId: seat.seatId,
            kind,
            ...auth,
          })
          if (!isSameRoom(record.code, epoch)) return false
          if (typeof record.seatSecret !== 'string' || record.seatSecret === '') {
            throw new OnlineError('badSeatClaim', '补位响应缺少该席凭证，请重试')
          }
          room.value = record
          seq.value = record.seq
          lastHash.value = record.stateHash
          seatAgentSecrets.value = {
            ...seatAgentSecrets.value,
            [seat.seatId]: { secret: record.seatSecret, kind },
          }
          saveSeatAgentSecret(record.code, seat.seatId, {
            secret: record.seatSecret,
            kind,
          })
          syncTeamControl()
        }
      }
      notice.value =
        aiSeatIds.value.length > 0
          ? `空席已补位：AI ${String(aiSeatIds.value.length)} 席`
          : '本方空席已改为兼控'
      status.value = 'synced'
      return true
    } catch (cause) {
      fail(cause, '空席补位失败')
      return false
    }
  }

  /** 撤销本客户端发起的补位席（把人机/兼控席放回空席）；开局后不允许。 */
  async function releaseSeat(seatId: OnlineSeatId): Promise<boolean> {
    clearError()
    const current = room.value
    const agent = seatAgentSecrets.value[seatId]
    if (current === null || agent === undefined || stage.value === 'game') return false
    try {
      const record = await transport.releaseSeat({
        code: current.code,
        token: current.token,
        seatId,
        kind: agent.kind,
        ...(agent.kind === 'ai'
          ? { hostSecret: currentHostSecret(current.code) ?? undefined }
          : { seatSecret: currentTeamSeatSecret(current.code) ?? undefined }),
      })
      room.value = record
      seq.value = record.seq
      lastHash.value = record.stateHash
      const next = { ...seatAgentSecrets.value }
      delete next[seatId]
      seatAgentSecrets.value = next
      saveSeatAgentSecret(record.code, seatId, null)
      syncTeamControl()
      return true
    } catch (cause) {
      fail(cause, '撤销补位失败')
      return false
    }
  }

  /** AI 席行动闸门：行动期间停自动发布，由循环按该席凭证显式提交。 */
  function setAiActing(on: boolean): void {
    aiActing.value = on
    // 同一份状态投影给只读闸门：AI 代打期间放开本机写权，但不再与 online 的上锁互相覆盖。
    setPvpAiActing(on)
    // 真人这一拍被推迟的写房（例如 AI 正跑一步时点了开局）在 AI 收工后补发。
    if (!on && pendingPublish && !publishing) {
      pendingPublish = false
      void publishNow()
    }
  }

  /** 替某个补位席提交当前盘面；只有本客户端持有该席凭证时生效。 */
  async function publishAsSeat(seatId: OnlineSeatId): Promise<boolean> {
    await publishNow(seatId)
    return error.value === null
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
          role: isObserver.value ? 'observer' : undefined,
          hostSecret:
            !isObserver.value && isHost
              ? (hostSecret.value ?? loadSeatSecret(HOST_SECRET_PREFIX, current.code) ?? undefined)
              : undefined,
          guestSecret:
            !isObserver.value && !isHost
              ? (guestSecret.value ??
                loadSeatSecret(GUEST_SECRET_PREFIX, current.code) ??
                undefined)
              : undefined,
          seatSecret:
            !isObserver.value && current.mode === 'team-pvp'
              ? (currentTeamSeatSecret(current.code) ?? undefined)
              : undefined,
          observerSecret: isObserver.value
            ? (currentObserverSecret(current.code) ?? undefined)
            : undefined,
        })
        .catch(() => undefined)
    }
    if (current !== null) {
      setSeatSecrets(current.code, null, null)
      setTeamSeatSecret(current.code, null)
      setObserverSecret(current.code, null)
      setSeatAgentSecrets(current.code, {})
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
    observerSecret.value = null
    seatAgentSecrets.value = {}
    aiActing.value = false
    isObserver.value = false
    seq.value = 0
    lastHash.value = ''
    localRev.value = 0
    syncedRev.value = 0
    pendingSetupWriteSide.value = null
    teamInteractionDraft.value = null
    status.value = 'idle'
    error.value = null
    notice.value = null
    hotseat.unlockViewer()
    // 还没开局就退出：把初设模式锁也解开，别让任何一方卡在不可改的 PVP 外壳里。
    if (beforeGame) hotseat.resetModeLock()
  }

  /*
   * 2v2：进入团队房即打开团队模式（63 格线与逐单位归属），离开即关闭；
   * `mySeatId` 变化也要重设，否则刷新后短暂的“无席”会把单位放行。
   */
  watch([active, isTeamRoom, mySeatId], syncTeamControl, { flush: 'sync' })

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
        isObserver.value ||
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
      if (!active.value || isObserver.value || applyingRemote.value || side === null) return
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
    hasObserverSecret,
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
    observerId,
    observerPresent,
    roomMode,
    isTeamRoom,
    teamInterceptionMode,
    isObserver,
    canChat,
    teamSeats,
    teamRosterFull,
    chatMessages,
    teamWindowSeatId,
    teamInteraction,
    teamLastInteraction,
    isWindowSeat,
    isInteractionSeat,
    isSetupSeat,
    isReinforcementSeat,
    teamSetupReadySides,
    teamReinforcementSeat,
    aiSeatPending,
    /** AI 席正在跑一步（房间栏据此显示“AI 席行动中”）。 */
    aiActing,
    mySeat,
    mySeatId,
    /** 本客户端的补位席：AI 席由本机 AI 循环代打，兼控席由本人代打。 */
    seatAgentEntries,
    aiSeatIds,
    proxySeatIds,
    writableSeatIds,
    writeSeatId,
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
    publishAsSeat,
    setAiActing,
    fillEmptySeats,
    releaseSeat,
    clearError,
    refreshNow,
    advanceTeamWindow,
    completeTeamReinforcement,
    sendTeamChat,
    respondTeamInterception,
    chooseTeamInterceptor,
    finalizeTeamInterception,
    markSetupReady,
    leaveRoom,
  }
})
