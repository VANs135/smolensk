import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { createAiMemory, runAiStep, type AiMemory } from '@/ai/driver'
import { decideAiAction } from '@/ai/policy'
import type { OnlineSeatId } from '@/net/online-types'
import { ONLINE_SEAT_META } from '@/net/online-types'
import {
  useGameSessionStore,
  useHotseatStore,
  useOnlineStore,
  useSetupStore,
  useWorkbenchStore,
} from '@/stores'

/**
 * 团队席接线（离线四席演练 + 联机 AI 补位）
 *
 * 离线：只把本机“控制本方两席”的投影挂到 workbench；AI 仍由棋桌的 `aiControlMode`
 * 按整方驱动，不改 AI 的决策入口。联机时由 `online` store 接管，这里必须让位。
 *
 * 联机：房主客户端替**整方无人**的空席跑 AI，窗口/交互/增援落到 AI 席时按该席凭证
 * 写房；同方唯一人类代打本方另一席（`proxy`），只扩工作台控制投影，不跑 AI。
 *
 * 单独成文件是给 `GameTableView.vue` 留出行数余量；这里不渲染任何界面。
 */
export function useTeamPveSeats() {
  const workbench = useWorkbenchStore()
  const hotseat = useHotseatStore()
  const online = useOnlineStore()
  const gameSession = useGameSessionStore()
  const setup = useSetupStore()

  const localTeamPve = computed<boolean>(
    () =>
      !online.active && hotseat.mode === 'pve' && hotseat.aiSide !== null && hotseat.teamPveActive,
  )

  /** 棋桌设置抽屉的对局模式文案（含四席演练） */
  const modeLabel = computed<string>(() => {
    if (hotseat.mode === null) return '未设置'
    if (online.active) return `ONLINE · ${online.mySideLabel}`
    if (hotseat.mode === 'pvp') return 'PVP · 双人热坐'
    if (hotseat.mode === 'solo') return 'SOLO · 单人'
    if (hotseat.teamPveActive) {
      const playerSide = hotseat.aiSide === 'axis' ? '苏联' : '轴心国'
      return `PVE · 2v2 四席 · 你执${playerSide}`
    }
    const aiSide = hotseat.aiSide === 'axis' ? '轴心国' : '苏联'
    return `PVE · AI 打${aiSide}`
  })

  /** 四席演练席位说明（棋桌设置抽屉只读展示） */
  const teamPveSeatText = computed<string>(() => {
    if (!hotseat.teamPveActive) return ''
    const playerSide = hotseat.aiSide === 'axis' ? '苏联' : '轴心国'
    const aiSide = hotseat.aiSide === 'axis' ? '轴心国' : '苏联'
    return `你执${playerSide}北/南两席 · AI 补${aiSide}北/南两席`
  })

  watch(
    localTeamPve,
    (active) => {
      if (active) {
        workbench.setTeamMySeatId(null)
        workbench.setTeamModeActive(true)
        workbench.setTeamControlledSeats(hotseat.teamPvePlayerSeats)
        return
      }
      // 联机由 online store 自己收口；只清理本机四席演练留下的多席投影
      if (!online.active && workbench.teamControlledSeatIds.length > 0) {
        workbench.setTeamModeActive(false)
      }
    },
    { immediate: true },
  )

  watch(
    () => hotseat.teamPvePlayerSeats,
    (seats) => {
      if (localTeamPve.value) workbench.setTeamControlledSeats(seats)
    },
  )

  /*
   * 联机 AI 补位循环
   *
   * 只有持有 AI 席凭证的客户端（房主）会跑：`online.aiSeatIds` 非空。
   * 用轮询而不是 store 订阅：AI 一步会连续改多个 store，逐键发布会把一步拆成十几包。
   * 每一步按**该席凭证**写房，服务端的窗口/交互闸门照旧生效。
   */
  const AI_TICK_MS = 650
  const AI_STALL_LIMIT = 6
  let aiTimer: ReturnType<typeof setInterval> | null = null
  let aiBusy = false
  let aiStallKey = ''
  let aiStallCount = 0
  const aiMemories = new Map<OnlineSeatId, AiMemory>()

  const aiContext = () => ({ workbench, session: gameSession, setup })

  function onlineTeamState() {
    const state = online.room?.state
    if (state === undefined || state === null || !('team' in state)) return null
    return state.team ?? null
  }

  function aiSeatOfSide(side: 'axis' | 'soviet', command: 'north' | 'south'): OnlineSeatId | null {
    return (
      online.aiSeatIds.find(
        (seatId) =>
          ONLINE_SEAT_META[seatId].side === side && ONLINE_SEAT_META[seatId].command === command,
      ) ?? null
    )
  }

  /** 当前该由 AI 席作答/行动的那一席；没有就 null（真人窗口留给真人自己打）。 */
  function activeAiSeat(): OnlineSeatId | null {
    const ids = online.aiSeatIds
    if (ids.length === 0) return null
    const interaction = online.teamInteraction
    if (interaction !== null) {
      return ids.includes(interaction.activeSeatId) ? interaction.activeSeatId : null
    }
    const team = onlineTeamState()
    const reinforcement = team?.reinforcementSeatId ?? null
    if (reinforcement !== null && reinforcement !== undefined && team?.segmentDone !== true) {
      return ids.includes(reinforcement) ? reinforcement : null
    }
    const windowSeat = online.teamWindowSeatId
    if (windowSeat !== null && ids.includes(windowSeat)) return windowSeat
    /*
     * 本段两个窗口都交完（`segmentDone`）时服务端把 `turnSeatId` 清空，最后写房的那一席
     * 负责发“换环节包”。若那一席是 AI 席，必须继续由 AI 接管，否则整段停在这里等不到人。
     */
    if (team?.segmentDone === true) {
      const writer = online.room?.writerSeatId ?? null
      if (writer !== null && ids.includes(writer)) return writer
    }
    return null
  }

  /** 每个席一份记忆；换回合/环节/小步即重置，避免上一段的目标污染下一段。 */
  function memoryFor(seatId: OnlineSeatId, key: string): AiMemory {
    const memory = aiMemories.get(seatId)
    if (memory !== undefined && memory.token === key) return memory
    const fresh = createAiMemory()
    fresh.token = key
    aiMemories.set(seatId, fresh)
    return fresh
  }

  /** 同一根因连续卡住 N 次才报一次，避免 AI 每 650 ms 刷屏。 */
  function aiStall(reason: string): void {
    const key = `${reason}|${String(workbench.turn)}|${workbench.phase}|${String(
      workbench.segmentStepIndex,
    )}|${String(online.seq)}`
    if (key === aiStallKey) aiStallCount += 1
    else {
      aiStallKey = key
      aiStallCount = 1
    }
    if (aiStallCount === AI_STALL_LIMIT) console.warn('[ai-seat] 暂停推进：', reason)
  }

  /**
   * AI 席在初设阶段的落子与确认
   *
   * 驱动层已有 `preset` / `confirmSideSetup` 两个既有入口，这里只按整方跑一步，
   * 再按该席凭证把状态写进房；初设确认后补一次服务端 `ready`。
   */
  /**
   * AI 席在初设阶段的落子与确认
   *
   * 初设游标是**全房共用**的一支：轮到 AI 席那一方时，由持该席凭证的客户端按整方
   * 预设（`presetSelfSetupNow({onlySide})` 只在游标等于该方时才动），清完自由项后
   * 用 `confirmSideSetup()` 交棒给另一方。`runAiStep` 的 `setupConfirm` 会直接调
   * `startGameNow()`（那是房主的开局动作），所以这里拦成 wait，改由本方确认。
   * 本方确认后立刻向服务端报 `ready`，房主才能在两边就绪后开局。
   */
  async function aiSetupTick(): Promise<void> {
    const ids = online.aiSeatIds
    const side = ONLINE_SEAT_META[ids[0]!].side
    // AI 席的初设/ready 一律用**本侧初设席**：`teamWindowSeatId` 在游标轮到对面时
    // 指的是对面那一席，拿它报 ready 会替真人那一方提前标记就绪。
    const seat = aiSeatOfSide(side, 'north') ?? ids[0]!

    if (setup.setupSideConfirmed[side] !== true) {
      if (setup.setupSideCursor !== side) return
      const memory = memoryFor(seat, `setup|${side}`)
      const hold = { confirm: false }
      const result = runAiStep(aiContext(), {
        memory,
        control: side,
        decider: (snapshot) => {
          const picked = decideAiAction(snapshot)
          if (picked.kind === 'setupConfirm') {
            hold.confirm = true
            return { kind: 'wait', reason: '' }
          }
          return picked
        },
      })
      if (hold.confirm && !setup.confirmSideSetup()) aiStall('AI 席初设确认失败')
      /*
       * 这一包是初设状态：若房主已经在同一拍开局（本机 session 已建立），再写回房间会把
       * 整房退回 setup（服务端也会按 stageRegressed 拒收）。丢掉这一包，交给对局循环。
       *
       * ★ 不能拿 `setup.finished` 当判据：本方确认恰好是最后一手时，`confirmSideSetup()`
       *   会立刻把本机初设收束（`finished=true`），而房间里另一半的确认还没落下来。
       *   这一包不写，房间就永远停在“只有对面已确认”，房主开局包也拿不到本席凭证。
       */
      if (online.stage !== 'setup' || gameSession.session !== null) return
      await online.publishAsSeat(seat)
      if (!result.ok && (result.waiting ?? '') !== '') aiStall(result.waiting ?? '')
      return
    }

    if (online.teamSetupReadySides[side] !== true) {
      const ok = await online.markSetupReady(seat)
      if (!ok) aiStall('AI 席初设确认提交失败')
    }
  }

  /**
   * AI 席一步
   *
   * `decider` 只做一件事：把脚本策略的“推进环节”拦下来，不执行。原因是在线 2v2 的
   * 环节推进要先交两席窗口（`window/advance`），再本地推进阶段；直接执行 `advanceSegment`
   * 会跳窗口，服务端按新窗口指针把包退回。其余动作照原样执行。
   */
  /**
   * 14.5 的联机拦截是**交互协议**：守方固定北席先答；`both` 模式下同方另一席再答 → 两席都接受才由北席二选一 → 收束。
   *
   * AI 策略里的 `interceptAnswer` 直接调 `declareInterceptionNow()`，那等于替整方一次性表态，
   * 另一席永远收不到询问（真机 smoke 复现：ask-primary 一笔就跳到 flak）。AI 席在团队房里
   * 必须走 `respondTeamInterception` / `chooseTeamInterceptor` / `finalizeTeamInterception`
   * 这三个带席位凭证的入口。
   */
  async function aiTeamInterceptionStep(seat: OnlineSeatId): Promise<boolean> {
    const interaction = online.teamInteraction
    if (interaction === null || interaction.kind !== 'interception') return false
    const step = interaction.step
    if (step === 'ask-primary' || step === 'ask-secondary') {
      const fighter = workbench.airInterceptorCandidates[0]
      const ok = await online.respondTeamInterception(
        fighter !== undefined,
        fighter?.instanceId ?? null,
        seat,
      )
      if (!ok) aiStall('AI 席拦截应答写房失败')
      return true
    }
    if (step === 'choose-interceptor') {
      const pick = (interaction.interceptionResponses ?? []).find(
        (response) => response.declared && response.fighterId !== undefined,
      )?.fighterId
      const ok =
        pick === undefined
          ? await online.finalizeTeamInterception(seat)
          : await online.chooseTeamInterceptor(pick, seat)
      if (!ok) aiStall('AI 席拦截二选一写房失败')
      return true
    }
    if (step === 'done') {
      const ok = await online.finalizeTeamInterception(seat)
      if (!ok) aiStall('AI 席拦截收束写房失败')
      return true
    }
    return false
  }

  async function aiGameTick(seat: OnlineSeatId): Promise<void> {
    if (await aiTeamInterceptionStep(seat)) return
    const side = ONLINE_SEAT_META[seat].side
    const key = `${seat}|${String(workbench.turn)}|${workbench.phase}|${String(
      workbench.segmentStepIndex,
    )}`
    const memory = memoryFor(seat, key)
    /*
     * 团队房不能在本机直接换环节：必须先交服务端窗口（`aiAdvanceTurn` 里的
     * `advanceTeamWindow`）。但 `advance` 动作里还有增援段的 1.6b/1.6c 兜底
     * （放弃手牌 + 1.6c 独立一掷 + `endRollSegmentNow`），那一段**必须照跑**：
     * 旧实现把整个 `advance` 拦成 wait，兜底就没机会执行，AI 会在增援段被
     * 「第二段还有待放项没落位」的闸门卡死（真机 smoke 复现，窗口席 120s 不动）。
     * 这里只禁用“本地换环节”这一半（`localAdvance: () => null`），兜底与否由驱动回报 `ok`。
     */
    const result = runAiStep(
      { ...aiContext(), localAdvance: () => null },
      { memory, control: side },
    )
    if (result.intent === 'advance') {
      if (result.ok) {
        // 兜底把本段收掉了（本地子步已换）：按本席写房，下一拍继续走窗口交棒。
        await online.publishAsSeat(seat)
        return
      }
      await aiAdvanceTurn(seat)
      return
    }
    await online.publishAsSeat(seat)
    if (!result.ok && (result.waiting ?? '') !== '') aiStall(result.waiting ?? '')
  }

  /** 本环节小步 → 同方第二窗口 → `segmentDone` → 下一环节，三步按顺序收束。 */
  async function aiAdvanceTurn(seat: OnlineSeatId): Promise<void> {
    const team = onlineTeamState()
    /*
     * 增援段没有主窗口，只有 `reinforcementSeatId` 一席：由该席直接“完成增援段”。
     * ★ 服务端完成增援后**不清**该指针（`segmentDone` 才算完成标志），所以这里必须用
     *   `segmentDone !== true` 兜住，否则每一步都会再发一次 complete，永远走不到下面的换段。
     */
    if (team?.reinforcementSeatId !== null && team?.reinforcementSeatId !== undefined) {
      if (team?.segmentDone !== true) {
        const done = await online.completeTeamReinforcement(seat)
        if (!done) {
          aiStall('AI 席完成增援段失败')
          return
        }
        // 完成增援只是把服务端本段收尾；本地阶段仍停在增援段，继续往下走换段。
      }
    }
    const stepCount = workbench.playerSegmentSteps.length
    if (workbench.segmentStepIndex < stepCount - 1) {
      const stepped = workbench.advanceSegmentNow()
      if (stepped === null) {
        aiStall('AI 席无法推进本环节小步')
        return
      }
      await online.publishAsSeat(seat)
      return
    }
    if (team?.segmentDone !== true) {
      const advanced = await online.advanceTeamWindow(seat)
      if (!advanced) aiStall('AI 席窗口交棒失败')
      return
    }
    const advanced = workbench.advanceSegmentNow()
    if (advanced === null) {
      aiStall('AI 席无法推进到下一环节')
      return
    }
    await online.publishAsSeat(seat)
  }

  async function aiTick(): Promise<void> {
    if (aiBusy || !online.active || online.isObserver) return
    if (online.aiSeatIds.length === 0 || online.stage === 'lobby') return
    aiBusy = true
    /*
     * AI 席行动期间服务端仍按该席窗口校验；`setAiActing(true)` 会把只读闸门
     * （`pvp-gate`：`locked && !aiActing`）投影成"可写"，store 的具名入口才放行 AI 的动作。
     * 修前这里另写一句 `setPvpViewerLocked(false)`，与 `online` 的上锁互相覆盖：watcher 在
     * tick 中途触发就会把 AI 自己的动作拒掉，收工时再靠 `finally` 手工复原。现在只留一个来源。
     */
    online.setAiActing(true)
    try {
      if (online.stage === 'setup') {
        await aiSetupTick()
        return
      }
      const seat = activeAiSeat()
      if (seat === null) return
      await aiGameTick(seat)
    } catch (cause) {
      console.debug('[ai-seat] tick failed', cause)
    } finally {
      online.setAiActing(false)
      aiBusy = false
    }
  }

  aiTimer = setInterval(() => {
    void aiTick()
  }, AI_TICK_MS)
  void aiTick()

  onBeforeUnmount(() => {
    if (aiTimer !== null) clearInterval(aiTimer)
    aiTimer = null
    online.setAiActing(false)
    if (!online.active && workbench.teamControlledSeatIds.length > 0) {
      workbench.setTeamModeActive(false)
    }
  })

  return { localTeamPve, modeLabel, teamPveSeatText }
}

/**
 * 2v2 防空拦截的应答面板挂在“设置 → 联机”抽屉里。
 *
 * 目标席通常没有发起席的空军任务面板，只看到一条提示却找不到入口；这里在本机成为
 * 拦截 active 席（含同方兼控席）且交互 id/席变化时自动打开一次设置抽屉。
 * 用户手动收起后不重复抢焦点：同一 `id + activeSeatId` 只自动开一次。
 */
export function useOnlineInterceptionDrawer(openDrawer: (drawer: 'settings') => void): void {
  const online = useOnlineStore()
  const openedKey = ref('')
  function interceptionKey(): string {
    const interaction = online.teamInteraction
    if (interaction === null || interaction.kind !== 'interception') return ''
    if (!online.isInteractionSeat) return ''
    return `${interaction.id}:${interaction.activeSeatId}`
  }
  function applyKey(key: string): void {
    if (key === '') {
      openedKey.value = ''
      return
    }
    if (key === openedKey.value) return
    openedKey.value = key
    openDrawer('settings')
  }
  watch(interceptionKey, applyKey, { immediate: false })
  /*
   * 初次挂载不能立刻开抽屉：`GameTableView.onMounted` 会把 `panelCollapsed` 置 true，
   * setup 阶段 immediate 打开会被随后的 onMounted 收回去。等挂载钩子跑完再补一次。
   */
  onMounted(() => {
    void nextTick(() => applyKey(interceptionKey()))
  })
}
