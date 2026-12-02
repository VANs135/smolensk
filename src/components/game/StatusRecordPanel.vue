<script setup lang="ts">
import { computed } from 'vue'

import { useContainersStore, useHotseatStore, useWorkbenchStore } from '@/stores'
import type { BoxKind } from '@/engine/rules'

/**
 * p42 记录轨与盒（240 窄表）
 *
 * 只铺“一眼读数”：回合 / 轨位 / 天气 / 铁路容量 / 缓存 / 盒名录与六类盒存量。
 * “损毁池”按拆分单位盒账本（专规 1.8a 分档存量）求和；“编队抽牌”的抽取结果
 * 现有 store 没有逐条计数口径，先照实显示 `—`，不用近似数冒充规则账。
 */
const containers = useContainersStore()
const hotseat = useHotseatStore()
const workbench = useWorkbenchStore()

/** 记录轨跟“决策方”走（顶栏与底行同一口径），不是 workbench 的推进侧游标 */
const sideNow = computed(() => hotseat.decisionSide)

const weatherText = computed(() =>
  containers.weather.air === 'normal' ? '正常飞行' : '受限飞行',
)

/** 设计用短日期：1941-07-08 → 1941.7.8 */
function shortDate(text: string): string {
  const parts = text.split('-').map((part) => Number(part))
  return parts.length === 3 && parts.every((part) => Number.isFinite(part))
    ? `${parts[0]}.${parts[1]}.${parts[2]}`
    : text
}

const railText = computed(() => {
  const entries = containers.railCapTrack.sides
  const axis = entries.find((entry) => entry.side === 'axis')?.current ?? 0
  const soviet = entries.find((entry) => entry.side === 'soviet')?.current ?? 0
  const boost = shortDate(containers.railCapTrack.boostDate).split('.').slice(1).join('.')
  return `轴 ${axis} · 苏 ${soviet} ${boost}升`
})

const boxText = computed(
  () => `${containers.boxes.filter((box) => box.side === sideNow.value).length} 盒`,
)

const cacheSide = computed(() => (sideNow.value === 'soviet' ? '苏' : '轴'))
const cacheText = computed(() => String(workbench.supplyCacheHoldings[sideNow.value]))

function holdingsOf(kind: BoxKind): number {
  return containers.boxes
    .filter((box) => box.kind === kind && box.side === sideNow.value)
    .reduce((sum, box) => sum + box.holdings.length, 0)
}

/** 损毁池＝拆分单位盒的分档存量合计（`breakdownPool` 的账本） */
const breakdownPoolText = computed(() => {
  const total = containers.breakdownLedger[sideNow.value].reduce(
    (sum, entry) => sum + entry.count,
    0,
  )
  return `${total} 枚`
})

const rows = computed<readonly { label: string; value: string }[]>(() => {
  const side = cacheSide.value
  const base = [
    { label: '回合', value: `T${containers.turn} · ${shortDate(containers.date)}` },
    {
      label: '轨位',
      value: `${containers.turnTrack.currentTurn}/${containers.turnTrack.slots.length}`,
    },
    { label: '天气', value: weatherText.value },
    { label: '铁路容量', value: railText.value },
    { label: `缓存 · ${side}`, value: cacheText.value },
    { label: `盒 · 名册 · ${side}`, value: boxText.value },
    { label: '死亡堆', value: `${holdingsOf('deadPile')} 枚` },
    { label: '损毁池', value: breakdownPoolText.value },
    { label: '编队抽牌', value: '—' },
    { label: '特殊补员', value: `${holdingsOf('specialReplBox')} 枚` },
    { label: `空军盒 · ${side}`, value: `${holdingsOf('airBox')} 枚` },
  ]
  // p46：苏方另有东北 / 东南两个边缘盒；轴方无此栏（p42 只到空军盒）
  return sideNow.value === 'soviet'
    ? [...base, { label: `图边盒 · ${side}`, value: `${holdingsOf('edgeBox')} 枚` }]
    : base
})
</script>

<template>
  <table class="record-table" aria-label="记录轨与盒">
    <tbody>
      <tr v-for="row in rows" :key="row.label">
        <th scope="row">{{ row.label }}</th>
        <td :title="row.value">{{ row.value }}</td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
.record-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}

.record-table th,
.record-table td {
  height: 18px;
  padding: 0 4px;
  border-bottom: 1px solid var(--color-cold-hair);
  font-size: var(--window-text-xs);
  line-height: 1.3;
  text-align: left;
  vertical-align: middle;
}

.record-table th {
  width: 82px;
  color: var(--color-muted);
  font-weight: 400;
  white-space: nowrap;
}

.record-table td {
  overflow: hidden;
  color: var(--color-cold-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
