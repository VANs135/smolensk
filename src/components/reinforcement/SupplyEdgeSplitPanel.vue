<script setup lang="ts">
/**
 * 专规 2.1 / 3.1：到货 SP **余额**的拆分落点（图边补给源格）
 *
 * 用户 2026-11-30：掷骰得到的补给点要能**拆分放置**。判据全在 store / 引擎
 * （`planFreeRailArrivals` 校验「合计＝余额、每处 ≥ 1、同格不得重复、每格都是本方图边源」），
 * 这里只画表格；主落点（`freeRailEdgeHex`）自动拿剩余。
 */
import { computed } from 'vue'

import { BaseButton } from '@/components/base'
import { hexLabel, useWorkbenchStore } from '@/stores'

const workbench = useWorkbenchStore()

/** 还能拆出去多少 SP（到货 − 城市格 − 已拆出份）；为 0 时不再给「+ 拆到」 */
const splittableSp = computed(
  () =>
    Math.trunc(workbench.supplyArrivalSp) -
    workbench.freeRailPicked.length -
    workbench.freeRailEdgeSplitSp,
)

/** 还能拆到哪些图边源格：没有剩余额度就整列为空；排除主落点与已拆出的格 */
const candidates = computed(() => {
  if (splittableSp.value <= 0) return []
  return workbench.openSupplySourceHexes.filter((hex) => {
    const text = hexLabel(hex)
    // 主落点未指定时缺省＝源清单第一格，拆到那里只会撞成同格重复
    const main = workbench.freeRailEdgeHex ?? workbench.openSupplySourceHexes[0] ?? null
    if (main !== null && hexLabel(main) === text) return false
    return !workbench.freeRailEdgeSplit.some((item) => hexLabel(item.hex) === text)
  })
})

function add(hex: { col: number; row: number }): void {
  workbench.setFreeRailEdgeSplitSp(hex, 1)
}

function setSp(hex: { col: number; row: number }, event: Event): void {
  const raw = Number((event.target as HTMLInputElement).value)
  workbench.setFreeRailEdgeSplitSp(hex, Number.isFinite(raw) ? Math.trunc(raw) : 0)
}
</script>

<template>
  <div
    v-if="
      workbench.supplyArrivalSp > 0 &&
      (workbench.freeRailEdgeSplit.length > 0 || candidates.length > 0)
    "
    class="row"
    data-testid="roll-sp-split"
  >
    <span class="muted num">余额拆分（图边源格；主落点拿其余）</span>
    <label
      v-for="item in workbench.freeRailEdgeSplit"
      :key="`sp-split:${hexLabel(item.hex)}`"
      class="field"
    >
      {{ hexLabel(item.hex) }}
      <input class="num" type="number" min="1" :value="item.sp" @change="setSp(item.hex, $event)" />
      SP
    </label>
    <BaseButton
      v-for="hex in candidates"
      :key="`sp-split-add:${hexLabel(hex)}`"
      variant="ghost"
      size="sm"
      @click="add(hex)"
    >
      + 拆到 {{ hexLabel(hex) }}
    </BaseButton>
    <BaseButton
      v-if="workbench.freeRailEdgeSplit.length > 0"
      variant="ghost"
      size="sm"
      @click="workbench.clearFreeRailEdgeSplit()"
    >
      清空拆分 ↺
    </BaseButton>
  </div>
</template>
