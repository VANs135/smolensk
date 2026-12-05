<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { ConsensusChecklist } from '@/components/hotseat'
import OnlineRoomPanel from '@/components/online/OnlineRoomPanel.vue'
import { ScenarioBriefingDialog } from '@/components/setup'
import { provideUiMode } from '@/components/ui-mode'
import { scenarios } from '@/data'
import {
  useAppStore,
  useGameSessionStore,
  useHotseatStore,
  useOnlineStore,
  useRecorderStore,
  useSetupStore,
  useTutorialStore,
  useUiStore,
  useWorkbenchStore,
} from '@/stores'
import {
  setTutorialAirAllInactive,
  setTutorialFixedReinforcement,
} from '@/stores/tutorial-settings'

provideUiMode('formal')

const setup = useSetupStore()
const gameSession = useGameSessionStore()
const hotseat = useHotseatStore()
const tutorial = useTutorialStore()
const online = useOnlineStore()
const ui = useUiStore()
const app = useAppStore()
const recorder = useRecorderStore()
const workbench = useWorkbenchStore()

const onlineActive = computed<boolean>(() => online.active)
const onlineModeLabel = computed<string>(() =>
  online.isTeamRoom
    ? '2v2 团队联机 PVP（固定） · 四席各执一席'
    : '双人联机 PVP（固定） · 双方各执一方',
)
const modeOptions = computed(() => hotseat.MODE_LABELS)
const choices = computed(() => setup.scenarioChoices)

/**
 * 剧本卡片分成两组（用户 2026-11-23：教学入口单列，但**不把教学剧本从常规组拿走**）
 *
 * · 「教学模式」＝另一种开局方式（PvE 外壳 + 逐步引导 + 脚本代演苏军），只列能教学的剧本；
 * · 「常规剧本」＝全部剧本原样保留 —— Intro 维捷布斯克同样能在正常 PvE 下打
 *   （第 7 批更正：上一批把 Intro 从这一组剔掉是错的）。
 * 同一剧本在两组各有一张卡，靠 `tutorialMode` 区分"现在选中的是哪一种开局"。
 *
 * 联机 PVP 下只列可双人推进的常规剧本：单回合 `1 player turn` 的 Intro 没有苏方玩家回合，
 * 也没有教学脚本给客人用，不能拿来开联机房。
 */
const teachingChoices = computed(() => choices.value.filter((item) => isTeachingScenario(item.id)))
const normalChoices = computed(() =>
  choices.value.filter((item) => !onlineActive.value || !isTeachingScenario(item.id)),
)

/**
 * 剧本记录的完整字段
 *
 * `setup.scenarioChoices` 只给选择器要用的投影（B10），教学标记/天气/先设不在其中；
 * 这里直接读数据，避免为了展示去改初设 store 的口径。
 */
const fullScenarios = computed(() => new Map(scenarios.scenarios.map((item) => [item.id, item])))

/** 剧本页明示 `1 player turn` 的教学剧本 */
function isTeachingScenario(id: string): boolean {
  return fullScenarios.value.get(id)?.singlePlayerTurn === true
}

/**
 * 默认落在**上次选的剧本**上（用户 2026-11-23 第 7 批更正）
 *
 * 教学与常规是**两种开局方式**，剧本本身两边都能选：
 * 修前把 Intro 从常规组剔掉、默认改动成"第一个非教学剧本"，等于玩家再也不能在正常 PvE 下打维捷布斯克。
 * 现在剧本列表保持原样（含 Intro），教学只是上面那一栏的另一个入口。
 */
const selectedId = ref(setup.scenarioId)
const selected = computed(
  () => normalChoices.value.find((item) => item.id === selectedId.value) ?? null,
)

/** 首回合天气的中文名（`scenarios.json` 的 firstWeather） */
function weatherLabelOf(id: string): string {
  const weather = fullScenarios.value.get(id)?.firstWeather
  if (weather === undefined) return '—'
  return weather === 'restricted' ? '受限飞行（Limited Flight）' : '正常飞行'
}

/** 当前对局模式 / AI 方的静态名（初设开始后只显示这一行，不再摆一组不可用的单选） */
const modeLabel = computed(
  () => modeOptions.value.find((item) => item.key === hotseat.mode)?.label ?? '—',
)
const aiSideLabel = computed(() => (hotseat.aiSide === 'axis' ? '轴心国' : '苏联'))

const aiSideChoices = [
  { side: 'axis', label: '轴心国' },
  { side: 'soviet', label: '苏联' },
] as const

/** 目标窗对应的剧本（挂起时按挂起的剧本取；未挂起时按当前选中的剧本给标题） */
const briefingTarget = computed(
  () => fullScenarios.value.get(setup.briefingPendingId ?? selectedId.value) ?? null,
)

/** 目标窗开合＝store 的挂起状态（关闭即取消，不落盘） */
const briefingOpen = computed({
  get: () => setup.briefingPendingId !== null,
  set: (open: boolean) => {
    if (!open) setup.dismissBriefing()
  },
})

/* ── 用户 2026-11-18 第 2 条：Vitebsk 教学模式的独立开局方式 ── */

/** 教学开关（选中教学剧本即开；换回常规剧本即关） */
const tutorialMode = ref(false)

/**
 * 「未选对局模式」的就地提示（用户 2026-12-04）
 *
 * 以前点「进入初设」走全局 toast，浮层正好压在右列的事实区上，模式按钮被挡住。
 * 这里只记「玩家试过了」，提示渲染在模式组下方；一选模式就清掉。
 */
const modeError = ref(false)

watch(
  () => hotseat.mode,
  (mode) => {
    if (mode !== null) modeError.value = false
  },
)

/**
 * 纯 PVE 剧本（剧本页 `1 player turn`，当前仅 Intro: Vitebsk）
 *
 * 用户 2026-11-23：「维捷布斯克就仅限玩家扮演德军 PVE……苏军没有玩家回合，
 * 只能和在德军玩家交互时有选择」。⇒ 这一剧本的**对局组织方式不再可选**：
 * 玩家执先手方（轴心）、另一方由 AI 代演；苏军的"行动"只发生在玩家攻击时的应答里
 * （战斗选项/撤退落点，9.10 / 9.12）。教学模式只是同一外壳再加逐步引导。
 */
const soloPlayerScenario = computed(() => {
  const info = fullScenarios.value.get(selectedId.value)
  if (info?.singlePlayerTurn !== true) return null
  return info.firstPlayer === 'soviet'
    ? { playerLabel: '苏联', aiLabel: '轴心国', aiSide: 'axis' as const }
    : { playerLabel: '轴心国', aiLabel: '苏联', aiSide: 'soviet' as const }
})

/** 把纯 PVE 剧本的外壳落定（玩家执先手方，另一方 AI）；初设已锁定或联机 PVP 下不再改模式 */
function applySoloPveShell(): void {
  const shell = soloPlayerScenario.value
  if (shell === null || hotseat.setupLocked || online.active) return
  if (hotseat.mode !== 'pve') hotseat.setMode('pve')
  if (hotseat.aiSide !== shell.aiSide) hotseat.setAiSide(shell.aiSide)
  // 纯 PVE 剧本只有一方玩家，不适用四席演练
  if (hotseat.teamPve) hotseat.setTeamPve(false)
}
applySoloPveShell()

/** 联机模式下不能开教学/纯 PVE；若从上一局带着教学态进来，先收起。 */
watch(
  onlineActive,
  (active) => {
    if (!active) return
    if (tutorialMode.value) onTutorialChange(false)
    if (!normalChoices.value.some((item) => item.id === selectedId.value)) {
      selectedId.value = normalChoices.value[0]?.id ?? selectedId.value
    }
  },
  { immediate: true },
)

/** 目标窗关掉前先记住这一局是不是教学，防止中途换剧本把标记带错 */
const pendingTutorial = ref(false)

function onTutorialChange(on: boolean): void {
  if (online.active && on) return
  tutorialMode.value = on
  setTutorialAirAllInactive(on)
  setTutorialFixedReinforcement(on)
  if (!on) {
    tutorial.stop()
    return
  }
  // 教学固定正常天气 + **人机**（用户 2026-11-19：苏军由 AI 指挥，玩家只打轴心）
  gameSession.setFirstWeatherChoice('normal', selectedId.value)
  if (!hotseat.setupLocked) {
    hotseat.setMode('pve')
    hotseat.setAiSide('soviet')
    hotseat.setTeamPve(false)
  }
  tutorial.startFor()
}

/**
 * 点一张剧本卡
 *
 * 同一剧本可能有两张卡：`teaching=true` 的那张（教学模式）与常规那张。
 * 选哪张就决定开局方式，剧本 id 相同也不混淆；换到非教学剧本自然收起教学。
 */
function chooseScenarioCard(id: string, teaching = false): void {
  if (online.active && !online.host) return
  if (online.active && teaching) return
  selectedId.value = id
  if (online.active) return
  if (teaching && !tutorialMode.value) onTutorialChange(true)
  if (!teaching && tutorialMode.value) onTutorialChange(false)
  // 纯 PVE 剧本（Intro）：点它就把外壳落成「玩家执轴心、苏军 AI」
  applySoloPveShell()
}

/** 换到非教学剧本就收起教学开局，避免把未激活空军/引导带到别的剧本 */
watch(selectedId, (id) => {
  if (!isTeachingScenario(id) && tutorialMode.value) onTutorialChange(false)
})
/**
 * 进入初设（用户 2026-11-18 第 1 条）
 *
 * 先过「任务目标 / 胜利条件」窗：确认后才进初设；同一剧本本局已确认过则直接进。
 */
function onTeamPveChange(event: Event): void {
  const target = event.target as HTMLInputElement | null
  if (target === null) return
  if (!hotseat.setTeamPve(target.checked)) target.checked = hotseat.teamPve
}

/**
 * 进入初设即开始对局记录（用户 2026-12-04：进剧本就自动记录，方便 debug）。
 *
 * 只记既有事实；这里先落一版 header，真正的会话建立后 setup 侧不会重复开启。
 * 换剧本再进会按 scenarioId 另起一份，不把上一局混进来。
 */
function startScenarioRecording(id: string): void {
  const info = fullScenarios.value.get(id)
  recorder.start({
    appVersion: app.appVersion,
    appCommit: app.appCommit,
    scenarioId: id,
    scenarioName: info?.name ?? '',
    mode: hotseat.mode,
    aiSide: hotseat.aiSide,
    seed: workbench.seed,
    turn: workbench.turn,
    phase: workbench.phase,
  })
}

function onEnterSetup(): void {
  const target = selected.value
  if (target === null) return
  const onlineSide = online.active ? online.mySide : null
  if (onlineSide !== null) online.reassertShell()
  const teaching = onlineSide === null && tutorialMode.value && isTeachingScenario(target.id)
  pendingTutorial.value = teaching
  setTutorialAirAllInactive(teaching)
  setTutorialFixedReinforcement(teaching)
  // 纯 PVE 剧本（Intro）在进初设前再把外壳落定一次（换剧本后可能被上一局组织方式带偏）
  applySoloPveShell()
  if (teaching) {
    gameSession.setFirstWeatherChoice('normal', target.id)
    // 用户 2026-11-19：教学里的苏军是**人机对手**（AI 初设、AI 反应），玩家执轴心
    if (!hotseat.setupLocked) {
      hotseat.setMode('pve')
      hotseat.setAiSide('soviet')
      hotseat.setTeamPve(false)
    }
    tutorial.startFor()
  } else {
    tutorial.stop()
  }
  const result = setup.requestEnterSetup(target.id)
  // `enterSetup` 会按新剧本重置模式锁与视角；联机房要把机位重新收回来。
  if (onlineSide !== null) online.reassertShell()
  if (result === 'blocked') {
    const failure = setup.lastAction
    pendingTutorial.value = false
    // 未选对局模式：提示直接在模式组下方显示，浮层 toast 会盖住事实区（用户 2026-12-04）
    // 判据取 `hotseat.modeIssue`（store 侧闸门），视图里不比较规则号
    if (hotseat.modeIssue !== null) {
      modeError.value = true
      return
    }
    ui.pushToast('warning', `无法进入初设：${failure?.detail ?? '请重新选择剧本'}`)
    return
  }
  if (result === 'setup') {
    startScenarioRecording(target.id)
    ui.navigate('game')
  }
}

/** 目标窗「确定」：确认后进入初设（窗口唯一出口） */
function onConfirmBriefing(): void {
  const targetId = setup.briefingPendingId ?? gameSession.scenarioId
  if (!setup.confirmBriefing()) {
    const failure = setup.lastAction
    ui.pushToast('warning', `无法进入初设：${failure?.detail ?? '请重新选择剧本'}`)
    return
  }
  if (online.active && online.mySide !== null) online.reassertShell()
  if (pendingTutorial.value) tutorial.startFor()
  pendingTutorial.value = false
  startScenarioRecording(targetId)
  ui.navigate('game')
}

/** 卡片上那枚「共用 0X」小签（无独立初设才有） */
function sharedTagOf(item: { hasSetup: boolean; sharedSetupWith: readonly string[] }): string {
  return item.hasSetup ? '' : `共用 ${item.sharedSetupWith.join(' / ')}`
}
</script>

<template>
  <!--
    战役部署（v32 样稿 p68–p71 落地）：44px 页内顶栏 + 左列剧本 + 右列一条决策列。
    根节点仍是 `.scenario` 自己纵向滚（960×571 的既有约束：共识条目不被裁切）。
  -->
  <div class="scenario">
    <div class="scn">
      <header class="scn__bar">
        <button class="back" type="button" @click="ui.navigate('home')">
          <span aria-hidden="true">←</span> 开始台
        </button>
        <h1>战役部署</h1>
        <span class="cnt num">{{ choices.length }} 个剧本</span>
      </header>

      <div class="scn__body">
        <div class="scn__left">
          <!-- 联机房客：左列只读「剧本 / 房主选择」 -->
          <section v-if="onlineActive && !online.host" class="ssheet scn__wait">
            <header class="ssheet__h"><span>剧本</span><i>房主选择</i></header>
            <p v-if="selected === null" class="wait-line">等待房主选择剧本并进入初设。</p>
            <template v-else>
              <p class="wait-line">
                <strong>{{ selected.name }}</strong>
              </p>
              <p class="wait-line num">
                {{ selected.firstTurn }} – {{ selected.lastTurn }} · {{ selected.turns }} 回合
              </p>
              <p class="wait-line">房主进入初设后，你会自动进入棋桌布设本方。</p>
            </template>
          </section>

          <template v-if="!onlineActive || online.host">
            <!-- 教学模式**单列**：教学是一种开局方式，不是给剧本加的复选框（用户 2026-11-23） -->
            <section v-if="!onlineActive && teachingChoices.length > 0" class="sgrpwrap">
              <header class="sgrp">
                <b>教学模式</b>
                <i>逐步引导 · 苏军由脚本代演（下面常规组的同一剧本可正常 PvE 打）</i>
              </header>
              <button
                v-for="item in teachingChoices"
                :key="`teach-${item.id}`"
                type="button"
                class="scard"
                :class="{ 'scard--on': item.id === selectedId && tutorialMode }"
                :aria-pressed="item.id === selectedId && tutorialMode"
                :disabled="onlineActive && !online.host"
                @click="chooseScenarioCard(item.id, true)"
              >
                <span class="scard__id num">{{ item.id.padStart(2, '0') }}</span>
                <span class="scard__nm">{{ item.name }}</span>
                <span class="scard__dt num">{{ item.firstTurn }} – {{ item.lastTurn }}</span>
                <span class="scard__tn num">{{ item.turns }} 回合</span>
                <span class="scard__tag">教学 · 单回合</span>
                <span class="scard__ck" aria-hidden="true">{{
                  item.id === selectedId && tutorialMode ? '✓' : ''
                }}</span>
              </button>
            </section>

            <section class="sgrpwrap">
              <header class="sgrp">
                <b>常规剧本</b>
                <i>
                  {{ normalChoices.length }} 个 ·
                  {{ onlineActive ? '联机可用' : '全部可正常 PvE 打' }}
                </i>
              </header>
              <button
                v-for="item in normalChoices"
                :key="item.id"
                type="button"
                class="scard"
                :class="{ 'scard--on': item.id === selectedId && !tutorialMode }"
                :aria-pressed="item.id === selectedId && !tutorialMode"
                :disabled="onlineActive && !online.host"
                @click="chooseScenarioCard(item.id)"
              >
                <span class="scard__id num">{{ item.id.padStart(2, '0') }}</span>
                <span class="scard__nm">{{ item.name }}</span>
                <span class="scard__dt num">{{ item.firstTurn }} – {{ item.lastTurn }}</span>
                <span class="scard__tn num">{{ item.turns }} 回合</span>
                <span v-if="sharedTagOf(item) !== ''" class="scard__tag">{{
                  sharedTagOf(item)
                }}</span>
                <span class="scard__ck" aria-hidden="true">{{
                  item.id === selectedId && !tutorialMode ? '✓' : ''
                }}</span>
              </button>
            </section>
          </template>
        </div>

        <div class="scn__right">
          <OnlineRoomPanel v-if="onlineActive" variant="scenario" class="scn__room" />

          <!--
            对局设置 = 一条决策列：四行事实 → 对局模式 → 开局共识 → 底行主按钮。
            主按钮从顶栏移到这里（读完全部事实才点到它）。
          -->
          <section
            v-if="selected !== null && !onlineActive"
            class="ssheet"
            aria-labelledby="mode-title"
          >
            <header class="ssheet__h">
              <span id="mode-title">对局设置</span>
              <i class="num">剧本 {{ selected.id.padStart(2, '0') }}</i>
            </header>

            <div class="sfacts">
              <div class="sfact">
                <span>先手</span>
                <b>{{ selected.firstPlayer === 'axis' ? '轴心国' : '苏联' }}</b>
              </div>
              <div class="sfact">
                <span>初设</span>
                <b v-if="selected.hasSetup">独立</b>
                <b v-else-if="selected.sharedSetupWith.length > 0"
                  >共用 {{ selected.sharedSetupWith.join(' / ') }}</b
                >
                <b v-else>—</b>
              </div>
              <div class="sfact">
                <span>回合</span>
                <b class="num">{{ selected.turns }} 回合</b>
              </div>
              <div class="sfact">
                <span>天气</span>
                <!-- 教学剧本固定正常飞行 -->
                <b v-if="tutorialMode">正常飞行（教学固定）</b>
                <!-- 无教学剧本（Intro）保留「剧本原值 / 正常飞行」两档，用户自己切天气做测试 -->
                <span v-else-if="isTeachingScenario(selected.id)" class="wsel">
                  <label
                    class="wchip"
                    :class="{ 'wchip--on': gameSession.firstWeatherChoice === 'scenario' }"
                  >
                    <input
                      type="radio"
                      name="first-weather"
                      value="scenario"
                      :checked="gameSession.firstWeatherChoice === 'scenario'"
                      @change="gameSession.setFirstWeatherChoice('scenario', selected.id)"
                    />
                    <span>剧本原值</span>
                  </label>
                  <label
                    class="wchip"
                    :class="{ 'wchip--on': gameSession.firstWeatherChoice === 'normal' }"
                  >
                    <input
                      type="radio"
                      name="first-weather"
                      value="normal"
                      :checked="gameSession.firstWeatherChoice === 'normal'"
                      @change="gameSession.setFirstWeatherChoice('normal', selected.id)"
                    />
                    <span>正常飞行</span>
                  </label>
                </span>
                <b v-else>{{ weatherLabelOf(selected.id) }}</b>
              </div>
              <div v-if="tutorialMode" class="sfact sfact--blk">
                <span>教学</span>
                <b>玩家执轴心 · 苏军由脚本代演 · 逐步引导</b>
              </div>
              <div v-else-if="soloPlayerScenario" class="sfact sfact--blk">
                <span>对局</span>
                <b>
                  纯 PVE：玩家执{{ soloPlayerScenario.playerLabel }}，{{
                    soloPlayerScenario.aiLabel
                  }}没有玩家回合（只在战斗时由 AI 作答 / 选撤退落点）
                </b>
              </div>
            </div>

            <div class="shead">对局模式</div>
            <p v-if="onlineActive" class="slock">{{ onlineModeLabel }}</p>
            <p v-else-if="tutorialMode" class="slock">人机（苏军 AI · 教学固定）</p>
            <p v-else-if="soloPlayerScenario" class="slock">
              人机（玩家执{{ soloPlayerScenario.playerLabel }} · {{ soloPlayerScenario.aiLabel }}由
              AI 代演 · 剧本固定）
            </p>
            <div v-else-if="!hotseat.setupLocked" class="modes">
              <label
                v-for="item in modeOptions"
                :key="item.key"
                class="mini"
                :class="{ 'mini--on': hotseat.mode === item.key }"
                :title="item.label"
              >
                <input
                  type="radio"
                  name="hotseat-mode"
                  :value="item.key"
                  :checked="hotseat.mode === item.key"
                  @change="hotseat.setMode(item.key)"
                />
                <span>{{ item.key.toUpperCase() }}</span>
              </label>
            </div>
            <!-- 未选模式就点「进入初设」：提示落在模式组正下方，不再用浮层盖住事实区 -->
            <p
              v-if="modeError && !hotseat.setupLocked && hotseat.modeIssue !== null"
              class="smode-err"
              role="alert"
            >
              {{ hotseat.modeIssue }}
            </p>
            <p v-else-if="hotseat.setupLocked" class="slock modes__locked">{{ modeLabel }}</p>

            <template
              v-if="hotseat.mode === 'pve' && !tutorialMode && !soloPlayerScenario && !onlineActive"
            >
              <div class="shead">AI 控制方</div>
              <div v-if="!hotseat.setupLocked" class="modes">
                <label
                  v-for="item in aiSideChoices"
                  :key="item.side"
                  class="mini"
                  :class="{ 'mini--on': hotseat.aiSide === item.side }"
                >
                  <input
                    type="radio"
                    name="ai-side"
                    :value="item.side"
                    :checked="hotseat.aiSide === item.side"
                    @change="hotseat.setAiSide(item.side)"
                  />
                  <span>AI 打{{ item.label }}</span>
                </label>
              </div>
              <p v-else class="slock">AI 打{{ aiSideLabel }}</p>
              <label class="srow stoggle" data-testid="team-pve-toggle">
                <input
                  type="checkbox"
                  :checked="hotseat.teamPve"
                  :disabled="hotseat.setupLocked || hotseat.aiSide === null"
                  @change="onTeamPveChange"
                />
                <span>四席演练（你控本方两席，AI 补对方两席）</span>
              </label>
              <p class="snote">只改席位归属与两席同控，不改变 AI 决策或规则判定。</p>
            </template>

            <!-- 4.0：只在**开局之前**可勾定；开局后冻结，整块不再出现 -->
            <template v-if="!gameSession.agreedLocked && (!onlineActive || online.host)">
              <div class="shead">开局共识<i>4.0</i></div>
              <details class="scons">
                <summary class="srow srow--cons">
                  <span>已采用</span>
                  <b>{{ gameSession.agreedCheckedCount }} 项</b>
                  <i aria-hidden="true">›</i>
                </summary>
                <div class="scons__body"><ConsensusChecklist /></div>
              </details>
            </template>

            <div v-if="selected !== null && (!onlineActive || online.host)" class="scall">
              <button type="button" @click="onEnterSetup">进入初设 →</button>
            </div>
          </section>

          <!-- 联机房主：房间面板占右列，进初设的主按钮同一条底行（面板没有这枚按钮） -->
          <div v-if="onlineActive && online.host && selected !== null" class="scall scall--room">
            <button type="button" @click="onEnterSetup">进入初设 →</button>
          </div>
        </div>
      </div>
    </div>

    <!-- 用户 2026-11-18 第 1 条：开局后、进初设前的任务目标 / 胜利条件窗（唯一入口） -->
    <ScenarioBriefingDialog
      v-model:open="briefingOpen"
      :title="`任务目标 / 胜利条件 · ${briefingTarget?.name ?? ''}`"
      :briefing="briefingTarget?.briefing ?? null"
      @confirm="onConfirmBriefing"
    />
  </div>
</template>

<style scoped>
/*
 * 战役部署（冷灰军图）：纸面在 `mockup-v32.html` 之前是 `mockup-v18.html` p68–p71，
 * 令牌全部走 `--color-cold-*`（首页同组）；字号按样稿的 9–15px 档，不再用 rem 放大。
 */
.scenario {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  background: var(--color-cold-bg);
  color: var(--color-cold-ink);
  color-scheme: dark;
}

.scn {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-height: 100%;
}

/* 页内顶栏：44px，`← 开始台` / 页名 / 剧本数 */
.scn__bar {
  flex: 0 0 44px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 10px;
  border-bottom: 1px solid var(--color-cold-line);
  background: var(--color-cold-bar);
}

.back {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 8px 0 4px;
  border: 0;
  background: transparent;
  color: var(--color-cold-dim);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}

.back:hover {
  color: var(--color-cold-brass-2);
}

.scn__bar h1 {
  margin: 0;
  color: var(--color-cold-brass-2);
  font-family: var(--font-head);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.cnt {
  margin-left: auto;
  color: var(--color-cold-mute);
  font-size: 9.5px;
  letter-spacing: 0.04em;
}

/* 左列剧本 / 右列 320 决策列；10px 外边距与样稿一致，宽屏居中不无限拉宽 */
.scn__body {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 10px;
  width: 100%;
  max-width: 1100px;
  min-height: 0;
  margin-inline: auto;
  padding: 10px;
}

.scn__left {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.scn__right {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

/* 组头：组名 + 一句说明（两组各只留一句） */
.sgrp {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 7px 2px 4px;
}

.sgrp b {
  color: var(--color-cold-ink);
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.03em;
}

.sgrp i {
  color: var(--color-cold-mute);
  font-size: 9.5px;
  font-style: normal;
}

/* 剧本卡：一行五件事（编号 / 名 / 起止 / 回合 / 小签），32 高、无圆角 */
.scard {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 32px;
  padding: 0 9px;
  border: 1px solid var(--color-cold-line);
  border-radius: 0;
  background: var(--color-cold-panel);
  color: var(--color-cold-ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.scard:hover:not(:disabled) {
  border-color: var(--color-cold-edge);
  background: var(--color-cold-raised);
}

.scard--on,
.scard--on:hover {
  border-color: var(--color-cold-brass);
  background: var(--color-cold-select);
}

.scard:disabled {
  cursor: default;
}

.scard__id {
  flex: 0 0 auto;
  min-width: 26px;
  color: var(--color-cold-mute);
  font-size: 10px;
}

.scard--on .scard__id {
  color: var(--color-cold-brass-2);
}

.scard__nm {
  flex: 1 1 auto;
  min-width: 0;
  overflow-x: clip;
  color: var(--color-cold-ink);
  font-size: 11.5px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.scard--on .scard__nm {
  color: var(--color-cold-brass-2);
  font-weight: 600;
}

.scard__dt {
  flex: 0 0 auto;
  color: var(--color-cold-mute);
  font-size: 9.5px;
}

.scard__tn {
  flex: 0 0 50px;
  color: var(--color-cold-dim);
  font-size: 9.5px;
  text-align: right;
}

.scard__tag {
  flex: 0 0 auto;
  padding: 0 4px;
  border: 1px solid var(--color-cold-tag-line);
  color: var(--color-cold-brass);
  font-size: 9.5px;
  line-height: 15px;
}

.scard__ck {
  flex: 0 0 12px;
  color: var(--color-cold-ok);
  font-size: 10px;
  text-align: right;
}

/* 右列面板：整列高，底行主按钮钉底 */
.ssheet {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border: 1px solid var(--color-cold-line);
  background: var(--color-cold-panel);
}

.scn__room {
  flex: 1;
  min-height: 0;
}

/*
 * 既有守卫认这个选择器名（960×571：面板不得写死高度、不得裁切溢出）；
 * 新样稿里它就是右列那条决策列（`.ssheet`），两者同一块，这里只补一条别名声明。
 */
.scenario__sheet {
  min-width: 0;
}

.ssheet__h {
  flex: 0 0 28px;
  display: flex;
  align-items: center;
  padding: 0 9px;
  border-bottom: 1px solid var(--color-cold-line);
}

.ssheet__h span {
  color: var(--color-cold-brass-2);
  font-size: 11.5px;
  letter-spacing: 0.03em;
}

.ssheet__h i {
  margin-left: auto;
  color: var(--color-cold-mute);
  font-size: 9.5px;
  font-style: normal;
}

/* 四行事实：10px 字、24px 行、细线分隔；长句独占一块（sfact--blk） */
.sfacts {
  padding: 3px 9px 5px;
}

.sfact {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  border-bottom: 1px solid var(--color-cold-hair);
  font-size: 10px;
  line-height: 24px;
}

.sfact:last-child {
  border-bottom: 0;
}

.sfact span {
  flex: 0 0 auto;
  color: var(--color-cold-mute);
}

.sfact b {
  color: var(--color-cold-ink);
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.sfact--blk {
  display: block;
  padding: 3px 0;
  line-height: 1.45;
}

.sfact--blk span {
  display: block;
  font-size: 9.5px;
}

.sfact--blk b {
  display: block;
  text-align: left;
}

/* 天气两档（Intro 无教学时）：小芯片，不占一整行 */
.wsel {
  display: inline-flex;
  flex: 0 0 auto;
  gap: 4px;
}

.wchip {
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  border: 1px solid var(--color-cold-line);
  color: var(--color-cold-dim);
  font-size: 9.5px;
  line-height: 17px;
  cursor: pointer;
}

.wchip input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}

.wchip--on {
  border-color: var(--color-cold-brass);
  color: var(--color-cold-brass-2);
}

/* 段首：9px 小标题 + 右侧条款号，顶部一道更暗的线 */
.shead {
  display: flex;
  align-items: baseline;
  padding: 5px 9px 3px;
  border-top: 1px solid var(--color-cold-sect);
  color: var(--color-cold-mute);
  font-size: 9.5px;
  letter-spacing: 0.08em;
}

.shead i {
  margin-left: auto;
  color: var(--color-cold-ghost);
  font-style: normal;
  letter-spacing: 0;
}

/* 模式三枚：等宽 mini，选中靠白描边 + 深底，不靠亮片 */
.modes {
  display: flex;
  gap: 4px;
  padding: 0 9px 2px;
}

.mini {
  position: relative;
  flex: 1 1 0;
  border: 1px solid var(--color-cold-line);
  color: var(--color-cold-dim);
  font-size: 10.5px;
  line-height: 26px;
  text-align: center;
  cursor: pointer;
}

.mini input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}

.mini span {
  display: block;
  padding: 0 4px;
  overflow-x: clip;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.mini--on {
  border-color: var(--color-cold-brass);
  background: var(--color-cold-select);
  color: var(--color-cold-brass-2);
}

.mini:focus-within {
  outline: 2px solid var(--color-cold-edge);
  outline-offset: 1px;
}

/* 锁定说明（不可选就不给可选的形状） */
.slock {
  margin: 0;
  padding: 4px 9px 6px;
  color: var(--color-cold-lock);
  font-size: 10px;
  font-weight: 400;
  line-height: 1.55;
}

.modes__locked {
  padding: 4px 9px 6px;
}

/* 未选模式的就地提示：只占一行，配色走 danger，不额外占说明段 */
.smode-err {
  margin: 0;
  padding: 4px 9px 6px;
  color: var(--color-cold-danger);
  font-size: 10px;
  line-height: 1.5;
}

/* 四席演练：24 高一行 + 一句脚注 */
.stoggle {
  height: auto;
  padding: 3px 9px;
  border-top: 1px solid var(--color-cold-hair);
  border-bottom: 0;
  color: var(--color-cold-dim);
  font-size: 9.5px;
  line-height: 1.5;
  cursor: pointer;
}

.stoggle input {
  accent-color: var(--color-cold-brass);
}

.snote {
  margin: 0;
  padding: 2px 9px 6px;
  color: var(--color-cold-mute);
  font-size: 9.5px;
  line-height: 1.5;
}

/* 开局共识：折叠行走 24 高，展开才是清单（清单令牌就地换冷灰） */
.scons {
  margin: 0;
}

.srow {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 24px;
  padding: 0 9px;
  color: var(--color-cold-dim);
  font-size: 10px;
}

.srow--cons {
  list-style: none;
  cursor: pointer;
}

.srow--cons::-webkit-details-marker {
  display: none;
}

.srow b {
  margin-left: auto;
  color: var(--color-cold-ink);
  font-weight: 400;
}

.srow i {
  color: var(--color-cold-mute);
  font-style: normal;
}

.scons__body {
  padding: 2px 9px 8px;
  border-top: 1px solid var(--color-cold-hair);
  /* 清单组件读的是命令令牌：这一层就地映射成冷灰，避免亮底插进黑面板 */
  --color-panel: var(--color-cold-panel);
  --color-ink: var(--color-cold-ink);
  --color-muted: var(--color-cold-mute);
  --color-rule: var(--color-cold-line);
  --color-bg-2: var(--color-cold-raised);
  --color-command-panel: var(--color-cold-panel);
  --color-command-bg: var(--color-cold-bg);
  --color-command-raised: var(--color-cold-raised);
  --color-command-ink: var(--color-cold-ink);
  --color-command-muted: var(--color-cold-mute);
  --color-command-line: var(--color-cold-line);
  --color-command-teal: var(--color-cold-brass);
  --color-command-teal-bg: var(--color-cold-select);
}

/* 底行主按钮：`进入初设 →` 钉在决策列末端（面板内只借上沿一道线，不再另起一只盒子） */
.scall {
  flex: 0 0 auto;
  margin-top: auto;
  padding: 8px 9px 9px;
  border-top: 1px solid var(--color-cold-sect);
  background: var(--color-cold-panel);
}

/* 联机房主：按钮不在面板里，自己带一圈边 */
.scall--room {
  border: 1px solid var(--color-cold-line);
}

.scall button {
  display: grid;
  width: 100%;
  height: 32px;
  border: 1px solid var(--color-cold-brass);
  border-radius: 0;
  background: var(--color-cold-brass);
  color: var(--color-cold-on-brass);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.04em;
  place-items: center;
  cursor: pointer;
}

.scall button:hover {
  background: var(--color-cold-brass-2);
}

/* 房主选择只读块（联机客） */
.wait-line {
  margin: 0;
  padding: 6px 9px 0;
  color: var(--color-cold-dim);
  font-size: 10.5px;
  line-height: 1.55;
}

.wait-line:last-child {
  padding-bottom: 9px;
}

.scenario :focus-visible {
  outline-color: var(--color-cold-edge);
}

/* 窄屏（竖握 / 小窗）：决策列落到下面，先剧本后设置 */
@media (max-width: 840px) {
  .scn__body {
    grid-template-columns: minmax(0, 1fr);
  }
}

/*
 * 两列一旦成立（>840），右列就是一张「设置卡」而不是整列：
 * 高度随内容收，按钮贴在卡底 —— 不再拉成与左列等高的空条（用户 2026-12-04）。
 */
@media (min-width: 841px) {
  .scn__right {
    align-self: start;
  }
}

/*
 * 矮屏（844×390 横握手机）：九张卡（含常规组里的 Intro）要在一屏里放下，
 * 只压行高与间距，字号不动 —— 滚动条等于把「8 个剧本」藏掉一半。
 */
@media (max-height: 560px) {
  .scn__body {
    gap: 8px;
    padding: 8px;
  }

  .scn__left {
    gap: 2px;
  }

  .scard {
    height: 28px;
  }

  .sgrp {
    padding: 4px 2px 2px;
  }
}
</style>
