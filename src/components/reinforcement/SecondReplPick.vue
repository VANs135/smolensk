<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { useContainersStore, useWorkbenchStore } from '@/stores'

/**
 * 专规 1.6c 第二项「any one」的**阵列内待挑格**（v32 定稿）
 *
 * 用户 2026-12-06：增援阶段只有「援军 / 重建」两个主窗（苏方指定回合另加慢动员解锁）；
 * 骰子抽出来的、要玩家挑的单位都长在**当日援军那一个阵列里**——不另起选择条、不另开窗。
 *
 * 形态：一枚虚线格（轴方写 `Aufk/Krd`、苏方写 `Alarm`）；点它才展开死亡堆候选，
 * 候选与手牌同排、点一枚即返场（−1 军力，专规 1.6c），挑完整格消失、返场单位成为手牌卡。
 *
 * 判据全在 store / 引擎：本组件只做「开合 + 报点击」，不判断哪一枚合法。
 * 多根模板：两段都直接落在父级 `repl-pk` 网格里，与手牌卡同一排（不套包裹层）。
 */
const workbench = useWorkbenchStore()
const containers = useContainersStore()

const pending = computed(() => workbench.specialReplSecondPending)
const label = computed<string>(() => (pending.value?.secondKind === 'recon' ? 'Aufk/Krd' : 'Alarm'))
const items = computed(() => containers.specialReplSecondPickItems)

const open = ref(false)
// 挂起项换人（另一回合 / 换边 / 另一骰）⇒ 收起展开的那一排候选
watch(
  () =>
    `${String(workbench.turn)}:${pending.value?.side ?? ''}:${String(pending.value?.die ?? '')}`,
  () => {
    open.value = false
  },
)
function toggle(): void {
  open.value = !open.value
}
function pick(instanceId: string): void {
  if (!containers.confirmSpecialReplSecondNow(instanceId)) return
  open.value = false
}
</script>

<template>
  <button
    v-if="pending !== null"
    type="button"
    class="srp-slot"
    :class="{ 'srp-slot--on': open }"
    data-testid="roll-special-repl-pick"
    :title="`1.6c 第二项：从死亡堆挑 1 枚${label}返场`"
    @click="toggle"
  >
    <span class="srp-slot__nm">{{ label }}</span>
  </button>
  <button
    v-for="item in open ? items : []"
    :key="`1.6c-pick:${item.id}`"
    type="button"
    class="srp-slot"
    data-testid="roll-special-repl-candidate"
    :title="`${item.name}：点它返场（−1 军力）`"
    @click="pick(item.id)"
  >
    <img v-if="item.imageUrl !== null" :src="item.imageUrl" alt="" />
    <span v-else class="srp-slot__nm">{{ item.name }}</span>
  </button>
</template>

<style scoped>
/* 与手牌卡同尺寸（40×40）、同排；虚线＝「还没挑定」，点开后才出候选 */
.srp-slot {
  position: relative;
  display: grid;
  width: 40px;
  height: 40px;
  place-items: center;
  padding: 0;
  overflow: hidden;
  border: 1px dashed var(--color-cold-brass-2);
  background: transparent;
  color: var(--color-cold-ink);
  cursor: pointer;
}

.srp-slot:hover,
.srp-slot--on {
  border-style: solid;
  border-color: var(--color-cold-ink);
}

.srp-slot img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.srp-slot__nm {
  display: block;
  padding: 2px;
  color: var(--color-cold-mute);
  font-size: var(--window-text-xs);
  line-height: 1.1;
  text-align: center;
  word-break: break-word;
}
</style>
