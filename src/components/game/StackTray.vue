<script setup lang="ts">
import { computed } from 'vue'

import { tokenImageUrl } from '@/render/token-images'
import { useMapViewStore, useWorkbenchStore } from '@/stores'

/**
 * v8 左下选中件盒＝通栏堆叠条（2026-12-02）
 *
 * 2026-12-05（用户）：「非具体任务时，给玩家展示的堆叠栏只需要下方一条」——
 * 本栏是**全系统唯一一份算子清单**：该格算子全列（52×52；超宽横滑），
 * 已选者高亮、未选者压暗，点一枚＝勾选 / 取消（`selectStackChip`，与地图选中集同一份
 * `mapSelection`/`stackSelection`）。6.1 面板里那排「待开拔单位」因此删掉，不再重复。
 *
 * 数据与地图扇面同源：`mapView.stackTrayTokens` + `stackSelection`。
 * 原先窗口里的「随 <编队>」随行提示（13.2g 编内卡车）仍在这条的悬停提示里。
 */
const mapView = useMapViewStore()
const workbench = useWorkbenchStore()

/** 该格全部可见地面算子（上限 12 枚；超出的靠地图扇面看） */
const tokens = computed(() => mapView.stackTrayTokens.slice(0, 12))

/** 该枚此刻是否在选中集里（未选＝压暗，仍可点回来） */
function picked(id: string): boolean {
  // 移动中：栏里就是这一堆，点掉一枚＝就地放下（6.1f），故"仍在动"的那些显示为已选
  if (mapView.stackTrayMovingIds.includes(id)) return true
  return mapView.stackSelection.includes(id)
}

/**
 * 13.2g：编内卡车跟着哪个编队走 —— 图上没有这条信息，只进悬停提示
 * （窗口删掉后不能连这条关系一起丢）。
 */
function chipTip(token: { id: string; tip?: string | null }): string {
  const base = token.tip ?? ''
  const unit = workbench.units.find((item) => item.instanceId === token.id)
  if (unit === undefined || unit.noncombatKind !== 'organic_truck') return base
  const formation = unit.formation === null || unit.formation === '' ? '编队' : unit.formation
  return base === '' ? `随 ${formation}` : `${base} · 随 ${formation}`
}

/**
 * 2026-12-05（用户）：**右键这一枚 ⇒ 这一枚自己的菜单**
 *
 * 堆叠栏是全系统唯一一份算子清单，左键只做勾选/取消；右键交给
 * `mapView.openStackTrayContext`（内容与"地图上命中这一枚""窗内右键"同源，
 * 不按整格/整堆叠泛化）。锚点取指针位置，由小窗自行贴边夹取。
 */
function openMenu(id: string, event: MouseEvent): void {
  mapView.openStackTrayContext(id, { x: event.clientX, y: event.clientY })
}
</script>

<template>
  <div v-if="tokens.length > 0" class="tray" aria-label="选中算子">
    <button
      v-for="token in tokens"
      :key="token.id"
      type="button"
      class="tray__chip"
      :class="{ 'tray__chip--off': !picked(token.id) }"
      :aria-pressed="picked(token.id)"
      :title="chipTip(token)"
      @click="mapView.selectStackChip(token.id)"
      @contextmenu.prevent="openMenu(token.id, $event)"
    >
      <img class="tray__img" :src="tokenImageUrl(token) ?? ''" :alt="chipTip(token)" />
    </button>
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
  padding: 0;
  border: 1px solid var(--color-cold-line-dim);
  background: #10130f;
  cursor: pointer;
}

/* 未选：压暗但不隐藏（否则取消勾选后点不回来） */
.tray__chip--off {
  opacity: 0.45;
}

.tray__chip:focus-visible {
  outline: 1px solid var(--color-accent);
  outline-offset: 1px;
}

.tray__img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
</style>
