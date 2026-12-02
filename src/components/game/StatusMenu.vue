<script setup lang="ts">
import { computed } from 'vue'

import { useWorkbenchStore } from '@/stores'
import type { StatusView } from './status-view'

/**
 * p23 战况菜单（168）
 *
 * 只负责“点什么”的入口，不挂任何战况内容：点一项即把视图 id 交给棋桌，
 * 由棋桌开对应 sheet。增援 / 补给按当前段出现，不给不存在的入口。
 */
const emit = defineEmits<{
  select: [view: StatusView]
  close: []
}>()

const workbench = useWorkbenchStore()
const items = computed<readonly { id: StatusView; label: string }[]>(() => {
  const rows: { id: StatusView; label: string }[] = [
    { id: 'feedback', label: '操作反馈' },
    { id: 'record', label: '记录轨与盒' },
    { id: 'reinforcement', label: '增援' },
  ]
  // p23 设计只有四行；补给段另补一行账本入口，避免补给付账不可达
  if (workbench.phase === 'supply') rows.push({ id: 'supply', label: '补给账本' })
  rows.push({ id: 'victory', label: '胜利条件' })
  return rows
})
</script>

<template>
  <div class="gt__status-mask" @click="emit('close')" />
  <nav id="table-status-menu" class="status-menu" aria-label="战况">
    <header class="status-menu__head">
      <strong>战况</strong>
      <button type="button" aria-label="收起战况菜单" @click="emit('close')">×</button>
    </header>
    <button
      v-for="item in items"
      :key="item.id"
      type="button"
      @click="emit('select', item.id)"
    >
      {{ item.label }}
    </button>
  </nav>
</template>

<style scoped>
/* 透明遮罩只收点击，不遮地图色彩 */
.gt__status-mask {
  position: fixed;
  inset: 0;
  z-index: 139;
  background: transparent;
}

.status-menu {
  position: fixed;
  top: 50px;
  right: 12px;
  z-index: 140;
  width: 168px;
  border: 1px solid var(--color-cold-edge);
  background: var(--color-frame-glass);
  backdrop-filter: blur(14px);
}

.status-menu__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 30px;
  padding: 0 8px 0 10px;
  border-bottom: 1px solid var(--color-cold-line);
}

.status-menu__head strong {
  color: var(--color-cold-ink);
  font-family: var(--font-head);
  font-size: var(--window-title-size);
  font-weight: 600;
}

.status-menu__head button {
  width: 22px;
  height: 22px;
  border: 0;
  background: transparent;
  color: var(--color-muted);
  font: inherit;
  cursor: pointer;
}

.status-menu > button {
  display: block;
  width: 100%;
  padding: 10px;
  border: 0;
  border-bottom: 1px solid var(--color-cold-hair);
  background: transparent;
  color: var(--color-cold-ink);
  font: inherit;
  font-size: var(--window-text-sm);
  text-align: left;
  cursor: pointer;
}

.status-menu > button:last-child {
  border-bottom: 0;
}

.status-menu > button:hover {
  background: var(--color-cold-raised);
}
</style>
