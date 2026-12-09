<!-- 对局台宿主：地图 / 抽屉 / 会话同屏；拆分另案 -->
<script setup lang="ts">
/* eslint-disable max-lines */
import { computed, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, watch } from 'vue'

import { BaseButton, PANEL_FLAT } from '@/components/base'
import { AirPanel } from '@/components/air'
import { BarragePanel } from '@/components/barrage'
import { OpsFlowPanel } from '@/components/ops'
import { CombatPanel, AttackingStackPanel } from '@/components/combat'
import { ContainersPanel, DeadPileActionDock } from '@/components/containers'
import { ExclusiveRulesPanel } from '@/components/exclusive'
import {
  ActionFeedbackStrip,
  BoxCard,
  ChartTableDrawer,
  DecisionQueue,
  EdgeBandTag,
  GearMenu,
  HotkeyHelpPanel,
  MapActionPopover,
  OverstackPanel,
  StatusMenu,
  StatusRecordPanel,
  StatusVictoryPanel,
  UnitPanel,
} from '@/components/game'
import type { StatusView } from '@/components/game/status-view'
import { statusHeadTitleOf } from '@/components/game/status-view'
import type { AuxCardView } from '@/stores/containers'
import { MapCanvas, MapDock } from '@/components/map'
import { MovePanel } from '@/components/move'
import OnlineRoomPanel from '@/components/online/OnlineRoomPanel.vue'
import { FuelPanel } from '@/components/fuel'
import { BreakoutPanel } from '@/components/breakout'
import { ReinforcementPanel } from '@/components/reinforcement'
import {
  FlowStrip,
  PhaseToast,
  QuestionPrompt,
  SettlementLogPanel,
  TerminationNotice,
} from '@/components/session'
import { SupplyPanel } from '@/components/supply'
import SupplyPhasePanel from '@/components/supply/SupplyPhasePanel.vue'
import { TutorialGuide } from '@/components/tutorial'
import { provideUiMode } from '@/components/ui-mode'
import { useBoxRail, useTopBoxRail, type TopBoxButton } from '@/components/game/box-rail'
import { useOnlineTableIsolation } from '@/components/game/online-isolation'
import { VictoryDialog } from '@/components/victory'
import type { HexRef } from '@/data'
import HexInfoBox from '@/components/game/HexInfoBox.vue'
import StackTray from '@/components/game/StackTray.vue'
import type { EdgeBoxId } from '@/engine/rules'
import type { CounterBoxTarget } from '@/stores/map-view'
import { DEFAULT_MAP_LAYERS, type EdgeBandPiece } from '@/render/map-render'
import {
  useAppStore,
  useContainersStore,
  useGameSessionStore,
  useHotkeyStore,
  useHotseatStore,
  useMapViewStore,
  useOnlineStore,
  useRecorderStore,
  useSetupStore,
  useThemeStore,
  useTutorialStore,
  useUiStore,
  useWorkbenchStore,
} from '@/stores'
import { TUTORIAL_VIEW_RANGE } from '@/stores/tutorial'
import { unionHexRange } from '@/render/map-layout'
import type { HexRange } from '@/render/map-layout'

import type { AiControlMode } from '@/ai/policy'
import { createAiPlayLoop } from './ai-play'
import { useAutosave } from './use-autosave'
import { useTeamPveSeats, useOnlineInterceptionDrawer } from './use-team-pve-seats'
import { isAndroidPlatform } from '@/shared/platform'
import { downloadTextFile } from '@/shared/download'
import type { RecorderSessionSummary } from '@/stores/recorder'

/** 安卓壳专用布局开关：教学卡内联顶栏（桌面保持悬浮独立卡） */
const androidUi = isAndroidPlatform()

/**
 * v8 顶栏（2026-12-02）：盒入口、抽屉入口与栏底三枚全部搬进 44px 图标带 ⇒
 * 旧的「三枚文字盒标记」不再保留；gear 只留三行菜单（表 / 存读档 / 退出对局）。
 */
const quickMenu = ref(false)

/** 盒面浮窗（点盒图标 ⇒ setPopupCard；BoxCard 只在安卓壳内作隐藏挂载） */
const quickBoxCard = ref<AuxCardView | null>(null)

function closeQuickBox(): void {
  containers.setPopupCard(null)
  quickBoxCard.value = null
}

function openQuickDrawer(next: TableDrawer): void {
  openDrawer(next)
  quickMenu.value = false
}

function openSaveFromMenu(): void {
  ui.openSaveDialog()
  quickMenu.value = false
}

const workbench = useWorkbenchStore()
const mapView = useMapViewStore()
const containers = useContainersStore()
const tutorial = useTutorialStore()
const hotkeys = useHotkeyStore()
const setup = useSetupStore()
const gameSession = useGameSessionStore()
const hotseat = useHotseatStore()
const online = useOnlineStore()
const theme = useThemeStore()

const ui = useUiStore()
const app = useAppStore()
const recorder = useRecorderStore()

provideUiMode('formal')
/** v8：抽屉内层一律扁平小节（BasePanel 不再各画一张卡） */
provide(PANEL_FLAT, true)

/**
 * AI 控制方（2026-11-09：由选剧本时定下的对局模式推出，顶栏不再给开关）
 *
 *   · PVE + AI 方已定 ⇒ AI 打该方；
 *   · PVP / solo / 未定 ⇒ `off`（双方都由人操作）。
 * 规则边界：这只是"谁操作哪一方"的组织方式；AI 仍只走既有具名入口，判据全在引擎。
 */
const aiControlMode = computed<AiControlMode>(() =>
  hotseat.mode === 'pve' && hotseat.aiSide !== null ? hotseat.aiSide : 'off',
)
const aiWaiting = ref('')
const aiPlay = createAiPlayLoop({
  context: () => ({ workbench, session: gameSession, setup }),
  control: () => aiControlMode.value,
  waiting: aiWaiting,
  log: (text, rule) => workbench.pushLog('danger', text, rule),
})

const { modeLabel, teamPveSeatText } = useTeamPveSeats()

/**
 * 继续闸门：读档后模式未设置（或 PVE 缺 AI 方）⇒ 必须先重选才能继续
 *
 * 选择前：`aiControlMode` 为 `off`（AI 不接管）、`hotseatEnabled` 为 false（不按 PVP 遮屏）。
 * 只是对局组织方式，不参与规则判定。
 */
const modeGate = computed<boolean>(() => gameSession.session !== null && hotseat.modeGateNeeded)
const gateSides = [
  { side: 'axis', label: '轴心国' },
  { side: 'soviet', label: '苏联' },
] as const

// 模式在选剧本页定下、进初设即锁定 ⇒ 进棋桌时按当前模式启动（PVE 才有 AI）
watch(aiControlMode, () => aiPlay.restart(), { immediate: true })

useAutosave(gameSession, workbench)

interface MapBridge {
  zoomIn: () => void
  zoomOut: () => void
  fitToWindow: () => void
  hexToWindow: (hex: HexRef) => { x: number; y: number }
  /** 把某格带进画面（教学换步时用；已在画面内则不动） */
  ensureHexVisible: (hex: HexRef) => void
}

type TableDrawer = 'status' | 'charts' | 'log' | 'settings' | 'box'

const drawers = [
  { id: 'status', label: '战况', icon: 'M3 12h4l3-7 4 14 3-7h4' },
  { id: 'charts', label: '表', icon: 'M4 4h16v16 M4 10h16 M10 4v16' },
  { id: 'log', label: '战报', icon: 'M6 3h9l3 3v15H6z M9 10h6 M9 14h6 M9 17h4' },
  { id: 'settings', label: '设置', icon: 'M4 7h16 M4 17h16 M9 4v6 M15 14v6' },
] as const

/**
 * 左栏主列（抽屉开关）：2026-12-03（p49/p50）「表」并入设置菜单，顶栏只留战况 / 战报；
 * 「设置」仍与存档、撤销一起收在最右。
 */
const railDrawers = drawers.filter((item) => item.id !== 'settings' && item.id !== 'charts')

/** 左栏盒组（2026-11-26）：分组逻辑与图标在 `components/game/box-rail.ts`（隔离口径单独守），这里只拿成品 */
const boxRail = useBoxRail()
const { onlineSpectating, onlineWaiting, boxRailGroups, tableOverlay } = useOnlineTableIsolation(
  boxRail.groups,
)
const boxAnchorCards = computed(() => boxRailGroups.value.flatMap((group) => group.cards))

/** p49/p50：顶栏盒组只列当前可见方（本地跟决策方，联机跟固定观察方）；容量轨另起一段 */
const topBoxRail = useTopBoxRail()
const { buttons: topBoxButtons, capacityCard, iconPath: topBoxIconPath } = topBoxRail
const boxSheetId = ref<string | null>(null)
const boxSheetTitle = ref('盒')

const layers = [
  { key: 'image', label: '扫描图' },
  { key: 'grid', label: '网格' },
  { key: 'labels', label: '格号' },
  { key: 'edges', label: '河 / 路 / 铁' },
  { key: 'control', label: '控制标记' },
] as const

const mapRef = ref<MapBridge | null>(null)
/** v8 底行流程条：顶栏推进图标复用它的同一套「能不能推 / 推到哪」判定 */
const flowStrip = ref<InstanceType<typeof FlowStrip> | null>(null)

/*
 * P-13：阶段切换中央提示
 *
 * 只在 turn + phase + activeSide 这一组真变时弹，不跟段内换环节；显示期
 * pointer-events:none（见 PhaseToast），地图与顶栏照常可点。初次挂载先压住，
 * 避免读档/进桌面就补弹；连续切段只替换当前一条并从 0 计时。
 */
const phaseToastText = ref<string | null>(null)
const phaseToastSeq = ref(0)
const phaseToastArmed = ref(false)
let phaseToastTimer: ReturnType<typeof setTimeout> | null = null

const phaseName = computed<string>(() => {
  const phase = gameSession.records?.phase ?? workbench.phase
  if (phase === 'preTurn') return '回合准备'
  if (phase === 'turnEnd') return '回合结束'
  return workbench.PHASE_LABELS[phase] ?? phase
})

const phaseToastKey = computed<string>(() => {
  const side = workbench.activeSide === 'axis' ? '轴心' : '苏联'
  return `${workbench.turn}|${phaseName.value}|${workbench.activeSide}|${side}`
})

function clearPhaseToast(): void {
  if (phaseToastTimer !== null) {
    clearTimeout(phaseToastTimer)
    phaseToastTimer = null
  }
  phaseToastText.value = null
}

watch(phaseToastKey, () => {
  if (!phaseToastArmed.value || !setup.finished || gameSession.terminated) return
  const side = workbench.activeSide === 'axis' ? '轴心' : '苏联'
  phaseToastText.value = `${side} · ${phaseName.value}`
  phaseToastSeq.value += 1
  if (phaseToastTimer !== null) clearTimeout(phaseToastTimer)
  phaseToastTimer = setTimeout(() => {
    phaseToastText.value = null
    phaseToastTimer = null
  }, 1400)
})

onMounted(() => {
  void nextTick(() => {
    phaseToastArmed.value = true
  })
})

onBeforeUnmount(clearPhaseToast)

/** 教学模式指格子时用的地图桥（窗口坐标；没挂地图就退回不画环） */
function tutorialHexToWindow(hex: HexRef): { x: number; y: number } | null {
  return mapRef.value?.hexToWindow(hex) ?? null
}

/**
 * 教学视野：只铺本模式实际用到的那片地图（2026-12-04 用户第 3 条）
 *
 * 非教学局给 null ⇒ 地图照旧整幅适配；教学局把范围外的地块压暗，也限制视口不越界。
 * 增援段的补给是从地图边缘的补给源进场的（1.3 一带），在作战区之外；只铺作战区会让
 * 那一步的高亮格落在压暗区外面，环画到屏外、玩家也无处可点 ⇒ 把当前目标格并进范围。
 */
const tutorialViewRange = computed<HexRange | null>(() => {
  if (!tutorial.active) return null
  const hex = tutorial.currentStep?.target.hex
  if (hex === undefined) return TUTORIAL_VIEW_RANGE
  return unionHexRange(TUTORIAL_VIEW_RANGE, {
    minCol: hex.col,
    maxCol: hex.col,
    minRow: hex.row,
    maxRow: hex.row,
  })
})

/** 教学换步时把目标格拉进画面（已在画面内则不动） */
function tutorialRevealHex(hex: HexRef): void {
  mapRef.value?.ensureHexVisible(hex)
}

// 进/出教学时重新取景（教学区 = 只铺这块地图；退出即回整幅）
watch(tutorialViewRange, () => {
  void nextTick(() => mapRef.value?.fitToWindow())
})

const mapLayerToggles = reactive({ ...DEFAULT_MAP_LAYERS })
const drawer = ref<TableDrawer>('status')
const openedDrawers = reactive(new Set<TableDrawer>())
/** p23：战况图标先出 168 菜单，点什么再开对应 sheet；不再把整本战况常驻在一扇窗里 */
const statusMenu = ref(false)
const statusView = ref<StatusView>('record')
const statusHeadTitle = computed(() => statusHeadTitleOf(statusView.value))
const session = computed(() => mapView.session)
/**
 * 2026-12-09（用户）：战斗相关的两块浮层都贴屏幕左边——
 *   ① 开战前的「进攻堆叠」阵列；② 开战后的战斗窗。
 * 左侧一旦有浮层，左上角的格盒就要让位（否则会压在面板标题栏上）。
 */
const combatLeftDock = computed(
  () =>
    session.value?.kind === 'combat' ||
    (!onlineSpectating.value &&
      workbench.combatPickActive &&
      workbench.combatState === null &&
      workbench.combatAttackerIds.length > 0),
)
/**
 * 用户 2026-11-13：空军任务窗按三面板给标题（① 选飞机发起 → ② 结算任务 → ③ 返航），
 * 不再用引擎七步的措辞（空战 / 拦截 / 防空是窗内的即时裁定，不单独当一步）。
 */
const airStageTitle = computed(() => {
  const step = workbench.airState?.step
  if (step === 'returnToBase') return '返航'
  if (step === 'resolveMission') return '结算任务'
  return '选飞机发起任务'
})
/**
 * 2026-12-05（用户）：「移动窗只留一个小窗口、两个按钮」——
 * 移动/突袭不再分「430 结算抽屉」与「完整操作链」两套，统一收成一条收束条
 * （`MovePanel`）；取子、放下、参突拆分都在下方堆叠栏里点。
 */
const sessionTitle = computed(() => {
  const current = session.value
  if (current === null) return ''
  /*
   * C2（用户 2026-11-17 实走）：空军三面板副题只属于 `kind === 'air'`。
   * 修前 `kind === 'ops'` 也拼了 `airStageTitle` ⇒ 地面炮击窗写成
   * 「炮击（10.1） · 格 10.28 · 选飞机发起任务」。ops 自带「格 X · 任务」标题，不再加副题。
   */
  if (current.kind === 'air') return `${current.title} · ${airStageTitle.value}`
  return current.title
})

/** p47：展开的卡只覆盖死亡堆时，动作窗走紧凑阵列版，而不是整块 ContainersPanel */
const deadPileDock = computed(
  () =>
    session.value?.kind === 'containers' &&
    containers.openCardNeedsWindow &&
    (containers.openCardBoxKinds?.includes('deadPile') ?? false),
)
const panelCollapsedOnEnter = hotkeys.panelCollapsed
/** v32：增援 sheet 的副题按**当前会话块**走（慢动员 / 当日援军与随机事件 / 重建与整编） */
const REINFORCE_SUBTITLE: Readonly<Record<string, string>> = {
  'reinforce:arrival': '当日援军与随机事件',
  'reinforce:roll': '当日援军与随机事件',
  'reinforce:frontalReserves': '当日援军与随机事件',
  'reinforce:slow': '慢动员',
  'reinforce:endRebuild': '重建与整编',
}
const sessionSubtitle = computed(() => {
  const current = session.value
  if (current === null) return ''
  if (current.kind !== 'reinforce') return current.subtitle
  return REINFORCE_SUBTITLE[mapView.sessionStep?.id ?? ''] ?? current.subtitle
})
function openDrawer(next: TableDrawer): void {
  statusMenu.value = false
  drawer.value = next
  openedDrawers.add(next)
  hotkeys.panelCollapsed = false
}
useOnlineInterceptionDrawer(openDrawer)

/** p23：点战况图标出菜单；再点同一图标收起；菜单项负责开 sheet */
function toggleStatusMenu(): void {
  if (!hotkeys.panelCollapsed && drawer.value === 'status') {
    hotkeys.panelCollapsed = true
    statusMenu.value = false
    return
  }
  statusMenu.value = !statusMenu.value
}

/** p23：菜单项 → 对应 sheet；窗头副题随选项换，窗宽由视图决定 */
function openStatusView(view: StatusView): void {
  statusView.value = view
  openDrawer('status')
}

/*
 * 2026-11-25：盒面常驻地图下方（托盘只剩盒段），重建教学的「开盒 / 关盒」不再需要代劳——
 * 引导只指卡头，玩家不必在抽屉与地图之间来回切。原 `openDrawer('cards')` 的自动开合已删。
 */

function toggleDrawer(next: TableDrawer): void {
  if (!hotkeys.panelCollapsed && drawer.value === next) {
    hotkeys.panelCollapsed = true
    return
  }
  openDrawer(next)
}

/**
 * 2026-12-05：顶栏只剩三枚盒，全部落在**盒卡**上（死人堆 / 地图外空军盒 / 地图外盒）。
 * 点开＝`setPopupCard`；死人堆卡里点单位 → 重建环节照旧可放到图上（行为未改）。
 */
function openTopBox(button: TopBoxButton): void {
  const card = containers
    .cardViewsOf(topBoxRail.side.value)
    .find((item) => item.boxKind === button.cardKind)
  if (card !== undefined) containers.setPopupCard(card.id)
}

/** 抽屉标题：普通抽屉取 `drawers`，单盒抽屉取当次点的盒名 */
const drawerTitle = computed<string>(() => {
  if (drawer.value === 'status') return statusHeadTitle.value
  if (drawer.value === 'box') return boxSheetTitle.value
  return drawers.find((item) => item.id === drawer.value)?.label ?? ''
})

watch(
  () => hotkeys.panelCollapsed,
  (collapsed) => {
    if (!collapsed) openedDrawers.add(drawer.value)
  },
)
watch(
  () => hotkeys.helpOpen,
  (open) => {
    if (open) openDrawer('settings')
  },
)

/**
 * ⑧ 对局记录（用户回报 BUG 用）
 *
 * 只把**既有事实**投给记录器（日志/结算/回合阶段环节/行动方）；不写规则判断、
 * 不写对局存档、不发网络请求。日志进本机 IndexedDB，刷新后自动恢复；
 * 进入初设即自动开启（ScenarioSetupView；setup 建会话兜底），
 * 导出走浏览器下载（桌面 WebView 同样落到下载目录），且**下载不停止记录**。
 */
const canRecord = computed<boolean>(
  () => recorder.hasLog || recorder.active || gameSession.session !== null,
)
const recordStatus = computed<string>(() =>
  recorder.active ? `自动记录中 ${recorder.count} 条` : `已保留 ${recorder.count} 条`,
)
/** 上一份的悬停说明：什么时候结束的（正排只留剧本名 + 条数，省宽度） */
function previousRecordHint(item: RecorderSessionSummary): string {
  const at = new Date(item.endedAt)
  const stamp = Number.isNaN(at.getTime())
    ? ''
    : `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(
        at.getDate(),
      ).padStart(2, '0')} ${String(at.getHours()).padStart(2, '0')}:${String(
        at.getMinutes(),
      ).padStart(2, '0')}`
  return [item.scenarioName, item.mode?.toUpperCase(), `${item.count} 条`, stamp]
    .filter((part) => part !== undefined && part !== '')
    .join(' · ')
}
/** 上一份正排：剧本名（没有就退回对局模式）+ 条数 —— 一行够宽，其余进 title */
function previousRecordLabel(item: RecorderSessionSummary): string {
  const name = item.scenarioName !== '' ? item.scenarioName : (item.mode?.toUpperCase() ?? '上一局')
  return `${name} · ${item.count} 条`
}

/** 存成文件；任何异常都吞掉（导出失败不得影响对局） */
function saveRecordingFile(file: { filename: string; text: string }): void {
  downloadTextFile(file)
}

/** 下载当前快照；记录继续写，玩家可以随时反复下载 */
async function downloadRecording(): Promise<void> {
  if (!canRecord.value) return
  // IndexedDB 恢复是异步的；先等恢复与待写队列落完，避免导出半份
  await recorder.whenReady()
  // 读档等路径不一定经过 setup 的开局钩子；确实没有日志时才兜底开启
  if (!recorder.hasLog) startRecording()
  const file = recorder.snapshot()
  if (file !== null) saveRecordingFile(file)
}

/** 下载「上一份」：刷新 / 换剧本前那一局（只留一份，下载是有用的，留多份没意义） */
async function downloadPreviousRecording(): Promise<void> {
  await recorder.whenReady()
  const file = recorder.previousSnapshot()
  if (file !== null) saveRecordingFile(file)
}

/** 记录器开局：从会话状态取种子与轮次，保证一条日志对应一局 */
function startRecording(): void {
  const state = gameSession.session?.state
  if (state === undefined) return
  recorder.start({
    appVersion: app.appVersion,
    appCommit: app.appCommit,
    scenarioId: gameSession.scenarioId,
    scenarioName: gameSession.scenarioInfo?.name ?? '',
    mode: hotseat.mode,
    aiSide: hotseat.aiSide,
    seed: state.rng.seed ?? null,
    turn: workbench.turn,
    phase: workbench.phase,
  })
}

// 读档 / 非 setup 路径进入棋桌时，会话已存在但记录器还没开
watch(
  () => gameSession.session,
  (session) => {
    if (session !== null && !recorder.active) startRecording()
  },
  { immediate: true },
)

const mapCounterDrag = ref<string | null>(null)
const airBoxMenu = ref<{ id: string; x: number; y: number } | null>(null)
/*
 * 2026-11-26（用户第 1 条）：地图右下的 `gt__box-targets` 整条删掉 —— 空军槽搬进
 * `DecisionQueue` 底栏（面板内 40 槽 + 名册内联）。这里只留**拖放命中**：拖着一枚算子时
 * 才需要知道能落进哪些盒（落点是面板里那枚 `data-counter-box="air"` 的槽）。
 */
const boxDropTargets = computed<readonly CounterBoxTarget[]>(() =>
  mapCounterDrag.value === null ? [] : mapView.counterBoxTargets(mapCounterDrag.value),
)
watch(
  () => setup.scenarioId,
  () => {
    airBoxMenu.value = null
    mapCounterDrag.value = null
    edgeBandChoice.value = null
  },
)

function onMapContext(
  hex: HexRef | null,
  world: { x: number; y: number },
  anchor: { x: number; y: number },
  scale: number,
): void {
  airBoxMenu.value = null
  if (!setup.finished && hex !== null) {
    const counter = mapView.counterForBoxAt(hex, world, scale)
    if (counter?.targets.includes('air')) {
      airBoxMenu.value = {
        id: counter.id,
        x: Math.max(8, Math.min(anchor.x, window.innerWidth - 220)),
        y: Math.max(8, Math.min(anchor.y, window.innerHeight - 42)),
      }
      return
    }
  }
  mapView.onHexContext(hex, world, anchor, scale)
}

function onCounterDrop(
  id: string,
  point: { x: number; y: number },
  hex: HexRef | null,
  path: readonly HexRef[] = [],
): void {
  const target = document
    .elementFromPoint(point.x, point.y)
    ?.closest<HTMLElement>('[data-counter-box]')
  const box = boxDropTargets.value.find((item) => item === target?.dataset.counterBox)
  if (box !== undefined) {
    mapView.dropCounterInBox(id, box)
    return
  }
  // H1：拖到图外（hex === null）不落子；地图内则等同点该格（拒绝原因也同源）
  if (hex === null) return
  const anchor = mapRef.value?.hexToWindow(hex) ?? point
  mapView.dropMovingCounterAt(id, hex, anchor, path)
}

function submitAirBoxMenu(): void {
  const menu = airBoxMenu.value
  airBoxMenu.value = null
  if (menu !== null) mapView.dropCounterInBox(menu.id, 'air')
}

/* ── 专规 1.4b：点地图外侧的入盒带 ⇒ 费用二选一（1 MP / 1 铁路运力） ── */

const edgeBandChoice = ref<{
  box: EdgeBoxId
  hex: HexRef
  hexText: string
  label: string
  x: number
  y: number
} | null>(null)

/**
 * 点带：只有**该格站着可入盒的算子**时才弹费用签（否则整条带只是灰虚线，
 * 点了不该冒出「点了没反应」的小签）；小签落在带的右下方，不压住那条带。
 */
function onEdgeBandClick(piece: EdgeBandPiece): void {
  if (onlineSpectating.value) return
  const seat = containers.edgeBoxBandSeats.find(
    (item) =>
      item.box === piece.box && item.hex.col === piece.hex.col && item.hex.row === piece.hex.row,
  )
  if (seat === undefined || seat.units.length === 0) {
    edgeBandChoice.value = null
    return
  }
  const unit = workbench.units.find((item) => item.instanceId === seat.units[0])
  const at = mapRef.value?.hexToWindow(piece.hex) ?? { x: 0, y: 0 }
  edgeBandChoice.value = {
    box: piece.box,
    hex: { ...seat.hex },
    hexText: `${seat.hex.col}.${seat.hex.row}`,
    label: unit?.name ?? '',
    x: Math.max(8, Math.min(at.x + 16, window.innerWidth - 230)),
    y: Math.max(8, Math.min(at.y + 16, window.innerHeight - 96)),
  }
}

function chooseEdgeBandCost(useRailCap: boolean): void {
  const choice = edgeBandChoice.value
  edgeBandChoice.value = null
  if (choice === null || onlineSpectating.value) return
  containers.enterEdgeBoxAtHex({ box: choice.box, hex: choice.hex, useRailCap })
}

function onHexClick(hex: HexRef, world: { x: number; y: number }, scale: number): void {
  airBoxMenu.value = null
  const anchor = mapRef.value?.hexToWindow(hex) ?? { x: 0, y: 0 }
  mapView.onHexClick(hex, anchor, world, scale)
}

function onHexHover(hex: HexRef | null): void {
  workbench.setHoverHex(hex)
}

/**
 * H2：悬停预览文本＝MP 预览 + 12.6「实时线与标记不一致」一行（原先烘在每枚 token 的 tip 里
 * ⇒ 任意换格都重算全军补给 + 两侧铁路 BFS，单步 ~175 ms；现改为悬停这一格现算）。
 */
const hoverPreviewText = computed(() => {
  if (onlineSpectating.value) return null
  const hex = workbench.hoverHex
  if (hex === null) return null
  const parts = [workbench.hoverPreviewAt(hex), mapView.supplyLineHintAt(hex)].filter(
    (part): part is string => part !== null,
  )
  return parts.length === 0 ? null : parts.join('｜')
})

/** H3：双击算子 —— 常用动作全在 map-view 里判（本视图只转一手） */
function onHexDoubleClick(hex: HexRef, world: { x: number; y: number }, scale: number): void {
  mapView.onHexDoubleClick(hex, world, scale)
}

onMounted(() => {
  hotkeys.panelCollapsed = true
  setup.ensureSetupLoaded()
  hotkeys.bind()
  hotkeys.setViewBridge({
    zoomIn: () => mapRef.value?.zoomIn(),
    zoomOut: () => mapRef.value?.zoomOut(),
    fit: () => mapRef.value?.fitToWindow(),
    closePopup: () => {
      if (airBoxMenu.value !== null) {
        airBoxMenu.value = null
        return true
      }
      if (mapView.popup === null) return false
      mapView.closePopup()
      return true
    },
    collapseStack: () => mapView.collapseStack(),
    cancelSession: () => mapView.cancelSession(),
  })
})

onBeforeUnmount(() => {
  aiPlay.stop()
  hotkeys.panelCollapsed = panelCollapsedOnEnter
  hotkeys.unbind()
  hotkeys.setViewBridge(null)
})
</script>

<template>
  <div class="gt">
    <!--
      v8 主视图顶栏（44px，2026-12-02）：一枚推进钉左，盒组按方着色，分隔线分段，
      战况/表/战报/撤回随后，设置钉最右（点开三行菜单）。左栏 46px 与顶部文本流程条一并删除。
    -->
    <header class="gt__band" aria-label="棋桌工具带">
      <!--
        初设期不摆推进（2026-12-05 用户：初设阶段只允许一枚开局按钮）：
        未开局时这枚点了只是「定位初设、聚焦底栏初设窗」，与底栏「开始对局 / 完成初设」
        争同一件事；初设窗本身常驻，故直接收掉，开局后再出现（推进/连跑）。
        判据只能用 `setup.finished`：对局里大多数时刻 `session === null`（没有待决会话），
        拿会话当"已开局"会把整局的对局推进按钮都吞掉（2026-12-05 实测）。
        只读端（联机非本方写权）一律不摆：那枚会替对手结束环节。
      -->
      <button
        v-if="setup.finished && !onlineSpectating"
        type="button"
        class="gt__band-adv"
        title="推进到下一环节"
        aria-label="推进到下一环节"
        @click="flowStrip?.advanceNow()"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M7 3h10v3l-3 4v3l3 4v3H7v-3l3-4v-3l-3-4z" />
        </svg>
      </button>

      <!--
        p49/p50：顶栏只摆当前可见方的盒组（轴 5 枚 / 苏 6 枚），容量轨单独隔 22px；
        本地跟决策方，联机跟固定观察方；不再把轴/苏两组同时铺，也不再把「表」放在主列（表并入设置菜单）。
      -->
      <div class="gt__band-boxes" :data-side="topBoxRail.side.value">
        <button
          v-for="item in topBoxButtons"
          :key="item.key"
          type="button"
          class="gt__band-box"
          :title="item.label"
          :aria-label="item.label"
          @click="openTopBox(item)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path :d="topBoxIconPath(item.icon)" />
          </svg>
        </button>
      </div>

      <i class="gt__band-sep gt__band-sep--gap" aria-hidden="true" />

      <button
        v-if="capacityCard !== null"
        type="button"
        class="gt__band-box"
        :title="capacityCard.name"
        :aria-label="capacityCard.name"
        @click="containers.setPopupCard(capacityCard.id)"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path :d="topBoxIconPath('capacity_track')" />
        </svg>
      </button>

      <i class="gt__band-sep gt__band-sep--gap" aria-hidden="true" />

      <button
        v-for="item in railDrawers"
        :key="item.id"
        type="button"
        class="gt__band-btn"
        :title="item.label"
        :aria-label="item.label"
        :aria-expanded="
          item.id === 'status'
            ? statusMenu || (!hotkeys.panelCollapsed && drawer === 'status')
            : !hotkeys.panelCollapsed && drawer === item.id
        "
        :aria-controls="
          item.id === 'status' ? 'table-status-menu table-drawer-status' : 'table-drawer-' + item.id
        "
        @click="item.id === 'status' ? toggleStatusMenu() : toggleDrawer(item.id)"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path :d="item.icon" />
        </svg>
      </button>

      <i class="gt__band-sep gt__band-sep--gap" aria-hidden="true" />

      <button
        v-if="!onlineSpectating"
        type="button"
        class="gt__band-btn gt__band-undo"
        :class="{ 'is-idle': !workbench.canUndoOperation }"
        :aria-disabled="!workbench.canUndoOperation"
        :title="
          workbench.canUndoOperation
            ? `撤回上一步：${workbench.undoOperationLabel ?? ''}`
            : (workbench.undoSealedReason ?? '没有可撤销的操作')
        "
        aria-label="撤回上一步"
        @click="workbench.canUndoOperation && workbench.undoLastOperationNow()"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9 14 4 9l5-5 M4 9h9a6 6 0 0 1 0 12h-3" />
        </svg>
      </button>

      <button
        v-if="
          workbench.segmentStep?.id === 'movement.breakout' &&
          !workbench.segmentLocked &&
          session === null &&
          !onlineSpectating
        "
        type="button"
        class="gt__band-action"
        @click="mapView.openBreakoutNow()"
      >
        突围
      </button>

      <button
        type="button"
        class="gt__band-btn gt__band-gear"
        aria-label="设置与菜单"
        :aria-expanded="quickMenu"
        @click="quickMenu = !quickMenu"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="6.2" />
          <circle cx="12" cy="12" r="2.6" />
          <path
            d="M9.6 2.6h4.8v3.2h-4.8z M9.6 18.2h4.8v3.2h-4.8z M2.6 9.6h3.2v4.8h-3.2z M18.2 9.6h3.2v4.8h-3.2z"
          />
        </svg>
      </button>

      <Teleport to="body">
        <GearMenu
          v-if="quickMenu"
          :show-save="!online.active"
          @settings="openQuickDrawer('settings')"
          @charts="openQuickDrawer('charts')"
          @save="openSaveFromMenu()"
          @exit="ui.navigate('home')"
        />
        <!-- p23：战况先出 168 菜单；点什么再开对应 sheet -->
        <StatusMenu v-if="statusMenu" @select="openStatusView" @close="statusMenu = false" />
      </Teleport>
    </header>

    <div
      v-if="androidUi && quickBoxCard !== null"
      class="gt__boxface"
      @click.self="closeQuickBox()"
    >
      <BoxCard :card="quickBoxCard" :read-only="onlineSpectating" />
    </div>

    <div class="gt__workspace">
      <!--
        盒卡挂载点（2026-11-26：托盘删掉后改挂这里）。BoxCard 自己 Teleport 出浮窗，
        所以这里整块隐藏：左栏点盒图标 ⇒ setPopupCard ⇒ 对应那张卡的浮窗出来。
      -->
      <div v-if="boxAnchorCards.length > 0" class="gt__box-anchors" aria-hidden="true">
        <BoxCard v-for="card in boxAnchorCards" :key="card.id" :card="card" />
      </div>

      <div
        class="gt__main"
        :class="{
          'gt__main--sheet':
            (session !== null && session.kind === 'reinforce') ||
            (setup.applied && (!setup.finished || setup.setupStartEntryVisible)),
          'gt__main--left-dock': combatLeftDock,
        }"
        role="region"
        aria-label="对局地图"
      >
        <HexInfoBox :hex="workbench.hoverHex" />
        <MapCanvas
          ref="mapRef"
          fill
          :view-range="tutorialViewRange"
          :board-color="theme.mode === 'dark' ? '#141712' : undefined"
          :layers="mapLayerToggles"
          :highlight-hex="workbench.hoverHex"
          :highlight-hexes="onlineSpectating ? [] : mapView.mapHighlightHexes"
          :hex-labels="mapView.mapHexLabels"
          :overlay="tableOverlay"
          :box-drag-source="mapView.counterForBoxAt"
          :counter-drag-source="mapView.counterForMoveDragAt"
          :drag-path-preview="mapView.previewMoveDragPath"
          :hover-preview="hoverPreviewText"
          :control-markers="mapView.controlMarkers"
          :markers="mapView.railheadMarkers"
          :edge-bands="mapView.edgeBands"
          :boundary="mapView.boundary"
          :team-boundary="mapView.teamBoundary"
          :construction-markers="workbench.constructionMarkerPieces"
          :hint="onlineSpectating ? null : workbench.mapHint"
          @hex-click="onHexClick"
          @hex-dbl-click="onHexDoubleClick"
          @blank-click="mapView.cancelBlankPick()"
          @hex-hover="onHexHover"
          @hex-context="onMapContext"
          @counter-drag="mapCounterDrag = $event"
          @counter-drag-cancel="mapView.cancelCounterDragNow()"
          @counter-drop="onCounterDrop"
          @edge-band-click="onEdgeBandClick"
        >
          <template #overlay>
            <DecisionQueue
              v-if="
                setup.applied && (!setup.finished || setup.setupStartEntryVisible) && !onlineWaiting
              "
              id="setup-queue"
              tabindex="-1"
            />
            <div
              v-if="airBoxMenu !== null && !onlineSpectating"
              class="gt__air-box-menu"
              :style="{ left: airBoxMenu.x + 'px', top: airBoxMenu.y + 'px' }"
            >
              <BaseButton variant="primary" size="sm" @click="submitAirBoxMenu()">
                放入地图外空军盒 · 1.4a
              </BaseButton>
            </div>
            <!-- 专规 1.4b：点带 ⇒ 费用二选一（1 MP 默认 / 1 铁路运力；小签不写规则解释） -->
            <EdgeBandTag
              v-if="edgeBandChoice !== null && !onlineSpectating"
              :x="edgeBandChoice.x"
              :y="edgeBandChoice.y"
              :label="edgeBandChoice.label"
              :hex-text="edgeBandChoice.hexText"
              @choose="chooseEdgeBandCost"
            />
            <div
              v-if="workbench.pendingRailTransport !== null && !onlineSpectating"
              class="gt__rail-confirm"
              role="dialog"
              aria-label="铁路运输确认"
            >
              <strong>铁路运输确认</strong>
              <p class="gt__rail-confirm-route">
                {{ workbench.pendingRailTransport.label }}
              </p>
              <p class="gt__rail-confirm-cost num">
                本次耗 {{ workbench.pendingRailTransport.cost }} 点 · 本回合余
                {{ workbench.railCapRemaining[workbench.pendingRailTransport.side] }} 点
              </p>
              <div class="gt__rail-confirm-actions">
                <BaseButton
                  variant="primary"
                  size="sm"
                  @click="workbench.confirmRailTransportNow()"
                >
                  确认
                </BaseButton>
                <BaseButton
                  variant="secondary"
                  size="sm"
                  @click="workbench.cancelRailTransportNow()"
                >
                  撤回
                </BaseButton>
              </div>
            </div>
            <!-- M2：增援铁路抵达点格即落子，原位只留一步撤回 -->
            <div
              v-if="workbench.arrivalRailUndo !== null && !onlineSpectating"
              class="gt__rail-confirm"
              role="status"
              aria-label="铁路抵达撤回"
            >
              <p class="gt__rail-confirm-route">{{ workbench.arrivalRailUndo.label }}</p>
              <p class="gt__rail-confirm-cost num">
                耗 {{ workbench.arrivalRailUndo.cost }} 点 · 本回合余
                {{ workbench.railCapRemaining[workbench.arrivalRailUndo.side] }} 点
              </p>
              <div class="gt__rail-confirm-actions">
                <BaseButton variant="secondary" size="sm" @click="workbench.undoArrivalRailNow()">
                  撤回
                </BaseButton>
              </div>
            </div>
            <!-- 4.8a：环节/阶段末超堆叠（有义务才挂载；没有「忽略」旁路） -->
            <OverstackPanel v-if="setup.finished && !onlineWaiting" />
            <SupplyPhasePanel
              v-if="
                setup.finished && workbench.phase === 'supply' && session === null && !onlineWaiting
              "
            />
            <!-- 2026-12-09：开战前按堆叠分行的进攻阵列（左置；开战后由战斗窗接管） -->
            <AttackingStackPanel v-if="!onlineWaiting && !onlineSpectating" />
            <MapDock
              v-if="session !== null && !onlineWaiting"
              :key="session.sessionId"
              :session-key="session.kind"
              :anchor="session.kind === 'combat' ? 'left' : 'right'"
              :title="sessionTitle"
              :subtitle="sessionSubtitle"
              :sheet="session.kind === 'reinforce'"
              :rule="session.rule"
              :width="session.width"
              :close-policy="session.closePolicy"
              :close-blocked-reason="session.closeBlockedReason"
              @close="mapView.cancelSession()"
            >
              <CombatPanel v-if="session.kind === 'combat'" />
              <OpsFlowPanel v-else-if="session.kind === 'ops'" />
              <BarragePanel v-else-if="session.kind === 'barrage'" />
              <AirPanel
                v-else-if="session.kind === 'air'"
                only="mission"
                @open-online="openDrawer('settings')"
              />
              <SupplyPanel v-else-if="session.kind === 'supply'" only="check" />
              <ReinforcementPanel v-else-if="session.kind === 'reinforce'" embedded />
              <BreakoutPanel v-else-if="session.kind === 'breakout'" />
              <DeadPileActionDock v-else-if="deadPileDock" />
              <ContainersPanel v-else-if="session.kind === 'containers'" only="actions" />
              <ExclusiveRulesPanel
                v-else-if="session.kind === 'exclusive'"
                :only="mapView.sessionExclusiveSection ?? 'actions'"
              />
              <UnitPanel v-else-if="session.kind === 'unit'" />
              <FuelPanel v-else-if="session.kind === 'fuel'" />
              <MovePanel v-else />
            </MapDock>
          </template>
        </MapCanvas>
        <MapActionPopover :read-only="onlineSpectating" />
        <StackTray />
        <!-- 2026-11-26：底部托盘整条删除（盒入口改到左栏盒组，卡挂载在 .gt__box-anchors） -->
      </div>

      <aside
        v-show="!hotkeys.panelCollapsed"
        class="gt__drawer"
        :class="{
          'gt__drawer--log': drawer === 'log',
          'gt__drawer--charts': drawer === 'charts',
          'gt__drawer--settings': drawer === 'settings',
          'gt__drawer--box': drawer === 'box',
          'gt__drawer--narrow': drawer === 'status' && statusView === 'feedback',
          'gt__drawer--record': drawer === 'status' && statusView === 'record',
        }"
        :aria-label="drawerTitle"
      >
        <header class="gt__drawer-head">
          <strong v-if="drawer === 'status' && statusView === 'record'" class="gt__drawer-title">
            <span>战况</span>
            <span class="gt__drawer-title-sub">记录轨与盒</span>
          </strong>
          <strong v-else>{{ drawerTitle }}</strong>
          <!-- 战报是「看本局」，记录是「拿走 JSONL」：两个动作并在一处，看完顺手存 -->
          <BaseButton
            v-if="drawer === 'log' && (recorder.hasLog || recorder.active)"
            class="gt__drawer-dl"
            size="sm"
            variant="ghost"
            data-testid="log-recorder-download"
            :title="`下载本局对局记录（${recorder.count} 条 JSONL）`"
            @click="downloadRecording"
          >
            下载记录
          </BaseButton>
          <BaseButton
            size="sm"
            variant="ghost"
            aria-label="收起面板"
            @click="hotkeys.panelCollapsed = true"
          >
            ×
          </BaseButton>
        </header>

        <div
          v-if="openedDrawers.has('status')"
          v-show="drawer === 'status'"
          id="table-drawer-status"
          class="gt__drawer-body"
        >
          <!-- p23 / p25 / p42 / p44：战况按菜单项分视图，一屏只留当前那一块 -->
          <ActionFeedbackStrip v-if="statusView === 'feedback'" compact />
          <StatusRecordPanel v-else-if="statusView === 'record'" />
          <ReinforcementPanel v-else-if="statusView === 'reinforcement'" only="info" />
          <SupplyPanel v-else-if="statusView === 'supply'" only="ledger" />
          <StatusVictoryPanel v-else />
        </div>

        <!--
          2026-12-03：表抽屉只是壳；p21 的 CRT 默认屏由 ChartTableDrawer 自己定。
        -->
        <div
          v-if="openedDrawers.has('charts')"
          v-show="drawer === 'charts'"
          id="table-drawer-charts"
          class="gt__drawer-body"
          :class="{ 'gt__drawer-body--charts': drawer === 'charts' }"
        >
          <ChartTableDrawer />
        </div>

        <div
          v-if="openedDrawers.has('box')"
          v-show="drawer === 'box'"
          id="table-drawer-box"
          class="gt__drawer-body gt__drawer-body--box"
        >
          <ContainersPanel only="info" :box-id="boxSheetId" />
        </div>

        <div
          v-if="openedDrawers.has('log')"
          v-show="drawer === 'log'"
          id="table-drawer-log"
          class="gt__drawer-body"
          :class="{ 'gt__drawer-body--log': drawer === 'log' }"
        >
          <SettlementLogPanel />
        </div>

        <div
          v-if="openedDrawers.has('settings')"
          v-show="drawer === 'settings'"
          id="table-drawer-settings"
          class="gt__drawer-body"
        >
          <!-- 记录器：进入剧本自动记录；当前 / 上一份各一枚下载（说明不进正排） -->
          <section class="gt__settings" aria-label="记录器">
            <h2>记录器</h2>
            <div class="gt__rec">
              <div class="gt__rec-row">
                <span class="gt__rec-key">当前</span>
                <span class="gt__rec-state" :title="recordStatus">
                  {{ recorder.hasLog ? recordStatus : '尚未开局' }}
                </span>
                <BaseButton
                  v-if="canRecord"
                  class="gt__rec-btn"
                  variant="secondary"
                  size="sm"
                  data-testid="recorder-download"
                  @click="downloadRecording"
                >
                  下载
                </BaseButton>
              </div>
              <div v-if="recorder.previous !== null" class="gt__rec-row">
                <span class="gt__rec-key">上一份</span>
                <span class="gt__rec-state" :title="previousRecordHint(recorder.previous)">
                  {{ previousRecordLabel(recorder.previous) }}
                </span>
                <BaseButton
                  class="gt__rec-btn"
                  variant="secondary"
                  size="sm"
                  data-testid="recorder-download-previous"
                  @click="downloadPreviousRecording"
                >
                  下载
                </BaseButton>
              </div>
            </div>
          </section>

          <section class="gt__settings" aria-label="视图">
            <h2>视图</h2>
            <div class="gt__layers">
              <label v-for="option in layers" :key="option.key" class="gt__check">
                <input v-model="mapLayerToggles[option.key]" type="checkbox" />
                {{ option.label }}
              </label>
              <label class="gt__check">
                <input v-model="mapView.zocLayerVisible" type="checkbox" />
                ZOC
              </label>
              <label class="gt__check">
                <input
                  :checked="workbench.stackSelect"
                  type="checkbox"
                  @change="workbench.setStackSelect(($event.target as HTMLInputElement).checked)"
                />
                整堆叠
              </label>
              <label class="gt__check">
                <input
                  :checked="theme.mode === 'dark'"
                  type="checkbox"
                  @change="
                    theme.setMode(($event.target as HTMLInputElement).checked ? 'dark' : 'light')
                  "
                />
                深色界面
              </label>
            </div>
          </section>

          <section class="gt__settings" aria-label="对局控制">
            <h2>对局控制</h2>
            <!-- 2026-11-09：模式在选剧本页定下、初设后锁定 ⇒ 这里只读展示，不再给 AI 开关 -->
            <p class="gt__setting-row" data-testid="match-mode">
              <span>对局模式</span>
              <strong>{{ modeLabel }}</strong>
            </p>
            <p v-if="hotseat.teamPveActive" class="gt__setting-row" data-testid="team-pve-seats">
              <span>席位</span>
              <strong>{{ teamPveSeatText }}</strong>
            </p>
            <!--
              用户 2026-11-11：换手不自动切视角，看哪一方由玩家自己点。
              2026-11-20：PVE 下不能再看苏方（AI）⇒ 视角开关只留给人人对战。
            -->
            <div
              v-if="hotseat.mode !== 'pve' && hotseat.viewerLockedTo === null"
              class="gt__setting-row"
            >
              <span>视角</span>
              <span class="gt__seat-switch">
                <BaseButton
                  :variant="hotseat.viewerSide === 'axis' ? 'primary' : 'secondary'"
                  size="sm"
                  @click="hotseat.setViewerSide('axis')"
                >
                  轴心国
                </BaseButton>
                <BaseButton
                  :variant="hotseat.viewerSide === 'soviet' ? 'primary' : 'secondary'"
                  size="sm"
                  @click="hotseat.setViewerSide('soviet')"
                >
                  苏联
                </BaseButton>
              </span>
            </div>
            <p v-else-if="hotseat.viewerLockedTo !== null" class="gt__setting-row">
              <span>视角</span>
              <strong>{{ online.mySideLabel }}</strong>
            </p>
          </section>

          <section class="gt__settings" aria-label="联机">
            <h2>联机</h2>
            <div v-if="!online.active" class="gt__setting-row">
              <span>状态</span>
              <span class="gt__seat-switch">
                <strong>未联机</strong>
                <BaseButton variant="secondary" size="sm" @click="ui.navigate('lobby')">
                  加入房间
                </BaseButton>
              </span>
            </div>
            <OnlineRoomPanel v-else variant="game" />
          </section>
          <HotkeyHelpPanel v-if="hotkeys.helpOpen" />
        </div>
      </aside>
    </div>

    <FlowStrip ref="flowStrip" variant="foot" />
    <PhaseToast v-if="phaseToastText !== null" :key="phaseToastSeq" :text="phaseToastText" />

    <TerminationNotice v-if="gameSession.terminated" class="gt__termination" />
    <!-- 用户 2026-11-15：对局终止即弹「判定胜利」窗（胜负 + 判定依据；条款号进 `?`） -->
    <VictoryDialog />
    <QuestionPrompt />
    <!-- 用户 2026-11-18 第 2 条：Vitebsk 教学模式（逐步指到格子/算子/盒/按钮） -->
    <!-- 安卓壳已把教学卡内联进顶部流程条（见 #trail），桌面保留独立悬浮卡 -->
    <TutorialGuide
      v-if="!androidUi"
      :hex-to-window="tutorialHexToWindow"
      :reveal-hex="tutorialRevealHex"
    />

    <!-- 读档后模式未设置：选齐前挡在盘面前，AI 不接管、热坐不按 PVP 遮屏 -->
    <Teleport to="body">
      <div
        v-if="modeGate"
        class="mode-gate"
        role="dialog"
        aria-modal="true"
        aria-label="选择对局模式"
        data-testid="mode-gate"
      >
        <div class="mode-gate__mask" />
        <div class="mode-gate__panel">
          <header class="mode-gate__head">
            <span>对局模式</span>
            <span class="num">必选</span>
          </header>
          <h2 class="mode-gate__title">这一档没有记录对局模式</h2>
          <p class="mode-gate__hint">
            请先选择本局的组织方式；选定前不推进、不交给 AI，也不按热坐遮屏。
          </p>
          <ul class="mode-gate__list">
            <li v-for="item in hotseat.MODE_LABELS" :key="item.key">
              <label
                class="mode-gate__item"
                :class="{ 'mode-gate__item--on': hotseat.mode === item.key }"
              >
                <input
                  type="radio"
                  name="gate-mode"
                  :value="item.key"
                  :checked="hotseat.mode === item.key"
                  @change="hotseat.setMode(item.key)"
                />
                <span class="mode-gate__label">{{ item.label }}</span>
                <span class="mode-gate__note">{{ item.note }}</span>
              </label>
            </li>
          </ul>
          <fieldset v-if="hotseat.mode === 'pve'" class="mode-gate__sides">
            <legend>AI 控制方</legend>
            <ul class="mode-gate__list">
              <li v-for="item in gateSides" :key="item.side">
                <label
                  class="mode-gate__item"
                  :class="{ 'mode-gate__item--on': hotseat.aiSide === item.side }"
                >
                  <input
                    type="radio"
                    name="gate-ai-side"
                    :value="item.side"
                    :checked="hotseat.aiSide === item.side"
                    @change="hotseat.setAiSide(item.side)"
                  />
                  <span class="mode-gate__label">AI 打{{ item.label }}</span>
                  <span class="mode-gate__note">你操作另一方</span>
                </label>
              </li>
            </ul>
          </fieldset>
          <div class="mode-gate__actions">
            <BaseButton
              v-if="hotseat.modeReady"
              variant="primary"
              size="sm"
              @click="hotseat.lockMode()"
            >
              确认并继续
            </BaseButton>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.gt__air-box-menu {
  position: fixed;
  z-index: var(--layer-map-popup);
}

/* 裁定 3：铁路运输的确认／撤回小窗（点目的地后出现，不遮挡地图中心） */
.gt__rail-confirm {
  position: fixed;
  left: 50%;
  bottom: var(--space-6);
  z-index: var(--layer-map-popup);
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 16rem;
  max-width: 26rem;
  padding: var(--space-3);
  transform: translateX(-50%);
  border: 1px solid var(--color-command-line);
  border-radius: var(--radius-md);
  background: var(--color-window-glass);
  color: var(--color-command-ink);
  box-shadow: var(--shadow-lg);
}

.gt__rail-confirm-route {
  margin: 0;
  font-size: var(--text-sm);
}

.gt__rail-confirm-cost {
  margin: 0;
  color: var(--color-muted);
  font-size: var(--text-xs);
}

.gt__rail-confirm-actions {
  display: flex;
  gap: var(--space-2);
  justify-content: flex-end;
}

/* 批 6：设置分组内一行（控件 + `?`），说明文字不铺在正排 */
.gt__settings-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.gt {
  --color-bg: var(--color-command-bg);
  --color-bg-2: var(--color-command-raised);
  --color-panel: var(--color-window-glass);
  --color-rule: var(--color-command-line);
  --color-ink: var(--color-command-ink);
  --color-muted: var(--color-command-muted);
  --color-accent: var(--color-command-teal);
  --color-accent-2: var(--color-command-accent-solid);
  --color-on-accent: var(--color-command-on-accent);
  --color-accent-2-hover: var(--color-command-accent-solid-hover);
  --color-danger-hover: var(--color-command-danger-hover);
  --color-gold: var(--color-command-amber);
  --color-info: var(--color-command-axis);
  --color-success: var(--color-command-teal);
  --color-warning: var(--color-command-amber);
  --color-danger: var(--color-command-danger);
  --color-info-bg: var(--color-command-info-bg);
  --color-success-bg: var(--color-command-success-bg);
  --color-warning-bg: var(--color-command-warning-bg);
  --color-danger-bg: var(--color-command-danger-bg);
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  height: 100%;
  min-height: 0;
  min-width: 0;
  color: var(--color-ink);
  background: var(--color-bg);
}

/* v8 顶栏：44px 一条，图标带不折行；盒按方着色，功能图标米白 */
.gt__band {
  position: relative;
  z-index: var(--layer-shell);
  display: flex;
  align-items: stretch;
  gap: 4px;
  height: 44px;
  padding: 0 3px;
  border-bottom: 1px solid var(--color-cold-line);
  background: var(--color-cold-bar);
}

.gt__band-adv,
.gt__band-btn,
.gt__band-action,
.gt__band-box {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid var(--color-cold-line-dim);
  border-radius: 0;
  background: transparent;
  color: var(--color-cold-ink);
  cursor: pointer;
  height: 40px;
}

.gt__band-adv {
  position: relative;
  width: 40px;
  border-color: #3a1d16;
  background: #7a1f12;
  color: var(--color-cold-lock);
}

.gt__band-adv:hover {
  background: #8b2415;
}

.gt__band-adv svg {
  width: 22px;
  height: 22px;
  fill: none;
  stroke: var(--color-cold-lock);
  stroke-width: 1.5;
}

.gt__band-boxes {
  display: flex;
  flex: none;
  gap: 4px;
}

.gt__band-box {
  width: 40px;
}

.gt__band-boxes[data-side='axis'] .gt__band-box {
  color: var(--color-cold-axis);
}

.gt__band-boxes[data-side='soviet'] .gt__band-box {
  color: var(--color-cold-soviet);
}

.gt__band-box[data-side='shared'] {
  color: var(--color-cold-lock);
}

.gt__band-box svg,
.gt__band-btn svg {
  width: 22px;
  height: 22px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linejoin: round;
  stroke-linecap: round;
}

.gt__band-box:hover,
.gt__band-btn:hover,
.gt__band-btn[aria-expanded='true'] {
  border-color: var(--color-cold-brass);
  background: #211d0f;
  color: var(--color-cold-brass-2);
}

.gt__band-sep {
  flex: none;
  width: 1px;
  height: 26px;
  margin: auto 2px;
  background: var(--color-cold-line);
}

/* p49：盒组 / 容量轨 / 战况之间各留 22px 空档（含 header 自身的 4px gap） */
.gt__band-sep--gap {
  margin: auto 6.5px;
}

.gt__band-btn {
  width: 40px;
}

.gt__band-btn.is-idle {
  opacity: 0.38;
}

/* 只在本环节允许突围时出现：v8 图标带不放常驻“突围”，但不丢功能 */
.gt__band-action {
  padding: 0 12px;
  color: var(--color-cold-brass-2);
  font-size: 12px;
  letter-spacing: 0.08em;
}

.gt__band-action:hover {
  border-color: var(--color-cold-brass);
  background: #211d0f;
}

.gt__band-gear {
  margin-left: auto;
}

.gt__workspace {
  display: flex;
  position: relative;
  min-width: 0;
  min-height: 0;
}

/* 盒卡挂载点：整块隐藏，BoxCard 自己 Teleport 出浮窗 */
.gt__box-anchors {
  display: none;
}

.gt__main {
  /* 2026-11-26：底部托盘删除后，这里只剩地图（地图自己 flex 撑满，不再让位给托盘） */
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

/* 左侧有战斗浮层时，格盒让到右上（缩放簇左边），别压在面板标题栏上 */
.gt__main--left-dock :deep(.hexbox) {
  left: auto;
  right: calc(var(--space-3) + 48px);
}

.gt__main > .mapcanvas {
  flex: 1 1 auto;
  min-height: 0;
}

/* v32 整高 sheet 压住地图右缘时，缩放簇让位（它贴右上角，会压到 sheet 的正文） */
.gt__main--sheet :deep(.mapcanvas__zoomer) {
  display: none;
}

/* v8 side sheet（2026-12-02）：抽屉不再挤压地图，改为贴右的安全浮层，半透明黑 */
.gt__drawer {
  --control-height: var(--window-control);
  --control-height-sm: var(--window-control-sm);
  --text-sm: var(--window-text-sm);
  --text-xs: var(--window-text-xs);
  --text-lg: var(--window-text-lg);
  position: absolute;
  z-index: 130;
  top: 0;
  right: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  width: var(--command-drawer);
  min-height: 0;
  min-width: 0;
  border-left: 1px solid var(--color-cold-brass);
  background: var(--color-frame-glass);
  box-shadow: -12px 0 28px rgb(0 0 0 / 0.5);
  backdrop-filter: blur(14px);
}

/* p21 表 / p22 战报：320 全高（与设置、胜利条件同宽） */
.gt__drawer--log {
  width: min(320px, 94%);
}

.gt__drawer--charts {
  width: min(320px, 94%);
}

/* p45：设置与胜利条件同为 320 全高 sheet */
.gt__drawer--settings {
  width: min(320px, 94%);
}

/* p49/p50：单盒抽屉沿用 320 全高（设计未给开窗态，按已收口的窄 sheet 口径） */
.gt__drawer--box {
  width: min(320px, 94%);
}

/* p25：操作反馈 168 窄 sheet；p42 记录轨与盒 240；其余战况视图仍 320 */
.gt__drawer--narrow {
  width: 168px;
}

/* p42 / p46：高度随行数收（轴方 11 行 ≈245、苏方 12 行 =263）；不再写死 263，免得轴方留 18px 空尾 */
.gt__drawer--record {
  width: 240px;
  height: auto;
  bottom: auto;
}

/* 245 + 1 行 18 = 263；底距 11 让两态与 p42 / p46 设计同高 */
.gt__drawer--record .gt__drawer-body {
  padding-bottom: 11px;
}

.gt__drawer-head {
  flex: 0 0 var(--window-head-height);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 0 6px 0 10px;
  border-bottom: 1px solid var(--color-cold-line);
}

.gt__drawer-head strong {
  overflow: hidden;
  color: var(--color-cold-ink);
  font-family: var(--font-head);
  font-size: var(--window-title-size);
  font-weight: 600;
  letter-spacing: 0.04em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 战报窗头那枚「记录 ↓」贴到右侧收起键旁边，不与标题抢位置 */
.gt__drawer-dl {
  margin-left: auto;
  white-space: nowrap;
}

/* p42 / p46：窗头两段式（战况 12.5 / 记录轨与盒 11） */
.gt__drawer-title {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.gt__drawer-title-sub {
  color: var(--color-muted);
  font-size: var(--window-text-xs);
  font-weight: 400;
  letter-spacing: 0.02em;
}

.gt__drawer-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: auto;
  padding: 6px 8px 8px;
  font-size: var(--window-text-sm);
  line-height: 1.5;
  overscroll-behavior: contain;
}

/* 抽屉正文确实会溢出（844×390 设置面板 294/361），滚动条要看得见 */
.gt__drawer-body::-webkit-scrollbar {
  width: 8px;
}

.gt__drawer-body::-webkit-scrollbar-thumb {
  background-color: var(--color-window-edge);
  border: 2px solid transparent;
  background-clip: content-box;
}

.gt__drawer-body::-webkit-scrollbar-track {
  background: rgb(0 0 0 / 0.3);
}

/*
 * 用户 2026-11-18：状态/提示栏内容一多就看不全且没法滚。
 * 根因：这里是一列 flex，直接子项（BasePanel / 表抽屉 / 战报面板）默认 `flex-shrink:1`，
 * 而它们自身 `overflow:hidden`（自动最小尺寸按 0 算）⇒ 内容一超就**被压扁到 0 高**，
 * 外层看起来「有滚动条但后面的内容永远滚不到」。子项一律不参与收缩，整列交给
 * 外层 `overflow:auto` 滚。
 */
.gt__drawer-body > * {
  flex-shrink: 0;
}

/* p21：卡面 302 要落在 320 内 ⇒ body 不再出侧边距，滚动条也不占宽 */
.gt__drawer-body--charts {
  padding: 0;
  scrollbar-width: none;
}

.gt__drawer-body--charts::-webkit-scrollbar {
  width: 0;
  height: 0;
}

/* p22：统计行固定，只有行表滚 */
.gt__drawer-body--log {
  overflow: hidden;
}

.gt__drawer-body--log > * {
  flex: 1 1 auto;
  min-height: 0;
}

.gt__settings {
  display: block;
  padding: 0 0 10px;
  border: 0;
  border-radius: 0;
  background: transparent;
}

.gt__settings + .gt__settings {
  padding-top: 8px;
  border-top: 1px solid var(--color-cold-line);
}

.gt__settings h2 {
  width: 100%;
  margin: 0 0 6px;
  color: var(--color-cold-brass-2);
  font-family: var(--font-head);
  font-size: var(--window-text-sm);
  font-weight: 600;
  letter-spacing: 0.04em;
}

.gt__setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin: 4px 0;
  color: var(--color-muted);
  font-size: var(--text-sm);
}

.gt__setting-row strong {
  color: var(--color-ink);
}

/* 记录器两行：键 / 状态 / 下载；按钮不换行、不被状态文字挤窄 */
.gt__rec {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.gt__rec-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.gt__rec-key {
  flex: 0 0 auto;
  width: 3.2em;
  color: var(--color-muted);
  font-size: var(--text-xs);
}

.gt__rec-state {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--color-ink);
  font-size: var(--text-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gt__rec-btn {
  flex: 0 0 auto;
  white-space: nowrap;
}

.gt__seat-switch {
  display: flex;
  align-items: center;
  gap: 4px;
}

.gt__layers {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px var(--space-3);
}

.gt__check {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--color-muted);
  font-size: var(--text-xs);
}

.gt__mode {
  margin: 0 0 var(--space-2);
  color: var(--color-muted);
  font-size: var(--text-sm);
}

.gt__mode strong {
  color: var(--color-ink);
}

.gt__check input {
  accent-color: var(--color-accent);
}

.gt__check select {
  padding: var(--space-1);
  border: 1px solid var(--color-rule);
  border-radius: var(--radius-sm);
  background: var(--color-panel);
  color: var(--color-ink);
  font: inherit;
}

.gt__termination {
  position: absolute;
  right: var(--space-3);
  bottom: var(--space-16);
  z-index: var(--layer-shell);
  max-width: min(var(--command-drawer-wide), calc(100% - var(--space-16)));
  max-height: 45vh;
  overflow: auto;
}

/* 读档后「模式未设置」的继续闸门（只是组织方式，不参与规则判定） */
.mode-gate {
  position: fixed;
  inset: 0;
  z-index: var(--z-dialog-top);
  display: flex;
  align-items: center;
  justify-content: center;
}

.mode-gate__mask {
  position: absolute;
  inset: 0;
  background: var(--color-command-bg);
}

.mode-gate__panel {
  position: relative;
  width: min(620px, 92vw);
  max-height: 86vh;
  overflow: auto;
  --color-bg-2: var(--color-command-raised);
  --color-ink: var(--color-command-ink);
  --color-accent-2: var(--color-command-teal-bg);
  padding: var(--space-6);
  background: var(--color-window-glass);
  border: 1px solid var(--color-command-line);
  border-top: 3px solid var(--color-command-teal);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
}

.mode-gate__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--space-4);
  color: var(--color-command-teal);
  font-size: var(--text-sm);
}

.mode-gate__title {
  margin: var(--space-2) 0;
  color: var(--color-ink);
  font-size: var(--text-lg);
}

.mode-gate__hint {
  margin: 0 0 var(--space-4);
  color: var(--color-command-muted);
  font-size: var(--text-sm);
}

.mode-gate__list {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: var(--space-2) 0;
  list-style: none;
}

.mode-gate__sides {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.mode-gate__sides legend {
  color: var(--color-command-muted);
  font-size: var(--text-xs);
}

.mode-gate__item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--control-height);
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--color-command-line);
  border-radius: var(--radius-md);
  background: var(--color-command-bg);
  color: var(--color-ink);
  font-size: var(--text-sm);
  cursor: pointer;
}

.mode-gate__item--on,
.mode-gate__item--on:hover {
  border-color: var(--color-command-teal);
  background: var(--color-command-teal-bg);
}

.mode-gate__item input {
  accent-color: var(--color-command-teal);
}

.mode-gate__label {
  font-weight: 700;
}

.mode-gate__note {
  margin-left: auto;
  color: var(--color-command-muted);
  font-size: var(--text-xs);
}

.mode-gate__actions {
  display: flex;
  justify-content: flex-end;
  margin-top: var(--space-4);
}

/*
 * PC 窗口（用户 2026-12-04）：右侧这些抽屉一律收成右上角小窗 ——
 * 高度随内容、封顶到视口，不再拉成 320×全高的一条；地图整幅露出来。
 * 1024 以下（手机横握 844 / 小平板）仍是整列 side sheet：
 * 那种尺寸下小窗会把地图挤得更碎，且竖屏根本没有余量。
 */
@media (min-width: 1024px) {
  .gt__drawer--settings,
  .gt__drawer--log,
  .gt__drawer--charts,
  .gt__drawer--box {
    top: var(--space-2);
    right: var(--space-2);
    bottom: auto;
    height: auto;
    max-height: calc(100% - 2 * var(--space-2));
    border: 1px solid var(--color-window-edge);
    box-shadow: 0 10px 28px rgb(0 0 0 / 0.55);
  }
}

@media (max-width: 1080px) {
  .gt__drawer {
    width: min(var(--command-drawer), calc(100% - 2 * var(--space-2)));
  }

  /* p21 / p22 / p45：320 全高不能被上面的通用 316 盖掉 */
  .gt__drawer--log,
  .gt__drawer--charts,
  .gt__drawer--settings,
  .gt__drawer--box {
    width: min(320px, 94%);
  }

  .gt__drawer--wide {
    width: min(var(--command-drawer-wide), calc(100% - 2 * var(--space-2)));
  }

  .gt__drawer--narrow {
    width: 168px;
  }

  .gt__drawer--record {
    width: 240px;
  }
}

/*
 * ═══════════════════════════════════════════════════════════
 * 触摸屏 / 窄屏（用户 2026-11-18：打包安卓安装包）
 *
 * 桌面版是「左侧竖栏 + 右侧抽屉」的写法，放到手机上会两头都不够用：
 *   · 竖栏 62px 在 800px 宽的横屏里吃掉 8%，而它只放了 4 个按钮；
 *   · 抽屉 316px 盖上去后地图只剩一条缝，等于"开面板就看不见盘面"。
 * 故窄屏改成：**竖栏转到底部横排**、**抽屉变成底部上浮的浮层**（覆盖地图、不挤压它）。
 * 宽屏（平板横屏 ≥900px）保持原构图，只是命中尺寸由令牌放大。
 * ═══════════════════════════════════════════════════════════ */
@media (max-width: 900px) {
  /* 左栏已删除（v8），这里只保留抽屉的窄屏尺寸：仍是右侧 side sheet，不压成底部浮层 */
  .gt__drawer {
    width: min(var(--command-drawer), calc(100% - 2 * var(--space-2)));
  }

  .gt__drawer--log,
  .gt__drawer--charts,
  .gt__drawer--settings,
  .gt__drawer--box {
    width: min(320px, 94%);
  }

  .gt__drawer--wide {
    width: min(var(--command-drawer-wide), calc(100% - 2 * var(--space-2)));
  }

  .gt__drawer--narrow {
    width: 168px;
  }

  .gt__drawer--record {
    width: 240px;
  }
}
</style>
