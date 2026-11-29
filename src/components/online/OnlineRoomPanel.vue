<script setup lang="ts">
import { computed, ref } from 'vue'

import { AIR_INTERACTION_STEP_LABELS, BARRAGE_STEP_LABELS, BATTLE_SEQUENCE } from '@/engine/rules'
import { AirTeamInterception } from '@/components/air'
import { BaseButton } from '@/components/base'
import OnlineChat from '@/components/online/OnlineChat.vue'
import { ONLINE_SEAT_META, onlineTeamSeatOccupied, type OnlineSeatId } from '@/net/online-types'
import { useOnlineStore, useWorkbenchStore } from '@/stores'

const props = withDefaults(defineProps<{ variant?: 'game' | 'scenario' }>(), {
  variant: 'game',
})

const online = useOnlineStore()
const workbench = useWorkbenchStore()
const teamBusy = ref(false)

const waitingForHost = computed<boolean>(() => online.stage === 'lobby')

/** 房间席位的公开名单：双人房列房主/客人，2v2 列四席；所有玩家同屏可见。 */
const rosterRows = computed<
  {
    key: string
    label: string
    playerId: string | null
    mine: boolean
    host: boolean
    releaseable: boolean
  }[]
>(() => {
  const room = online.room
  if (!online.active || room === null) return []
  if (online.isTeamRoom) {
    return online.teamSeats.map((seat) => ({
      key: seat.seatId,
      label: ONLINE_SEAT_META[seat.seatId].commandLabel,
      playerId: seat.ai === true ? 'AI 补位' : seat.proxy === true ? '同方兼控' : seat.playerId,
      mine:
        seat.seatId === online.mySeatId ||
        online.seatAgentEntries.some((entry) => entry.seatId === seat.seatId),
      host: seat.playerId !== null && seat.playerId === room.hostId,
      /*
       * 只给本客户端持有补位凭证的席显示撤销：房主持 AI 席串，兼控人持本席串。
       * 别人的 AI/兼控席只能看，不能由房主跨权撤销。
       */
      releaseable:
        online.stage !== 'game' &&
        online.seatAgentEntries.some((entry) => entry.seatId === seat.seatId),
    }))
  }
  return [
    {
      key: 'host',
      label: '房主',
      playerId: room.hostId,
      mine: online.host,
      host: true,
      releaseable: false,
    },
    {
      key: 'guest',
      label: '客人',
      playerId: room.guestId,
      mine: !online.host,
      host: false,
      releaseable: false,
    },
  ]
})
const roomCapacity = computed<number>(() => (online.isTeamRoom ? 4 : 2))
const roomFull = computed<boolean>(() => online.roomPlayerCount >= roomCapacity.value)

const teamLive = computed<boolean>(() => online.active && online.isTeamRoom)

/**
 * 还有本客户端能补的空席
 *
 * 整方无人：只有房主能补 AI（凭证在房主手里）；
 * 同方只剩本人：本人把本方另一席补成兼控，别人没有本席凭证。
 */
const canFillSeats = computed<boolean>(() => {
  if (!online.active || !online.isTeamRoom || online.isObserver) return false
  if (online.stage === 'game') return false
  for (const seat of online.teamSeats) {
    if (onlineTeamSeatOccupied(seat)) continue
    const sideSeats = online.teamSeats.filter((item) => item.side === seat.side)
    const humans = sideSeats.filter((item) => typeof item.playerId === 'string')
    if (humans.length === 0 && online.host) return true
    if (humans.length === 1 && humans[0]!.seatId === online.mySeatId) return true
  }
  return false
})

/** 本客户端当前代打的补位席；空串时不显示。 */
const agentSeatLine = computed<string>(() => {
  const proxy = online.proxySeatIds.length
  const ai = online.aiSeatIds.length
  if (proxy === 0 && ai === 0) return ''
  const parts: string[] = []
  if (proxy > 0) parts.push(`同方兼控 ${proxy} 席`)
  if (ai > 0) parts.push(`AI 补位 ${ai} 席`)
  return parts.join(' · ')
})
/** 2v2 防空交互窗在房间栏也显示一份：目标席通常没有发起席的空军任务面板。 */
const teamAirInteractionActive = computed<boolean>(
  () => teamLive.value && online.teamInteraction?.kind === 'interception',
)
const teamWindow = computed(() => {
  const state = online.room?.state
  return state !== undefined && 'team' in state ? state.team : undefined
})
/**
 * AI 席状态行
 *
 * 房主客户端替 AI 席出牌期间，其他席只能看牌桌窗口文字等它；这里把“该 AI 席正在行动”
 * 显式写出来，避免被当成卡死。`aiSeatPending` 只投影“本轮轮到哪一 AI 席”，
 * 不代表本客户端一定持有该席凭证（只有房主有）。
 */
const aiSeatStatus = computed<string>(() => {
  const seat = online.aiSeatPending
  if (seat === null) return ''
  const label = ONLINE_SEAT_META[seat].label
  return online.aiActing ? `AI 席行动中：${label}…` : `等待 AI 席：${label} 行动…`
})
const teamWindowSeatLabel = computed<string>(() => {
  if (online.teamInteraction !== null) return seatLabel(online.teamInteraction.activeSeatId)
  const windowSeatId = online.teamWindowSeatId
  return windowSeatId === null ? '未开窗' : seatLabel(windowSeatId)
})
const setupReady = computed<boolean>(() => {
  if (online.isObserver) return false
  const side = online.mySide
  return side !== null && online.teamSetupReadySides[side] === true
})
const canAdvanceWindow = computed<boolean>(
  () =>
    online.stage === 'game' &&
    online.isTeamRoom &&
    online.isWindowSeat &&
    online.teamInteraction === null &&
    teamWindow.value?.segmentDone !== true,
)
const canCompleteReinforcement = computed<boolean>(
  () =>
    online.stage === 'game' &&
    online.isTeamRoom &&
    online.isReinforcementSeat &&
    online.teamInteraction === null &&
    // 服务端完成增援后不清 reinforcementSeatId，segmentDone 才是“已交棒”的事实来源。
    teamWindow.value?.segmentDone !== true,
)
/** 最近一次过线重算：已移交与 3.4 冻结两条只在本回合开始时出现。 */
const teamTransferLine = computed<string>(() => {
  if (!teamLive.value) return ''
  const moved = workbench.teamTransferRecords.length
  const frozen = workbench.teamFrozenUnitIds.length
  if (moved === 0 && frozen === 0) return ''
  const parts: string[] = []
  if (moved > 0) parts.push(`过线移交 ${moved} 个`)
  if (frozen > 0) parts.push(`3.4 冻结 ${frozen} 个`)
  return parts.join(' · ')
})
/** 交互横幅的步骤中文名；直接复用引擎步骤表，不在界面另造一套。 */
const teamInteractionStepLabel = computed<string>(() => {
  const interaction = online.teamInteraction
  const step = interaction?.step ?? ''
  if (step === '') return ''
  if (interaction?.kind === 'interception') {
    const both = online.teamInterceptionMode === 'both'
    const labels: Record<string, string> = both
      ? {
          'ask-primary': '拦截询问 1/2（固定北席）',
          'ask-secondary': '拦截询问 2/2（同方另一席）',
          'choose-interceptor': '请北席从 2 个提名中选 1 架',
          done: '拦截应答已汇总',
        }
      : {
          'ask-primary': '拦截询问（固定北席）',
          'ask-secondary': '拦截询问（同方另一席）',
          'choose-interceptor': '请北席从 2 个提名中选 1 架',
          done: '北席应答已记录',
        }
    return labels[step] ?? step
  }
  if (interaction?.kind === 'combat') {
    return BATTLE_SEQUENCE.find((item) => item.step === step)?.note ?? step
  }
  if (interaction?.kind === 'barrage') {
    return BARRAGE_STEP_LABELS[step as keyof typeof BARRAGE_STEP_LABELS] ?? step
  }
  return AIR_INTERACTION_STEP_LABELS[step as keyof typeof AIR_INTERACTION_STEP_LABELS] ?? step
})
/** 交互参与席；混编守方与两席拦截都靠这一行在顶栏显性化。 */
const teamInteractionParticipants = computed<string>(() => {
  const interaction = online.teamInteraction
  if (interaction === null || interaction.participantSeatIds === undefined) return ''
  return interaction.participantSeatIds.map(seatLabel).join(' / ')
})
const teamInteractionLine = computed<string>(() => {
  const interaction = online.teamInteraction
  if (interaction === null) return ''
  const kind =
    interaction.kind === 'interception'
      ? '防空拦截'
      : interaction.kind === 'barrage'
        ? '轰炸'
        : '战斗'
  const step = teamInteractionStepLabel.value
  const targetLabel =
    interaction.kind === 'interception'
      ? `应答：${seatLabel(interaction.targetSeatId)}`
      : `目标：${seatLabel(interaction.targetSeatId)}`
  return (
    `交互：${seatLabel(interaction.initiatorSeatId)} → ${targetLabel}` +
    ` · ${kind}${step === '' ? '' : ` · ${step}`} · 当前：${seatLabel(interaction.activeSeatId)}`
  )
})
/** 拦截结束后的持久横幅：实际由哪一席升空，交互收束后仍留在房间栏。 */
const teamLastInteractionLine = computed<string>(() => {
  const last = online.teamLastInteraction
  if (last === null || last.kind !== 'interception') return ''
  const actual =
    last.interceptorSeatId !== undefined
      ? seatLabel(last.interceptorSeatId)
      : '无实际拦截席（已放弃）'
  return `上次拦截：${actual}${last.interceptorUnitId === undefined ? '' : ' · 升空 1 架'}`
})

function seatLabel(seatId: string): string {
  const seat = online.teamSeats.find((item) => item.seatId === seatId)
  if (seat === undefined) return seatId
  const side = seat.side === 'axis' ? '轴心' : '苏联'
  const command = seat.command === 'north' ? '北' : '南'
  const owner =
    seat.ai === true ? 'AI 补位' : seat.proxy === true ? '同方兼控' : (seat.playerId ?? '空席')
  return `${owner}（${side}${command}）`
}

async function runTeamAction(action: () => Promise<boolean>): Promise<void> {
  if (teamBusy.value) return
  teamBusy.value = true
  try {
    await action()
  } finally {
    teamBusy.value = false
  }
}

/** 房间名单里只给本客户端持有的补位席显示撤销入口。 */
function releaseSeatNow(seatId: string): void {
  void runTeamAction(() => online.releaseSeat(seatId as OnlineSeatId))
}
</script>

<template>
  <div class="online" :class="`online--${props.variant}`">
    <!-- 房主/客人：房间信息与成员 -->
    <template v-if="online.active">
      <p class="online__room">
        <strong>{{ online.roomName }}</strong>
        <span class="online__dot">·</span>
        <span class="num">{{ online.roomCode }}</span>
        <span class="online__dot">·</span>
        你执 <strong>{{ online.mySideLabel }}</strong>
        <span class="online__dot">·</span>
        {{ online.transportKind }}
      </p>
      <p class="online__status" role="status">{{ online.statusLabel }}</p>
      <section v-if="rosterRows.length > 0" class="online__roster" aria-label="房间成员">
        <p class="online__roster-head">
          <strong>房间成员</strong>
          <span class="num">
            {{ online.roomPlayerCount }} / {{ roomCapacity }}
            <template v-if="online.observerPresent"> · 观察 1</template>
          </span>
        </p>
        <ul class="online__roster-list">
          <li v-for="row in rosterRows" :key="row.key" class="online__roster-row">
            <span class="online__roster-seat">{{ row.label }}</span>
            <span class="online__roster-player num">{{ row.playerId ?? '空席' }}</span>
            <span v-if="row.mine" class="online__roster-tag">你</span>
            <span v-if="row.host" class="online__roster-tag">房主</span>
            <BaseButton
              v-if="row.releaseable"
              class="online__roster-release"
              variant="ghost"
              size="sm"
              data-testid="release-agent-seat"
              :aria-label="`撤销 ${row.label} 的补位`"
              :disabled="teamBusy"
              @click="releaseSeatNow(row.key)"
            >
              撤销补位
            </BaseButton>
          </li>
          <li v-if="online.observerId !== null" class="online__roster-row">
            <span class="online__roster-seat">观察者</span>
            <span class="online__roster-player num">{{ online.observerId }}</span>
            <span v-if="online.isObserver" class="online__roster-tag">你</span>
          </li>
        </ul>
      </section>
      <p v-if="online.isObserver" class="online__hint">
        观察者只读：可看双方盘面与聊天，不能操作单位、写初设或发聊天。
      </p>
      <p v-else-if="waitingForHost && online.host && !roomFull" class="online__hint">
        <template v-if="canFillSeats">
          还有空席：点“空席补位”让 AI 或同方兼控接手，也可以等玩家从大厅加入。
        </template>
        <template v-else> 空席在对方席位：等对方补位，或等持该席的玩家从大厅加入。 </template>
      </p>
      <p v-else-if="waitingForHost && online.host && roomFull" class="online__hint">
        房间已满，各席已就座。去选剧本并进入初设。
      </p>
      <p v-else-if="waitingForHost && online.host" class="online__hint">
        <template v-if="online.lobbyScenarioId">
          剧本已选定，进入初设后双方各自布设本方；对方会自动进入棋桌。
        </template>
        <template v-else>
          房间已建立。去选剧本并进入初设；双方各自布设本方，不需要你替对方落子。
        </template>
      </p>
      <p v-else-if="waitingForHost" class="online__hint">
        等待房主选择剧本并进入初设；开始时你会自动进入棋桌布设本方。
      </p>
      <p v-else-if="online.stage === 'setup'" class="online__hint">
        双方各自布设本方，按先后手自动交棒；只有当前布设方能操作。两方确认后由房主完成初设并开局。
      </p>
      <p v-else class="online__hint">
        视角已锁定为你执的一方；对方先提交时，本地未提交的步骤会提示重做。
      </p>
      <section v-if="teamLive" class="online__team" data-testid="online-team-window">
        <p class="online__team-line">
          <strong>2v2 团队房</strong>
          <span class="num"> · 4 席</span>
        </p>
        <p v-if="online.stage === 'setup' && !online.isObserver" class="online__team-info num">
          初设方：{{ online.mySideLabel }} · 本席确认
          {{ setupReady ? '已确认' : '未确认' }}
        </p>
        <p v-else-if="online.stage === 'setup'" class="online__team-info num">
          初设进行中 · 观察者只读
        </p>
        <p v-else class="online__team-info num">
          当前窗口：{{ teamWindowSeatLabel }} ·
          {{
            teamWindow?.segmentDone === true
              ? '本环节两窗口已完成'
              : `第 ${teamWindow?.windowIndex ?? 1} 窗口`
          }}
        </p>
        <p v-if="teamTransferLine !== ''" class="online__team-info num">
          本回合开始：{{ teamTransferLine }}
        </p>
        <p v-if="teamLive" class="online__team-info num">
          算子环：N 北席 · S 南席 · 紫虚 待移交 · 灰虚 3.4 冻结
        </p>
        <p v-if="teamLive" class="online__team-info num" data-testid="interception-mode-line">
          拦截应答：{{ online.teamInterceptionMode === 'primary' ? '固定北席一人' : '两席协商' }}
        </p>
        <p v-if="agentSeatLine !== ''" class="online__team-info num" data-testid="seat-agent-line">
          {{ agentSeatLine }} · 由本机代打
        </p>
        <p v-if="aiSeatStatus !== ''" class="online__team-info num" data-testid="ai-seat-status">
          {{ aiSeatStatus }}
        </p>
        <p v-if="online.teamInteraction !== null" class="online__team-info num">
          {{ teamInteractionLine }}
        </p>
        <p v-if="teamInteractionParticipants !== ''" class="online__team-info num">
          参与：{{ teamInteractionParticipants }}
        </p>
        <p
          v-if="online.teamInteraction === null && teamLastInteractionLine !== ''"
          class="online__team-info num"
        >
          {{ teamLastInteractionLine }}
        </p>
        <AirTeamInterception v-if="teamAirInteractionActive" />
        <div class="online__team-actions">
          <BaseButton
            v-if="canFillSeats"
            variant="secondary"
            size="sm"
            data-testid="fill-empty-seats"
            :disabled="teamBusy"
            @click="runTeamAction(online.fillEmptySeats)"
          >
            空席补位
          </BaseButton>
          <BaseButton
            v-if="online.stage === 'setup' && online.isSetupSeat && !setupReady"
            variant="primary"
            size="sm"
            :disabled="teamBusy"
            @click="runTeamAction(online.markSetupReady)"
          >
            确认本方初设
          </BaseButton>
          <BaseButton
            v-if="canCompleteReinforcement"
            variant="primary"
            size="sm"
            :disabled="teamBusy"
            @click="runTeamAction(online.completeTeamReinforcement)"
          >
            完成增援段
          </BaseButton>
          <BaseButton
            v-else-if="canAdvanceWindow"
            variant="secondary"
            size="sm"
            :disabled="teamBusy"
            @click="runTeamAction(online.advanceTeamWindow)"
          >
            完成本席窗口
          </BaseButton>
          <span v-if="teamWindow?.segmentDone === true" class="muted num">
            等待推进到下一环节
          </span>
        </div>
      </section>
      <OnlineChat />
      <div class="online__actions">
        <BaseButton v-if="online.remote" variant="secondary" size="sm" @click="online.refreshNow()">
          立即同步
        </BaseButton>
        <BaseButton variant="ghost" size="sm" @click="online.leaveRoom()">离开联机</BaseButton>
      </div>
      <p v-if="online.notice" class="online__note">{{ online.notice }}</p>
      <p v-if="online.errorLabel" class="online__error">{{ online.errorLabel }}</p>
    </template>

    <template v-else>
      <p class="online__hint">本局未联机。返回开始台进入联机大厅，设 ID 后建房或加入。</p>
    </template>
  </div>
</template>

<style scoped>
.online {
  display: grid;
  gap: var(--space-2);
  max-width: 420px;
}

/* 选剧本页没有棋桌设置的 section 外壳，房间块自己收成一张同款纸片。 */
.online--scenario {
  padding: var(--space-3) var(--space-4);
  border: 1px solid var(--color-command-line);
  border-radius: var(--radius-lg);
  background: var(--color-command-panel);
}

.online__hint,
.online__room,
.online__status,
.online__note,
.online__error {
  margin: 0;
  font-size: var(--text-sm);
  line-height: 1.5;
}

.online__hint {
  color: var(--color-command-muted);
}

.online__room {
  color: var(--color-command-ink);
}

.online__dot {
  padding-inline: var(--space-1);
  color: var(--color-command-muted);
}

.online__status {
  color: var(--color-command-teal);
}

.online__note {
  color: var(--color-command-muted);
}

.online__error {
  color: var(--color-danger);
}

.online__roster {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-2) 0;
  border-top: 1px dashed var(--color-command-line);
  border-bottom: 1px dashed var(--color-command-line);
}

.online__roster-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin: 0;
  font-size: var(--text-sm);
  line-height: 1.5;
}

.online__roster-list {
  display: grid;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.online__roster-row {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  min-height: 1.5em;
  font-size: var(--text-sm);
  line-height: 1.5;
}

.online__roster-seat {
  flex: 0 0 auto;
  min-width: 4.5em;
  color: var(--color-command-muted);
}

.online__roster-player {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--color-command-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.online__roster-tag {
  flex: 0 0 auto;
  padding-inline: var(--space-1);
  color: var(--color-command-teal);
  font-size: var(--text-xs);
}

.online__roster-release {
  flex: 0 0 auto;
  height: auto;
  min-height: 0;
  padding: 0 var(--space-1);
  font-size: var(--text-xs);
  line-height: 1.5;
}

.online__team {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-2) 0;
  border-top: 1px dashed var(--color-command-line);
  border-bottom: 1px dashed var(--color-command-line);
}

.online__team-line,
.online__team-info {
  margin: 0;
  font-size: var(--text-sm);
  line-height: 1.5;
}

.online__team-info {
  color: var(--color-command-muted);
}

.online__team-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.online__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
