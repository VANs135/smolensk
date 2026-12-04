<script setup lang="ts">
import { computed } from 'vue'

import { BaseButton } from '@/components/base'
import { counterImageUrlOf, hexLabel, useWorkbenchStore } from '@/stores'

/**
 * p47 · 盒内动作（死亡堆）430 浮窗正文
 *
 * 只画三行：在册阵列 / 选中结算 / 窗脚两个动作。判据与执行全在 store：
 * 选中走 `pickDeadPileUnitNow`，动作清单走 `deadPileActionsOf`，
 * 组件不重算合法性，也不改写条款号。
 */
const workbench = useWorkbenchStore()

const sideLabel = computed(() => (workbench.activeSide === 'soviet' ? '苏' : '轴'))
const units = computed(() =>
  workbench.deadPile.filter((unit) => unit.side === workbench.activeSide),
)
const selectedId = computed(() => workbench.deadPilePickId)
const selected = computed(
  () => units.value.find((unit) => unit.instanceId === selectedId.value) ?? null,
)
const actions = computed(() =>
  selectedId.value === '' ? [] : workbench.deadPileActionsOf(selectedId.value),
)
const selectedStats = computed(() =>
  selected.value !== null && 'raw' in selected.value
    ? `${selected.value.raw.attack} ${selected.value.raw.ar}`
    : '—',
)

function run(key: string): void {
  if (selectedId.value === '') return
  workbench.runDeadPileActionNow(
    selectedId.value,
    key as Parameters<typeof workbench.runDeadPileActionNow>[1],
  )
}
</script>

<template>
  <div class="dp">
    <p class="dp__lede">
      <span>在册 · {{ sideLabel }}</span>
      <span class="num">{{ units.length }} 枚 · 已选 {{ selected === null ? 0 : 1 }}</span>
    </p>

    <div class="dp__grid" role="listbox" aria-label="死亡堆在册算子">
      <button
        v-for="unit in units"
        :key="unit.instanceId"
        type="button"
        class="dp__unit"
        :class="{ 'dp__unit--on': unit.instanceId === selectedId }"
        :title="`${unit.name} @ ${hexLabel(unit.hex)}`"
        :aria-selected="unit.instanceId === selectedId"
        @click="workbench.pickDeadPileUnitNow(unit.instanceId)"
      >
        <img
          v-if="counterImageUrlOf(unit) !== null"
          :src="counterImageUrlOf(unit) ?? ''"
          :alt="unit.name"
        />
        <span v-else>{{ unit.name.slice(0, 2) }}</span>
      </button>
      <p v-if="units.length === 0" class="dp__empty">—</p>
    </div>

    <p class="dp__sel">
      <span class="dp__muted">选中 · 军力 · 重建后</span>
      <template v-if="selected !== null">
        <strong>{{ selected.name }}</strong>
        <span class="num">{{ selectedStats }}</span>
      </template>
      <span v-else class="dp__muted">—</span>
    </p>

    <footer class="dp__foot">
      <BaseButton
        v-for="action in actions"
        :key="action.key"
        :variant="action.key === 'deadPile.rebuild' ? 'primary' : 'secondary'"
        size="sm"
        class="dp__btn"
        @click="run(action.key)"
      >
        {{
          action.key === 'deadPile.rebuild'
            ? '重建（13.5，付 Pax/Eq）'
            : action.key === 'deadPile.removeForever'
              ? '永久移除（13.5c）'
              : action.label
        }}
      </BaseButton>
      <BaseButton
        v-if="actions.length === 0"
        variant="secondary"
        size="sm"
        class="dp__btn"
        disabled
      >
        先选一枚
      </BaseButton>
    </footer>
  </div>
</template>

<style scoped>
.dp {
  display: grid;
  grid-template-rows: auto auto auto 39px;
  gap: 6px;
  min-height: 158px;
}

.dp__lede,
.dp__sel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin: 0;
  font-size: var(--text-xs);
  line-height: 16px;
}

.dp__lede > span:first-child,
.dp__muted {
  color: var(--color-muted);
  font-size: var(--text-xs);
}

.dp__grid {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 40px;
  gap: 4px;
  min-height: 40px;
  padding-top: 2px;
  overflow-x: auto;
}

.dp__unit {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 2px solid transparent;
  border-radius: 2px;
  background: var(--color-bg-2);
  color: var(--color-muted);
  font-size: var(--text-xs);
  cursor: pointer;
}

.dp__unit img {
  width: 36px;
  height: 36px;
  display: block;
}

.dp__unit--on {
  border-color: var(--color-panel);
  box-shadow: 0 0 0 1px var(--color-rule);
}

.dp__empty {
  margin: 0;
  color: var(--color-muted);
  font-size: var(--text-xs);
}

.dp__sel strong {
  font-size: var(--text-xs);
  font-weight: 600;
}

.dp__sel .num {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
}

.dp__foot {
  display: flex;
  gap: 4px;
  padding-top: 6px;
  border-top: 1px solid var(--color-cold-line);
}

.dp__btn {
  flex: 1;
  min-width: 0;
}
</style>
