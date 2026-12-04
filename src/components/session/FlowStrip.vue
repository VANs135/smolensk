<script setup lang="ts">
import { computed } from 'vue'

import { BaseButton, BasePanel, BaseTag } from '@/components/base'
import { scenarios } from '@/data'
import { buildFlowGuide, type FlowForm } from '@/engine/flow-model'
import { SOP_STEPS, type SopStep } from '@/engine/session-flow'
import IntroTurnGuide from './IntroTurnGuide.vue'
import {
  useAppStore,
  useGameSessionStore,
  useHotseatStore,
  useMapViewStore,
  useOnlineStore,
  useSetupStore,
  useUiStore,
  useWorkbenchStore,
} from '@/stores'

/**
 * 流程条（B5 重写；2.2 流程表三级 + **唯一**「进入下一环节」）
 *
 * ## 用户口径（2026-09-16 ⑩）
 *   「点击进入下一个阶段后，**自动进行的阶段不需要玩家介入**，直到开始玩家要介入的环节……
 *    新的必须是点击**自动进入下一环节**，**不需要额外的按钮**」；
 *   「自动阶段一定要自动进行：例如后手玩家进击段的战斗环节结束后，自动清理、自动判天气、事件，
 *    玩家要做的第一件事：若存在需要玩家决定的事件**先让玩家决定**，然后判定先后手选择」。
 *
 * 于是本组件只有一个动作按钮：**进入下一环节** ——它一次点下去就把自动段（天气 / 清理 / 换回合）
 * 一路结算完，停在①需玩家作答处（2.3 先手选择 / 开局共识）或②需要玩家的环节（A–G）。
 *
 * ## 三级显示（**三个层级各自对应流程表里的一级**，别混）
 *
 * | 层级     | 取自哪里                                                                 | 本组件怎么显示 |
 * | -------- | ------------------------------------------------------------------------ | -------------- |
 * | **回合** | 回合轨（19 回合；第 1 回合 = 1941-07-08）                                  | 第一行：回合号 + 日期 + 先手方 + 天气 |
 * | **阶段** | 2.2 流程表的**段**：天气判定 / 先手判定 / A–H（先手方与后手方各一遍）/ 推进回合标记，共 **19 项** | 第二行的「阶段」标签 + 下方 **19 格阶段灯**（已过 / 当前 / 未到） |
 * | **环节** | **段名原文里的子步**（C＝突围/模式与移动/轰炸；E＝移动/轰炸；F＝炮击/战斗；G＝移动/轰炸/战斗） | 第二行的「环节」标签（第 n/m 环 + 名称 + 规则号）+ 本环节可参与数 |
 *
 * ★ 19 格是**阶段灯**（每格一个"段"），不是环节灯——环节只在段内走，故 19 格不随环节增减。
 * ★ Pre-Turn 的原文把「天气判定 / 先手判定」列在**段**一级（`charts.json → tables.sop`），
 *   而引擎把它们建成 `preTurn` 段的两个子步 ⇒ 显示上：阶段＝「回合准备」，环节＝「天气判定 / 先手判定」。
 *
 * ## 分层纪律
 *   本组件只画与收点击；结论全部来自 store（`workbench.advanceSegmentNow()` → 会话连跑）。
 *   渐进式诊断（一步一步点）留给**引擎验证页**：传 `stepwise` 即同时给出「推进一步」。
 */

const props = withDefaults(
  defineProps<{
    /** 同时给出「推进一步」（引擎验证页用；对局台不传） */
    stepwise?: boolean
    /**
     * 形态（用户口径 #6）
     *
     * · `panel`（缺省）：完整面板 —— 阶段灯 / 会话日志 / 重置 / 专规 5.0b 勾选 / 共识提示全在（右栏与验证页用）；
     * · `bar`：**地图窗口上方的一条线** —— 只留「阶段名 + 环节名 + 推进按钮 + 一行该做什么」。
     */
    variant?: 'panel' | 'bar' | 'foot'
    /**
     * 顶栏一行（2026-11-26 用户「顶栏收成一行」）：`bar` 形态在最左补「17 斯摩棱斯克 / 对局台」、
     * 最右补「☰ 主菜单」。传真的页面（对局台）连同应用头（`.shell__bar`）一起隐藏，整条顶栏只剩这一行。
     * 安卓单层顶栏（`gt__topbar`）另有自己的主页徽章 ⇒ 不传。
     */
    boardHead?: boolean
  }>(),
  { stepwise: false, variant: 'panel', boardHead: false },
)

/** 主菜单（只有「顶栏一行」形态才需要） */
const emit = defineEmits<{ menu: [] }>()

/** 是不是"地图上方那一条" */
const isBar = computed<boolean>(() => props.variant === 'bar')
/** v8 主视图的 22px 底行（七项状态 + 报错位） */
const isFoot = computed<boolean>(() => props.variant === 'foot')

const gameSession = useGameSessionStore()
const workbench = useWorkbenchStore()
const setup = useSetupStore()
const hotseat = useHotseatStore()
/** 品牌（顶栏一行形态从应用头搬进来，标题仍取 app store，别在两处写法名） */
const app = useAppStore()
// 批 E 切片 1：未开局时本按钮只做**视图引导**（开局唯一入口＝初设收束点）
const ui = useUiStore()
/** 动作提示带的来源（`mapView.actionHint`；用户口径：地图上方不放消息栏 ⇒ 搬到这里） */
const mapView = useMapViewStore()
const online = useOnlineStore()

/** 当前步序号（null = 无法确定） */
const currentIndex = computed<number | null>(() => gameSession.guidance?.index ?? null)

/**
 * 阶段的中文名（2.2 流程表的**段**：天气 / 先手 / A–H / 推进回合标记）
 *
 * E5（批 F·F2）：修前本行**只读** `gameSession.records?.phase` ⇒ 初设期（会话未建）恒报
 * '—'，而「环节」行读的是 `workbench` 的段/子步 ⇒ 两行必然错配（一行空、一行有内容）。
 * 现在：未开局时改与「环节」行**同源**（`workbench.phase` 本身就是"会话优先、否则本地演练"），
 * 只把它翻成段名；**不动 store 的回退口径**（那是验证页与既有测试依赖的）。
 */
const phaseLabel = computed<string>(() => {
  const phase = gameSession.records?.phase
  if (phase === undefined) return workbench.PHASE_LABELS[workbench.phase] ?? '—'
  // Pre-Turn 的原文把两项列在段一级，但引擎建成一个段的两个子步 ⇒ 这里只报段名，
  // 「天气判定 / 先手判定」由下面的**环节**行显示（否则同一件事在两行里各说一遍）
  if (phase === 'preTurn') return '回合准备'
  if (phase === 'turnEnd') return '回合结束'
  return workbench.PHASE_LABELS[workbench.phase] ?? phase
})

/** 当前天气的中文名（面板一行用；不裸露 normal / limited 枚举） */
const weatherLabel = computed<string>(() => {
  const air = gameSession.records?.weather.air
  if (air === undefined) return '—'
  return air === 'normal' ? '正常飞行' : '受限飞行'
})

/** 步骤归属标记（先手方 / 后手方 / 回合级） */
function roleMark(step: SopStep): string {
  if (step.role === 'first') return '先'
  if (step.role === 'second') return '后'
  return '回'
}

/** 步骤短名（去掉角色前缀，便于窄格显示） */
function shortLabel(step: SopStep): string {
  return step.label.replace(/^(先手方|后手方) · /, '')
}

/** 步骤驱动方式的中文名 */
function driverLabel(step: SopStep): string {
  if (step.driver === 'automatic') return '自动'
  if (step.driver === 'question') return '待答'
  return '操作'
}

/** 该格的状态（已完成 / 当前 / 未到） */
function stepState(index: number): 'done' | 'current' | 'todo' {
  const current = currentIndex.value
  if (current === null) return 'todo'
  if (index < current) return 'done'
  return index === current ? 'current' : 'todo'
}

/** 当前被闸门拒绝的这一步（B8 记、B9 显示；与"操作反馈"区同一来源） */
const refusal = computed(() => workbench.actionRefusal)

/**
 * 段内环节展示事实（Pre-Turn 报会话子步；其余报 workbench 段内环节）
 *
 * E5（批 F·F2）：`workbench.phase` 表达不了「回合准备」，故 Pre-Turn 时改报会话自己的子步。
 * 这里只整理事实，不做规则判断。
 */
const segmentFacts = computed<{
  step: { label: string; rule: string } | null
  position: { index: number; total: number } | null
}>(() => {
  const phase = gameSession.records?.phase
  if (phase === 'preTurn' && gameSession.guidance !== null) {
    const step = gameSession.guidance.step
    return { step: { label: step.label, rule: step.rule }, position: null }
  }
  const step = workbench.segmentStep
  if (step === null) return { step: null, position: null }
  return {
    step: { label: step.label, rule: step.rule },
    position: workbench.segmentStepPosition,
  }
})

/**
 * UI2：**唯一的只读投影** —— 行动方 / 操作者 / 阻断 / 下一步
 *
 * 所有输入都是既有 store / 引擎事实；组件不再各算一份按钮可用态与文案。
 */
const flow = computed(() =>
  buildFlowGuide({
    sessionExists: gameSession.session !== null,
    form: (gameSession.form ?? 'none') as FlowForm,
    terminated: gameSession.terminated,
    awaiting: gameSession.awaiting,
    questionRule: gameSession.question?.rule ?? null,
    currentStep: currentIndex.value === null ? null : (SOP_STEPS[currentIndex.value] ?? null),
    currentIndex: currentIndex.value,
    sopLength: SOP_STEPS.length,
    firstPlayer: gameSession.records?.firstPlayer ?? null,
    phaseLabel: phaseLabel.value,
    segmentStep: segmentFacts.value.step,
    segmentPosition: segmentFacts.value.position,
    segmentStepsCount: workbench.segmentSteps.length,
    participatingUnitCount: workbench.participatingUnitCount,
    refusal: refusal.value,
    actionHint: mapView.actionHint,
    advanceOutcome: gameSession.lastAdvanceOutcome,
    setupApplied: setup.applied,
    setupFinished: setup.finished,
    agreedRecorded: gameSession.agreedRecorded,
    saveError: gameSession.saveError,
  }),
)

/**
 * 唯一点击入口：未开局则**引导去初设**，否则连跑到下一个需要玩家的地方
 *
 * ★ 批 E 切片 1（用户口径 9.17③b「两个开局按钮 + 一个开始游戏，应统一」）：
 *   **建会话（开局）只允许从初设收束点发生** —— 地图左上角「待你决定」队列落满后的
 *   「完成初设」（`DecisionQueue` → store 的 `startGameNow`）。本按钮在未开局时**不再建会话**，
 *   而是**引导到初设收束点**：对局台上就把那支队列点出来（`setup.applied` 的初设正在跑），
 *   否则先去剧本/共识前置视图（`ScenarioSetupView`）把初设开起来。
 */
function onAdvance(): void {
  if (flow.value.nextActionTarget !== 'advance') {
    ui.navigate(flow.value.nextActionTarget === 'setup' ? 'game' : 'scenario')
    if (flow.value.nextActionTarget === 'setup') document.getElementById('setup-queue')?.focus()
    return
  }
  workbench.advanceSegmentNow()
}

/**
 * L0 常驻条的两个事实（U1-a）：回合号与 专规 5.0a 目标格控制数
 * —— 数字全部取自既有只读派生（`workbench.turn` / `victorySummary`），本组件不计数。
 */
const turnNow = computed<number>(() => gameSession.records?.turn ?? workbench.turn)

/** 当前剧本总回合数（「回合 1/19」的分母；取不到时退当前回合数，避免显示 1/—） */
const totalTurns = computed<number>(() => {
  const scenario = scenarios.scenarios.find((item) => item.id === setup.scenarioId)
  return scenario?.turns ?? turnNow.value ?? 1
})

const score = computed(() => workbench.victorySummary)

const inSetup = computed(() => gameSession.session === null)
const decidingSide = computed(() => (inSetup.value ? setup.setupSideCursor : hotseat.decisionSide))
const sideName = computed(() =>
  decidingSide.value === 'axis' ? '轴心国' : decidingSide.value === 'soviet' ? '苏联' : '初设',
)
const activeStage = computed(() => (inSetup.value ? '布设' : flow.value.phaseLabel))
const currentSegment = computed(() => (inSetup.value ? null : segmentFacts.value.step))
const position = computed(() => segmentFacts.value.position)
const stages = Object.entries(workbench.PHASE_LABELS).map(([id, label]) => ({
  id,
  label,
  letter: label.charAt(0),
}))
const advanceLabel = computed(() => {
  if (gameSession.terminated) return '已结束'
  if (gameSession.awaiting) return '待应答'
  // 初设期本组件不给按钮（收束点在底栏），这里只留一句状态，不再写「定位初设」免得像第二个出口
  if (flow.value.nextActionTarget === 'setup') return '初设进行中'
  if (flow.value.nextActionTarget === 'scenario') return '选择剧本'
  return flow.value.nextActionLabel
})
const liveBlock = computed(() => (inSetup.value ? null : workbench.currentAdvanceBlock))
/*
 * 2026-11-18 玩家间 UI 隔离（第 4 条）：PVE 轮到 AI 那一侧时，人类视角不摆「推进」——
 * 那一步归 AI 驱动；摆着等于让玩家代对手结束阶段。PVP 仍保留（同屏轮流，没有 AI）。
 */
const aiTurnHidden = computed(
  () =>
    hotseat.mode === 'pve' &&
    hotseat.viewerSide === hotseat.playerSide &&
    decidingSide.value === hotseat.aiSide,
)
const showAdvance = computed(
  () =>
    flow.value.canAdvance &&
    liveBlock.value === null &&
    !aiTurnHidden.value &&
    !(online.active && !online.canWrite) &&
    /*
     * 初设进行中不摆这枚按钮（2026-12-05 用户：「只需要一个开始对局按钮，初设时的按钮不能重复功能」）：
     * 未建会话时它只会导航去聚焦底栏初设窗（`onAdvance` 的 setup 分支），而底栏那枚
     * 「开始对局 / 完成初设」才是真收束点；两枚同屏 = 同一件事的两个出口。初设窗常驻，
     * 收掉不影响可达性。未进初设时仍给「选择剧本」（`nextActionTarget === 'scenario'`）。
     */
    flow.value.nextActionTarget !== 'setup',
)

/** 联机且轮到对方：按钮位置改显等待态，不让本方代对手结束环节。 */
const onlineWait = computed<boolean>(() => online.active && !online.canWrite)
const notice = computed(() => {
  const blocker = liveBlock.value ?? workbench.advanceBlock
  if (blocker === null) return null
  const text = liveBlock.value === null ? blocker.reason : blocker.reason.split('：')[0]!
  return { text, rule: blocker.rule }
})

/** 底行只报「名 + 后缀词」：常规阶段补「阶段」，回合准备/结束原样；环节去掉角色前缀、条款号与第 n/m 环 */
const phaseFoot = computed<string>(() => {
  if (inSetup.value) return '布设'
  const phase = gameSession.records?.phase ?? workbench.phase
  if (phase === 'preTurn') return '回合准备'
  if (phase === 'turnEnd') return '回合结束'
  return `${(workbench.PHASE_LABELS[phase] ?? flow.value.phaseLabel).replace(/^[A-H]\s+/, '')}阶段`
})
const segmentFoot = computed<string>(() => {
  if (inSetup.value) return '初设'
  const label = flow.value.segmentLabel
  if (label === '（本段无环节）') return '—'
  return `${label
    .replace(/^(先手方|后手方) · /, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/（[^）]*）/g, '')
    .replace(/第\s*\d+\s*\/\s*\d+\s*环/g, '')
    .trim()}环节`
})
const sideFoot = computed<string>(() => (decidingSide.value === 'axis' ? '轴心' : '苏联'))

/** 日志尾部（最近 6 条；Smoke 第 2 项要看的就是「自动段在日志里连续出现」） */
const logTail = computed(() => gameSession.log.slice(-6).reverse())
/** 供外部顶栏图标带复用同一套推进判定（不复制规则） */
defineExpose({
  advanceNow: onAdvance,
  canAdvance: (): boolean => showAdvance.value,
  advanceLabel: (): string => advanceLabel.value,
})
</script>

<template>
  <!--
    bar 形态（对局台）：地图上方的一条线 —— 阶段名 + 环节名 + 唯一推进按钮 + 一行「该做什么」。
    其余（回合/天气摘要、阶段灯、日志、重置、5.0b 勾选、共识提示）只在 panel 形态出现。
    data-in-setup：初设进行中给安卓壳一个样式钩子 —— 此时「定位初设」只是聚焦眼前就挂着的
    初设浮窗（纯冗余），android.css 据此把它连 block 文案一起藏掉；桌面保留原行为。
  -->
  <!-- v8 主视图底行（22px）：日期 · 回合 · 天气 ｜ 决策方 · 阶段 · 环节 ｜ 空档报错 ｜ 控制 -->
  <div v-if="isFoot" class="foot" aria-label="对局状态">
    <span class="foot__it num">{{ workbench.date }}</span>
    <span class="foot__it"
      >回合 <b class="num">{{ inSetup ? 1 : turnNow }}/{{ totalTurns }}</b></span
    >
    <span class="foot__it">{{ weatherLabel }}</span>
    <i class="foot__sep" aria-hidden="true" />
    <span class="foot__it"
      >决策方 <b>{{ sideFoot }}</b></span
    >
    <span class="foot__it">{{ phaseFoot }}</span>
    <span class="foot__it">{{ segmentFoot }}</span>
    <i class="foot__gap" aria-hidden="true" />
    <span v-if="notice !== null" class="foot__err" :title="notice.rule">{{ notice.text }}</span>
    <span class="foot__it foot__vp num"
      >控制 轴 {{ score.listedBySide.axis }} · 苏 {{ score.listedBySide.soviet }}</span
    >
  </div>

  <div v-if="isBar" class="bar" :data-in-setup="inSetup ? '1' : undefined" aria-label="对局流程">
    <!-- 一行顶栏（2026-11-26）：品牌 + 回合 + 决策方 + 阶段/流程 + 该做什么 + 分数 + 推进 + 主菜单 -->
    <div v-if="boardHead" class="bar__brand">
      <span class="bar__brand-mark" aria-hidden="true">17</span>
      <strong class="bar__brand-title" :title="app.appTitle">{{ app.appTitle }}</strong>
      <span class="bar__brand-route">对局台</span>
    </div>

    <div class="bar__turn num">
      <span class="bar__label">回合</span>
      <!-- 用户 2026-11-19：不写「—」，统一「当前/总回合」格式（初设按第 1 回合展示） -->
      <strong>{{ inSetup ? 1 : turnNow }}/{{ totalTurns }}</strong>
      <span class="bar__date">{{ workbench.date }}</span>
    </div>

    <div class="bar__identity" :data-side="decidingSide">
      <span class="bar__label">{{ inSetup ? '布设方' : '决策方' }}</span>
      <strong>{{ sideName }}</strong>
    </div>

    <div class="bar__phase">
      <div v-if="!inSetup" class="bar__track" aria-label="阶段轨">
        <span
          v-for="stage in stages"
          :key="stage.id"
          :aria-current="gameSession.records?.phase === stage.id ? 'step' : undefined"
          :title="stage.label"
          >{{ stage.letter }}</span
        >
      </div>
      <div class="bar__phase-label">
        <strong>{{ activeStage }}</strong>
        <span v-if="currentSegment" :title="'环节 ' + flow.segmentLabel">
          {{ currentSegment.label }}
          <small v-if="position" class="num">{{ position.index + 1 }}/{{ position.total }}</small>
        </span>
      </div>
    </div>

    <!-- 该做什么：原来独占第二行，收进同一行右段（窄屏自动省略，title 里仍是全文） -->
    <div class="bar__status" role="status">
      <span v-if="notice !== null" class="bar__notice" :title="notice.rule">{{ notice.text }}</span>
      <span v-else class="bar__hint" :title="flow.hint"
        ><slot name="status">{{ flow.hint }}</slot></span
      >
    </div>

    <div v-if="!inSetup" class="bar__score num" title="目标格控制数 · 5.0a">
      <span class="bar__axis">轴 {{ score.listedBySide.axis }}</span>
      <span class="bar__soviet">苏 {{ score.listedBySide.soviet }}</span>
    </div>

    <div class="bar__actions">
      <slot name="trail" />
      <BaseButton v-if="showAdvance" class="bar__advance" variant="primary" @click="onAdvance"
        >{{ advanceLabel }} <span aria-hidden="true">→</span></BaseButton
      >
      <span v-else-if="onlineWait" class="bar__block" role="status">{{ online.turnLabel }}</span>
      <span v-else class="bar__block" role="status" :title="liveBlock?.rule">
        {{ liveBlock?.reason ?? advanceLabel }}
      </span>
    </div>

    <BaseButton
      v-if="boardHead"
      variant="ghost"
      size="sm"
      class="bar__menu"
      aria-label="主菜单 · 返回主页面"
      @click="emit('menu')"
      ><span class="bar__menu-mark" aria-hidden="true">☰</span>主菜单</BaseButton
    >
  </div>

  <BasePanel v-else-if="!isFoot" title="流程条（2.2 流程表）">
    <div class="row">
      <BaseTag :kind="gameSession.terminated ? 'danger' : 'info'">{{ flow.formLabel }}</BaseTag>
      <BaseTag kind="neutral">{{ flow.actingSideLabel }}</BaseTag>
      <BaseTag kind="neutral">{{ flow.decisionRoleLabel }}</BaseTag>
      <span class="num">
        回合 {{ gameSession.records?.turn ?? '—' }}({{ workbench.date }})｜先手方
        {{ gameSession.records?.firstPlayer ?? '未判定' }}｜天气
        {{ weatherLabel }}
      </span>
      <span class="num">剧本 {{ setup.scenarioId }}</span>
    </div>

    <!-- 三级：回合 → 阶段 → **环节**（B9：环节由 B8 的状态给出，与"段"分开显示） -->
    <div class="row">
      <BaseTag kind="neutral">阶段 {{ flow.phaseLabel }}</BaseTag>
      <BaseTag :kind="flow.segmentLabel === '（本段无环节）' ? 'neutral' : 'info'">
        环节 {{ flow.segmentLabel }}
      </BaseTag>
      <span class="num">{{ flow.todoLabel }}</span>
      <span class="num">
        阶段 {{ flow.stageIndex === null ? '—' : flow.stageIndex + 1 }} / {{ flow.stageTotal }}
      </span>
    </div>

    <!-- 阻断清单（UI2）：拒绝 / 待答 / 共识未落账 / 存档失败，统一由 flow-model 投影 -->
    <p v-for="(blocker, index) in flow.blockers" :key="index" class="warn">
      <BaseTag
        v-if="blocker.rule !== null"
        :kind="blocker.kind === 'danger' ? 'danger' : 'warning'"
      >
        {{ blocker.rule }}
      </BaseTag>
      {{ blocker.text }}
    </p>

    <!--
      **动作提示带**（方案 §4.5；用户 2026-09-16：「地图窗口上方不应该有消息栏」）
      ⇒ 一行"现在该做什么"，紧跟在"环节"那行下面（原先挂在地图上方）。
      内容取自 `mapView.actionHint`（唯一实现：它手上同时有 workbench 与该店的三个待决提示）。
    -->
    <p class="hint num">
      <BaseTag kind="info">该做什么</BaseTag>
      {{ flow.hint }}
    </p>

    <!-- 教学剧本：单回合的分步提示（仅 panel 形态；bar 形态只留一行） -->
    <IntroTurnGuide />

    <!-- **阶段灯**（不是环节灯）：一个回合的 19 个**段**（先/后手各 A–H + Pre-Turn 2 + 回合结束 1） -->
    <div class="strip">
      <div
        v-for="(step, index) in SOP_STEPS"
        :key="step.id"
        class="strip__cell"
        :class="`strip__cell--${stepState(index)}`"
        :title="`${index + 1}. ${step.label}（${step.rule}）· ${driverLabel(step)}`"
      >
        <span class="strip__role">{{ roleMark(step) }}</span>
        <span class="strip__label">{{ shortLabel(step) }}</span>
        <span class="strip__driver">{{ driverLabel(step) }}</span>
      </div>
    </div>

    <div class="row">
      <BaseButton v-if="showAdvance" variant="primary" size="sm" @click="onAdvance">
        {{ flow.nextActionLabel }}
      </BaseButton>
      <span class="num">{{ flow.advanceLabel }}</span>
      <span v-if="workbench.advanceBlock !== null" class="warn">
        <BaseTag kind="warning" />
        {{ workbench.advanceBlock.reason }}
      </span>
      <!-- 引擎验证页专用：一步一步点，便于逐段核对 -->
      <BaseButton
        v-if="
          props.stepwise &&
          gameSession.session !== null &&
          !gameSession.awaiting &&
          !gameSession.terminated
        "
        variant="secondary"
        size="sm"
        @click="gameSession.stepNow()"
      >
        推进一步（验证用）
      </BaseButton>
      <BaseButton variant="ghost" size="sm" @click="gameSession.resetGame()">重置</BaseButton>
      <label class="field">
        <input v-model="gameSession.earlyDecisionMet" type="checkbox" />
        盘面已达成 5.0b 提前决胜
      </label>
    </div>

    <!-- 审计尾部：自动段与作答都在此留痕 -->
    <details class="more">
      <summary>会话日志（最近 6 条）</summary>
      <p v-for="(entry, index) in logTail" :key="index" class="num">
        <BaseTag kind="neutral">T{{ entry.turn }}</BaseTag>
        {{ entry.phase }}｜{{ entry.side }}｜{{ entry.action }}｜{{ entry.outcome.rule }}
        <template v-if="entry.rolls.length > 0">
          ｜掷骰 {{ entry.rolls.map((roll) => roll.total).join('/') }}
        </template>
      </p>
      <p v-if="logTail.length === 0" class="muted">—</p>
    </details>

    <p v-if="gameSession.error !== null" class="warn">
      <BaseTag kind="danger">{{ gameSession.error.rule }}</BaseTag>
      内核拒绝：{{ gameSession.error.reason }}
    </p>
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

.field {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-muted);
}

.strip {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  margin: var(--space-2) 0;
}

.strip__cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  min-width: 62px;
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--color-rule);
  border-radius: var(--radius-sm);
  background: var(--color-bg-2);
  font-size: var(--text-xs);
  color: var(--color-muted);
}

.strip__cell--done {
  background: var(--color-success-bg);
  color: var(--color-ink);
}

.strip__cell--current {
  border-color: var(--color-accent);
  background: var(--color-panel);
  color: var(--color-ink);
  box-shadow: var(--shadow-sm);
}

.strip__role {
  font-weight: 700;
}

.strip__label {
  white-space: nowrap;
}

.strip__driver {
  font-size: var(--text-xs);
  opacity: 0.8;
}

.more {
  font-size: var(--text-sm);
  color: var(--color-muted);
}

/*
 * B35：地图上方那一条（阶段性关键字，不占纵向空间）
 *
 * 2026-11-26（用户「顶栏收成一行」）：原来是「应用头 49 + 这条 84（两行：47 + 该做什么 24）」= 133px；
 * 现在整条顶栏只有这一行 44px —— 品牌 / 回合 / 决策方 / 阶段轨 + 环节 / 该做什么 / 分数 / 推进 / 主菜单
 * 全部并排，`nowrap` 一律不折行，窄屏靠隐藏次要件（日期 → 提示 → 分数）而不是长高。
 */
.bar {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  column-gap: var(--space-2);
  row-gap: 0;
  height: 44px;
  padding: 0 var(--space-3);
  border-bottom: 1px solid var(--color-rule);
  background: var(--color-panel);
  font-size: 13px;
  line-height: 1.15;
  overflow: hidden;
}

/* 品牌（原来在应用头里，应用头在对局台隐藏后搬到这里） */
.bar__brand {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-2);
  padding-right: var(--space-2);
  border-right: 1px solid var(--color-rule);
  white-space: nowrap;
}

.bar__brand-mark {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border: 1px solid var(--color-command-teal);
  border-radius: var(--radius-sm);
  color: var(--color-command-teal);
  font-family: var(--font-mono);
  font-size: 10px;
}

.bar__brand-title {
  font-size: 13px;
  letter-spacing: 0.04em;
}

.bar__brand-route {
  padding-left: var(--space-2);
  border-left: 1px solid var(--color-rule);
  color: var(--color-muted);
  font-size: 10px;
}

.bar__turn,
.bar__identity {
  display: flex;
  flex: none;
  align-items: baseline;
  gap: var(--space-1);
  padding-right: var(--space-2);
  border-right: 1px solid var(--color-rule);
  white-space: nowrap;
}

.bar__turn strong {
  font-size: 13px;
}

.bar__label,
.bar__date {
  color: var(--color-muted);
  font-size: 10px;
}

.bar__identity strong {
  font-size: 13px;
}

.bar__identity[data-side='axis'] strong,
.bar__axis {
  color: var(--color-command-axis);
}

.bar__identity[data-side='soviet'] strong,
.bar__soviet {
  color: var(--color-command-soviet);
}

.bar__phase {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.bar__track,
.bar__phase-label,
.bar__score,
.bar__actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.bar__track {
  flex: none;
  gap: 2px;
}

.bar__track span {
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  background: var(--color-bg);
  border: 1px solid var(--color-rule);
  border-radius: var(--radius-sm);
  color: var(--color-muted);
  font-family: var(--font-mono);
  font-size: 10px;
}

.bar__track span[aria-current='step'] {
  border-color: var(--color-accent);
  /* UI-1（2026-11-25）：当前步改「品牌红底 + 浅字」——绿底压红字只有 1.19:1，读不出 */
  background: var(--color-accent);
  color: var(--color-on-accent);
  font-weight: 700;
}

.bar__phase-label {
  min-width: 0;
  gap: var(--space-1);
  white-space: nowrap;
}

.bar__phase-label strong {
  font-size: 12.5px;
}

.bar__phase-label > span {
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--color-muted);
  min-width: 0;
}

.bar__phase-label small {
  margin-left: var(--space-1);
  color: var(--color-accent);
}

/* 该做什么：原独占一行（24px），现在挤在同一行右段；放不下就省略（title 仍是全文） */
.bar__status {
  display: flex;
  flex: 0 1 300px;
  align-items: center;
  min-width: 0;
  min-height: 0;
  gap: var(--space-2);
  color: var(--color-muted);
  font-size: 10px;
}

.bar__hint,
.bar__notice {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bar__notice {
  color: var(--color-command-amber);
}

.bar__score {
  flex: none;
  gap: var(--space-1);
  white-space: nowrap;
  font-size: 10px;
}

.bar__score > span {
  padding: 1px var(--space-1);
  border: 1px solid var(--color-rule);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.bar__actions {
  flex: none;
}

.bar__advance {
  white-space: nowrap;
  min-height: 0;
  height: 28px;
  padding: 0 var(--space-3);
  font-size: 12.5px;
}

.bar__advance:not(:disabled) {
  background: var(--color-command-teal);
  color: var(--color-command-bg);
}

.bar__advance:hover:not(:disabled) {
  background: var(--color-command-ink);
}

.bar__menu {
  flex: none;
  height: 26px;
}

.bar__menu-mark {
  margin-right: var(--space-1);
  font-size: 12px;
  line-height: 1;
}

.bar__block {
  max-width: min(320px, 40vw);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-command-amber);
}

/* 一行是有代价的：放不下时按「日期 → 该做什么 → 分数」的顺序让位，高度恒 44 */
@media (max-width: 1240px) {
  .bar__date {
    display: none;
  }
}

@media (max-width: 1080px) {
  .bar__status {
    display: none;
  }
}

@media (max-width: 860px) {
  .bar__score {
    display: none;
  }
}

@media (max-width: 660px) {
  .bar__brand-route {
    display: none;
  }
}

/* v8 底行：22px 高，一条不折行；空档只放报错，控制钉右 */
.foot {
  display: flex;
  align-items: center;
  gap: 0;
  height: 22px;
  min-height: 22px;
  padding: 0 8px;
  overflow: hidden;
  color: var(--color-cold-dim);
  background: var(--color-cold-bar);
  border-top: 1px solid var(--color-cold-line-dim);
  font-size: 11.5px;
  line-height: 22px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.foot__it {
  padding: 0 7px;
}

.foot__it b {
  color: var(--color-cold-ink);
  font-weight: 600;
}

.foot__sep {
  flex: none;
  width: 1px;
  height: 12px;
  margin: 0 3px;
  background: var(--color-cold-line);
}

.foot__gap {
  flex: 1 1 auto;
  min-width: 8px;
}

.foot__err {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 360px;
  overflow: hidden;
  padding: 0 7px;
  color: #e0897c;
  text-overflow: ellipsis;
}

.foot__vp {
  flex: none;
  color: var(--color-cold-dim);
}

@media (max-width: 720px) {
  .foot__it {
    padding: 0 4px;
  }

  .foot__sep {
    margin: 0 1px;
  }
}

/* 动作提示带（一行；与"环节"那一行同一处，见用户口径） */
.hint {
  display: flex;
  align-items: baseline;
  gap: var(--space-1);
  margin: var(--space-1) 0;
  color: var(--color-ink);
}

.muted {
  color: var(--color-muted);
  font-size: var(--text-sm);
  margin: var(--space-1) 0;
}

.warn {
  color: var(--color-accent);
  font-size: var(--text-sm);
  margin: var(--space-1) 0;
}
</style>
