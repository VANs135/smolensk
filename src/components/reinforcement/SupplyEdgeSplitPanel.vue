<script setup lang="ts">
/**
 * 专规 2.1 / 3.1：到货 SP **余额**的拆分落点（图边补给源格）
 *
 * 用户 2026-11-30 两条口径：① 掷骰得到的补给点要能**拆分放置**；
 * ② 面板里只**选点数**，格子在**地图上点**（与增援落点同一套 `beginHexPick`），
 * 不列格号、不填格号。判据与候选都在 store / 引擎，这里只画表、收点击。
 */
import { computed } from 'vue'

import { BaseButton } from '@/components/base'
import { hexLabel, useWorkbenchStore } from '@/stores'

const workbench = useWorkbenchStore()

/** 还能拆出去多少 SP（到货 − 城市格 − 已拆出份）；为 0 时不给「N SP」 */
const splittableSp = computed(() =>
  Math.max(
    0,
    Math.trunc(workbench.supplyArrivalSp) -
      workbench.freeRailPicked.length -
      workbench.freeRailEdgeSplitSp,
  ),
)

/** 可点的份数：候选仍在（预算够、且还有没占的源格）才出现（不可用项不出现） */
const pickOptions = computed(() =>
  Array.from({ length: splittableSp.value }, (_, index) => index + 1).filter(
    (n) => workbench.freeRailEdgeSplitPickable(n).length > 0,
  ),
)

/** 点「N SP」⇒ 进待点态，地图高亮还能落的源格；点格即把这一份放进去 */
function pick(n: number): void {
  workbench.beginFreeRailEdgeSplitPickNow(n)
}
</script>

<template>
  <div v-if="pickOptions.length > 0" class="row" data-testid="roll-sp-split">
    <span class="muted num">余额拆分（点一份点数，再点地图上的源格；同一格可再点一次累加）</span>
    <BaseButton
      v-for="n in pickOptions"
      :key="`sp-split-pick:${n}`"
      variant="ghost"
      size="sm"
      @click="pick(n)"
    >
      {{ n }} SP
    </BaseButton>
  </div>
  <div v-if="workbench.freeRailEdgeSplit.length > 0" class="row" data-testid="roll-sp-split-list">
    <span class="muted num">已拆出（点一下收回这一份）</span>
    <BaseButton
      v-for="item in workbench.freeRailEdgeSplit"
      :key="`sp-split:${hexLabel(item.hex)}`"
      variant="ghost"
      size="sm"
      @click="workbench.setFreeRailEdgeSplitSp(item.hex, 0)"
    >
      图边 {{ hexLabel(item.hex) }} · {{ item.sp }} SP ↺
    </BaseButton>
  </div>
  <div v-if="workbench.freeRailEdgeSplit.length > 0" class="row">
    <BaseButton variant="ghost" size="sm" @click="workbench.clearFreeRailEdgeSplit()">
      清空拆分 ↺
    </BaseButton>
  </div>
</template>
