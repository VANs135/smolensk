<script setup lang="ts">
import { computed } from 'vue'

import { CounterPicker, type CounterPickerItem } from '@/components/game'
import { BaseButton, BasePanel, BaseTag, RuleNote, RuleTip } from '@/components/base'
import { useUiMode } from '@/components/ui-mode'
import { scenarios, scenarioSetup } from '@/data'
import type { Side } from '@/data'
import {
  findAircraftRecord,
  setupHexLabel,
  type AirSetupPlacement,
  type SetupEntryView as EngineSetupEntryView,
} from '@/engine/rules'
import { setupEffectsOf } from '@/engine/rules/setup-effects'
import {
  useContainersStore,
  useOnlineStore,
  useSetupStore,
  useWorkbenchStore,
  type SetupPlacing,
  type SetupPlacingCategory,
} from '@/stores'

/**
 * 初设与开局流程（W7 C14）
 *
 * ## 用户口径（本面板的形态）
 *   ① 选剧本即**自动初设**固定格号 / 死亡堆 / 多点位 / †（整堆落原文格）那些「无需玩家定夺」的单位；
 *   ② 共识开关列表默认**全部勾选**（去会话层处理），本面板不再逐条铺开；
 *   ③ 需要玩家定夺的条目收进**初设单位 box**（按「飞机 / SP 与运输点 / 地面与基地」三类）：
 *      点一项 ⇒ 地图高亮其合法落点 ⇒ 点格落位；
 *   ④ 全部设置完 ⇒「**完成初设**」（地图左上角的决策队列）进入第一阶段；**box 里没落位的即视为本局移除**；
 *   ⑤ 目的是**精简右侧菜单栏** —— 明细（编制抽取 / 卡车满载 / SP 归属 / 自动初设 / 飞机 /
 *      自定义初设）折进 `<details>`，默认不占版面。
 *
 * ## 分层纪律
 *   一切判据来自 `engine/rules/setup.ts`（通规 IV Set Up Notes / 专规 Setup Notes / 12.1d /
 *   专规 3.4b / 13.2h / 14.1a），组件**不做任何规则计算**；落盘由 `stores/setup.ts` 做。
 */

const setup = useSetupStore()
const containers = useContainersStore()
const workbench = useWorkbenchStore()
const online = useOnlineStore()

/** 条 24 / §5-F：正式界面把「手输」收敛为只读（验证页仍可手输） */
const uiMode = useUiMode()

/**
 * 条 26 / S4：西移落点**点地图选**（补 §5-E「补缺的 4 处」之一）
 *
 * 原处只能手输「列.行」（原文：沿道路从所列位置西移三格，例 11.03 → 9.01）；这里接上统一的格选择——
 * 选中后由 `containers.setDrawShiftHexNow` 校验并写回，正式界面因此可以只读展示。
 */
function pickShiftWestHex(formationId: string): void {
  workbench.beginHexPick({
    label: `西移落点（${formationId}）`,
    rule: 'ch10',
    candidates: 'any',
    apply: (hex) => containers.setDrawShiftHexNow(formationId, setupHexLabel(hex)),
  })
}

/** 剧本下拉 */
const scenarioChoices = computed(() =>
  scenarios.scenarios.map((item) => ({ id: item.id, name: item.name })),
)

/** 初设完成后剧本只读展示（不再摆一个不可用的下拉） */
const currentScenarioLabel = computed(() => {
  const item = scenarioChoices.value.find((entry) => entry.id === setup.scenarioId)
  return item === undefined ? setup.scenarioId : `${item.id} · ${item.name}`
})

/** 开局流程步骤 + 完成度 */
const steps = computed(() =>
  setup.flow.map((step) => ({ ...step, done: setup.stepDone[step.id] === true })),
)

/** 自动初设计划的规模 */
const planCounts = computed(() => setup.plan?.counts ?? { pieces: 0, ledger: 0, choices: 0 })

/** 初设源说明 */
const sourceDetail = computed(() => setup.plan?.source.detail ?? '—')

/** 2v2 团队初设：只在团队房且工作台团队模式已激活时显示。 */
const teamPanelVisible = computed(() => online.isTeamRoom && workbench.teamModeActive)

/** 本方南北两席的地面单位数。 */
const teamSideCounts = computed(() => {
  const counts = workbench.teamSeatCounts
  const side = online.mySide
  if (side === 'axis') return { north: counts['axis-hoth'], south: counts['axis-guderian'] }
  if (side === 'soviet') return { north: counts['soviet-western'], south: counts['soviet-reserve'] }
  return { north: 0, south: 0 }
})

/** 本方线上独立单位的平衡池；只列本方，不把对手的组露给本席。 */
const teamBalanceRows = computed(() => {
  const side = online.mySide
  if (side === null) return []
  return workbench.teamBalanceGroups
    .filter((group) => group.side === side)
    .map((group) => ({
      ...group,
      unitNames: group.unitIds
        .map((id) => workbench.units.find((unit) => unit.instanceId === id)?.name ?? id)
        .slice(0, 3),
      currentSeatId: workbench.teamUnitSeat(group.unitIds[0] ?? ''),
      currentCommand: teamCommandOf(workbench.teamUnitSeat(group.unitIds[0] ?? '')),
    }))
})

/** 只有当前初设席能改平衡池；初设收束后锁定。 */
const canAdjustBalance = computed(() => online.isSetupSeat && !setup.finished)

function teamCommandOf(seatId: string | null): 'north' | 'south' | null {
  if (seatId === null) return null
  return seatId.endsWith('hoth') || seatId.endsWith('western') ? 'north' : 'south'
}

function teamCommandLabel(command: 'north' | 'south' | null): string {
  if (command === null) return '未定'
  return command === 'north' ? '北席' : '南席'
}

/** 该剧本的编队抽签组（取自初设源） */
const drawGroups = computed(() => {
  const sourceId = setup.plan?.source.source ?? setup.scenarioId
  return setupEffectsOf(sourceId).find((effect) => effect.kind === 'formationDraw')?.groups ?? []
})

/**
 * 初设原文对照（Intro: Vitebsk）
 *
 * 剧本页那一栏是「text notation + counter images」；这里把每条原文与仓库解析出的
 * 链接 / 落点 / 减损并排给出，作为教学对照。解析不出时如实留空，不补猜。
 */
const introEntryRows = computed(() =>
  setup.scenarioId === 'Intro'
    ? scenarioSetup.entries.filter((entry) => entry.scenarioId === 'Intro')
    : [],
)

/** 数据里的只读初设条目（与 `scenarioSetup.entries` 同型，避免与可变类型冲突） */
type SetupEntryView = (typeof scenarioSetup.entries)[number]

/** 编内卡车总数：取自编队下属里 `isOrganicTruck` 的条目 */
const introTruckCount = computed(() =>
  introEntryRows.value.reduce(
    (sum, entry) =>
      sum + (entry.subordinates?.filter((item) => item.isOrganicTruck === true).length ?? 0),
    0,
  ),
)

/** 编内卡车载荷口径（13.2h；取自剧本数据，不另定数字） */
const introTruckLoad = computed(() => {
  const spec = scenarios.scenarios.find((item) => item.id === 'Intro')?.setup.organicTrucks
  if (spec?.mode === 'all_loaded') return '全部满载'
  if (spec?.mode === 'all_unloaded') return '全部空载'
  return `自选 ${spec?.count ?? 0} 辆满载`
})

/** 一条初设条目的解析结果（算子链接 · 落点 · 减损 · 编内卡车载荷） */
function entryTargetOf(entry: SetupEntryView): string {
  const parts: string[] = []
  if (entry.unitId != null) parts.push(entry.unitId)
  if (entry.location != null) parts.push(entry.location)
  if (entry.stepPenalty != null && entry.stepPenalty > 0) parts.push(`-${entry.stepPenalty} step`)
  if (entry.subordinates?.some((item) => item.isOrganicTruck === true) === true) {
    parts.push(`编内卡车：${introTruckLoad.value}（13.2h）`)
  }
  return parts.length > 0 ? parts.join(' · ') : '—'
}

/** 某组已抽中的名单（账本在 C12 的剧本抽取盒里） */
function drawnOf(kind: string): string[] {
  const rows = [
    ...(containers.drawResults[setup.scenarioId] ?? []),
    ...(containers.drawResults[setup.plan?.source.source ?? setup.scenarioId] ?? []),
  ]
  return rows.find((row) => row.kind === kind)?.formationIds ?? []
}

/*
 * B38（方案 §3 步骤 4）：**本处那份应满载辆数已删** —— 判据只有一处：
 * store 的 `setup.requiredFullTrucks`（与引擎 `planTruckFullLoad` 同口径）。
 * 组件里再算一遍的代价是两处会走散（B11 已把这份口径搬进 store，此处是遗漏的重复）。
 *
 * ★ 批 B 切片 1：**剧本原文那一份也删了** —— 装载模式（含原文与"要不要玩家决定"）统一由
 *   store 的 `setup.truckLoadSummary` 给（同一理由：口径只有一处）。
 */

/** 各方的自由项（须玩家定夺） */
function choicesOf(side: Side) {
  return setup.choicesOf(side)
}

/** 各方飞机计划 */
function airRows(side: Side) {
  return setup.airPlanOf(side)?.placements ?? []
}

/** 飞机政策的原文与结论 */
function airPolicy(side: Side) {
  return setup.airPlanOf(side)?.policy ?? null
}

/**
 * 该型减损机的**明示**：枚数、激活态与减损面印值
 *
 * 原文口径（剧本页）：`"*" = one unit begins reduced` —— 不是「Damaged」这一档；
 * 减损机翻到背面，空战 / 轰炸按背面印值（14.1b/14.4f），可用 Ftr/Tac Repls 补回（专规 1.6b）。
 */
function reducedLabelOf(row: AirSetupPlacement): string {
  const indexes = row.reduced.flatMap((flag, index) => (flag ? [index] : []))
  if (indexes.length === 0) return '—'
  const states = indexes
    .map((index) => (row.statuses[index] === 'active' ? '激活' : '非激活'))
    .join('、')
  const base = `${indexes.length} 枚（${states}）`
  const record = findAircraftRecord(row.aircraftId)
  if (record === undefined) return base
  const combat = `${record.airCombatRating ?? 0}→${record.airCombatRatingBack ?? record.airCombatRating ?? 0}`
  const barrage = `${record.barrageStrength ?? 0}→${record.barrageStrengthBack ?? record.barrageStrength ?? 0}`
  return `${base}：空战 ${combat}，轰炸 ${barrage}`
}

/** 某型飞机已选的基地格 */
function airChoiceOf(entryIndex: number): string {
  return setup.airChoices[entryIndex] ?? ''
}

/** 某条自由项已选的格 */
function selfChoiceOf(entryIndex: number): string {
  return setup.selfChoices[entryIndex] ?? ''
}

/** 候选格数量为 0 时说清原因；许可式（`w/i X`）连同锚格与半径一并给出 */
function candidateHint(
  entry: EngineSetupEntryView,
  candidates: readonly { col: number; row: number }[],
): string {
  const scope =
    entry.anchors.length > 0 && entry.radius !== null
      ? `锚格 ${entry.anchors.map(setupHexLabel).join(' / ')}，半径 ${entry.radius} 格；`
      : ''
  return candidates.length === 0
    ? `${scope}候选为空：缺盘面事实（HQ 格 / 空军基地格）或半径解析不出 ⇒ 引擎已记缺口`
    : `${scope}${candidates.length} 个候选格（IV-A 含边界、IV-I 已过滤）`
}

/** SP 装甲集群下拉（空串 = 未点名；只在轴方出现） */
function setGroup(dumpId: string, value: string): void {
  setup.setSpAssignment(dumpId, value === 'guderian' || value === 'hoth' ? value : null)
}

/** 某条自由项的候选格（来自 store：按该条目的所属方注入盘面事实后由引擎算） */
function candidatesOf(entryIndex: number): readonly { col: number; row: number }[] {
  return setup.candidatesOf(entryIndex)
}

/* ── 初设单位 box ── */

/** 分类清单（用户口径：飞机一类、SP 与运输点一类、地面与基地一类） */
const CATEGORIES: readonly { key: SetupPlacingCategory; label: string; hint: string }[] = [
  { key: 'ground', label: '地面单位与基地', hint: '`w/i N` / 任一指挥部等自选格项' },
  { key: 'supply', label: 'SP 与运输点', hint: '须玩家指定落格的后勤点数' },
  { key: 'air', label: '飞机', hint: '14.1a：落在本方空军基地格' },
]

/** 某分类下**尚未落位**的项 */
function boxItems(category: SetupPlacingCategory): readonly SetupPlacing[] {
  return setup.pendingPlacement.filter((item) => item.category === category)
}

/** 阵列里实际出现的项：不可用的不出现（无候选且不能入盒、以及卡车另有单入口） */
function visibleBoxItems(category: SetupPlacingCategory): readonly SetupPlacing[] {
  return boxItems(category).filter(
    (item) =>
      // 飞机即使基地未落位，也仍可「入盒」（专规 1.4a 不需要图上基地）⇒ 不整项藏掉
      (item.blockedReason === null || (item.kind === 'air' && item.offMapAllowed === true)) &&
      // 卡车满载/空载在下方「编内卡车」单入口处理，不重复出卡
      item.kind !== 'truck' &&
      (item.candidates.length > 0 || item.offMapAllowed === true),
  )
}

/** 阵列卡的唯一键（点卡回找待落位项；同一功能单入口） */
function pickerIdOf(item: SetupPlacing): string {
  return [
    item.kind,
    item.side,
    item.entryIndex,
    item.formationId ?? '',
    item.instanceId ?? '',
  ].join(':')
}

/** 四栏的固定顺序（激活完好 → 激活减损 → 未激活完好 → 未激活减损） */
const AIR_GROUP_RANK: Record<string, number> = {
  'active:full': 0,
  'active:reduced': 1,
  'inactive:full': 2,
  'inactive:reduced': 3,
}

interface AirPickerRow {
  /** 阵列卡 id：`种类型卡 id#计划下标`（同一型的不同面是不同卡） */
  id: string
  item: SetupPlacing
  face: {
    faceIndex: number
    status: 'active' | 'inactive'
    reduced: boolean
    imageUrl: string | null
  }
}

/**
 * 飞机阵列的**逐枚面**（激活/未激活 × 完好/减损）
 *
 * 修前每型只出一张卡（只代表“下一枚”那一面），四栏里永远只有一份，既点不到别的面，
 * 也看不出该型还有哪些状态。现在把 `setup.pendingAirFaces` 的每一枚都摊成一张卡。
 */
const airPickerRows = computed<readonly AirPickerRow[]>(() => {
  const rows: AirPickerRow[] = []
  for (const item of visibleBoxItems('air')) {
    if (item.kind !== 'air') continue
    for (const face of setup.pendingAirFaces(item.side, item.entryIndex)) {
      rows.push({ id: `${pickerIdOf(item)}#${face.faceIndex}`, item, face })
    }
  }
  return rows.sort(
    (a, b) =>
      (AIR_GROUP_RANK[`${a.face.status}:${a.face.reduced ? 'reduced' : 'full'}`] ?? 9) -
      (AIR_GROUP_RANK[`${b.face.status}:${b.face.reduced ? 'reduced' : 'full'}`] ?? 9),
  )
})

/** 正在地图上等的，是不是这一枚面 */
function isFacePlacing(row: AirPickerRow): boolean {
  const current = setup.placing
  return (
    current !== null &&
    current.kind === 'air' &&
    current.side === row.item.side &&
    current.entryIndex === row.item.entryIndex &&
    current.faceIndex === row.face.faceIndex
  )
}

/**
 * 待落位项 ⇒ 算子阵列卡（图 + 数量角标；名字只进 title/aria-label）
 *
 * 飞机按四个“面”分组（激活/未激活 × 完好/减损），用 `group-mode="sections"`
 * 四份同时平铺——不塞进下拉里。
 */
function pickerItemsOf(category: SetupPlacingCategory): readonly CounterPickerItem[] {
  if (category === 'air') {
    return airPickerRows.value.map((row) => {
      const statusLabel = row.face.status === 'active' ? '激活' : '未激活'
      return {
        id: row.id,
        imageUrl: row.face.imageUrl,
        name:
          `${sideLabel(row.item.side)} ${row.item.label}` +
          `（${statusLabel}${row.face.reduced ? ' · 减损' : ' · 完好'}）`,
        selected: isFacePlacing(row),
        // 用户 2026-11-20：未激活算子与盒内一致压灰（只表达状态，仍可点着落位/入盒）
        dimmed: row.face.status === 'inactive',
        groupKey: `${row.face.status}:${row.face.reduced ? 'reduced' : 'full'}`,
        groupLabel: `${statusLabel} · ${row.face.reduced ? '减损' : '完好'}`,
      } satisfies CounterPickerItem
    })
  }
  return visibleBoxItems(category).map((item) => ({
    id: pickerIdOf(item),
    imageUrl: item.imageUrl,
    name: `${sideLabel(item.side)} ${item.label}（${item.placed}/${item.total}）`,
    selected: isPlacing(item),
    ...(item.remaining > 1 ? { badge: String(item.remaining) } : {}),
  }))
}

/** 点阵列卡：同一卡再点一次＝取消；否则进入该卡的落点选择 */
function pickBoxItem(id: string): void {
  const airRow = airPickerRows.value.find((row) => row.id === id)
  if (airRow !== undefined) {
    if (isFacePlacing(airRow)) {
      setup.cancelPlacement()
      return
    }
    setup.beginAirPlacement(
      airRow.item.side,
      airRow.item.entryIndex,
      airRow.face.status,
      airRow.face.reduced,
    )
    return
  }
  const item = setup.pendingPlacement.find((candidate) => pickerIdOf(candidate) === id)
  if (item === undefined) return
  if (isPlacing(item)) {
    setup.cancelPlacement()
    return
  }
  begin(item)
}

/**
 * 飞机卡上方的「入盒」：把**玩家点中的那一枚**放进地图外空军盒（专规 1.4a）
 *
 * 与点地图落位是两条互斥出口：入盒不需要地图候选，也不需要先落空军基地。
 */
function sendBoxItem(id: string): void {
  const row = airPickerRows.value.find((candidate) => candidate.id === id)
  if (row === undefined || row.item.offMapAllowed !== true) return
  setup.placeAirInOffMapBoxNow(row.item.side, row.item.entryIndex, row.face.faceIndex)
}

/** 点一项 ⇒ 地图高亮其合法落点 */
function begin(item: SetupPlacing): void {
  if (item.kind === 'air') setup.beginAirPlacement(item.side, item.entryIndex)
  else if (item.kind === 'shift') {
    if (item.formationId !== undefined) setup.beginShiftPlacement(item.formationId)
  } else setup.beginSelfPlacement(item.entryIndex)
}

/** 当前正在放置的项是否就是这一条 */
function isPlacing(item: SetupPlacing): boolean {
  return (
    setup.placing !== null &&
    setup.placing.kind === item.kind &&
    setup.placing.entryIndex === item.entryIndex &&
    setup.placing.side === item.side &&
    // §6-A：西移项按 formationId 比对（它没有 entryIndex）
    (item.kind !== 'shift' || setup.placing.formationId === item.formationId)
  )
}

function sideLabel(side: Side): string {
  return side === 'axis' ? '轴心' : '苏联'
}
</script>

<template>
  <BasePanel
    title="初设与开局（通规 IV Set Up Notes · 专规 Setup Notes）"
    :inert="online.isObserver"
  >
    <!-- ── ① 剧本选择 + 开始游戏（选剧本即自动初设固定项） ── -->
    <div class="row">
      <label class="field">
        剧本（唯一入口）
        <span v-if="setup.finished" class="num">{{ currentScenarioLabel }}</span>
        <select
          v-else
          class="select"
          :value="setup.scenarioId"
          @change="setup.selectScenario(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="item in scenarioChoices" :key="item.id" :value="item.id">
            {{ item.id }} · {{ item.name }}
          </option>
        </select>
      </label>
      <!--
        ★ 批 E 切片 1（用户口径 9.17③b「两个开局按钮 + 一个开始游戏，应统一」）：
          **这里的「开始游戏」已删** —— 建会话（开局）**唯一入口＝初设收束点**：
          地图左上角「待你决定」队列落满后的「完成初设」（`DecisionQueue` → store 的 `startGameNow`）。
          本面板只留只读回执：初设是否收束、还剩几项待落位。
      -->
      <BaseTag :kind="setup.finished ? 'success' : 'warning'">
        {{ setup.finished ? '初设已收束' : `待落位 ${setup.pendingPlacement.length} 项` }}
      </BaseTag>
      <span class="muted">
        一键预设初设入口在地图左上角「初设」栏（本面板只读，全程序只保留这一处可点）。
      </span>
    </div>
    <RuleNote
      v-if="!setup.finished"
      title="开局在初设收束点：地图左上角「待你决定」队列落满后按「完成初设」"
      rule="IV / 2.2"
    >
      <p class="muted">
        未落位的条目**视为本局移除**（用户口径）；收束即建会话、写共识结论并进入回合准备（2.2）。
        本面板不再提供第二个「开始游戏」按钮 —— 修前这里有三个入口（本面板 / 流程条「开局」/
        决策队列 「完成初设」），点哪个都能开局，行为却各不一致。
      </p>
    </RuleNote>
    <p class="muted">
      选剧本即**自动初设**固定格号 / 死亡堆 / 多点位 / †（整堆落原文格，超 10 RE
      时在盘面散开）的单位（棋子按算子链接配子、SP 与运输点与空军基地
      按面额拆算子、剧本明示的**军力减损已自动扣除**）。其余项进下面的「初设单位 box」。初设源：{{
        sourceDetail
      }}
    </p>

    <!-- ── ②a 初设模式约束（E5）：计数从盘面 units 派生，不另记一份账 ── -->
    <div v-if="!setup.finished" class="row">
      <BaseTag kind="neutral">初设模式（IV-B）</BaseTag>
      <span v-for="item in workbench.setupReserveSummary" :key="item.side" class="muted num">
        {{ sideLabel(item.side) }} 预备
        {{ item.forbidden ? '禁止' : `${item.used}/${item.cap}` }}
      </span>
    </div>

    <!-- ── ②a-2 2v2 团队分区：席位计数 + 线上独立单位平衡池 ── -->
    <section v-if="teamPanelVisible" class="box" data-testid="setup-team-balance">
      <div class="row">
        <BaseTag kind="info">2v2 分区</BaseTag>
        <span class="muted num">
          本席 {{ online.mySideLabel }} · 北 {{ teamSideCounts.north }} / 南
          {{ teamSideCounts.south }}
          个地面单位
        </span>
      </div>
      <p class="muted">
        全图线 1.19 → 62.23 共 63 格；线外按全图线逐单位归属，线上独立单位进平衡池。
        轴心装甲集群整组归霍特/古德里安，苏联编队不整组。
      </p>
      <div v-if="teamBalanceRows.length > 0" class="team-balance">
        <div class="row">
          <BaseTag kind="warning">平衡池 {{ teamBalanceRows.length }} 组</BaseTag>
          <span class="muted">同格/同堆叠整组，不拆散；默认补少席，持平归北。</span>
        </div>
        <div v-for="row in teamBalanceRows" :key="row.id" class="team-balance__row">
          <span class="num">
            {{ row.hex === null ? '无格' : `${row.hex.col}.${row.hex.row}` }} ·
            {{ row.unitNames.join('、')
            }}{{ row.unitIds.length > 3 ? ` 等 ${row.unitIds.length} 个` : '' }}
          </span>
          <span class="muted num"
            >默认 {{ teamCommandLabel(teamCommandOf(row.defaultSeatId)) }}</span
          >
          <BaseButton
            v-if="canAdjustBalance && row.currentCommand !== 'north'"
            variant="secondary"
            size="sm"
            @click="workbench.setTeamBalanceChoice(row.id, 'north')"
          >
            北席
          </BaseButton>
          <BaseButton
            v-if="canAdjustBalance && row.currentCommand !== 'south'"
            variant="secondary"
            size="sm"
            @click="workbench.setTeamBalanceChoice(row.id, 'south')"
          >
            南席
          </BaseButton>
        </div>
      </div>
      <p v-else class="muted">本剧本本方没有落在 63 格线上的独立单位，无需调整平衡池。</p>
    </section>

    <div v-if="setup.placing !== null" class="placing">
      <BaseTag kind="info">正在放置</BaseTag>
      <span class="num">
        {{ sideLabel(setup.placing.side) }}「{{ setup.placing.label }}」×{{ setup.placing.count }} ·
        候选 {{ setup.placing.candidates.length }} 格
      </span>
      <BaseButton variant="ghost" size="sm" @click="setup.cancelPlacement()">取消</BaseButton>
      <p v-if="setup.placing.kind === 'air' && setup.placing.candidates.length === 0" class="muted">
        没有可用的空军基地格（14.1a）：点这一枚上方的「入盒」直接进图外盒。
      </p>
      <p v-else class="muted">
        在地图上点**青柠色高亮格**落位（候选格由引擎按 IV-A / IV-I / 14.1a 给出）。
      </p>
    </div>

    <!-- ── ②b 编队抽签（ch10 / ch11：完成初设时自动抽取） ── -->
    <RuleNote
      v-if="drawGroups.length > 0"
      title="编队抽签（ch10 / ch11）：完成初设时自动抽取"
      rule="ch10 / ch11"
      :open="true"
    >
      <p v-for="group in drawGroups" :key="`auto-${group.kind}`" class="muted num">
        {{ group.label }}（×{{ group.count }}）：抽中
        {{ drawnOf(group.kind).join('、') || '（尚未抽取）' }} ⇒ {{ group.effect }}
      </p>
      <p class="muted">
        抽签是剧本页的机械动作：点「完成初设」时自动抽取，并按原文把抽中编队的处置（西移 / Move Mode
        / 换侦察营 / 进死亡堆）一并落盘，不需要单独点「抽取」。
      </p>
    </RuleNote>

    <!-- ── ②c 抽签结果（§4.6）：只读清单，数据源＝台账 placements；未抽签时整区不出现 ── -->
    <section v-if="setup.setupDrawRows.length > 0" class="box" data-testid="setup-draw-result">
      <header class="box__head">
        <span class="box__title">抽签结果</span>
        <RuleTip rule="ch10 / ch11" />
      </header>
      <ul class="box__list">
        <li v-for="row in setup.setupDrawRows" :key="row.formationId">
          <span class="box__label">{{ row.formationId }}</span>
          <span class="num">→ {{ row.toHex ?? '—' }}</span>
          <BaseTag :kind="row.placed ? 'success' : 'warning'">
            {{ row.placed ? '已落位' : '待落位' }}
          </BaseTag>
        </li>
      </ul>
    </section>

    <!-- ── ③ 初设单位 box（三分类） ── -->
    <section v-for="category in CATEGORIES" :key="category.key" class="box">
      <header class="box__head">
        <span class="box__title">{{ category.label }}</span>
        <BaseTag :kind="visibleBoxItems(category.key).length === 0 ? 'success' : 'neutral'">
          {{
            visibleBoxItems(category.key).length === 0
              ? '已清空'
              : `${visibleBoxItems(category.key).length} 项待落位`
          }}
        </BaseTag>
        <span class="box__hint muted">{{ category.hint }}</span>
      </header>
      <!-- 算子阵列：与增援面板同一套 CounterPicker（图 + 角标，名字只进 title） -->
      <CounterPicker
        v-if="visibleBoxItems(category.key).length > 0"
        :items="pickerItemsOf(category.key)"
        :group-mode="category.key === 'air' ? 'sections' : 'select'"
        :pick-action-label="category.key === 'air' ? '入盒' : ''"
        @pick="pickBoxItem"
        @action="sendBoxItem"
      />
      <p v-else class="muted">本类已全部落位（含「未设置 ⇒ 本局移除」）。</p>
    </section>

    <p class="muted">
      「完成初设」（地图左上角的决策队列）会把 box
      里**尚未落位**的项记为「本局移除，不存在」，随后建会话并进入第一阶段（2.2）。
      共识开关列表已默认全部勾选（专规 4.0），无需逐条点选。
    </p>

    <!-- ── ④ 结论与数据缺口 ── -->
    <p v-if="setup.lastAction !== null" class="num">
      <BaseTag :kind="setup.lastAction.ok ? 'success' : 'danger'">
        {{ setup.lastAction.rule }}
      </BaseTag>
      {{ setup.lastAction.detail }}
    </p>
    <details v-if="setup.dataGaps.length > 0 || setup.notes.length > 0" class="gaps">
      <summary class="muted">
        数据缺口与提示（{{ setup.dataGaps.length + setup.notes.length }} 条，如实列出，不猜）
      </summary>
      <p v-for="(gap, index) in [...setup.dataGaps, ...setup.notes]" :key="index" class="muted num">
        · {{ gap }}
      </p>
    </details>

    <!-- ── ④b 初设原文对照（教学：text notation ↔ 解析结果） ── -->
    <details v-if="introEntryRows.length > 0" class="detail" data-testid="intro-notation">
      <summary>
        初设原文对照（Intro: Vitebsk）：{{ introEntryRows.length }} 条 · 编内卡车
        {{ introTruckCount }} 辆 {{ introTruckLoad }}
      </summary>
      <p class="muted">
        逐条对照剧本页的 text notation 与仓库解析结果（算子链接 · 落点 ·
        减损）；解析不出时留空，不补猜。
      </p>
      <table class="table">
        <thead>
          <tr>
            <th>原文</th>
            <th>方</th>
            <th>类型</th>
            <th>解析</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(entry, index) in introEntryRows" :key="index">
            <td class="num">{{ entry.raw }}</td>
            <td>{{ sideLabel(entry.side) }}</td>
            <td class="num">{{ entry.kind }}</td>
            <td class="num">{{ entryTargetOf(entry) }}</td>
          </tr>
        </tbody>
      </table>
    </details>

    <!-- ── ⑤ 开局流程明细（默认折叠，避免占满右侧菜单栏） ── -->
    <details class="detail">
      <summary>
        开局流程明细（编制抽取 / 卡车满载 / SP 归属 / 自动初设 / 飞机 / 自定义初设）
      </summary>

      <ul class="steps">
        <li v-for="step in steps" :key="step.id" class="steps__row">
          <BaseTag :kind="step.applicable ? (step.done ? 'success' : 'warning') : 'neutral'">
            {{ step.applicable ? (step.done ? '已完成' : '待办') : '本剧本不适用' }}
          </BaseTag>
          <span class="steps__label">{{ step.label }}</span>
          <span class="steps__rule num">{{ step.rule }}</span>
          <span class="steps__detail muted">{{ step.detail }}</span>
        </li>
      </ul>

      <!-- 编制抽取（★ 2026-11-11：不再选剧本自动抽；摆完初设后由玩家点按钮抽一次） -->
      <p class="muted">
        编制抽取（ch10 / ch11）：**摆完初设单位后抽取一次**（骰走种子化 rng，与其余抽取同一口径）。
        B 增援段不再有这一步 —— 抽签带来的变化（位置 / 模式 / 进死亡堆）都属初设。抽完即永久收起；
        池成员与抽取记录仍在「记录轨与容器」的剧本抽取盒里。
      </p>
      <p v-if="drawGroups.length === 0" class="muted">
        本剧本的剧本页没有编队抽签条目 ⇒ 该步不适用。
      </p>
      <div v-for="group in drawGroups" :key="group.kind" class="row">
        <BaseTag kind="info">{{ group.label }} ×{{ group.count }}</BaseTag>
        <span class="num">{{ group.effect }}</span>
        <span class="num">抽中：{{ drawnOf(group.kind).join('、') || '尚未抽签' }}</span>
      </div>
      <!--
        ★ I② 切片 2（用户 2026-09-18 报告第 5 条后半）：
          「应该调整位置的编队应该**放入初设**里让玩家设置位置」——
          ch10 的西移组抽中后就在**这里**（初设）逐条给落点，给完点「照此摆位」把该师的图上单位摆过去。
          修前只能在 B 段的抽取盒里点地图、且与初设没关系（"抽取的变化落不到初设"）。
      -->
      <RuleNote
        v-if="containers.pendingShiftWestPlacements.length > 0"
        title="ch10 西移：落点已按「视为有道路」自动算出（此处可照剧本卡改）"
        rule="ch10"
        :open="true"
      >
        <div
          v-for="item in containers.pendingShiftWestPlacements"
          :key="item.formationId"
          class="row"
        >
          <span class="num">
            {{ item.formationId }}（原 {{ item.fromHexText ?? '—' }}，西移
            {{ item.shiftHexes }} 格）
          </span>
          <input
            v-if="uiMode === 'verify'"
            class="input num"
            :value="item.hexText ?? ''"
            placeholder="列.行"
            @change="
              containers.setDrawShiftHexNow(
                item.formationId,
                ($event.target as HTMLInputElement).value,
              )
            "
          />
          <span v-else class="ui-field-readonly">{{ item.hexText || '—' }}</span>
          <BaseButton variant="secondary" size="sm" @click="pickShiftWestHex(item.formationId)">
            点地图选落点
          </BaseButton>
        </div>
        <BaseButton variant="primary" size="sm" @click="containers.applyShiftWestPlacementsNow()">
          照此摆位（ch10）
        </BaseButton>
        <p class="muted num">
          原文只给算法：从所列位置**沿道路**连续西移 3 格（SW/NW，且每步必须临 road 边）。 引擎按
          `edges.road` 自动算落点并当场摆位；无合法道路落点 ⇒ 该师留在所列位置，不猜、不补。
          仅在旧存档缺落点时才需要在这里点地图补；缺任一条即整笔拒绝。
        </p>
      </RuleNote>
      <!--
        ★ 批 E 切片 2（用户 9.17③a）：**抽签结果回写初设** —— 落盘之后的"变化"在这里如实列出
          （抽中谁、本组处置、西移落点）。修前落盘只改盘面，初设这边看不见发生了什么，
          玩家得自己记住"Mtr 进了死亡堆 / Aufk 返场 / 哪几个师换了模式"。
      -->
      <RuleNote
        v-for="note in setup.formationDrawNotes"
        :key="note.groupKind"
        :title="`已回写初设：${note.groupLabel}（${note.formations.length} 个编队）`"
        rule="ch10 / ch11"
        :open="true"
      >
        <p class="muted num">{{ note.detail }}</p>
        <p v-if="note.destinations.length > 0" class="muted num">
          西移落点：{{ note.destinations.join('、') }}
        </p>
      </RuleNote>

      <hr />

      <!-- 卡车满载指定（通规 IV-C/D + 13.2h） -->
      <!--
        ★ 批 B 切片 1（用户报告 #8 / 9.16 #1-b）：**按剧本的装载模式分流** ——
          剧本页明示"全部满载 / 全部空载"时**不由玩家决定**（IV-D + 专规 Setup Note C），
          初设已自动落账 ⇒ 这里只给一行只读回执；只有"玩家自选 N 辆"才给勾选框与核验按钮。
          修前无论哪种模式都渲染 12 个复选框 + 登记按钮（整份文件不读 `truckLoadMode`），
          于是玩家被白问一遍，而**真正该看的那条**（剧本明示的模式）反而没写出来。
      -->
      <p class="muted">
        卡车满载（通规 IV-C/D + 13.2h）：剧本页原文「{{ setup.truckLoadSummary.raw }}」⇒ 本剧本
        <template v-if="setup.truckLoadSummary.mode === 'choose_loaded'">
          **由玩家自选**
          {{ setup.truckLoadSummary.fullCount }} 辆满载（其余空载）：勾选后按「核验并登记」落账。
        </template>
        <template v-else>
          <b>不由玩家决定</b>：初设已按剧本自动落账 满载 {{ setup.truckLoadSummary.fullCount }} /
          {{ setup.truckLoadSummary.total }} 辆（满载面按 13.2h 记作「运力 + F」），无需在此操作。
        </template>
      </p>
      <template v-if="setup.truckLoadSummary.mode === 'choose_loaded'">
        <div class="grid">
          <label v-for="truck in setup.setupTrucks" :key="truck.instanceId" class="check">
            <input
              type="checkbox"
              :checked="setup.truckFullIds.includes(truck.instanceId)"
              @change="
                setup.toggleTruckFull(truck.instanceId, ($event.target as HTMLInputElement).checked)
              "
            />
            <span class="num">{{ truck.unitId }}</span>
          </label>
        </div>
        <div class="row">
          <BaseButton variant="primary" size="sm" @click="setup.designateTrucks()">
            核验并登记满载名单（{{ setup.truckFullIds.length }}/{{ setup.requiredFullTrucks }}）
          </BaseButton>
        </div>
      </template>
      <p
        v-else-if="setup.truckLoadSummary.mode !== null"
        class="num"
        :class="setup.truckLoadSummary.done ? 'ok' : 'bad'"
      >
        {{ setup.truckLoadSummary.done ? '已落账' : '未落账（请核对剧本数据）' }}： `loadedSpT` =
        满载 {{ setup.truckLoadSummary.fullCount }} 辆 × 1 SP
      </p>

      <hr />

      <!-- SP 归属划分（12.1d + Setup Note F + 3.4b） -->
      <p class="muted">
        SP 归属划分（12.1d）：通用 SP 算子双方共用，**谁带上图即谁拥有**。
        <template v-if="setup.spOwnershipEntryVisible">
          轴方地图内 SP 还要在初设期逐个点名装甲集群（Setup Note F / 3.4b）——每个轴方补给站都必须选
          Guderian 或 Hoth（摆一个确认一个；未选不算摆完，不能核验，也不能开局）。 一键自动初设按
          3.4a 分界线自动归属，不要求玩家逐个指定。
        </template>
      </p>
      <!-- 3.4b：摆一个确认一个 —— 刚落下的 SP（或地图上点中的未归属 SP）常驻二选一 -->
      <div
        v-if="setup.spOwnershipEntryVisible && setup.pendingSpChoice !== null"
        class="row"
        data-testid="sp-group-choice"
      >
        <span class="num">
          {{ setup.pendingSpChoice.hexText }}（{{ setup.pendingSpChoice.points }}
          SP）待指定装甲集群（3.4b）：
        </span>
        <BaseButton variant="primary" size="sm" @click="setup.choosePendingSpGroup('guderian')">
          Guderian
        </BaseButton>
        <BaseButton variant="primary" size="sm" @click="setup.choosePendingSpGroup('hoth')">
          Hoth
        </BaseButton>
      </div>
      <p
        v-else-if="setup.spOwnershipEntryVisible && setup.pendingSpOwnershipHexes.length > 0"
        class="muted"
      >
        地图上高亮 {{ setup.pendingSpOwnershipHexes.length }} 处尚未指定的德军
        SP：点它即可指定集群。
      </p>
      <table v-if="setup.spDumps.length > 0" class="table">
        <thead>
          <tr>
            <th>格</th>
            <th>点数</th>
            <th>
              归属
              <RuleTip rule="12.1d" />
            </th>
            <th v-if="setup.spOwnershipEntryVisible">
              装甲集群
              <RuleTip rule="3.4b" />
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="dump in setup.spDumps" :key="dump.id">
            <td class="num">{{ setupHexLabel(dump.hex) }}</td>
            <td class="num">{{ dump.points }}</td>
            <td>{{ dump.side === 'axis' ? '轴心国' : '苏联' }}</td>
            <td v-if="setup.spOwnershipEntryVisible">
              <template v-if="dump.side === 'axis'">
                <select
                  :value="setup.spAssignments[dump.id] ?? ''"
                  @change="setGroup(dump.id, ($event.target as HTMLSelectElement).value)"
                >
                  <option value="" disabled>请选择…</option>
                  <option value="guderian">Guderian</option>
                  <option value="hoth">Hoth</option>
                </select>
              </template>
              <span v-else class="muted">苏方不适用 3.4b</span>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-else class="muted">尚无 SP 台账 —— 自动初设已在选剧本时执行。</p>
      <div class="row">
        <BaseButton
          v-if="setup.spDumps.length > 0"
          variant="primary"
          size="sm"
          @click="setup.confirmSpOwnership()"
        >
          核验 SP 归属（12.1d<template v-if="setup.spOwnershipEntryVisible"> / 3.4b</template>）
        </BaseButton>
      </div>

      <hr />

      <!-- 自动初设 -->
      <p class="muted">
        自动初设（专规 Setup Notes + 通规 IV）：本剧本可直接落位 {{ planCounts.pieces }} 枚棋子、
        {{ planCounts.ledger }} 条计数账本，另有 {{ planCounts.choices }} 条自由项进初设 box。
        选剧本时已自动执行一次，此处可重跑。
      </p>
      <div class="row">
        <BaseButton variant="secondary" size="sm" @click="setup.runAutoSetup()"
          >重跑自动初设</BaseButton
        >
        <BaseTag :kind="setup.applied ? 'success' : 'neutral'">
          {{ setup.applied ? '已落盘' : '尚未落盘' }}
        </BaseTag>
      </div>

      <hr />

      <!-- 飞机初设（IV-E + 14.1a + 剧本页明文） -->
      <template v-for="side in ['axis', 'soviet'] as const" :key="`air-${side}`">
        <p class="muted">
          飞机初设 · {{ sideLabel(side) }}（14.1a）：剧本页原文「{{
            airPolicy(side)?.raw ?? '—'
          }}」⇒
          {{ airPolicy(side)?.statedInRules === true ? '规则书明文' : '按 IV-E 默认（全 Active）' }}
          <template
            v-if="airPolicy(side)?.reducedTypes && airPolicy(side)!.reducedTypes.length > 0"
          >
            ；`*` 减损机型：{{ airPolicy(side)!.reducedTypes.join('、') }}（原文「"*" = one unit
            begins reduced」：每型 1 枚以减损面初设；无 Damaged 档）
          </template>
          已落位 {{ setup.airPlacedCount(side) }} 架。
        </p>
        <table v-if="airRows(side).length > 0" class="table">
          <thead>
            <tr>
              <th>机型</th>
              <th>枚数</th>
              <th>初始激活态</th>
              <th>减损</th>
              <th>基地格</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in airRows(side)" :key="row.entryIndex">
              <td>{{ row.name }}</td>
              <td class="num">{{ row.count }}</td>
              <td class="num">
                {{ row.statuses.filter((s) => s === 'active').length }} 激活 /
                {{ row.statuses.filter((s) => s === 'inactive').length }} 非激活
              </td>
              <td class="num">{{ reducedLabelOf(row) }}</td>
              <td>
                <select
                  v-if="row.candidates.length > 0"
                  :value="airChoiceOf(row.entryIndex)"
                  @change="
                    setup.setAirChoice(row.entryIndex, ($event.target as HTMLSelectElement).value)
                  "
                >
                  <option value="">（请选空军基地格）</option>
                  <option
                    v-for="candidate in row.candidates"
                    :key="`${candidate.col}.${candidate.row}`"
                    :value="`${candidate.col}.${candidate.row}`"
                  >
                    {{ setupHexLabel(candidate) }}
                  </option>
                </select>
                <span v-else class="muted">缺本方空军基地格 ⇒ 先落盘空军基地（自动初设）</span>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-else class="muted">本方初设条目里没有飞机条目。</p>
        <div class="row">
          <BaseButton variant="secondary" size="sm" @click="setup.runAirSetup(side)">
            落位本方飞机（{{ sideLabel(side) }}）
          </BaseButton>
        </div>
      </template>

      <hr />

      <!-- † 超堆叠：整堆默认落原文格，超过 10 RE 的格必须在盘面散开（4.8 / IV-F） -->
      <p v-if="setup.overStackedHexes.length > 0" class="muted">
        † 堆叠超 10 RE（4.8 / IV-F）：
        <span v-for="row in setup.overStackedHexes" :key="row.label">
          {{ row.label }}（{{ row.re }} RE）<template v-if="row !== setup.overStackedHexes.at(-1)"
            >、</template
          >
        </span>
        —— 在盘面点/拖该格算子散到高亮格；超限格不散开不能完成初设。
      </p>

      <!-- 玩家自定义初设（自由项） -->
      <template v-for="side in ['axis', 'soviet'] as const" :key="`self-${side}`">
        <p class="muted">
          玩家自定义初设 · {{ sideLabel(side) }}：{{ choicesOf(side).length }} 条自由项。
        </p>
        <table v-if="choicesOf(side).length > 0" class="table">
          <thead>
            <tr>
              <th>条目</th>
              <th>数量</th>
              <th>规则</th>
              <th>为何须自选</th>
              <th>落位格</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in choicesOf(side)" :key="entry.index">
              <td>{{ entry.raw }}</td>
              <td class="num">{{ entry.count }}</td>
              <td class="num">{{ entry.rule }}</td>
              <td class="muted">{{ candidateHint(entry, candidatesOf(entry.index)) }}</td>
              <td>
                <select
                  v-if="candidatesOf(entry.index).length > 0"
                  :value="selfChoiceOf(entry.index)"
                  @change="
                    setup.setSelfChoice(entry.index, ($event.target as HTMLSelectElement).value)
                  "
                >
                  <option value="">（请选落位格）</option>
                  <option
                    v-for="candidate in candidatesOf(entry.index)"
                    :key="`${candidate.col}.${candidate.row}`"
                    :value="`${candidate.col}.${candidate.row}`"
                  >
                    {{ setupHexLabel(candidate) }}
                  </option>
                </select>
                <span v-else class="muted">—</span>
              </td>
              <td>
                <BaseButton variant="ghost" size="sm" @click="setup.placeSelfEntry(entry.index)">
                  落位
                </BaseButton>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-else class="muted">本方初设没有自由项。</p>
      </template>

      <div class="row">
        <BaseButton variant="ghost" size="sm" @click="setup.resetAll()">
          重置初设（清空盘面与账本）
        </BaseButton>
      </div>
    </details>
  </BasePanel>
</template>

<style scoped>
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: var(--space-2) 0;
}

.field {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-muted);
}

.select {
  max-width: 240px;
}

.placing {
  border: 1px solid var(--color-rule);
  border-radius: var(--radius-sm, 4px);
  padding: var(--space-2);
  margin: var(--space-2) 0;
  background: rgba(122, 168, 42, 0.08);
}

.box {
  margin: var(--space-3) 0;
}

.team-balance {
  margin-top: var(--space-2);
  border-top: 1px dashed var(--color-rule);
  padding-top: var(--space-2);
}

.team-balance__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  padding: 2px 0;
}

.box__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
}

.box__title {
  font-weight: 600;
  font-size: var(--text-sm);
}

.box__hint {
  flex: 1 1 200px;
}

.box__label {
  flex: 1 1 160px;
}

.box__list {
  margin: var(--space-1) 0;
  padding: 0;
  list-style: none;
}

.box__list li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  padding: 3px 0;
  font-size: var(--text-sm);
}

.steps {
  margin: var(--space-1) 0;
  padding: 0;
  list-style: none;
}

.steps__row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
  padding: 3px 0;
  font-size: var(--text-sm);
}

.steps__label {
  font-weight: 600;
}

.steps__rule {
  color: var(--color-muted);
}

.steps__detail {
  flex: 1 1 320px;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: var(--space-1);
  margin: var(--space-1) 0;
}

.check {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  font-size: var(--text-sm);
}

.table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--text-sm);
  margin: var(--space-1) 0;
}

.table th,
.table td {
  border-bottom: 1px solid var(--color-rule);
  padding: 2px var(--space-1);
  text-align: left;
  vertical-align: top;
}

.detail {
  margin: var(--space-3) 0;
}

.detail > summary {
  cursor: pointer;
  font-size: var(--text-sm);
  color: var(--color-muted);
}

.gaps {
  margin: var(--space-2) 0;
}

.muted {
  color: var(--color-muted);
  font-size: var(--text-sm);
}

.num {
  font-size: var(--text-sm);
}

hr {
  border: none;
  border-top: 1px solid var(--color-rule);
  margin: var(--space-3) 0;
}
</style>
