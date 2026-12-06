<script setup lang="ts">
import { computed, provide } from 'vue'

import { useMapViewStore, useWorkbenchStore } from '@/stores'
import { AirPanel } from '@/components/air'
import AircraftRoster from '@/components/air/AircraftRoster.vue'
import { ContainersPanel } from '@/components/containers'
import { ExclusiveRulesPanel } from '@/components/exclusive'
import { SESSION_STEP_GATE } from '@/components/session'
import { SupplyPanel } from '@/components/supply'
import CounterOrderPanel from './CounterOrderPanel.vue'

/**
 * 条 12（M2）+ 条 13/19（批 A）：**点非战斗单位开的动作会话**（`MapSessionKind:'unit'`）
 *
 * 按所点单位的类型（`mapView.unitActionFamily`）分派到**既有**面板；面板只画**挑定的那一段**：
 *   · supply（sp / 运输点 / 编内卡车 / 延补队）⇒ `SupplyPanel`（`sp` / `dumpBlow` / `transport` /
 *     `extender` / `loadUnload` 五段里的一段）
 *   · air（空军基地）⇒ `AirPanel`（`refit` / `airstrip` / `reduce` / `capture` / `place` 里的一段）
 *   · fort（工事 hedgehog）⇒ `ExclusiveRulesPanel`（`hedgehog` 段）
 *
 * ★ 动作入口只剩**右键菜单**（`facilityActionKeysNow` ∩ 本环节闸门）；左键只做"选中 / 看信息"：
 *   设施左键不再弹操作菜单；非设施的单一动作仍沿用 `mapView.unitActionOptions(instanceId)`
 *   的"只有一项时省掉菜单"口径（值随每项给出规则号，组件**不自己拼规则号或阶段名**）。
 *
 * 分层纪律（CODE_SPEC）：本组件**只做分派、不算规则** —— 各面板自身仍是唯一的事实来源。
 */

/** AirPanel 认的段（与 `AirPanel` 的 `only` 联合类型同源） */
const AIR_ONLY = ['mission', 'admin', 'place', 'refit', 'airstrip', 'reduce', 'capture'] as const
/** SupplyPanel 认的段 */
const SUPPLY_ONLY = [
  'check',
  'ledger',
  'sp',
  'dumpBlow',
  'transportMerge',
  'transportSplit',
  'extender',
  'loadUnload',
] as const
/** ExclusiveRulesPanel 认的段 */
const FORT_ONLY = ['info', 'actions', 'panzer', 'security', 'hedgehog', 'marker'] as const

type AirOnly = (typeof AIR_ONLY)[number]
type SupplyOnly = (typeof SUPPLY_ONLY)[number]
type FortOnly = (typeof FORT_ONLY)[number]

const mapView = useMapViewStore()
const workbench = useWorkbenchStore()

/** 条 14：基地格窗户自己的标题（`AirBaseView` 不含 `name`，按算子 id 取回） */
const actionBaseTitle = computed(() => {
  const base = mapView.actionBase
  if (base === null) return ''
  const unit = workbench.units.find((item) => item.instanceId === base.id)
  return unit?.name ?? `${base.hex.col}.${base.hex.row}`
})

/** 这一枚设施此刻能做的操作（空＝不该有本会话；判据在 store） */
const options = computed(() => mapView.unitActionOptions(mapView.unitActionUnitId ?? ''))

/**
 * 挑定的那一段（值是目标面板的段名）
 *
 * 左键只做"选中 / 看信息"：动作一律从**右键菜单**挑，挑中后经 `unitActionIntent` 落到这里；
 * 非设施的单一动作（13.2f 装卸等）仍沿用"只有一项时省掉菜单"的口径。
 */
const activeOnly = computed<string | null>(() => {
  if (mapView.unitActionIntent !== null) return mapView.unitActionIntent.only
  // 基地左键＝看驻机名册（信息），不自动展开动作段
  if (mapView.actionBase !== null) return null
  const list = options.value
  if (list.length !== 1) return null
  return list[0]!.only
})

function narrow<T extends string>(pool: readonly T[], value: string | null): T | null {
  return value !== null && (pool as readonly string[]).includes(value) ? (value as T) : null
}

const airOnly = computed<AirOnly | null>(() => narrow(AIR_ONLY, activeOnly.value))
const supplyOnly = computed<SupplyOnly | null>(() => narrow(SUPPLY_ONLY, activeOnly.value))
const fortOnly = computed<FortOnly | null>(() => narrow(FORT_ONLY, activeOnly.value))
const orderOnly = computed(() =>
  narrow(['railGauge', 'railMove', 'breakdown'] as const, activeOnly.value),
)
const showRoster = computed(
  () => mapView.actionBase !== null && (activeOnly.value === null || activeOnly.value === 'refit'),
)

/**
 * 2026-11-26（用户实测：铁路运输（13.3）的窗里冒出「修建/改进基地(15.3)」「缩减基地(15.4)」）：
 * 设施动作**由右键菜单选段**（定稿 §4.1），会话窗只画**已选的那一段**。此处不再列一份与菜单
 * 同名的动作清单——清单既与菜单重复，也会因为排在"已选段"之前而把别的会话（如 13.3 铁路运输）
 * 顶成设施菜单。剩下唯一要管的，是"点什么都没画"时别留一张空白窗。
 */

/** 空窗兜底的一行字（不给按钮，动作仍在右键菜单） */
const emptyHint = computed(() =>
  mapView.unitActionFamily === 'air'
    ? '空军基地：左键只出驻机名册；整备 / 修建 / 缩减在右键菜单'
    : '本设施的动作用右键菜单选段（会话窗只画选中的那一段）',
)

/**
 * U1-b：本会话自己的待决事项＝收窄后的**一段**（左键不再有"能做什么"的菜单）。
 * 子面板（`AirPanel` / `SupplyPanel` / `ExclusiveRulesPanel`）各自已经只画一段，
 * 这里把门放行（`null` ⇒ `<SessionStep>` 全部通过），避免把子面板自己的步骤也按 `unit:actions` 遮住。
 */
provide(
  SESSION_STEP_GATE,
  computed(() => null),
)
</script>

<template>
  <!-- 只展开挑定的那一段：左键不再给操作菜单（动作从右键菜单挑） -->
  <!-- 条 14：基地格窗口自带标题容器（修前裸放名册，与其它窗混在一起） -->
  <section v-if="showRoster && mapView.actionBase !== null" class="roster-window">
    <h4 class="roster-window__title">空军基地 · {{ actionBaseTitle }}</h4>
    <AircraftRoster
      :key="mapView.actionBase.id"
      :base-id="mapView.actionBase.id"
      :aircraft="mapView.actionBaseAircraft"
    />
  </section>
  <template v-else-if="activeOnly !== null">
    <CounterOrderPanel
      v-if="orderOnly !== null"
      :key="`${mapView.unitActionUnitId}:${orderOnly}`"
      :order="orderOnly"
    />
    <ContainersPanel
      v-else-if="activeOnly === 'formation'"
      only="actions"
      :subject-id="mapView.unitActionUnitId"
    />
    <AirPanel
      v-else-if="mapView.unitActionFamily === 'air'"
      :only="airOnly"
      :base-id="mapView.actionBase?.id"
    />
    <SupplyPanel
      v-else-if="mapView.unitActionFamily === 'supply'"
      :only="supplyOnly"
      :subject-id="mapView.unitActionUnitId"
      :subject-hex="mapView.unitActionHex"
    />
    <ExclusiveRulesPanel v-else-if="mapView.unitActionFamily === 'fort'" :only="fortOnly" />
  </template>
  <p v-else class="action-menu__empty">{{ emptyHint }}</p>
</template>

<style scoped>
.roster-window {
  border: 1px solid var(--color-rule);
  border-radius: var(--radius-sm);
  padding: var(--space-2);
  background: var(--color-bg-2);
}
.roster-window__title {
  margin: 0 0 var(--space-2);
  color: var(--color-ink);
  font-size: var(--text-sm);
}
/* 2026-11-26：一步没选段时的兜底提示（不给按钮：设施动作只在右键菜单里挑） */
.action-menu__empty {
  margin: 0;
  color: var(--color-muted);
  font-size: var(--text-sm);
}
</style>
