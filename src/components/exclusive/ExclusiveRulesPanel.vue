<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'

import { BaseButton, BasePanel, BaseTag, RuleNote, RuleTip } from '@/components/base'
import { CounterPicker, type CounterPickerItem } from '@/components/game'
import UiField from '@/components/UiField.vue'
import { counterImageUrlOf, hexLabel, useMapViewStore, useWorkbenchStore } from '@/stores'

import { useRefereeTools } from '@/components/ui-mode'

import { actsShown, infoShown, sectionShown, type ExclusiveOnly } from './section-scope'

/**
 * 专规机制面板（W6 B19：Smolensk 专规 1.2 / 1.7 / 2.1a / 2.2 / 3.3b / 3.4 / 3.5）
 *
 * 覆盖用户要求的八件事（**全部走引擎判定**；本组件只画表、收输入、把输入写回 store）：
 *   · 动员分批解锁（2.4）：时点日历列出解锁日；
 *   · 装甲集群分界线与 SP 平分（专规 3.4 / 专规 3.4a / 专规 3.4b）：声明编队归属 ⇒ 相位末分界线义务；Supply Table 均分；
 *   · 容量提升与补给关闭时点（专规 1.2 / 专规 2.1a）：铁路容量与补给源开放状态；
 *   · 治安需求（专规 3.3b）：轴控城市未驻防、未盖 ZOC ⇒ 放苏军 Trainbusting；满足或转苏军 ⇒ H 清理段移除；
 *   · 可变撤离（专规 3.3c）与随机事件（专规 3.6，本作为 Supply Train / 地图外任务）：日历给时点，掷骰在 B18 面板；
 *   · 建设标记（3.5）：剧本 1/2 各 3 枚，免费建桥（13.8b）或简易机场（15.2），一次性、不可重建；
 *   · 苏军空军限制（专规 2.2 Red Air Force / 轴方 专规 3.2a）：阵营层预检（权威否决在引擎 assignAirMission 内）。
 *
 * 分层纪律（CODE_SPEC）：结论一律来自 store 对引擎的调用，这里不做任何规则计算。 */

const workbench = useWorkbenchStore()
const mapView = useMapViewStore()

/**
 * 用户 2026-12-04：工事修完 / 缩减完即收窗。
 *
 * 修前按钮直接调 store，`unitActionIntent` 不撤 ⇒ 工程窗以完成态继续挂着。
 * 成功才收；被规则拒绝时保留窗与原因。
 */
function runHedgehogBuild(): void {
  if (workbench.buildHedgehogNow()) mapView.clearUnitActionContext()
}
function runHedgehogReduce(): void {
  if (workbench.reduceHedgehogNow()) mapView.clearUnitActionContext()
}

/** 专规 3.4：装甲集群声明表 */
const panzerUnitId = ref('')
/**
 * 专规 3.4：该算子属 Guderian 还是 Hoth —— **必须显式选**
 *
 * 修前默认 `'guderian'`：不动下拉就点「手工覆盖归属」，会把任何一个算子静默判成 Guderian，
 * 连 专规 3.4b 的分界线义务也随之算错。故默认空串，未选集群时按钮禁用。
 */
const panzerGroupChoice = ref<'' | 'guderian' | 'hoth'>('')
const panzerMultiUnit = ref(true)

/** 专规 3.4b：Supply Table 到货点数（绑定 store，均分结果由引擎给出） */
const spSplit = computed(() => workbench.panzerGroupSpSplit)

/** 13.8d 的一格一任务额度：按**当前选中的施工者**分别记账（原文主语是"一个工程能力单位"） */
const hedgehogLedger = computed(() => workbench.constructionLedgerOf(workbench.hedgehogEngineerId))

/** 3.3b / 3.5 / 专规 1.7：格输入与城市输入 */

/** 专规 3.3b：治安检查结果 */
/** 16.0b/c：勾选/取消施工小队（只有这批单位作业后本阶段不能再移动） */
function toggleHedgehogWorker(unitId: string): void {
  const current = workbench.hedgehogInputs.workerIds
  workbench.hedgehogInputs = {
    ...workbench.hedgehogInputs,
    workerIds: current.includes(unitId)
      ? current.filter((id) => id !== unitId)
      : [...current, unitId],
    // 换施工小队后旧付款站可能不再覆盖全体（12.3a/12.3b）⇒ 清空重选
    payDumpId: null,
  }
}

/** 16.0b 的工程兵路线：换工程兵时旧付款站可能已不可达 ⇒ 清空 */
function pickHedgehogEngineer(id: string | null): void {
  workbench.hedgehogEngineerId = id
  workbench.hedgehogInputs = { ...workbench.hedgehogInputs, payDumpId: null }
}

/** 16.0b 切换执行途径：旧的施工者与付款站不再对应 ⇒ 清空付款站 */
function changeHedgehogMode(): void {
  workbench.hedgehogInputs = { ...workbench.hedgehogInputs, payDumpId: null }
}

const security = computed(() => workbench.securityNeeds)

/**
 * 16.0b：**目标格内**可被指定的施工小队（算子图阵列）
 *
 * 修前这里是「己方全部单位」的文字按钮（剧本 1 实测 95 枚）——既不是目标格内候选，
 * 也不是算子图阵列（B14 / 用户口径⑪）。改为只列目标格内、就地给出不能选的原因。
 */
const hedgehogSquadItems = computed<readonly CounterPickerItem[]>(() => {
  const hex = workbench.hedgehogTargetHex
  if (hex === null) return []
  const movedIds = new Set(
    workbench.units
      .filter((unit) => unit.mpSpent > 0 || unit.airTransportThisPhase != null)
      .map((unit) => unit.instanceId),
  )
  return workbench.units
    .filter(
      (unit) =>
        unit.isCombat === true &&
        unit.re > 0 &&
        unit.side === workbench.activeSide &&
        unit.hex.col === hex.col &&
        unit.hex.row === hex.row,
    )
    .map((unit) => ({
      id: unit.instanceId,
      imageUrl: counterImageUrlOf(unit),
      name: `${unit.name}（RE ${unit.re}${unit.engineerCapable ? '｜具工程能力' : ''}）@ ${hexLabel(unit.hex)}`,
      selected: workbench.hedgehogInputs.workerIds.includes(unit.instanceId),
      hex: unit.hex,
      disabledReason:
        unit.mode.mode !== 'combat'
          ? '须处于战斗模式（16.0b）'
          : movedIds.has(unit.instanceId)
            ? '该单位本阶段已移动（16.0b）'
            : null,
    }))
})

/**
 * 16.0b/c 的第二条执行途径：具工程能力的单位（13.8d）
 *
 * 与空军建造窗（`AirConstructionSection`）用同一套算子图阵列 + 同一尺寸，
 * 不再一个窗口下拉、另一个窗口点图（用户 2026-11-26「同类窗口 UI 样式一致」）。
 */
const hedgehogEngineerItems = computed<readonly CounterPickerItem[]>(() =>
  workbench.engineerChoices.map((unit) => ({
    id: unit.instanceId,
    imageUrl: counterImageUrlOf(unit),
    name: `${unit.name}（RE ${unit.re}）@ ${hexLabel(unit.hex)}`,
    selected: workbench.hedgehogEngineerId === unit.instanceId,
    hex: unit.hex,
  })),
)

/** 悬停某枚地面算子 ⇒ 同步地图高亮（与空军建造窗一致） */
function hoverUnit(id: string | null): void {
  const unit = id === null ? null : (workbench.units.find((item) => item.instanceId === id) ?? null)
  workbench.setHoverHex(unit?.hex ?? null)
}

/** 12.1b：已选的工事付款站（地图点选写入；不在当前施工者可达范围时照实标出） */
const hedgehogPayLabel = computed(() => {
  const id = workbench.hedgehogInputs.payDumpId
  if (id === null) return '（未选）'
  const dump = workbench.hedgehogPayDumps.find((item) => item.id === id)
  if (dump === undefined) return '（当前施工者不可达）'
  return `${hexLabel(dump.hex)}（${dump.sp} SP + ${dump.t} T）`
})

/** 面板关掉就退出地图选站模式，避免高亮残留、误吞地图点击 */
onBeforeUnmount(() => {
  workbench.hedgehogPayPick = false
})

/*
 * 2026-11-26 用户口径「右键菜单一个操作一个窗口」：
 *   16.0b 修建与 16.0c 缩减是**两个菜单项**，共进 `only='hedgehog'` 窗；
 *   窗口按 `hedgehogWindowTask` 只画选中的那一段（目标格 / 付款 / 主按钮 / 还差 的骨架两段一致）。
 */
const hedgehogTask = computed(() => workbench.hedgehogWindowTask)
const showHedgehogBuild = computed(
  () =>
    props.only === null ||
    props.only === 'actions' ||
    (props.only === 'hedgehog' && hedgehogTask.value === 'build'),
)
const showHedgehogReduce = computed(
  () =>
    props.only === null ||
    props.only === 'actions' ||
    (props.only === 'hedgehog' && hedgehogTask.value === 'reduce'),
)

/** 专规 3.5：本面板是否是"右键开出来的落位窗"（窗里不再给二选一，操作已由菜单定死） */
const markerWindow = computed(() => props.only === 'marker')
/** 专规 3.5：落位主按钮出现前还差什么（null ＝ 可以出现；与落盘闸门同源） */
const markerPlaceMissing = computed<string | null>(() => workbench.constructionMarkerPlaceMissing)

/** 专规 2.1a：已关闭的补给源（当日） */
const closedSources = computed(() =>
  workbench.activeSupplySourceStatuses.filter((item) => !item.open),
)

/** 2.2：空军限制预检 */
const airAdvisory = computed(() => workbench.redAirForceAdvisory)

/** 专规 3.4a：义务对应的编队中文名 */
function groupLabel(group: 'guderian' | 'hoth'): string {
  return group === 'guderian' ? 'Guderian 2nd Panzer Group' : 'Hoth 3rd Panzer Group'
}

/** 专规 3.4a：义务名单里的单位名（找不到就退回 instanceId，不静默改名） */
function obligationUnitName(unitId: string): string {
  return workbench.units.find((unit) => unit.instanceId === unitId)?.name ?? unitId
}

/** 专规 3.4a：该单位是否已带 DG（按钮文案与禁用态用；状态取自算子本身） */
function obligationUnitDg(unitId: string): boolean {
  return workbench.units.find((unit) => unit.instanceId === unitId)?.mode.dg === true
}

/** 3.3b：标记该移除的**理由**（与引擎 `removalReasonOf` 的两个取值一一对应） */
function removalReasonLabel(reason: 'securityNeedsMet' | 'citySovietControlled' | null): string {
  if (reason === 'securityNeedsMet') return '治安需求已满足'
  if (reason === 'citySovietControlled') return '该城已转苏控'
  return '（无理由 ⇒ 不该移除）'
}

/** 3.4a：分界线的显示文本（地图数据缺失时给出提示，不臆造坐标） */
const boundaryLabel = computed(() => {
  const boundary = workbench.panzerGroupBoundary
  return boundary === null
    ? '（地图数据缺失）'
    : `${hexLabel(boundary.west)} → ${hexLabel(boundary.east)}`
})

/** 3.4a：Orsha 的显示文案 */
const orshaLabel = computed(() => {
  const hex = workbench.orshaHex
  return hex === null ? '（未找到）' : hexLabel(hex)
})

/** 专规 1.2：铁路容量提升日（从专规时点日历里按类别取，不写死日期） */
const railCapBoostDate = computed(
  () => workbench.exclusiveTimings.find((item) => item.kind === 'railCapBoost')?.date ?? '—',
)

/** 专规 3.4：一次性写入「是否多单位编队」与「所属集群」两个声明（未选算子/未选集群即不动作） */
function declarePanzerGroup(): void {
  const group = panzerGroupChoice.value
  const unitId = panzerUnitId.value
  if (group === '' || unitId === '') return
  workbench.setMultiUnitFormationNow(unitId, panzerMultiUnit.value)
  workbench.setPanzerGroupNow(unitId, group)
}

/**
 * B17a-3：**只渲染哪一段**（默认全渲染，引擎验证页照旧）
 *
 * 与前两批（增援 / 盒内）同一套做法，理由也一样（方案 §10①「右侧栏只读」）：
 *   · **只读信息**（`info`）：容量提升与补给关闭的时点、当日专规时点、分界线与已归属计数、
 *     分界线义务提示、治安需求的逐城明细、工事当前等级/上限与相位台账、建设标记余量、
 *     补给缓存持仓、苏军空军限制、错误条 —— 这些是"随时想看一眼"的；
 *   · **动作**（`actions`）：装甲集群的手工覆盖与 SP 归属声明、治安检查与轴控声明、
 *     工事修建/缩减与工程兵选择、建设标记的放置与枚数订正、补给缓存的使用 ——
 *     按方案 §4.3 进**会话框**（本面板的动作跨多个段，故由顶栏的「专规动作」按钮显式打开，
 *     不像增援那样由环节自动触发）。
 */
const props = withDefaults(defineProps<{ only?: ExclusiveOnly }>(), { only: null })

/**
 * ★ 用户 2026-10-25「**在什么环节，点什么单位才出现什么菜单**」：
 *   `panzer` / `security` / `hedgehog` / `marker` / `cache` 是**单个操作**的段 ——
 *   由 `mapView.unitActionOptions()`（设施动作族 ∩ 本环节闸门）挑出来，会话里只画这一段。
 *   `actions` 仍＝"动作全显"（顶栏的「专规动作」按钮 / 验证页用），`info` 仍＝只读信息。
 */
const showsInfo = computed(() => infoShown(props.only))

/**
 * ★ 用户 2026-10-25：**裁判工具统一按 `showsReferee` 收掉**（对局台不铺、验证页保留）。
 *
 * 本面板里的裁判工具（改值 / 订正 / 覆写）：
 *   · **专规 3.4 装甲集群归属的手工覆盖**（`setPanzerGroupNow` / `setMultiUnitFormationNow`）——
 *     集群由**算子上的白条**决定（原文「A thin white stripe differentiates Hoth's units」，
 *     本作落在 `units-axis.json` 的 `panzerGroup`），手改是订正；
 *   · **专规 3.5 建造标记「手改枚数」**（`setConstructionMarkersNow`）—— 枚数由剧本初设给定；
 *   · **3.3b 轴控城市声明的切换**（`toggleAxisCityControlNow`）—— 面板自己写着"由裁判维护"；
 *   · **专规 1.7 补给缓存「追加 1 枚」**（`addSupplyCacheNow`）—— 缓存来自开局 2 枚与 专规 1.6c 掷表。
 *
 * ★ 明确**不**收的（原文要求玩家声明）：
 *   「SP 归属（专规 3.4b）」——原文「All new Axis SP must **immediately** be assigned to a panzer group」，
 *   面板上的 `setDumpPanzerGroupNow` 是**玩家的义务**，收掉就没法付费；
 *   「治安检查 / 专规 3.3b 放置 Trainbusting」——专规明说「可在**任意相位**放置」（`noTiming`，不是裁判件）。
 */
const showsReferee = useRefereeTools()

/*
 * 判据本身在 `./section-scope.ts`（**纯函数**，有单测）：
 *   `sectionShown(only, section)` 管"这一节的只读本体出不出现"，
 *   `actsShown(only, section)` 管"这一节的动作可不可写"。
 *   ★ `info`（右栏只读）的语义是"节在、动作不写"——不是"节消失"（踩过）。
 */
const showsPanzer = computed(() => sectionShown(props.only, 'panzer'))
const showsSecurity = computed(() => sectionShown(props.only, 'security'))
const showsHedgehog = computed(() => sectionShown(props.only, 'hedgehog'))
const showsMarker = computed(() => sectionShown(props.only, 'marker'))
/**
 * 2026-11-26：单节窗（`only='hedgehog'|'marker'|…`）只画自己那一节
 *
 * 1.7 补给缓存 / 专规 2.2 苏军空军限制没有分节枚举，修前在**任何**单节窗里都跟着渲染
 * （实机：建造标记窗尾部挂着「1.7 补给缓存」）。它们只在整页 / 会话全动作 / 只读右栏出现。
 */
const showsLoose = computed(
  () => props.only === null || props.only === 'actions' || props.only === 'info',
)

/** 各节的"动作可写"开关（模板里用，避免逐处写函数调用） */
const actsPanzer = computed(() => actsShown(props.only, 'panzer'))
const actsSecurity = computed(() => actsShown(props.only, 'security'))
const actsHedgehog = computed(() => actsShown(props.only, 'hedgehog'))
const actsMarker = computed(() => actsShown(props.only, 'marker'))

/**
 * B37：**分节置顶判据**（哪一节"本环节该做"）
 *
 * 只读 store 的投影（`exclusiveSectionPins`）——组件不比较规则号、也不自己判时机。
 */
const pins = computed(() => workbench.exclusiveSectionPins)

/**
 * 会话窗（`only='panzer'`）只画**选择件**
 *
 * 用户 2026-11-16：「阶段末弹出的装甲集群界面太长、字太多」——
 * 纯告知已由引擎段末自动判定 + 一行日志（不弹窗）；真需要玩家选的只剩
 * 「命中多枚时选哪枚投 DG」与「未归属 SP 选哪个集群」。
 * 故本分支不铺 RuleNote 长文、只读标签与均分输入，条款号收进 `?`。
 */
const compactPanzer = computed(() => props.only === 'panzer')
</script>

<template>
  <BasePanel title="专规机制（1.2 / 1.7 / 2.1a / 2.2 / 3.3b / 3.4 / 3.5）">
    <!-- ══ 只读信息段（B17a-3：留右栏；会话里只保留必要的动作上下文） ══ -->
    <template v-if="showsInfo">
      <!-- ── · 容量提升与补给关闭时点（1.2 / 2.1a） ── -->
      <p class="muted">
        时点与容量（1.2 / 2.1a）：铁路容量于 {{ railCapBoostDate }} 提升（Entry L 至 Entry E
        及以西南缘补给源按 2.1a 永久关闭（关闭后不再产出补给源）。
      </p>
      <div class="row">
        <BaseTag kind="info">{{ workbench.date }}（第 {{ workbench.turn }} 回合）</BaseTag>
        <span class="num">
          铁路容量：轴 {{ workbench.railCapToday.axis }} / 苏
          {{ workbench.railCapToday.soviet }}（1.2）
        </span>
        <span class="num">
          当日补给源：开放
          {{ workbench.activeSupplySourceStatuses.length - closedSources.length }} / 共
          {{ workbench.activeSupplySourceStatuses.length }}（{{ workbench.activeSide }}）
        </span>
      </div>
      <p v-if="closedSources.length > 0" class="warn">
        <BaseTag kind="danger">2.1a</BaseTag>
        {{ workbench.activeSide }} 已关闭的补给源：{{
          closedSources.map((item) => `${hexLabel(item.hex)}（${item.closedBy}）`).join('、')
        }}
      </p>

      <p class="muted">
        当日专规时点（{{ workbench.todaysTimings.length }} 条）：
        <template v-if="workbench.todaysTimings.length === 0">—</template>
        <template v-else>
          {{ workbench.todaysTimings.map((item) => `${item.rule} ${item.detail}`).join('；') }}
        </template>
      </p>
    </template>
    <!-- ══ 动作段（会话框）：3.4 / 3.3b / 16.0b·c / 3.5 / 1.7 ══ -->

    <details
      v-if="showsPanzer"
      class="excl"
      :open="pins.panzer"
      :style="{ order: pins.panzer ? 0 : 100 }"
    >
      <summary class="excl__title">
        <template v-if="compactPanzer">装甲集群</template>
        <template v-else
          >3.4 装甲集群（分界线<template v-if="workbench.panzerGroupRulesOn">
            / SP 归属 / 供给均分</template
          >）</template
        >
      </summary>
      <!-- ══ 会话窗：只留选择件（一窗一事；条款号进 `?`） ══ -->
      <div v-if="compactPanzer" data-testid="panzer-minimal">
        <div
          v-for="item in workbench.panzerDgChoiceObligations"
          :key="`dg-${item.group}`"
          class="row"
        >
          <BaseTag kind="danger">{{ item.group === 'guderian' ? 'Guderian' : 'Hoth' }}</BaseTag>
          <BaseButton
            v-for="unitId in item.unitIds"
            :key="unitId"
            variant="secondary"
            size="sm"
            @click="workbench.applyPanzerGroupDgNow(unitId)"
          >
            {{ obligationUnitName(unitId) }} 投 DG
          </BaseButton>
          <RuleTip rule="3.4a" />
        </div>
        <div
          v-for="dump in workbench.panzerGroupUnassignedDumps"
          :key="`pg-${dump.id}-min`"
          class="row"
        >
          <BaseTag kind="warning">{{ hexLabel(dump.hex) }}</BaseTag>
          <BaseButton
            variant="primary"
            size="sm"
            @click="workbench.setDumpPanzerGroupNow(dump.id, 'guderian')"
          >
            Guderian
          </BaseButton>
          <BaseButton
            variant="secondary"
            size="sm"
            @click="workbench.setDumpPanzerGroupNow(dump.id, 'hoth')"
          >
            Hoth
          </BaseButton>
          <RuleTip rule="3.4b" />
        </div>
      </div>
      <!-- ══ 非会话（验证页 / 右栏只读 / 动作全显）：保留完整说明 ══ -->
      <template v-else>
        <!-- ── · 装甲集群分界线与 SP 平分（3.4 / 3.4a；3.4b 为可选项） ── -->
        <hr />
        <RuleNote
          :title="
            workbench.panzerGroupRulesOn
              ? '装甲集群：分界线义务与到货 SP 均分（奇数点归 Guderian）'
              : '装甲集群：分界线义务'
          "
          :rule="workbench.panzerGroupRulesOn ? '3.4 / 3.4a / 3.4b' : '3.4 / 3.4a'"
        >
          <p class="muted">
            装甲集群（3.4）：至 19 August 止、只约束多单位编队（步兵师与独立单位不受限）。
            Guderian 编队须在分界线上或南、Hoth 须在上或北；与另一集群同堆叠或相邻，
            或处于错误一侧且在 Orsha 以东（19.xx 以西不受约束）⇒ 相位末对该编队一个单位投
            DG（3.4a）。<template v-if="workbench.panzerGroupRulesOn"
              >Supply Table 到货在均分给两集群后奇数点归 Guderian（3.4b）。</template
            >
            编队归属不用玩家设置：已按素材库的编队目录（3rd Panzer Group → Hoth，其余 →
            Guderian） 落进算子数据；下表只在需要手工覆盖时才用。
          </p>
        </RuleNote>
        <div class="row">
          <BaseTag kind="info">分界线 {{ boundaryLabel }}</BaseTag>
          <BaseTag kind="neutral">Orsha {{ orshaLabel }}</BaseTag>
          <span class="num">
            已归属 {{ workbench.panzerGroupAssignedCount }} 枚（默认取自素材编队目录）· 手工覆盖
            {{ Object.keys(workbench.panzerGroupAssignments).length }} 枚
          </span>
        </div>
        <!--
          ★ 用户 2026-11-09：集群归属**自动取自算子数据**（素材编队目录），对局台不再让玩家逐个指定；
          这两个下拉只在裁判工具态出现（手工覆盖 = 订正）。SP 归属仍由玩家选，见下方 3.4b 块。
        -->
        <div v-if="actsPanzer && showsReferee" class="row">
          <label class="field">
            算子
            <select v-model="panzerUnitId" class="select">
              <option :value="''">（选择）</option>
              <option
                v-for="unit in workbench.units"
                :key="unit.instanceId"
                :value="unit.instanceId"
              >
                {{ unit.name }} @ {{ hexLabel(unit.hex) }}
              </option>
            </select>
          </label>
          <label class="field">
            集群
            <select v-model="panzerGroupChoice" class="select">
              <option value="">— 选集群（3.4：不替裁判默认）—</option>
              <option value="guderian">Guderian</option>
              <option value="hoth">Hoth</option>
            </select>
          </label>
          <!-- 裁判工具：集群归属由算子上的白条决定（3.4），手改是订正 ⇒ 对局台不铺 -->
          <template v-if="showsReferee">
            <label class="field">
              <input v-model="panzerMultiUnit" type="checkbox" />
              属多单位编队（3.4）
            </label>
            <BaseButton
              v-if="panzerUnitId !== '' && panzerGroupChoice !== ''"
              variant="primary"
              size="sm"
              @click="declarePanzerGroup()"
            >
              手工覆盖归属（3.4）
            </BaseButton>
            <BaseButton
              v-if="panzerUnitId !== ''"
              variant="ghost"
              size="sm"
              @click="workbench.setPanzerGroupNow(panzerUnitId, null)"
            >
              撤销覆盖
            </BaseButton>
          </template>
        </div>
        <p v-for="(item, index) in workbench.panzerGroupObligations" :key="index" class="warn">
          <BaseTag kind="danger">{{ item.rule }}</BaseTag>
          {{ groupLabel(item.group) }}：{{ item.detail }}
          <!-- 3.4a：义务落盘 —— 只列**命中条件**的单位（编队内未命中的单位不在此处） -->
          <span v-if="actsPanzer" class="row">
            <template v-for="unitId in item.unitIds" :key="unitId">
              <BaseTag v-if="obligationUnitDg(unitId)" kind="neutral">已 DG</BaseTag>
              <BaseButton
                v-else
                variant="secondary"
                size="sm"
                @click="workbench.applyPanzerGroupDgNow(unitId)"
              >
                {{ obligationUnitName(unitId) }} 投 DG（3.4a）
              </BaseButton>
            </template>
          </span>
        </p>
        <p v-if="workbench.panzerGroupObligations.length === 0" class="muted">
          当前没有分界线义务（未声明归属 / 非多单位编队 / 已过 19 August / 无越线或同堆叠相邻）。
        </p>
        <div v-if="actsPanzer && workbench.panzerGroupRulesOn" class="row">
          <label class="field">
            Supply Table 到货 SP
            <UiField
              v-model="workbench.supplyTableSpInput"
              class="input num"
              type="number"
              min="0"
            />
          </label>
          <span class="num">
            均分（3.4b）：Hoth {{ spSplit.hoth }} / Guderian {{ spSplit.guderian }}（奇数点归
            Guderian）
          </span>
        </div>
        <!--
          3.4b：SP 的**归属**（每座补给站挂在哪个集群）

          ★ B50（用户 2026-09-17 口径）：3.4b 是 4.1a 的**可选项**，进开场共识；
            **未采纳 ⇒ 本块整块不出现**（约束也不生效，不留空壳说明）。
        -->
        <template v-if="workbench.panzerGroupRulesOn">
          <RuleNote
            title="SP 归属：新到的轴方 SP 必须归属某一装甲集群，「错误」集群不得用于多单位编队"
            rule="3.4b"
          >
            <p class="muted">
              SP 归属（3.4b）：所有新到的轴心国 SP 必须立即归属某一装甲集群；「错误」集群的 SP
              不能
              支付多单位编队的燃油、战斗或轰炸成本（其它用途不限）。未归属的轴方补给站会让上述三类付费被拒；
              在此逐个声明即可。
            </p>
          </RuleNote>
          <p v-if="workbench.panzerGroupUnassignedDumps.length === 0" class="muted">
            所有轴方补给站都已声明归属（或已过 19 August）。
          </p>
          <template v-if="actsPanzer">
            <div
              v-for="dump in workbench.panzerGroupUnassignedDumps"
              :key="`pg-${dump.id}`"
              class="row"
            >
              <BaseTag kind="warning">{{ hexLabel(dump.hex) }} 未归属</BaseTag>
              <span class="num">{{ dump.sp }} SP + {{ dump.t }} T</span>
              <BaseButton
                variant="primary"
                size="sm"
                @click="workbench.setDumpPanzerGroupNow(dump.id, 'guderian')"
              >
                归属 Guderian（2nd PG）
              </BaseButton>
              <BaseButton
                variant="secondary"
                size="sm"
                @click="workbench.setDumpPanzerGroupNow(dump.id, 'hoth')"
              >
                归属 Hoth（3rd PG）
              </BaseButton>
            </div>
          </template>
          <p class="num">
            已登记归属的补给站：{{ Object.keys(workbench.spDumpPanzerGroups).length }} 座
          </p>
        </template>
      </template>
    </details>

    <!-- ── · 装甲集群（B37：按本环节可做与否置顶/折叠） ── -->

    <details
      v-if="showsSecurity"
      class="excl"
      :open="pins.security"
      :style="{ order: pins.security ? 1 : 101 }"
    >
      <summary class="excl__title">3.3b 治安需求（Trainbusting 标记）</summary>
      <!-- ── · 治安需求（3.3b） ── -->
      <hr />
      <RuleNote
        title="治安需求：轴控城市须由可攻击单位占据或被轴方 ZOC 覆盖，否则放苏军 Trainbusting 标记"
        rule="3.3b"
      >
        <p class="muted">
          治安需求（3.3b）：轴心国控制的城市格应由一个可攻击单位占据或被轴方 ZOC 覆盖；
          否则在该格放一枚苏军 Trainbusting 标记（可在任意相位放置）； 在任意 H
          清理段，若需求满足或该城转苏控则移除。城市控制状态由裁判维护（下方勾选/输入）。
        </p>
      </RuleNote>
      <div class="row">
        <template v-if="actsSecurity">
          <label class="field">
            城市格（列.行）
            <UiField v-model="workbench.cityControlHexText" class="input" placeholder="18.18" />
            <BaseButton
              variant="secondary"
              size="sm"
              @click="workbench.beginCityControlHexPickNow()"
            >
              点地图选格
            </BaseButton>
          </label>
          <!-- 裁判工具：3.3b 的轴控状态由盘面推出、由裁判维护（面板原文如此）⇒ 对局台不铺 -->
          <BaseButton
            v-if="showsReferee"
            variant="secondary"
            size="sm"
            @click="workbench.toggleAxisCityControlNow(workbench.cityControlHexText)"
          >
            切换轴控声明（3.3b）
          </BaseButton>
        </template>
        <span class="num">
          轴控城市 {{ workbench.axisControlledCityKeys.length }} 座｜地图城市
          {{ workbench.mapCityHexes.length }} 座｜Trainbusting 标记
          {{ workbench.trainbustingMarks.length }} 枚
        </span>
        <BaseButton
          v-if="actsSecurity"
          variant="primary"
          size="sm"
          @click="workbench.applySecurityNeedsNow()"
        >
          执行治安检查（3.3b）
        </BaseButton>
      </div>
      <p v-if="security !== null" class="num">
        需放置 {{ security.placeAt.length }} 处：{{
          security.placeAt.length === 0
            ? '✓'
            : security.placeAt.map((hex) => hexLabel(hex)).join('、')
        }}｜需移除 {{ security.removeAt.length }} 处：{{
          security.removeAt.length === 0
            ? '✓'
            : security.removeAt.map((hex) => hexLabel(hex)).join('、')
        }}（{{
          workbench.phase === 'cleanUp' ? '当前 H 清理段 ⇒ 立即移除' : '须等到 H 清理段才移除'
        }}）
      </p>
      <!-- 逐城明细：哪座城要放标记、哪座该移除、为什么（动作取自 `checkSecurityNeeds`，理由取自 `removalReasonOf`） -->
      <RuleNote title="逐城明细：哪一城不满足治安需求（缺占据、缺 ZOC）" rule="3.3b">
        <p class="muted">
          逐城明细（3.3b）：轴控城市须由可攻击单位占据或被轴方 ZOC
          覆盖；两者都不满足即在任意相位放置一枚苏军 Trainbusting 标记；满足或该城转苏控 ⇒
          在任意 H 清理段移除。「移除理由」与「执行时机」两列即 3.3b 的两条闸门。
        </p>
      </RuleNote>
      <div v-for="row in workbench.securityCityDetails" :key="row.label" class="row">
        <BaseTag
          :kind="
            row.action === 'place' ? 'danger' : row.action === 'remove' ? 'warning' : 'neutral'
          "
        >
          {{ row.label }}
        </BaseTag>
        <span class="num">
          {{ row.controlledByAxis ? '轴控' : '非轴控' }}｜占据 {{ row.occupied ? '✓' : '✗' }}｜ZOC
          {{ row.zoc ? '✓' : '✗' }}｜标记 {{ row.marked ? '✓' : '✗' }}｜{{
            row.action === 'place'
              ? '需放标记'
              : row.action === 'remove'
                ? `需移除（${removalReasonLabel(row.removalReason)}${row.removalAllowedNow ? '，当前可执行' : '，须到 H 清理段'}）`
                : '无事'
          }}
        </span>
      </div>
    </details>

    <!-- ── · 治安需求（B37：按本环节可做与否置顶/折叠） ── -->

    <details
      v-if="showsHedgehog"
      class="excl"
      :open="pins.hedgehog"
      :style="{ order: pins.hedgehog ? 2 : 102 }"
    >
      <summary class="excl__title">
        {{
          props.only === 'hedgehog' && hedgehogTask === 'reduce'
            ? '16.0c 环形工事（缩减）'
            : props.only === 'hedgehog'
              ? '16.0b 环形工事（修建 / 改进）'
              : '16.0b/c 环形工事（修建 / 缩减）'
        }}
      </summary>
      <!-- ── 16.0b/c 环形工事的修建与缩减（＋专规 1.3a 印刷工事、1.3b 上限、2.3e 苏军禁建期） ── -->
      <RuleNote
        title="环形工事：移动阶段由格内指定小队修建（+1 级 2 SP）或缩减（−1 级免费）"
        rule="16.0b/c"
      >
        <p class="muted">
          16.0b/c 环形工事：在移动阶段由「目标格内指定的一小队单位」（RE 合计 ≥
          1、逐员战斗模式、本阶段未移动）修建（+1 级，2 SP/级）或缩减（−1
          级，免费）。每格每回合最多 ±1 级； 专规 1.3b 上限 1 级（苏军 1941 年 8 月 1
          日回合之前不得修建（专规 2.3e）； 专规 1.3a：地图印刷工事永久且不可降低（共
          {{ workbench.printedHedgehogPositions.length }} 处）。
        </p>
      </RuleNote>
      <RuleNote
        title="两条执行途径：原地小队（须在目标格内）/ 工程兵（2 格步行 MP 半径内）"
        rule="16.0b / 13.8d"
      >
        <p class="muted">
          两条执行途径（16.0b 原文「一个具有工程能力的单位也可以完成这项工作（13.8d）」）：
          ① 原地小队＝目标格内指定的一小队单位（须在目标格内）； ②
          工程兵（13.8d）＝具工程能力的单位在 2 格步行 MP 半径内施工（不必在目标格内），
          并额外受 13.8d 的公共前提约束（一格一任务、本阶段未移动、半径按地形算）。
        </p>
      </RuleNote>
      <div v-if="actsHedgehog" class="row">
        <label class="field">
          执行途径
          <select
            v-model="workbench.hedgehogExecutorMode"
            class="select"
            @change="changeHedgehogMode"
          >
            <option value="inPlace">① 目标格内指定的小队（16.0b）</option>
            <option value="engineer">② 工程兵（2 格半径内，13.8d）</option>
          </select>
        </label>
        <div v-if="workbench.hedgehogUsesEngineerRoute && props.only !== 'hedgehog'" class="field">
          <CounterPicker
            title="施工工程兵（13.8d）"
            hint="13.8d：须具工程能力、处于战斗模式（或 DG 朝战斗面）、本阶段未移动、在目标格 2 格步行 MP 内"
            :items="hedgehogEngineerItems"
            :size="40"
            @pick="pickHedgehogEngineer($event)"
            @hover="hoverUnit"
          />
        </div>
        <label class="field">
          目标格
          <UiField v-model="workbench.hedgehogInputs.hexText" class="input" placeholder="36.13" />
          <BaseButton
            v-if="props.only !== 'hedgehog'"
            variant="secondary"
            size="sm"
            @click="workbench.beginHedgehogHexPickNow(hedgehogTask)"
          >
            点地图选格
          </BaseButton>
          <span v-else-if="workbench.hedgehogTargetHex === null" class="num">
            点地图上高亮的施工格（13.8d）
          </span>
        </label>
        <div v-if="showHedgehogBuild" class="field">
          付款补给站（修建用；缩减免费）
          <div class="row">
            <BaseButton variant="secondary" size="sm" @click="workbench.toggleHedgehogPayPick()">
              {{ workbench.hedgehogPayPick ? '取消地图选站' : '在地图上选付款补给站' }}
            </BaseButton>
            <span class="num">
              {{ hedgehogPayLabel }}
              <template v-if="workbench.hedgehogPayPick">
                （点地图上高亮的补给站；12.3a/12.3b）
              </template>
            </span>
          </div>
        </div>
        <!-- 16.0b：修建 +1 级（2 SP/级） -->
        <template v-if="showHedgehogBuild">
          <BaseButton
            v-if="workbench.hedgehogBuildMissing === null"
            variant="primary"
            size="sm"
            @click="runHedgehogBuild"
          >
            修建 / 改进 +1 级（16.0b）
          </BaseButton>
          <span v-else class="num">{{ workbench.hedgehogBuildMissing }}</span>
        </template>
        <!-- 16.0c：缩减 −1 级（免费） -->
        <template v-if="showHedgehogReduce">
          <BaseButton
            v-if="workbench.hedgehogReduceMissing === null"
            variant="primary"
            size="sm"
            @click="runHedgehogReduce"
          >
            缩减 −1 级（16.0c：免费）
          </BaseButton>
          <span v-else class="num">{{ workbench.hedgehogReduceMissing }}</span>
        </template>
      </div>
      <p v-if="workbench.hedgehogUsesEngineerRoute" class="num">
        13.8d 施工者：{{ workbench.hedgehogEngineer?.name ?? '（未选工程兵）' }} → 目标格
        {{
          workbench.hedgehogTargetHex === null
            ? '（未填/格式错）'
            : hexLabel(workbench.hedgehogTargetHex)
        }}
        ｜步行 MP 距离
        {{
          workbench.hedgehogEngineerLegRange === null ? '—' : workbench.hedgehogEngineerLegRange
        }}（上限 2；超出即拒，13.8d）｜本阶段已施工：{{
          hedgehogLedger.hexes.join('、') || '—'
        }}（任务 {{ hedgehogLedger.task ?? '—' }}）
      </p>
      <p
        v-if="workbench.hedgehogUsesEngineerRoute && workbench.engineerChoices.length === 0"
        class="muted"
      >
        —
      </p>
      <div v-if="actsHedgehog && !workbench.hedgehogUsesEngineerRoute" class="row">
        <span class="muted">
          施工小队（目标格内点算子；只有这批单位作业后本阶段不能再移动）：
        </span>
        <CounterPicker
          v-if="hedgehogSquadItems.length > 0"
          title="施工小队（16.0b）"
          hint="16.0b：目标格内被指定的这一小队——RE 合计 ≥1、逐员战斗模式、本阶段未移动"
          :items="hedgehogSquadItems"
          :size="32"
          @pick="toggleHedgehogWorker($event)"
        />
        <span v-else class="num">还差：先「点地图选格」，格内己方单位会列在这里</span>
      </div>
      <p v-if="workbench.hedgehogErrorLine !== null" class="bad">
        <BaseTag kind="danger">{{ workbench.hedgehogError?.rule }}</BaseTag>
        {{ workbench.hedgehogErrorLine }}
      </p>
      <p class="num">
        本回合已提升/已降低的格：{{ Object.keys(workbench.hedgehogTurnLedger).length }} 格
      </p>
    </details>

    <!-- ── · 环形工事（B37：按本环节可做与否置顶/折叠） ── -->

    <details
      v-if="showsMarker"
      class="excl"
      :open="pins.constructionMarker"
      :style="{ order: pins.constructionMarker ? 3 : 103 }"
    >
      <summary class="excl__title">专规 3.5 建造标记（桥 / 简易机场）</summary>
      <!-- ── · 建设标记（3.5） ── -->
      <hr />
      <RuleNote title="建造标记：剧本 1/2 各 3 枚，轴方移动前放在有轴方战斗单位的格" rule="3.5">
        <p class="muted">
          建造标记（3.5）：剧本 1/2 初设各 3 枚（其余剧本 0 枚）。可在任一轴方移动阶段、
          在单位移动之前，把某一枚放进一个有轴方战斗单位的格——免费：桥按 13.8b 由 HQ
          架桥、简易机场按 15.2
          的标准简易机场处理；每枚只能用一次、且不可重建；只有苏军战斗单位进入其格才会被毁。
        </p>
      </RuleNote>
      <div class="row">
        <BaseTag :kind="workbench.constructionMarkers > 0 ? 'info' : 'neutral'">
          剩余 {{ workbench.constructionMarkers }} 枚
        </BaseTag>
        <template v-if="actsMarker">
          <!-- 裁判工具：枚数由剧本初设给定（3.5「剧本 1/2 各 3 枚」），手改是订正；对局窗里不铺 -->
          <label v-if="showsReferee && !markerWindow" class="field">
            <UiField
              class="input num"
              type="number"
              min="0"
              :model-value="workbench.constructionMarkers"
              @update:model-value="workbench.setConstructionMarkersNow(Number($event))"
            />
            手改枚数
          </label>
          <!-- 菜单已定死二选一 ⇒ 窗口里只读显示；侧栏（验证页）仍可手选 -->
          <label v-if="!markerWindow" class="field">
            →
            <select v-model="workbench.constructionMarkerKind" class="select">
              <option value="bridge">桥（13.8b）</option>
              <option value="airStrip">简易机场（15.2）</option>
            </select>
          </label>
          <BaseTag v-else kind="warning">
            {{ workbench.constructionMarkerKind === 'bridge' ? '桥（13.8b）' : '简易机场（15.2）' }}
          </BaseTag>
          <label class="field">
            放置格
            <UiField
              v-model="workbench.constructionMarkerHexText"
              class="input"
              placeholder="36.13"
            />
            <BaseButton
              variant="secondary"
              size="sm"
              @click="workbench.beginConstructionMarkerHexPickNow()"
            >
              点地图选格
            </BaseButton>
          </label>
          <BaseButton
            v-if="markerPlaceMissing === null"
            variant="primary"
            size="sm"
            @click="
              workbench.useConstructionMarkerNow(
                workbench.constructionMarkerKind,
                workbench.constructionMarkerHexText,
              )
            "
          >
            放置建设标记（3.5）
          </BaseButton>
          <span v-else class="num">{{ markerPlaceMissing }}</span>
        </template>
      </div>
      <p v-if="actsMarker && workbench.constructionMarkerErrorLine !== null" class="bad">
        <BaseTag kind="danger">{{ workbench.constructionMarkerError?.rule }}</BaseTag>
        {{ workbench.constructionMarkerErrorLine }}
      </p>
      <!-- 专规 3.5：已放置的标记（不可移动 / 不可重建；只有苏军战斗单位进入其格才会被毁） -->
      <p v-if="workbench.constructionMarkerPieces.length > 0" class="muted">
        已放置：
        <span v-for="piece in workbench.constructionMarkerPieces" :key="piece.id" class="num">
          {{ piece.kind === 'bridge' ? '桥' : '简易机场' }} @ {{ hexLabel(piece.hex) }}｜
        </span>
      </p>
    </details>

    <!-- ── · 补给缓存台账（B37：按本环节可做与否置顶/折叠；入口已迁补给阶段面板） ── -->

    <details
      v-if="showsLoose"
      class="excl"
      :open="pins.supplyCache"
      :style="{ order: pins.supplyCache ? 4 : 104 }"
    >
      <summary class="excl__title">1.7 补给缓存（持仓台账）</summary>
      <hr />
      <RuleNote title="补给缓存：Shells 在炮击面板付款 / Forage 在补给阶段面板" rule="1.7 / 21.10">
        <p class="muted">
          补给缓存（1.7，来自通规 21.10，本作为标准规则）：每方每剧本开局各 2 枚，可经 1.6c
          特殊补员追加。Shells 在炮击面板的「② 按初始列付补给」使用；Forage
          在补给阶段面板与 12.6c 吃图上补给并列二选一（仅断补首回合的
          HQ，覆盖其投递范围内单位）。 本栏只保留持仓与裁判补录，不再提供第二入口。
        </p>
      </RuleNote>
      <div class="row">
        <BaseTag kind="info">轴 {{ workbench.supplyCacheHoldings.axis }} 枚</BaseTag>
        <BaseTag kind="info">苏 {{ workbench.supplyCacheHoldings.soviet }} 枚</BaseTag>
        <!-- 裁判工具：缓存来自开局 2 枚与 1.6c 掷表（结算时已自动记账）⇒ 对局台不铺 -->
        <BaseButton
          v-if="showsReferee"
          variant="ghost"
          size="sm"
          @click="workbench.addSupplyCacheNow(workbench.activeSide)"
        >
          追加 1 枚（1.6c，裁判）
        </BaseButton>
      </div>
    </details>

    <!-- ── · 苏军空军限制（专规 2.2 Red Air Force；B37：按本环节可做与否置顶/折叠） ── -->

    <details
      v-if="showsLoose"
      class="excl"
      :open="pins.airRestriction"
      :style="{ order: pins.airRestriction ? 5 : 105 }"
    >
      <summary class="excl__title">专规 2.2 苏军空军限制（只读提示）</summary>
      <!-- ── · 苏军空军限制（专规 2.2 Red Air Force / 轴方 专规 3.2a Hip Shoots） ── -->
      <hr />
      <RuleNote
        title="赤色空军限制：不得低空扫射 / 不得需计划的空降 / IL.2 一步 / 反应与进击阶段不出击"
        rule="专规 2.2 / 专规 3.2a"
      >
        <p class="muted">
          赤色空军限制（专规 2.2）：2.2a 苏军不得低空扫射（轴方 3.2a：天气允许时可用）；
          2.2b 允许补给空投、不得需计划的空降（14.10b）；2.2c IL.2（Early
          Sturmovik）只有一步； 2.2d 苏军不得在本方反应 /
          进击阶段出击。下列为当前任务选择的预检； 权威否决在引擎宣布任务时给出。
        </p>
      </RuleNote>
      <p v-if="airAdvisory === null" class="muted">
        当前阶段（{{ workbench.phase }}）不会宣布空军任务（14.1g：只有 C/E/G 三个环节可飞）。
      </p>
      <p v-else-if="airAdvisory.ok" class="num">
        <BaseTag kind="success">{{ airAdvisory.rule }}</BaseTag>
        {{ airAdvisory.data.detail }}
      </p>
      <p v-else class="warn">
        <BaseTag kind="danger">{{ airAdvisory.rule }}</BaseTag>
        当前选择被限制：{{ airAdvisory.reason }}
      </p>

      <p v-if="workbench.exclusiveError !== null" class="warn">
        <BaseTag kind="danger">{{ workbench.exclusiveError.rule }}</BaseTag>
        {{ workbench.exclusiveError.reason }}
      </p>
    </details>
  </BasePanel>
</template>

<style scoped>
/*
 * B37：分节容器（`<details>`）
 *   · `open` 与 `order` 都由 `pins` 给 ⇒ 可做的排前面且展开，其余排后面且收起；
 *   · 收起时仍可点开查看（不删信息，只是不碍事）。
 */
.excl {
  margin-bottom: var(--space-2);
}

.excl__title {
  cursor: pointer;
  font-weight: 600;
  font-size: var(--text-sm);
  margin-bottom: var(--space-1);
}

.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}

.field {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-muted);
}

.input {
  width: 88px;
}

.select {
  max-width: 260px;
}

.muted {
  color: var(--color-muted);
  font-size: var(--text-sm);
  margin: var(--space-1) 0;
}

.ok {
  color: var(--color-accent-2);
  font-size: var(--text-sm);
  margin: var(--space-1) 0;
}

.warn {
  color: var(--color-accent);
  font-size: var(--text-sm);
  margin: var(--space-1) 0;
}

hr {
  border: none;
  border-top: 1px solid var(--color-rule);
  margin: var(--space-3) 0;
}
</style>
