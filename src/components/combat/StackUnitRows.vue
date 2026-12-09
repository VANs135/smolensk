<script setup lang="ts">
/**
 * **按堆叠分行的算子阵列**（战斗 UI 共用）
 *
 * 用户 2026-12-09 三张稿：左栏「进攻堆叠」与「指派损失」都按格分行，行头格号，
 * 算子下面挂 step 血量格。本组件只做**呈现**：选中/压暗/禁用/点数由调用方算好，
 * 点击只上报 `pick`，悬停只上报 `hover`（供地图高亮），不判任何规则。
 */

import { computed } from 'vue'

import { totalStepsOf, type StackRowUnitView, type StackRowView } from './unit-stack-rows'

const props = withDefaults(
  defineProps<{
    rows: readonly StackRowView[]
    /** 行尾是否显示 step 合计（损失窗不显示） */
    showRowTotal?: boolean
    /** 算子边长（px） */
    size?: number
    /** 是否给选中算子加金框（损失窗只要血条红格，不描金框） */
    showSelection?: boolean
    /** 只读阵列：不渲染按钮、点击无效（9.5b 参战攻方回执用） */
    readonly?: boolean
  }>(),
  { showRowTotal: true, size: 40, showSelection: true, readonly: false },
)

const emit = defineEmits<{
  (e: 'pick', id: string): void
  (e: 'hover', id: string | null): void
  /** 右键一枚：由调用方决定开什么菜单（战斗面板用来开 20.0a 拆分） */
  (e: 'context', id: string, event: MouseEvent): void
}>()

/** 行合计只算「在名单里」的单位（未选中＝被剔除，不计入战力） */
function rowSteps(row: StackRowView): number {
  return totalStepsOf(row.units.filter((unit) => unit.selected))
}

/** 血量格总数＝印值军力；没有印值就按「存活或已分配」中的较大值 */
function pipsOf(unit: StackRowUnitView): { total: number; lost: number } {
  const lost = Math.max(0, unit.taken ?? 0)
  const alive = Math.max(0, unit.steps)
  return { total: Math.max(unit.stepsMax ?? 0, alive, lost), lost }
}

function titleOf(unit: StackRowUnitView): string {
  if (unit.title !== undefined) return unit.title
  const base = `${unit.name}｜step ${unit.steps}`
  if (unit.disabledReason !== null && unit.disabledReason !== undefined) {
    return `${base}（${unit.disabledReason}）`
  }
  return base
}

function pick(unit: StackRowUnitView): void {
  if (unit.disabled === true) return
  emit('pick', unit.id)
}

function openContext(unit: StackRowUnitView, event: MouseEvent): void {
  if (props.readonly) return
  emit('context', unit.id, event)
}

/**
 * 已分配的那几点画红：只标**当前存活血条**的最后 `taken` 格
 *
 * 1 step 单位吃 1 点损失时，唯一那格直接变红，不能再多长出一格来。
 */
function pipPending(unit: StackRowUnitView, index: number): boolean {
  const taken = Math.max(0, Math.min(unit.taken ?? 0, unit.steps))
  if (taken === 0) return false
  return index > unit.steps - taken && index <= unit.steps
}

const gridStyle = computed<Record<string, string>>(() => ({
  '--stack-size': `${props.size}px`,
}))
</script>

<template>
  <div class="rows" :style="gridStyle">
    <div v-for="row in rows" :key="row.key" class="rows__row">
      <span class="rows__label num" :title="`堆叠 ${row.label}`">{{ row.label }}</span>
      <div class="rows__units" @pointerleave="emit('hover', null)">
        <div v-for="unit in row.units" :key="unit.id" class="rows__slot">
          <component
            :is="readonly ? 'div' : 'button'"
            class="rows__cell"
            :class="{
              'rows__cell--on': showSelection && unit.selected,
              'rows__cell--dim': unit.dimmed === true && !unit.selected,
              'rows__cell--off': unit.disabled === true && !unit.selected,
              'rows__cell--static': readonly,
            }"
            :type="readonly ? undefined : 'button'"
            :title="titleOf(unit)"
            :aria-label="titleOf(unit)"
            :aria-pressed="readonly ? undefined : unit.selected"
            @click="readonly ? undefined : pick(unit)"
            @contextmenu.prevent="openContext(unit, $event)"
            @mouseenter="emit('hover', unit.id)"
          >
            <img v-if="unit.imageUrl !== null" class="rows__img" :src="unit.imageUrl" alt="" />
            <span v-else class="rows__img rows__img--none" />
          </component>
          <span
            class="rows__pips"
            :title="`step ${unit.steps}${(unit.taken ?? 0) > 0 ? `（已损 ${unit.taken}）` : ''}`"
            aria-hidden="true"
          >
            <i
              v-for="index in pipsOf(unit).total"
              :key="index"
              class="rows__pip"
              :class="{
                'rows__pip--lost': index > unit.steps,
                'rows__pip--pending': pipPending(unit, index),
              }"
            />
            <i v-if="pipsOf(unit).total === 0" class="rows__pip rows__pip--lost" />
          </span>
        </div>
      </div>
      <span v-if="showRowTotal" class="rows__total num">{{ rowSteps(row) }}</span>
    </div>
  </div>
</template>

<style scoped>
.rows {
  /* 默认边长；调用方可用 `size` 覆盖（架构扫描要求变量在这里有定义） */
  --stack-size: 40px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.rows__row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 5px 0 6px;
  border-bottom: 1px solid var(--color-cold-hair);
}

.rows__row:last-child {
  border-bottom: 0;
}

/* 行头：格号（稿里 4107 / 4208 的那一列） */
.rows__label {
  flex: 0 0 42px;
  padding-top: 2px;
  color: var(--color-cold-lock);
  font-size: var(--text-xs);
  letter-spacing: 0.02em;
}

.rows__units {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  gap: 5px;
  min-width: 0;
}

.rows__slot {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: var(--stack-size);
}

.rows__cell {
  position: relative;
  width: var(--stack-size);
  height: var(--stack-size);
  padding: 0;
  border: 2px solid transparent;
  border-radius: var(--radius-sm);
  background: var(--color-bg-2);
  cursor: pointer;
  overflow: hidden;
  transition:
    filter 90ms ease-out,
    opacity 90ms ease-out,
    transform 60ms ease-out;
}

/* 在名单里＝金框 + 一像素上浮（与 CounterPicker 同一套选中语言） */
.rows__cell--on {
  border-color: var(--color-gold);
  box-shadow:
    0 0 0 1px rgb(0 0 0 / 0.55),
    0 0 0 3px var(--color-gold),
    0 5px 10px rgb(0 0 0 / 0.45);
  transform: translateY(-1px);
  z-index: 2;
}

/* 被剔除＝整枚压暗但仍可点回来（只有调用方明确标 `dimmed` 才压暗） */
.rows__cell--dim {
  filter: saturate(0.55);
  opacity: 0.5;
}

.rows__cell--dim:hover {
  opacity: 0.82;
}

.rows__cell--off {
  filter: saturate(0.2);
  opacity: 0.35;
  cursor: not-allowed;
}

.rows__cell--static {
  cursor: default;
}

.rows__img {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: calc(var(--radius-sm) - 1px);
  object-fit: contain;
}

.rows__img--none {
  background: var(--color-rule);
}

/* 算子下面的血量格：一格 = 1 step；右侧（index > steps）是已损 */
.rows__pips {
  display: flex;
  justify-content: center;
  gap: 2px;
  min-height: 6px;
}

.rows__pip {
  width: 6px;
  height: 6px;
  border: 1px solid var(--color-cold-line);
  background: var(--color-gold);
  box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.25);
}

.rows__pip--lost {
  background: transparent;
  border-color: var(--color-cold-line);
  box-shadow: none;
}

/* 损失窗：已分配的损失画成红点，一眼看出这枚被记了几点 */
.rows__pip--pending {
  border-color: var(--color-danger);
  background: var(--color-danger);
}

.rows__total {
  flex: 0 0 24px;
  padding-top: 2px;
  color: var(--color-cold-lock);
  font-size: var(--text-xs);
  text-align: right;
}

@media (pointer: coarse) {
  .rows__cell {
    width: max(var(--stack-size), 44px);
    height: max(var(--stack-size), 44px);
  }

  .rows__slot {
    width: max(var(--stack-size), 44px);
  }
}
</style>
