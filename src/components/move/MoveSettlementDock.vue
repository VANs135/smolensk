<script setup lang="ts">
import { computed } from 'vue'

import { BaseButton, BaseTag } from '@/components/base'
import { CounterPicker, type CounterPickerItem } from '@/components/game'
import { counterImageUrlOf, hexLabel, useWorkbenchStore } from '@/stores'

/**
 * p48 · 移动结算（6.1）430 浮窗正文
 *
 * 只在「已经开拔、没有突袭待决」的单纯移动态出现：
 * 一行编组阵列、一行上一步路径、一行额度账、窗脚三个收束键。
 * 开拔前勾选与突袭参战仍走完整 MovePanel；本组件不判规则，只转发既有入口。
 */
const workbench = useWorkbenchStore()

const moving = computed(() => workbench.moveUnits.filter((unit) => !unit.movementEnded))
const lead = computed(() => moving.value[0] ?? null)
const budget = computed(() =>
  lead.value === null
    ? null
    : (workbench.moveBudgetRows.find((row) => row.instanceId === lead.value?.instanceId) ?? null),
)
const items = computed<readonly CounterPickerItem[]>(() =>
  moving.value.map((unit) => ({
    id: unit.instanceId,
    imageUrl: counterImageUrlOf(unit),
    name:
      `${unit.name}（已耗 ${unit.mpSpent} MP @ ${hexLabel(unit.hex)}` +
      `${budget.value === null ? '' : `｜剩余 ${budget.value.remaining} MP`}）`,
    selected: false,
    hex: unit.hex,
  })),
)
const lastStep = computed(() => workbench.lastStep)

function hoverUnit(id: string | null): void {
  const unit = id === null ? null : (workbench.units.find((item) => item.instanceId === id) ?? null)
  workbench.setHoverHex(unit?.hex ?? null)
}
</script>

<template>
  <div class="msd">
    <p class="msd__lede">移动编组 · {{ moving.length }} 枚</p>

    <CounterPicker
      :items="items"
      :size="40"
      :max-rows="1"
      @pick="workbench.dropUnitFromMove($event)"
      @hover="hoverUnit"
    />

    <p v-if="lastStep !== null" class="msd__path num">
      <BaseTag kind="success">{{ lastStep.rules.join(' / ') }}</BaseTag>
      {{ hexLabel(lastStep.from) }} → {{ hexLabel(lastStep.to) }}｜{{ lastStep.costText }}
    </p>
    <p v-else class="msd__path num msd__muted">等待第一步</p>

    <p v-if="budget !== null" class="msd__ledger num">
      路径 1 格 · 累计 {{ budget.spent }} · 剩 {{ budget.remaining }}
    </p>

    <footer class="msd__foot">
      <BaseButton
        v-if="workbench.canUndoStep"
        variant="secondary"
        size="sm"
        class="msd__btn"
        @click="workbench.undoLastStep()"
      >
        撤销一步
      </BaseButton>
      <BaseButton
        variant="primary"
        size="sm"
        class="msd__btn"
        @click="workbench.finishMove()"
      >
        结束移动
      </BaseButton>
      <BaseButton
        v-if="workbench.canAbortMove"
        variant="secondary"
        size="sm"
        class="msd__btn"
        @click="workbench.abortMoveNow()"
      >
        放弃本次移动
      </BaseButton>
    </footer>
  </div>
</template>

<style scoped>
.msd {
  display: grid;
  grid-template-rows: auto auto auto auto 39px;
  gap: 6px;
}

.msd__lede,
.msd__path,
.msd__ledger {
  margin: 0;
  font-size: var(--text-xs);
  line-height: 16px;
}

.msd__lede {
  color: var(--color-muted);
  font-size: var(--text-xs);
}

.msd__path {
  display: flex;
  align-items: center;
  gap: 4px;
}

.msd__muted {
  color: var(--color-muted);
}

.msd__foot {
  display: flex;
  gap: 4px;
  padding-top: 6px;
  border-top: 1px solid var(--color-cold-line);
}

.msd__btn {
  flex: 1;
  min-width: 0;
}
</style>
