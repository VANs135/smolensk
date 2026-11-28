<script setup lang="ts">
import { computed, ref } from 'vue'

import { AIR_INTERACTION_STEP_LABELS, BARRAGE_STEP_LABELS, BATTLE_SEQUENCE } from '@/engine/rules'
import { AirTeamInterception } from '@/components/air'
import { BaseButton } from '@/components/base'
import { ONLINE_SEAT_META } from '@/net/online-types'
import { useOnlineStore, useWorkbenchStore } from '@/stores'

const props = withDefaults(defineProps<{ variant?: 'game' | 'scenario' }>(), {
  variant: 'game',
})

const online = useOnlineStore()
const workbench = useWorkbenchStore()
const copied = ref(false)
const teamBusy = ref(false)

const waitingForHost = computed<boolean>(() => online.stage === 'lobby')

/** 房间席位的公开名单：双人房列房主/客人，2v2 列四席；所有玩家同屏可见。 */
const rosterRows = computed<
  { key: string; label: string; playerId: string | null; mine: boolean; host: boolean }[]
>(() => {
  const room = online.room
  if (!online.active || room === null) return []
  if (online.isTeamRoom) {
    return online.teamSeats.map((seat) => ({
      key: seat.seatId,
      label: ONLINE_SEAT_META[seat.seatId].commandLabel,
      playerId: seat.playerId,
      mine: seat.seatId === online.mySeatId,
      host: seat.playerId !== null && seat.playerId === room.hostId,
    }))
  }
  return [
    {
      key: 'host',
      label: '房主',
      playerId: room.hostId,
      mine: online.host,
      host: true,
    },
    {
      key: 'guest',
      label: '客人',
      playerId: room.guestId,
      mine: !online.host,
      host: false,
    },
  ]
})
const roomCapacity = computed<number>(() => (online.isTeamRoom ? 4 : 2))
const roomFull = computed<boolean>(() => online.roomPlayerCount >= roomCapacity.value)

const teamLive = computed<boolean>(() => online.active && online.isTeamRoom)
/** 2v2 防空交互窗在房间栏也显示一份：目标席通常没有发起席的空军任务面板。 */
const teamAirInteractionActive = computed<boolean>(
  () => teamLive.value && online.teamInteraction?.kind === 'interception',
)
const teamWindow = computed(() => {
  const state = online.room?.state
  return state !== undefined && 'team' in state ? state.team : undefined
})
const teamWindowSeatLabel = computed<string>(() => {
  if (online.teamInteraction !== null) return seatLabel(online.teamInteraction.activeSeatId)
  const windowSeatId = online.teamWindowSeatId
  return windowSeatId === null ? '未开窗' : seatLabel(windowSeatId)
})
const setupReady = computed<boolean>(() => {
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
    online.teamInteraction === null,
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
    const labels: Record<string, string> = {
      'ask-primary': '拦截询问 1/2（目标主守席）',
      'ask-secondary': '拦截询问 2/2（同方另一席）',
      'choose-interceptor': '请目标主守席从 2 个提名中选 1 架',
      done: '拦截应答已汇总',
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
  return (
    `交互：${seatLabel(interaction.initiatorSeatId)} → ${seatLabel(interaction.targetSeatId)}` +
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
  return `${seat.playerId ?? '空席'}（${side}${command}）`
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

async function copyInvite(): Promise<void> {
  if (online.inviteUrl === '') return
  try {
    await navigator.clipboard.writeText(online.inviteUrl)
    copied.value = true
    setTimeout(() => {
      copied.value = false
    }, 1800)
  } catch {
    // 无剪贴板权限时保留只读链接，玩家可手动选中。
  }
}
</script>

<template>
  <div class="online" :class="`online--${props.variant}`">
    <!-- 房主/客人：房间信息与邀请 -->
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
          <span class="num">{{ online.roomPlayerCount }} / {{ roomCapacity }}</span>
        </p>
        <ul class="online__roster-list">
          <li v-for="row in rosterRows" :key="row.key" class="online__roster-row">
            <span class="online__roster-seat">{{ row.label }}</span>
            <span class="online__roster-player num">{{ row.playerId ?? '空席' }}</span>
            <span v-if="row.mine" class="online__roster-tag">你</span>
            <span v-if="row.host" class="online__roster-tag">房主</span>
          </li>
        </ul>
      </section>
      <p v-if="waitingForHost && online.host && roomFull" class="online__hint">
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
        <p v-if="online.stage === 'setup'" class="online__team-info num">
          初设方：{{ online.mySideLabel }} · 本席确认
          {{ setupReady ? '已确认' : '未确认' }}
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
      <template v-if="!roomFull">
        <label class="online__label" for="online-invite">邀请链接（不含密码）</label>
        <input
          id="online-invite"
          class="online__input"
          readonly
          :value="online.inviteUrl"
          @focus="($event.target as HTMLInputElement).select()"
        />
      </template>
      <div class="online__actions">
        <BaseButton v-if="!roomFull" variant="secondary" size="sm" @click="copyInvite">
          {{ copied ? '已复制' : '复制邀请' }}
        </BaseButton>
        <BaseButton v-if="online.remote" variant="secondary" size="sm" @click="online.refreshNow()">
          立即同步
        </BaseButton>
        <BaseButton variant="ghost" size="sm" @click="online.leaveRoom()">离开联机</BaseButton>
      </div>
      <p v-if="!roomFull" class="online__note">
        房间密码不在邀请链接里，请单独发给对手；大厅列表也不会显示密码。
      </p>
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

.online__label {
  margin-top: var(--space-1);
  color: var(--color-command-muted);
  font-size: var(--text-xs);
}

.online__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.online__input {
  box-sizing: border-box;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-rule);
  border-radius: var(--radius-sm);
  background: var(--color-panel);
  color: var(--color-command-ink);
  font: inherit;
  font-size: var(--text-sm);
}

.online__input:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}
</style>
