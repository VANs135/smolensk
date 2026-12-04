<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    /** 是否打开（v-model） */
    open: boolean
    /** 标题 */
    title?: string
    /** 面板宽度 */
    width?: string
    /** 遮罩层叠值（缺省 `--z-panel`；须盖在其它模态之上时传 `--z-dialog-top`） */
    zIndex?: string
    /** 标题附加类：安卓壳用 ::after 提供短标题（「仅安卓改短」口径）时挂钩 */
    titleClass?: string
    /**
     * 是否允许遮罩、×、Esc 关闭。
     *
     * 异步提交进行中传 `false`：关闭弹窗不会取消底层请求，若结果迟到并落到新上下文，
     * 用户会看到“已经取消却仍然加入/提交”的结果。请求方负责在结束后恢复可关闭。
     */
    closable?: boolean
  }>(),
  {
    title: '',
    width: '480px',
    zIndex: 'var(--z-panel)',
    titleClass: '',
    closable: true,
  },
)

const emit = defineEmits<{
  'update:open': [value: boolean]
  close: []
}>()

/** 统一关闭入口：同步 v-model 并广播 close；不可关闭期间直接吞掉遮罩/×/Esc。 */
function onClose(): void {
  if (!props.closable) return
  emit('update:open', false)
  emit('close')
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') onClose()
}

watch(
  () => props.open,
  (open) => {
    if (open) window.addEventListener('keydown', onKeydown)
    else window.removeEventListener('keydown', onKeydown)
  },
)

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body">
    <Transition name="dialog">
      <div
        v-if="props.open"
        class="dialog"
        role="dialog"
        aria-modal="true"
        :aria-label="props.title || '对话框'"
        :style="{ zIndex: props.zIndex }"
      >
        <div class="dialog__mask" @click="onClose" />
        <div class="dialog__panel theme-command" :style="{ width: props.width }">
          <header class="dialog__header">
            <h3 class="dialog__title" :class="props.titleClass">{{ props.title }}</h3>
            <button
              class="dialog__close-btn"
              type="button"
              aria-label="关闭"
              :disabled="!props.closable"
              @click="onClose"
            >
              ×
            </button>
          </header>

          <div class="dialog__body">
            <slot />
          </div>

          <footer v-if="$slots.footer" class="dialog__footer">
            <slot name="footer" />
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.dialog {
  position: fixed;
  inset: 0;
  z-index: var(--z-panel);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-8);
}

.dialog__mask {
  position: absolute;
  inset: 0;
  background: rgb(0 0 0 / 0.58);
}

.dialog__panel {
  --control-height: var(--window-control);
  --control-height-sm: var(--window-control-sm);
  --text-sm: var(--window-text-sm);
  --text-xs: var(--window-text-xs);
  --text-lg: var(--window-text-lg);
  position: relative;
  max-width: 100%;
  max-height: 100%;
  overflow: auto;
  background: var(--color-window-glass);
  border: 1px solid var(--color-window-edge);
  border-radius: 0;
  box-shadow: var(--shadow-lg);
  backdrop-filter: blur(14px);
  display: flex;
  flex-direction: column;
}

.dialog__header {
  flex: 0 0 var(--window-head-height);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 6px 0 10px;
  border-bottom: 1px solid var(--color-cold-line);
}

.dialog__title {
  margin: 0;
  overflow: hidden;
  font-family: var(--font-head);
  font-size: var(--window-title-size);
  font-weight: 600;
  letter-spacing: 0.04em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dialog__close-btn {
  width: var(--control-height-sm);
  height: var(--control-height-sm);
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--color-cold-mute);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}

.dialog__close-btn:hover {
  background: transparent;
  color: var(--color-cold-ink);
}

.dialog__close-btn:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.dialog__close-btn:disabled:hover {
  background: transparent;
  color: var(--color-cold-mute);
}

.dialog__body {
  padding: 10px 14px 12px;
  overflow: auto;
  font-size: var(--window-text-sm);
  line-height: 1.5;
}

/*
 * 844×390 下正文要滚（任务目标窗 245/370），但默认滚动条 thumb 只有 6px 且贴近底色，
 * 看起来像「被按钮裁断」。这里给一条看得见的细滚动条 + 轨道。
 */
.dialog__body::-webkit-scrollbar {
  width: 8px;
}

.dialog__body::-webkit-scrollbar-thumb {
  background-color: var(--color-window-edge);
  border: 2px solid transparent;
  background-clip: content-box;
}

.dialog__body::-webkit-scrollbar-track {
  background: rgb(0 0 0 / 0.3);
}

.dialog__footer {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  padding: 8px 12px;
  border-top: 1px solid var(--color-cold-line);
  background: transparent;
}

/* ── 过渡 ── */
.dialog-enter-active,
.dialog-leave-active {
  transition: opacity var(--dur-base) var(--ease-out);
}
.dialog-enter-active .dialog__panel,
.dialog-leave-active .dialog__panel {
  transition:
    transform var(--dur-base) var(--ease-out),
    opacity var(--dur-base) var(--ease-out);
}
.dialog-enter-from,
.dialog-leave-to {
  opacity: 0;
}
.dialog-enter-from .dialog__panel,
.dialog-leave-to .dialog__panel {
  transform: translateY(12px) scale(0.98);
  opacity: 0;
}
</style>
