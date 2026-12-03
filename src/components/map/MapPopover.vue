<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'

import { BaseTag } from '@/components/base'

/**
 * 地图小窗（W7 C16）
 *
 * ## 为什么要有它
 *   规则书里的操作对象是**地图上的格与堆叠**（点堆叠看堆叠、点目标格选任务、在战斗发生处结算），
 *   所以「能在地图上做的选择就不要搬到侧栏」。本组件是那类就近小窗的**公共外壳**：
 *   锚在一个屏幕坐标上（由调用方用 `MapCanvas` 暴露的 `hexToLocal` 把格换算成像素），
 *   内容由调用方给；**不遮屏**（不像 `BaseDialog` 那样拦截整屏），故玩家仍能看着地图继续点。
 *
 * ## 交互纪律
 *   · 点小窗之外的地方**不自动关闭**：由调用方决定何时关（避免误触丢掉正在进行的九步流程）；
 *   · 提供显式关闭（×）；Esc 由快捷键层统一处理（它优先关小窗，见 `stores/hotkeys.ts`）；
 *   · **可拖动**：按住标题栏可把小窗挪开（拖走它才能点到被它压住的那几格——「窗口不定死」）。
 *     换到另一格（锚点变）时拖动位移自动归零，小窗回到新格的锚点上。
 */

const props = withDefaults(
  defineProps<{
    /** 是否显示 */
    open: boolean
    /** 锚点（视口内 CSS 像素；通常取被点格的中心） */
    x?: number
    y?: number
    title?: string
    /** 标题右侧的规则号标签 */
    rule?: string
    /**
     * `?` 的悬停补充（用户 2026-11-18：9.14c 掷了多少、按表该夺几点只放这里）
     *
     * 窗内不摆这类说明文字；`?` 是唯一的悬停载体。
     */
    ruleNote?: string
    /** 小窗宽度 */
    width?: string
    /**
     * v32 p26：纯堆叠窗按**整高右侧 side sheet**落位（贴地图右边、上下贴地图可视区）。
     *
     * 与普通锚点小窗的区别只在定位：不跟随点击格、不居中、不拖动；内容与页脚照旧。
     */
    sheet?: boolean
    /**
     * 可用区域（视口 CSS 像素）。默认＝整个窗口。
     *
     * 用户 2026-11-18：地图小窗层级低于左侧指令栏/底部托盘（`--layer-shell`），
     * 若贴边开在指令栏下面，**真实鼠标事件会被指令栏吃掉**（右键呼不出菜单）。
     * 调用方传入地图可视区，小窗夹在地图里，既不压栏也点得到。
     */
    bounds?: { left: number; right: number; top: number; bottom: number } | null
  }>(),
  { x: 0, y: 0, title: '', rule: '', ruleNote: '', width: '300px', bounds: null, sheet: false },
)

const emit = defineEmits<{ close: [] }>()
const root = ref<HTMLElement | null>(null)
const size = ref({ width: 300, height: 100 })
const viewport = ref({
  width: typeof window === 'undefined' ? 1024 : window.innerWidth,
  height: typeof window === 'undefined' ? 768 : window.innerHeight,
})
let observer: ResizeObserver | null = null
function measure(): void {
  viewport.value = { width: window.innerWidth, height: window.innerHeight }
  if (root.value !== null)
    size.value = { width: root.value.offsetWidth, height: root.value.offsetHeight }
}
watch(
  root,
  (element) => {
    observer?.disconnect()
    if (element !== null && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure)
      observer.observe(element)
      measure()
    }
  },
  { flush: 'post' },
)
if (typeof window !== 'undefined') window.addEventListener('resize', measure)
onBeforeUnmount(() => {
  observer?.disconnect()
  if (typeof window !== 'undefined') window.removeEventListener('resize', measure)
})

/* ── 拖动（标题栏按住拖） ── */

/** 当前拖动位移（相对锚点） */
const offset = ref({ dx: 0, dy: 0 })

/** 一次拖动的起点（指针按下时的屏幕坐标与当时的位移） */
const drag = ref<{ x: number; y: number; dx: number; dy: number } | null>(null)

function onHeaderPointerDown(event: PointerEvent): void {
  if (props.sheet || event.button !== 0) return
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture(event.pointerId)
  drag.value = { x: event.clientX, y: event.clientY, dx: offset.value.dx, dy: offset.value.dy }
}

function onHeaderPointerMove(event: PointerEvent): void {
  const state = drag.value
  if (state === null) return
  offset.value = {
    dx: state.dx + (event.clientX - state.x),
    dy: state.dy + (event.clientY - state.y),
  }
}

function onHeaderPointerUp(event: PointerEvent): void {
  const handle = event.currentTarget as HTMLElement
  if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId)
  drag.value = null
}

// 换格（锚点变）⇒ 位移归零：小窗回到新格的锚点上，不把上一格的拖动残留带过来
watch(
  () => [props.x, props.y],
  () => {
    offset.value = { dx: 0, dy: 0 }
  },
)

/** 视口边界内夹取（保证小窗始终看得见，且拖得到） */
const position = computed(() => {
  const clampX = (value: number, min: number, max: number): number =>
    Math.min(Math.max(value, min), Math.max(max, min))
  const area = props.bounds
  /*
   * p26：整高右侧 sheet——贴地图可视区右边，上沿贴顶、下沿贴底；
   * 不再使用格子锚点，也不吃标题栏拖动位移。
   */
  if (props.sheet && area !== null) {
    return {
      left: `${area.right - size.value.width}px`,
      top: `${area.top}px`,
      height: `${area.bottom - area.top}px`,
    }
  }
  const half = size.value.width / 2
  if (typeof window === 'undefined') {
    return { left: `${props.x + offset.value.dx}px`, top: `${props.y + offset.value.dy}px` }
  }
  // 用户 2026-11-18：有可用区（地图可视区）就夹在里面，避免落到指令栏/托盘下面被吞事件
  const minX = (area === null ? 8 : area.left) + half
  const maxX = (area === null ? viewport.value.width - 8 : area.right) - half
  const minY = area === null ? 8 : area.top
  const maxY = (area === null ? viewport.value.height - 8 : area.bottom) - size.value.height
  return {
    left: `${clampX(props.x + offset.value.dx, minX, maxX)}px`,
    top: `${clampX(props.y + offset.value.dy, minY, maxY)}px`,
  }
})

/** 是否正在拖动（给标题栏换个光标） */
const dragging = computed(() => drag.value !== null)
</script>

<template>
  <div
    v-if="props.open"
    ref="root"
    class="popover"
    :class="{ 'popover--sheet': props.sheet }"
    :style="{ ...position, width: props.width }"
  >
    <header
      class="popover__header"
      :class="{ 'popover__header--dragging': dragging }"
      :title="props.sheet ? undefined : '按住拖动小窗'"
      @pointerdown="onHeaderPointerDown"
      @pointermove="onHeaderPointerMove"
      @pointerup="onHeaderPointerUp"
      @pointercancel="onHeaderPointerUp"
    >
      <span class="popover__title">{{ props.title }}</span>
      <!-- 规则号只进悬停提示（用户 2026-11-09：窗内不摆规则号，只留一个 `?`） -->
      <BaseTag
        v-if="props.rule !== ''"
        kind="neutral"
        :title="
          props.ruleNote === '' ? `规则 ${props.rule}` : `规则 ${props.rule} · ${props.ruleNote}`
        "
        :aria-label="
          props.ruleNote === '' ? `规则 ${props.rule}` : `规则 ${props.rule} · ${props.ruleNote}`
        "
      >
        ?
      </BaseTag>
      <button
        class="popover__close"
        type="button"
        aria-label="关闭小窗"
        @pointerdown.stop
        @click="emit('close')"
      >
        ×
      </button>
    </header>
    <div class="popover__body">
      <slot />
    </div>
    <footer v-if="$slots.footer" class="popover__footer">
      <slot name="footer" />
    </footer>
  </div>
</template>

<style scoped>
.popover {
  /* v8 窗壳：方角、1px 冷线、半透明黑，头 30、正文 11.5 */
  --control-height: var(--window-control);
  --control-height-sm: var(--window-control-sm);
  --text-sm: var(--window-text-sm);
  --text-xs: var(--window-text-xs);
  --text-lg: var(--window-text-lg);
  max-width: calc(100vw - 2 * var(--space-2));
  max-height: calc(100vh - 2 * var(--space-2));
  display: flex;
  flex-direction: column;
  position: fixed;
  /* 批 4：地图小窗属地图内层级，压不过右侧栏 / 流程条（shell）与模态 */
  z-index: var(--layer-map-popup);
  transform: translate(-50%, 0);
  background: var(--color-window-glass);
  border: 1px solid var(--color-window-edge);
  border-radius: 0;
  box-shadow: -10px 10px 28px rgb(0 0 0 / 0.45);
  font-size: var(--window-text-sm);
  backdrop-filter: blur(14px);
}

.popover__header {
  flex: 0 0 var(--window-head-height);
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: 0 10px;
  border-bottom: 1px solid var(--color-cold-line);
  background: transparent;
  border-radius: 0;
  cursor: grab;
  /* 拖动时不要顺带选中标题文字 */
  user-select: none;
  touch-action: none;
}

.popover__header--dragging {
  cursor: grabbing;
}

/*
 * p26：纯堆叠窗＝整高右侧 side sheet。
 * 上/下沿由地图可视区算出，高度整段；正文吃掉剩余高度，页脚钉底。
 */
.popover--sheet {
  max-height: none;
  transform: none;
}

.popover--sheet .popover__header {
  cursor: default;
}

.popover--sheet .popover__body {
  flex: 1 1 auto;
  max-height: none;
}

/* p26 页脚没有分隔线，只把提示钉在 sheet 底边 */
.popover--sheet .popover__footer {
  flex: 0 0 auto;
  border-top: 0;
}

.popover__title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-family: var(--font-head);
  font-size: var(--window-title-size);
  font-weight: 600;
  letter-spacing: 0.04em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.popover__close {
  width: var(--control-height-sm);
  height: var(--control-height-sm);
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--color-cold-mute);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

.popover__close:hover {
  background: transparent;
  color: var(--color-cold-ink);
}

.popover__body {
  min-height: 0;
  padding: 8px 10px;
  max-height: 46vh;
  overflow: auto;
}

.popover__footer {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  padding: 8px 10px;
  border-top: 1px solid var(--color-cold-line);
  background: transparent;
  border-radius: 0;
}

/*
 * 右键菜单变体：右侧子菜单是 `.popover__body` 之外的绝对定位浮层，
 * 若 body 仍是 `overflow:auto` 会被直接裁掉 ⇒ 放行溢出并取消内部滚动上限。
 */
.popover--menu {
  max-height: none;
}

.popover--menu .popover__body {
  max-height: none;
  overflow: visible;
}
</style>
