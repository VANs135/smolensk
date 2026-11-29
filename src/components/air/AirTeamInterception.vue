<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { BaseButton, BaseTag, RuleTip } from '@/components/base'
import { CounterPicker, type CounterPickerItem } from '@/components/game'
import { counterImageUrlOf, hexLabel, useOnlineStore, useWorkbenchStore } from '@/stores'

/**
 * 2v2 防空拦截应答（方案 §6.4.3）
 *
 * 默认 `primary`：只问目标主守席（主席位），一人表态即收束；房间创建时也可选
 * `both`，才再问同方另一席。两席都接受仍只升空 1 架，由目标主守席在两项提名中
 * 二选一。真实升空仍走既有的 `declareInterceptionNow()`，本组件只负责询问、提名与收束。
 */

const online = useOnlineStore()
const workbench = useWorkbenchStore()

/** 本席可提名的拦截机；只用于本席应答，其他席看到的提名来自房间交互。 */
const interceptorItems = computed<readonly CounterPickerItem[]>(() =>
  workbench.airInterceptorCandidates.map((air) => ({
    id: air.instanceId,
    imageUrl: counterImageUrlOf(air),
    name: `${air.name}（ACV ${air.airCombatRating}）@ ${hexLabel(air.hex)}`,
    selected: workbench.airInputs.interceptorId === air.instanceId,
    hex: air.hex,
  })),
)

function hoverAir(id: string | null): void {
  const item = interceptorItems.value.find((air) => air.id === id)
  workbench.setHoverHex(item?.hex ?? null)
}

const teamInterception = computed(() =>
  online.isTeamRoom && online.teamInteraction?.kind === 'interception'
    ? online.teamInteraction
    : null,
)
const teamInterceptionStep = computed(() => teamInterception.value?.step ?? '')
const teamInterceptionBoth = computed<boolean>(() => online.teamInterceptionMode === 'both')
const teamInterceptionStepLabel = computed<string>(() => {
  switch (teamInterceptionStep.value) {
    case 'ask-primary':
      return teamInterceptionBoth.value
        ? '拦截询问 1/2：目标主守席'
        : '拦截询问：主席位（目标主守席）'
    case 'ask-secondary':
      return '拦截询问 2/2：同方另一席'
    case 'choose-interceptor':
      return '两席都接受：目标主守席二选一'
    case 'done':
      return teamInterceptionBoth.value ? '应答已汇总' : '主席位应答已记录'
    default:
      return teamInterceptionStep.value
  }
})
const teamInterceptionMine = computed<boolean>(() => {
  const interaction = teamInterception.value
  if (interaction === null || !online.isInteractionSeat) return false
  /*
   * 不能拿 `mySeatId` 比：同方兼控席的 playerId 是 null，本席仍在北席；
   * `writeSeatId` 才是按 interaction.activeSeatId 解析后的“这一拍该谁写”。
   */
  return online.writeSeatId === interaction.activeSeatId
})
const teamInterceptionResponses = computed(
  () => teamInterception.value?.interceptionResponses ?? [],
)
const teamNominationDeclared = ref(false)
const teamNominationId = ref<string | null>(null)
const teamInterceptionBusy = ref(false)
const teamNominationItems = computed<readonly CounterPickerItem[]>(() =>
  interceptorItems.value.map((item) => ({ ...item, selected: item.id === teamNominationId.value })),
)
const teamInterceptionResponseLine = computed<string>(() => {
  if (teamInterceptionResponses.value.length === 0) return ''
  return teamInterceptionResponses.value
    .map((response) => {
      if (!response.declared) return `${teamSeatName(response.seatId)}：放弃`
      const fighter = workbench.airUnits.find((air) => air.instanceId === response.fighterId)
      return `${teamSeatName(response.seatId)}：拦截 ${fighter?.name ?? response.fighterId}`
    })
    .join(' · ')
})
const teamInterceptionChoices = computed<
  readonly { seatId: string; fighterId: string; label: string }[]
>(() =>
  teamInterceptionResponses.value.flatMap((response) =>
    response.declared && response.fighterId !== undefined
      ? [
          {
            seatId: response.seatId,
            fighterId: response.fighterId,
            label: `${
              workbench.airUnits.find((air) => air.instanceId === response.fighterId)?.name ??
              response.fighterId
            }（提名：${teamSeatName(response.seatId)}）`,
          },
        ]
      : [],
  ),
)
/** 交互对象变化（含同回合重开同一目标）时重置本席临时提名，避免上一场残留。 */
watch(
  () => teamInterception.value,
  () => {
    teamNominationDeclared.value = false
    teamNominationId.value = null
  },
  { immediate: true },
)
/** 席位显示名（拦截横幅与提名归属共用）。 */
function teamSeatName(seatId: string): string {
  const seat = online.teamSeats.find((item) => item.seatId === seatId)
  if (seat === undefined) return seatId
  const owner =
    seat.ai === true ? 'AI 补位' : seat.proxy === true ? '同方兼控' : (seat.playerId ?? '空席')
  return `${owner}（${seat.side === 'axis' ? '轴心' : '苏联'}${
    seat.command === 'north' ? '北' : '南'
  }）`
}
async function respondTeamInterceptionNow(declared: boolean): Promise<void> {
  if (teamInterceptionBusy.value) return
  teamInterceptionBusy.value = true
  try {
    await online.respondTeamInterception(declared, declared ? teamNominationId.value : null)
  } finally {
    teamInterceptionBusy.value = false
  }
}
async function chooseTeamInterceptorNow(fighterId: string): Promise<void> {
  if (teamInterceptionBusy.value) return
  teamInterceptionBusy.value = true
  try {
    await online.chooseTeamInterceptor(fighterId)
  } finally {
    teamInterceptionBusy.value = false
  }
}
async function finalizeTeamInterceptionNow(): Promise<void> {
  if (teamInterceptionBusy.value) return
  teamInterceptionBusy.value = true
  try {
    await online.finalizeTeamInterception()
  } finally {
    teamInterceptionBusy.value = false
  }
}
</script>

<template>
  <p class="num">
    <BaseTag kind="warning">2v2 防空拦截</BaseTag>
    {{ teamInterceptionStepLabel }}。
    <template v-if="teamInterceptionBoth">
      目标主守席先问，无论接受还是放弃都要再问同方另一席；两席都接受仍只升空 1
      架，由目标主守席二选一。
    </template>
    <template v-else>
      只由目标主守席（主席位）一人应答；接受则提名 1 架，放弃则直接进入自动防空。
    </template>
    <RuleTip rule="14.5">每任务只能拦截一次；不强制拦截，一次仅一架战斗机。</RuleTip>
  </p>
  <p v-if="teamInterceptionResponseLine !== ''" class="num">
    <BaseTag kind="neutral">已答</BaseTag>
    {{ teamInterceptionResponseLine }}
  </p>
  <template v-if="teamInterceptionMine">
    <template
      v-if="teamInterceptionStep === 'ask-primary' || teamInterceptionStep === 'ask-secondary'"
    >
      <p class="num">
        轮到你应答：{{ teamSeatName(teamInterception?.activeSeatId ?? '') }}。候选为全方激活战斗机。
      </p>
      <p v-if="interceptorItems.length === 0" class="muted">
        无候选，自动放弃；仍需记录本席应答后进入{{
          teamInterceptionBoth ? '下一席询问' : '自动防空'
        }}。
      </p>
      <template v-else>
        <label class="field">
          <input v-model="teamNominationDeclared" type="checkbox" />
          本席宣布拦截（14.5：不强制）
        </label>
        <CounterPicker
          v-if="teamNominationDeclared"
          title="本席提名 1 架拦截机（14.5）"
          :hint="
            teamInterceptionBoth
              ? '两席各可提名 1 架；两席都接受时仍只升空 1 架'
              : '由主席位提名 1 架；接受后直接进入防空结算'
          "
          :items="teamNominationItems"
          :size="32"
          @pick="teamNominationId = $event"
          @hover="hoverAir"
        />
      </template>
      <div class="row">
        <BaseButton
          v-if="interceptorItems.length > 0"
          variant="primary"
          size="sm"
          :disabled="teamInterceptionBusy || !teamNominationDeclared || teamNominationId === null"
          @click="respondTeamInterceptionNow(true)"
        >
          记录本席拦截
        </BaseButton>
        <BaseButton
          variant="secondary"
          size="sm"
          :disabled="teamInterceptionBusy"
          @click="respondTeamInterceptionNow(false)"
        >
          {{ interceptorItems.length === 0 ? '无候选，记录放弃' : '本席放弃拦截' }}
        </BaseButton>
      </div>
    </template>
    <template v-else-if="teamInterceptionStep === 'choose-interceptor'">
      <p class="num">两席都接受；请你在两项提名中选 1 架，另一项作废。</p>
      <div class="row">
        <BaseButton
          v-for="choice in teamInterceptionChoices"
          :key="`${choice.seatId}:${choice.fighterId}`"
          variant="secondary"
          size="sm"
          :disabled="teamInterceptionBusy"
          @click="chooseTeamInterceptorNow(choice.fighterId)"
        >
          {{ choice.label }}
        </BaseButton>
      </div>
    </template>
    <template v-else-if="teamInterceptionStep === 'done'">
      <p class="num">
        {{ teamInterceptionBoth ? '两席应答已汇总' : '主席位应答已记录' }}。实际拦截机：
        {{
          teamInterception?.interceptorUnitId === undefined
            ? '无（放弃拦截，进入自动防空）'
            : (workbench.airUnits.find(
                (air) => air.instanceId === teamInterception?.interceptorUnitId,
              )?.name ?? teamInterception.interceptorUnitId)
        }}
        <template v-if="teamInterception?.interceptorSeatId !== undefined">
          （实际拦截席：{{ teamSeatName(teamInterception.interceptorSeatId) }}）
        </template>
      </p>
      <BaseButton
        variant="primary"
        size="sm"
        :disabled="teamInterceptionBusy"
        @click="finalizeTeamInterceptionNow()"
      >
        确认并进入防空
      </BaseButton>
    </template>
  </template>
  <p v-else class="muted">
    等待 {{ teamSeatName(teamInterception?.activeSeatId ?? '') }} 作答；其他席只读。
  </p>
</template>
