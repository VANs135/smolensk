<script setup lang="ts">
import { computed } from 'vue'

import { BaseButton, BasePanel, BaseTag, RuleTip } from '@/components/base'
import { DerivationSteps, SessionStep } from '@/components/session'
import StackUnitRows from './StackUnitRows.vue'
import { groupUnitsByHex, type StackRowUnitView, type StackRowView } from './unit-stack-rows'
import {
  counterImageUrlOf,
  hexLabel,
  useMapViewStore,
  useOnlineStore,
  useWorkbenchStore,
  type ConsoleUnit,
} from '@/stores'

/**
 * 战斗面板（C6：OCS 9.0 章）
 *
 * 只走 9.2 九步结算（`engine/rules/combat-interaction.ts` 的状态机）：
 * 战斗补给（9.5/12.4）→ 行动值（9.6）→ 逐堆叠地形（9.4b/9.4c）→ 奇袭（9.8）→ 战斗骰（9.9）→
 * 强制损失（9.11）→ 选项（9.10）→ 撤退（9.12）→ 战后推进与进击（9.12g/9.13）。
 *
 * 分层纪律（CODE_SPEC）：本组件**不做任何规则计算** —— 步骤清单、战果、损失分配、合法性
 * 全部来自 store 对引擎的调用结果；这里只画图、收点击、把输入写进 `combatInputs`。
 */

const workbench = useWorkbenchStore()

/**
 * ★ 批 C 切片 1（方案 §3 批 C 步骤 2 的后半）：**逐步复核**的手动入口只在**验证页**渲染
 *
 * 正式对局台不传（默认 false）⇒ 「只确认地形」「掷奇袭骰」「掷战斗骰」这些**重复入口**不出现：
 * 九步里的骰子与查表由「确认地形 ⇒ 自动结算到战果」连跑（B30 已实现），摆着另一条手动路只会让人
 * 以为是两种玩法。★ 玩家步骤（宣布 AR → 宣布地形）**一个都不合并**（用户 2026-09-17 二次确认）。
 * 验证页（`WorkbenchView`）传 `stepwise` ⇒ 原样保留，供逐步核对与复现。
 */
const props = withDefaults(defineProps<{ stepwise?: boolean }>(), { stepwise: false })

/** 战斗交互状态机（null＝未开始） */
const state = computed(() => workbench.combatState)
/**
 * P5：9.2 战斗会话**不能放弃**的原因（store 唯一判据，与 `cancelCombat` 同源；界面只读）
 */
const cancelBlocker = computed(() => workbench.combatCancelBlocker())

/** 角色名 */
function roleName(role: string): string {
  return role === 'attacker' ? '攻方' : '守方'
}

/**
 * 12.4：某方已声明的战斗补给来源（没声明＝null）
 *
 * 声明由地图点击（`pickCombatSupplyDump`）写入；原文未要求同源，故可点选多座，
 * 各单位落盘时各自取自己拖得到的那一座。这里只**显示**并给「清除」按钮。
 */
function declaredDumpOf(side: 'attacker' | 'defender'): string | null {
  const single = workbench.combatSupplyDumpIds[side]
  const picks = workbench.combatSupplyDumpPicks[side]
  const ids = picks.length > 0 ? picks : single === null ? [] : [single]
  if (ids.length === 0) return null
  const entry = workbench.combatSupplyDumps.find((item) => item.side === side)
  const labels = ids.map((id) => {
    const dump = entry?.dumps.find((item) => item.id === id)
    return dump === undefined ? id : `${hexLabel(dump.hex)}（${dump.sp} SP / ${dump.t} T）`
  })
  return labels.join(' + ')
}

/* ── 9.4c：守方防御堆叠的地形（逐攻方堆叠的 9.4b 在左侧「进攻堆叠」栏） ── */

/** 9.4c：守方地形未点选时按候选第一项显示为"已选"（引擎落盘时同样取默认） */
function isDefenderTerrain(name: string): boolean {
  const chosen = workbench.combatInputs.defenderTerrain
  return chosen === '' ? workbench.combatDefenderTerrainOptions[0] === name : chosen === name
}

/** 9.12g：可推进的单位（不可推进的只报数，不摆灰按钮） */
const advanceSelectable = computed(() =>
  workbench.combatAdvanceChoices.filter((choice) => choice.disabledReason === null),
)
const advanceBlockedCount = computed(
  () => workbench.combatAdvanceChoices.filter((choice) => choice.disabledReason !== null).length,
)
/** 9.12g 有选中且防御格已空 ⇒ 推进；否则就是按 9.13 结束（不推进） */
const advanceButtonLabel = computed(() =>
  workbench.combatDefendingHexCleared && workbench.combatInputs.advanceUnitIds.length > 0
    ? '推进并结束'
    : '结束战斗（不推进）',
)
/** 9.12g：推进的目标格（地图上那格；没算出来时退回文字） */
const advanceHexLabel = computed(() => {
  const hex = workbench.combatAdvanceHex
  return hex === null ? '防御格' : `${String(hex.col)}.${String(hex.row)}`
})

/** 9.12e：撤退堆叠的额外损失由谁承受（候选＝撤退中的 DG 单位，与引擎确认同源） */
const extraLossPreview = computed(() => workbench.combatExtraLossPreview)
/**
 * 9.12e：额外损失的承受者必须由**拥有者玩家**选（原文「由拥有者玩家从撤退中的 DG 单位中
 * 选择单位承受损失」）⇒ 每个堆叠都选了才允许确认撤退，不再由代码退到候选第一枚。
 */
const extraLossReady = computed(() => {
  const preview = extraLossPreview.value
  return preview === null || preview.groups.every((group) => group.picked)
})
/** 9.12d 跟随单位候选 */
const tagalongCandidates = computed(() => workbench.combatTagalongCandidates)

/** 9.12：按当前撤退格数将被消灭的单位（只报名字；解释进 `?`） */
const retreatWipeLabels = computed(() =>
  workbench.combatOptionRetreatWarning.map((item) => item.label).join('、'),
)

/**
 * 9.12g 战后推进：**入口在地图上**（用户 2026-11-23）——
 * · 点攻击格里的**某一枚**算子 ⇒ 存/退这一枚（9.12g-D「由拥有者选择哪些攻击单位推进」）；
 * · 点防御格 ⇒ 一键全选可推进者（快捷方式）。
 * 本面板只显示"选了几枚 / 可推几枚"与确认按钮，不再摆逐单位名字按钮。
 */

/** 9.11a 拥有者决定损失：主导席整方提交本场战斗的全部强制损失。 */
function confirmLosses(): void {
  workbench.confirmCombatLosses()
}

/* ── 9.12 撤退：落点由**在地图上点格**选定（用户口径 2026-09-16） ──
 *
 * 修前这里是逐单位一个 `列.行,列.行` 文本框 —— 玩家得手抄坐标，而且和地图上的三色高亮
 * （`overlay.retreat` 的 safe / zoc / doomed）各说一套。现在：
 *   候选格由引擎 `planRetreatDestinations`（9.12）给出 → 地图铺出可撤退格 →
 *   **点格即选定**（`map-view.onHexClick` → `setRetreatDestinationNow`）。
 * 故本面板只负责「现在给谁选」和「确认」，不再收坐标；落盘格式仍是 `combatInputs.retreatPaths`
 * 的文本（9.12 的既有契约不变，只是改由点格写入）。
 */

const mapView = useMapViewStore()
const online = useOnlineStore()

/*
 * 2026-11-18 用户实盘返修（战斗支付串方）：面板上的「攻方补给 / 守方补给」控件只能给
 * **该方自己**。视角方归谁由 `mapView.viewerCombatRoles` 统一判（solo 双方、PVE 只玩家方、
 * PVP 只当前视角方）；验证页 `stepwise` 保留全量，供裁判逐步核对。
 */
function canActCombatRole(role: 'attacker' | 'defender'): boolean {
  if (props.stepwise) return true
  if (online.active) return online.canWrite && mapView.canActCombatRole(role)
  return mapView.canActCombatRole(role)
}
const canActAnyCombatRole = computed(() => props.stepwise || mapView.viewerCombatRoles.length > 0)
/** 当前结算方是否归视角方（9.10b 攻先守后；验证页保留全量） */
const canActResolver = computed(() => {
  if (props.stepwise) return true
  if (online.active) return online.canWrite && mapView.canActResolver
  return mapView.canActResolver
})

/** 正在选落点的一方（与地图高亮**同一份**计划；修前面板读的是"永远先攻方"的那份） */
const retreatPlan = computed(() => mapView.retreatSidePlan)
/** 正在选落点的那一枚（点行即切换；地图点格后自动跳到下一枚未选的） */
const retreatUnit = computed(() => mapView.retreatUnit)
/** 撤退名单：整方一起选，由主导席统一提交。 */
const retreatRows = computed(() => retreatPlan.value?.units ?? [])
/** 撤退落点是否可改：由当前视角方判定，主导席整方一次选齐。 */
const canEditRetreatPlan = computed(() => {
  const plan = retreatPlan.value
  if (props.stepwise) return true
  if (plan === null || !canActCombatRole(plan.side)) return false
  return true
})

/**
 * 9.12（用户 2026-12-12）：已选落点的**最优结果**（沿最优路径逐格结算，与确认撤退同源）
 *
 * 文字口径：绕开 ZOC / 进 ZOC·DG（9.12e）/ 堆叠再损 1 点 / 被消灭。
 */
function retreatOutcomeLabel(row: (typeof retreatRows.value)[number]): string {
  const chosen = row.chosen
  if (chosen === null) return ''
  const destination = row.destinations.find(
    (item) => item.hex.col === chosen.col && item.hex.row === chosen.row,
  )
  if (destination === undefined) return ''
  const { outcome } = destination
  if (outcome.destroyed) return '结果：被消灭'
  const parts: string[] = []
  if (outcome.zocEntries > 0) parts.push('进 ZOC·DG')
  if (outcome.extraLoss > 0) parts.push('堆叠再损 1 点')
  if (parts.length === 0) parts.push('绕开 ZOC')
  return `结果：${parts.join(' · ')}`
}

function pickRetreatUnit(unitId: string): void {
  if (!canEditRetreatPlan.value) return
  mapView.setRetreatUnit(unitId)
}

/**
 * 20.0a：战斗结算窗内右键一枚 ⇒ 该单位自己的菜单
 *
 * 左键仍是正常的损失选择 / 撤退对象选择；右键只开菜单，菜单里的「创建拆分单位」
 * 由 `map-view` 按 `canCreateBreakdownNow` 决定是否出现（时机窗口由 store 开）。
 */
function openUnitContext(unitId: string, event: MouseEvent): void {
  if (unitId === '') return
  const unit = workbench.units.find((item) => item.instanceId === unitId)
  if (unit === undefined) return
  mapView.openUnitContext(
    unit.hex,
    unitId,
    { x: event.clientX, y: event.clientY },
    { fromStackWindow: true },
  )
}

/*
 * 9.12g 推进候选勾选：**入口是地图推进格**（点它即按规则预选），勾选动作在 store
 * （`workbench.toggleAdvanceUnit`），本面板只读 `combatAdvanceChoices` 展示并允许改选。
 */

/**
 * 当前结算方在 CRT 原文里的记号（如守方段 `Do1`）——
 * ★ 用户 2026-11-10：结算窗头部直接写 CRT 原文（`守方结算 · Do1`），不加箭头、不另造译名。
 */
const resolverNotation = computed(() => {
  const summary = workbench.combatSummary
  const current = state.value
  if (summary === null || current === null) return ''
  return current.resolution.stage.startsWith('attacker')
    ? summary.attacker.notation
    : summary.defender.notation
})

/**
 * 批 C（9.10b 攻先守后）：守方进入战果步时，攻方**已经结算**的损失与选项。
 *
 * 只在当前轮到守方、且攻方确有结算记录时给；攻方尚未结算时返回 null（这一段不出现，不置灰）。
 */
const settledAttacker = computed(() => {
  const current = state.value
  if (current === null) return null
  if (current.resolution.stage.startsWith('attacker')) return null
  const attacker = current.resolution.attacker
  if (attacker.option === undefined && attacker.forcedLosses === undefined) return null
  const lossRows = [
    ...(attacker.forcedLosses ?? []).map((item) => ({
      unitId: item.unitId,
      steps: item.steps,
      source: '强制' as const,
    })),
    ...(attacker.optionLossAllocation ?? []).map((item) => ({
      unitId: item.unitId,
      steps: item.steps,
      source: '选项' as const,
    })),
  ].filter((item) => item.steps > 0)
  const attackerIds = new Set(current.composition.attackerIds)
  return {
    lostSteps:
      (attacker.forcedLosses ?? []).reduce((sum, item) => sum + item.steps, 0) +
      (attacker.option?.lossPoints ?? 0),
    retreatHexes: attacker.option?.retreatHexes ?? 0,
    ignored: attacker.optionIgnored === true,
    lossRows: lossRows.map((item) => ({
      name: unitOf(item.unitId)?.name ?? item.unitId,
      steps: item.steps,
      source: item.source,
    })),
    retreatRows: current.retreats
      .filter((item) => attackerIds.has(item.unitId))
      .map((item) => ({
        name: unitOf(item.unitId)?.name ?? item.unitId,
        hex: item.hex === null ? '被消灭' : hexLabel(item.hex),
        destroyed: item.destroyed,
      })),
  }
})

/** 供模板用：参战攻方（9.5b 减员时以勾选状态为准） */
const attackerList = computed<ConsoleUnit[]>(() => workbench.combatAttackers)

/* ─────────────────── 算子图阵列（B14c；用户口径⑪） ───────────────────
 *
 * 「把当前可选的**算子图片**紧凑排出来；算子上信息已经够了，除了环节提示这种外不需要显示额外的文字」。
 * 故本面板四处「选算子」的位置改用按格分行的 `StackUnitRows`：数字与名称只进 `title`（悬停可见），
 * 屏幕上只有算子图 + 金框（选中）。**本组件不做任何规则判断**：候选与灰显原因都由 store 给。
 */

/** 悬停某一枚 ⇒ 同步地图高亮它所在的格 */
function hoverUnit(id: string | null): void {
  const unit = id === null ? null : (workbench.units.find((item) => item.instanceId === id) ?? null)
  workbench.setHoverHex(unit?.hex ?? null)
}

/** 单位实例 id → 算子（AR 候选只有 id 与文字标签，取图与悬停要的是实例本身） */
function unitOf(id: string): ConsoleUnit | null {
  return workbench.units.find((item) => item.instanceId === id) ?? null
}

/** 9.5（热座）：攻方先确认、守方后确认；两方都确认后才出现共用出口 */
const bothSupplyConfirmed = computed(
  () =>
    workbench.combatInputs.supplyConfirmed.attacker &&
    workbench.combatInputs.supplyConfirmed.defender,
)

/**
 * 把「单位 id + 选中/压暗」的扁平静态列表转成按格分行的阵列（多堆叠也一行一叠）
 *
 * `note` 只覆盖 title 前缀；step 与算子图统一从盘面单位取，避免每个调用点各拼一遍。
 */
function stackRowsOf(
  entries: readonly { id: string; selected: boolean; dimmed?: boolean; note?: string }[],
): readonly StackRowView[] {
  const units = entries.flatMap((entry) => {
    const unit = unitOf(entry.id)
    if (unit === null) return []
    const stepText = `step ${unit.steps}/${unit.printedSteps}`
    return [
      {
        id: unit.instanceId,
        hex: unit.hex,
        name: unit.name,
        imageUrl: counterImageUrlOf(unit),
        steps: unit.steps,
        stepsMax: unit.printedSteps,
        selected: entry.selected,
        dimmed: entry.dimmed,
        disabled: false,
        title: `${entry.note ?? unit.name}｜${stepText}`,
      },
    ]
  })
  return groupUnitsByHex(units, hexLabel)
}

/** 9.5b：参战攻方回执也按堆叠分行；只读（退/入参战走地图入口） */
const supplyAttackerRows = computed<readonly StackRowView[]>(() =>
  stackRowsOf(
    attackerList.value.map((unit) => ({
      id: unit.instanceId,
      selected: workbench.combatAttackerIds.includes(unit.instanceId),
      dimmed: !workbench.combatAttackerIds.includes(unit.instanceId),
      note: `${unit.name}（军力 ${unit.steps} ⇒ 需 ${unit.steps} T）`,
    })),
  ),
)

/** 9.6：AR 候选也按堆叠分行（多堆叠时一眼看出候选来自哪一叠） */
const attackerArRows = computed<readonly StackRowView[]>(() =>
  stackRowsOf(
    workbench.combatAttackerArOptions.map((option) => ({
      id: option.id,
      selected: workbench.combatInputs.attackerArUnitId === option.id,
      note: option.label,
    })),
  ),
)

const defenderArRows = computed<readonly StackRowView[]>(() =>
  stackRowsOf(
    workbench.combatDefenderArChoices.map((option) => ({
      id: option.id,
      selected: workbench.combatInputs.defenderArUnitId === option.id,
      note: option.label,
    })),
  ),
)

/**
 * 9.11c：选项损失按堆叠分行，**全部参战单位都列出**（血条画到印值军力）；
 * 本轮不能记损的压暗（只能给累计损失最少且仍有军力的单位），分完则全部压暗。
 */
const optionLossRows = computed<readonly StackRowView[]>(() => {
  const targets = workbench.combatOptionLossTargets
  if (targets.length === 0) return []
  const canAssign = workbench.optionDraftRemaining > 0
  const units: StackRowUnitView[] = targets.map((target) => {
    const legal = canAssign && workbench.canTakeOptionLossPoint(target.id)
    const taken = workbench.combatInputs.optionLossAllocation[target.id] ?? 0
    const unit = unitOf(target.id)
    const stepText = `step ${target.steps}/${target.printedSteps}${taken > 0 ? `（本轮已记 ${taken}）` : ''}`
    const action = legal
      ? '点一下＝记 1 点损失'
      : canAssign
        ? '9.11c：本轮只能给累计损失最少且仍有军力的单位'
        : '选项点数已分完'
    return {
      id: target.id,
      hex: target.hex,
      name: target.name,
      imageUrl: unit === null ? null : counterImageUrlOf(unit),
      steps: target.steps,
      stepsMax: target.printedSteps,
      taken,
      selected: taken > 0,
      dimmed: !legal,
      disabled: !legal,
      disabledReason: legal ? null : action,
      title: `${target.name}｜${stepText}｜${action}`,
    }
  })
  return groupUnitsByHex(units, hexLabel).map((group) => ({
    key: group.key,
    label: group.label,
    hex: group.hex,
    units: group.units,
  }))
})
/**
 * 专规 2.3b：NKVD 担任守方 AR 时，守方全部选项点必须吃成损失（不得撤退，也不得忽略）。
 * 这时不再让玩家点血条（点多少都会被引擎按全损 canonical 覆盖），只显示只读回执。
 */
const nkvdOptionsForced = computed(
  () => state.value?.resolution.stage === 'defenderOptions' && workbench.combatNkvdForcedLosses,
)
const nkvdOptionLossRows = computed<readonly StackRowView[]>(() => {
  if (!nkvdOptionsForced.value) return []
  const allocation = workbench.combatCanonicalLosses
  const views = workbench.combatDefenderViews
  if (views.length === 0) return []
  const units: StackRowUnitView[] = views.map((view) => {
    const unit = unitOf(view.id)
    const name = unit?.name ?? view.id
    const taken = allocation.find((item) => item.unitId === view.id)?.steps ?? 0
    return {
      id: view.id,
      hex: view.hex,
      name,
      imageUrl: unit === null ? null : counterImageUrlOf(unit),
      steps: view.steps,
      stepsMax: view.printedSteps,
      taken,
      selected: false,
      dimmed: false,
      disabled: false,
      title: `${name}｜step ${view.steps}/${view.printedSteps}｜2.3b 强制损失 ${
        taken > 0 ? `−${taken}` : '0'
      }`,
    }
  })
  return groupUnitsByHex(units, hexLabel)
})
/**
 * 9.11：强制损失也按堆叠分行（行内算子下的血条画出本次分配的紅格），
 * 与选项损失窗同一阵列；玩家改派「多受的那一点」时行内红格随 `combatLossAllocationNow` 重画。
 */
const forcedLossRows = computed<readonly StackRowView[]>(() => {
  const current = state.value
  if (current === null) return []
  const stage = current.resolution.stage
  const side =
    stage === 'attackerLosses' ? 'attacker' : stage === 'defenderLosses' ? 'defender' : null
  if (side === null) return []
  const allocation = workbench.combatLossAllocationNow() ?? workbench.combatCanonicalLosses
  const views = side === 'attacker' ? workbench.combatAttackerViews : workbench.combatDefenderViews
  if (views.length === 0) return []
  const units: StackRowUnitView[] = views.map((view) => {
    const unit = unitOf(view.id)
    const name = unit?.name ?? view.id
    const taken = allocation.find((item) => item.unitId === view.id)?.steps ?? 0
    return {
      id: view.id,
      hex: view.hex,
      name,
      imageUrl: unit === null ? null : counterImageUrlOf(unit),
      steps: view.steps,
      stepsMax: view.printedSteps,
      taken,
      selected: false,
      dimmed: false,
      disabled: false,
      title: `${name}｜step ${view.steps}/${view.printedSteps}｜强制损失 ${
        taken > 0 ? `−${taken}` : '0'
      }`,
    }
  })
  return groupUnitsByHex(units, hexLabel)
})
/**
 * 9.12（用户 2026-12-09）：选项步的撤退**不再手点**——没点在损失上的点数，提交时自动按
 * 每点 1 格撤退结算（`confirmCombatOptions` 统一取 `点数 − 损失点数`）。
 */
</script>

<template>
  <BasePanel>
    <!-- R-1：发起屏（S1）已删——点可攻击格即开打并直接进补给步；本面板只在战斗开始后出现 -->
    <template v-if="state !== null">
      <p v-if="workbench.combatError !== null" class="bad" :title="workbench.combatError.rule">
        {{ workbench.combatErrorLine }}
      </p>

      <!-- 第 2 步：战斗补给（9.5 / 12.4）——攻/守两段同窗，但只出现视角方自己那一份 -->
      <SessionStep item="combat:supply">
        <!-- B5：只列视角方能操作的那一侧来源；两侧都不归视角方时只留等待提示 -->
        <div class="row">
          <span class="num">
            <template v-if="canActCombatRole('attacker')">
              攻方来源 {{ declaredDumpOf('attacker') ?? '—' }}
            </template>
            <template v-if="canActCombatRole('attacker') && canActCombatRole('defender')">
              ｜
            </template>
            <template v-if="canActCombatRole('defender')">
              守方来源 {{ declaredDumpOf('defender') ?? '—' }}
            </template>
            <template v-if="!canActAnyCombatRole">等待对方支付战斗补给…</template>
          </span>
          <RuleTip rule="9.5 / 12.4">
            攻方须付足全部所需 T（不足则取消攻击）；守方可不付（以一半战斗值防御，9.5-B）。
            在地图上点补给站即声明付款来源（12.4）；来源为「—」时无法付款。
          </RuleTip>
        </div>
        <template v-if="canActCombatRole('attacker')">
          <label v-if="workbench.combatAttackerStocksApplicable" class="check">
            <input v-model="workbench.combatInputs.attackerUsesInternalStocks" type="checkbox" />
            攻方用储备
          </label>
          <!-- B14c：参战攻方＝**按堆叠分行的算子阵列**；9.5b 的取消只走地图入口（B9），此阵列只读展示 -->
          <p class="num">参战攻方</p>
          <StackUnitRows
            v-if="supplyAttackerRows.length > 0"
            :rows="supplyAttackerRows"
            :show-row-total="false"
            :show-selection="false"
            :size="40"
            readonly
            @hover="hoverUnit"
          />
          <BaseButton
            v-if="!workbench.combatInputs.supplyConfirmed.attacker"
            variant="primary"
            size="sm"
            @click="workbench.confirmCombatSupplySide('attacker')"
          >
            确认攻方补给
          </BaseButton>
          <BaseButton
            v-else
            variant="ghost"
            size="sm"
            @click="workbench.confirmCombatSupplySide('attacker')"
          >
            已确认攻方 · 改
          </BaseButton>
        </template>

        <!-- B6：来源只走地图入口；再点同一座＝取消（不再有独立的清除按钮） -->
        <!-- B7：守方支付是唯一入口，储备只作它里面的一行（「优先用储备」） -->
        <template v-if="canActCombatRole('defender')">
          <div class="check-group">
            <label class="check">
              <input v-model="workbench.combatInputs.defenderProvides" type="checkbox" />
              守方支付
            </label>
            <label v-if="workbench.combatDefenderStocksApplicable" class="check check--nested">
              <input v-model="workbench.combatInputs.defenderUsesInternalStocks" type="checkbox" />
              优先用储备
            </label>
          </div>
          <BaseButton
            v-if="
              workbench.combatInputs.supplyConfirmed.attacker &&
              !workbench.combatInputs.supplyConfirmed.defender
            "
            variant="primary"
            size="sm"
            @click="workbench.confirmCombatSupplySide('defender')"
          >
            确认守方补给
          </BaseButton>
          <BaseButton
            v-else-if="workbench.combatInputs.supplyConfirmed.defender"
            variant="ghost"
            size="sm"
            @click="workbench.confirmCombatSupplySide('defender')"
          >
            已确认守方 · 改
          </BaseButton>
        </template>

        <div v-if="bothSupplyConfirmed && canActAnyCombatRole" class="row">
          <BaseButton variant="primary" size="sm" @click="workbench.confirmCombatSupply()">
            进入行动值
          </BaseButton>
        </div>
      </SessionStep>

      <!-- 第 3 步：宣布行动值（9.6：攻方先、守方后）——只画视角方自己那一侧 -->
      <SessionStep item="combat:ar:attacker">
        <template v-if="canActCombatRole('attacker')">
          <!-- B14c：AR 单位＝**按堆叠分行的算子图阵列**（原来是两个纯文字下拉） -->
          <p class="num">攻方 AR 单位</p>
          <StackUnitRows
            :rows="attackerArRows"
            :show-row-total="false"
            :size="40"
            @pick="workbench.combatInputs.attackerArUnitId = $event"
            @hover="hoverUnit"
            @context="openUnitContext"
          />
          <RuleTip rule="9.6 / 专规 2.3b">
            每方只能选一个参战单位担任行动值；DG 单位 −1。守方堆叠内有 NKVD
            边防团时，行动值单位只能从它们中选。
          </RuleTip>
          <div class="row">
            <BaseButton
              v-if="workbench.combatInputs.attackerArUnitId !== null"
              variant="secondary"
              size="sm"
              @click="workbench.declareCombatArStep('attacker')"
            >
              攻方宣布
            </BaseButton>
          </div>
        </template>
        <p v-else class="muted">对方正在宣布行动值…</p>
      </SessionStep>

      <SessionStep item="combat:ar:defender">
        <template v-if="canActCombatRole('defender')">
          <!-- 专规 2.3b：NKVD 边防团在场时候选已收窄到它们，故阵列里出现的就是"唯一能选的那几个" -->
          <p class="num">守方 AR 单位</p>
          <StackUnitRows
            :rows="defenderArRows"
            :show-row-total="false"
            :size="40"
            @pick="workbench.combatInputs.defenderArUnitId = $event"
            @hover="hoverUnit"
            @context="openUnitContext"
          />
          <RuleTip rule="9.6 / 专规 2.3b">
            每方只能选一个参战单位担任行动值；DG 单位 −1。守方堆叠内有 NKVD
            边防团时，行动值单位只能从它们中选。
          </RuleTip>
          <div class="row">
            <BaseButton
              v-if="workbench.combatInputs.defenderArUnitId !== null"
              variant="primary"
              size="sm"
              @click="workbench.declareCombatArStep('defender')"
            >
              守方宣布并继续
            </BaseButton>
          </div>
        </template>
        <p v-else class="muted">对方正在宣布行动值…</p>
      </SessionStep>

      <!-- 第 4 步：宣布地形与初始攻防比（9.4 / 9.7） -->
      <SessionStep item="combat:terrain">
        <RuleTip rule="9.4b / 9.4c">
          守方为攻方每个攻击堆叠选「防御格内地形」或「所穿越的格边地形」（不累计）；守方自己的防御堆叠只能选防御格内地形，并决定战斗表横行。
        </RuleTip>
        <div v-if="canActCombatRole('defender')" class="row">
          <span class="num">守方防御地形</span>
          <BaseButton
            v-for="name in workbench.combatDefenderTerrainOptions"
            :key="name"
            size="sm"
            :variant="isDefenderTerrain(name) ? 'secondary' : 'ghost'"
            @click="workbench.combatInputs.defenderTerrain = name"
          >
            {{ name }}
          </BaseButton>
        </div>
        <p v-if="!canActAnyCombatRole" class="muted">对方正在宣布地形…</p>
        <div v-if="canActAnyCombatRole" class="row">
          <!--
              B30（用户口径 #19）：地形是**玩家选的**，选完这一下之后「攻防比 / 奇袭 / 战斗骰」
              三步是骰子与查表 ⇒ **自动连跑**到战果（骰面走种子化 RNG，结算日志可复算）。
              要逐步复核时，下面 ⑥⑦ 两节的手动按钮仍在（验证路径）。
            -->
          <BaseButton variant="primary" size="sm" @click="workbench.autoResolveCombatToOutcome()">
            确认地形 ⇒ 自动结算到战果
          </BaseButton>
          <RuleTip rule="9.7 / 9.8 / 9.9">
            确认地形后按 9.7 取攻防比，再掷奇袭（9.8）与战斗骰（9.9）并查表，直接进入战果。
          </RuleTip>
          <BaseButton
            v-if="props.stepwise"
            variant="ghost"
            size="sm"
            @click="workbench.declareCombatTerrainStep()"
          >
            只确认地形（逐步复核）
          </BaseButton>
        </div>
      </SessionStep>

      <!-- 第 6 步：奇袭（9.8）——B30 起通常已被"确认地形 ⇒ 自动结算"连跑过；本节是逐步复核路径 -->
      <SessionStep item="combat:surprise">
        <div v-if="props.stepwise" class="row">
          <BaseButton variant="secondary" size="sm" @click="workbench.rollCombatSurprise()">
            {{
              workbench.combatAwaitingShiftDie ? '补掷横移骰（1d6）' : '掷奇袭骰（2d6，逐步复核）'
            }}
          </BaseButton>
        </div>
        <p v-if="workbench.combatAwaitingShiftDie" class="bad">已发生奇袭：须补掷横移骰</p>
      </SessionStep>

      <!-- 第 7 步：战斗掷骰（9.9）——同上，通常已自动跑过 -->
      <SessionStep item="combat:battleDice">
        <div v-if="props.stepwise" class="row">
          <BaseButton variant="secondary" size="sm" @click="workbench.rollCombatDice()">
            掷战斗骰（2d6，逐步复核）
          </BaseButton>
        </div>
      </SessionStep>

      <!-- 第 8 步（a）：强制军力损失（9.11） -->
      <SessionStep item="combat:losses">
        <!-- 批 C：守方段顶部只列攻方已结算的损失/选项，不放说明文字 -->
        <div v-if="settledAttacker !== null" class="row">
          <BaseTag kind="info">对方已结算</BaseTag>
          <span class="num">损失 {{ settledAttacker.lostSteps }} 点</span>
          <span v-if="settledAttacker.retreatHexes > 0" class="num">
            撤退 {{ settledAttacker.retreatHexes }} 格
          </span>
          <span v-if="settledAttacker.ignored" class="num">忽略选项</span>
        </div>
        <p v-if="settledAttacker !== null && settledAttacker.lossRows.length > 0" class="num">
          攻方损失：{{
            settledAttacker.lossRows
              .map((row) => `${row.name} ${row.steps} step（${row.source}）`)
              .join(' · ')
          }}
        </p>
        <p v-if="settledAttacker !== null && settledAttacker.retreatRows.length > 0" class="num">
          攻方撤退：{{
            settledAttacker.retreatRows.map((row) => `${row.name} → ${row.hex}`).join(' · ')
          }}
        </p>
        <template v-if="canActResolver">
          <p class="num">
            {{
              roleName(state.resolution.stage.startsWith('attacker') ? 'attacker' : 'defender')
            }}结算<template v-if="resolverNotation !== ''"> · {{ resolverNotation }}</template
            >：需承受 {{ workbench.combatRequirement?.losses ?? 0 }} 点
            <RuleTip rule="9.11b / 9.11c">
              AR 单位先受第一点，之后每人各受一点；超出承受范围的损失忽略。
            </RuleTip>
          </p>
          <!-- 9.11c：按堆叠分行；算子下面的小格＝step 血量（本次强制损失画成红格） -->
          <StackUnitRows
            v-if="forcedLossRows.length > 0"
            :rows="forcedLossRows"
            :show-row-total="false"
            :show-selection="false"
            :size="40"
            readonly
            @hover="hoverUnit"
          />
          <p v-else class="muted num">规范分配：无</p>
          <!--
              ★ 批 F 切片 2（9.11a 原文「在 9.11c 的限制范围内，由**拥有者玩家**决定由哪个或哪些单位
                承受军力损失」）：当规范分配里**某单位受 2 点**而**另有单位只受 1 点**时，玩家可以把
                那一点**改派**给另一枚（两枚互换点数，仍满足 9.11c 的"均匀展开"）。
              2v2 由本场战斗该方参战单位更多的玩家统一处理，不再逐拥有席拆子窗口。
            -->
          <div v-if="workbench.combatLossSwapChoices.length > 0" class="row">
            <span class="muted"
              >多受的那一点改派给
              <RuleTip rule="9.11a">在 9.11c 的限制内由拥有者决定由哪些单位承受。</RuleTip>
            </span>
            <BaseButton
              v-if="workbench.combatInputs.lossTakerId !== null"
              variant="ghost"
              size="sm"
              @click="workbench.combatInputs.lossTakerId = null"
            >
              规范分配
            </BaseButton>
            <BaseButton
              v-for="choice in workbench.combatLossSwapChoices"
              :key="choice.unitId"
              :variant="
                workbench.combatInputs.lossTakerId === choice.unitId ? 'primary' : 'secondary'
              "
              size="sm"
              @click="workbench.combatInputs.lossTakerId = choice.unitId"
            >
              {{ choice.label }}
            </BaseButton>
          </div>
          <div class="row">
            <BaseButton variant="primary" size="sm" @click="confirmLosses()">
              确认强制损失
            </BaseButton>
          </div>
        </template>
        <p v-else class="muted">对方正在分配强制损失…</p>
      </SessionStep>

      <!-- 第 8 步（b）：选项（9.10）—— 一屏一决策：算子图记损失、地图点格记撤退、底部唯一出口 -->
      <SessionStep item="combat:options">
        <!-- 批 C：守方段顶部只列攻方已结算的损失/选项，不放说明文字 -->
        <div v-if="settledAttacker !== null" class="row">
          <BaseTag kind="info">对方已结算</BaseTag>
          <span class="num">损失 {{ settledAttacker.lostSteps }} 点</span>
          <span v-if="settledAttacker.retreatHexes > 0" class="num">
            撤退 {{ settledAttacker.retreatHexes }} 格
          </span>
          <span v-if="settledAttacker.ignored" class="num">忽略选项</span>
        </div>
        <p v-if="settledAttacker !== null && settledAttacker.lossRows.length > 0" class="num">
          攻方损失：{{
            settledAttacker.lossRows
              .map((row) => `${row.name} ${row.steps} step（${row.source}）`)
              .join(' · ')
          }}
        </p>
        <p v-if="settledAttacker !== null && settledAttacker.retreatRows.length > 0" class="num">
          攻方撤退：{{
            settledAttacker.retreatRows.map((row) => `${row.name} → ${row.hex}`).join(' · ')
          }}
        </p>
        <template v-if="canActResolver">
          <p class="num">
            {{
              roleName(state.resolution.stage.startsWith('attacker') ? 'attacker' : 'defender')
            }}结算<span v-if="resolverNotation !== ''"> · {{ resolverNotation }}</span>
            <template v-if="nkvdOptionsForced">
              · 全部 {{ workbench.optionDraftPoints }} 点强制损失（不得撤退）
              <RuleTip rule="专规 2.3b">
                NKVD 边防团担任守方行动值单位：守方的全部选项必须吃成军力损失，不得用撤退抵消，
                也不得使用 9.10c 的「忽略选项」权利。
              </RuleTip>
            </template>
            <template v-else>
              · 未点损失 {{ workbench.optionDraftRemaining }} 点 ⇒ 撤退
              {{ workbench.optionDraftRemaining }} 格
              <RuleTip rule="9.10a / 9.11c">
                损失与撤退可任意组合；不点在单位上的选项点，按每点撤退 1 格结算。
                <br />
                第一点必须由 AR 单位承受；但强制损失已让它受过第一点时，选项损失不再重复压给它。
              </RuleTip>
            </template>
          </p>
          <!--
            ★ 用户 2026-12-09：选项一律在**战果窗口里点单位**——点一枚＝记 1 点损失；
            没点掉的点数提交时自动转成撤退（每点 1 格），不再要求"满点才能提交"。
            2v2 由本场战斗该方参战单位更多的玩家统一分配全部选项战果。
          -->
          <!-- 9.11c：按堆叠分行；算子下面的小格＝step 血量（已分配的损失画成红格） -->
          <!-- 专规 2.3b：NKVD 全损时只读 canonical 分配，不给玩家点出会被引擎覆盖的数目 -->
          <StackUnitRows
            v-if="nkvdOptionsForced"
            :rows="nkvdOptionLossRows"
            :show-row-total="false"
            :show-selection="false"
            :size="40"
            readonly
            @hover="hoverUnit"
          />
          <StackUnitRows
            v-else-if="optionLossRows.length > 0"
            :rows="optionLossRows"
            :show-row-total="false"
            :show-selection="false"
            :size="40"
            @pick="workbench.applyOptionDraftLoss($event)"
            @hover="hoverUnit"
            @context="openUnitContext"
          />
          <!-- 9.12（C1）：按当前撤退格数**将被消灭**的单位（一行状态；解释进 ?） -->
          <p v-if="retreatWipeLabels !== ''" class="warn num">
            将被消灭：{{ retreatWipeLabels }}
            <RuleTip rule="9.12">
              排除战斗开始时敌方格后无合法落点、或只有必被消灭的落点（9.12b / 5.8a）⇒
              确认撤退时该单位被消灭。
            </RuleTip>
          </p>
          <div class="row">
            <!-- 9.10c 唯一出口：可用且尚未分配点数时替掉「提交选项」（两者互斥） -->
            <BaseButton
              v-if="workbench.optionIgnoreAvailableNow && workbench.optionDraftUsed === 0"
              variant="primary"
              size="sm"
              title="9.10c"
              @click="workbench.confirmCombatIgnoreOptions()"
            >
              忽略选项
            </BaseButton>
            <!-- 9.10a：未点在损失上的点数提交时自动转撤退（不再等"分完"）；
                 专规 2.3b：NKVD 全损路径按钮直接说明吃下全部 -->
            <BaseButton
              v-else
              variant="primary"
              size="sm"
              :title="nkvdOptionsForced ? '专规 2.3b' : '9.10'"
              @click="workbench.confirmCombatOptions()"
            >
              {{ nkvdOptionsForced ? '吃下全部损失' : '提交选项' }}
            </BaseButton>
            <BaseButton
              v-if="workbench.optionDraftEntries.length > 0"
              variant="ghost"
              size="sm"
              @click="workbench.undoOptionDraftLast()"
            >
              撤销上一次
            </BaseButton>
          </div>
        </template>
        <p v-else class="muted">对方正在分配选项…</p>
      </SessionStep>

      <!-- 第 9 步：撤退（9.12） -->
      <SessionStep item="combat:retreat">
        <RuleTip rule="9.12">
          <p class="muted">
            撤退格数 ＝
            该方剩余选项数；落点与起始格的直线距离必须等于该格数，路径可之字形避开禁入地形。
          </p>
          <p class="muted">
            落点须大致背离参战敌军（9.12c）：绕到进攻方背后的格不会出现在候选里；只有后方全无活路时，
            才允许通融保留。
          </p>
        </RuleTip>
        <p
          v-if="retreatPlan === null && workbench.combatRetreatSkippedSides.length === 0"
          class="muted"
        >
          无人需要撤退
        </p>
        <!-- 9.12：选项点名的撤退方已无存活参战单位 ⇒ 无撤退对象，确认即收束 -->
        <p
          v-if="retreatPlan === null && workbench.combatRetreatSkippedSides.length > 0"
          class="muted"
        >
          <BaseTag kind="warning">无存活单位</BaseTag>
          无撤退对象，确认即收束
        </p>
        <template v-if="retreatPlan !== null">
          <p class="num">
            {{ retreatPlan.side === 'attacker' ? '攻方' : '守方' }}落点：{{
              retreatPlan.complete
                ? retreatPlan.units.some((unit) => unit.noLanding === true)
                  ? '已齐（含将被消灭的单位）'
                  : '已选齐'
                : '待选'
            }}
          </p>
          <template v-if="canActCombatRole(retreatPlan.side)">
            <div v-for="row in retreatRows" :key="row.unitId" class="row">
              <!-- 点这一行＝切换"现在给谁选"（与地图点击的同一个 `retreatUnit`） -->
              <BaseButton
                :variant="retreatUnit?.unitId === row.unitId ? 'primary' : 'secondary'"
                size="sm"
                @click="pickRetreatUnit(row.unitId)"
                @contextmenu.prevent="openUnitContext(row.unitId, $event)"
              >
                {{ row.label }}{{ row.tagalong === true ? '（跟随）' : '' }} @
                {{ hexLabel(row.from) }}
              </BaseButton>
              <span class="num">
                落点：{{ row.chosen === null ? '（未选）' : hexLabel(row.chosen) }}
              </span>
              <!-- 9.12：到该落点的最优结果（与结算同源；进 ZOC 会 DG、已 DG 再损 1 点） -->
              <span
                v-if="retreatOutcomeLabel(row) !== ''"
                class="num"
                :class="{ warn: retreatOutcomeLabel(row).includes('再损') }"
              >
                {{ retreatOutcomeLabel(row) }}
              </span>
              <!-- 9.12（C1）：不可通行格排除后无落点 ⇒ 允许确认，但必须明示消灭后果 -->
              <span v-if="row.noLanding === true" class="warn num">
                无合法落点：确认后该单位被消灭
              </span>
              <span
                v-else-if="
                  row.destinations.length > 0 &&
                  row.destinations.every((destination) => destination.forcedDestruction)
                "
                class="warn num"
              >
                只有必被消灭的落点
              </span>
            </div>
            <!-- 9.12e：每个触发额外损失的撤退堆叠各 1 点（4.8：堆叠＝同一格）⇒ 逐堆叠选承受者 -->
            <template v-if="canEditRetreatPlan && extraLossPreview !== null">
              <div
                v-for="group in extraLossPreview.groups"
                :key="group.index"
                class="row"
                :data-guide-target="group.picked ? undefined : 'extra-loss-group'"
              >
                <span class="warn num">
                  额外损失 1 点{{
                    extraLossPreview.groups.length > 1 ? `（${hexLabel(group.hex)} 那一堆）` : ''
                  }}：由谁承受<template v-if="!group.picked">（待选）</template>
                  <RuleTip rule="9.12e">
                    撤退堆叠在进入敌方 ZOC 前已有 DG ⇒ 该堆叠额外损失 1 点军力；承受者由拥有者从该
                    堆叠撤退中的 DG 单位里选（分开撤退时每个堆叠各 1 点），未选不得确认。
                  </RuleTip>
                </span>
                <BaseButton
                  v-for="choice in group.choices"
                  :key="choice.unit.instanceId"
                  :variant="choice.selected ? 'primary' : 'secondary'"
                  size="sm"
                  @click="workbench.chooseExtraLossTaker(choice.unit.instanceId)"
                >
                  {{ choice.selected ? '✓ ' : '' }}{{ choice.unit.name }}
                </BaseButton>
              </div>
            </template>
            <!-- 9.12d：跟随者并入候选按钮（已选的显示 ✓），不再另起一份只读名单 -->
            <div v-if="canEditRetreatPlan && tagalongCandidates.length > 0" class="row">
              <BaseButton
                v-for="item in tagalongCandidates"
                :key="item.unit.instanceId"
                variant="secondary"
                size="sm"
                @click="workbench.toggleCombatTagalong(item.unit.instanceId)"
              >
                {{ workbench.combatTagalongIds.includes(item.unit.instanceId) ? '✓ ' : ''
                }}{{ item.unit.name }}（9.12d 加入）
              </BaseButton>
            </div>
            <!-- 9.12d：加入后无合法落点 ⇒ 不能撤（取消加入即留在原格），不得放行确认 -->
            <p
              v-for="item in retreatPlan.tagalongs.filter((entry) => !entry.joinable)"
              :key="`no-landing-${item.unitId}`"
              class="warn num"
            >
              {{ item.label }} 无合法撤退落点，不能加入（取消勾选即留在原格）
            </p>
          </template>
          <p v-else class="muted">对方正在选择撤退落点…</p>
        </template>
        <div class="row">
          <BaseButton
            v-if="
              retreatPlan === null ||
              (retreatPlan.complete && extraLossReady && canActCombatRole(retreatPlan.side))
            "
            variant="primary"
            size="sm"
            @click="workbench.confirmCombatRetreats()"
          >
            确认撤退
          </BaseButton>
        </div>
      </SessionStep>

      <!-- 第 9 步：战后推进与进击（9.12g / 9.13） -->
      <SessionStep item="combat:advance">
        <template v-if="canActCombatRole('attacker')">
          <!-- B33：突袭的推进是**强制**的（9.12g-D）⇒ 说明与按钮按这个口径给 -->
          <p v-if="workbench.combatAdvanceMandatory" class="warn num">
            <BaseTag kind="danger">突袭</BaseTag>
            本次必须推进
            <RuleTip rule="9.12g-D / 8.0 / 9.14">
              成功的突袭必须战后推进：防御方撤退或被摧毁 ⇒ 所有攻击单位进入该格，无需额外 MP。 因
              9.14 位移待决时，位移落点选定后即自动收束。
            </RuleTip>
          </p>
          <p class="num">
            防御格 {{ workbench.combatDefendingHexCleared ? '已空' : '未空' }}；{{
              workbench.combatDefendingHexCleared ? '可推进' : '本场不推进'
            }}
          </p>
          <RuleTip rule="9.12g-A / 9.13">
            只有付了战斗补给的单位（含战斗值为零的）才能推进；进击标记须满足攻击阶段、非 DG、
            非突袭、攻方把全部选项选为军力损失等条件。
          </RuleTip>
          <!--
            9.12g-D：「由拥有者玩家选择哪些攻击单位进行推进（如果有的话）」
            ⇒ 入口**只有地图**（用户 2026-11-23）：点攻击格里**某一枚**算子＝存/退这一枚
            （选中的那一枚在图上带金色选中环）；点防御格＝一键全选。
            修前这里摆一排「单位名」按钮让玩家逐个点，同一个决定做了两遍。
          -->
          <p v-if="advanceSelectable.length > 0" class="muted">
            在图上点攻击格里的算子即存/退那一枚（带选中环的就是会推进的）；点防御格（{{
              advanceHexLabel
            }}）＝一键全选。可推进 {{ advanceSelectable.length }} 枚（选中
            {{ workbench.combatInputs.advanceUnitIds.length }} 枚）。
          </p>
          <p v-else-if="advanceBlockedCount > 0" class="muted">
            没有可推进的单位（另有 {{ advanceBlockedCount }} 枚不可推进）
          </p>
          <div class="row">
            <BaseButton variant="primary" size="sm" @click="workbench.confirmCombatAdvance()">
              {{ advanceButtonLabel }}
            </BaseButton>
          </div>
        </template>
        <p v-else class="muted">对方正在处理战后推进…</p>
      </SessionStep>

      <!-- U1-b：战果与复核是回执（非待决），折叠后备查；R-4：只在验证页出现，不挂在会话框里 -->
      <details
        v-if="
          props.stepwise && (workbench.combatSummary !== null || workbench.combatReview !== null)
        "
        class="extra"
      >
        <summary class="extra__head num">战果与复核（只读）</summary>
        <!-- 战果展示（9.9） -->
        <div v-if="workbench.combatSummary !== null" class="result">
          <p class="num">
            <BaseTag kind="success">CRT {{ workbench.combatSummary.raw }}</BaseTag>
            2d6 {{ workbench.combatSummary.die }} ⇒ 修正骰
            {{ workbench.combatSummary.modifiedDice }}｜ {{ workbench.combatSummary.terrainLine }} /
            {{ workbench.combatSummary.ratio }}
            <span v-if="workbench.combatSummary.surprise !== null">
              ｜奇袭
              {{
                workbench.combatSummary.surprise.side === 'attacker'
                  ? '攻方'
                  : workbench.combatSummary.surprise.side === 'defender'
                    ? '守方'
                    : '无'
              }}
              （横移 {{ workbench.combatSummary.surprise.shift }}）
            </span>
          </p>
          <p class="num">
            攻方：L{{ workbench.combatSummary.attacker.losses }} + o{{
              workbench.combatSummary.attacker.options
            }}
            <span v-if="workbench.combatSummary.attacker.exploit !== undefined">
              · e{{ workbench.combatSummary.attacker.exploit }}
            </span>
            <span v-if="workbench.combatSummary.attacker.optionTaken !== null">
              （已结算：撤 {{ workbench.combatSummary.attacker.optionTaken.retreatHexes }} / 损
              {{ workbench.combatSummary.attacker.optionTaken.lossPoints }}）
            </span>
          </p>
          <p class="num">
            守方：L{{ workbench.combatSummary.defender.losses }} + o{{
              workbench.combatSummary.defender.options
            }}
            <span v-if="workbench.combatSummary.defender.dg">· DG</span>
            <span v-if="workbench.combatSummary.defender.ignored">· 已忽略选项</span>
            <span v-else-if="workbench.combatSummary.defender.optionTaken !== null">
              （已结算：撤 {{ workbench.combatSummary.defender.optionTaken.retreatHexes }} / 损
              {{ workbench.combatSummary.defender.optionTaken.lossPoints }}）
            </span>
          </p>
        </div>

        <!-- W7 C11：结算复核（骰点 / 计算过程 / 规则编号 / 修正来源；可展开逐项核对） -->
        <div v-if="workbench.combatReview !== null" class="review">
          <p class="review__head num">
            结算复核（{{ workbench.combatReview.rule }}）：骰点 · 计算过程 · 修正来源
          </p>
          <DerivationSteps :derivation="workbench.combatReview" />
        </div>
      </details>

      <div class="row">
        <!-- P5：已提交但未结算完 ⇒ 先明说「须完成结算」，而不是点了「放弃」才被拒 -->
        <p v-if="cancelBlocker !== null" class="warn num">
          <BaseTag kind="warning">须完成结算</BaseTag>
          {{ cancelBlocker }}
        </p>
        <!-- R15（K10）：「×」在提交后是 refused（置灰），本按钮同口径 —— 有挡因即 disabled -->
        <BaseButton
          v-if="cancelBlocker === null"
          variant="ghost"
          size="sm"
          @click="workbench.cancelCombat()"
          >放弃本场战斗</BaseButton
        >
        <BaseButton
          v-if="props.stepwise && state.finished"
          variant="secondary"
          size="sm"
          @click="workbench.clearCombat()"
        >
          清理并关闭
        </BaseButton>
      </div>
    </template>
  </BasePanel>
</template>

<style scoped>
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}

/* W7 C11：结算复核（默认展开，可收起） */
.review {
  margin: var(--space-2) 0;
}

/* U1-b：战果与复核折叠区 */
.extra {
  margin: var(--space-2) 0;
}

.extra__head {
  margin-bottom: var(--space-1);
  color: var(--color-muted);
  font-size: var(--text-sm);
  cursor: pointer;
}

.review__head {
  margin-bottom: var(--space-1);
  color: var(--color-muted);
  font-size: var(--text-sm);
  cursor: pointer;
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
  padding: 4px var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
}

.check {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-muted);
}

/* B7：守方支付与它里面的储备行 */
.check-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.check--nested {
  margin-left: var(--space-4);
}

.picks {
  list-style: none;
  margin: 0 0 var(--space-2);
  padding: 0;
  font-size: var(--text-xs);
}

.result {
  border-top: 1px dashed var(--color-rule);
  padding-top: var(--space-2);
  margin-bottom: var(--space-2);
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

.bad {
  color: var(--color-accent);
  font-size: var(--text-sm);
  margin: var(--space-1) 0;
}
</style>
