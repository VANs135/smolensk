<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { BaseIcon } from '@/components/base'
import { useGameSessionStore } from '@/stores'

import DerivationSteps from './DerivationSteps.vue'

/**
 * p22 战报（320 整高，可滚）
 *
 * 设计只留“读数 + 一行一条”：总/成功/被拒三数，下面 `# / 回合 / 阶段 / 方 / 规则 / 状态 / 掷骰 / ›`。
 * 检索与筛选整段不进面板（用户口径：面板不留说明段，也不做规则查询入口）；
 * 点行仍在原位展开明细与推导步，保留可核验链路。
 */
const gameSession = useGameSessionStore()

/** p22 不再有筛选入口：打开时撤掉旧查询，保证顶行计数与行表同口径 */
onMounted(() => {
  if (gameSession.logFiltered) gameSession.clearLogQuery()
})

/** 已展开的日志下标（界面局部状态；不落盘） */
const expanded = ref<number[]>([])

const PHASE_SHORT: Record<string, string> = {
  preTurn: '准备',
  aircraftRefit: '整备',
  reinforcement: '增援',
  movement: '移动',
  supply: '补给',
  reaction: '反应',
  combat: '战斗',
  exploitation: '进击',
  cleanUp: '清理',
  turnEnd: '收束',
}

const SIDE_SHORT: Record<string, string> = { axis: '轴', soviet: '苏' }

function toggleExpanded(index: number): void {
  expanded.value = expanded.value.includes(index)
    ? expanded.value.filter((item) => item !== index)
    : [...expanded.value, index]
}

/** 设计按新→旧（#12 在最上） */
const rowsNewest = computed(() => [...gameSession.logEntries].reverse())

function rollsOf(entry: (typeof gameSession.logEntries)[number]): string {
  return entry.rolls.map((roll) => `${roll.faces.join('+')}=${roll.total}`).join(' / ')
}
</script>

<template>
  <div class="log" aria-label="战报">
    <p class="log__stats num">
      <span>共 <b>{{ gameSession.logBook.stats.total }}</b></span>
      <span>成功 <b>{{ gameSession.logBook.stats.ok }}</b></span>
      <span>被拒 <b>{{ gameSession.logBook.stats.failed }}</b></span>
    </p>

    <p v-if="rowsNewest.length === 0" class="log__empty">—</p>
    <ol v-else class="log__rows">
      <li v-for="entry in rowsNewest" :key="entry.index">
        <button class="log__row" type="button" @click="toggleExpanded(entry.index)">
          <span class="log__idx num">#{{ entry.index + 1 }}</span>
          <span class="num">T{{ entry.turn }}</span>
          <span>{{ PHASE_SHORT[entry.phase] ?? entry.phase }}</span>
          <span>{{ SIDE_SHORT[entry.side] ?? entry.side }}</span>
          <span class="num">{{ entry.rule }}</span>
          <span :class="entry.ok ? 'log__ok' : 'log__fail'">{{ entry.ok ? '已结算' : '被拒' }}</span>
          <span class="log__rolls num" :title="rollsOf(entry)">{{ rollsOf(entry) }}</span>
          <BaseIcon :name="expanded.includes(entry.index) ? 'chevron-down' : 'chevron-right'" />
        </button>

        <div v-if="expanded.includes(entry.index)" class="log__body">
          <p v-if="entry.rolls.length > 0" class="num">掷骰：{{ rollsOf(entry) }}</p>
          <p class="num">{{ entry.summary }}</p>
          <DerivationSteps v-if="entry.derivation !== null" :derivation="entry.derivation" />
          <p v-for="(row, rowIndex) in entry.details" :key="rowIndex" class="num">
            <span class="log__key">{{ row.label }}</span
            >：{{ row.value }}
          </p>
          <p v-if="entry.pending.length > 0" class="num">
            待处理 {{ entry.pending.length }}：{{
              entry.pending.map((item) => `${item.kind}（${item.rule}）`).join('、')
            }}
          </p>
        </div>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.log {
  display: flex;
  flex-direction: column;
  min-height: 0;
  font-size: var(--window-text-xs);
}

.log__stats {
  display: flex;
  gap: 10px;
  margin: 0;
  padding: 7px 9px 6px;
  border-bottom: 1px solid var(--color-cold-hair);
  color: var(--color-muted);
}

.log__stats b {
  color: var(--color-cold-ink);
  font-weight: 500;
}

.log__rows {
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.log__rows > li {
  border-bottom: 1px solid var(--color-cold-hair);
}

.log__row {
  display: grid;
  grid-template-columns: 26px 24px 34px 16px 1fr 44px 62px 10px;
  align-items: center;
  gap: 4px;
  width: 100%;
  padding: 4px 8px;
  border: 0;
  background: transparent;
  color: var(--color-cold-ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.log__row:hover,
.log__row:focus-visible {
  background: rgb(255 255 255 / 0.05);
}

.log__idx,
.log__rolls,
.log__key {
  color: var(--color-muted);
}

.log__rolls {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.log__ok {
  color: var(--color-muted);
}

.log__fail {
  color: var(--color-danger);
}

.log__body {
  padding: 3px 10px 7px 34px;
  color: var(--color-muted);
  border-top: 1px solid var(--color-cold-hair);
}

.log__body p {
  margin: 2px 0;
}

.log__empty {
  margin: 0;
  padding: 8px 9px;
  color: var(--color-muted);
}
</style>
