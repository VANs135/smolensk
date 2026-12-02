<script setup lang="ts">
/**
 * 顶栏齿轮菜单（180 单列）
 *
 * 条目：设置 / 表 / 存读档 / 退出对局；联机时没有本地存档入口。
 * 2026-12-03（p49/p50）：顶栏不再放「表」，表入口收进本菜单。
 */
defineProps<{ showSave: boolean }>()

const emit = defineEmits<{
  settings: []
  charts: []
  save: []
  exit: []
}>()
</script>

<template>
  <div class="gt__band-menu">
    <button type="button" @click="emit('settings')">设置</button>
    <button type="button" @click="emit('charts')">表</button>
    <button v-if="showSave" type="button" @click="emit('save')">存读档</button>
    <button type="button" @click="emit('exit')">退出对局</button>
  </div>
</template>

<style scoped>
.gt__band-menu {
  position: fixed;
  top: 44px;
  right: 0;
  /* 抽屉 130；齿轮菜单 Teleport 到 body，才能压在 side sheet 上 */
  z-index: 140;
  display: flex;
  flex-direction: column;
  min-width: 180px;
  border: 1px solid var(--color-cold-edge);
  background: var(--color-frame-glass);
  backdrop-filter: blur(14px);
}

.gt__band-menu button {
  padding: 8px 12px;
  border: 0;
  border-bottom: 1px solid var(--color-cold-hair);
  background: transparent;
  color: var(--color-cold-ink);
  font: inherit;
  font-size: var(--window-text-sm);
  text-align: left;
  cursor: pointer;
}

.gt__band-menu button:last-child {
  border-bottom: 0;
}

.gt__band-menu button:hover {
  background: var(--color-cold-raised);
  color: var(--color-cold-ink);
}
</style>
