<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { BaseButton, BaseDialog } from '@/components/base'
import OnlineChat from '@/components/online/OnlineChat.vue'
import { scenarios } from '@/data'
import {
  DEFAULT_ONLINE_TEAM_INTERCEPTION_MODE,
  ONLINE_SEATS,
  ONLINE_SEAT_META,
  ONLINE_SIDE_LABEL,
  onlineTeamSeatOccupied,
  type OnlineRoomSummary,
  type OnlineSeatId,
  type OnlineSide,
  type OnlineTeamInterceptionMode,
  type OnlineTeamSeat,
} from '@/net/online-types'
import { useGameSessionStore, useOnlineStore, useSetupStore, useUiStore } from '@/stores'

const game = useGameSessionStore()
const setup = useSetupStore()
const online = useOnlineStore()
const ui = useUiStore()

const playerDraft = ref(online.playerId)
const roomNameDraft = ref('')
const passwordDraft = ref('')
const hostSide = ref<OnlineSide>('axis')
const roomModeDraft = ref<'duel' | 'team-pvp'>('duel')
const hostSeatDraft = ref<OnlineSeatId>('axis-hoth')
const interceptionModeDraft = ref<OnlineTeamInterceptionMode>(DEFAULT_ONLINE_TEAM_INTERCEPTION_MODE)
const joinSeatDraft = ref<OnlineSeatId>('axis-guderian')
const joinAsObserver = ref(false)
const createBusy = ref(false)
const createConfirmOpen = ref(false)
const joinOpen = ref(false)
const joinTarget = ref<OnlineRoomSummary | null>(null)
const joinPassword = ref('')
const joinBusy = ref(false)
const query = ref('')
const restoreBusy = ref(false)

let directoryTimer: ReturnType<typeof setInterval> | null = null

const sideChoices: readonly { side: OnlineSide; label: string }[] = [
  { side: 'axis', label: ONLINE_SIDE_LABEL.axis },
  { side: 'soviet', label: ONLINE_SIDE_LABEL.soviet },
]

const hasCurrent = computed(() => game.session !== null || (setup.applied && !setup.finished))

const canCreate = computed<boolean>(() => {
  const name = roomNameDraft.value.trim()
  const password = passwordDraft.value.trim()
  const id = playerDraft.value.trim()
  const teamReady =
    roomModeDraft.value !== 'team-pvp' ||
    (online.remote && ONLINE_SEAT_META[hostSeatDraft.value].side === hostSide.value)
  return (
    !createBusy.value &&
    teamReady &&
    name.length >= 1 &&
    name.length <= 24 &&
    password.length >= 4 &&
    password.length <= 64 &&
    id.length >= 1 &&
    id.length <= 16
  )
})

const joinObserverBlocked = computed<boolean>(() => {
  const target = joinTarget.value
  if (target === null || target.mode !== 'team-pvp' || !joinAsObserver.value) return false
  return target.observerId !== null && target.observerId !== playerDraft.value.trim()
})

const canJoin = computed<boolean>(() => {
  const roleFree = joinAsObserver.value ? !joinObserverBlocked.value : !joinSeatBlocked.value
  return (
    !joinBusy.value &&
    roleFree &&
    joinPassword.value.trim() !== '' &&
    playerDraft.value.trim().length >= 1 &&
    playerDraft.value.trim().length <= 16
  )
})

const filteredRooms = computed<OnlineRoomSummary[]>(() => {
  const needle = query.value.trim().toLowerCase()
  if (needle === '') return online.rooms
  return online.rooms.filter((room) => {
    return (
      room.name.toLowerCase().includes(needle) ||
      room.hostId.toLowerCase().includes(needle) ||
      room.guestId?.toLowerCase().includes(needle) === true ||
      room.code.toLowerCase().includes(needle)
    )
  })
})

const peerId = computed<string | null>(() => {
  const room = online.room
  if (room === null) return null
  return online.host ? room.guestId : room.hostId
})

const roomCapacity = computed<number>(() => (online.roomMode === 'team-pvp' ? 4 : 2))

const activeScenarioLabel = computed<string>(() => scenarioLabel(online.lobbyScenarioId))

const joinSeatLabel = computed<string>(() => {
  const target = joinTarget.value
  if (target === null) return ''
  if (target.mode === 'team-pvp') {
    if (joinAsObserver.value) {
      const ownObserver =
        target.observerId === playerDraft.value.trim() && online.hasObserverSecret(target.code)
      return ownObserver
        ? '你将以观察者身份重连；只读，不占四席。'
        : '你将以观察者身份加入；可看双方盘面与聊天，不能操作任何单位。'
    }
    const seat = target.seats?.find((item) => item.seatId === joinSeatDraft.value)
    const meta = ONLINE_SEAT_META[joinSeatDraft.value]
    if (seat?.ai === true) {
      return `${meta.commandLabel} · ${meta.label} 已有 AI 补位；需先撤销补位，真人才能落座。`
    }
    if (seat?.proxy === true) {
      return `${meta.commandLabel} · ${meta.label} 已有同方兼控；需由代打人撤销补位，真人才能落座。`
    }
    if (seat?.playerId === playerDraft.value.trim() && online.hasTeamSeatSecret(target.code)) {
      return `你将以 ${meta.commandLabel} · ${meta.label} 的席位重连。`
    }
    return `你选择 ${meta.commandLabel} · ${meta.label}；加入后只控制该席单位。`
  }
  const hostSeat = target.hostId === playerDraft.value.trim() && online.hasHostSecret(target.code)
  return hostSeat
    ? `房主 ${target.hostId} · 你将以 ${ONLINE_SIDE_LABEL[target.hostSide]} 房主身份重连。`
    : `房主 ${target.hostId} · 你将以 ${ONLINE_SIDE_LABEL[target.guestSide]} 加入。`
})

/** 四席的当前操作者：AI/兼控不能当成空席，否则大厅和加入弹窗的口径会互相打架。 */
function seatOwnerLabel(seat: OnlineTeamSeat): string {
  if (seat.ai === true) return 'AI 补位'
  if (seat.proxy === true) return '同方兼控'
  return seat.playerId ?? '空席'
}

function joinSeatButtonLabel(seat: OnlineTeamSeat & { own: boolean }): string {
  const suffix = seat.own
    ? ' · 重连'
    : seat.ai === true
      ? ' · AI 补位'
      : seat.proxy === true
        ? ' · 同方兼控'
        : ''
  return `${ONLINE_SEAT_META[seat.seatId].commandLabel}${suffix}`
}

const joinSeatOptions = computed(() => {
  const target = joinTarget.value
  if (target === null || target.mode !== 'team-pvp') return []
  return (target.seats ?? []).map((seat) => ({
    ...seat,
    meta: ONLINE_SEAT_META[seat.seatId],
    own: seat.playerId === playerDraft.value.trim() && online.hasTeamSeatSecret(target.code),
  }))
})

const joinSeatBlocked = computed<boolean>(() => {
  const target = joinTarget.value
  if (target === null || target.mode !== 'team-pvp' || joinAsObserver.value) return false
  const seat = joinSeatOptions.value.find((item) => item.seatId === joinSeatDraft.value)
  return (
    seat !== undefined &&
    !seat.own &&
    (seat.playerId !== null || seat.ai === true || seat.proxy === true)
  )
})

const resumeLabel = computed<string>(() => {
  if (online.stage === 'game') return '进入对局'
  if (online.stage === 'setup') return '进入初设'
  return online.host ? '去选剧本' : '等待房主'
})

const activeHint = computed<string>(() => {
  if (online.isObserver) {
    return '观察者只读：可看双方盘面与聊天；不能操作单位、写初设或发聊天。'
  }
  if (online.stage === 'game') {
    return online.isTeamRoom
      ? '四席按窗口轮转；当前窗口席操作，其余席只读等待。'
      : '视角已锁定为你执的一方；对方操作时你只读等待。'
  }
  if (online.stage === 'setup') {
    return online.isTeamRoom
      ? '四席各自布设本方；按席位窗口交棒，全部确认后由房主完成初设。'
      : '双方各自布设本方，按先后手交棒；两方确认后由房主完成初设。'
  }
  if (online.host) {
    return '房间已建好，去选剧本并在初设后开局。'
  }
  return '已在大厅落座；房主选剧本并进入初设后，你会自动进入棋桌。'
})

function scenarioLabel(id: string | null): string {
  if (id === null) return '未选剧本'
  const found = scenarios.scenarios.find((item) => item.id === id)
  return found === undefined ? `剧本 ${id}` : `剧本 ${id} · ${found.name}`
}

function stageLabel(room: OnlineRoomSummary): string {
  if (room.stage === 'game') return '对局中'
  if (room.stage === 'setup') return '初设中'
  return '等待开局'
}

function isOwnSeat(room: OnlineRoomSummary): boolean {
  const id = playerDraft.value.trim()
  if (room.mode === 'team-pvp') {
    if (room.observerId === id && online.hasObserverSecret(room.code)) return true
    return (
      room.seats?.some((seat) => seat.playerId === id) === true &&
      online.hasTeamSeatSecret(room.code)
    )
  }
  if (room.hostId === id) return online.hasHostSecret(room.code)
  if (room.guestId === id) return online.hasGuestSecret(room.code)
  return false
}

function canJoinRoom(room: OnlineRoomSummary): boolean {
  const id = playerDraft.value.trim()
  if (room.mode === 'team-pvp') {
    if (isOwnSeat(room)) return true
    if (room.joinable) return true
    // 满房仍可加入观察席；观察席空着即可。
    return room.observerId === null || room.observerId === undefined
  }
  if (room.hostId === id && !online.hasHostSecret(room.code)) return false
  return room.joinable || isOwnSeat(room)
}

function joinLabel(room: OnlineRoomSummary): string {
  const id = playerDraft.value.trim()
  if (room.mode === 'team-pvp') {
    if (room.observerId === id && online.hasObserverSecret(room.code)) return '观察重连'
    if (isOwnSeat(room)) return '重连'
    if (room.joinable) return '加入'
    if (room.observerId === null || room.observerId === undefined) return '观察'
    return '已满'
  }
  if (room.hostId === id && !online.hasHostSecret(room.code)) return '改 ID'
  if (room.joinable) return '加入'
  return isOwnSeat(room) ? '重连' : '已满'
}

function savePlayerId(): void {
  const next = playerDraft.value.trim()
  if (next === '') {
    playerDraft.value = online.playerId
    return
  }
  online.setPlayerId(next)
  playerDraft.value = online.playerId
}

function chooseTeamSeat(seatId: OnlineSeatId): void {
  hostSeatDraft.value = seatId
  hostSide.value = ONLINE_SEAT_META[seatId].side
}

async function refreshRooms(): Promise<void> {
  await online.refreshDirectory()
}

function onCreate(): void {
  if (hasCurrent.value) {
    createConfirmOpen.value = true
    return
  }
  void doCreate()
}

async function doCreate(): Promise<void> {
  if (!canCreate.value) return
  savePlayerId()
  createConfirmOpen.value = false
  createBusy.value = true
  try {
    const created = await online.createRoom({
      name: roomNameDraft.value,
      password: passwordDraft.value,
      side: hostSide.value,
      playerId: playerDraft.value,
      mode: roomModeDraft.value,
      hostSeatId: roomModeDraft.value === 'team-pvp' ? hostSeatDraft.value : undefined,
      interceptionMode:
        roomModeDraft.value === 'team-pvp' ? interceptionModeDraft.value : undefined,
    })
    if (!created) return
    // 创建的是新的一局：旧对局/初设必须先清掉，否则剧本锁定会让选剧本页无法换剧本。
    if (hasCurrent.value && !setup.restartGameNow()) {
      online.leaveRoom()
      ui.pushToast('warning', '无法开始新的联机对局；请先保存或结束当前对局')
      return
    }
    online.reassertShell()
    ui.navigate('scenario')
  } finally {
    createBusy.value = false
  }
}

function openJoin(room: OnlineRoomSummary): void {
  const id = playerDraft.value.trim()
  online.clearError()
  if (room.mode === 'team-pvp') {
    if (!canJoinRoom(room)) {
      ui.pushToast('warning', '四席和观察席都已满；只有持本机凭证的玩家/观察者能重连')
      return
    }
    const ownSeat = room.seats?.find((seat) => seat.playerId === id)
    // AI / 同方兼控的 playerId 也是 null，必须按“操作者已占用”判空席，不能只看 playerId。
    const vacantSeat = room.seats?.find((seat) => !onlineTeamSeatOccupied(seat))
    const ownObserver = room.observerId === id && online.hasObserverSecret(room.code)
    joinAsObserver.value =
      ownObserver ||
      (ownSeat === undefined &&
        vacantSeat === undefined &&
        (room.observerId === null || room.observerId === undefined))
    joinSeatDraft.value = ownSeat?.seatId ?? vacantSeat?.seatId ?? ONLINE_SEATS[0]
    savePlayerId()
    joinTarget.value = room
    joinPassword.value = ''
    joinOpen.value = true
    return
  }
  joinAsObserver.value = false
  if (room.hostId === id && !online.hasHostSecret(room.code)) {
    ui.pushToast(
      'warning',
      '你填的 ID 与房主相同，但没有本机房主座位凭证；请换一个 ID 以客人加入，或用原浏览器标签重连',
    )
    return
  }
  if (!canJoinRoom(room)) {
    ui.pushToast('warning', '房间已经坐满；只有持本机座位凭证的房主/客人能重连')
    return
  }
  savePlayerId()
  joinTarget.value = room
  joinPassword.value = ''
  joinOpen.value = true
}

async function onJoin(): Promise<void> {
  const target = joinTarget.value
  if (
    target === null ||
    joinPassword.value.trim() === '' ||
    playerDraft.value.trim() === '' ||
    joinBusy.value
  ) {
    return
  }
  savePlayerId()
  joinBusy.value = true
  try {
    const joined = await online.joinRoom({
      code: target.code,
      password: joinPassword.value,
      playerId: playerDraft.value,
      ...(target.mode === 'team-pvp' && joinAsObserver.value ? { role: 'observer' as const } : {}),
      seatId: target.mode === 'team-pvp' && !joinAsObserver.value ? joinSeatDraft.value : undefined,
    })
    if (!joined) return
    joinOpen.value = false
    if (online.stage === 'game' || online.stage === 'setup') {
      ui.navigate('game')
      return
    }
    ui.pushToast('info', '已加入房间，等待房主选剧本。')
    await refreshRooms()
  } finally {
    joinBusy.value = false
  }
}

function onResume(): void {
  if (!online.active) return
  if (online.stage === 'game' || online.stage === 'setup') {
    ui.navigate('game')
    return
  }
  if (online.host) ui.navigate('scenario')
}

/** 刷新后恢复上次房间：复用大厅 join（密码 + 本机座位凭证）。 */
async function onRestore(): Promise<void> {
  if (restoreBusy.value || online.active) return
  restoreBusy.value = true
  try {
    const ok = await online.restoreLastRoom()
    if (!ok) {
      ui.pushToast('warning', online.errorLabel ?? '上次房间已不可恢复')
      return
    }
    if (online.stage === 'game' || online.stage === 'setup') ui.navigate('game')
    else if (online.host) ui.navigate('scenario')
  } finally {
    restoreBusy.value = false
  }
}

function onLeave(): void {
  online.leaveRoom()
  setTimeout(() => void refreshRooms(), 200)
}

watch(
  () => online.stage,
  (stage) => {
    if ((stage === 'setup' || stage === 'game') && online.active && !online.host) {
      joinOpen.value = false
      ui.navigate('game')
    }
  },
)

onMounted(async () => {
  playerDraft.value = online.playerId
  directoryTimer = setInterval(() => {
    if (document.visibilityState === 'visible') void refreshRooms()
  }, 3000)

  await refreshRooms()
  if (!online.active && online.resume !== null) {
    // 同一标签刷新后自动恢复上次房间。
    await onRestore()
  }
})

onBeforeUnmount(() => {
  if (directoryTimer !== null) clearInterval(directoryTimer)
  directoryTimer = null
})
</script>

<template>
  <div class="lobby">
    <header class="lobby__head">
      <div class="lobby__heading">
        <span class="lobby__kicker num">ONLINE / PVP</span>
        <h2>联机大厅</h2>
        <p>先设自己的 ID，再建房或选一张桌子。房间名和房主 ID 对大厅公开。</p>
      </div>
      <BaseButton variant="ghost" size="sm" @click="ui.back()">返回开始台</BaseButton>
    </header>

    <section class="lobby__identity" aria-label="我的玩家 ID">
      <label for="lobby-player-id">我的 ID</label>
      <input
        id="lobby-player-id"
        v-model="playerDraft"
        class="lobby__input lobby__input--id"
        maxlength="16"
        autocomplete="off"
        :disabled="online.active"
        @blur="savePlayerId"
      />
      <span class="lobby__identity-note">
        {{ online.active ? '本局内 ID 已锁定；离开房间后可改。' : '大厅列表与棋桌都用这个名字。' }}
      </span>
    </section>

    <section
      v-if="!online.active && online.resume !== null"
      class="lobby__active"
      aria-label="恢复上次房间"
    >
      <header class="lobby__active-head">
        <div>
          <span class="lobby__kicker num">RESUME</span>
          <h3>上次房间 {{ online.resume.code }}</h3>
          <p class="lobby__hint">
            同一标签刷新后可凭密码与座位凭证重连；房间过期或密码变更时需重新加入。
          </p>
        </div>
      </header>
      <div class="lobby__actions">
        <BaseButton variant="primary" size="sm" :loading="restoreBusy" @click="onRestore">
          恢复房间
        </BaseButton>
        <BaseButton
          variant="ghost"
          size="sm"
          :disabled="restoreBusy"
          @click="online.discardResume()"
        >
          忽略
        </BaseButton>
      </div>
    </section>

    <section v-if="online.active" class="lobby__active" aria-label="当前联机房间">
      <header class="lobby__active-head">
        <div>
          <span class="lobby__kicker num">CURRENT ROOM</span>
          <h3>{{ online.roomName }}</h3>
          <p class="num">{{ online.roomCode }} · {{ activeScenarioLabel }}</p>
        </div>
        <span class="lobby__badge" :class="`lobby__badge--${online.stage}`">
          {{
            online.stage === 'lobby' ? '等待开局' : online.stage === 'setup' ? '初设中' : '对局中'
          }}
        </span>
      </header>

      <p class="lobby__status" role="status">{{ online.statusLabel }}</p>
      <p class="lobby__hint">{{ activeHint }}</p>

      <dl v-if="online.roomMode === 'team-pvp'" class="lobby__facts">
        <div>
          <dt>你</dt>
          <dd>{{ online.playerId }} · {{ online.mySideLabel }}</dd>
        </div>
        <div>
          <dt>四席</dt>
          <dd>{{ online.roomPlayerCount }} / {{ roomCapacity }}</dd>
        </div>
        <div>
          <dt>拦截应答</dt>
          <dd>
            {{ online.teamInterceptionMode === 'primary' ? '主席位一人' : '两席协商' }}
          </dd>
        </div>
        <div>
          <dt>观察者</dt>
          <dd>{{ online.observerId ?? '空位' }}<span v-if="online.isObserver"> · 你</span></dd>
        </div>
        <div v-for="seat in online.teamSeats" :key="seat.seatId">
          <dt>{{ ONLINE_SEAT_META[seat.seatId].commandLabel }}</dt>
          <dd>
            {{ seatOwnerLabel(seat) }}
            <span v-if="seat.seatId === online.mySeatId"> · 你</span>
            <span v-if="seat.playerId !== null && seat.playerId === online.room?.hostId">
              · 房主
            </span>
          </dd>
        </div>
      </dl>
      <dl v-else class="lobby__facts">
        <div>
          <dt>你</dt>
          <dd>{{ online.playerId }} · {{ online.mySideLabel }}</dd>
        </div>
        <div>
          <dt>{{ online.host ? '客人' : '房主' }}</dt>
          <dd>{{ peerId ?? '等待加入' }}</dd>
        </div>
        <div>
          <dt>人数</dt>
          <dd>{{ online.roomPlayerCount }} / {{ roomCapacity }}</dd>
        </div>
      </dl>

      <OnlineChat />

      <div class="lobby__actions">
        <BaseButton
          v-if="online.stage !== 'lobby' || online.host"
          variant="primary"
          size="sm"
          @click="onResume"
        >
          {{ resumeLabel }}
        </BaseButton>
        <BaseButton v-if="online.remote" variant="secondary" size="sm" @click="online.refreshNow()">
          立即同步
        </BaseButton>
        <BaseButton variant="ghost" size="sm" @click="onLeave">离开房间</BaseButton>
      </div>

      <p v-if="online.notice" class="lobby__note">{{ online.notice }}</p>
      <p v-if="online.errorLabel" class="lobby__error">{{ online.errorLabel }}</p>
    </section>

    <div v-else class="lobby__grid">
      <section class="lobby__rooms" aria-labelledby="lobby-rooms-title">
        <header class="lobby__section-head">
          <div>
            <h3 id="lobby-rooms-title">大厅房间</h3>
            <span class="num">{{ filteredRooms.length }} 间</span>
          </div>
          <BaseButton
            variant="ghost"
            size="sm"
            :loading="online.directoryLoading"
            @click="refreshRooms"
          >
            刷新
          </BaseButton>
        </header>

        <input
          v-model="query"
          class="lobby__input"
          type="search"
          autocomplete="off"
          placeholder="搜索房名、房主 ID 或房间号"
        />

        <p v-if="online.directoryError" class="lobby__error">{{ online.directoryError }}</p>

        <ul v-if="filteredRooms.length > 0" class="lobby__room-list">
          <li v-for="room in filteredRooms" :key="room.code">
            <button
              class="lobby__room"
              :class="{ 'lobby__room--full': !room.joinable }"
              type="button"
              :disabled="!canJoinRoom(room)"
              @click="openJoin(room)"
            >
              <span class="lobby__room-main">
                <strong>{{ room.name }}</strong>
                <span class="lobby__room-sub">
                  {{ room.mode === 'team-pvp' ? '2v2 · ' : '' }}房主 {{ room.hostId
                  }}<template v-if="room.mode === 'team-pvp'">
                    · 已落座 {{ room.playerCount }} / 4
                  </template>
                  <template v-else-if="room.guestId !== null"> · 客人 {{ room.guestId }} </template>
                </span>
                <span class="lobby__room-sub num">
                  {{ room.code }} · {{ scenarioLabel(room.scenarioId) }}
                </span>
              </span>
              <span class="lobby__room-meta">
                <span class="lobby__badge" :class="`lobby__badge--${room.stage}`">
                  {{ stageLabel(room) }}
                </span>
                <span class="num"
                  >{{ room.playerCount }} / {{ room.mode === 'team-pvp' ? 4 : 2 }}</span
                >
                <strong>{{ joinLabel(room) }}</strong>
              </span>
            </button>
          </li>
        </ul>
        <p v-else-if="!online.directoryLoading" class="lobby__empty">
          大厅里还没有房间。右侧建一间，把房名和密码告诉对手。
        </p>
        <p v-else class="lobby__empty">正在读取房间…</p>
      </section>

      <aside class="lobby__create" aria-labelledby="lobby-create-title">
        <h3 id="lobby-create-title">创建房间</h3>
        <label class="lobby__label" for="lobby-room-name">房间名</label>
        <input
          id="lobby-room-name"
          v-model="roomNameDraft"
          class="lobby__input"
          maxlength="24"
          autocomplete="off"
          placeholder="例如：斯摩棱斯克夜战"
        />

        <label class="lobby__label" for="lobby-room-password">房间密码</label>
        <input
          id="lobby-room-password"
          v-model="passwordDraft"
          class="lobby__input"
          type="password"
          maxlength="64"
          autocomplete="new-password"
          placeholder="4–64 个字符，私下发给对手"
        />

        <label class="lobby__label">房间模式</label>
        <div class="lobby__segmented">
          <BaseButton
            :variant="roomModeDraft === 'duel' ? 'primary' : 'secondary'"
            size="sm"
            @click="roomModeDraft = 'duel'"
          >
            双人房
          </BaseButton>
          <BaseButton
            :variant="roomModeDraft === 'team-pvp' ? 'primary' : 'secondary'"
            size="sm"
            :disabled="!online.remote"
            @click="roomModeDraft = 'team-pvp'"
          >
            2v2 团队房
          </BaseButton>
        </div>
        <p v-if="!online.remote" class="lobby__hint">2v2 团队房需要配置远程中继。</p>

        <div v-if="roomModeDraft === 'team-pvp'">
          <label class="lobby__label">你坐哪一席</label>
          <div class="lobby__segmented lobby__segmented--wrap">
            <BaseButton
              v-for="seatId in ONLINE_SEATS"
              :key="seatId"
              :variant="hostSeatDraft === seatId ? 'primary' : 'secondary'"
              size="sm"
              @click="chooseTeamSeat(seatId)"
            >
              {{ ONLINE_SEAT_META[seatId].commandLabel }}
            </BaseButton>
          </div>
          <p class="lobby__hint">{{ ONLINE_SEAT_META[hostSeatDraft].label }}</p>

          <label class="lobby__label">防空拦截应答模式</label>
          <div class="lobby__segmented">
            <BaseButton
              :variant="interceptionModeDraft === 'primary' ? 'primary' : 'secondary'"
              size="sm"
              @click="interceptionModeDraft = 'primary'"
            >
              主席位应答
            </BaseButton>
            <BaseButton
              :variant="interceptionModeDraft === 'both' ? 'primary' : 'secondary'"
              size="sm"
              @click="interceptionModeDraft = 'both'"
            >
              两席应答
            </BaseButton>
          </div>
          <p class="lobby__hint">
            {{
              interceptionModeDraft === 'primary'
                ? '默认：只由目标主守席（主席位）一人应答，答完直接进入防空。'
                : '两席都问：目标席先答、同方另一席再答；两席都接受时由目标席二选一。'
            }}
          </p>
        </div>

        <label class="lobby__label">你执哪一方</label>
        <div class="lobby__segmented">
          <BaseButton
            v-for="item in sideChoices"
            :key="item.side"
            :variant="hostSide === item.side ? 'primary' : 'secondary'"
            size="sm"
            :disabled="roomModeDraft === 'team-pvp'"
            @click="hostSide = item.side"
          >
            {{ item.label }}
          </BaseButton>
        </div>

        <p v-if="hasCurrent" class="lobby__warn">创建会替换当前对局/初设；需要保留进度请先存档。</p>

        <BaseButton
          :disabled="!canCreate"
          :loading="createBusy"
          variant="primary"
          size="sm"
          @click="onCreate"
        >
          {{ createBusy ? '创建中…' : '创建房间并选剧本' }}
        </BaseButton>

        <p class="lobby__hint">创建后进入选剧本页。</p>
        <p v-if="online.errorLabel && !joinOpen && !createConfirmOpen" class="lobby__error">
          {{ online.errorLabel }}
        </p>
      </aside>
    </div>

    <BaseDialog v-model:open="joinOpen" title="加入联机房间" width="440px" :closable="!joinBusy">
      <template v-if="joinTarget !== null">
        <p class="lobby__room-title">
          <strong>{{ joinTarget.name }}</strong>
          <span class="num">{{ joinTarget.code }}</span>
        </p>
        <p class="lobby__hint">
          {{ joinSeatLabel }}
        </p>
        <p v-if="hasCurrent" class="lobby__warn">
          加入会替换当前本机对局/初设；需要保留进度请先存档。
        </p>
        <label class="lobby__label" for="lobby-join-id">我的 ID</label>
        <input
          id="lobby-join-id"
          v-model="playerDraft"
          class="lobby__input"
          maxlength="16"
          autocomplete="off"
          placeholder="1–16 个字符"
          @blur="savePlayerId"
        />
        <div v-if="joinTarget.mode === 'team-pvp'" class="lobby__observer-switch">
          <BaseButton
            variant="secondary"
            size="sm"
            :disabled="
              joinTarget.observerId !== null &&
              joinTarget.observerId !== playerDraft.trim() &&
              !joinAsObserver
            "
            @click="joinAsObserver = !joinAsObserver"
          >
            {{ joinAsObserver ? '改为按四席加入' : '以观察者加入（只读）' }}
          </BaseButton>
          <p v-if="joinAsObserver" class="lobby__hint">
            观察者不占四席，可看双方盘面与聊天，不能操作单位或写初设。
          </p>
          <p v-if="joinObserverBlocked" class="lobby__warn">
            观察席已经有人了；请等其离开，或改为按四席加入。
          </p>
        </div>
        <div v-if="joinTarget.mode === 'team-pvp' && !joinAsObserver">
          <label class="lobby__label">选择席位</label>
          <div class="lobby__segmented lobby__segmented--wrap">
            <BaseButton
              v-for="seat in joinSeatOptions"
              :key="seat.seatId"
              :variant="joinSeatDraft === seat.seatId ? 'primary' : 'secondary'"
              size="sm"
              :disabled="
                !seat.own && (seat.playerId !== null || seat.ai === true || seat.proxy === true)
              "
              @click="joinSeatDraft = seat.seatId"
            >
              {{ joinSeatButtonLabel(seat) }}
            </BaseButton>
          </div>
          <p v-if="joinSeatBlocked" class="lobby__warn">
            该席位已有操作者（真人 / AI / 同方兼控），请选空席；AI 或兼控席要先撤销补位。
          </p>
        </div>
        <label class="lobby__label" for="lobby-join-password">房间密码</label>
        <input
          id="lobby-join-password"
          v-model="joinPassword"
          class="lobby__input"
          type="password"
          maxlength="64"
          autocomplete="off"
          placeholder="向房主私下索取"
          @keyup.enter="onJoin"
        />
        <p v-if="online.errorLabel" class="lobby__error">{{ online.errorLabel }}</p>
      </template>
      <template #footer>
        <BaseButton variant="secondary" size="sm" :disabled="joinBusy" @click="joinOpen = false"
          >取消</BaseButton
        >
        <BaseButton
          :disabled="!canJoin"
          :loading="joinBusy"
          variant="primary"
          size="sm"
          @click="onJoin"
        >
          {{ joinBusy ? '加入中…' : '加入房间' }}
        </BaseButton>
      </template>
    </BaseDialog>

    <BaseDialog v-model:open="createConfirmOpen" title="创建联机房间" width="440px">
      <p>创建新房间会替换当前对局/初设。需要保留进度时请先保存。</p>
      <template #footer>
        <BaseButton variant="secondary" size="sm" @click="createConfirmOpen = false"
          >返回</BaseButton
        >
        <BaseButton variant="primary" size="sm" @click="doCreate">确认创建</BaseButton>
      </template>
    </BaseDialog>
  </div>
</template>

<style scoped>
.lobby {
  width: min(100%, 1240px);
  margin-inline: auto;
  padding: var(--space-8) clamp(var(--space-4), 3vw, var(--space-8));
  color: var(--color-command-ink);
}

.lobby__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-6);
  padding-bottom: var(--space-5);
  border-bottom: 1px solid var(--color-command-line);
}

.lobby__heading h2 {
  margin: var(--space-1) 0 var(--space-2);
  font-size: clamp(1.8rem, 3.4vw, 2.8rem);
}

.lobby__heading p {
  max-width: 680px;
  margin: 0;
  color: var(--color-command-muted);
  font-size: var(--text-sm);
  line-height: 1.6;
}

.lobby__kicker {
  color: var(--color-command-teal);
  font-size: var(--text-xs);
  letter-spacing: 0.16em;
}

.lobby__identity {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-3);
  padding: var(--space-4) 0;
}

.lobby__identity label,
.lobby__identity-note {
  color: var(--color-command-muted);
  font-size: var(--text-sm);
}

.lobby__identity-note {
  flex: 1 1 260px;
}

.lobby__input {
  box-sizing: border-box;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-command-line);
  border-radius: var(--radius-sm);
  background: var(--color-command-panel);
  color: var(--color-command-ink);
  font: inherit;
  font-size: var(--text-sm);
}

.lobby__input:focus-visible {
  outline: 2px solid var(--color-command-teal);
  outline-offset: 1px;
}

.lobby__input--id {
  width: min(100%, 220px);
}

.lobby__grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(280px, 340px);
  gap: var(--space-8);
  align-items: start;
  padding-top: var(--space-4);
}

.lobby__rooms,
.lobby__create,
.lobby__active {
  border: 1px solid var(--color-command-line);
  border-radius: var(--radius-lg);
  background: var(--color-command-panel);
}

.lobby__rooms {
  min-height: 360px;
  padding: var(--space-5);
}

.lobby__create {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-5);
}

.lobby__section-head,
.lobby__active-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
}

.lobby__section-head h3,
.lobby__create h3,
.lobby__active-head h3 {
  margin: 0;
  font-size: var(--text-lg);
}

.lobby__section-head .num {
  color: var(--color-command-muted);
  font-size: var(--text-xs);
}

.lobby__room-list {
  display: grid;
  gap: var(--space-2);
  margin: var(--space-3) 0 0;
  padding: 0;
  list-style: none;
}

.lobby__room {
  display: flex;
  align-items: stretch;
  justify-content: space-between;
  gap: var(--space-4);
  width: 100%;
  padding: var(--space-3);
  border: 1px solid var(--color-command-line);
  border-radius: var(--radius-md);
  background: var(--color-command-bg);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.lobby__room:hover:not(:disabled) {
  border-color: var(--color-command-teal);
  background: var(--color-command-raised);
}

.lobby__room:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.lobby__room--full:not(:disabled) {
  border-color: var(--color-command-amber);
}

.lobby__room-main {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.lobby__room-main strong {
  overflow: hidden;
  font-size: var(--text-base-size);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lobby__room-sub {
  overflow: hidden;
  color: var(--color-command-muted);
  font-size: var(--text-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lobby__room-meta {
  display: grid;
  align-content: center;
  justify-items: end;
  gap: var(--space-1);
  flex: none;
  font-size: var(--text-xs);
}

.lobby__room-meta strong {
  color: var(--color-command-teal);
}

.lobby__room-meta strong:empty {
  display: none;
}

.lobby__badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  border: 1px solid var(--color-command-line);
  border-radius: var(--radius-pill);
  color: var(--color-command-muted);
  font-size: var(--text-xs);
  white-space: nowrap;
}

.lobby__badge--setup {
  border-color: var(--color-command-amber);
  color: var(--color-command-amber);
}

.lobby__badge--game {
  border-color: var(--color-command-teal);
  color: var(--color-command-teal);
}

.lobby__empty {
  margin: var(--space-6) 0 0;
  color: var(--color-command-muted);
  font-size: var(--text-sm);
  text-align: center;
}

.lobby__label {
  color: var(--color-command-muted);
  font-size: var(--text-xs);
}

.lobby__segmented,
.lobby__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.lobby__hint,
.lobby__warn,
.lobby__note,
.lobby__error,
.lobby__status {
  margin: 0;
  font-size: var(--text-sm);
  line-height: 1.55;
}

.lobby__hint {
  color: var(--color-command-muted);
}

.lobby__note {
  color: var(--color-command-muted);
}

.lobby__warn {
  padding: var(--space-2) var(--space-3);
  border-left: 2px solid var(--color-command-amber);
  background: var(--color-command-warning-bg);
  color: var(--color-command-amber);
}

.lobby__error {
  color: var(--color-danger);
}

.lobby__status {
  color: var(--color-command-teal);
}

.lobby__active {
  display: grid;
  gap: var(--space-4);
  max-width: 760px;
  margin-top: var(--space-4);
  padding: var(--space-6);
}

.lobby__active-head p {
  margin: var(--space-1) 0 0;
  color: var(--color-command-muted);
  font-size: var(--text-sm);
}

.lobby__facts {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-3);
  margin: 0;
}

.lobby__facts div {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-command-line);
  border-radius: var(--radius-sm);
}

.lobby__facts dt {
  color: var(--color-command-muted);
  font-size: var(--text-xs);
}

.lobby__facts dd {
  margin: 0;
  font-size: var(--text-sm);
}

.lobby__room-title {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
  margin: 0 0 var(--space-2);
}

.lobby__room-title .num {
  color: var(--color-command-muted);
  font-size: var(--text-xs);
}

@media (max-width: 880px) {
  .lobby__grid {
    grid-template-columns: 1fr;
  }

  .lobby__create {
    order: -1;
  }
}

@media (max-width: 560px) {
  .lobby {
    padding-inline: var(--space-4);
  }

  .lobby__head {
    flex-direction: column;
  }

  .lobby__facts {
    grid-template-columns: 1fr;
  }

  .lobby__room {
    flex-direction: column;
  }

  .lobby__room-meta {
    flex-direction: row;
    flex-wrap: wrap;
    justify-items: start;
  }
}
</style>
