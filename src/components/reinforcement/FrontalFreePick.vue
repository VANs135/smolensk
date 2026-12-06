<script setup lang="ts">
import { computed } from 'vue'

import { useContainersStore } from '@/stores'

/**
 * 专规 2.3c 方面军预备队的**两次免费重建**，长在「当日援军」那个阵列里
 *
 * 原文「Two free rebuilds: an IL.2 air unit and either an HQ or an artillery unit (player's
 * choice)」⇒ 两个槽：`IL.2` 一次 ＋（`HQ` 或火炮）一次（二选一，共 1 RE）。
 *
 * 形态与 1.6c 那格同源：虚线格＝「还没重建」，点它才展开死亡堆候选；
 * 点一枚候选 ⇒ 地图只高亮合法格（2.1 / 空军基地），点格即返场（不扣 Pax/Eq、满印军力），
 * 该槽转成已用；死亡堆里没有合格单位时该槽不出现（当期作废，同 1.6c「no rebuild！」）。
 *
 * 判据全在 store 侧；本组件只做「开合 + 报点击」。多根模板：都直接落在父级 `repl-pk` 网格里。
 */
const containers = useContainersStore()

const offers = computed(() => containers.frontalFreeOffers)
const openLabel = computed(() => containers.frontalFreeSlotOpen)
</script>

<template>
  <template v-for="offer in offers" :key="offer.label">
    <span
      v-if="offer.used"
      class="ffp-slot ffp-slot--used"
      data-testid="roll-frontal-free-used"
      :title="`本批「${offer.text}」已免费重建（专规 2.3c：当期作废，不留给下一批）`"
    >
      {{ offer.text }}
    </span>
    <button
      v-else-if="offer.candidates > 0"
      type="button"
      class="ffp-slot"
      :class="{ 'ffp-slot--on': openLabel === offer.label }"
      data-testid="roll-frontal-free-slot"
      :title="`专规 2.3c 免费重建：${offer.text}（死亡堆 ${offer.candidates} 枚候选，点开挑 1 枚；不扣 Pax/Eq）`"
      @click="containers.openFrontalFreeSlotNow(offer.label)"
    >
      <span class="ffp-slot__nm">{{ offer.text }}</span>
    </button>
    <button
      v-for="item in openLabel === offer.label
        ? containers.frontalFreeCandidatesOf(offer.label)
        : []"
      :key="`2.3c-free:${item.id}`"
      type="button"
      class="ffp-slot"
      data-testid="roll-frontal-free-candidate"
      :title="`${item.name}：点它返场（满印军力，不扣 Pax/Eq）`"
      @click="containers.pickFrontalFreeRebuildNow(offer.label, item.id)"
    >
      <img v-if="item.imageUrl !== null" :src="item.imageUrl" alt="" />
      <span v-else class="ffp-slot__nm">{{ item.name }}</span>
    </button>
  </template>
</template>

<style scoped>
/* 与手牌卡同尺寸（40×40）、同排；虚线＝「还没重建」，已用＝实线淡出 */
.ffp-slot {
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

.ffp-slot:hover,
.ffp-slot--on {
  border-style: solid;
  border-color: var(--color-cold-ink);
}

.ffp-slot--used {
  border-style: solid;
  border-color: var(--color-cold-brass-2);
  opacity: 0.55;
  cursor: default;
}

.ffp-slot img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.ffp-slot__nm {
  display: block;
  padding: 2px;
  color: var(--color-cold-mute);
  font-size: var(--window-text-xs);
  line-height: 1.1;
  text-align: center;
  word-break: break-word;
}
</style>
