<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { BaseButton, BaseIcon } from '@/components/base'
import { onlineTeamSeatOccupied } from '@/net/online-types'
import { useOnlineStartGate } from './use-online-start-gate'
import {
  useHotseatStore,
  useOnlineStore,
  useSetupStore,
  useTutorialStore,
  useWorkbenchStore,
  type DecisionStack,
  type PresetSetupResult,
  type SetupPlacing,
} from '@/stores'

/**
 * **初设面板**（B11 → 2026-11-26 v5 合成面板）
 *
 * ## 用户口径（2026-11-26 第 1 条）
 *   「DecisionQueue 外部换成 460 面板（段条复用 SetupPanel.vue:225 CATEGORIES 的四类），
 *    把 gt__box-targets 收成底栏 40 槽 + 名册内联，然后删掉地图右下那条。」
 *
 * ## 为什么是「一个面板」而不是四个窗
 *   初设期玩家只做一件事——把这堆算子放到图上或盒里。段条替代四个窗（切段 ≠ 切任务）；
 *   空军槽替代地图右下的那排槽（入盒只是落点的第二种）。整块只有 1 个头、1 个段条、
 *   1 份当前段手牌、1 条底栏，避免同屏出现两个「完成初设」。
 *
 * ## 分层纪律
 *   本组件只画与收点击：每段还剩几枚、每张卡的 `remaining/total`、阻塞原因全部来自
 *   `setup.decisionQueue` / `setup.sideQueue`（store 侧投影）；本组件不解释规则、不自己数数。
 */

const setup = useSetupStore()
const hotseat = useHotseatStore()
const online = useOnlineStore()
const workbench = useWorkbenchStore()
/**
 * 教学模式（用户 2026-11-23）：苏方初设由脚本自动落完，轴心的飞机要玩家自己入盒 ⇒
 * 这一模式下不给「自动放置」按钮（否则一键就把自己的 7 架飞机也摆好了，那一步就白教）。
 */
const tutorial = useTutorialStore()

/** 一键预设初设（B2；2026-11-19 用户裁定改为**一键全落**） */
const presetResult = ref<PresetSetupResult | null>(null)

/** 「放弃以上未布设单位」勾选。必须早于下方 immediate watch 声明，否则初设面板一挂载就 TDZ 崩。 */
const omitConfirmed = ref(false)

function runPresetSetup(): void {
  presetResult.value = setup.presetSelfSetupNow()
}

/** 四堆（含枚数与卡片） */
const stacks = computed(() => setup.sideQueue)

/**
 * v32 定稿的三段条（Pixso p56 / p110）：战斗单位 / SP 与运输点 / 飞机。
 * 编内卡车不是第四个窗：并回「战斗单位」，仍在同一段阵列里按辆显示。
 */
const SEGMENTS: readonly { key: DecisionStack['key']; label: string; name: string }[] = [
  { key: 'ground', label: '战斗单位', name: '地面单位与基地' },
  { key: 'supply', label: 'SP 与运输点', name: 'SP 与运输点' },
  { key: 'air', label: '飞机', name: '飞机' },
]
const TRUCK_KEY: DecisionStack['key'] = 'truck'

interface SegmentRow {
  key: DecisionStack['key']
  label: string
  name: string
  /** 该段还剩几枚（战斗单位含编内卡车） */
  count: number
  items: readonly SetupPlacing[]
}

const segmentRows = computed<readonly SegmentRow[]>(() =>
  SEGMENTS.map((segment) => {
    const stack = stacks.value.find((item) => item.key === segment.key)
    const truck =
      segment.key === 'ground' ? stacks.value.find((item) => item.key === TRUCK_KEY) : undefined
    return {
      key: segment.key,
      label: segment.label,
      name: segment.name,
      count: (stack?.count ?? 0) + (truck?.count ?? 0),
      items: [...(stack?.items ?? []), ...(truck?.items ?? [])],
    }
  }),
)

/** 当前展开的段（只有它铺开手牌，其余收在段条里） */
const activeSeg = ref<DecisionStack['key']>('ground')

/** 当前段没有牌时，自动落到第一个有牌的段（切方 / 落满后都不留一个空面板） */
const activeRow = computed<SegmentRow>(() => {
  const current = segmentRows.value.find((row) => row.key === activeSeg.value)
  if (current !== undefined && current.items.length > 0) return current
  return segmentRows.value.find((row) => row.items.length > 0) ?? current ?? segmentRows.value[0]!
})

watch(
  () => [setup.scenarioId, setup.setupSideCursor, activeRow.value.key] as const,
  () => {
    if (activeRow.value.key !== activeSeg.value) activeSeg.value = activeRow.value.key
    omitConfirmed.value = false
    presetResult.value = null
  },
  { immediate: true },
)

/** 头部的进度 chip（已落 / 应落）：来源＝各段卡片的 placed/total + 已完成项 */
const progressTotal = computed(
  () =>
    stacks.value.reduce(
      (total, stack) => total + stack.items.reduce((sum, item) => sum + item.total, 0),
      0,
    ) + setup.completedPlacements.reduce((total, item) => total + item.total, 0),
)
const progressDone = computed(
  () =>
    stacks.value.reduce(
      (total, stack) => total + stack.items.reduce((sum, item) => sum + item.placed, 0),
      0,
    ) + setup.completedPlacements.reduce((total, item) => total + item.placed, 0),
)

/** 当前轮到哪一方布设（null = 不分方 / 两方都已确认） */
const cursorSide = computed(() => setup.setupSideCursor)

/*
 * 2026-11-18（用户第 5 条）：初设窗按游标只归**当前布设方**。
 *
 * · PVE：游标在 AI 那一侧 ⇒ 玩家只看到「等待」，不出现 AI 的布置卡与按钮；
 * · PVP 同屏轮流：游标不在视角方 ⇒ 同样只显示等待，切到本方视角才给操作；
 * · solo：一人操作双方 ⇒ 始终全给。
 */
const cursorWindowForViewer = computed(() => {
  if (cursorSide.value === null) return true
  if (hotseat.fogDisabled) return true
  /*
   * 2v2 团队初设：游标在“本阵营”不等于“本席”有权布设。
   * 初设只由当前 `setupSeatId` 那一席操作，同方另一席只能等——否则两席会同时改同一份初设。
   */
  if (online.active && !online.isSetupSeat) return false
  const mine = hotseat.mode === 'pve' ? hotseat.playerSide : hotseat.viewerSide
  return cursorSide.value === mine
})
const waitingSideName = computed(() => (cursorSide.value === 'axis' ? '轴心国' : '苏联'))

/** 2v2 团队初设：顶部席位条，提示本席控制的南北两半与线上平衡池规模。 */
const teamSetupLive = computed(
  () =>
    workbench.teamModeActive &&
    ((online.isTeamRoom && !online.isObserver) || hotseat.teamPveActive),
)
const teamOwnerSide = computed(() =>
  online.isTeamRoom ? online.mySide : hotseat.teamPveActive ? hotseat.playerSide : null,
)
const teamOwnerLabel = computed(() => {
  if (teamOwnerSide.value === 'axis') return '轴心国'
  if (teamOwnerSide.value === 'soviet') return '苏联'
  return '未定'
})
const teamSideCounts = computed(() => {
  const counts = workbench.teamSeatCounts
  if (teamOwnerSide.value === 'axis') {
    return { north: counts['axis-hoth'], south: counts['axis-guderian'] }
  }
  if (teamOwnerSide.value === 'soviet') {
    return { north: counts['soviet-western'], south: counts['soviet-reserve'] }
  }
  return { north: 0, south: 0 }
})
const teamBalanceCount = computed(
  () => workbench.teamBalanceGroups.filter((group) => group.side === teamOwnerSide.value).length,
)
/** 轴心专属义务（ch10 西移 / 专规 3.4b SP 归属 / 13.2h 卡车满载）只在轴心窗口露出 */
const axisWindow = computed(() => cursorSide.value === null || cursorSide.value === 'axis')
/** 已完成项也按游标切方，避免苏联窗口里混着轴心的布置清单 */
const viewerCompleted = computed(() =>
  cursorSide.value === null
    ? setup.completedPlacements
    : setup.completedPlacements.filter((item) => item.side === cursorSide.value),
)

function sideName(side: 'axis' | 'soviet'): string {
  return side === 'axis' ? '轴心国' : '苏联'
}

interface AirChip {
  key: string
  item: SetupPlacing
  status: 'active' | 'inactive'
  reduced: boolean
  /** 计划下标（三条并列数组的同一枚） */
  faceIndex: number
  imageUrl: string | null
}

interface AirFaceSection {
  key: string
  label: string
  count: number
  chips: readonly AirChip[]
}

/** 四栏的固定顺序（激活完好 → 激活减损 → 未激活完好 → 未激活减损） */
const AIR_FACE_GROUPS = [
  { key: 'active-full', status: 'active', reduced: false, label: '激活 · 完好' },
  { key: 'active-reduced', status: 'active', reduced: true, label: '激活 · 减损' },
  { key: 'inactive-full', status: 'inactive', reduced: false, label: '未激活 · 完好' },
  { key: 'inactive-reduced', status: 'inactive', reduced: true, label: '未激活 · 减损' },
] as const

const airFaceSections = computed<readonly AirFaceSection[]>(() => {
  const items = (activeRow.value.items ?? []).filter(
    (item) => item.kind === 'air' && !cardBlocked(item),
  )
  return AIR_FACE_GROUPS.map((group) => {
    const chips = items.flatMap((item) =>
      setup
        .pendingAirFaces(item.side, item.entryIndex)
        .filter((face) => face.status === group.status && face.reduced === group.reduced)
        .map((face) => ({
          key: `${item.side}:${item.entryIndex}:${face.faceIndex}`,
          item,
          status: group.status,
          reduced: group.reduced,
          faceIndex: face.faceIndex,
          imageUrl: face.imageUrl,
        })),
    )
    return { ...group, count: chips.length, chips }
    // 空栏不占版面：四类仍然存在，但没有该面的飞机时不出空标题（手机上尤其宝贵）
  }).filter((group) => group.count > 0)
})

/** 点某一栏的某一枚 ⇒ 让 store 把**这一枚**换到待落位位，并高亮地图基地格 */
function pickAir(item: SetupPlacing, chip: AirChip): void {
  if (cardBlocked(item)) return
  setup.beginAirPlacement(item.side, item.entryIndex, chip.status, chip.reduced)
}

/** 当前选中的那一枚是不是这张卡（同一型、同一面） */
function isAirChipPicked(chip: AirChip): boolean {
  const current = placing.value
  return (
    current !== null &&
    current.kind === 'air' &&
    current.side === chip.item.side &&
    current.entryIndex === chip.item.entryIndex &&
    current.faceIndex === chip.faceIndex
  )
}

/** 当前选中的那一枚（没有则为 null）：用来在阵列上方摆「入盒」 */
const airPickedChip = computed<AirChip | null>(() => {
  for (const group of airFaceSections.value) {
    for (const chip of group.chips) if (isAirChipPicked(chip)) return chip
  }
  return null
})

/** 点「入盒」：把**玩家点的那一枚**直接放入地图外空军盒（专规 1.4a），不再经过下拉 */
function sendAirToBox(chip: AirChip): void {
  setup.placeAirInOffMapBoxNow(chip.item.side, chip.item.entryIndex, chip.faceIndex)
}

const setupBoxSide = computed(() => (setup.finished ? null : setup.setupSideCursor))
const setupBoxAircraft = computed(() =>
  workbench.airUnits.filter(
    (air) => air.side === setupBoxSide.value && workbench.airBoxMembers.includes(air.instanceId),
  ),
)
const rosterOpen = ref(false)
watch([setupBoxSide, () => setup.scenarioId], () => {
  rosterOpen.value = false
})

/**
 * 点空军槽（原 `GameTableView.pickAirBox` 同一套判据，搬到面板内）：
 * ① 正在放的那一枚是飞机且可入盒 ⇒ 直接入盒（专规 1.4a）；② 否则展开/收起名册。
 */
function onSlotClick(): void {
  const item = setup.placing
  if (item?.kind === 'air' && setup.canPlaceAirInOffMapBox(item.side, item.entryIndex)) {
    setup.placeAirInOffMapBoxNow(item.side, item.entryIndex, item.faceIndex)
    return
  }
  rosterOpen.value = !rosterOpen.value
}

/** 还没落位的**总枚数**（段条与头部共用） */
const pendingTotal = computed(() => stacks.value.reduce((total, stack) => total + stack.count, 0))

/** 当前正在地图上选落点的那一项（null = 没在放） */
const placing = computed(() => setup.placing)

/** 是否**全部落位完毕**（落满 ⇒ 队列收起列表、就地给「完成初设」） */
const allPlaced = computed(() => setup.placementsComplete)

/**
 * M3（用户 2026-11-16；2026-11-18 更正）：初设收束的**唯一主入口**
 *
 * 剧本页的编队抽取是纯机械动作 ⇒ 「完成初设」这一下就自动抽签+处置+开局，
 * 不再单独给抽取按钮。剩下两枚（开始游戏 / 完成初设）本就互斥，
 * 这里按同一组既有投影压成一枚，模板只留一个 `BaseButton` —— 不新造判定。
 */
/**
 * 联机初设的收束只由房主执行
 *
 * 双方各自确认本方后，房主一人点「完成初设」建立 session；客人若先开局，本机有会话但
 * 房间仍停在 setup，且客人没有写 game 的权限，会把自己的界面推进到一半却无法通知房主。
 */
const onlineTeamRosterFull = computed<boolean>(
  /*
   * 四席“坐满”按操作者算：AI / 同方兼控席的 `playerId` 也是 null，但它们是有效席位；
   * 只看 playerId 会把补位后的满房误判成还有空席，房主永远点不到「完成初设」。
   */
  () =>
    online.teamSeats.length === 4 && online.teamSeats.every((seat) => onlineTeamSeatOccupied(seat)),
)
const canFinishOnlineSetup = computed<boolean>(
  () =>
    !online.active ||
    online.stage !== 'setup' ||
    (online.host && (!online.isTeamRoom || onlineTeamRosterFull.value)),
)
const waitingTeamRoster = computed<boolean>(
  () =>
    online.active &&
    online.isTeamRoom &&
    online.stage === 'setup' &&
    online.host &&
    !onlineTeamRosterFull.value,
)
/** 客人完成本方、双方游标归位后，只等房主收束；不要留一个没有按钮的空面板。 */
const waitingOnlineHost = computed<boolean>(
  () => online.active && online.stage === 'setup' && !online.host && cursorSide.value === null,
)

const setupPrimary = computed<{ label: string; run: () => void } | null>(() => {
  if (!canFinishOnlineSetup.value) return null
  if (setup.setupStartEntryVisible) {
    return { label: '开始游戏', run: () => setup.startGameNow() }
  }
  if (allPlaced.value && cursorSide.value === null && !setup.setupConfirmed) {
    return { label: '完成初设', run: () => setup.startGameNow() }
  }
  return null
})

// 联机房主的常驻「开始对局」按钮（详见 `use-online-start-gate.ts`）
const { onlineStartPanel, onOnlineStartClick } = useOnlineStartGate()

/** 不可落位的卡片是「待办状态」，不是可点动作：渲染成 div，不摆 disabled 按钮 */
function cardBlocked(item: SetupPlacing): boolean {
  return item.kind === 'truck' || (item.blockedReason !== null && item.offMapAllowed !== true)
}

function onCardClick(item: SetupPlacing): void {
  if (!cardBlocked(item)) pick(item)
}

/** 该卡是否是当前正在落位的那一项 */
function isActive(item: SetupPlacing): boolean {
  const current = placing.value
  if (current === null) return false
  return (
    current.kind === item.kind &&
    current.entryIndex === item.entryIndex &&
    current.side === item.side &&
    // §6-A：ch10 西移项没有 entryIndex ⇒ 按编队 id 比对
    (item.kind !== 'shift' || current.formationId === item.formationId)
  )
}

/** 点卡片：开始在地图上落位（飞机走空军基地格；卡车直接在卡上选满载） */
function pick(item: SetupPlacing): void {
  if (item.kind === 'truck') return
  // 卡被挡时不再借右键旁路兜底：落盒由卡下的「放入地图外盒」按钮单独承担
  // ★ 裁定 1：ch10 西移项的候选只是"按初设行算出的范围"；算不出来时玩家仍可点任意图上格
  if (item.blockedReason !== null && item.kind !== 'shift') return
  // §6-A：ch10 抽中西移的师（落点按原文算法（沿道路西移 3 格）得出，道路数据不全 ⇒ 由玩家点地图给）
  if (item.kind === 'shift') {
    if (item.formationId !== undefined) setup.beginShiftPlacement(item.formationId)
    return
  }
  if (item.kind === 'self') setup.beginSelfPlacement(item.entryIndex)
  else setup.beginAirPlacement(item.side, item.entryIndex)
}

/** 阵营标记（只作显示；不参与任何判定） */
function sideMark(side: 'axis' | 'soviet'): string {
  return side === 'axis' ? '轴' : '苏'
}

/* v32：窗壳钉在右侧整高 sheet，不再拖动（拖动把手与夹回容器逻辑已删） */
</script>

<template>
  <section class="queue" aria-label="初设" :inert="online.isObserver" @click.stop @wheel.stop>
    <!-- v32 窗头：主标题 + 规则号（两段式），当前方与进度压在右侧 -->
    <header class="queue__head">
      <span class="queue__title">初设与开局</span>
      <i class="queue__rule">IV / 2.2</i>
      <span v-if="cursorSide !== null" class="queue__current" :data-side="cursorSide">
        {{ sideName(cursorSide) }}
      </span>
      <span class="queue__progress num">{{ progressDone }} / {{ progressTotal }}</span>
    </header>

    <div v-if="teamSetupLive" class="queue__team" data-testid="queue-team-seats">
      <span class="queue__team-seat">2v2 · {{ teamOwnerLabel }}</span>
      <span class="queue__team-count num"
        >北 {{ teamSideCounts.north }} / 南 {{ teamSideCounts.south }}</span
      >
      <span class="queue__team-balance num">平衡池 {{ teamBalanceCount }} 组</span>
    </div>

    <!-- 段条：一行三段（战斗单位 / SP 与运输点 / 飞机），点段头即切段，不弹第二个窗 -->
    <nav class="queue__segs" aria-label="初设分段">
      <button
        v-for="stack in segmentRows"
        :key="stack.key"
        type="button"
        class="queue__stack-btn"
        :class="{
          'queue__stack-btn--on': stack.key === activeRow.key,
          'queue__stack-btn--done': stack.items.length === 0,
        }"
        :data-stack="stack.key"
        :aria-pressed="stack.key === activeRow.key"
        :title="stack.name"
        @click="activeSeg = stack.key"
      >
        <span class="queue__stack-btn-label">{{ stack.label }}</span>
        <span class="queue__stack-btn-count num">{{ stack.count }}</span>
      </button>
    </nav>

    <div class="queue__body">
      <p v-if="!cursorWindowForViewer" class="queue__wait" role="status">
        {{ waitingSideName }}正在初设，等当前方完成后自动轮到你。
      </p>
      <p v-else-if="waitingTeamRoster" class="queue__wait" role="status">
        2v2 需要四席全部落座，等待空席加入后才能开始游戏。
      </p>
      <p v-else-if="waitingOnlineHost" class="queue__wait" role="status">
        双方初设已确认，等待房主完成初设并开局。
      </p>
      <template v-else>
        <!-- 分段状态（v32：正文只留当前决定；动作统一在底栏） -->
        <p v-if="presetResult !== null" class="queue__hint num">
          已落 {{ presetResult.placed }} · 剩 {{ presetResult.remaining }} · 失败
          {{ presetResult.failures.length }}
        </p>

        <!-- 选中行（非飞机放置）：机型 · 剩 N · 取消选格（飞机的这排在飞机阵列上方） -->
        <div v-if="placing !== null && placing.kind !== 'air'" class="queue__active">
          <strong class="queue__label" :title="placing.label">{{ placing.label }}</strong>
          <span class="queue__pending num">剩 {{ placing.remaining }}</span>
          <BaseButton variant="ghost" size="sm" @click="setup.cancelPlacement()"
            >取消选格</BaseButton
          >
          <div v-if="placing.category === 'supply'" class="queue__chunks">
            <button
              v-for="c in setup.placingChunkChoices"
              :key="c"
              type="button"
              class="queue__chunk"
              :class="{ 'queue__chunk--on': placing.chunk === c }"
              :aria-pressed="placing.chunk === c"
              @click="setup.setPlacingChunk(c)"
            >
              {{ c }}
            </button>
          </div>
        </div>

        <!--
      3.4b：摆一个确认一个 —— 刚落下的德军 SP / 地图上点中的未归属 SP，二选一常驻在初设栏。
      修前这份二选一只在「初设与开局」面板（对局台不挂载）⇒ 勾了 3.4b 的初设会卡在
      「必做事项：SP 归属」且没有任何可点入口。此处与面板同源（`pendingSpChoice`）。
    -->
        <div
          v-if="axisWindow && setup.spOwnershipEntryVisible && setup.pendingSpChoice !== null"
          class="queue__row-actions"
        >
          <span class="queue__hint num">
            {{ setup.pendingSpChoice.hexText }}（{{ setup.pendingSpChoice.points }} SP）
          </span>
          <BaseButton variant="primary" size="sm" @click="setup.choosePendingSpGroup('guderian')">
            Guderian
          </BaseButton>
          <BaseButton variant="primary" size="sm" @click="setup.choosePendingSpGroup('hoth')">
            Hoth
          </BaseButton>
        </div>

        <!--
      ★ 用户 2026-11-10：满载名单已达剧本要求 ⇒ 整行**隐藏**（不灰显）；
      `beginTruckPick()` 用同一判据拒绝，界面不会出现「点了没反应」的按钮。
    -->
        <div
          v-if="
            axisWindow && setup.truckLoadSummary.mode === 'choose_loaded' && !setup.truckFullDone
          "
          class="queue__row-actions"
        >
          <span class="queue__hint num">
            满载 {{ setup.truckLoadSummary.fullCount }}/{{ setup.requiredFullTrucks }}
          </span>
          <BaseButton
            variant="secondary"
            size="sm"
            @click="setup.truckPickActive ? setup.cancelTruckPick() : setup.beginTruckPick()"
          >
            {{ setup.truckPickActive ? '收起高亮' : '点图指定满载' }}
          </BaseButton>
        </div>

        <!--
      ★ 用户 2026-11-10：同格多辆编内卡车 ⇒ 先按实例 id 列候选，点哪一辆装哪一辆
      （同型卡车同名同图，只靠格号分不出是哪一辆）。
    -->
        <div v-if="axisWindow && setup.truckPickPending !== null" class="queue__row-actions">
          <span class="queue__hint num">{{ setup.truckPickPending.rows.length }} 辆</span>
          <BaseButton
            v-for="row in setup.truckPickPending.rows"
            :key="row.instanceId"
            variant="secondary"
            size="sm"
            @click="setup.pickTruckInstance(row.instanceId)"
          >
            {{ row.name }}（{{ row.full ? '已满载' : '空载' }}）
          </BaseButton>
          <BaseButton variant="ghost" size="sm" @click="setup.cancelTruckPick()">取消</BaseButton>
        </div>

        <p
          v-if="setup.lastAction !== null && !setup.lastAction.ok"
          class="queue__error"
          role="status"
          :title="`§${setup.lastAction.rule}`"
        >
          {{ setup.lastAction.detail }}
        </p>

        <!-- P4 / UI1-b：三组只读分组（必做事项 / 可自主放弃项 / 已完成项） -->
        <details v-if="setup.sideSetupIssues.length > 0" class="queue__group">
          <summary class="queue__group-title">
            <span>必做事项</span>
            <span class="queue__group-count num">{{ setup.sideSetupIssues.length }}</span>
          </summary>
          <p
            v-for="issue in setup.sideSetupIssues"
            :key="issue.id"
            class="queue__hint queue__issue"
            :title="issue.rule"
          >
            {{ issue.detail }}
          </p>
        </details>

        <details
          v-if="canFinishOnlineSetup && cursorSide === null && setup.omittablePlacements.length > 0"
          class="queue__group"
        >
          <summary class="queue__group-title">
            <span>可自主放弃项</span>
            <span class="queue__group-count num">{{ setup.omittablePlacements.length }}</span>
          </summary>
          <div class="queue__done">
            <ul class="queue__cards">
              <li
                v-for="item in setup.omittablePlacements"
                :key="item.kind + ':' + item.side + ':' + item.entryIndex"
                class="queue__placed-row"
              >
                <span class="queue__side num">{{ sideMark(item.side) }}</span>
                <span class="queue__label" :title="item.label">{{ item.label }}</span>
                <span class="num">× {{ item.remaining }}</span>
              </li>
            </ul>
            <label class="queue__check">
              <input v-model="omitConfirmed" type="checkbox" /> 放弃以上未布设单位
            </label>
            <BaseButton
              v-if="omitConfirmed && !setup.omitDiscardBlocked"
              variant="primary"
              size="sm"
              @click="setup.startGameNow()"
            >
              确认放弃并开局
            </BaseButton>
          </div>
        </details>

        <details v-if="viewerCompleted.length > 0" class="queue__group">
          <summary class="queue__group-title">
            <span>已完成项</span>
            <span class="queue__group-count num">{{ viewerCompleted.length }}</span>
          </summary>
          <ul class="queue__placed">
            <li
              v-for="placement in viewerCompleted"
              :key="placement.key"
              class="queue__placed-row"
              :title="placement.label"
            >
              <span v-if="placement.imageUrl !== null" class="queue__counter">
                <img :src="placement.imageUrl" :alt="placement.label" class="queue__counter-img" />
              </span>
              <span class="queue__side num">{{ sideMark(placement.side) }}</span>
              <!-- 用户 2026-11-11：有算子图就不再用文字重复名称（图上已印） -->
              <span v-if="placement.imageUrl === null" class="queue__label">{{
                placement.label
              }}</span>
              <span class="queue__badge num">{{ placement.placed }}/{{ placement.total }}</span>
            </li>
          </ul>
        </details>

        <!-- 当前段手牌：只有这一段铺开，其余段收在段条里 -->
        <div v-show="!allPlaced" class="queue__hand" :data-hand="activeRow.key">
          <!--
          飞机：四个面分区（激活/未激活 × 完好/减损）。
          点某一枚 ⇒ 地图高亮合法基地格，且该枚上方出现「入盒」；点格落位，点「入盒」进图外盒。
        -->
          <div v-if="activeRow.key === 'air'" class="queue__air">
            <!--
            合并行（2026-11-20 用户定稿）：**在飞机阵列上方** ——
            入盒 · 取消选格 · 机型 · 剩 N · 说明文字，一路从左排到右；
            两枚按钮固定在最左侧，文案在按钮右边。恒占位（"突变影响操作"）。
          -->
            <div
              class="queue__air-pickbar"
              :class="{ 'queue__air-pickbar--idle': airPickedChip === null }"
            >
              <template v-if="airPickedChip !== null && placing !== null">
                <BaseButton variant="primary" size="sm" @click="sendAirToBox(airPickedChip)">
                  入盒
                </BaseButton>
                <BaseButton variant="ghost" size="sm" @click="setup.cancelPlacement()">
                  取消选格
                </BaseButton>
                <strong class="queue__label" :title="placing.label">{{ placing.label }}</strong>
                <span class="queue__pending num">剩 {{ placing.remaining }}</span>
                <span
                  v-if="placing.candidates.length === 0"
                  class="queue__hint"
                  title="无基地格（14.1a）：入盒或点高亮的基地格"
                >
                  无基地格（14.1a）：点「入盒」
                </span>
              </template>
              <template v-else>
                <BaseButton
                  variant="primary"
                  size="sm"
                  class="queue__air-pickbar-btn--idle"
                  :aria-disabled="true"
                  @click="airPickedChip !== null && sendAirToBox(airPickedChip)"
                >
                  入盒
                </BaseButton>
                <BaseButton
                  variant="ghost"
                  size="sm"
                  class="queue__air-pickbar-btn--idle"
                  :aria-disabled="true"
                  @click="placing !== null && setup.cancelPlacement()"
                >
                  取消选格
                </BaseButton>
                <span class="queue__hint">点下方一枚飞机——落基地格或「入盒」</span>
              </template>
            </div>
            <div
              v-for="group in airFaceSections"
              :key="group.key"
              class="queue__air-col"
              :data-face="group.key"
            >
              <div class="queue__air-col-head">
                <span>{{ group.label }}</span>
                <span class="num">{{ group.count }}</span>
              </div>
              <div class="queue__air-array">
                <div v-for="chip in group.chips" :key="chip.key" class="queue__air-slot">
                  <button
                    type="button"
                    class="queue__air-chip"
                    :class="{ 'queue__air-chip--on': isAirChipPicked(chip) }"
                    :title="`${group.label} · ${chip.item.label}（${chip.item.placed}/${chip.item.total}）`"
                    @click="pickAir(chip.item, chip)"
                  >
                    <img
                      v-if="chip.imageUrl !== null"
                      :src="chip.imageUrl"
                      alt=""
                      draggable="false"
                    />
                    <span v-if="chip.reduced" class="queue__air-flag num">减</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- 地面 / SP / 卡车：算子网格（32px 可点） -->
          <div v-else-if="activeRow.items.length > 0" class="queue__grid">
            <component
              :is="cardBlocked(item) ? 'div' : 'button'"
              v-for="item in activeRow.items"
              :key="`${item.kind}:${item.side}:${item.entryIndex}:${item.formationId ?? item.instanceId ?? ''}`"
              :type="cardBlocked(item) ? undefined : 'button'"
              class="queue__cell"
              :class="{
                'queue__cell--on': isActive(item),
                'queue__cell--blocked': item.blockedReason !== null,
              }"
              :title="
                item.offMapAllowed === true
                  ? '点卡后点基地放入；飞机另有逐枚「入盒」按钮'
                  : (item.blockedReason ?? `${item.raw}（${sideName(item.side)}）`)
              "
              :aria-pressed="cardBlocked(item) ? undefined : isActive(item)"
              :aria-disabled="cardBlocked(item) ? 'true' : undefined"
              @click="onCardClick(item)"
            >
              <span class="queue__counter">
                <img
                  v-if="item.imageUrl !== null"
                  :src="item.imageUrl"
                  :alt="item.label"
                  class="queue__counter-img"
                  draggable="false"
                />
                <!-- 用户 2026-11-11：有算子图就不再用文字重复名称；无图才退回文字 -->
                <span v-if="item.imageUrl === null" class="queue__label">{{ item.label }}</span>
                <span class="queue__side num">{{ sideMark(item.side) }}</span>
                <span class="queue__badge num">
                  {{
                    item.kind === 'truck'
                      ? item.placed > 0
                        ? '满载'
                        : '空载'
                      : `${item.placed}/${item.total}`
                  }}
                </span>
              </span>
              <!-- 批 H（用户 2026-11-16）：地面单位卡补**番号**（编队 / 师属标识），不加描述 -->
              <span v-if="item.formation" class="queue__formation num">{{ item.formation }}</span>
            </component>
          </div>
          <p v-else class="queue__empty" aria-label="本段没有待落位的算子">—</p>
        </div>
      </template>
    </div>

    <!--
      底栏（v32 定稿）：名册内联 + 空军槽在左，自动放置（定宽）与唯一主键钉底。
      主键按当前状态取「完成初设 / 确认 / 开始游戏」，同屏不出现第二个同名出口。
    -->
    <footer class="queue__foot">
      <ul v-if="rosterOpen" class="queue__roster" aria-label="地图外空军盒名册">
        <li v-if="setupBoxAircraft.length === 0">空盒</li>
        <li v-for="air in setupBoxAircraft" :key="air.instanceId">
          <span class="queue__roster-name">{{ air.name }}</span>
          <span class="num">{{ air.airStatus === 'active' ? '激活' : '非激活' }}</span>
        </li>
      </ul>
      <button
        type="button"
        class="queue__slot"
        data-counter-box="air"
        :aria-label="`地图外空军盒（${setupBoxAircraft.length} 枚）`"
        :aria-expanded="rosterOpen"
        title="地图外空军盒（专规 1.4a）：点已选中的飞机＝直接入盒；否则展开名册"
        @click="onSlotClick()"
      >
        <BaseIcon name="plane" size="20px" />
        <span class="queue__slot-count num">{{ setupBoxAircraft.length }}</span>
      </button>
      <button
        v-if="hotseat.canPreset && !setup.finished && !tutorial.active"
        type="button"
        class="queue__foot-btn queue__foot-btn--auto"
        @click="runPresetSetup()"
      >
        自动放置
      </button>
      <button
        v-if="onlineStartPanel !== null"
        type="button"
        class="queue__foot-btn queue__foot-btn--main queue__foot-btn--online"
        :class="{ 'queue__foot-btn--online-ready': onlineStartPanel.kind === 'ready' }"
        :data-online-start="onlineStartPanel.kind"
        :title="onlineStartPanel.note"
        @click="onOnlineStartClick()"
      >
        {{ onlineStartPanel.label }}
      </button>
      <button
        v-else-if="cursorWindowForViewer && setupPrimary !== null"
        type="button"
        class="queue__foot-btn queue__foot-btn--main"
        @click="setupPrimary.run()"
      >
        {{ setupPrimary.label }}
      </button>
      <button
        v-else-if="
          cursorWindowForViewer &&
          cursorSide !== null &&
          setup.currentSideSetupBlocker === null &&
          allPlaced
        "
        type="button"
        class="queue__foot-btn queue__foot-btn--main"
        @click="setup.confirmSideSetup()"
      >
        确认
      </button>
      <span v-else class="queue__foot-note num">{{ pendingTotal }} 待落位</span>
    </footer>
  </section>
</template>

<style scoped>
/* ── v32 初设窗：整高右侧 320 sheet（Pixso p56 / p110–p116） ── */
.queue {
  /* 阵列 40dp（v32 定稿）：算子图 40、卡槽 40，左到右换行 */
  --queue-counter: 40px;
  --queue-air-counter: 40px;
  --queue-cell: 40px;
  --control-height: var(--window-control);
  --control-height-sm: var(--window-control-sm);
  --text-sm: var(--window-text-sm);
  --text-xs: var(--window-text-xs);
  --text-lg: var(--window-text-lg);
  position: absolute;
  right: 0;
  top: 0;
  bottom: 0;
  z-index: var(--layer-map-popup);
  width: 320px;
  max-height: none;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  overscroll-behavior: contain;
  padding: 0;
  border: 0;
  border-left: 1px solid var(--color-window-edge, var(--color-cold-line));
  border-radius: 0;
  background: var(--color-window-glass, var(--color-frame-glass));
  color: var(--color-cold-ink, var(--color-ink));
  backdrop-filter: blur(14px);
  box-shadow: -12px 0 28px rgb(0 0 0 / 0.5);
  font-size: var(--window-text-sm);
  line-height: 1.4;
}

.queue:focus-visible {
  outline-color: var(--color-command-amber);
}

/* v32 窗头：28px，一行主标题 + 规则号；不可拖动 */
.queue__head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  min-height: 28px;
  margin: 0;
  padding: 0 10px;
  border-bottom: 1px solid var(--color-cold-line);
  cursor: default;
  user-select: none;
}

.queue__rule {
  color: var(--color-cold-mute);
  font-style: normal;
  font-size: 10px;
}

.queue__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden auto;
  overscroll-behavior: contain;
  padding: 0 9px 6px;
}

.queue__team {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin-top: 2px;
  padding: 2px 0;
  border-top: 1px dashed var(--color-cold-line);
  font-size: var(--window-text-xs);
}

.queue__team-seat {
  font-weight: 600;
}

.queue__title {
  font-family: var(--font-head);
  font-weight: 600;
  font-size: var(--window-title-size);
  letter-spacing: 0.04em;
  white-space: nowrap;
}

.queue__current {
  font-weight: 700;
  font-size: var(--text-xs);
}

.queue__current[data-side='axis'] {
  color: var(--color-command-axis);
}

.queue__current[data-side='soviet'] {
  color: var(--color-command-soviet);
}

.queue__progress {
  margin-left: auto;
  padding: 0 6px;
  border: 1px solid var(--color-cold-line);
  background: transparent;
  color: var(--color-cold-ink);
  font-size: 9.5px;
  line-height: 18px;
  white-space: nowrap;
}

.queue__segs {
  display: flex;
  gap: 4px;
  flex: none;
  padding: 6px 8px 0;
  border-bottom: 0;
}

.queue__stack-btn {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 0 3px;
  min-height: 32px;
  border: 1px solid var(--color-cold-line);
  border-radius: 0;
  background: transparent;
  color: var(--color-cold-mute);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.queue__stack-btn--done {
  border-style: dashed;
  color: var(--color-cold-mute);
}

.queue__stack-btn--on {
  border-color: var(--color-cold-brass);
  background: rgb(198 208 203 / 0.1);
  color: var(--color-cold-ink);
  font-weight: 400;
}

.queue__stack-btn-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.queue__stack-btn-count {
  opacity: 0.9;
}

.queue__pending {
  color: var(--color-command-muted);
  font-size: var(--text-xs);
  white-space: nowrap;
}

.queue__row-actions,
.queue__active {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2);
  padding: var(--space-2) 0;
}

/* 初设动作收一行，把高度让给手牌 */
.queue__actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-1);
  padding: 2px 0;
}

.queue__row-actions :deep(.btn) {
  margin-left: auto;
}

.queue__active {
  margin-top: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--color-command-teal);
  border-radius: var(--radius-md);
  background: var(--color-command-teal-bg);
}

.queue__error {
  margin: 0;
  font-size: var(--text-xs);
  padding: var(--space-2) 0;
  color: var(--color-command-danger);
}

.queue__done {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-2) 0;
}

.queue__group {
  border-top: 1px solid var(--color-cold-line);
}

.queue__group-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  min-height: 26px;
  font-size: 10px;
  color: var(--color-cold-mute);
  cursor: pointer;
  list-style: none;
}

.queue__group-title::-webkit-details-marker {
  display: none;
}

.queue__group-title::before {
  color: var(--color-cold-brass);
  content: '+';
}

.queue__group[open] .queue__group-title::before {
  content: '−';
}

.queue__group-count {
  margin-left: auto;
  color: var(--color-cold-mute);
  font-size: 10px;
}

.queue__issue {
  margin: 0 0 var(--space-2);
}

.queue__placed {
  margin: 2px 0 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.queue__placed-row {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: 1px var(--space-1);
  border-radius: var(--radius-sm);
  background: var(--color-bg-2);
}

/* 「可自主放弃项」的只读清单（不是待落位网格） */
.queue__cards {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.queue__label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 当前段手牌（v32：40dp 阵列，左到右、上到下） */
.queue__hand {
  display: grid;
  gap: var(--space-1);
  padding: 6px 0;
  min-height: 0;
}

/* 待落位算子：40dp 方卡阵列 */
.queue__grid {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-content: flex-start;
  padding-bottom: var(--space-1);
}

.queue__cell {
  position: relative;
  display: block;
  width: var(--queue-cell);
  height: var(--queue-cell);
  padding: 0;
  overflow: hidden;
  border: 2px solid transparent;
  border-radius: 0;
  background: #12140f;
  color: var(--color-cold-ink);
  font: inherit;
  cursor: pointer;
  text-align: left;
}

.queue__cell:hover:not(:disabled) {
  border-color: var(--color-cold-brass-2);
}

.queue__cell:disabled {
  cursor: default;
}

.queue__cell--on {
  border-color: var(--color-cold-ink);
  background: #12140f;
  box-shadow: none;
  transform: translateY(-1px);
}

.queue__cell--blocked {
  color: var(--color-muted);
  cursor: not-allowed;
}

.queue__side {
  flex: none;
  color: var(--color-muted);
}

/* 算子图（队列里的卡片按图认子，不再只靠行号） */
.queue__counter {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border: 0;
  border-radius: 0;
  background: #12140f;
}

.queue__counter-img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: contain;
}

/* 无图回退：只写短名，占满算子框 */
.queue__counter .queue__label {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 1px;
  overflow: hidden;
  font-size: 10px;
  line-height: 1.1;
  text-align: center;
  text-overflow: ellipsis;
  white-space: normal;
}

/* 压在图角上的小标记（阵营 / 枚数）：不占行高，不遮印值中部 */
.queue__counter .queue__side {
  position: absolute;
  left: 1px;
  top: 0;
  padding: 0 2px;
  border-radius: 0;
  background: rgb(11 12 11 / 0.85);
  color: var(--color-cold-ink);
  font-size: 7.5px;
  line-height: 10px;
}

.queue__counter .queue__badge {
  position: absolute;
  right: 1px;
  bottom: 1px;
  padding: 0 2px;
  border-radius: 0;
  background: rgb(11 12 11 / 0.85);
  color: var(--color-cold-ink);
  font-size: 7.5px;
  line-height: 10px;
}

/* 地面单位的番号：压在图底一条，不另占一行 */
.queue__formation {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: block;
  width: 100%;
  overflow: hidden;
  background: rgb(11 12 11 / 0.85);
  color: var(--color-cold-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: center;
  font-size: 7.5px;
  line-height: 10px;
  pointer-events: none;
}

/* 飞机：四栏一律整宽（320 sheet 不再并两栏） */
.queue__air {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
  padding-bottom: var(--space-1);
}

@media (max-width: 720px) {
  .queue__air {
    grid-template-columns: minmax(0, 1fr);
  }
}

.queue__air-col {
  display: grid;
  gap: 0;
  min-width: 0;
}

.queue__air-col-head {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 18px;
  font-size: 8.5px;
  font-weight: 400;
  letter-spacing: 0.02em;
  color: var(--color-cold-mute);
}

.queue__air-col-head .num {
  margin-left: auto;
}

.queue__air-array {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding-bottom: 5px;
}

/* 一枚算子的定位容器 */
.queue__air-slot {
  position: relative;
  display: inline-flex;
}

/*
 * 合并行：飞机阵列正上方，入盒 · 取消选格 · 机型 · 剩 N · 说明。
 * 恒占位 ⇒ 未选中时空态两枚按钮只压暗，行高与按钮位置都不变。
 */
.queue__air-pickbar {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  min-height: 30px;
  padding: 0 0 4px;
  border: 0;
  border-bottom: 1px solid #1c2019;
  border-radius: 0;
  background: transparent;
}

.queue__air-pickbar--idle {
  opacity: 0.72;
}

.queue__air-pickbar .queue__label {
  overflow: hidden;
  font-size: var(--text-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.queue__air-pickbar .queue__hint {
  flex: 1 1 auto;
  min-width: 0;
  white-space: normal;
  color: var(--color-command-muted);
  font-size: var(--text-xs);
}

/* 「入盒」未选中时的待命态：只压暗，不改变高度 */
.queue__air-pickbar-btn--idle {
  opacity: 0.55;
  cursor: default;
}

.queue__air-chip {
  position: relative;
  width: var(--queue-air-counter);
  height: var(--queue-air-counter);
  padding: 0;
  border: 2px solid transparent;
  border-radius: 0;
  background: #12140f;
  cursor: pointer;
}

.queue__air-chip--on {
  border-color: var(--color-cold-ink);
  background: #12140f;
  box-shadow: none;
  transform: translateY(-1px);
}

/*
 * 未激活（规则态）：与盒内未激活一致压灰；仍可点（初设正是要把它落到基地 / 图外盒）。
 * 2026-11-20（用户）：此前只有安卓压灰，桌面看起来像“已激活可用”。
 */
.queue__air-col[data-face='inactive-full'] .queue__air-chip,
.queue__air-col[data-face='inactive-reduced'] .queue__air-chip {
  filter: grayscale(1) opacity(0.55);
}

.queue__air-chip:hover:not(:disabled) {
  border-color: var(--color-accent);
}

.queue__air-chip:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.queue__air-chip img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  pointer-events: none;
}

/* 减损面标记（`*` = one unit begins reduced）：贴角，不遮印值 */
.queue__air-flag {
  position: absolute;
  right: 0;
  bottom: 0;
  padding: 0 2px;
  border-radius: var(--radius-sm);
  background: rgb(32 30 26 / 0.72);
  color: var(--color-bg);
  font-size: 10px;
  line-height: 12px;
  pointer-events: none;
}

.queue__badge {
  flex: none;
  color: var(--color-muted);
}

.queue__check {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  font-size: var(--text-xs);
  color: var(--color-muted);
}

.queue__check input {
  accent-color: var(--color-command-teal);
}

.queue__empty {
  margin: 4px 0;
  color: var(--color-cold-mute);
  font-size: 10px;
}

.queue__hint {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin: 0;
  font-size: 10px;
  color: var(--color-cold-mute);
}

/* 2026-11-18：轮到对手（PVE 的 AI / PVP 的对方）布设时只留这一行 */
.queue__wait {
  margin: 6px 0;
  font-size: 10px;
  color: var(--color-cold-mute);
}

.queue__chunk {
  min-width: 1.75rem;
  padding: 0.1rem 0.35rem;
  border: 1px solid var(--color-rule);
  border-radius: var(--radius-sm);
  background: var(--color-bg-2);
  color: var(--color-ink);
  font: inherit;
  font-size: var(--text-xs);
  cursor: pointer;
}

.queue__chunk--on {
  border-color: var(--color-accent);
  background: var(--color-command-teal-bg);
  color: var(--color-command-teal);
  font-weight: 600;
}

/* ── 底栏：空军槽 + 自动放置 + 唯一主键（v32 钉底） ── */
.queue__foot {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
  margin-top: auto;
  padding: 6px 8px 7px;
  border-top: 1px solid var(--color-cold-line);
}

.queue__roster {
  position: absolute;
  left: 8px;
  bottom: 52px;
  z-index: 2;
  width: 210px;
  max-height: 160px;
  margin: 0;
  padding: 6px 8px;
  overflow: auto;
  border: 1px solid var(--color-cold-line);
  background: var(--color-window-glass, var(--color-frame-glass));
  list-style: none;
  font-size: var(--text-xs);
  line-height: 1.35;
}

.queue__roster li {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-height: 20px;
}

.queue__roster-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 落点槽：30×30、虚线 1px、深底浅字 */
.queue__slot {
  position: relative;
  flex: none;
  width: 30px;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px dashed var(--color-cold-line);
  border-radius: 0;
  background: #12140f;
  color: var(--color-cold-ink);
  cursor: pointer;
}

.queue__slot:hover {
  border-color: var(--color-cold-brass);
}

.queue__slot-count {
  position: absolute;
  right: -5px;
  top: -5px;
  min-width: 14px;
  height: 14px;
  padding: 0 2px;
  border-radius: 999px;
  background: var(--color-cold-ink);
  color: #12140f;
  font-size: 10px;
  line-height: 14px;
  text-align: center;
}

.queue__foot-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--color-cold-line);
  border-radius: 0;
  background: transparent;
  color: var(--color-cold-mute);
  font: inherit;
  font-size: 12px;
  letter-spacing: 0.04em;
  cursor: pointer;
}

.queue__foot-btn--auto {
  flex: 0 0 auto;
  width: 92px;
}

.queue__foot-btn--main {
  flex: 1 1 auto;
  border-color: var(--color-cold-brass);
  background: rgb(198 208 203 / 0.1);
  color: var(--color-cold-ink);
  font-weight: 600;
}

/* 联机房主的开局主按钮（用户 2026-12-05「开局按键一定要醒目」）：位置/尺寸恒定，ready 时琥珀实心 + 呼吸光 */
.queue__foot-btn--online {
  height: 36px;
  padding: 0 14px;
  font-size: 14px;
  letter-spacing: 0.08em;
  border-width: 2px;
}

.queue__foot-btn--online-ready {
  border-color: var(--color-command-amber);
  background: color-mix(in srgb, var(--color-command-amber) 22%, transparent);
  animation: queue-start-pulse 1.8s ease-in-out infinite;
}

@keyframes queue-start-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 transparent;
  }
  50% {
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-command-amber) 30%, transparent);
  }
}

.queue__foot-note {
  margin-left: auto;
  color: var(--color-cold-mute);
  font-size: 9.5px;
  white-space: nowrap;
}
</style>
