<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'

import { BaseIcon } from '@/components/base'
import { clampDockOffset } from '@/components/map/dock-position'
import { counterImages } from '@/render/token-images'
import { useContainersStore, useOnlineStore, useWorkbenchStore, type AuxCardView } from '@/stores'

import { auxCardImageUrl } from './aux-card-image'
import BoxCardFace from './BoxCardFace.vue'

/**
 * **盒卡**（B12）：把「盒」按**真实辅助卡卡面**画出来，并把盒内算子摆进**标定好的分区**
 *
 * ## 依据
 *   卡面与分区来自用户 2026-09-16 交付的标定（`aux-cards.json`：7 张卡 / 若干分区，卡面像素矩形）；
 *   区内容物来自引擎名册（`BoxHolding`，按 `REGION_OF_BOX` 把分区对到盒的栏）。
 *   ⇒ 本组件只画被给的东西：**不算坐标、不判规则**；卡面本身由 `BoxCardFace.vue` 画
 *   （托盘里 320px、**浮窗**里更宽，两处共用同一份渲染）。
 *
 * ## 折叠（用户口径④）
 *   「**盒也是折叠打开**（**同时只展开一张**）」⇒ 卡头一行（名称 + 区内容物枚数）可点，
 *   展开后才是卡面；展开态由 `store` 管（`containers.cardOpenId`）。
 *
 * ## C-2（B35 切片 C）：**弹出为浮窗**
 *   「卡面 320px 宽，看图不方便」⇒ 卡头右侧的「弹出」把同一张卡放到 `position: fixed` 浮层里
 *   （更宽、可拖动、Esc 关、点关闭关）。拖动沿用唯一会话框那套几何（`clampDockOffset`）：
 *   松手时把**标题栏**夹回视口内，至少留 `DOCK_MIN_VISIBLE_PX` 可见 —— 拖不丢。
 */
const props = defineProps<{
  /** 一张卡的投影（卡面 + 分区 + 区内容物） */
  card: AuxCardView
  /** 联机等待席查看本方盒：允许开盒/弹窗看图，但盒内算子动作一律只读 */
  readOnly?: boolean
}>()

const containers = useContainersStore()
const workbench = useWorkbenchStore()
const online = useOnlineStore()

/** 联机等待席看本方盒：开盒与弹窗是信息查看，盒内算子动作按当前写权席封闭。 */
const viewerReadOnly = computed<boolean>(
  () => props.readOnly === true || (online.active && !online.canWrite),
)

/** 托盘里的显示宽度（像素；卡面按原始比例缩放。窄屏用百分比由外层控制） */
const displayWidth = ref(320)

/**
 * 浮窗**基准高度**（v5 定稿 2026-11-26）：宽由卡面比例反推、高以此为基准。
 * 苏外盒 888×1032 ⇒ 380×0.860 ≈ 327 宽（小样 326×380）；空军盒 906×700 ⇒ 492×380；
 * 死人堆 731×344 ⇒ 触到 660 上限后自然压成 660×311。所以宽度**不按视口比例**，只按卡比例。
 */
const BOX_POPUP_HEIGHT = 380

/** 浮窗宽度：`基准高 × 卡面宽高比`，再夹到 [240, 660] 与视口可用宽（右侧永远留给地图） */
const popupWidth = computed(() => {
  const { w, h } = props.card.imageSize
  const natural = Math.round(BOX_POPUP_HEIGHT * (w / h))
  const viewportCap = Math.max(240, window.innerWidth - 190)
  return Math.min(660, viewportCap, Math.max(240, natural))
})

/** 是否展开卡面（托盘里那张；用户口径④：同时只展开一张） */
const open = computed(() => containers.cardOpenId === props.card.id)

/** 是否正在**浮窗**里看这张卡（C-2） */
const popped = computed(() => containers.popupCardId === props.card.id)

/** 卡面图 URL（懒加载用；与 `token-images` 同一套编码） */
const imageUrl = computed(() => auxCardImageUrl(props.card.image))

/** 该卡内**算子总数**（卡头角标：一眼看出这张卡里有多少东西） */
const unitTotal = computed(() =>
  props.card.regions.reduce((total, region) => total + region.units.length, 0),
)

/** 展开时把图读进来（懒加载：不展开的卡不拉图） */
function onToggle(): void {
  containers.toggleCardOpen(props.card.id)
  if (containers.cardOpenId !== props.card.id) return
  void counterImages.preload([imageUrl.value])
}

/**
 * ★ 用户 2026-11-18：盒贴图已承载盒内算子的**全部单枚动作**（左键选中 / 右键菜单），
 * 展开卡不再另开同名「盒内动作」窗（死亡堆、空军盒）。盒内补给这条信息挪到卡头，
 * 免得随窗一起消失；其余盒子（拆分池 / 边缘盒…）的多字段批量窗仍由 store 决定。
 */
const airBoxSupply = computed(() => {
  if (props.card.boxKind !== 'air_box' || props.card.side === null) return null
  const holding = workbench.airBoxSupply(props.card.side)
  return holding.t === 0 ? `${holding.sp} SP` : `${holding.sp} SP + ${holding.t} T`
})

/* ────────────────────────── C-2 浮窗：拖动 / 关闭 ────────────────────────── */

const popupRef = ref<HTMLElement | null>(null)
/** 相对默认锚点（视口正中偏上）的平移量 */
const popupOffset = ref<{ dx: number; dy: number }>({ dx: 0, dy: 0 })
const drag = ref<{
  startX: number
  startY: number
  dx: number
  dy: number
  /** 是否已过阈值并接管指针（未接管时下面任何按钮的 click 照旧生效） */
  captured: boolean
} | null>(null)

/** 认作"拖动"的最小位移（px）：小于它就还是点击，不改按钮的语义 */
const DRAG_THRESHOLD_PX = 4

/** 打开浮窗（并把位置与图重置/读进来） */
function openPopup(): void {
  containers.setPopupCard(props.card.id)
  popupOffset.value = { dx: 0, dy: 0 }
  void counterImages.preload([imageUrl.value])
}

/** 关闭浮窗（Esc / ×） */
function closePopup(): void {
  drag.value = null
  containers.setPopupCard(null)
}

function onPopupPointerDown(event: PointerEvent): void {
  /*
   * 用户 2026-11-26（v5 定稿小样）：盒弹窗**只有贴图本身，无标题栏、无边框、无留边**
   * ⇒ 拖动把手改成贴图本身。
   *
   * 用户 2026-11-30（拖不动空军盒）：修前按「命中任何 button 就不拖」排除，于是
   * **贴满算子按钮的卡面几乎无处落手**——空军盒两栏全是飞机贴图按钮，整张窗拖不动；
   * 死亡堆／编队盒算子少、留白多，所以看起来"别的盒能拖"。
   *
   * 现在改成**阈值接管**：按下时谁都算拖动候选，只有真的移动过 `DRAG_THRESHOLD_PX`
   * 才 `setPointerCapture` 接管指针（接管后 click 会被改派给容器 ⇒ 拖动不会误选算子）；
   * 没移动就松手 ⇒ 没接管，算子贴图与「整备 / 拆分取用 / ×」的 click 原样生效。
   * 「×」与贴图动作按钮另有 `@pointerdown.stop`，不参与拖动。
   */
  drag.value = {
    startX: event.clientX,
    startY: event.clientY,
    dx: popupOffset.value.dx,
    dy: popupOffset.value.dy,
    captured: false,
  }
}

function onPopupPointerMove(event: PointerEvent): void {
  const current = drag.value
  if (current === null) return
  if (!current.captured) {
    const moved =
      Math.abs(event.clientX - current.startX) + Math.abs(event.clientY - current.startY)
    if (moved < DRAG_THRESHOLD_PX) return
    current.captured = true
    ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
  }
  popupOffset.value = {
    dx: current.dx + (event.clientX - current.startX),
    dy: current.dy + (event.clientY - current.startY),
  }
}

/**
 * 松手：把浮窗夹回视口内（**复用唯一会话框的同一套几何**，不另写一份回弹）
 *
 * `base` ＝ 偏移为零时浮窗所在的矩形 ⇒ 用当前矩形减去当前偏移即得（无需另存一份测量）。
 */
function onPopupPointerUp(): void {
  const current = drag.value
  drag.value = null
  // 没过阈值 ⇒ 那是一次点击（算子选中 / 整备 / 取用 / 关闭），不做回弹
  if (current === null || !current.captured) return
  const element = popupRef.value
  if (element === null) return
  const rect = element.getBoundingClientRect()
  const offset = popupOffset.value
  popupOffset.value = clampDockOffset({
    container: { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight },
    base: {
      left: rect.left - offset.dx,
      top: rect.top - offset.dy,
      right: rect.right - offset.dx,
      bottom: rect.bottom - offset.dy,
    },
    offset,
    // 无标题栏 ⇒ 整张贴图都要留在视口内（旧值 28 是给标题栏留的拖拽余量）
    headerHeight: 0,
  })
}

/** Esc 关浮窗（只有开着时才处理，免得抢别处的按键） */
function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !popped.value) return
  closePopup()
}

window.addEventListener('keydown', onWindowKeydown)
onUnmounted(() => window.removeEventListener('keydown', onWindowKeydown))
</script>

<template>
  <section class="boxcard" :class="{ 'boxcard--open': open }">
    <div class="boxcard__headrow">
      <button type="button" class="boxcard__head" @click="onToggle">
        <span class="boxcard__caret">
          <BaseIcon :name="open ? 'chevron-down' : 'chevron-right'" />
        </span>
        <span class="boxcard__name">{{ card.name }}</span>
        <span v-if="airBoxSupply !== null" class="boxcard__supply num">{{ airBoxSupply }}</span>
        <span class="boxcard__count num">{{ unitTotal }}</span>
      </button>
      <!-- C-2：弹出为浮窗（卡面 320px 宽时看图不方便） -->
      <button
        type="button"
        class="boxcard__pop"
        title="弹出为浮窗（可拖动、Esc 关）"
        @click="popped ? closePopup() : openPopup()"
      >
        ⧉
      </button>
    </div>

    <template v-if="open">
      <BoxCardFace :card="card" :width="displayWidth" :read-only="viewerReadOnly" />
    </template>

    <!-- C-2：浮窗（Teleport 到 body）。2026-11-26 定稿：只有贴图本身 —— 无标题栏、无边框、无留边 -->
    <Teleport to="body">
      <div
        v-if="popped && !containers.openCardNeedsWindow"
        ref="popupRef"
        class="boxpopup"
        role="dialog"
        :aria-label="card.name"
        :style="{
          transform: `translateX(-50%) translate(${popupOffset.dx}px, ${popupOffset.dy}px)`,
        }"
        @pointerdown="onPopupPointerDown"
        @pointermove="onPopupPointerMove"
        @pointerup="onPopupPointerUp"
        @pointercancel="onPopupPointerUp"
      >
        <BoxCardFace :card="card" :width="popupWidth" :read-only="viewerReadOnly" />
        <button
          type="button"
          class="boxpopup__close"
          :aria-label="`关闭 ${card.name}`"
          title="关闭（Esc）"
          @pointerdown.stop
          @click="closePopup"
        >
          ×
        </button>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.boxcard {
  border: 1px solid var(--color-rule);
  border-radius: var(--radius-sm);
  background: var(--color-panel);
  overflow: hidden;
}

.boxcard__headrow {
  display: flex;
  align-items: stretch;
}

.boxcard__head {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: 2px var(--space-2);
  border: none;
  background: var(--color-bg-2);
  color: var(--color-ink);
  cursor: pointer;
  text-align: left;
  font-size: var(--text-sm);
}

/* C-2：弹出按钮（与卡头同一行，不占卡面空间） */
.boxcard__pop {
  padding: 0 var(--space-2);
  border: 1px solid var(--color-rule);
  background: var(--color-bg-2);
  color: var(--color-ink);
  cursor: pointer;
}

.boxcard__name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.boxcard__count {
  color: var(--color-muted);
}

/* 空军盒：盒内补给（专规 1.6b），原先在「盒内动作」窗里，随重复窗一起收掉后挪到卡头 */
.boxcard__supply {
  color: var(--color-muted);
  font-size: var(--text-xs);
  white-space: nowrap;
}

/* ── C-2 浮窗：2026-11-26 定稿小样口径「只有贴图本身，无标题栏、无边框、无留边」 ──
   拖动手柄＝贴图（cursor: grab）；关闭是贴图右上角那枚悬浮圆 ×；Esc 仍然可关。 */
.boxpopup {
  position: fixed;
  /*
   * `left: 50%` 只把**左边缘**放到中线，而 transform 又被拖拽位移占用 ⇒ 居中交给模板里的
   * `translateX(-50%)`（按自身宽度回半宽），这里只留锚点。
   */
  left: 50%;
  /* 顶栏两行之下再留 4px：贴图不压信息栏，也不落到视口外 */
  top: 132px;
  z-index: 40;
  width: fit-content;
  /* v5 小样口径：≤660；右边缘永远留给地图（不让贴图顶到视口边） */
  max-width: min(660px, calc(100vw - 190px));
  /* 2026-11-26（用户第 3 条）：高度上限 380。宽已按卡比例反推，故这是兜底而非裁切主力：
     苏外盒自然落 327×380（小样 326×380）、空军盒 492×380、死人堆触 660 上限后 660×311。 */
  max-height: min(380px, 88vh);
  overflow: auto;
  border: none;
  border-radius: 0;
  background: transparent;
  /* 没有边框 ⇒ 用投影把贴图从底图上"抬起来"（小样同口径） */
  filter: drop-shadow(0 10px 26px rgba(20, 18, 15, 0.34));
  cursor: grab;
  touch-action: none;
}

.boxpopup__close {
  position: absolute;
  top: 6px;
  right: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: rgba(20, 18, 15, 0.62);
  color: #fff;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  backdrop-filter: blur(2px);
}

.boxpopup__close:hover {
  background: rgba(140, 47, 34, 0.9);
}
</style>
