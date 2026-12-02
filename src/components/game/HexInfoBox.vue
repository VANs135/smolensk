<script setup lang="ts">
import { computed } from 'vue'

import { mapLayers, type HexRef } from '@/data'
import { useMapViewStore, useWorkbenchStore } from '@/stores'

/**
 * v8 左上格信息盒（2026-12-02）
 *
 * 悬停即换，只报四件事：格号 + 地形名 / 控制 / 堆叠枚数 / 工事枚数。
 * 地形与城市名取 `map-layers.json` 的封版判读，本组件不另造地形结论。
 */
const props = defineProps<{ hex: HexRef | null }>()

const mapView = useMapViewStore()
const workbench = useWorkbenchStore()

const TERRAIN_LABELS: Record<string, string> = {
  Open: '开阔地',
  Clear: '开阔地',
  Forest: '森林',
  Woods: '树林',
  Swamp: '沼泽',
  Marsh: '沼泽',
  'Minor City': '小城市',
  'Major City': '大城市',
  'Minor Town': '城镇',
  'Major Town': '城镇',
  City: '城市',
  Town: '城镇',
  Village: '村庄',
}

const layerIndex = new Map(
  mapLayers.hexes.map((item) => [`${String(item.col)}.${String(item.row)}`, item]),
)

const info = computed(() => {
  const hex = props.hex
  if (hex === null) return null
  const layer = layerIndex.get(`${String(hex.col)}.${String(hex.row)}`)
  const terrain =
    layer?.city?.name ??
    (layer === undefined ? '' : (TERRAIN_LABELS[layer.movementTerrain] ?? layer.movementTerrain))
  const control = mapView.controlMarkers.find(
    (item) => item.hex.col === hex.col && item.hex.row === hex.row,
  )
  return {
    hex: `${String(hex.col)}.${String(hex.row)}`,
    terrain,
    control: control === undefined ? '—' : control.side === 'axis' ? '轴心' : '苏联',
    stack: mapView.overlay.tokens.filter(
      (token) => token.hex.col === hex.col && token.hex.row === hex.row,
    ).length,
    works: workbench.constructionMarkerPieces.filter(
      (item) => item.hex.col === hex.col && item.hex.row === hex.row,
    ).length,
  }
})
</script>

<template>
  <div v-if="info !== null" class="hexbox" aria-live="polite">
    <div class="hexbox__head">
      <strong class="num">{{ info.hex }}</strong>
      <span v-if="info.terrain">{{ info.terrain }}</span>
    </div>
    <dl>
      <div>
        <dt>控制</dt>
        <dd>{{ info.control }}</dd>
      </div>
      <div>
        <dt>堆叠</dt>
        <dd class="num">{{ info.stack }}</dd>
      </div>
      <div>
        <dt>工事</dt>
        <dd class="num">{{ info.works }}</dd>
      </div>
    </dl>
  </div>
</template>

<style scoped>
/* 宽约 108，压在军图左上角；只读，不抢地图点击 */
.hexbox {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 120;
  width: 108px;
  padding: 5px 7px 6px;
  border: 1px solid var(--color-cold-edge);
  background: var(--color-frame-glass);
  color: var(--color-cold-ink);
  backdrop-filter: blur(10px);
  pointer-events: none;
}

.hexbox__head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding-bottom: 3px;
  border-bottom: 1px solid var(--color-cold-hair);
}

.hexbox__head strong {
  font-size: 13px;
}

.hexbox__head span {
  color: var(--color-cold-dim);
  font-size: 11.5px;
}

.hexbox dl {
  display: grid;
  gap: 1px;
  margin: 4px 0 0;
}

.hexbox dl > div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.hexbox dt {
  color: var(--color-cold-mute);
  font-size: 11.5px;
}

.hexbox dd {
  margin: 0;
  color: var(--color-cold-ink);
  font-size: 11.5px;
}
</style>
