<script setup lang="ts">
import { computed } from 'vue'

import { hexLabel, useWorkbenchStore } from '@/stores'

/**
 * p44 胜利条件（320 紧表）
 *
 * 上两行是双方的 5.0a 目标与当前计数，中间是七座城的格号与轴控勾，
 * 底下只留“共 11 处 / 控制账本 / 当前结论”三行，窗脚钉一条继续状态。
 * 阈值、控制与结论全部取 store 的只读派生，不在界面重数。
 */
const workbench = useWorkbenchStore()

const summary = computed(() => workbench.victorySummary)
const final = computed(() => workbench.finalVictory)

const CITY_ORDER = ['Smolensk', 'Vitebsk', 'Orsha', 'Mogilev', 'Bobruysk', 'Vyazma', 'Rzhev']

const cities = computed(() =>
  [...summary.value.axisCities, ...summary.value.sovietCities].sort(
    (a, b) => CITY_ORDER.indexOf(a.name) - CITY_ORDER.indexOf(b.name),
  ),
)

const objectives = computed(() => {
  const soviet = {
    side: '苏',
    name: 'Vyazma + Rzhev',
    held: summary.value.sovietCities.filter((city) => city.held).length,
    total: summary.value.sovietCities.length,
    listed: summary.value.listedBySide.soviet,
    threshold: final.value.thresholds?.sovietListedHexes ?? null,
    met: final.value.outcome === 'soviet',
  }
  const axis = {
    side: '轴',
    name: '五城全部格',
    held: summary.value.axisCities.filter((city) => city.held).length,
    total: summary.value.axisCities.length,
    listed: summary.value.listedBySide.axis,
    threshold: final.value.thresholds?.axisListedHexes ?? null,
    met: final.value.outcome === 'axis',
  }
  return [soviet, axis]
})

const ledgerCount = computed(() => Object.keys(workbench.victoryLastControl).length)

const verdict = computed(() => {
  if (final.value.outcome === 'axis') return '轴心国达成 · 游戏结束'
  if (final.value.outcome === 'soviet') return '苏军达成 · 游戏结束'
  if (final.value.outcome === 'draw') return '平局 · 游戏结束'
  return '未达成 · 游戏继续'
})
</script>

<template>
  <section class="victory" aria-label="胜利条件">
    <table class="victory__objectives">
      <tbody>
        <tr v-for="row in objectives" :key="row.side">
          <th scope="row">{{ row.side }}</th>
          <td class="victory__target">
            {{ row.name }}
            <span class="num">{{ row.held }}/{{ row.total }}</span>
          </td>
          <td class="num">
            目标格 {{ row.listed }} · ≥{{ row.threshold ?? '—' }}
          </td>
          <td>
            <span class="victory__tag" :class="{ 'victory__tag--on': row.met }">
              {{ row.met ? '达成' : '未达成' }}
            </span>
          </td>
        </tr>
      </tbody>
    </table>

    <table class="victory__cities">
      <tbody>
        <tr v-for="city in cities" :key="city.name">
          <th scope="row">{{ city.name }}</th>
          <td class="num">{{ city.hexes.map((hex) => hexLabel(hex)).join(' + ') }}</td>
          <td class="victory__check">{{ city.held ? '✓' : '' }}</td>
        </tr>
      </tbody>
    </table>

    <p class="victory__ledger num">
      <span>共 {{ summary.listedTotal }} 处</span>
      <span>苏 {{ summary.listedBySide.soviet }} · 轴 {{ summary.listedBySide.axis }}</span>
    </p>
    <p class="victory__ledger num">
      <span>控制账本</span>
      <span>{{ ledgerCount }} 格已登记</span>
    </p>

    <p v-if="workbench.victoryError !== null" class="victory__error">
      {{ workbench.victoryError.reason }}
    </p>

    <footer class="victory__foot">
      <button type="button" disabled>{{ verdict }}</button>
    </footer>
  </section>
</template>

<style scoped>
.victory {
  display: flex;
  flex-direction: column;
  min-height: 100%;
}

.victory__objectives,
.victory__cities {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}

.victory__objectives th,
.victory__objectives td,
.victory__cities th,
.victory__cities td {
  height: 24px;
  padding: 0 4px;
  border-bottom: 1px solid var(--color-cold-hair);
  font-size: var(--window-text-xs);
  line-height: 1.25;
  text-align: left;
  vertical-align: middle;
}

.victory__objectives th,
.victory__cities th {
  color: var(--color-muted);
  font-weight: 400;
  white-space: nowrap;
}

.victory__objectives th {
  width: 20px;
}

.victory__objectives td:nth-child(2) {
  width: 118px;
}

.victory__target {
  white-space: nowrap;
}

.victory__target .num {
  margin-left: 6px;
  color: var(--color-muted);
}

.victory__objectives td:nth-child(3) {
  white-space: nowrap;
}

.victory__objectives td:last-child {
  width: 52px;
  text-align: right;
}

.victory__tag {
  color: var(--color-muted);
  white-space: nowrap;
}

.victory__tag--on {
  color: var(--color-success, #4f8a5b);
}

.victory__cities {
  margin-top: 10px;
}

.victory__cities th {
  width: 74px;
}

.victory__cities td {
  color: var(--color-cold-ink);
}

.victory__cities td:last-child {
  width: 20px;
  color: var(--color-success, #4f8a5b);
  text-align: right;
}

.victory__ledger {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin: 6px 0 0;
  color: var(--color-muted);
}

.victory__error {
  margin: 6px 0 0;
  color: var(--color-danger);
  font-size: var(--window-text-xs);
}

.victory__foot {
  margin-top: auto;
  padding-top: 12px;
}

.victory__foot button {
  width: 100%;
  height: 28px;
  border: 1px solid var(--color-cold-edge);
  background: transparent;
  color: var(--color-cold-ink);
  font: inherit;
  font-size: var(--window-text-xs);
  cursor: default;
}
</style>
