<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'

import { RuleTip } from '@/components/base'
import { counterImages } from '@/render/token-images'
import { vLongPress } from '@/shared/long-press'
import { useContainersStore, useMapViewStore, useWorkbenchStore, type AuxCardView } from '@/stores'

import { auxCardImageUrl } from './aux-card-image'

/**
 * **盒卡卡面**（B35 切片 C-2 从 `BoxCard.vue` 抽出）
 *
 * 只画被给的东西：**卡面图 + 标定好的分区矩形 + 每格里的算子贴图**（卡面像素 × 显示比例）。
 * 抽出来的原因：托盘里（320px）与**浮窗**里（更宽）要看**同一张卡** ⇒ 一份渲染、两处使用，
 * 免得"托盘里改了、浮窗里没跟上"。
 *
 * 分层纪律：不算坐标（换算只是"卡面像素 × 比例"）、不判规则、不管展开与浮窗开关（那在 BoxCard）。
 */
const props = defineProps<{
  card: AuxCardView
  /** 显示宽度（像素）；比例由它除以卡面原始宽度得出 */
  width: number
  /** 联机等待席查看本方盒：只显示算子，不接收选中/右键动作 */
  readOnly?: boolean
}>()

/** ⑤：盒内算子被点选（第二次点同一枚 = 取消）；没有规则含义，只是"我指的是这一枚" */
const pickedUnitId = ref<string | null>(null)

const mapView = useMapViewStore()
const containers = useContainersStore()
const workbench = useWorkbenchStore()

/**
 * 用户 2026-11-18：**贴图上直接右键出菜单**（与地图算子一致）
 *
 * 能力由 store 按"当前环节 + 这一枚此刻实际能做什么"给出（能做的才出现）；
 * 这里只摆菜单、转发 key，不判规则。条款号进 `?`（`RuleTip`），菜单里不放说明文字。
 */
const menu = ref<{ unitId: string; x: number; y: number } | null>(null)

const menuActions = computed(() =>
  menu.value === null ? [] : mapView.boxUnitActions(props.card.id, menu.value.unitId),
)

function openMenu(unitId: string, event: MouseEvent): void {
  event.preventDefault()
  if (props.readOnly === true) return
  pickedUnitId.value = unitId
  if (mapView.boxUnitActions(props.card.id, unitId).length === 0) {
    menu.value = null
    return
  }
  menu.value = {
    unitId,
    x: Math.min(event.clientX, Math.max(8, window.innerWidth - 260)),
    y: Math.min(event.clientY, Math.max(8, window.innerHeight - 60)),
  }
}

/** 执行一项（store 落既有入口；菜单随即收起） */
function runAction(key: string): void {
  const current = menu.value
  if (current === null) return
  menu.value = null
  if (props.readOnly === true) return
  mapView.runBoxUnitAction(props.card.id, current.unitId, key)
}

/** 点菜单外 / Esc ⇒ 收起（菜单内的 pointerdown 已 stop） */
function closeMenu(): void {
  menu.value = null
}
function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && menu.value !== null) menu.value = null
}
window.addEventListener('keydown', onWindowKeydown)
onUnmounted(() => window.removeEventListener('keydown', onWindowKeydown))

// 换卡（浮窗/托盘里看另一张）⇒ 旧菜单不能挂在别人身上
watch(() => props.card.id, closeMenu)

/** 卡面显示比例（分区矩形 × 这个比例 = 屏上像素） */
const scale = computed(() => props.width / props.card.imageSize.w)
const displayHeight = computed(() => props.card.imageSize.h * scale.value)

/**
 * 批 D 切片 1（方案 §3 批 D 步骤 2，用户口径 #12）：**算子贴图放大到 32–40px**
 *
 * 按**显示宽度**分档：托盘里 320px 宽 ⇒ 32px；浮窗（`BoxCard` 的弹出视图）更宽 ⇒ 40px。
 * 修前一律固定 18px —— 在同一张卡面上小到看不清印值，与"盒里的算子要显示贴图"的口径不符。
 */
const unitSizePx = computed<number>(() => (props.width >= 420 ? 40 : 32))

/** 卡面图 URL（图档名含空格与大写 ⇒ 编码后取；与 `token-images` 同一套做法） */
const imageUrl = computed(() => auxCardImageUrl(props.card.image))

/**
 * ⑤（用户 2026-11-09）：**盒内算子的图也要读进来** —— 修前只预载了卡面图，
 * 于是每枚算子都命中 `counterImages.get(url) === null`，画成空占位（"盒里是空框"）。
 *
 * `counterImages` 是普通 Map（非响应式）⇒ 加载完要把 `imagesTick` 加一，模板才会重算。
 */
const imagesTick = ref(0)

const unitUrls = computed<string[]>(() =>
  props.card.regions.flatMap((region) =>
    region.units
      .map((unit) => unit.imageUrl)
      .filter((url): url is string => typeof url === 'string' && url.length > 0),
  ),
)

watch(
  [imageUrl, unitUrls],
  ([cardUrl, urls]) => {
    void counterImages.preload([cardUrl, ...urls]).then(() => {
      imagesTick.value += 1
    })
  },
  { immediate: true },
)

/** 卡面图是否已就绪（读 `imagesTick` 让加载完成后重算） */
const imageReady = computed(() => {
  void imagesTick.value
  return counterImages.get(imageUrl.value) !== null
})

/** 某一枚算子的图是否已就绪（同上） */
function unitReady(url: string): boolean {
  void imagesTick.value
  return counterImages.get(url) !== null
}

/**
 * 点选 / 取消（只影响卡面高亮，不提交任何动作）
 *
 * 用户 2026-11-18：**死亡堆**里点选一枚 = 直接进入 13.5 重建选格（高亮合法格 → 点格落位），
 * 不再经会话框/二次确认；其余盒的"选谁"仍只是卡面高亮。
 */
function pickUnit(unitId: string): void {
  if (props.readOnly === true) return
  const same = pickedUnitId.value === unitId
  pickedUnitId.value = same ? null : unitId
  mapView.pickBoxUnitAtFace(props.card.boxKind, unitId, same)
}

/** 分区在屏上的像素矩形（卡面像素 × 比例） */
function regionStyle(rect: { x: number; y: number; w: number; h: number }): Record<string, string> {
  return {
    left: `${rect.x * scale.value}px`,
    top: `${rect.y * scale.value}px`,
    width: `${rect.w * scale.value}px`,
    height: `${rect.h * scale.value}px`,
  }
}
</script>

<template>
  <div class="face" :style="{ width: `${width}px`, height: `${displayHeight}px` }">
    <img v-if="imageReady" class="face__image" :src="imageUrl" alt="" />
    <div v-else class="face__image face__image--pending" />

    <div
      v-for="region in card.regions"
      :key="region.id"
      class="face__region"
      :class="{ 'face__region--active': region.active === true }"
      :style="regionStyle(region.rect)"
    >
      <!--
        批 D 切片 1（口径 #12）：**分区标签只留名字与枚数** —— 规则号文字已去掉（标签在卡面上占位置，
        规则号属"旁边查得到"的信息，压掉视觉噪声才看得清卡面与算子）。
      -->
      <span class="face__region-label">
        {{ region.label }}
        <span v-if="region.units.length > 0" class="num">· {{ region.units.length }}</span>
      </span>

      <!--
        B31（用户口径 #12「盒里的算子要显示**贴图**，算子紧密排列在 box 区域里，一排不够就多排」）：
        只画算子图、**不显示额外文字**（名字/番号进 `title`），不截断枚数，靠 flex-wrap 自动多排。
      -->
      <ul class="face__units">
        <li
          v-for="unit in region.units"
          :key="unit.unitId"
          class="face__unit"
          :class="{ 'face__unit--picked': pickedUnitId === unit.unitId }"
        >
          <!--
            ⑤（用户 2026-11-09）+ 2026-11-18：盒内算子**可点选、可右键**。
            点 = 选中这一枚（再点取消）；右键 = 出**这一枚此刻能做**的菜单（条款号进 `?`）。
            这里不判规则、不提交动作；能力来自 store，与地图空军菜单同源。
          -->
          <button
            v-long-press="(event) => openMenu(unit.unitId, event)"
            type="button"
            class="face__unit-btn"
            :title="unit.name ?? unit.unitId"
            :disabled="readOnly"
            :aria-pressed="pickedUnitId === unit.unitId"
            @click="pickUnit(unit.unitId)"
            @contextmenu="openMenu(unit.unitId, $event)"
          >
            <img
              v-if="unit.imageUrl !== null && unitReady(unit.imageUrl)"
              class="face__unit-img"
              :style="{ width: `${unitSizePx}px`, height: `${unitSizePx}px` }"
              :src="unit.imageUrl"
              :alt="unit.name ?? unit.unitId"
            />
            <span
              v-else
              class="face__unit-img face__unit-img--missing"
              :style="{ width: `${unitSizePx}px`, height: `${unitSizePx}px` }"
            >
              {{ (unit.name ?? unit.unitId).slice(0, 2) }}
            </span>
            <!-- 标记盒的成组存量（如预备标记 ×14）：消耗时随派生值即时变化 -->
            <span v-if="unit.badge != null" class="face__badge">{{ unit.badge }}</span>
          </button>
        </li>
      </ul>
      <p v-if="region.units.length === 0 && region.note !== null" class="face__note">
        {{ region.note }}
      </p>

      <!--
        用户 2026-11-18（地图外盒）：多字段批量动作**在贴图上出按钮**。
        拆分池需要「母单位 + AR + 数量」，贴图点选做不到 ⇒ 按钮显式请求既有动作窗；
        展开卡本身不再自动顶窗（唯一入口 = 这个按钮）。
      -->
      <!-- p47：死亡堆显式入口 —— 展开只开卡面，点这个才开 430 动作窗 -->
      <button
        v-if="region.kind === 'dead_pile' && !readOnly"
        type="button"
        class="face__action"
        title="盒内动作：选一枚、重建或永久移除"
        @click="containers.requestCardWindow()"
      >
        盒内动作…
      </button>

      <button
        v-if="region.kind === 'breakdown_pool' && containers.breakdownFaceAvailable && !readOnly"
        type="button"
        class="face__action"
        title="拆分取用：选母单位 + AR + 数量"
        @click="containers.requestCardWindow()"
      >
        拆分取用…<RuleTip rule="20.0" />
      </button>

      <!--
        用户 2026-11-18（范围更正）：贴图按钮**只加给盒内唯一入口**的操作。
        空军盒的「整备」（1.4a）只能从盒里做，地图上没有别的入口 ⇒ 放在未激活分区的贴图上；
        建造标记的入口在地图上（对可用单位右键，专规 3.5），标记盒只显示存量、不加按钮。

        2026-12-07（用户）：盒内整备的**时机**跟图上基地整备一致（A 整备段「整备」环节），
        不在该环节就不摆这个按钮——判据与 store 侧 `requireAction('air.refit')` 同一条。
      -->
      <button
        v-if="
          region.kind === 'air_box_inactive' &&
          card.side === workbench.activeSide &&
          region.units.length > 0 &&
          workbench.actionAllowedNow('air.refit') &&
          !readOnly
        "
        type="button"
        class="face__action"
        title="1.4a：盒内免费整备（Inactive → Active，不耗 SP）"
        @click="containers.activateAirBox(workbench.activeSide)"
      >
        整备<RuleTip rule="1.4a" />
      </button>
    </div>

    <!-- 贴图右键菜单（Teleport 出卡面，免得被托盘/浮窗 overflow 裁掉） -->
    <Teleport to="body">
      <div
        v-if="menu !== null && !readOnly"
        class="boxmenu"
        :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
        @pointerdown.stop
        @contextmenu.prevent
      >
        <button
          v-for="action in menuActions"
          :key="action.key"
          type="button"
          class="boxmenu__item"
          @click="runAction(action.key)"
        >
          <span>{{ action.label }}</span>
          <RuleTip :rule="action.rule" />
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/*
 * 2026-11-26（v5 定稿）：盒窗「只有贴图本身，无标题栏、无边框、无留边」⇒ 卡面不再留 4px 外边距；
 * 圆角收到 3px（小样同口径），贴图直接贴到盒窗边缘。
 */
.face {
  position: relative;
  margin: 0;
}

.face__image {
  width: 100%;
  height: 100%;
  display: block;
  border-radius: 3px;
}

.face__image--pending {
  background: var(--color-bg-2);
}

.face__region {
  position: absolute;
  border: 1px dashed var(--color-accent);
  border-radius: 2px;
  /*
   * 批 D 切片 1（口径 #12）：**分区底不再盖卡面** —— 原来铺一层约七成不透明的白底，
   * 把卡面印的说明与图示糊掉了；现在只留虚线框（谁在哪一区一眼可辨），卡面本身透出来。
   */
  overflow: visible;
  padding: 1px 2px;
  font-size: var(--text-xs);
}

/* B31c：记录轨的"当前格"（运力标记推到这里）——金色实心边框 + 底纹，一眼看出推到哪一格 */
.face__region--active {
  border-color: var(--color-gold);
  border-style: solid;
  border-width: 3px;
  background: color-mix(in srgb, var(--color-gold) 22%, transparent);
}

.face__region-label {
  display: flex;
  gap: var(--space-1);
  color: var(--color-muted);
  white-space: nowrap;
}
/* 批 D 切片 1：分区标签上的规则号文字已删（对应那条样式类也随之删除） */

.face__units {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: 1px;
}

/* 贴图上的动作按钮（地图外盒拆分池）：不抢算子的位置，压在分区右下角 */
.face__action {
  position: absolute;
  right: 2px;
  bottom: 1px;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 0 var(--space-1);
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-panel) 88%, transparent);
  color: var(--color-ink);
  font-size: var(--text-xs);
  line-height: 1.4;
  cursor: pointer;
}

.face__action:hover {
  background: var(--color-bg-2);
}

.face__unit {
  display: flex;
  align-items: center;
  gap: 2px;
}

/* 贴图右键菜单（Teleport 到 body，定位用 fixed） */
.boxmenu {
  position: fixed;
  z-index: 60;
  min-width: 180px;
  max-width: 260px;
  padding: var(--space-1);
  display: flex;
  flex-direction: column;
  border: 1px solid var(--color-rule);
  border-radius: var(--radius-sm);
  background: var(--color-panel);
  box-shadow: var(--shadow-lg);
}

.boxmenu__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-ink);
  font-size: var(--text-sm);
  text-align: left;
  cursor: pointer;
}

.boxmenu__item:hover {
  background: var(--color-bg-2);
}

.face__unit-btn {
  position: relative;
  display: block;
  padding: 0;
  border: 2px solid transparent;
  border-radius: 2px;
  background: none;
  cursor: pointer;
  line-height: 0;
}

.face__unit-btn:disabled {
  cursor: default;
}

/* 标记盒的存量角标（如「×14」）：压在这一枚贴图右下角 */
.face__badge {
  position: absolute;
  right: -3px;
  bottom: -3px;
  padding: 0 3px;
  border-radius: 999px;
  background: var(--color-accent);
  color: var(--color-panel);
  font-size: 10px;
  font-weight: 600;
  line-height: 1.4;
  pointer-events: none;
}

/* ⑤：点选中的那一枚给一圈金色，与地图上"已选中"同一套视觉 */
.face__unit--picked .face__unit-btn {
  border-color: var(--color-gold);
  box-shadow: 0 0 0 1px var(--color-gold);
}

/* 尺寸由 `unitSizePx` 内联给（托盘 32px / 浮窗 40px）；这里只兜底一个最小值 */
.face__unit-img {
  width: 32px;
  height: 32px;
}

/* 图还没读进来时的占位：写出前两个字，至少能认出是哪一枚（修前是纯空框） */
.face__unit-img--missing {
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px dashed var(--color-rule);
  border-radius: 2px;
  color: var(--color-muted);
  font-size: var(--text-xs);
  line-height: 1;
  overflow: hidden;
}

.face__note {
  margin: 0;
  color: var(--color-muted);
}
</style>
