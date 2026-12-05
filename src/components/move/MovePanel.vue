<script setup lang="ts">
import { computed } from 'vue'

import { BaseButton } from '@/components/base'
import { hexLabel, useWorkbenchStore } from '@/stores'

/**
 * **移动 / 突袭的收束条**（2026-12-05，用户第三次收口）
 *
 * 用户原话：「移动窗就留一个小窗口，两个按钮就行了，现在的窗口挡屏幕太严重了；
 * 点击格子下方就展示堆叠栏，玩家可以在地图或堆叠栏里选单位和菜单操作。」
 *
 * 于是本组件从"整块操作链"缩成**一条收束条**：一行状态 + 收束键。
 * 原先挂在这里的东西落户到别处：
 *   · 6.1f 取子 / 放下 → 下方堆叠栏（`StackTray` 的 chip：左键勾选/放下、右键该枚菜单）；
 *   · 8.1g/h 参突 / 留驻 → 同上（点掉一枚＝它留驻并就地停下，不再设菜单项）；
 *   · 12.5a 缺油、4.5a 停车、上一步结论 → 只留**一行**状态，不铺段落；
 *   · 「放弃本次移动」→ 窗上 × / Esc（`cancelSession` 已按 `canAbortMove` 分流），不重复一个按钮。
 *
 * ★ 2026-12-05 晚（用户第二次收口）：**「结束移动」按钮也撤了**——
 *   「玩家在移动时，如果单位停在某个格子时，玩家点击该单位堆叠栏或者地图上的图片即可停止移动」。
 *   故一次移动怎么收束只说一件事：把还在走的算子逐个点掉（点最后一枚即收束）；这里只剩
 *   撤销一步与 13.2a 的显式暂停。
 *
 * 分层纪律（CODE_SPEC）：本组件不做任何规则计算，判据与措辞全部来自 store。
 */
const workbench = useWorkbenchStore()

/** 允许移动的环节名（取 `ACTION_GATES` 投影，不在模板里写死） */
const segmentLabels = computed(() =>
  workbench
    .segmentLabelsOfAction('move.order')
    .map((label) => `「${label}」`)
    .join('、'),
)

/**
 * 屏上唯一的一行状态，按"此刻最该知道的那件事"排优先级：
 * 结算中 → 本环节不可移动 → 12.5a 不能动的原因 → 4.5a 停车待决 → 上一步。
 * （待开拔的枚数不占这一行：标题里已经写着 `已选 N 枚待开拔`。）
 */
const status = computed<string | null>(() => {
  if (workbench.settlementInProgress !== null)
    return `${workbench.settlementInProgress.rule} 结算中，暂不可移动`
  if (!workbench.actionAllowedNow('move.order'))
    return `本环节不可移动（仅 ${segmentLabels.value}）`
  const block = workbench.movePickBlockNote
  if (block !== null && workbench.moveInteraction === null) return `${block.rule} ${block.text}`
  const held = workbench.overrunZocHeld
  if (held !== null)
    return `4.5a 突袭进入 ${hexLabel(held)}：不得离开，须再突袭，不突袭就在堆叠栏点它停下`
  const step = workbench.lastStep
  if (step !== null) return `${hexLabel(step.from)} → ${hexLabel(step.to)}｜${step.costText}`
  // 待开拔的枚数已在标题上（`移动准备（6.1）：已选 N 枚待开拔`）⇒ 这里不再重复一句
  return null
})

/**
 * 13.2a：本次移动里有运输点数且尚未结束时，才给「暂停」这一个显式入口
 * （13.2f 装卸不再以暂停为前置；这个键只保留"显式搁置、之后再继续"的语义）。
 */
const canPauseTransport = computed(() => {
  const interaction = workbench.moveInteraction
  if (interaction === null || interaction.finished) return false
  return workbench.moveUnits.some(
    (unit) =>
      !unit.movementEnded &&
      !unit.isCombat &&
      unit.noncombatTransport > 0 &&
      unit.noncombatKind !== 'organic_truck',
  )
})
</script>

<template>
  <div class="mv">
    <p v-if="status !== null" class="mv__line">{{ status }}</p>
    <div v-if="workbench.canUndoStep || canPauseTransport" class="mv__row">
      <BaseButton
        v-if="workbench.canUndoStep"
        variant="secondary"
        size="sm"
        @click="workbench.undoLastStep()"
      >
        撤销一步
      </BaseButton>
      <BaseButton
        v-if="canPauseTransport"
        variant="ghost"
        size="sm"
        @click="workbench.pauseTransportMove()"
      >
        暂停（13.2a）
      </BaseButton>
    </div>
  </div>
</template>

<style scoped>
.mv {
  display: grid;
  gap: 4px;
}

/* 一行状态：等宽、可以截断，绝不换行铺段落（用户：面板不留说明段落） */
.mv__line {
  margin: 0;
  overflow: hidden;
  color: var(--color-muted);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  line-height: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mv__row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.mv__row > * {
  flex: 1 1 auto;
  min-width: 0;
}
</style>
