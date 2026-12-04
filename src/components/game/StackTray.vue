<script setup lang="ts">
import { computed } from 'vue'

import { tokenImageUrl } from '@/render/token-images'
import { useMapViewStore } from '@/stores'

/**
 * v8 左下选中件盒＝通栏堆叠条（2026-12-02）
 *
 * 只摆堆叠窗里**已选**的那几枚算子（52×52；超宽横滑），数据与地图扇面同源：
 * `mapView.overlay.tokens` + `expandedStack` + `stackSelection`。
 */
const mapView = useMapViewStore()

const tokens = computed(() => {
  const expanded = mapView.expandedStack
  if (expanded === null) return []
  const selected = new Set(mapView.stackSelection)
  return mapView.overlay.tokens
    .filter(
      (token) =>
        token.hex.col === expanded.hex.col &&
        token.hex.row === expanded.hex.row &&
        selected.has(token.id),
    )
    .slice(0, 12)
})
</script>

<template>
  <div v-if="tokens.length > 0" class="tray" aria-label="选中算子">
    <img
      v-for="token in tokens"
      :key="token.id"
      class="tray__chip"
      :src="tokenImageUrl(token) ?? ''"
      :alt="token.tip ?? ''"
      :title="token.tip ?? ''"
    />
  </div>
</template>

<style scoped>
/* 通栏：左右满宽，只摆算子；贴在地图左下，超宽横滑 */
.tray {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 120;
  display: flex;
  gap: 2px;
  max-width: 100%;
  padding: 3px 4px;
  overflow-x: auto;
  border-top: 1px solid var(--color-cold-line);
  background: var(--color-window-glass);
  backdrop-filter: blur(10px);
  overscroll-behavior-x: contain;
}

.tray__chip {
  flex: none;
  width: 52px;
  height: 52px;
  object-fit: contain;
  border: 1px solid var(--color-cold-line-dim);
  background: #10130f;
}
</style>
