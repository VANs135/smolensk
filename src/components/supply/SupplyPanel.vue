<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { BaseButton, BasePanel, BaseTag, RuleNote, RuleTip, UI_COPY } from '@/components/base'
import UiField from '@/components/UiField.vue'
import { CounterPicker, type CounterPickerItem } from '@/components/game'
import { SessionStep } from '@/components/session'
import { useRefereeTools } from '@/components/ui-mode'
import SpDumpGroupTag from './SpDumpGroupTag.vue'
import SpPoolOverview from './SpPoolOverview.vue'
import {
  counterImageUrlOf,
  hexLabel,
  isHqUnit,
  isNormalizedHoldings,
  spDumpImageUrlOf,
  useWorkbenchStore,
} from '@/stores'

/**
 * 补给面板（C8：OCS 12.0 章）
 *
 * 走 `engine/rules/supply-interaction.ts` 的状态机，覆盖用户要求的四条交互链：
 *   ① **追溯与投递可视化**：来源清单列出距离/路径，「地图」上铺出该来源的拖取/投递覆盖与最省路径
 *      （12.3a 直接拖取 / 12.3b 指挥部投递 / 12.3c 相邻即可 / 12.3d 补给路径）；
 *   ② **SP 拆分合并**：12.1a 的加总与拆分（1 SP = 4 T，「尽可能并为 SP」）；
 *   ③ **拖取与投递选择**：选来源 → 定 T 数与用途 → 结算（12.3；投递须立即使用 12.3b-A）；
 *   ④ **断补处置**：12.6c 吃图上补给（每 1T 覆盖最多 2RE，小数向上取整）或 12.6d 接受断补。
 *
 * 分层纪律（CODE_SPEC）：本组件**不做任何规则计算** —— 步骤、来源可用性、距离、成本、
 * 判定结论全部来自 store 对引擎的调用；这里只画图、收点击、把输入写进 `supplyInputs`。
 */

const workbench = useWorkbenchStore()

/** 结论摘要 */
const summary = computed(() => workbench.supplySummary)

/**
 * 12.6a-d：D 段逐单位判定明细（可展开）
 *
 * 修前只有一行汇总（恢复 / 剩余 T / 断补 置·除 / 损耗格数），"哪些单位被判断补、为什么、
 * 能怎么处置"只在日志里。这里把引擎 `supplyPhasePlan.assessments` 与图上算子拼起来只读展示，
 * 不新增判定；0 断补时也照样能翻开核对"全部通过"。
 */
type SupplyAssessmentStatus = 'inSupply' | 'canEatOffTheMap' | 'outOfSupply' | 'notRequired'

interface SupplyAssessmentRow {
  unitId: string
  name: string
  hexText: string
  status: SupplyAssessmentStatus
  statusLabel: string
  rule: string
  re: number
  eatingCostT: number
  feedingAffordable: boolean | null
}

const SUPPLY_STATUS_LABELS: Readonly<Record<SupplyAssessmentStatus, string>> = {
  inSupply: '有追溯补给',
  canEatOffTheMap: '无追溯补给 · 可吃图上补给',
  outOfSupply: '断补',
  notRequired: '不需判定（非战斗）',
}

const supplyAssessmentRows = computed<SupplyAssessmentRow[]>(() => {
  const plan = workbench.supplyPhasePlan
  if (plan === null) return []
  return plan.assessments.map((item) => {
    const unit = workbench.units.find((entry) => entry.instanceId === item.unitId)
    const feeding = plan.feeding.find((entry) => entry.unitId === item.unitId) ?? null
    const status = item.status as SupplyAssessmentStatus
    return {
      unitId: item.unitId,
      name: unit?.name ?? item.unitId,
      hexText: unit === undefined ? '—' : hexLabel(unit.hex),
      status,
      statusLabel: SUPPLY_STATUS_LABELS[status] ?? item.status,
      rule: item.rule,
      re: item.re,
      eatingCostT: item.eatingCostT,
      feedingAffordable: feeding === null ? null : feeding.affordable,
    }
  })
})

const supplyAssessmentCounts = computed(() => {
  const counts = { total: 0, inSupply: 0, canEat: 0, out: 0, notRequired: 0 }
  for (const row of supplyAssessmentRows.value) {
    counts.total += 1
    if (row.status === 'inSupply') counts.inSupply += 1
    else if (row.status === 'canEatOffTheMap') counts.canEat += 1
    else if (row.status === 'outOfSupply') counts.out += 1
    else counts.notRequired += 1
  }
  return counts
})

/** 12.6c / 12.6d：这一枚此刻的断补处置选项（只描述，真实付款仍在下方检查链） */
function assessmentHandling(row: SupplyAssessmentRow): string {
  if (row.status === 'outOfSupply') return '接受断补；随后在 12.8 区块掷损耗'
  if (row.status === 'canEatOffTheMap') {
    const plan =
      row.feedingAffordable === null
        ? ''
        : row.feedingAffordable
          ? '（当前计划可付）'
          : '（当前计划 T 不足 ⇒ 仍会断补）'
    return `吃图上补给 ${row.eatingCostT} T 或接受断补（二选一）${plan}`
  }
  return '—'
}

/**
 * 12.6 提示：**实时补给线**与本回合标记不一致时的一行文字
 *
 * ★ 用户 2026-11-13 口径：只做文字提示（效果，不是结算）⇒ 不写标记、不染地图色、不加角标。
 */
const supplyLineHint = computed(() => {
  const unit = workbench.supplyUnit
  return unit === null ? null : workbench.supplyLineHintOf(unit)
})

/**
 * 12.3 / 12.5 / 15.1（批 B 切片 2）：本次拖取/投递**应付多少 T** 及其费率出处
 *
 * `null` ＝「战斗补给（12.4）」这类**不在本链付**的用途（裁定⑥）；`manual` ＝ 数量即内容
 * （12.10 储备 / 13.8 建造）⇒ 才显示手填框。判据全在 store（`supplyPickupRequirement`），本组件只读。
 */
const pickupRequirement = computed(() => workbench.supplyPickupRequirement)

/**
 * 可做补给检查的单位（B18c：**只有战斗单位**）
 *
 * 12.0 的「重要提示」：「只有战斗单位需要补给。非战斗单位、空军单位和海军战斗单位**永远不会**
 * 消耗 SP，永远不需要追溯补给」。故候选直接取 store 的 `supplyCheckCandidates`（它用引擎的
 * `requiresTraceSupply` 过滤），本组件不再自己筛一遍。
 */
const checkCandidates = computed(() => workbench.supplyCheckCandidates)

/** 12.3：用途选项（12.3 首段的用途清单；条款号不上屏，见 ?） */
const PURPOSES = [
  { key: 'fuel', label: '燃料' },
  { key: 'refit', label: '飞机整备' },
  { key: 'internalStocks', label: '补充部队储备' },
  { key: 'build', label: '建造费用' },
] as const
/*
 * ★ 批 B 切片 2（裁定⑥）：「战斗补给（12.4）」**不在本链** —— 12.4 的战斗补给在**战斗的当口**
 *   支付（9.5 的「战斗补给」步），由战斗会话的「战斗补给来源（12.4）」付款。
 *   本链选它会被 store 按 12.4 拒，故不再列为可选项（少一个必然踩的坑）。
 */

/** 12.6a①②：基础补给源类别（专规/剧本给出，操作台只做声明） */
const SOURCE_KINDS = [
  { key: 'edgeRail', label: '地图边缘铁路格（12.6a①）' },
  { key: 'supplySourceHex', label: '专规补给源格（12.6a①）' },
  { key: 'detrainable', label: '火车卸货格（12.6a②）' },
] as const

/* ── 13.3f / 专规 1.2：轨距账本 —— 「谁能用这条铁路」（与 13.3a 多轨的运量费用无关） ── */

/** 13.3f 转换动作的输入（单位实例 + 目标格文本） */
const gaugeUnitId = ref<string>('')

/** 换轨账本前若干格（清单可能很长，面板只列前 12 个） */
const convertedPreview = computed(() => workbench.convertedRailHexes.slice(0, 12))

/* ── 12.11a 销毁补给站的输入（站；销毁量固定为全部 SP，骰面已按 B28 改为自动） ── */
const destroyDumpId = ref<string>('')

/* ── 12.7 转换的输入（转换格号 / 型号 / 待翻面的延补队） ── */
const CONVERT_KINDS = [
  { key: 'truck', label: '卡车' },
  { key: 'wagon', label: '马车' },
] as const
const convertKind = ref<'truck' | 'wagon'>('truck')
const convertExtenderId = ref<string>('')

/* ── 12.8b 损耗：格键（是否需要分摊由 store 只读投影判定） ── */
function dutyKey(duty: { hex: { col: number; row: number } }): string {
  return `${duty.hex.col}.${duty.hex.row}`
}

/* ─────────────────── 算子图阵列（B14d；用户口径⑪） ───────────────────
 *
 * 「把当前可选的**算子图片**紧凑排出来；页面太多就在合适位置**加下拉**切换；
 *  算子上信息已经够了，除了环节提示这种外不需要显示额外的文字」。
 * 故本面板所有「选算子」的位置改用 `CounterPicker`（来源清单还额外用上了**分组下拉**：
 * 拖取 / 指挥部投递 / 基础源 / 延补队 / 吃图上补给 —— 正是「页面太多」那一档）。
 * **本组件不做任何规则判断**：可用性（`ok`/`reason`）与候选集都由引擎经 store 给出。
 */

/** 悬停某一枚 ⇒ 同步地图高亮它所在的格 */
function hoverUnit(id: string | null): void {
  const unit = id === null ? null : (workbench.units.find((item) => item.instanceId === id) ?? null)
  workbench.setHoverHex(unit?.hex ?? null)
}

/** 悬停某一座补给站 ⇒ 同步地图高亮（账本/行动方列表口径可能不同，按全量 SP 位置查） */
function hoverDump(id: string | null): void {
  const dump = id === null ? null : (workbench.allSpDumps.find((item) => item.id === id) ?? null)
  workbench.setHoverHex(dump?.hex ?? null)
}

/** 补给站阵列条目（12.1b 账本；图用**当前点数的 SP 算子图**） */
function dumpItem(dump: {
  id: string
  hex: { col: number; row: number }
  side: 'axis' | 'soviet'
  sp: number
  t: number
}): CounterPickerItem {
  return {
    id: dump.id,
    imageUrl: spDumpImageUrlOf(dump),
    name: `${hexLabel(dump.hex)}（${dump.sp} SP + ${dump.t} T）`,
    selected: false,
    hex: dump.hex,
  }
}

/** 12.11a：可销毁的补给站（按提交入口的 actingSide；**每阶段每站一次** ⇒ 已试过的根本不出现） */
const destroyDumpItems = computed<readonly CounterPickerItem[]>(() =>
  workbench.actingSpDumps
    .filter((dump) => (workbench.dumpDestructionAttempts[dump.id] ?? 0) === 0)
    .map((dump) => ({
      ...dumpItem(dump),
      selected: destroyDumpId.value === dump.id,
    })),
)

/** 13.2c：运输点数算子（合并多选 / 拆分对象 / 装卸对象 —— 三处各用自己的选中口径） */
type TransportPointGroup = (typeof workbench.transportPointGroupsOfSide)[number]

function transportItem(group: TransportPointGroup): CounterPickerItem {
  const unit = group.unit
  const ma = unit.faces.combat.ma || unit.faces.move.ma
  return {
    id: group.key,
    imageUrl: counterImageUrlOf(unit),
    name:
      `${unit.name}（${group.points} 点${group.count > 1 ? ` ×${group.count}` : ''} @ ${hexLabel(unit.hex)}` +
      `，剩 ${ma - unit.mpSpent}/${ma} MP，已载 ${unit.loadedSpT / 4} SP）`,
    selected: false,
    hex: unit.hex,
    // 12.7e（用户 2026-11-13 裁定）：同格同型同规模、已耗 MP 也相同 ⇒ 合并显示为一条，角标 ×N
    badge: group.count > 1 ? `×${group.count}` : undefined,
  }
}

function transportGroupOf(key: string): TransportPointGroup | undefined {
  return workbench.transportPointGroupsOfSide.find((group) => group.key === key)
}

/**
 * 12.7e（用户 2026-11-13 裁定）：合并显示只是**显示**——选中仍逐点落账。
 * 点一条 ×N 行＝对组内每一点同时开/关（它们完全相同，拆开选没有意义）。
 */
function pickTransportMerge(key: string): void {
  const group = transportGroupOf(key)
  if (group === undefined) return
  const allSelected = group.ids.every((id) => workbench.transportPointInputs.mergeIds.includes(id))
  for (const id of group.ids) {
    const selected = workbench.transportPointInputs.mergeIds.includes(id)
    if (selected === allSelected) workbench.toggleTransportMerge(id)
  }
}

/** 12.7e：同组内各点完全相同 ⇒ 选组即选其中一枚（拆分只作用于一枚） */
function pickTransportSplit(key: string): void {
  const group = transportGroupOf(key)
  if (group === undefined) return
  const id = group.ids[0]!
  workbench.transportPointInputs.splitId = id
  // 2026-12-07：换一枚就按它的点数**重填**默认各份规模（`1 + (n-1)`），免手打格式
  workbench.transportPointInputs.splitSizesText = workbench.transportSplitDefaultText(id)
  workbench.transportPointError = null
}

/** 合并窗顶上那一行：已选几枚、合计几点（单枚上限 5 点要有数可看） */
const mergeSelectedPoints = computed(() =>
  workbench.transportPointsOfSide
    .filter((unit) => workbench.transportPointInputs.mergeIds.includes(unit.instanceId))
    .reduce((sum, unit) => sum + unit.noncombatTransport, 0),
)

/**
 * 13.2c：**从某一枚运输点进窗**时（`subjectId` 由 `UnitPanel` 传），候选只列
 * "它自己那一格 + 同一型号"——判据在 store（`transportPointGroupsFor`），本组件不另算；
 * 账本段 / 引擎验证页不传 subject ⇒ 全显。
 */
const transportScopedGroups = computed(() =>
  props.only === 'transportMerge' || props.only === 'transportSplit'
    ? workbench.transportPointGroupsFor(props.subjectId)
    : workbench.transportPointGroupsOfSide,
)

/**
 * 13.2c（用户 2026-12-07）：合并窗候选＝**只列真能并入的那几组**（同格同型的事实前提在
 * store）。组内只一枚 ⇒ 整列不列（修前把一枚自己列出来）；并进去合计超单枚上限 5 点 ⇒ 也不列
 * （用户口径：不可用项不出置灰条目）。
 */
const transportMergeItems = computed<readonly CounterPickerItem[]>(() => {
  const groups = transportScopedGroups.value
  if (groups.length < 2) return []
  const selected = workbench.transportPointInputs.mergeIds
  const cap = workbench.transportPointMaxSize
  return groups
    .filter((group) => {
      const isOn = group.ids.every((id) => selected.includes(id))
      if (isOn) return true
      return transportSelectedPoints(selected, group.ids) + group.points <= cap
    })
    .map((group) => ({
      ...transportItem(group),
      selected: group.ids.every((id) => selected.includes(id)),
    }))
})

/** 已选各点的点数合计（排除某一组自身的 id —— 用于算"再并进这一组会不会超上限"） */
function transportSelectedPoints(
  selected: readonly string[],
  excludeIds: readonly string[],
): number {
  return workbench.transportPointsOfSide
    .filter((unit) => selected.includes(unit.instanceId) && !excludeIds.includes(unit.instanceId))
    .reduce((sum, unit) => sum + unit.noncombatTransport, 0)
}

const transportSplitItems = computed<readonly CounterPickerItem[]>(() =>
  transportScopedGroups.value.map((group) => ({
    ...transportItem(group),
    selected: group.ids.includes(workbench.transportPointInputs.splitId ?? ''),
  })),
)

/**
 * 13.2f（P1）：账本里的装卸列表**按格分组**——每格一条；同格多枚时点同一格循环到下一枚。
 * 会话模式（`only='loadUnload'`）不出这张表。★ 必须摸 `transportLoadPointsOfSide`（含编内
 * 卡车；13.2c 那份排除了编内卡车，否则点它只剩标题、没有装载按钮）。
 */
const transportLoadHexItems = computed<readonly CounterPickerItem[]>(() => {
  const units = workbench.transportLoadPointsOfSide
  const current = workbench.transportLoadInputs.pointId
  const keys = [...new Set(units.map((unit) => `${unit.hex.col}.${unit.hex.row}`))]
  return keys.map((key) => {
    const inHex = units.filter((unit) => `${unit.hex.col}.${unit.hex.row}` === key)
    const p = inHex.reduce((sum, unit) => sum + unit.noncombatTransport, 0)
    return {
      id: key,
      imageUrl: counterImageUrlOf(inHex[0]!),
      name: `${hexLabel(inHex[0]!.hex)} · ${inHex.length} 枚 / ${p} 点`,
      selected: current !== null && inHex.some((unit) => unit.instanceId === current),
      hex: inHex[0]!.hex,
      badge: inHex.length > 1 ? `×${inHex.length}` : undefined,
    }
  })
})

/** 13.2f（P1）：会话模式只显示被点的那一枚；账本模式用上面的按格表切换 */
const transportLoadUnit = computed(() => {
  const id = workbench.transportLoadInputs.pointId
  return id === null
    ? null
    : (workbench.transportLoadPointsOfSide.find((unit) => unit.instanceId === id) ?? null)
})

/** 12.1b（P2）：该格补给站——地面与「装载中」分开显示，装、卸共用这一份事实 */
const transportHexDumps = computed<{
  groundSp: number
  groundT: number
  carried: { id: string; name: string; sp: number }[]
}>(() => {
  const id = workbench.transportLoadInputs.pointId
  if (id === null) return { groundSp: 0, groundT: 0, carried: [] }
  const ground = workbench.transportDumpsOf(id)
  const points = workbench.transportLoadPointsOfSide
  const carried = workbench.transportCarriedDumpsOf(id).map((dump) => ({
    id: dump.id,
    name: points.find((u) => u.instanceId === dump.carriedBy)?.name ?? '运输点数',
    sp: dump.sp + dump.t / 4,
  }))
  return {
    groundSp: ground.reduce((s, d) => s + d.sp, 0),
    groundT: ground.reduce((s, d) => s + d.t, 0),
    carried,
  }
})

/** 地面为 0、只有「装载中」的 SP ⇒ 装载按不动，模板据此说明 13.2f（12.1b 的装载来源只认地面站） */
const transportLoadNeedsGroundHint = computed(() => {
  const d = transportHexDumps.value
  return d.carried.length > 0 && d.groundSp + d.groundT === 0
})

function pickTransportLoad(key: string): void {
  const ids = workbench.transportLoadPointsOfSide
    .filter((unit) => `${unit.hex.col}.${unit.hex.row}` === key)
    .map((unit) => unit.instanceId)
  if (ids.length === 0) return
  const current = workbench.transportLoadInputs.pointId
  const index = current === null ? -1 : ids.indexOf(current)
  workbench.selectTransportLoadPointNow(ids[(index + 1) % ids.length]!)
}

/** 13.2f：当前选中点数此刻能装 / 能卸多少（与落账同一批判据） */
const transportLoadable = computed<number>(() => {
  const id = workbench.transportLoadInputs.pointId
  return id === null ? 0 : workbench.transportLoadableSpOf(id)
})
const transportUnloadable = computed<number>(() => {
  const id = workbench.transportLoadInputs.pointId
  return id === null ? 0 : workbench.transportUnloadableSpOf(id)
})

/** 12.6：受补给单位（当前方图上算子；点一枚即对它逐个检查） */
const checkUnitItems = computed<readonly CounterPickerItem[]>(() =>
  checkCandidates.value.map((unit) => ({
    id: unit.instanceId,
    imageUrl: counterImageUrlOf(unit),
    name: `${unit.name}（${unit.re} RE @ ${hexLabel(unit.hex)}）`,
    selected: workbench.supplyUnitId === unit.instanceId,
    hex: unit.hex,
  })),
)

/** 12.7d / 9.14d：延补队（翻回运输点数 / 主动崩溃） */
const extenderItems = computed<readonly CounterPickerItem[]>(() =>
  workbench.units
    .filter((unit) => unit.noncombatKind === 'supply_extender')
    .map((unit) => ({
      id: unit.instanceId,
      imageUrl: counterImageUrlOf(unit),
      name: `${unit.name} @ ${hexLabel(unit.hex)}`,
      selected: convertExtenderId.value === unit.instanceId,
      hex: unit.hex,
    })),
)

/** 13.3f：铁路修理单位阵列（候选＝当前行动方盘面上已落位/已到场的实例） */
const railRepairItems = computed<readonly CounterPickerItem[]>(() =>
  workbench.railRepairUnits.map((unit) => ({
    id: unit.instanceId,
    imageUrl: counterImageUrlOf(unit),
    name: `${unit.name} @ ${hexLabel(unit.hex)}`,
    selected: gaugeUnitId.value === unit.instanceId,
    hex: unit.hex,
  })),
)

/** 13.3a：铁路运货的起运站（SP 货） */
const railFromDumpItems = computed<readonly CounterPickerItem[]>(() =>
  workbench.spDumpsOfSide.map((dump) => ({
    ...dumpItem(dump),
    selected: workbench.railMoveInputs.fromDumpId === dump.id,
  })),
)

/** 12.3b：投递的付款站（点同一座即回到「自动」＝候选第一座） */
const payDumpItems = computed<readonly CounterPickerItem[]>(() =>
  workbench.supplyPayDumpCandidates.map((dump) => {
    const item = dumpItem(dump)
    // 专规 3.4b：同格两集群的两个算子要能分清（Guderian / Hoth / 未归属）
    const group = workbench.panzerGroupOfDump(dump.id)
    const tag = group === 'guderian' ? 'Guderian' : group === 'hoth' ? 'Hoth' : '未归属'
    return {
      ...item,
      name: workbench.panzerGroupRulesOn ? `${item.name}（${tag}）` : item.name,
      selected: workbench.supplyInputs.payFromDumpId === dump.id,
    }
  }),
)

/**
 * 12.3a/b/c/d：**补给来源清单** —— 唯一用上「分组下拉」的地方
 *
 * 来源有五类（拖取 / 指挥部投递 / 基础源 / 延补队 / 吃图上补给），一次判定可能同时给出多类，
 * 正是用户说的「页面太多就在**合适位置加下拉切换**」。图：补给站用 SP 算子图、HQ/延补队用其算子图，
 * **基础源与吃图上补给没有算子**（正文里就没有对应算子）⇒ 用**格号角标**代替图。
 * 悬停 ⇒ 走既有的 `setSupplyPreview`（地图上铺覆盖范围与最省路径，12.3d）。
 */
const sourceItems = computed<readonly CounterPickerItem[]>(() => {
  /*
   * 12.1b：同格可能有多份持仓（地面补给站 / 装载在运输点数上的 SP）——
   * 状态层已按**每份持仓**展开（`stockId`），这里**不再按格折叠**，让玩家能明确选一处。
   * 只有没有 `stockId` 的重复同格来源（理论上不再出现）才折成一条。
   */
  const seen = new Set<string>()
  const kept: number[] = []
  workbench.supplySources.forEach((source, index) => {
    // 用户口径 2026-11-14：不可用项根本不出现（不置灰）⇒ 判不过的来源不进口袋名单
    if (!source.ok) return
    const key =
      source.stockId ??
      (source.kind === 'dump' && source.hex !== null
        ? `hex:${hexLabel(source.hex)}`
        : `index:${index}`)
    if (seen.has(key)) return
    seen.add(key)
    kept.push(index)
  })
  return kept.map((index) => {
    const source = workbench.supplySources[index]!
    const hex = source.hex
    const sameHex = (item: { hex: { col: number; row: number } }): boolean =>
      hex !== null && item.hex.col === hex.col && item.hex.row === hex.row
    const ownUnits = workbench.units.filter(
      (unit) => unit.side === workbench.activeSide && sameHex(unit),
    )
    // 图要取**对的**那一枚：投递取该格 HQ、延补队取该格的延补队，装载来源取承运车
    const imageUrl =
      source.kind === 'dump'
        ? (() => {
            const stock =
              source.stockId === undefined
                ? undefined
                : workbench.allSpDumps.find((dump) => dump.id === source.stockId)
            if (stock?.carriedBy !== undefined) {
              const carrier = workbench.units.find((unit) => unit.instanceId === stock.carriedBy)
              return carrier === undefined ? null : counterImageUrlOf(carrier)
            }
            const dump = stock ?? workbench.spDumpsOfSide.find(sameHex)
            return dump === undefined ? null : spDumpImageUrlOf(dump)
          })()
        : source.kind === 'hqThrow'
          ? (() => {
              const hq = ownUnits.find((unit) => isHqUnit(unit))
              return hq === undefined ? null : counterImageUrlOf(hq)
            })()
          : source.kind === 'extender'
            ? (() => {
                const extender = ownUnits.find((unit) => unit.noncombatKind === 'supply_extender')
                return extender === undefined ? null : counterImageUrlOf(extender)
              })()
            : null
    return {
      id: String(index),
      imageUrl,
      name: workbench.supplySourceLabel(source),
      selected: false,
      groupKey: source.kind,
      groupLabel: workbench.supplySourceKindLabel(source.kind),
      hex,
      // 没有算子的来源（基础源 / 吃图上补给）用格号角标，免得整片是空框而认不出是哪一格
      badge: imageUrl === null && hex !== null ? hexLabel(hex) : undefined,
    }
  })
})

/** 悬停来源 ⇒ 既有的 `setSupplyPreview`（地图上铺该来源的覆盖与最省路径） */
function hoverSource(id: string | null): void {
  workbench.setSupplyPreview(id === null ? null : Number(id))
}

/**
 * B15e：**只渲染哪一段**（默认全渲染，引擎验证页照旧）
 *
 * 与 `AirPanel` 同一套做法（B15d）：补给面板混着两类东西——
 * ① **账本与事务**（12.1a 拆并 SP / 12.11a 销毁 / 13.2c 运输点 / 12.7 延补队 / 12.6a 补给源 /
 *    13.3f 轨距 / 13.3a 铁路 / 12.1–12.2 的 D 段总计划）——这些是**随时可做**的准备动作；
 * ② **逐单位检查链**（12.6 判定 → 12.3 选来源/拖取 → 12.6c/d 断补处置）——这是**一次行动的收束**，
 *    按方案 §4.3 该在地图会话框里做。
 * 故侧栏挂 `only="ledger"`（含"受补给单位"入口）、地图会话挂 `only="check"`。
 */
const props = withDefaults(
  defineProps<{
    only?:
      | 'check'
      | 'ledger'
      | 'sp'
      | 'dumpBlow'
      | 'transportMerge'
      | 'transportSplit'
      | 'extender'
      | 'loadUnload'
      | null
    subjectId?: string | null
    subjectHex?: { col: number; row: number } | null
  }>(),
  { only: null, subjectId: null, subjectHex: null },
)

watch(
  () => [props.only, props.subjectId, props.subjectHex] as const,
  ([only, id, hex]) => {
    if (hex === null || hex === undefined || id === null || id === undefined) return
    if (only === 'dumpBlow') {
      const dump = workbench.actingSpDumps.find(
        (item) => item.hex.col === hex.col && item.hex.row === hex.row,
      )
      // 12.11a：本阶段已尝试过的站不再出现 ⇒ 也不预选（点了只会被拒）
      destroyDumpId.value =
        dump !== undefined && (workbench.dumpDestructionAttempts[dump.id] ?? 0) === 0 ? dump.id : ''
    } else if (only === 'loadUnload') workbench.selectTransportLoadPointNow(id)
    else if (only === 'transportMerge') {
      /*
       * 2026-12-07（用户）：两个右键项、两个窗 —— 合并窗进来就**预选点进来的那一枚**
       * （再点第二枚即可「合并」），并把拆分目标/规模清掉，免得两窗互相污染。
       */
      workbench.transportPointError = null
      workbench.transportPointInputs.splitId = null
      workbench.transportPointInputs.splitSizesText = ''
      workbench.transportPointInputs.mergeIds = [id]
    } else if (only === 'transportSplit') {
      /*
       * 2026-12-07：拆分窗进来就**预选该枚并预填各份规模**（`1 + (n-1)`，见 store 口径），
       * 玩家不再需要自己摸格式 ⇒ 点「拆分」即可生效（修前空输入点按钮只写日志、观感"没反应"）。
       */
      workbench.transportPointError = null
      workbench.transportPointInputs.mergeIds = []
      workbench.transportPointInputs.splitId = id
      workbench.transportPointInputs.splitSizesText = workbench.transportSplitDefaultText(id)
    } else if (only === 'extender') {
      workbench.convertTargetHexText = hexLabel(hex)
      convertExtenderId.value = id
    }
  },
  { immediate: true },
)

/** 本实例是否要画"逐单位检查链"那一段 */
const showsCheck = computed(() => props.only === null || props.only === 'check')

/**
 * ★ 用户 2026-10-25：「referee 类里对局台不该出现的按钮（addSpDump、setVictoryControlNow 等）
 *   在 UI 层统一按 `showsReferee` 收掉」。
 *
 * 本面板里属于**裁判工具**的四处（规则里都不是"玩家在某环节的动作"）：
 *   · 12.1b 新增补给站 / 移除：补给站是**位置**（"含 SP 的位置即补给站"），不是可凭空造的东西——
 *     玩家拿到 SP 的途径是到达卡与 13.5/13.6b 的掷表；
 *   · 12.6a 声明补给源 / 移除：补给源由规则与专规给定，表上只是把结论记下来；
 *   · 13.3f 轨距账本「按剧本重取 / 清空」：给裁判订正换轨账本用。
 *
 * ★ 不在此列的（对局台**要留**）：12.1a 拆分 / 加总（原文无时机限制，是玩家的算子操作）、
 *   13.2f 装卸、12.7c 转延补队、12.11a 销毁 —— 那些是动作，不是改值。
 */
const showsReferee = useRefereeTools()

/**
 * ★ 用户 2026-10-25「**在什么环节，点什么单位才出现什么菜单**」：
 *   账本段内部再按**一个操作**细分 —— `sp` / `dumpBlow` / `transport` / `extender` / `loadUnload`
 *   由 `mapView.unitActionOptions()`（设施动作族 ∩ 本环节闸门）挑出来，会话里只画这一段；
 *   `ledger` 仍是"账本全显"（右栏 / 验证页口径不变）。
 */
function sub(
  part: 'sp' | 'dumpBlow' | 'transportMerge' | 'transportSplit' | 'extender' | 'loadUnload',
): boolean {
  return props.only === null || props.only === 'ledger' || props.only === part
}

const showsSp = computed(() => sub('sp'))
const showsDumpBlow = computed(() => sub('dumpBlow'))
// 2026-12-07（用户）：13.2c 的合并与拆分**各一段**（两个右键项、两个窗）
const showsTransportMerge = computed(() => sub('transportMerge'))
const showsTransportSplit = computed(() => sub('transportSplit'))
const showsExtender = computed(() => sub('extender'))
const showsLoadUnload = computed(() => sub('loadUnload'))

/** 本实例是否要画"账本与事务"那一段（＝任一分段要求） */
const showsLedger = computed(
  () =>
    showsSp.value ||
    showsDumpBlow.value ||
    showsTransportMerge.value ||
    showsTransportSplit.value ||
    showsExtender.value ||
    showsLoadUnload.value,
)
</script>

<template>
  <BasePanel title="补给与 SP（OCS 12.0）">
    <div v-if="showsReferee" class="row">
      <BaseButton
        variant="secondary"
        size="sm"
        @click="workbench.setSupplyActive(!workbench.supplyActive)"
      >
        {{ workbench.supplyActive ? '关闭补给工具' : '开启补给工具' }}
      </BaseButton>
    </div>

    <!-- R2（用户 2026-11-16）：12.0 的流程说明收进 `?`，窗内不放规则长段 -->
    <template v-else-if="workbench.supplyActive || props.only !== null">
      <!-- ══ 账本与事务段（12.1a/12.11a/13.2c/12.7/12.6a/13.3f/13.3a/12.1–12.2）══
           B15e：这一段留在**侧栏**（地图会话挂 `only="check"`）。"受补给单位"入口也在这里，
           因为它必须**随时可达**（会话只在检查开始后才存在）。 -->
      <template v-if="showsLedger">
        <template v-if="showsSp">
          <!-- ── ① SP 账本（12.1b：含 SP 的位置即补给站） ── -->
          <p class="muted">
            补给站账本（12.1b：任何含 SP 的位置都是补给站；1 SP = 4 T）。 本操作台以账本代替盘面上的
            SP 算子——12.1a 的拆分/找零需要多枚等额算子，引擎只看持仓数值。
          </p>
          <!-- 裁判工具：补给站是「位置」而不是可凭空造的东西（12.1b），对局台不铺 -->
          <div v-if="showsReferee" class="row">
            <label class="field">
              格号（列.行）
              <UiField v-model="workbench.spDumpDraft.hexText" class="input" placeholder="36.13" />
              <BaseButton variant="secondary" size="sm" @click="workbench.beginSpDumpHexPickNow()">
                点地图选格
              </BaseButton>
            </label>
            <label class="field">
              SP
              <UiField v-model="workbench.spDumpDraft.sp" class="input num" type="number" min="0" />
            </label>
            <label class="field">
              T
              <UiField v-model="workbench.spDumpDraft.t" class="input num" type="number" min="0" />
            </label>
            <BaseButton variant="secondary" size="sm" @click="workbench.addSpDump()">
              新增补给站（12.1b）
            </BaseButton>
          </div>
          <!--
            3.4b（用户 2026-11-11 口径）：解除日（19 Aug）之前，任何德军 SP 到场都必须由玩家指定集群，
            **不提供「不属任何集群」**；解除日后本行整块不出现（`panzerGroupRulesOn` 为假）。
          -->
          <div
            v-if="showsReferee && workbench.panzerGroupRulesOn && workbench.activeSide === 'axis'"
            class="row"
          >
            <span class="muted">3.4b 新到 SP 归属</span>
            <BaseButton
              :variant="workbench.spDumpDraft.panzerGroup === 'guderian' ? 'primary' : 'secondary'"
              size="sm"
              @click="workbench.setSpDumpDraftGroup('guderian')"
            >
              Guderian（2nd PG）
            </BaseButton>
            <BaseButton
              :variant="workbench.spDumpDraft.panzerGroup === 'hoth' ? 'primary' : 'secondary'"
              size="sm"
              @click="workbench.setSpDumpDraftGroup('hoth')"
            >
              Hoth（3rd PG）
            </BaseButton>
          </div>

          <SpPoolOverview />

          <p v-if="workbench.spDumpsOfSide.length === 0" class="muted">当前方尚无补给站。</p>
          <div v-for="dump in workbench.spDumpsOfSide" :key="dump.id" class="row">
            <BaseTag kind="info">{{ hexLabel(dump.hex) }}</BaseTag>
            <SpDumpGroupTag :dump-id="dump.id" />
            <span class="num">
              {{ dump.sp }} SP + {{ dump.t }} T
              <span v-if="!isNormalizedHoldings({ sp: dump.sp, t: dump.t })"
                >（可加总：12.1a）</span
              >
            </span>
            <label class="field">
              拆
              <UiField
                v-model="workbench.supplyInputs.spToSplit"
                class="input num"
                type="number"
                min="0"
                :max="dump.sp"
                stepper
              />
              SP
            </label>
            <BaseButton
              variant="ghost"
              size="sm"
              @click="workbench.splitSpDumpHoldings(dump.id, workbench.supplyInputs.spToSplit)"
            >
              拆分（12.1a）
            </BaseButton>
            <BaseButton variant="ghost" size="sm" @click="workbench.mergeSpDumpHoldings(dump.id)">
              加总（12.1a）
            </BaseButton>
            <BaseButton
              v-if="showsReferee"
              variant="ghost"
              size="sm"
              @click="workbench.removeSpDump(dump.id)"
            >
              移除
            </BaseButton>
          </div>
        </template>
        <template v-if="showsDumpBlow">
          <!-- ── ①b 12.11a 销毁补给站（只在移动环节；每阶段每站一次；运输点数不能以此摧毁） ── -->
          <CounterPicker
            title="要销毁的补给站"
            :items="destroyDumpItems"
            :size="32"
            @pick="destroyDumpId = $event"
            @hover="hoverDump"
          />
          <div v-if="destroyDumpId !== ''" class="row">
            <span class="num">全部 SP</span>
            <BaseButton
              variant="secondary"
              size="sm"
              title="12.11a"
              @click="workbench.destructDumpNow(destroyDumpId)"
            >
              销毁
            </BaseButton>
          </div>
        </template>
        <template v-if="showsTransportMerge">
          <!-- ── ①c-1 13.2c 合并（同格同型、两枚及以上；合计不得超单枚上限 5 点） ── -->
          <CounterPicker
            title="合并（同格同型，点两枚及以上）"
            :items="transportMergeItems"
            :size="32"
            @pick="pickTransportMerge"
            @hover="hoverUnit"
          />
          <p v-if="mergeSelectedPoints > 0" class="num">
            已选 {{ workbench.transportPointInputs.mergeIds.length }} 枚 · 合计
            {{ mergeSelectedPoints }} 点
          </p>
          <div v-if="workbench.transportPointInputs.mergeIds.length >= 2" class="row">
            <BaseButton
              variant="secondary"
              size="sm"
              title="13.2c"
              @click="workbench.mergeTransportPointsNow()"
            >
              合并
            </BaseButton>
          </div>
          <p v-if="workbench.transportPointError !== null" class="muted">
            {{ workbench.transportPointError }}
          </p>
        </template>
        <template v-if="showsTransportSplit">
          <!-- ── ①c-2 13.2c 拆分（点一枚；各份规模进来时已按 1 + (n-1) 预填） ── -->
          <CounterPicker
            title="拆分对象（点一枚）"
            :items="transportSplitItems"
            :size="32"
            @pick="pickTransportSplit"
            @hover="hoverUnit"
          />
          <div v-if="workbench.transportPointInputs.splitId !== null" class="row">
            <label class="field">
              各份规模
              <input
                v-model="workbench.transportPointInputs.splitSizesText"
                class="input"
                :placeholder="
                  workbench.transportSplitDefaultText(workbench.transportPointInputs.splitId)
                "
              />
            </label>
            <BaseButton
              variant="secondary"
              size="sm"
              title="13.2c"
              @click="workbench.splitTransportPointNow()"
            >
              拆分
            </BaseButton>
          </div>
          <p v-if="workbench.transportPointError !== null" class="muted">
            {{ workbench.transportPointError }}
          </p>
        </template>
        <template v-if="showsLoadUnload">
          <!-- ── ①d 13.2f 运输点数的装载 / 卸载 SP ── -->
          <!-- B14d：装卸对象＝**算子图阵列**（原来是纯文字下拉；已载量在 title 里） -->
          <!-- P1：会话模式只显示被点的那一枚；账本模式按格分组，点同格循环 -->
          <CounterPicker
            v-if="only !== 'loadUnload'"
            title="装卸对象（按格）"
            :items="transportLoadHexItems"
            :size="32"
            @pick="pickTransportLoad"
            @hover="hoverUnit"
          />
          <template v-if="transportLoadUnit !== null">
            <p class="num">
              {{ transportLoadUnit.name }} · 点数 {{ transportLoadUnit.noncombatTransport }} · 已载
              {{ transportLoadUnit.loadedSpT / 4 }} SP · 剩
              {{ transportLoadUnit.raw.ma - transportLoadUnit.mpSpent }} MP
            </p>
            <!-- P2：12.1b 该格补给站——地面与装载中分开，装/卸共用这一份事实 -->
            <p class="num">
              该格补给站：地面 {{ transportHexDumps.groundSp }} SP +
              {{ transportHexDumps.groundT }} T<template
                v-for="row in transportHexDumps.carried"
                :key="row.id"
              >
                ；装载中 {{ row.name }} {{ row.sp }} SP</template
              >
            </p>
            <p v-if="transportLoadNeedsGroundHint" class="muted">
              13.2f：这一格的 SP 装在运输点数上，不能直接装走——须先由它卸载成地面补给站。
            </p>
            <div v-if="transportLoadable > 0" class="row">
              <label class="field">
                装载量（最多 {{ transportLoadable }} SP，可填 0.25 的倍数 = 1 T 面额）
                <UiField
                  v-model="workbench.transportLoadInputs.loadAmount"
                  class="input num"
                  type="number"
                  min="0.25"
                  step="0.25"
                  :max="transportLoadable"
                  stepper
                />
              </label>
              <BaseButton variant="secondary" size="sm" @click="workbench.loadTransportPointNow()">
                装载 SP
              </BaseButton>
            </div>
            <div v-if="transportUnloadable > 0" class="row">
              <label class="field">
                卸载量（最多 {{ transportUnloadable }} SP，可填 0.25 的倍数 = 1 T 面额）
                <UiField
                  v-model="workbench.transportLoadInputs.unloadAmount"
                  class="input num"
                  type="number"
                  min="0.25"
                  step="0.25"
                  :max="transportUnloadable"
                  stepper
                />
              </label>
              <BaseButton
                variant="secondary"
                size="sm"
                @click="workbench.unloadTransportPointNow()"
              >
                卸载 SP
              </BaseButton>
            </div>
            <p v-if="workbench.transportLoadError !== null" class="bad">
              <BaseTag kind="danger">{{ workbench.transportLoadError.rule }}</BaseTag>
              {{ workbench.transportLoadError.reason }}
            </p>
          </template>
        </template>
        <template v-if="showsExtender">
          <div class="row">
            <span class="num">{{ workbench.convertTargetHexText || '未选格' }}</span>
            <BaseButton
              variant="secondary"
              size="sm"
              @click="workbench.beginConvertTargetHexPickNow()"
            >
              点地图选格
            </BaseButton>
          </div>
          <div class="row">
            <BaseButton
              v-for="item in CONVERT_KINDS"
              :key="item.key"
              :variant="convertKind === item.key ? 'primary' : 'secondary'"
              size="sm"
              @click="convertKind = item.key"
            >
              {{ item.label }}
            </BaseButton>
            <BaseButton
              v-if="workbench.convertTargetHexText !== ''"
              variant="secondary"
              size="sm"
              title="12.7a"
              @click="
                workbench.convertTransportToExtenderNow(workbench.convertTargetHexText, convertKind)
              "
            >
              转为延补队
            </BaseButton>
          </div>
          <CounterPicker
            title="延补队"
            :items="extenderItems"
            :size="32"
            @pick="convertExtenderId = $event"
            @hover="hoverUnit"
          />
          <div v-if="convertExtenderId !== ''" class="row">
            <BaseButton
              variant="secondary"
              size="sm"
              title="12.7d"
              @click="workbench.flipExtenderToTransport(convertExtenderId)"
            >
              翻回 5 点运输点数
            </BaseButton>
            <BaseButton
              variant="secondary"
              size="sm"
              title="9.14d"
              @click="workbench.collapseExtenderNow(convertExtenderId)"
            >
              主动崩溃
            </BaseButton>
          </div>
        </template>
        <template v-if="props.only === null || props.only === 'ledger'">
          <!-- ── ② 基础补给源声明（12.6a①②；来自专规/剧本） ── -->
          <div class="row">
            <span class="num">{{ workbench.supplySourceDraft.hexText || '未选格' }}</span>
            <BaseButton
              variant="secondary"
              size="sm"
              @click="workbench.beginSupplySourceHexPickNow()"
            >
              点地图选格
            </BaseButton>
          </div>
          <div class="row">
            <BaseButton
              v-for="item in SOURCE_KINDS"
              :key="item.key"
              :variant="workbench.supplySourceDraft.kind === item.key ? 'primary' : 'secondary'"
              size="sm"
              @click="workbench.supplySourceDraft.kind = item.key"
            >
              {{ item.label }}
            </BaseButton>
            <!-- 裁判工具：12.6a 的补给源由规则/专规给定，表上只记结论 ⇒ 对局台不铺 -->
            <BaseButton
              v-if="showsReferee"
              variant="secondary"
              size="sm"
              @click="workbench.addSupplySource()"
            >
              声明补给源
            </BaseButton>
          </div>
          <p v-for="decl in workbench.supplySourceDecls" :key="decl.id" class="num">
            <BaseTag kind="neutral">{{ hexLabel(decl.hex) }}</BaseTag>
            {{ workbench.supplySourceKindLabel(decl.kind) }}
            <BaseButton
              v-if="showsReferee"
              variant="ghost"
              size="sm"
              @click="workbench.removeSupplySource(decl.id)"
            >
              移除
            </BaseButton>
          </p>

          <!-- ── ②b 轨距账本（13.3f / 专规 1.2：谁可以用这条铁路） ── -->
          <p class="num">
            印刷轨距 <BaseTag kind="neutral">{{ workbench.printedRailGauge }}</BaseTag> ｜换轨目标
            <BaseTag kind="neutral">{{ workbench.convertedRailGauge }}</BaseTag> ｜已换轨
            <BaseTag :kind="workbench.convertedRailHexes.length > 0 ? 'success' : 'warning'">
              {{ workbench.convertedRailHexes.length }} 格
            </BaseTag>
            <template v-if="convertedPreview.length > 0">
              ｜{{ convertedPreview.join('、') }}
              <template v-if="workbench.convertedRailHexes.length > convertedPreview.length"
                >…</template
              >
            </template>
          </p>
          <!-- 裁判工具：换轨账本的"按剧本重取 / 清空"是订正入口（专规 1.2）⇒ 对局台不铺 -->
          <div v-if="showsReferee" class="row">
            <BaseButton variant="secondary" size="sm" @click="workbench.seedConvertedRailsNow()">
              按剧本初设重取换轨（专规 1.2）
            </BaseButton>
            <BaseButton variant="ghost" size="sm" @click="workbench.clearConvertedRailsNow()">
              清空换轨账本（裁判订正）
            </BaseButton>
          </div>
          <!-- B14d：铁路修理单位＝**算子图阵列**（候选只看盘面实例，库里有记录≠本局已到场） -->
          <CounterPicker
            title="铁路修理单位（13.3f）"
            hint="13.3f：转换轨距不耗 SP / MP；候选＝当前行动方盘面上已落位/已到场的 RR 单位"
            :items="railRepairItems"
            :size="32"
            @pick="gaugeUnitId = $event"
            @hover="hoverUnit"
          />
          <div v-if="gaugeUnitId !== ''" class="row">
            <span class="num">{{ workbench.railGaugeTargetHexText || '未选格' }}</span>
            <BaseButton
              variant="secondary"
              size="sm"
              @click="workbench.beginRailGaugeTargetHexPickNow(gaugeUnitId)"
            >
              点地图选格
            </BaseButton>
            <BaseButton
              v-if="workbench.railGaugeTargetHexText !== ''"
              variant="secondary"
              size="sm"
              title="13.3f"
              @click="workbench.convertRailGaugeNow(gaugeUnitId, workbench.railGaugeTargetHexText)"
            >
              转换轨距
            </BaseButton>
          </div>
          <p v-if="workbench.railRepairUnits.length === 0" class="muted">无铁路修理单位可用</p>

          <!-- ── ②c 铁路运货（13.3a / 13.3b / 13.3e） ── -->
          <hr />
          <p class="num">
            本回合已用容量：轴 {{ workbench.railCapUsedBy('axis') }}／{{
              workbench.railCapToday.axis
            }}
            ｜ 苏 {{ workbench.railCapUsedBy('soviet') }}／{{ workbench.railCapToday.soviet }}（余
            {{ workbench.railCapRemaining.axis }} /
            {{ workbench.railCapRemaining.soviet }}）｜本阶段已铁路移动
            {{ workbench.railMovedUnitIdsThisPhase.length }}
            个单位（4.7d：同一阶段只用一种运输类型）
          </p>
          <div class="row">
            <span class="field">
              卸货格：{{
                workbench.railMoveInputs.toHexText === ''
                  ? '（点货种后点地图高亮格）'
                  : workbench.railMoveInputs.toHexText
              }}
            </span>
            <BaseButton
              variant="primary"
              size="sm"
              @click="workbench.beginRailMoveHexPickNow('unit')"
            >
              铁路运货：选中的单位（13.3e）
            </BaseButton>
          </div>
          <!-- B14d：起运补给站＝**算子图阵列**（原来是纯文字下拉） -->
          <CounterPicker
            title="起运补给站（13.3a：SP 货）"
            hint="13.3a：1 点容量运 1 SP 或 1 RE、距离不限；货须从轨距正确且受本方控制的站起运"
            :items="railFromDumpItems"
            :size="32"
            @pick="workbench.railMoveInputs.fromDumpId = $event"
            @hover="hoverDump"
          />
          <div class="row">
            <label class="field">
              SP 货量
              <UiField
                v-model="workbench.railMoveInputs.spAmount"
                class="input num"
                type="number"
                min="1"
                stepper
              />
            </label>
            <BaseButton
              variant="secondary"
              size="sm"
              @click="workbench.beginRailMoveHexPickNow('sp')"
            >
              铁路运货：SP（13.3a）
            </BaseButton>
            <!-- B39 / B-3：13.3a「每个铁路运量点数可以运输一个 SP **或 RE**」⇒ 运输点数本身也能作货物 -->
            <BaseButton
              variant="secondary"
              size="sm"
              @click="workbench.beginRailMoveHexPickNow('transportPoint')"
            >
              铁路运货：选中的运输点数（13.3a / 4.7）
            </BaseButton>
          </div>
          <p v-if="workbench.lastRailMove !== null" class="ok">
            <BaseTag kind="success">{{ workbench.lastRailMove.rule }}</BaseTag>
            {{ workbench.lastRailMove.detail }}｜容量费 {{ workbench.lastRailMove.cost }} 点｜路径
            {{ workbench.lastRailMove.path.map((hex) => hexLabel(hex)).join(' → ') }}
          </p>
          <p v-if="workbench.railMoveError !== null" class="bad">
            <BaseTag kind="danger">{{ workbench.railMoveError.rule }}</BaseTag>
            {{ workbench.railMoveError.reason }}
          </p>

          <!-- ── ②c D 段补给阶段总计划（12.1–12.2；顺序由 12.10e-A 定死） ── -->
          <div class="row">
            <BaseButton variant="primary" size="sm" @click="workbench.planSupplyPhaseNow()">
              载入 D 段总计划
            </BaseButton>
            <BaseButton variant="ghost" size="sm" @click="workbench.clearSupplyPhasePlan()">
              清空计划（改输入后重载）
            </BaseButton>
          </div>
          <template v-if="workbench.supplyPhasePlan !== null">
            <p class="num">
              恢复：{{ workbench.supplyPhasePlan.internalStocks.recoveries.length }} 个单位／消耗
              {{ workbench.supplyPhasePlan.internalStocks.spentT }} T
              <template v-if="workbench.supplyPhasePlan.internalStocks.wastedT > 0">
                （其中 {{ workbench.supplyPhasePlan.internalStocks.wastedT }} T 按 12.10e-C 浪费）
              </template>
              ｜剩余 {{ workbench.supplyPhasePlan.remainingT }} T｜断补 置
              {{ workbench.traceSettlement?.marked ?? 0 }} / 除
              {{ workbench.traceSettlement?.cleared ?? 0 }}｜需掷损耗
              {{ workbench.supplyPhasePlan.attritionDuty.length }} 格
            </p>
            <!-- 12.6a-d：逐单位判定（0 断补时也要能翻开核对"全部通过"） -->
            <p class="num" data-testid="supply-assessment-counts">
              逐单位判定：共 {{ supplyAssessmentCounts.total }} 个单位——有补给
              {{ supplyAssessmentCounts.inSupply }}｜可吃图上补给
              {{ supplyAssessmentCounts.canEat }}｜断补 {{ supplyAssessmentCounts.out }}｜不需判定
              {{ supplyAssessmentCounts.notRequired }}
            </p>
            <details class="extra" data-testid="supply-assessment-detail">
              <summary class="extra__head num">
                逐单位明细（{{ supplyAssessmentCounts.total }} 枚）
              </summary>
              <div
                v-for="row in supplyAssessmentRows"
                :key="row.unitId"
                class="assessment-row"
                :data-testid="`supply-assessment:${row.unitId}`"
              >
                <span class="num">{{ row.name }} @ {{ row.hexText }}</span>
                <BaseTag
                  :kind="
                    row.status === 'inSupply'
                      ? 'success'
                      : row.status === 'outOfSupply'
                        ? 'danger'
                        : row.status === 'canEatOffTheMap'
                          ? 'warning'
                          : 'neutral'
                  "
                >
                  {{ row.statusLabel }}
                </BaseTag>
                <span class="muted num">{{ row.rule }}｜RE {{ row.re }}</span>
                <span class="num">断补处置：{{ assessmentHandling(row) }}</span>
              </div>
            </details>
            <div class="row">
              <BaseButton
                variant="secondary"
                size="sm"
                @click="workbench.applySupplyPhaseRecoveryNow()"
              >
                落盘：部队储备强制恢复（12.10e）
              </BaseButton>
              <BaseButton
                variant="secondary"
                size="sm"
                @click="workbench.applySupplyPhaseFeedingNow()"
              >
                落盘：喂食 + 断补标记（12.6c / 12.6d）
              </BaseButton>
            </div>
            <p class="muted">
              落盘次序照 12.10e-A：先恢复、再喂食；喂食只作用于勾了"自愿吃图上补给"的单位 （12.6c
              游戏说明：永不强迫）。
            </p>
            <p v-if="workbench.forageOptions.length > 0" class="num">
              <BaseTag kind="warning">21.10 Forage 可用</BaseTag>
              {{ workbench.forageOptions.map((item) => hexLabel(item.hex)).join('、') }}
              —— 这些断补 HQ
              可花掉一枚补给缓存，为其投递距离内的所有战斗单位提供追溯补给（入口在补给阶段面板，与
              12.6c 二选一）。
            </p>

            <!-- ── ⑤ 12.8b 损耗：断补堆叠逐格掷骰 + 分摊 ── -->
            <template v-if="workbench.supplyPhasePlan.attritionDuty.length > 0">
              <div
                v-for="duty in workbench.supplyPhasePlan.attritionDuty"
                :key="dutyKey(duty)"
                class="block"
              >
                <p class="num">
                  <BaseTag kind="neutral">{{ dutyKey(duty) }}</BaseTag>
                  最高 AR {{ duty.bestAr }}｜断补 {{ duty.oosSteps }} 军力｜
                  <template v-if="workbench.attritionResults[dutyKey(duty)] !== undefined">
                    掷 {{ workbench.attritionResults[dutyKey(duty)]!.die }}
                    <template v-if="workbench.attritionResults[dutyKey(duty)]!.drm > 0">
                      +{{ workbench.attritionResults[dutyKey(duty)]!.drm }}
                    </template>
                    = {{ workbench.attritionResults[dutyKey(duty)]!.modifiedDice }} ⇒
                    <BaseTag kind="warning">{{
                      workbench.attritionResults[dutyKey(duty)]!.raw
                    }}</BaseTag>
                  </template>
                  <template v-else>（未掷骰）</template>
                </p>
                <div class="row">
                  <!-- B28：骰面自动（不再让玩家填"2 骰之和"） -->
                  <BaseButton
                    variant="secondary"
                    size="sm"
                    @click="workbench.rollAttritionNow(dutyKey(duty))"
                  >
                    掷损耗骰（12.8b）
                  </BaseButton>
                </div>
                <template v-if="workbench.attritionNeedsAllocation(dutyKey(duty))">
                  <div v-for="unitId in duty.unitIds" :key="unitId" class="row">
                    <label class="field">
                      {{ workbench.unitNameOf(unitId) }} 分摊军力
                      <UiField
                        :model-value="
                          workbench.attritionInputs[dutyKey(duty)]?.allocation[unitId] ?? 0
                        "
                        class="input num"
                        type="number"
                        min="0"
                        stepper
                        @update:model-value="
                          workbench.setAttritionAllocation(dutyKey(duty), unitId, Number($event))
                        "
                      />
                    </label>
                  </div>
                  <BaseButton
                    variant="primary"
                    size="sm"
                    @click="workbench.applyAttritionNow(dutyKey(duty))"
                  >
                    落盘分摊
                  </BaseButton>
                </template>
              </div>
            </template>
            <p v-else class="muted">—</p>
          </template>
          <p v-if="workbench.supplyPhaseError !== null" class="bad">
            <BaseTag kind="danger">{{ workbench.supplyPhaseError.rule }}</BaseTag>
            {{ workbench.supplyPhaseError.reason }}
          </p>

          <!-- ── ③ 选定受补给单位 ── -->
          <div class="muted">
            受补给单位：
            <RuleTip rule="12.6 / 12.8">
              只对战斗单位要求追溯补给。一次判完全场：断补的单位战斗值减半、不投射控制区；
              突围在移动面板的「可尝试突围的单位」发起（只在突围环节）。
            </RuleTip>
          </div>
          <div class="row">
            <BaseButton variant="primary" size="sm" @click="workbench.evaluateTraceSupplyNow()">
              全场判定追溯补给
            </BaseButton>
          </div>
          <!-- B14d：受补给单位＝**算子图阵列**（原来是一排"名字（RE，格号）✓"的文字按钮） -->
          <CounterPicker
            :title="UI_COPY.pickOne"
            hint="点一枚即对它逐个检查（RE 与格号在悬停提示里）"
            :items="checkUnitItems"
            :size="40"
            @pick="workbench.beginSupplyCheckNow($event)"
            @hover="hoverUnit"
          />

          <!-- ── 步骤清单（12.6 → 12.3 → 12.6c/d） ── -->
        </template>
      </template>
      <!-- ══ 逐单位检查链（12.6 判定 → 12.3 选来源/拖取 → 12.6c/d 断补处置）══
           B15e：这一段进**地图会话框**（点"受补给单位"里的一枚即开） -->
      <template v-if="showsCheck">
        <!-- U1-b：步骤清单是进度（非待决），会话框里不再并列显示 -->
        <SessionStep item="supply:assess">
          <p class="muted">正在判定这枚单位的补给范围与分支…</p>
        </SessionStep>

        <!-- ── ④ 判定结论与来源清单（追溯与投递可视化） ── -->
        <template v-if="summary !== null">
          <p class="num">
            <BaseTag :kind="summary.status === 'inSupply' ? 'success' : 'warning'">
              {{ workbench.supplyStatusLabel(summary.status) }}
            </BaseTag>
            单位 {{ hexLabel(summary.unitHex) }}｜来源 {{ summary.sourceCount }} 条
            <template v-if="summary.canEatOffTheMap">
              ｜吃图上补给需 {{ summary.eatingCostT }} T（12.6c）
            </template>
          </p>
          <!-- 12.6 提示：实时线与标记不一致时才出现（只做文字，不写标记） -->
          <p v-if="supplyLineHint !== null" class="muted">{{ supplyLineHint }}</p>

          <SessionStep item="supply:selectSource">
            <RuleNote
              title="选来源：12.3a 直接拖取（5 MP 内或相邻）/ 12.3b 指挥部投递（印值投递距离内）"
              rule="12.3a / 12.3b"
            />
            <!-- ⑦ 12.3：地图是主入口（点高亮的来源格即选定，再点取消）；同格并列在此点选 -->
            <CounterPicker
              title="来源（图上点格，或在此选）"
              hint="同格并列时在此点选"
              :items="sourceItems"
              :size="40"
              @pick="workbench.chooseSupplySourceNow(Number($event))"
              @hover="hoverSource"
            />
          </SessionStep>

          <!-- ── ⑤ 拖取 / 投递选择（12.3） ── -->
          <SessionStep item="supply:pickup">
            <p class="num">
              已选来源：{{
                summary.chosenSource === null
                  ? '—'
                  : workbench.supplySourceLabel(summary.chosenSource)
              }}
            </p>
            <!-- B14d：付款补给站＝**算子图阵列**（原来是"（自动）"打头的纯文字下拉；点同一座即回到自动） -->
            <CounterPicker
              v-if="workbench.supplyPayDumpCandidates.length > 0"
              :title="UI_COPY.paySource"
              hint="点同一座站即回到「自动」"
              :items="payDumpItems"
              :size="32"
              @pick="workbench.toggleSupplyPayDump($event)"
              @hover="hoverDump"
            />
            <RuleTip rule="12.3b-A">
              投递只能送需要立即使用的补给（本作把「立即使用」做成结构性恒真，不再给可取消的勾选）。
            </RuleTip>
            <div class="row">
              <div class="field">
                <span>用途</span>
                <span class="row">
                  <BaseButton
                    v-for="item in PURPOSES"
                    :key="item.key"
                    :variant="workbench.supplyInputs.purpose === item.key ? 'primary' : 'secondary'"
                    size="sm"
                    @click="workbench.supplyInputs.purpose = item.key"
                  >
                    {{ item.label }}
                  </BaseButton>
                </span>
              </div>
              <!--
                ★ 批 B 切片 2（裁定⑤「获取即付款」）：**T 数由用途的费率算**，只有"数量即内容"的
                  用途（12.10 补充部队储备 / 13.8 建造）才给手填框 —— 12.4/12.5 的费率是死的，
                  自由填 T 数等于允许少付（修前扣 1T 也能把一辆坦克"加油"）。
              -->
              <label v-if="pickupRequirement !== null && pickupRequirement.manual" class="field">
                拖取/投递 T 数
                <UiField
                  v-model="workbench.supplyInputs.amountT"
                  class="input num"
                  type="number"
                  min="1"
                  stepper
                />
              </label>
              <div v-else-if="pickupRequirement !== null" class="num">
                应付 <b>{{ pickupRequirement.t }} T</b>
                <RuleTip :rule="pickupRequirement.rule">{{ pickupRequirement.detail }}</RuleTip>
              </div>
            </div>
            <div class="row">
              <BaseButton variant="primary" size="sm" @click="workbench.confirmSupplyPickupNow()">
                提交补给
              </BaseButton>
            </div>
          </SessionStep>

          <!-- ── ⑥ 断补处置（12.6c 吃图上补给 / 12.6d 接受断补） ── -->
          <SessionStep item="supply:resolveOos">
            <RuleNote title="无追溯补给" rule="12.6a">
              <p class="muted">
                可选吃图上补给（12.6c：每 1T 覆盖最多 2RE，小数向上取整）或接受断补标记（12.6d，
                随后按 12.8 掷损耗骰）。12.6c 明言永不强迫吃图上补给。
              </p>
            </RuleNote>
            <div class="row">
              <label class="field">
                <input
                  v-model="workbench.supplyInputs.oosAction"
                  type="radio"
                  value="eatOffTheMap"
                />
                吃图上补给（需 {{ summary.eatingCostT }} T）
              </label>
              <label class="field">
                <input
                  v-model="workbench.supplyInputs.oosAction"
                  type="radio"
                  value="acceptOutOfSupply"
                />
                接受断补
              </label>
            </div>
            <p v-if="workbench.supplyOosPayDump !== null" class="muted num">
              付款补给站：{{ hexLabel(workbench.supplyOosPayDump.hex) }}（{{
                workbench.supplyOosPayDump.sp
              }}
              SP + {{ workbench.supplyOosPayDump.t }} T）
            </p>
            <div class="row">
              <BaseButton variant="primary" size="sm" @click="workbench.confirmOosResolutionNow()">
                确认断补处置
              </BaseButton>
            </div>
          </SessionStep>

          <!-- ── 结果摘要（U1-b：回执，折叠备查）── -->
          <details v-if="summary.pickup !== null || summary.oos !== null" class="extra">
            <summary class="extra__head num">补给回执（只读）</summary>
            <p v-if="summary.pickup !== null" class="ok">
              <BaseTag kind="success">{{ summary.pickup.rule }}</BaseTag>
              {{ summary.pickup.detail }}
            </p>
            <!-- P5：结构化的「付款后余额」（引擎给 `sourceAfter`，不靠 detail 文本解析） -->
            <p v-if="summary.pickup !== null" class="num">
              付款后余额：{{ summary.pickup.sourceAfter.sp }} SP +
              {{ summary.pickup.sourceAfter.t }} T
            </p>
            <p v-if="summary.oos !== null" class="num">
              <BaseTag :kind="summary.oos.markedOutOfSupply ? 'warning' : 'success'">
                {{ summary.oos.rule }}
              </BaseTag>
              {{ summary.oos.detail }}
            </p>
            <p v-if="summary.oos !== null" class="num">
              付款后余额：{{ summary.oos.holdingsAfter.sp }} SP +
              {{ summary.oos.holdingsAfter.t }} T
            </p>
          </details>
        </template>

        <p v-if="workbench.supplyError !== null" class="warn">
          <BaseTag kind="danger">{{ workbench.supplyError.rule }}</BaseTag>
          {{ workbench.supplyError.reason }}
        </p>

        <div class="row">
          <BaseButton variant="secondary" size="sm" @click="workbench.cancelSupply()">
            放弃本次补给检查
          </BaseButton>
        </div>
      </template>
    </template>
  </BasePanel>
</template>

<style scoped>
/* U1-b：非待决信息折叠区（回执 / 进度） */
.extra {
  margin: var(--space-2) 0;
}

.extra__head {
  margin-bottom: var(--space-1);
  color: var(--color-muted);
  font-size: var(--text-sm);
  cursor: pointer;
}

/* 12.6a-d：逐单位判定明细的一行 */
.assessment-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  padding: 2px 0;
  border-bottom: 1px solid var(--color-rule);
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
  width: 78px;
  padding: 3px var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
}

.select {
  padding: 3px var(--space-2);
  font-size: var(--text-xs);
}

.num {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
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
</style>
