import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { combatFixedDie, combatFixedSurprise } from './fire-resolution'

import type { HexRef } from '@/data'
import { findAircraftRecord, findUnitRecord, SETUP_RULE } from '@/engine/rules/setup'
import { hexDistance, sameHex } from '@/engine/hex-geometry'
import { BATTLE_SEQUENCE } from '@/engine/rules/battle'

import { useGameSessionStore } from './session'
import { useHotseatStore } from './hotseat'
import { useSetupStore } from './setup'
import { setTutorialSovietFirstTurnFullMa } from './tutorial-settings'
import { useWorkbenchStore } from './workbench'
import { toConsoleAirUnit, toConsoleUnit, isFighterAircraft } from './workbench-model'

/**
 * Vitebsk 教学模式（用户 2026-11-18 第 2 条；2026-11-19 扩充）
 *
 * ## 它是什么
 *   把剧本里**已经能做的事**按一条固定顺序串起来，逐步指到该点的算子 / 格子 / 盒 / 按钮；
 *   做完一步才放开下一步。**不新增任何规则判定**：每一步的“做完”只读既有 store 的状态，
 *   真正的落位、加油、扫射、突袭、补给、AR 仍由原 action 走引擎。
 *
 * ## 教学脚本的边界（2026-11-20）
 *   只做开局数据 / 固定骰面这类“摆盘 + 裁判骰”的事，不改任何判定：
 *   · 在 19.28 苏军空军基地放一队 I.153 与一队 LaGG.3（Intro 无苏机），
 *     LaGG.3 在战机扫荡课激活；I.153 到轰炸的 **14.5 拦截步（D）** 才激活，
 *     否则它作为基地内唯一激活的苏机会在任务发起时逼出 14.3 目标格空战，
 *     打完返航转非激活，拦截课就整段丢失；
 *   · 额外摆一队 Ju.88 进图外盒（教学轰炸要求两队 Ju.88 + 一队 Do.17z + 一队 Bf110）；
 *   · 把苏军 18 Tk Div 置为预备并补足油（反应段才有合法反击对象；模式由教学初设脚本落，
 *     苏方那 2 枚预备额度也只在本教学局，见 `applyTeachingSetup`）；
 *   · 扫射 / 扫荡 / 轰炸只钉既有裁判骰入口，空战与轰炸判定仍走 14.x / 10.0。
 *   反应段的苏军反扑：脚本只演**攻方那一半**（加油 → 移到城格 → 突袭 → 攻方补给 / 行动值 /
 *   损失 / 选项 / 撤退落点 / 推进），守方的补给、行动值、防御地形与战果由玩家自己在战斗窗里做；
 *   骰面按演出固定（9.8/9.9 的裁判骰入口），攻防比与结果照玩家选择的补给与地形实算。
 *
 * ## 为什么用「第一件没做完的事」而不是存 stepIndex
 *   读档、撤销、重开都不会把引导走岔：当前步＝按顺序扫到的第一个未完成项。
 */

export interface TutorialTarget {
  /** 地图格（算子/格子的指向） */
  hex?: HexRef
  /** 界面文字（按钮 / 盒 / 面板标题）；按顺序找第一个可见的 */
  texts?: readonly string[]
  /** 只在这些控件里找文字（按钮 / 标签），优先于 `texts`：用于“直接框住按钮” */
  buttonTexts?: readonly string[]
  /** 任务选机面板里**这一枚**飞机（逐枚高亮，避免同名机误指到已选/已飞的那枚） */
  airInstanceId?: string
  /**
   * 精确 DOM 选择器（教学指针层直接 querySelector 框住）。
   * 用于同名按钮/格子无法靠文字区分的场景（如 9.12e 逐堆叠的承受者按钮）。
   */
  selector?: string
  /**
   * 卡片上的一行**当前该做什么**（比 `hint` 更细的子状态提示）
   *
   * `hint` 是这一步的总目标（例如"右键该城，菜单点轰炸"），走到半途（被拦截、等结算）
   * 就不再适用；这一步内的临时指令由 `target.note` 给，卡片显示在最下面一行。
   */
  note?: string
}

export interface TutorialStepView {
  id: string
  title: string
  /** 一行短提示；不铺规则解释 */
  hint: string
  /** 一行单位介绍（是什么、能干什么）；没有就不显示 */
  intro?: string
  target: TutorialTarget
  done: boolean
}

/** 轰炸任务的机型：两队 Ju.88 + 一队 Do.17z 投弹、一队 Bf.110 护航（14.2a 最多 4 机） */
const BOMBING_AIRCRAFT = [
  ['ax-aircraft-ge-ju-88', 'Ge Ju.88'],
  ['ax-aircraft-ge-do-17z', 'Ge Do.17z'],
  ['ax-aircraft-ge-bf-110', 'Ge Bf.110'],
] as const

/** 低空扫射（两次）与战机扫荡（一次）的机型；扫荡用**另一架** Bf110 */
const STRAFE_AIRCRAFT_ID = 'ax-aircraft-ge-ju-87b'
const SWEEP_AIRCRAFT_ID = 'ax-aircraft-ge-bf-110'

/** 教学脚本新增的实例：Intro 只有 1 队 Ju.88 / 没有苏机 */
const TUTORIAL_EXTRA_JU88_ID = 'tutorial-axis-ju88-2'
const TUTORIAL_SU_I153_ID = 'tutorial-su-i153'
const TUTORIAL_SU_LAGG_ID = 'tutorial-su-lagg3'
/*
 * 反应段苏军反扑的固定骰（用户 2026-11-21 口径）：
 * 攻方被奇袭、按 6 列结算、进攻骰 2 ⇒ 坦克师必败，城里的苏军守军仍留在维捷布斯克，
 * 玩家第 25 步照样有城可攻（德军 AR 高，本来就更易奇袭对方）。
 */
const TUTORIAL_REACTION_COMBAT_DIE = 2
const TUTORIAL_REACTION_SURPRISE = { die: 2, shiftDie: 6 }

/** 教学线用的 20.Mtr 堆叠（初始 14.27；编制内 5 枚） */
const STACK_UNIT_IDS = new Set([
  'ax-motorized-ge-20-mtr-76-mot-inf',
  'ax-motorized-ge-20-mtr-90-mot-inf',
  'ax-motorized-ge-20-mtr-30-mc',
  'ax-motorized-ge-20-mtr-20-arty',
  'ax-motorized-ge-20-mtr-truck',
])

/**
 * 突袭主力的两个摩步团（8.1「可攻击单位」）
 *
 * 炮兵团 `attackCapable=false`（括号攻击值 = 只能弹幕），**不能参突**；
 * 所以教学的两连突袭只靠这两枚：战斗面 8-4-3（MA 3），移动面 4-4-14。
 */
const MOT_INF_IDS = ['ax-motorized-ge-20-mtr-76-mot-inf', 'ax-motorized-ge-20-mtr-90-mot-inf']

/** 这一堆的起始格 */
const STACK_START: HexRef = { col: 14, row: 27 }
/** 走到这里就贴着苏军（18.27 的 14 Tk Div） */
const MOVE_HEX: HexRef = { col: 17, row: 27 }
/** 第一次突袭的目标：维捷布斯克西侧的苏军 14 Tk Div（20-1-3，−1 step） */
const TARGET_HEX: HexRef = { col: 18, row: 27 }
/** 第二次突袭的目标：城格 19.27（Minor City；162 Inf Div 移动面 5 + Alarm Mil 3） */
const CITY_HEX: HexRef = { col: 19, row: 27 }
/** 空军任务目标：**大城 / 苏军 1 级空军基地** 19.28；基地里摆一队 I.153 与一队 LaGG.3 */
const BOMB_HEX: HexRef = { col: 19, row: 28 }
/** 13.5 重建教学：补员就落在 39 军 HQ 这一格（5.27）⇒ 重建也在同格（13.5a 补员同格） */
const REBUILD_HEX: HexRef = { col: 5, row: 27 }

/**
 * 教学视野（2026-12-04 用户第 3 条）
 *
 * 本模式真正用到的地块：5.27 的重建点 + 14–19 列 26–28 行的作战区，两侧各留一格。
 * 棋桌据此把视野收到这一片、把其余地图压暗——整幅图（几十列）在这个剧本里用不上。
 */
export const TUTORIAL_VIEW_RANGE = {
  minCol: 3,
  maxCol: 21,
  minRow: 24,
  maxRow: 30,
} as const
/** 教学用的侦察营：Intro 剧本没有它 ⇒ 重建前后可用“盘面是否出现该型”判定 */
const AX_RECON_ID = 'ax-arm_rec-ge-14-mtr-14-arm-rec'
const TUTORIAL_RECON_ID = 'tutorial-axis-recon'
/** 侦察营（30 Krd，履带）绕进的侧后格：沼泽里，补给线过不去 */
const SCOUT_HEX: HexRef = { col: 18, row: 26 }
const SCOUT_UNIT_ID = 'ax-motorized-ge-20-mtr-30-mc'
const ARTILLERY_UNIT_ID = 'ax-motorized-ge-20-mtr-20-arty'
/** 反应段苏军 18 Tk Div 的出发格 */
const REACTION_START: HexRef = { col: 19, row: 26 }

/** 9.2 段序：只用来判断“当前还在不在该步所需的段之前” */
const DICE_STEPS = new Set(['surprise', 'battleDice'])
const PHASE_ORDER = [
  'preTurn',
  'aircraftRefit',
  'reinforcement',
  'movement',
  'supply',
  'reaction',
  'combat',
  'exploitation',
  'cleanUp',
] as const
type ConsolePhaseName = (typeof PHASE_ORDER)[number]

function phaseAtLeast(phase: string, target: ConsolePhaseName): boolean {
  const index = PHASE_ORDER.indexOf(phase as ConsolePhaseName)
  return index >= PHASE_ORDER.indexOf(target)
}

const BATTLE_STEP_INDEX = new Map(BATTLE_SEQUENCE.map((item, index) => [item.step, index]))
const SUPPLY_STEP = BATTLE_STEP_INDEX.get('combatSupply') ?? 1
const AR_STEP = BATTLE_STEP_INDEX.get('declareAr') ?? 2
const TERRAIN_STEP = BATTLE_STEP_INDEX.get('declareTerrain') ?? 3

function battleStepIndex(step: string | undefined): number {
  if (step === undefined) return -1
  return BATTLE_STEP_INDEX.get(step) ?? -1
}

export const useTutorialStore = defineStore('tutorial', () => {
  const workbench = useWorkbenchStore()
  const setup = useSetupStore()
  const gameSession = useGameSessionStore()
  const hotseat = useHotseatStore()

  /** 教学局是 PVE（苏军 AI）⇒ 反应阶段由 AI 自己打，脚本不再代打 */
  const aiSoviet = computed(() => hotseat.mode === 'pve' && hotseat.aiSide === 'soviet')

  const active = ref(false)
  /** 已放行到第几步；只向前，不因后续动作（如再起飞一架又变未激活）回退 */
  const cursor = ref(0)

  /**
   * 反应段脚本的三态
   *
   * 反扑的进行态：**没有 skipped** —— 教学不能跳过这一步（用户两次强调）。
   * 脚本失败时退回 idle 并报警，绝不把「没打完」记成「过」。
   */
  const reaction = ref<'idle' | 'running' | 'done'>('idle')

  /**
   * 反扑已经「交到玩家手里」（用户 2026-11-23）
   *
   * 打开后：战斗窗里攻方那半继续由脚本代点，守方的补给 / 行动值 / 防御地形 / 损失由玩家
   * 自己点；战斗真正收束时关掉这个开关，并把 `reaction` 置 `done`。
   */
  const reactionHandover = ref(false)

  /** 苏方初设是否已由脚本自动落完（只试一次，失败就停在原地报因，不反复空转） */
  const scriptedSetupDone = ref(false)

  /** 教学专用初设是否已落下（坦克师模式 + 苏方预备额度；与共享剧本数据分开） */
  const teachingSetupDone = ref(false)

  /**
   * 教学专用初设（用户 2026-11-24 口径）
   *
   * 「教学模式是单独的初设，非教学模式的 Vitebsk 剧本要按照规则书放置，苏联没有飞机，
   *   坦克师模式不要改，也不要放预备。」
   *
   * ⇒ 剧本数据只记卡面读数：`18 Tk Div` 印面**战斗面**、苏方 `reserveMarkers` 按卡面 **0**、
   *   苏方没有飞机行（7 架德机全在轴方栏）。教学要的那一套在这里补：
   *   · `18 Tk Div` ⇒ 预备 + 移动面。5.7a 允许进预备时翻任意面；教学反扑在反应段按 5.7b-B
   *     只走半个 MA，战斗面 3 只有 1.5 MP，突袭（8.1a 每次 3 MP）根本发不出去，移动面 8 才有 4 MP。
   *     走的是与玩家右键「初设模式」**同一条判定**（IV-B），不是直接改 `mode` 字段。
   *   · 苏方预备额度 2 枚。卡面苏方栏没有 Reserve 行 ⇒ 规则书是 0；这个 2 是教学的会话覆盖
   *     （`gameSession.setSetupOverride`），只在本局存在，换剧本即清空。
   *
   * 苏方的两架飞机不在这里：它们由开局脚本（`applyBoardScript`）在空军基地直接补实例，
   * 与剧本数据的「苏联没有飞机」不冲突。
   */
  const TEACHING_SETUP = {
    sovietReserveMarkers: 2,
    tankUnitId: 'su-armor_tk-ru-18-tk-div',
  } as const

  function applyTeachingSetup(): void {
    if (!active.value || teachingSetupDone.value) return
    if (!setup.applied || setup.finished) return
    const tank = workbench.units.find(
      (unit) => unit.side === 'soviet' && unit.unitId === TEACHING_SETUP.tankUnitId,
    )
    // 固定项还没落完 ⇒ 不置「已完成」，等单位进盘后（watcher 带 units.length）再试
    if (tank === undefined) return
    teachingSetupDone.value = true
    // ① 预备额度先立：`setUnitModeAtSetup` 的 5.4a 闸门读 `session.setupData` 的合并值
    gameSession.setSetupOverride({
      reserveMarkers: { soviet: TEACHING_SETUP.sovietReserveMarkers },
    })
    // ② 坦克师按 IV-B 落「预备 + 移动面」（日志由 setUnitModeAtSetup 自己落，不另记一笔）
    workbench.setUnitModeAtSetup('reserve', 'move', [tank.instanceId])
  }

  /**
   * 教学模式的苏方初设是**自动的**（用户 2026-11-23 口径）
   *
   * 初设一落到「苏方布设」，脚本就按 `presetSelfSetupNow({ onlySide: 'soviet' })` 落完苏方的
   * 自由项并确认换手 —— 玩家不需要点队列里的「自动放置」。轴心的 7 架飞机仍归玩家自己入盒
   * （`setup-air` 步），这正是这一段的教学内容。
   */
  function autoPlaceScriptedSetup(): void {
    if (!active.value || scriptedSetupDone.value) return
    if (!setup.applied || setup.finished) return
    if (setup.setupSideCursor !== 'soviet') return
    scriptedSetupDone.value = true
    const result = setup.presetSelfSetupNow({ onlySide: 'soviet' })
    if (result.failures.length > 0) {
      const first = result.failures[0]
      workbench.pushLog(
        'warning',
        `教学：苏方初设自动布设未完成（${first?.label ?? ''}：${first?.reason ?? ''}）`,
        SETUP_RULE,
      )
    }
  }

  /*
   * 初设状态一变就试一次：`enterSetup` 落完固定项后游标才落到苏方，
   * 因此这里按「已进入初设 + 游标在苏方」判定，而不挂在视图的某个按钮上。
   * `units.length` 也进 key：教学初设要等坦克师真的进盘才落下（否则一次扑空就永远不再试）。
   */
  watch(
    () =>
      `${String(setup.applied)}|${String(setup.setupSideCursor)}|${String(setup.finished)}|${String(
        workbench.units.length,
      )}`,
    () => {
      applyTeachingSetup()
      autoPlaceScriptedSetup()
    },
    { flush: 'post' },
  )

  /*
   * 2026-11-21：后三步（苏军反扑 / 弹幕轰城 / 夺城）的真实完成判据
   *
   * 原实现用 `phaseAtLeast(phase, 'combat' | 'exploitation')` 兜底，结果阶段一进战斗段
   * 就同时判完「反扑」与「弹幕」、一进挺进段就判完「夺城」——玩家什么都没做，引导也显示
   * 全部完成（而 `cityBarraged()` / `cityTaken()` 的真实检查被 `||` 短路成永不生效）。
   *
   * 教学不能跳步：三步一律只认真实事件，既不由阶段推进代替，也不提供跳过入口。
   * 苏军行动由脚本代演（反扑里守方的补给 / 行动值 / 地形由玩家做，结果照实结算），
   * 玩家行动按引导自己操作。
   */
  const reactionFought = ref(false)

  /** 反应段是否真的打过一仗（PvE 下苏军由 AI 执行，这里只观察战斗是否发生） */
  watch(
    () =>
      `${String(active.value)}|${String(workbench.phase)}|${String(workbench.combatState === null)}`,
    () => {
      if (!active.value || reactionFought.value) return
      if (workbench.phase !== 'reaction') return
      if (workbench.combatState === null) return
      reactionFought.value = true
    },
    { flush: 'post' },
  )

  /** 开局脚本只落一次（读档 / 撤销不重放） */
  const scriptApplied = ref(false)

  function startFor(): void {
    active.value = true
    cursor.value = 0
    overrunLaunches.value = 0
    overrunOpen = false
    reaction.value = 'idle'
    reactionHandover.value = false
    scriptApplied.value = false
    scriptedSetupDone.value = false
    teachingSetupDone.value = false
    setTutorialSovietFirstTurnFullMa(true)
    /*
     * 2026-11-21（用户口径）：教学模式**入口是单独的**，玩家不必另选 PVE/PVP。
     * 教学自带 PvE 外壳（玩家执轴心、苏军是 AI、视角与隐藏信息照常隔离），
     * 苏军的行动由本文件的脚本固定代替 AI 决策 ⇒ 这里直接落定外壳并登记脚本接管。
     */
    hotseat.adoptTutorialShell()
    hotseat.setScriptedSide('soviet')
  }

  function stop(): void {
    active.value = false
    reactionHandover.value = false
    // 中途退出教学同样要收回演出固定骰（见 cursor 推进处的说明）
    combatFixedDie.value = null
    combatFixedSurprise.value = null
    setTutorialSovietFirstTurnFullMa(false)
    hotseat.setScriptedSide(null)
  }

  const stackUnits = computed(() =>
    workbench.units.filter((unit) => STACK_UNIT_IDS.has(unit.unitId)),
  )

  const stackHex = computed<HexRef>(() => stackUnits.value[0]?.hex ?? STACK_START)

  /** 两个摩步团（突袭主力）；炮兵不在其中——8.1 只认可攻击单位 */
  const motInfUnits = computed(() =>
    workbench.units.filter((unit) => MOT_INF_IDS.includes(unit.unitId)),
  )

  /** 摩步是否（两枚都在）翻到移动面：战斗面 MA 3 只够走 3 格，突袭一次还要 3 MP */
  const motInfInMoveMode = computed(
    () =>
      motInfUnits.value.length === MOT_INF_IDS.length &&
      motInfUnits.value.every((unit) => unit.mode.mode === 'move'),
  )

  /** 突袭堆叠所在格（炮兵/卡车不参突、可能留在原地 ⇒ 不能拿 stackHex 当突袭位置） */
  const assaultHex = computed<HexRef>(() => motInfUnits.value[0]?.hex ?? STACK_START)

  function motInfAt(hex: HexRef): boolean {
    return motInfUnits.value.some((unit) => sameHex(unit.hex, hex))
  }

  /** 已发起的突袭次数（一场战斗只记一次）；两连突靠它分步，撤销/失败都不回退 */
  const overrunLaunches = ref(0)
  let overrunOpen = false

  /**
   * 8.1a：突袭是移动环节里的一场独立战斗 ⇒ 用「战斗开始 / 结束」的沿变计数。
   * 战斗状态每走一步都会被替换，所以只能看 attackType + finished 的翻转，不能看对象身份。
   */
  watch(
    () => workbench.combatState,
    (state) => {
      if (!active.value) return
      const running = state !== null && state.attackType === 'overrun' && !state.finished
      // 只数**本方**的突袭：反应段苏军也会突袭，不能算进教学两连突
      const ours =
        running &&
        workbench.combatAttackerViews.some((view) =>
          motInfUnits.value.some((unit) => unit.instanceId === view.id),
        )
      if (ours && !overrunOpen) overrunLaunches.value += 1
      overrunOpen = ours
    },
    { flush: 'sync' },
  )

  /**
   * 已飞过任务的斯图卡枚数（14.2e：每机每阶段一次）
   *
   * 两次扫射各用一架；用“本阶段已执行任务”的既有标记判定，读档/撤销后仍然成立。
   */
  const strafeCount = computed(
    () =>
      workbench.airUnits.filter(
        (air) =>
          air.side === 'axis' &&
          air.aircraftId === 'ax-aircraft-ge-ju-87b' &&
          air.missionsFlownThisPhase > 0,
      ).length,
  )

  const boxedInactiveCount = computed(
    () =>
      workbench.airUnits.filter(
        (air) =>
          air.side === 'axis' &&
          workbench.airBoxMembers.includes(air.instanceId) &&
          air.airStatus === 'inactive',
      ).length,
  )

  /** 下一次低空扫射该点的那一枚斯图卡（已飞过任务的自然排除） */
  const nextStrafePlaneId = computed(
    () =>
      workbench.airUnits.find(
        (air) =>
          air.side === 'axis' &&
          air.aircraftId === STRAFE_AIRCRAFT_ID &&
          air.airStatus === 'active' &&
          air.missionsFlownThisPhase === 0,
      )?.instanceId ?? null,
  )

  /**
   * 战机扫荡用的 Bf110：扫荡课选机阶段取第一枚可出击（未飞过）的。
   * 扫荡完成后本步即 `done()`、目标不再被查询，故无需「认已飞过那枚」的分支。
   */
  const sweepPlaneId = computed(
    () =>
      workbench.airUnits.find(
        (air) =>
          air.side === 'axis' &&
          air.aircraftId === SWEEP_AIRCRAFT_ID &&
          air.airStatus === 'active' &&
          air.missionsFlownThisPhase === 0,
      )?.instanceId ?? null,
  )

  /** 轰炸编成：两队 Ju.88 + 一队 Do.17z + 一队未飞过任务的 Bf110（扫荡那架不参轰炸） */
  const bombingPlaneIds = computed(() => {
    // 全部机型都按「激活且未飞过」筛：让玩家此前误用 Ju.88 / Do.17z 另飞任务时，
    // 引导仍指向可点的那一枚，不会卡在已飞过、不可再选的飞机上（review 2026-11-20）。
    const available = (aircraftId: string) =>
      workbench.airUnits.filter(
        (air) =>
          air.side === 'axis' &&
          air.aircraftId === aircraftId &&
          air.airStatus === 'active' &&
          air.missionsFlownThisPhase === 0,
      )
    const ju88 = available(BOMBING_AIRCRAFT[0][0]).slice(0, 2)
    const do17z = available(BOMBING_AIRCRAFT[1][0]).slice(0, 1)
    const bf110 = available(BOMBING_AIRCRAFT[2][0]).slice(0, 1)
    return [...ju88, ...do17z, ...bf110].map((air) => air.instanceId)
  })

  function hasSupplyArrival(): boolean {
    return (gameSession.session?.log ?? []).some((entry) => entry.action === 'supplyArrival')
  }

  /** 已完成 n 次针对目标的空中任务（轰炸/扫射共用的 `airReturn` 回执） */
  function airMissionReturned(kind: string): boolean {
    return (gameSession.session?.log ?? []).some((entry) => {
      if (entry.action !== 'airReturn') return false
      const data = (entry.outcome as { data?: { kind?: unknown } } | undefined)?.data
      return data?.kind === kind
    })
  }

  function bombingDone(): boolean {
    return airMissionReturned('barrage')
  }

  /** 战机扫荡完成（14.6 的 `airReturn` 回执） */
  function fighterSweepDone(): boolean {
    return airMissionReturned('fighter_sweep')
  }

  /** 打过第 n 次突袭（或已经站到该格）——骰子输了也不该把引导卡死 */
  function overrunDoneAt(count: number, hex: HexRef): boolean {
    return overrunLaunches.value >= count || motInfAt(hex)
  }

  /**
   * MC 营（30 侦察营）是否已经动过
   *
   * 用户 2026-11-20：「MC 停止移动就到下一步」——只要它离开起始格、或已经花过 MP，
   * 就算这一步做到。花 MP 这一条是兜底：万一棋盘上的 hex 回写有延迟，也不至于把引导卡死。
   */
  function scoutMoved(): boolean {
    const scout = workbench.units.find((unit) => unit.unitId === SCOUT_UNIT_ID)
    if (scout === undefined) return false
    return !sameHex(scout.hex, STACK_START) || scout.mpSpent > 0
  }

  /** 堆里**每个战斗单位**都加过油（12.5a：没燃料不能花 MP；卡车属非战斗，不吃燃料） */
  function stackCombatFuelled(): boolean {
    const combat = stackUnits.value.filter((unit) => unit.isCombat)
    return combat.length > 0 && combat.every((unit) => unit.fuelled)
  }

  /** 炮兵团是否已进入弹幕射程（3 格）——不要求贴到城边 */
  function artilleryInRange(): boolean {
    const artillery = workbench.units.find((unit) => unit.unitId === ARTILLERY_UNIT_ID)
    if (artillery === undefined) return false
    return hexDistance(artillery.hex, CITY_HEX) <= 3
  }

  /** 炮兵弹幕是否已对 19.27 结算完（10.0a） */
  function cityBarraged(): boolean {
    const state = workbench.barrageState
    return (
      state !== null &&
      state.kind === 'artillery' &&
      state.targetHex !== null &&
      sameHex(state.targetHex, CITY_HEX) &&
      state.finished
    )
  }

  /** 城格 19.27 是否已由轴心占领（战斗推进后进城） */
  function cityTaken(): boolean {
    return workbench.units.some(
      (unit) => unit.side === 'axis' && sameHex(unit.hex, CITY_HEX) && unit.isCombat,
    )
  }

  function supplyStepDone(): boolean {
    const state = workbench.combatState
    if (state === null) return false
    return state.finished === true || battleStepIndex(state.step) > SUPPLY_STEP
  }

  function arStepDone(): boolean {
    const state = workbench.combatState
    if (state === null) return false
    return (
      (state.declaredAttackerArUnitId !== null && state.declaredAttackerArUnitId !== undefined) ||
      battleStepIndex(state.step) > AR_STEP
    )
  }

  function combatFinished(): boolean {
    return workbench.combatState?.finished === true
  }

  /**
   * 反应段那一仗的当前步序号（战斗已收束 ⇒ 视为整段走完）
   *
   * 用户 2026-11-23：反扑从「脚本自演」改成「守方由玩家做」，所以它不再是一步，
   * 而是按 9.2 的攻守次序拆成四步（守方补给 / 守方行动值 / 防御地形 / 战果），
   * 每步的「做完」只看这一仗真的走到第几段。
   */
  function reactionBattleStepIndex(): number {
    const state = workbench.combatState
    if (state === null) return -1
    if (state.finished === true) return Number.POSITIVE_INFINITY
    return battleStepIndex(state.step)
  }

  /** 反应段：守方的补给决定是否已经提交（9.5：付不付由守方自己定） */
  function reactionSupplyDone(): boolean {
    return reaction.value === 'done' || reactionBattleStepIndex() > SUPPLY_STEP
  }

  /** 反应段：守方的行动值是否已经宣布（9.6：攻方先、守方后） */
  function reactionArDone(): boolean {
    const state = workbench.combatState
    if (state !== null && state.ar !== undefined) return true
    return reaction.value === 'done' || reactionBattleStepIndex() > AR_STEP
  }

  /** 反应段：守方的防御地形是否已经确认（9.4b/9.4c ⇒ 攻防比落地） */
  function reactionTerrainDone(): boolean {
    const state = workbench.combatState
    if (state !== null && state.odds !== undefined) return true
    return reaction.value === 'done' || reactionBattleStepIndex() > TERRAIN_STEP
  }

  /**
   * 反应段的防守格：两连突之后摩步已经进城（19.27），未推进时留在 17.27 / 18.27。
   * 取**摩步**的位置——炮兵/卡车不参突，会留在原格，不能拿来当被反击的格。
   */
  const reactionDefenseHex = computed<HexRef>(() => assaultHex.value)

  /**
   * 低空扫射：右键该格 ⇒「射击」▸「低空扫射」→ 选机 → 发起 → 结算
   *
   * ★ 用户 2026-11-23：**任务类型在右键菜单里就定了**（`startTargetAirMission` / `openOpsFlow`），
   *   面板上那行「任务类型：低空扫射」只是只读回显。故"还没定目标"时引导**只框地图格**，
   *   不再拿「低空扫射」这个字去框面板里的只读文字 —— 那会被读成
   *   "在空军任务窗口里再选一次类型"（返航残留态把它框出来时尤其像）。
   *   上一趟已返航（`finished`）时同理：再扫一次也要从右键那一步重开。
   */
  function strikeTarget(): TutorialTarget {
    const state = workbench.airState
    if (state === null || state.finished === true) {
      if (state === null && workbench.airTargetHex !== null) {
        if (workbench.airMissionAirIds.length === 0) {
          // 逐枚指到**未飞过任务**的斯图卡，不再靠同名文字猜（同名机有两枚）
          return {
            hex: TARGET_HEX,
            ...(nextStrafePlaneId.value === null ? {} : { airInstanceId: nextStrafePlaneId.value }),
            buttonTexts: ['Ge Ju.87b', 'Ju.87b'],
          }
        }
        return { hex: TARGET_HEX, buttonTexts: ['发起任务'] }
      }
      return { hex: TARGET_HEX }
    }
    if (state.step === 'resolveMission') return { buttonTexts: ['结算任务'] }
    if (state.step === 'returnToBase') return { buttonTexts: ['⑥ 返航（14.2f-G）'] }
    return { buttonTexts: ['发起任务', '结算任务'] }
  }

  /** 战机扫荡：右键 19.28 苏军基地 ⇒「空军任务」▸「战机扫荡」→ 选**另一架** Bf110 → 结算 14.3e 空战 → 返航 */
  function fighterSweepTarget(): TutorialTarget {
    const state = workbench.airState
    if (state === null || state.finished === true) {
      if (state === null && workbench.airTargetHex !== null) {
        if (workbench.airMissionAirIds.length === 0) {
          return {
            hex: BOMB_HEX,
            ...(sweepPlaneId.value === null ? {} : { airInstanceId: sweepPlaneId.value }),
            buttonTexts: ['Ge Bf.110', 'Bf.110'],
          }
        }
        return { hex: BOMB_HEX, buttonTexts: ['发起任务'] }
      }
      return { hex: BOMB_HEX }
    }
    if (state.step === 'airCombat') return { buttonTexts: ['② 结算空战并继续（14.3）'] }
    if (state.step === 'resolveMission') return { buttonTexts: ['结算任务'] }
    if (state.step === 'returnToBase') return { buttonTexts: ['⑥ 返航（14.2f-G）'] }
    return { buttonTexts: ['发起任务', '结算任务'] }
  }

  /** 轰炸任务：右键 19.28 ⇒ 菜单「轰炸」→ 两队 Ju.88 + 一队 Do.17z + 一队 Bf110 逐枚点；拦截应答由苏军 AI 给 */
  function bombingTarget(): TutorialTarget {
    const state = workbench.airState
    /*
     * ★ 用户 2026-11-23：类型由右键菜单定，引导不框面板里的只读类型文字（同 `strikeTarget`）；
     *   已返航（`finished`）时也指回目标格，让玩家从右键那一步重开下一趟。
     */
    if (state === null || state.finished === true) {
      if (state === null && workbench.airTargetHex !== null) {
        // 14.2a：一次任务最多 4 机，逐枚高亮（同名机两枚 ⇒ 只认实例 id）
        const pendingId = bombingPlaneIds.value.find(
          (id) => !workbench.airMissionAirIds.includes(id),
        )
        if (pendingId !== undefined) {
          const plane = workbench.airUnits.find((air) => air.instanceId === pendingId)
          return { hex: BOMB_HEX, airInstanceId: pendingId, buttonTexts: [plane?.name ?? 'Ju.88'] }
        }
        return { hex: BOMB_HEX, buttonTexts: ['发起任务'] }
      }
      return { hex: BOMB_HEX }
    }
    if (state.step === 'interception') {
      /*
       * 2026-11-20（用户「以 PVE 为基础」）：拦截应答归**守方** —— 教学局里苏军是 AI，
       * 由 AI 派自己的 I.153（tutorial 的固定骰保证它被打回），玩家不替对手点拦截 UI。
       * 2026-11-21（用户「教学模式独立，不要和普通 PVE 混」）：教学一律由脚本接管苏军，
       * 所以这里除 `aiSoviet` 外还要认 `scriptedSide === 'soviet'`，两种驱动者都不给玩家 UI。
       */
      if (aiSoviet.value || hotseat.scriptedSide === 'soviet')
        return { note: '苏军已宣布拦截（14.5）：拦截机由对手自己派，你只等结果。' }
      if (!workbench.airInputs.interceptDeclared) {
        return { texts: ['拦截方宣布拦截（14.5：不强制）'] }
      }
      if (workbench.airInputs.interceptorId === null) {
        return { buttonTexts: ['Ru I.153'] }
      }
      return { buttonTexts: ['③ 记录拦截应答并继续'] }
    }
    if (state.step === 'flak' && workbench.airInputs.interceptDeclared) {
      /*
       * 2026-11-23（用户"玩家被拦截的时候要提示玩家选战斗机出战"）：
       * 14.5 的拦截由对手出机，但**迎战的那一架是任务方的选择**（14.3e-B：任意一架）。
       * 修前这里直接指「结算拦截空战」，等于把这一架交给引擎的 ACV 最高缺省 ——
       * 玩家没做过这次点名。现在先圈参战机里的战斗机（Bf.110，ACV 3），点过才指结算。
       *
       * ★ 判据不再用 `!aiSoviet`：教学局本身就是 PvE 外壳（`adoptTutorialShell` 落
       *   `mode='pve' / aiSide='soviet'`）⇒ `aiSoviet` 恒 true ⇒ 这条分支在教学里永远走不到。
       *   归 AI 的只是**拦截方**（出拦截机那一侧），迎战机归玩家，与本步无关。
       */
      if (workbench.airInputs.namedDefenderId === null) {
        const fighter = workbench.airMissionAirUnits.find((air) =>
          isFighterAircraft(air.aircraftType),
        )
        return {
          ...(fighter === undefined ? {} : { airInstanceId: fighter.instanceId }),
          buttonTexts: ['Ge Bf.110', 'Bf.110'],
          note: '被拦截了：先在「迎战机」里点战斗机（Bf.110，ACV 3 最高），再结算拦截空战（14.5）。',
        }
      }
      return {
        buttonTexts: ['结算拦截空战（14.5）'],
        note: '迎战机已定：点「结算拦截空战（14.5）」。',
      }
    }
    if (state.step === 'airCombat') return { buttonTexts: ['② 结算空战并继续（14.3）'] }
    if (state.step === 'resolveMission') {
      if (workbench.barrageLossRequired > 0) {
        return { hex: BOMB_HEX, buttonTexts: ['确认受损单位'] }
      }
      return { buttonTexts: ['结算任务'], texts: ['Ru I.153', 'Ju.88', 'Bf.110'] }
    }
    if (state.step === 'returnToBase') return { buttonTexts: ['⑥ 返航（14.2f-G）'] }
    return { hex: BOMB_HEX }
  }

  /**
   * 9.12 撤退步的动态指引（只指引**当前由玩家操作的那一方**）
   *
   * 顺序与战斗窗一致：
   *   ① 还有单位没选落点 ⇒ 环住它的第一个合法落点（地图上的高亮格），卡片提示点格；
   *   ② 落点齐了、但 9.12e 额外损失的承受者还没选 ⇒ 框住承受者按钮组；
   *   ③ 都齐了 ⇒ 框「确认撤退」。
   * 跟随者（9.12d）也是独立落点行，走第①分支，不另开口径。
   *
   * `actorSide` 省略 ⇒ 跟**当前正在撤的那一方**（`combatRetreatPlans` 在 9.10b 分阶段里只会造一份）。
   * 主线那一仗玩家两边都自己点（补给 / 行动值都是「攻方…」「守方…」两个按钮），所以传省略；
   * 反扑那一仗苏军由脚本代演、玩家只当守方 ⇒ 传 `'defender'`，别去框玩家点不动的敌方格。
   */
  function retreatTarget(actorSide?: 'attacker' | 'defender'): TutorialTarget {
    const state = workbench.combatState
    if (state === null || state.step !== 'retreat') return { texts: ['确认撤退'] }
    const plans = workbench.combatRetreatPlans
    const plan =
      actorSide === undefined
        ? (plans.find((item) => item.side === 'attacker') ?? plans[0])
        : plans.find((item) => item.side === actorSide)
    if (plan === undefined) {
      // 该方没有撤退格数/已收束：确认按钮在面板上仍可能出现（retreatPlan===null 时）
      return { buttonTexts: ['确认撤退'], texts: ['确认撤退'] }
    }
    const blockedTagalong = plan.tagalongs.find((item) => !item.joinable)
    if (blockedTagalong !== undefined) {
      return {
        note: `${blockedTagalong.label} 没有合法撤退落点：在战斗窗取消它的「加入」勾选（留在原格），再继续。`,
      }
    }
    const unchosen = plan.units.find((row) => row.chosen === null && row.noLanding !== true)
    if (unchosen !== undefined) {
      const destination =
        unchosen.destinations.find((item) => !item.forcedDestruction) ?? unchosen.destinations[0]
      if (destination !== undefined) {
        return {
          hex: { col: destination.hex.col, row: destination.hex.row },
          note: `在地图上点高亮格，给「${unchosen.label}」选撤退落点（9.12：直线距离等于撤退格数）。`,
        }
      }
    }
    const extra = workbench.combatExtraLossPreview
    const unpickedGroup = extra?.groups.find((group) => !group.picked)
    if (unpickedGroup !== undefined) {
      return {
        selector: 'extra-loss-group',
        note: '9.12e：这一堆进敌方 ZOC 前已有 DG 单位，额外损失 1 点军力——在战斗窗里选由谁承受。',
      }
    }
    return {
      buttonTexts: ['确认撤退'],
      texts: ['确认撤退'],
      note: '落点与承受者都选好了，点「确认撤退」。',
    }
  }

  function targetOf(id: string): TutorialTarget {
    switch (id) {
      case 'setup-soviet': {
        const pending = setup.pendingPlacement.find((item) => item.side === 'soviet')
        return pending === undefined
          ? { texts: ['确认本方布设', '开始游戏'] }
          : { texts: [pending.label] }
      }
      case 'setup-air': {
        const pending = setup.pendingPlacement.find(
          (item) => item.category === 'air' && item.side === 'axis',
        )
        return pending === undefined
          ? { texts: ['确认本方布设', '开始游戏'] }
          : { texts: [pending.label] }
      }
      case 'setup-start':
        return { texts: ['开始游戏', '完成初设'] }
      case 'air-refit':
        // 用户 2026-11-19 第 1 条：框住空军盒里的「整备」按钮本身
        return { buttonTexts: ['整备盒内飞机', '整备'], texts: ['Luftwaffe', '盒'] }
      case 'reinforce-sp': {
        if (!phaseAtLeast(workbench.phase, 'reinforcement'))
          return { buttonTexts: ['进入下一环节'] }
        /*
         * 2026-11-20（用户）：「高亮一个放一个」——增援段逐项指路：
         *   ① 未掷表 → 「掷骰检定」
         *   ② 补给表 SP 还没落 → 框住手牌里的「到货 SP」卡，并亮出它的落点格
         *   ③ 补员 Pax 还没落 → 框「专规 1.6b 补员表 · Pax」卡 + 落点格
         *   ④ 补员 Eq 还没落 → 框「专规 1.6b 补员表 · Eq」卡 + 落点格
         *   ⑤ 都放完 → 「结束本段」
         * 手牌卡是 `<button title="到货 SP（专规 1.6b 补给表）：…">`，按 title 里的短串框住整张卡。
         */
        if (workbench.lastVariableRepl === null) {
          return { buttonTexts: ['掷骰检定'], texts: ['掷骰检定'] }
        }
        if (workbench.supplyTableUnplaced > 0) {
          const hex = workbench.freeRailPlan?.placements[0]?.hex
          return {
            ...(hex === undefined ? {} : { hex }),
            buttonTexts: ['到货 SP'],
            texts: ['到货 SP'],
          }
        }
        const paxHex = workbench.replInitialPlacementHexesFor.pax[0]
        if (workbench.replPending.pax > 0 && paxHex !== undefined) {
          return { hex: paxHex, buttonTexts: ['补员表 · Pax'], texts: ['补员表 · Pax'] }
        }
        const eqHex = workbench.replInitialPlacementHexesFor.eq[0]
        if (workbench.replPending.eq > 0 && eqHex !== undefined) {
          return { hex: eqHex, buttonTexts: ['补员表 · Eq'], texts: ['补员表 · Eq'] }
        }
        return { buttonTexts: ['结束本段'], texts: ['结束本段'] }
      }
      case 'advance-rebuild':
        return { buttonTexts: ['进入下一环节'], texts: ['重建'] }
      case 'rebuild-open':
        return {
          texts: ['Arm Rec', '死亡堆'],
          note: '卡面展开后点这辆侦察营；若只看到卡头，先点顶栏「死亡堆 · 轴」。',
        }
      case 'rebuild-place':
        /*
         * 只指格子：`texts: ['重建']` 会先命中有重建字样的面板控件（右栏候选卡 title 里就带
         * “重建”），把环从 5.27 这格上抢走；落位这一手真正要点的是地图格。
         */
        return {
          hex: REBUILD_HEX,
          note: '点地图上列佩利的高亮格；没看到环就先回死亡堆点这辆侦察车。',
        }
      case 'fuel': {
        if (!phaseAtLeast(workbench.phase, 'movement')) return { buttonTexts: ['进入下一环节'] }
        // 12.5c-A：右键「加油」组里点的是「编队法（12.5c-A）」这一项，不是单独单位法
        return {
          hex: stackHex.value,
          texts: ['编队法（12.5c-A）'],
          buttonTexts: ['编队法（12.5c-A）'],
        }
      }
      case 'move-mode':
        /*
         * 5.4a：改模式只有右键菜单这一个入口（项名「改变朝向 → 移动模式」）。
         * 该子菜单默认**折叠**、项在展开后才渲染 ⇒ 单靠文字定位会一个环都画不出来，
         * 故同时给堆叠格：玩家先看到单位被框住，右键再展开「模式改变」组。
         */
        return { hex: stackHex.value, texts: ['改变朝向 → 移动模式'] }
      case 'scout':
        return { hex: SCOUT_HEX, texts: ['开拔'] }
      case 'scout-supply':
        // 断补是既成事实；这一步真正的"下一步动作"是叫斯图卡扫那格苏军（类型由右键菜单定）
        return strikeTarget()
      case 'strafe-1':
      case 'strafe-2':
        return strikeTarget()
      case 'fighter-sweep':
        return fighterSweepTarget()
      case 'move':
        return { hex: MOVE_HEX, texts: ['开拔'] }
      case 'overrun-1':
        return { hex: TARGET_HEX, texts: ['突袭'] }
      case 'artillery-move':
        return { hex: MOVE_HEX, texts: ['开拔'] }
      case 'barrage-city':
        // 10.1：火炮开火的入口是右键敌方目标后的菜单项「炮击」——面板里并没有叫「弹幕」的按钮
        return { hex: CITY_HEX, texts: ['炮击', '弹幕'] }
      case 'capture-city':
        return { hex: CITY_HEX, texts: ['进攻'] }
      case 'combat-supply': {
        const state = workbench.combatState
        if (state !== null && state.step === 'combatSupply') {
          if (!workbench.combatInputs.supplyConfirmed.attacker) {
            return {
              hex: workbench.combatSupplyDumps.find((item) => item.side === 'attacker')?.dumps[0]
                ?.hex,
              texts: ['确认攻方补给'],
            }
          }
          if (!workbench.combatInputs.supplyConfirmed.defender) {
            return { texts: ['确认守方补给'] }
          }
          return { texts: ['进入行动值'] }
        }
        return { texts: ['确认攻方补给'] }
      }
      case 'combat-ar':
        return workbench.combatInputs.attackerArUnitId === null
          ? { texts: ['攻方 AR 单位', '宣布攻方 AR'] }
          : { texts: ['攻方宣布'] }
      case 'combat-finish': {
        const step = workbench.combatState?.step
        if (step === 'declareTerrain' || DICE_STEPS.has(step ?? '')) {
          return { texts: ['确认地形 ⇒ 自动结算到战果'] }
        }
        if (step === 'losses') return { texts: ['确认强制损失'] }
        if (step === 'options') return { texts: ['提交选项', '忽略选项'] }
        if (step === 'retreat') return retreatTarget()
        if (step === 'advance') return { texts: ['推进并结束', '结束战斗（不推进）'] }
        return { buttonTexts: ['进入下一环节'] }
      }
      case 'bombing': {
        if (workbench.segmentStep?.id !== 'movement.barrage') {
          return { buttonTexts: ['进入下一环节'] }
        }
        return bombingTarget()
      }
      case 'supply-phase': {
        if (phaseAtLeast(workbench.phase, 'reaction')) return {}
        if (workbench.phase !== 'supply') return { buttonTexts: ['进入下一环节'] }
        if (!workbench.supplyFeedingSettled) {
          return {
            buttonTexts: ['生成补给计划', '刷新计划', '确认供养与断补'],
          }
        }
        const duty = workbench.supplyPhasePlan?.attritionDuty.find(
          (item) => !workbench.attritionAppliedHexes.includes(`${item.hex.col}.${item.hex.row}`),
        )
        if (duty !== undefined) {
          return {
            hex: duty.hex,
            buttonTexts: ['掷损耗骰', '确认无损耗', '确认损失分配'],
          }
        }
        return { buttonTexts: ['进入下一环节'] }
      }
      case 'reaction-attack':
        /*
         * 2026-11-23：反扑由**玩家当守方**打完（补给 / 行动值 / 防御地形 / 战果四步），
         * 这一步只负责「苏军压上来、战斗窗弹开」——脚本已经在跑，没有按钮可点，
         * 所以只框住它冲过来的那一格。
         */
        return { hex: reactionDefenseHex.value }
      case 'reaction-supply': {
        const state = workbench.combatState
        if (state !== null && state.step === 'combatSupply') {
          if (!workbench.combatInputs.supplyConfirmed.defender) {
            const dumps = workbench.combatSupplyDumps.find(
              (item) => item.side === 'defender',
            )?.dumps
            /*
             * 9.5 / 12.4：守方的付款来源是在**地图上点补给站**声明的（面板里没有下拉框）。
             * 默认「守方支付」是勾上的 ⇒ 先框住离阵地最近的守方站；已经选过来源、或
             * 玩家改选「不付」（以一半战斗值防御）时，才把环挪到「确认守方补给」按钮上。
             */
            const dump = dumps?.[0]
            const picked = workbench.combatSupplyDumpIds.defender !== null
            if (!picked && workbench.combatInputs.defenderProvides && dump !== undefined) {
              return { hex: dump.hex, texts: ['守方支付'] }
            }
            return {
              ...(dump === undefined ? {} : { hex: dump.hex }),
              buttonTexts: ['确认守方补给'],
              texts: ['守方支付', '确认守方补给'],
            }
          }
          return { buttonTexts: ['进入行动值'], texts: ['进入行动值'] }
        }
        return { buttonTexts: ['确认守方补给'] }
      }
      case 'reaction-ar':
        if (workbench.combatInputs.defenderArUnitId === null) {
          return { texts: ['守方 AR 单位'] }
        }
        return { buttonTexts: ['守方宣布并继续'], texts: ['守方 AR 单位'] }
      case 'reaction-terrain':
        return {
          buttonTexts: ['确认地形 ⇒ 自动结算到战果'],
          texts: ['守方防御地形', '确认地形 ⇒ 自动结算到战果'],
        }
      case 'reaction-await': {
        const step = workbench.combatState?.step
        if (step === 'losses') return { buttonTexts: ['确认强制损失'], texts: ['确认强制损失'] }
        if (step === 'options')
          return { buttonTexts: ['提交选项', '忽略选项'], texts: ['提交选项', '忽略选项'] }
        // 9.10b 苏军（脚本）先撤：那一段玩家无事可做，只给等待文案；守方撤退才归玩家点
        if (step === 'retreat') {
          if (workbench.combatRetreatPlans.some((plan) => plan.side === 'defender'))
            return retreatTarget('defender')
          return { note: '这一半是苏军在撤（脚本代演），等它撤完就轮到你。' }
        }
        return { texts: ['战果'] }
      }
      default:
        return {}
    }
  }

  /** 教学线的固定顺序；`done` 只读既有状态，不做规则判断 */
  const steps = computed<TutorialStepView[]>(() => {
    const source: {
      id: string
      title: string
      hint: string
      intro?: string
      done: () => boolean
    }[] = [
      {
        id: 'setup-soviet',
        title: '敌军布设（AI）',
        hint: '霍特：先看看敌军怎么摆的，找出最薄弱的那一段。',
        intro: '敌第 19 集团军自南方调来，火车上还没卸完。',
        done: () => setup.finished || setup.setupSideCursor !== 'soviet',
      },
      {
        id: 'setup-air',
        title: '飞机先入盒',
        hint: '霍特：所有飞机先进盒，我给令之前谁也不许起飞。',
        intro: '空军归集群掌握，你要做的只有呼叫这一件事。',
        done: () =>
          !setup.pendingPlacement.some((item) => item.category === 'air' && item.side === 'axis'),
      },
      {
        id: 'setup-start',
        title: '开始游戏',
        hint: '霍特：都摆好了就开战，今天只有这一回合。',
        intro: '剧本定在 1941 年 7 月 8 日，一天之内分胜负。',
        done: () => setup.finished,
      },
      {
        id: 'air-refit',
        title: '整备飞机',
        hint: '霍特：点「整备」，让全体挂上弹待命。',
        intro: '斯图卡是俯冲轰炸机，专门打地面目标；Bf.110 担任护航。',
        done: () => boxedInactiveCount.value === 0,
      },
      {
        id: 'reinforce-sp',
        title: '增援 SP',
        hint: '霍特：掷骰检定 → 逐张点手牌 → 按高亮位置落位。',
        intro: '补给表给 SP、补员表给 Pax 与 Eq。一张放完再放下一张，别的先别点。',
        // 手牌放完（SP 已落 + Pax/Eq 归零）才过；「结束本段」会作废未放项 ⇒ 也归零
        done: () =>
          (hasSupplyArrival() && workbench.replPending.pax + workbench.replPending.eq === 0) ||
          phaseAtLeast(workbench.phase, 'movement'),
      },
      {
        id: 'advance-rebuild',
        title: '进入重建段',
        hint: '霍特：手牌放完点「结束本段」，再点「进入下一环节」。',
        intro: '增援补员表发下 Pax 与 Eq 各一份；重建那辆侦察车要花 1 Eq，从补员点数里扣。',
        done: () =>
          workbench.segmentStep?.id === 'reinforcement.rebuild' ||
          phaseAtLeast(workbench.phase, 'movement'),
      },
      {
        id: 'rebuild-open',
        title: '拣出装甲侦察车',
        hint: '霍特：盒 → 死亡堆，点这辆侦察营；点中即自动进入落位。',
        intro:
          '先前那一仗，我部伤亡很重。后方预备队已经调上来，把缺额补回我部，花 1 Eq 就能重建建制。',
        done: () =>
          workbench.deadPilePickId === TUTORIAL_RECON_ID ||
          // 右栏「可重建」阵列点卡片也进 13.5a（`beginDeadPileRebuildNow` 只写这个字段），
          // 只认 deadPilePickId 会把从阵列进的玩家卡在这一步
          workbench.rebuildPickUnitId === TUTORIAL_RECON_ID,
      },
      {
        id: 'rebuild-place',
        title: '落到列佩利',
        hint: '霍特：点列佩利，花 1 Eq 把它拉回来。',
        intro: '重建要消耗装备点数，不是白得的。',
        done: () => workbench.units.some((unit) => unit.unitId === AX_RECON_ID),
      },
      {
        id: 'move-mode',
        title: '两个摩步翻移动面',
        hint: '霍特：右键点在堆上 → 展开「模式改变」→ 点「改变朝向 → 移动模式」。',
        /*
         * 2026-11-22（用户）：「指引细一点，包括告诉玩家要右键点击」——
         * 菜单项藏在右键菜单的「模式改变」分组里，分组默认收起，
         * 只说「右键 + 菜单项」玩家会当场卡在找不到那一项。
         */
        intro:
          '右键点在堆上弹出菜单；「模式改变」分组默认收起，先展开，再点「改变朝向 → 移动模式」。战斗面 8-4-3 走不远，两个摩步都要翻到移动面 4-4-14。',
        done: () => motInfInMoveMode.value,
      },
      {
        id: 'fuel',
        title: '编队法加油',
        hint: '霍特：右键这堆 →「加油」→「编队法（12.5c-A）」，整堆都要加。',
        intro: '整堆一次付清，燃料点从当地补给堆（SP）里扣；漏加一枚，它就一步也走不了。',
        // 12.5a：没燃料就不能花 MP ⇒ 堆里**每个战斗单位**都得加过油，否则后面 MC 会开不动
        done: () => stackCombatFuelled(),
      },
      {
        id: 'scout',
        title: '侦察营绕到维捷布斯克西北',
        hint: '霍特：只选 30 侦察营，绕到维捷布斯克西北，停下就过。',
        intro: '履带与徒步单位可以无视敌方控制区（ZOC）穿行；侦察营正好插到坦克师背后。',
        done: () => scoutMoved(),
      },
      {
        id: 'scout-supply',
        title: '补给接不上',
        // 信息步也要写清"下一步做什么"，否则玩家以为卡住了（用户 2026-11-20）
        hint: '霍特：它断补了——别管它，右键那格苏军 →「射击」→「低空扫射」。',
        intro: '维捷布斯克西北与后方不连通，所以这枚侦察营本回合吃不到补给。',
        // 信息步：玩家叫第一轮斯图卡即视为看过、继续推进
        done: () => strafeCount.value >= 1,
      },
      {
        id: 'strafe-1',
        title: '第一次低空扫射',
        // 2026-11-23（用户）：类型只在右键菜单里定 ⇒ 提示写清右键路径，窗口内不再选类型
        hint: '霍特：右键那格苏军 → 展开「射击」→ 点「低空扫射」。',
        intro: '斯图卡低空扫射，专打暴露的坦克。任务类型在菜单里就定了，窗口里只选机、发起。',
        done: () => strafeCount.value >= 1,
      },
      {
        id: 'strafe-2',
        title: '第二次低空扫射',
        hint: '霍特：右键那格 → 展开「射击」→ 点「低空扫射」。',
        intro: '换第二架斯图卡，同一目标再压一遍。',
        done: () => strafeCount.value >= 2,
      },
      {
        id: 'move',
        title: '两个摩步贴上去',
        hint: '霍特：两个摩步沿公路开到维捷布斯克城西，贴住敌军。',
        intro: '沿次干道走过去只花 1.5 MP；移动面 14 MP，突袭的 3 MP 留得下。',
        done: () => motInfUnits.value.every((unit) => hexDistance(unit.hex, TARGET_HEX) === 1),
      },
      {
        id: 'overrun-1',
        title: '两个摩步突袭城西敌军',
        hint: '霍特：两个摩步一起压上去，突袭城西的敌军。',
        intro:
          '炮兵团标的是括号攻击值，没有进攻能力，不能参加突袭；两个摩步以 4+4 进攻，突袭扣 3 MP。',
        done: () => overrunDoneAt(1, TARGET_HEX),
      },
      {
        id: 'combat-supply',
        title: '战斗补给',
        hint: '霍特：先确认补给。补给没确认，攻击不许开始。',
        intro: '没有弹药补给，无法发起任何进攻。',
        done: () => supplyStepDone(),
      },
      {
        id: 'combat-ar',
        title: '选 AR 单位',
        hint: '霍特：挑一枚带 AR 的单位，宣布攻击。',
        intro: 'AR 是行动值，这一堆里由最强者承担。',
        done: () => arStepDone(),
      },
      {
        id: 'combat-finish',
        title: '结算战斗',
        hint: '霍特：一段一段走完，顺序不能颠倒。',
        intro:
          '战斗是固定的几段，每一段都要确认。轮到你撤退时，先在地图上逐枚点落点；若出现「额外损失」，由你从 DG 单位里选承受者，再确认撤退。',
        done: () => combatFinished(),
      },
      {
        id: 'artillery-move',
        title: '炮兵跟上来',
        hint: '霍特：单独选炮兵团，开拔 → 推到维捷布斯克城西。',
        intro: '炮兵不需要贴脸：弹幕够得着维捷布斯克，从前线就能打进去。',
        done: () => artilleryInRange(),
      },
      {
        id: 'fighter-sweep',
        title: '战斗机扫荡敌机',
        hint: '霍特：派 Bf110 扫城里敌机——右键那座敌机场，菜单点「战机扫荡」。',
        intro:
          '维捷布斯克城里停着敌军的 LaGG.3，正在我部截击机够得着的距离内。这是战斗机对战斗机的硬仗，双方都有风险；先把敌机压住，轰炸机才敢进去。空战一键结算：我方迎战机取空战值最高的那架，敌机由敌军自己挑，你不必替它点。',
        done: () => fighterSweepDone(),
      },
      {
        id: 'bombing',
        title: '空军轰炸维捷布斯克',
        hint: '霍特：护航轰炸机炸维捷布斯克——右键该城，菜单点「轰炸」。',
        intro:
          '两队 Ju.88 和一队 Do.17z 投弹，没去扫荡的那架 Bf.110 留下护航；敌 I.153 从拦截距离内起飞迎击。用战斗机给轰炸机护航，没有护航的轰炸机是脆弱的。拦截机由敌军自己派，挨拦的那一刻要你来点名哪一架迎战——挑战斗机。',
        done: () => bombingDone(),
      },
      {
        id: 'reaction-attack',
        title: '敌军坦克师反扑',
        hint: '霍特：敌军把最后一支坦克师放出来了，正压向我部阵地。',
        intro:
          '预备用完了才轮到它。这一仗你是守方——弹药付不付、由哪一枚报行动值、按哪种地形挡，三个决定都由你来做。',
        // 教学不能跳步：苏军反扑必须真打出来（脚本失败不放过，见 runReactionAttack）
        done: () => reaction.value !== 'idle' || reactionFought.value,
      },
      {
        id: 'reaction-supply',
        title: '守方弹药',
        hint: '霍特：我方掏不掏弹药，你说了算。',
        intro: '不掏就按一半战力挡；掏了就从身后的补给站扣。掏不掏，最后差在敌人掷骰那一下上。',
        // 9.5：守方的补给决定归守方玩家（两边都确认后战斗才往下走）
        done: () => reactionSupplyDone(),
      },
      {
        id: 'reaction-ar',
        title: '谁来报行动值',
        hint: '霍特：挑一枚守在阵地上的兵，由它替全堆报数。',
        intro: '行动值高的那一枚替全堆报数；报得越高，敌人的骰子越难看。守方后宣布。',
        // 9.6：守方行动值由玩家宣布（攻方那一侧脚本已代点）
        done: () => reactionArDone(),
      },
      {
        id: 'reaction-terrain',
        title: '按哪种地形挡',
        hint: '霍特：定下地形，敌人的骰子和战果就一起出。',
        intro: '地形决定战斗表按哪一行结算；同一个攻防比，换一行就是另一种结果。',
        // 9.4b/9.4c：守方选防御地形 ⇒ 攻防比落地
        done: () => reactionTerrainDone(),
      },
      {
        id: 'reaction-await',
        title: '承受战果',
        hint: '霍特：损失、撤退、推进，一屏一个决定。',
        intro:
          '敌人那一半由敌军自己结，你只管自己这一半：先认强制损失，再把选项点数分到单位或格子上去。撤退时在地图上逐枚点落点；若出现「额外损失」，由你从 DG 单位里选承受者。',
        // 教学不能跳步：这一仗不收束，引导不动
        done: () => reaction.value === 'done',
      },
      {
        id: 'barrage-city',
        title: '炮火压制维捷布斯克',
        hint: '霍特：炮兵弹幕打城里的敌军。',
        intro: '炮兵弹幕要先扣下炮弹，再打向城里的敌军；这一步归炮兵段结算，与空军各走各的时段。',
        // 教学不能跳步：弹幕必须真的落在 19.27 并结算，阶段推进不兜底
        done: () => cityBarraged(),
      },
      {
        id: 'capture-city',
        title: '攻入维捷布斯克',
        hint: '霍特：轮到我部了——进攻维捷布斯克，把这座城拿下来。',
        intro: '战斗阶段由你宣布进攻：补给 → AR → 地形 → 奇袭 → 骰面。这一段走完，胜负自然见分晓。',
        // 教学不能跳步：必须真的把 19.27 打下来，阶段推进不兜底
        done: () => cityTaken(),
      },
    ]
    return source.map((step) => ({
      id: step.id,
      title: step.title,
      hint: step.hint,
      intro: step.intro,
      target: targetOf(step.id),
      done: step.done(),
    }))
  })

  // 当前步只向前推：达成即放行；不会因为后续把飞机再飞成未激活而退回「整备」
  watch(
    () => `${String(active.value)}|${steps.value.map((step) => String(step.done)).join('')}`,
    () => {
      if (!active.value) return
      while (cursor.value < steps.value.length && steps.value[cursor.value]?.done === true) {
        cursor.value += 1
      }
      /*
       * 2026-11-22：教学收束（越过最后一步）后必须把演出用的固定骰收回。
       * 这对 ref 是**模块级**的（`fire-resolution` 的 `rollCombatDice` / `rollCombatSurprise`
       * 直接读），不收回则本局后续每一场战斗都被钉成这一场的奇袭与骰面。
       * 收回点放在这里而不是 `currentStep`：末步一达成，`cursor` 立刻越过它、
       * `currentStep` 随即返回 null，任何依赖 `step.id === 'capture-city'` 的清空分支
       * 都再也进不去了。
       */
      if (cursor.value >= steps.value.length) {
        combatFixedDie.value = null
        combatFixedSurprise.value = null
      }
    },
    { immediate: true, flush: 'sync' },
  )

  /* ────────────────────── 开局脚本（只改开局数据，不改判定） ────────────────────── */

  /** 教学脚本：苏军基地两架敌机 + 第二队 Ju.88 + 一个合法的反击预备 */
  function applyBoardScript(): void {
    if (!active.value || scriptApplied.value) return
    if (!setup.finished) return
    scriptApplied.value = true

    /*
     * 苏军空军基地 19.28 正好有一队 I.153 和一队 LaGG.3（用户口径）。
     * 两者先不激活：扫射目标 18.27 虽在 10 格巡逻区内，也不能让它们提前参战；
     * LaGG.3 在战机扫荡课激活，I.153 到轰炸课才升空拦截。
     */
    if (!workbench.airUnits.some((air) => air.instanceId === TUTORIAL_SU_I153_ID)) {
      const record = findAircraftRecord('su-aircraft-ru-i-153')
      if (record !== undefined) {
        workbench.airUnits.push(
          toConsoleAirUnit({
            aircraft: record,
            instanceId: TUTORIAL_SU_I153_ID,
            hex: { ...BOMB_HEX },
            side: 'soviet',
            airStatus: 'inactive',
          }),
        )
      }
    }
    if (!workbench.airUnits.some((air) => air.instanceId === TUTORIAL_SU_LAGG_ID)) {
      const record = findAircraftRecord('su-aircraft-ru-lagg-3')
      if (record !== undefined) {
        workbench.airUnits.push(
          toConsoleAirUnit({
            aircraft: record,
            instanceId: TUTORIAL_SU_LAGG_ID,
            hex: { ...BOMB_HEX },
            side: 'soviet',
            airStatus: 'inactive',
          }),
        )
      }
    }

    // Intro 只有一队 Ju.88；教学轰炸要求两队 ⇒ 第二队随开局脚本进图外盒、同受整备
    if (!workbench.airUnits.some((air) => air.instanceId === TUTORIAL_EXTRA_JU88_ID)) {
      const record = findAircraftRecord(BOMBING_AIRCRAFT[0][0])
      if (record !== undefined) {
        const origin = workbench.airUnits.find(
          (air) => air.side === 'axis' && air.aircraftId === BOMBING_AIRCRAFT[0][0],
        )?.hex ?? { col: 2, row: 2 }
        workbench.airUnits.push(
          toConsoleAirUnit({
            aircraft: record,
            instanceId: TUTORIAL_EXTRA_JU88_ID,
            hex: { ...origin },
            side: 'axis',
            airStatus: 'inactive',
          }),
        )
        workbench.setAirInBoxMembership(TUTORIAL_EXTRA_JU88_ID, true)
      }
    }

    /*
     * 18 Tk Div 的「预备 + 移动面」已由**初设脚本**（`applyTeachingSetup`）在初设阶段落下，
     * 这里只补油：12.5a 的履带单位不加油不能消耗 MP（教学反扑要它走路 + 突袭）。
     * 不再在这里改模式 —— 剧本数据按规则书放印面战斗面，教学那套只走初设那一处。
     * 读档回来时初设早已结束（`applyTeachingSetup` 不会再跑）⇒ 顺手把教学的预备额度补回本局。
     */
    gameSession.setSetupOverride({
      reserveMarkers: { soviet: TEACHING_SETUP.sovietReserveMarkers },
    })
    const tk = workbench.units.find(
      (unit) => unit.side === 'soviet' && unit.unitId === 'su-armor_tk-ru-18-tk-div',
    )
    if (tk !== undefined) tk.fuelled = true

    // 反应段的反击要付战斗补给：在 19.26 给苏军一处可用补给站（12.3a 相邻拖取）
    if (!workbench.spDumps.some((dump) => dump.id === 'tutorial-su-supply')) {
      workbench.spDumps.push({
        id: 'tutorial-su-supply',
        side: 'soviet',
        hex: { ...REACTION_START },
        sp: 6,
        t: 0,
      })
    }

    /*
     * 13.5a 重建教学：**不动 HQ**（用户 2026-11-19）——39 军 HQ 就留在剧本初设的 5.27。
     * 重建演示点就是它脚下的 5.27（REBUILD_HEX，13.5a 允许 0 格）；补员单位由增援补员表发放后，
     * 玩家把 Pax/Eq 落在 5.27（39 军 HQ 格，2.1 的可溯源格），再花 1 Eq 从死人堆拉回侦察营。
     * 重建后的单位**不需要马上移动**：教学后续步骤不再要求它开拔。
     */

    // 死亡堆放一辆侦察营（Intro 没有该型 ⇒ 重建后 `units` 里才会出现）
    if (!workbench.deadPile.some((entry) => entry.instanceId === TUTORIAL_RECON_ID)) {
      const record = findUnitRecord(AX_RECON_ID)
      if (record !== undefined) {
        workbench.deadPile.push(
          toConsoleUnit({
            record,
            instanceId: TUTORIAL_RECON_ID,
            hex: { ...REBUILD_HEX },
            side: 'axis',
          }),
        )
        workbench.pushLog(
          'info',
          '教学：死亡堆有一辆侦察营可重建（13.5a：补员同格、战斗模式 HQ 两格内）',
          '13.5',
        )
      }
    }
  }

  watch(() => `${String(active.value)}|${String(setup.finished)}`, applyBoardScript, {
    immediate: true,
    flush: 'sync',
  })

  // 战机扫荡课：LaGG.3 升空当靶子；扫荡后它两败俱伤返航，I.153 仍留在基地等轰炸课
  watch(
    () => steps.value[cursor.value]?.id ?? '',
    (id) => {
      if (!active.value || id !== 'fighter-sweep') return
      const lagg = workbench.airUnits.find((air) => air.instanceId === TUTORIAL_SU_LAGG_ID)
      if (lagg !== undefined && lagg.airStatus === 'inactive') lagg.airStatus = 'active'
    },
    { flush: 'sync' },
  )

  /*
   * 苏军 I.153 的升空时机＝**拦截步**（见下方 `airState` 里 `step === 'interception'` 的说明）。
   *
   * 2026-11-23（用户口径「I.153 就是要在教学玩家轰炸的时候拦截玩家」）：修前这里在
   * 「教学步骤到 bombing / 进入 movement.barrage 段」就把它升空 ⇒ 它作为目标格上唯一的
   * 苏军激活机，逼出 14.3 的空战；打完返航转非激活，14.5 拦截就永远轮不到。
   * 现在不留任何提前升空点，只在 D 步落位。
   */

  /* ────────────────────── 教学脚本的固定骰面（既有裁判入口） ────────────────────── */

  watch(
    () => workbench.barrageState,
    (state) => {
      if (!active.value || state === null || state.finished) return
      if (state.kind !== 'air' || state.targetHex === null) return
      if (!sameHex(state.targetHex, TARGET_HEX)) return
      // 第一次固定为 2（Ju.87 的 12-16 列 ⇒ 未命中）；第二次固定为 9（同列 ⇒ [1/2]，飞机轰炸按 10.0a 直接判 DG）
      workbench.barrageInputs.die = strafeCount.value === 0 ? 2 : 9
    },
    { flush: 'sync' },
  )

  /*
   * 2026-11-19：轰炸教学要**轴心稳赢且炸出防御方受损**，不能靠运气。
   *
   * · 拦截空战（14.3e）：I.153 ACV 1 vs 迎战 Bf.110 ACV 3 ⇒ 修正骰 = 6 + 1 − 3 = 4 ≤ 6，
   *   拦截机返航（轴心胜）；损失骰固定 1（无损失）。
   * · 防空（14.4e）：固定 12 + 损失骰 1 ⇒ 不命中，任务机完整进入轰炸。
   * · 轰炸（10.0a）：四机轰炸值 12+12+8+5 = 37 ⇒ 初始列 25-40；骰面 11 ⇒ 「1/2」
   *   （DG + 1 点军力损失），随后由玩家在「确认受损单位」里落盘。
   */
  watch(
    () => workbench.airState,
    (state) => {
      if (!active.value || state === null || state.finished) return
      // 教学的两类空袭：轰炸是 barrage，低空扫射是 hip_shoot——拦截骰都要固定
      if (state.kind !== 'barrage' && state.kind !== 'hip_shoot') return
      /*
       * 2026-11-21：**任务刚发起时 `airState.targetHex` 可能还没落地**（目标还只在输入层），
       * 旧代码在这里 `return` ⇒ 拦截步永远没人宣布，教学直接卡死。
       * 改按 kind 兜底：教学里 barrage 就是 19.28 的轰炸、hip_shoot 就是 18.27 的扫射；
       * targetHex 一旦有值仍按格精确判定，不放松。
       */
      const isTutorialTarget =
        state.targetHex === null
          ? true
          : sameHex(state.targetHex, BOMB_HEX) || sameHex(state.targetHex, TARGET_HEX)
      if (!isTutorialTarget) return
      const isBombingRun = state.kind === 'barrage'
      if (state.step === 'interception') {
        workbench.airInputs.interceptDie = 6
        workbench.airInputs.interceptLossDie = 1
        /*
         * 2026-11-23（用户口径）：**I.153 就是要在这一趟轰炸里拦截玩家**。
         *
         * 它停在 19.28 —— 那既是任务格、也是苏军空军基地，所以它只要在**任务发起时**
         * 就是激活的，14.3 必定先在目标格打一场空战（`airCombatOccursAt`：格内有敌方基地
         * 且双方都有激活机 ⇒ 必打，不是可选择项）；那一仗一打完它就返航转非激活，
         * 14.5 的拦截再也发生不了（修前教学正是这样把拦截课整段丢掉的）。
         * ⇒ 改成**进入 D 步这一刻**才让它升空：发起时格内没有敌方激活机 ⇒ 14.3 不发生；
         *   到了 D 步它已可出击 ⇒ 14.5 合法，资格仍由 14.4c 现场判（`airInterceptionResponse`
         *   是实时派生，先升空再取候选即可）。
         *
         * 2026-11-21：**脚本演苏军** —— 苏军的拦截由脚本宣布并选机，玩家是被拦截方
         * （不替对手勾「宣布拦截」、选机）。I.153 是教学里唯一的苏军战斗机，
         * 找不到就退回引擎给的第一架候选。
         */
        const i153 = workbench.airUnits.find((air) => air.instanceId === TUTORIAL_SU_I153_ID)
        if (
          i153 !== undefined &&
          i153.airStatus === 'inactive' &&
          isBombingRun &&
          state.targetHex !== null &&
          sameHex(state.targetHex, BOMB_HEX)
        )
          i153.airStatus = 'active'
        if (workbench.airState?.interception?.declared !== true) {
          const candidates = workbench.airInterceptorCandidates
          const fixed =
            candidates.find((air) => air.instanceId === TUTORIAL_SU_I153_ID) ?? candidates[0]
          if (fixed !== undefined) {
            workbench.airInputs = {
              ...workbench.airInputs,
              interceptDeclared: true,
              interceptorId: fixed.instanceId,
            }
            workbench.declareInterceptionNow()
          }
        }
      }
      if (state.step === 'flak' && isBombingRun) {
        workbench.airInputs.flakDie = 12
        workbench.airInputs.lossDie = 1
      }
    },
    { flush: 'sync' },
  )

  /*
   * 14.6 战机扫荡的 14.3e 空战：Bf110 ACV 3 vs LaGG.3 ACV 2。
   * 固定 2 骰 = 6 ⇒ 修正骰 6+3−2 = 7（双方返航）；损失骰 5 ⇒ 两架各损 1 军力
   * （14.3e-C：双方返航也掷损失骰）——正是用户要的「两败俱伤，两个都回去」。
   * 走既有 `airInputs.airCombatDice` 裁判骰入口，不改空战表 / 损失判定。
   */
  watch(
    () => workbench.airState,
    (state) => {
      if (!active.value) return
      if (
        state === null ||
        state.finished ||
        state.kind !== 'fighter_sweep' ||
        state.step !== 'airCombat'
      ) {
        workbench.airInputs.airCombatDice = null
        return
      }
      workbench.airInputs.airCombatDice = [{ die: 6, lossDie: 5 }]
    },
    { flush: 'sync' },
  )

  /*
   * 2026-11-23（用户口径）：14.3e-B 逐轮点名里**守方（苏军）那一半由苏军自选**
   *
   * 教学局苏军由脚本接管，它的飞机就不该摊在玩家面前让他代挑（`AirPanel` 里那一列
   * 守方点名已经按「守方阵营 = AI/脚本」收掉）。脚本的选法照 14.3e-B 的缺省口径：
   * 每轮取该格 ACV 最高的苏军激活机 —— 与引擎 `pickHighestAcv` 同口径，
   * 所以空战表、骰链与「两败俱伤」的演出都不变，只是不再由玩家替对手点机。
   *
   * 不读 `state.combat.roles`：任务刚发起时它可能还是 null（实测），而 14.3c 里
   * 由玩家发起任务 ⇒ 守方恒为苏军；按「任务格上的苏军激活机」取名更稳。
   */
  watch(
    () => workbench.airState,
    (state) => {
      if (!active.value) return
      const target = workbench.airTargetHex
      const inAirCombat =
        state !== null &&
        state.finished !== true &&
        state.step === 'airCombat' &&
        target !== null &&
        hotseat.scriptedSide === 'soviet' &&
        state.combat?.roles.defenderSide !== 'axis'
      if (!inAirCombat) {
        if (workbench.airInputs.airCombatPicks.length > 0) workbench.airInputs.airCombatPicks = []
        return
      }
      const defenders = workbench.airUnits.filter(
        (air) =>
          air.side === 'soviet' &&
          air.airStatus === 'active' &&
          air.steps > 0 &&
          sameHex(air.hex, target),
      )
      const attackers = workbench.airUnits.filter(
        (air) =>
          air.side === 'axis' &&
          air.airStatus === 'active' &&
          air.steps > 0 &&
          sameHex(air.hex, target),
      )
      const chosen =
        [...defenders].sort((a, b) => b.airCombatRating - a.airCombatRating)[0]?.instanceId ?? null
      if (chosen === null) return
      // 轮数上界＝双方在场机数之和（与 `airCombatRoundBudget` 同口径）
      const rounds = Math.max(1, defenders.length + attackers.length)
      const rows = Array.from({ length: rounds }, () => ({
        attackerAircraftId: null as string | null,
        defenderAircraftId: chosen,
      }))
      const same =
        rows.length === workbench.airInputs.airCombatPicks.length &&
        rows.every(
          (row, index) =>
            workbench.airInputs.airCombatPicks[index]?.defenderAircraftId ===
              row.defenderAircraftId &&
            workbench.airInputs.airCombatPicks[index]?.attackerAircraftId === null,
        )
      if (!same) workbench.airInputs.airCombatPicks = rows
    },
    { flush: 'sync' },
  )

  watch(
    () => workbench.barrageState,
    (state) => {
      if (!active.value || state === null || state.finished) return
      if (state.targetHex === null || !sameHex(state.targetHex, BOMB_HEX)) return
      /*
       * 30 点轰炸值、骰面 11：城格（Minor City）把列下压一档 ⇒ 落在「1/2」格。
       * 10.0a 的「1/2」要再掷取整骰（4-6 才损 1 点军力）——教学要**稳出损伤**，
       * 所以连取整骰一起固定为 5（≥4 ⇒ DG + 1 军力损失）。
       */
      workbench.barrageInputs.die = 12
      workbench.barrageInputs.halfDie = 5
    },
    { flush: 'sync' },
  )

  /* ── 反应段：苏军反击（脚本只演攻方那一半，守方决策交给玩家） ── */

  /**
   * 反应段那一仗里**只由脚本替苏军点**的那几段（用户 2026-11-23 口径）
   *
   * 这一仗苏军是攻方、玩家是守方。通规 9.2 九步里属于「攻方」的补给、行动值、强制损失、
   * 选项、撤退落点、战后推进若没人点，战斗窗只会停在「对方正在…」的等待态（教学外壳把
   * 攻方从玩家手里收走了）⇒ 脚本按既有入口替它点完；
   * 属于「守方」的补给、行动值、防御地形、损失与选项**一律不碰**，留给玩家自己在窗里做。
   *
   * 返回「这次有没有替苏军推进一步」：false ＝ 当前正停在玩家该做的那一步。
   */
  function driveSovietCombatSide(): boolean {
    let progressed = false
    for (let n = 0; n < 12; n++) {
      const state = workbench.combatState
      if (state === null || state.finished === true) break
      /* 通规 9.5：攻方那一份战斗补给（守方付不付、从哪座站付，由玩家定） */
      if (state.step === 'combatSupply') {
        if (workbench.combatInputs.supplyConfirmed.attacker) break
        const dump = workbench.combatSupplyDumps.find((item) => item.side === 'attacker')?.dumps[0]
        if (dump !== undefined && workbench.combatSupplyDumpIds.attacker === null)
          workbench.pickCombatSupplyDump('attacker', dump.id)
        if (!workbench.confirmCombatSupplySide('attacker')) break
        progressed = true
        continue
      }
      /* 通规 9.6：攻方先宣布行动值，守方后宣布 —— 守方这一侧留给玩家 */
      if (state.step === 'declareAr') {
        if (state.declaredAttackerArUnitId !== null && state.declaredAttackerArUnitId !== undefined)
          break
        const attackerId = workbench.combatAttackers[0]?.instanceId
        if (attackerId === undefined) break
        workbench.combatInputs.attackerArUnitId = attackerId
        if (!workbench.declareCombatArStep('attacker')) break
        progressed = true
        continue
      }
      /* 通规 9.10b：攻方先结算 —— 强制损失（9.11）由脚本按规范分配确认 */
      if (state.step === 'losses' && state.resolution.stage.startsWith('attacker')) {
        if (!workbench.confirmCombatLosses()) break
        progressed = true
        continue
      }
      /* 通规 9.10a：攻方选项一律吃军力损失（不撤退、不挪盘面） */
      if (state.step === 'options' && state.resolution.stage.startsWith('attacker')) {
        const requirement = workbench.combatRequirement
        if (requirement === null) break
        workbench.combatInputs.optionRetreatHexes = 0
        workbench.combatInputs.optionLossPoints = requirement.options
        if (!workbench.confirmCombatOptions()) {
          workbench.combatInputs.optionRetreatHexes = requirement.options
          workbench.combatInputs.optionLossPoints = 0
          if (!workbench.confirmCombatOptions()) break
        }
        progressed = true
        continue
      }
      /* 通规 9.12：攻方先撤 —— 落点仍由引擎给，脚本只按第一顺位替它选 */
      if (state.step === 'retreat') {
        const attackerPlans = workbench.combatRetreatPlans.filter(
          (plan) => plan.side === 'attacker',
        )
        let filled = false
        for (const plan of attackerPlans) {
          for (const row of plan.units) {
            if (row.chosen !== null) continue
            const destination =
              row.destinations.find((item) => !item.forcedDestruction) ?? row.destinations[0]
            if (destination === undefined) continue
            if (workbench.setRetreatDestinationNow(row.unitId, destination.hex)) filled = true
          }
        }
        if (filled) {
          progressed = true
          continue
        }
        /*
         * 守方撤不撤由玩家定 ⇒ 只要守方还有一份撤退计划，「确认撤退」就留给玩家点；
         * 只有守方不需要撤（场上只剩攻方这一份且已选齐）时脚本才替它确认，
         * 否则战斗窗永远停在「对方正在选择撤退落点…」。
         */
        const defenderPlans = workbench.combatRetreatPlans.filter(
          (plan) => plan.side === 'defender',
        )
        const attackerSettled = attackerPlans.every((plan) => plan.complete)
        if (defenderPlans.length === 0 && attackerSettled) {
          // 9.12e：攻方撤退若触发额外损失，脚本作为攻方拥有者显式选承受者（store 不再代选）
          const extraLoss = workbench.combatExtraLossPreview
          if (extraLoss !== null) {
            const picks = [...(workbench.combatInputs.extraLossTakerIds ?? [])]
            for (const group of extraLoss.groups) {
              if (!group.picked) picks[group.index] = group.choices[0]!.unit.instanceId
            }
            workbench.combatInputs = { ...workbench.combatInputs, extraLossTakerIds: picks }
          }
          if (!workbench.confirmCombatRetreats()) break
          progressed = true
          continue
        }
        break
      }
      /* 通规 9.12g：战后推进属攻方（突袭成功后是强制的） */
      if (state.step === 'advance') {
        const eligible = workbench.combatAdvanceChoices.filter(
          (item) => item.disabledReason === null,
        )
        if (eligible.length > 0 && workbench.combatInputs.advanceUnitIds.length === 0)
          workbench.combatInputs.advanceUnitIds = eligible.map((item) => item.unit.instanceId)
        if (!workbench.confirmCombatAdvance()) break
        progressed = true
        continue
      }
      // 奇袭 / 战斗骰 / 地形：都是玩家那一侧（守方选地形后「确认地形 ⇒ 自动结算到战果」）
      break
    }
    return progressed
  }

  /**
   * 2026-11-21（用户口径）：苏军反扑的目标格
   *
   * 脚本把 18 Tk Div 开到 19.27，战斗对象取「19.27 上的轴心单位」，
   * 没有就取与 19.27 相邻的轴心战斗单位（8.1a 突袭只打相邻格）。
   */
  function reactionTargetHex(): HexRef | null {
    const axisFighters = workbench.units.filter(
      (unit) => unit.side === 'axis' && unit.isCombat && unit.steps >= 0,
    )
    const onCity = axisFighters.find((unit) => sameHex(unit.hex, CITY_HEX))
    if (onCity !== undefined) return onCity.hex
    const adjacent = axisFighters.find((unit) => hexDistance(unit.hex, CITY_HEX) === 1)
    return adjacent?.hex ?? null
  }

  /**
   * 反应段：18 Tk Div 按脚本**加油 → 移动到 19.27 → 战斗**（用户 2026-11-21 口径）
   *
   * 全过程走既有规则入口（12.5c 加油、8.x 移动、8.1a 突袭、9.2 战斗），
   * 脚本只负责「替苏军选动作」，不另写判定。
   */
  function runReactionAttack(): boolean {
    // 每一步失败都点名报出来：用户要求「每一步都不能跳过」，静默 false 会让问题藏起来
    const fail = (where: string): false => {
      workbench.pushLog('warning', `教学反扑：${where} 未成功（不跳过此步）`, '9.2')
      return false
    }
    const tk = workbench.units.find(
      (unit) => unit.side === 'soviet' && unit.unitId === 'su-armor_tk-ru-18-tk-div',
    )
    if (tk === undefined) return fail('找不到 18 Tk Div')
    if (tk.steps <= 0) return fail('18 Tk Div 没有 MA（steps=0）')

    /*
     * ① 加油：18 Tk Div 是**独立单位**（3.2f）⇒ 只能走 12.5c-B 的 HQ 法或 12.5c-C 的
     * 单独单位法；编队法（12.5c-A）要求"一整个多单位编队"，对它不成立。教学里 19.26
     * 没有苏军指挥部在场，故用**单独单位法**：各 1 T，从脚下补给堆扣 1 SP。
     */
    if (!tk.fuelled) {
      const dump = workbench.spDumps.find((item) => item.id === 'tutorial-su-supply')
      if (dump === undefined) return fail('找不到 19.26 的苏军补给堆')
      if (dump.sp < 1) return fail('补给堆 SP 不足 1')
      dump.sp -= 1
      tk.fuelled = true
      workbench.pushLog(
        'info',
        '教学：苏军 18 Tk Div（独立单位）单独单位法加油（12.5c-C，扣补给堆 1 SP）',
        '12.5',
      )
    }

    /*
     * 8.1a：突袭只能由**移动模式**的战斗单位在移动中执行 —— 所以先把面切到移动面。
     * **无条件切**（不是"仅当不是预备态"）：中途若被翻回战斗面，MA 只剩战斗面的几格，
     * 从 19.26 走到 19.27 再突袭会因 MP 不足失败（反应段既不能常规战斗，也只能靠这一手）。
     */
    tk.mode = { mode: 'reserve', orientation: 'move', dg: false, exploit: false }
    tk.raw = tk.faces.move
    workbench.selectedId = tk.instanceId
    if (!workbench.releaseReserveNow()) return fail('解除预备态（releaseReserveNow）')

    workbench.beginMovePick(tk.hex, [tk.instanceId])
    if (!workbench.confirmMovePick()) return fail('选移动单位（confirmMovePick）')
    /*
     * ② 移动到 19.27（小城格）：只认这一格，到不了就报失败、不换目标。
     * 直接给出「19.26 → 19.27」的单步路径，不读 groupReachable ——
     * 那是 UI 用 nextTick 之后才刷新出来的计算值，脚本同步跑时读到的是空集（实测）。
     * 合法性仍由 moveAlongDraggedPath 内部照 8.x 校验（MP/地形/Zone of Control）。
     */
    const path = [{ ...tk.hex }, { ...CITY_HEX }]
    if (!workbench.moveAlongDraggedPath(path)) return fail('沿路径移动到 19.27')

    // ③ 战斗：对 19.27 上／相邻的轴心单位发起突袭（攻方＝苏军，脚本代点；守方＝玩家）
    const target = reactionTargetHex()
    if (target === null) return fail('19.27 附近没有轴心战斗单位')
    /*
     * 这段战斗是**教学演出**：9.9 的 2d6 必须固定，否则同一步每次结果都不同
     * （实测随机骰会把 18 Tk Div 的结局换成另一种，教学讲不清）。固定骰只钉骰面，
     * 攻防比仍由玩家的守方决定（付不付补给、按哪种地形挡）⇒ 结果照实结算。
     */
    combatFixedSurprise.value = { ...TUTORIAL_REACTION_SURPRISE }
    combatFixedDie.value = TUTORIAL_REACTION_COMBAT_DIE
    if (!workbench.overrunNow(target)) {
      combatFixedDie.value = null
      combatFixedSurprise.value = null
      return fail('发起突袭（overrunNow）')
    }
    /*
     * 用户 2026-11-23：**守方的三项决定（补给 / 行动值 / 防御地形）必须由玩家来做** ——
     * 脚本只把攻方那一半点完就把战斗窗留在盘面上等玩家：
     * 打开 `reactionHandover` 后由 combatState 的监听继续替苏军推进攻方那半，
     * 战斗真正收束时监听关掉开关并把 `reaction` 置 `done`（不再有脚本写的"战果"文案）。
     */
    driveSovietCombatSide()
    reactionHandover.value = true
    return true
  }

  /*
   * 反扑打到一半交给玩家之后，攻方那半继续由脚本代点（守方那半留给玩家）。
   * `reactionHandover` 关掉即不再插手；`pushLog` 只有真推进时才动，空转不写日志。
   */
  watch(
    () => workbench.combatState,
    (state) => {
      if (!reactionHandover.value) return
      if (state === null) return
      if (state.finished === true) {
        reactionHandover.value = false
        combatFixedDie.value = null
        combatFixedSurprise.value = null
        reaction.value = 'done'
        return
      }
      driveSovietCombatSide()
    },
    { flush: 'post' },
  )

  watch(
    () => `${String(active.value)}|${workbench.phase}|${reaction.value}`,
    () => {
      if (!active.value || reaction.value !== 'idle') return
      if (workbench.phase !== 'reaction') return
      /*
       * 2026-11-21（用户口径）：教学是 PvE 外壳，但**苏军由脚本固定行动** ——
       * 所以只有「脚本没接管」时才把反应段交给 AI（普通 PvE）；教学里脚本自己打。
       */
      if (hotseat.scriptedSide !== 'soviet') return
      reaction.value = 'running'
      /*
       * 成功 ＝ 苏军已经把这一仗打出来、并把战斗窗交到玩家手里（守方三项由玩家决定），
       * 所以这里**不置 done**；`reaction` 要等战斗真正收束（上面的 combatState 监听）才落 done。
       */
      if (runReactionAttack()) return
      reaction.value = 'idle'
      workbench.pushLog(
        'warning',
        '教学：苏军反扑脚本未完成（不跳过此步）——检查 18 Tk Div 的补给、19.27 路径与轴心目标格',
        '9.2',
      )
    },
    { flush: 'post' },
  )

  const currentIndex = computed(() => cursor.value)

  const currentStep = computed<TutorialStepView | null>(() => {
    if (!active.value) return null
    const step = steps.value[cursor.value] ?? null
    /*
     * 2026-11-23：I.153 不在轰炸步升空（用户口径：它要在这一趟里拦截）——提前升空会逼出
     * 14.3 目标格空战，打完它就返航转非激活，14.5 拦截反而永远发生不了。升空点在
     * `airState` 的 `step === 'interception'` 那一处。
     */
    /*
     * 2026-11-21：反扑同理——只在「当前步恰好是 reaction-attack」时驱动脚本一次。
     * watch 在无组件渲染（测试）环境下不保证触发，靠这里推一把才可靠；
     * 失败回 idle 并报警，不把没打完记成过（用户「每一步都不能跳过」）。
     * 2026-11-23：成功只表示「战斗窗已交给玩家」，`done` 由战斗收束的监听来落。
     */
    if (
      step?.id === 'reaction-attack' &&
      reaction.value === 'idle' &&
      workbench.phase === 'reaction' &&
      hotseat.scriptedSide === 'soviet'
    ) {
      reaction.value = 'running'
      if (!runReactionAttack()) {
        reaction.value = 'idle'
        workbench.pushLog(
          'warning',
          '教学：苏军反扑脚本未完成（不跳过此步）——检查 18 Tk Div 的补给、19.27 路径与轴心目标格',
          '9.2',
        )
      }
    }
    /*
     * 2026-11-21：第 25 步是教学的最后一仗，而教学**不能跳步**——若让 2d6 随机掷，
     * 玩家一次打输就再也走不下去。故这一步同样按演出钉死：
     * 攻方奇袭（2d6=12）横移 6 列上到 24:1，9.9 骰面取 8 ⇒ Ae2 DL2o3DG，
     * 守方选项点数换军力损失后城里守军全灭，攻方 9.12g 推进进城。
     * 这里只管**投放**；收回由 cursor 越末步与 `stop()` 负责——末步一达成
     * `currentStep` 立刻返回 null，放在这里的清空分支根本走不到。
     */
    if (step?.id === 'capture-city' && !cityTaken() && workbench.combatState === null) {
      combatFixedSurprise.value = { die: 12, shiftDie: 6 }
      combatFixedDie.value = 8
    }
    return step
  })

  const completed = computed(() => active.value && cursor.value >= steps.value.length)

  const progressLabel = computed(() => {
    const total = steps.value.length
    /*
     * 1 基显示（用户 2026-11-20）：原来直接用 `cursor`，第一步显示「0/24」，
     * 于是站在第 12 步时显示「11/24」，被误读成"卡在第 11 步没往下走"。
     */
    return `${String(Math.min(cursor.value + 1, Math.max(total, 1)))}/${String(total)}`
  })

  return {
    active,
    startFor,
    stop,
    steps,
    currentIndex,
    currentStep,
    completed,
    progressLabel,
    stackHex,
    reaction,
    reactionFought,
    /**
     * 2026-11-21：把苏军反扑脚本单独暴露出来（教学里苏军由脚本行动）。
     * 供调试/回归直接驱动：返回 false 表示脚本没跑通（补给、路径、目标格任一不满足）；
     * 返回 true 只表示「这一仗已经打出来、战斗窗交给玩家」，守方的三项仍要玩家自己点。
     */
    driveReactionAttack: runReactionAttack,
  }
})
