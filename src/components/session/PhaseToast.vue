<script setup lang="ts">
defineProps<{ text: string }>()
</script>

<template>
  <div class="phase-toast" role="status" aria-live="polite" aria-atomic="true">
    {{ text }}
  </div>
</template>

<style scoped>
/*
 * P-13：阶段切换中央提示
 *
 * 只做“看一眼现在轮到谁/哪一段”，不是遮罩：pointer-events:none 让地图、顶栏、
 * 底行与堆叠条在提示期间照常可点；层级压在 shell 之上、模态之下，模态打开时
 * 自然被盖住，不另做排队或补弹。
 */
.phase-toast {
  position: fixed;
  top: 42%;
  left: 50%;
  z-index: calc(var(--layer-shell) + 4);
  max-width: calc(100vw - 32px);
  padding: 10px 18px;
  border: 1px solid var(--color-window-edge);
  border-radius: 0;
  background: var(--color-window-glass);
  color: var(--color-cold-ink, #e7ece7);
  font-family: var(--font-head);
  font-size: clamp(16px, 2.5vw, 22px);
  font-weight: 700;
  letter-spacing: 0.06em;
  line-height: 1.2;
  white-space: nowrap;
  pointer-events: none;
  user-select: none;
  box-shadow: var(--shadow-md);
  backdrop-filter: blur(14px);
  transform: translate(-50%, -50%);
  animation:
    phase-toast-in 120ms ease-out,
    phase-toast-out 180ms ease-in 1.22s forwards;
}

@keyframes phase-toast-in {
  from {
    opacity: 0;
    transform: translate(-50%, calc(-50% + 6px));
  }
  to {
    opacity: 1;
    transform: translate(-50%, -50%);
  }
}

@keyframes phase-toast-out {
  to {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .phase-toast {
    animation: none;
  }
}
</style>
