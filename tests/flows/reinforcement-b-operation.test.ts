import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'

import { createMemoryStorage } from '@/shared'
import {
  toConsoleUnit,
  useContainersStore,
  useGameSessionStore,
  useHotseatStore,
  useMapViewStore,
  useSetupStore,
  useWorkbenchStore,
} from '@/stores'
import { groundRecord, placeGround } from './sop-harness'

/**
 * B 段（增援与编制）操作级实测 —— 剧本 1「斯摩棱斯克」
 *
 * 用户口径（2026-11-15）：教学剧本没有增援/可变补员，必须用剧本 1 走真实链路：
 * 确认布设 → 放弃未布设 → 抽编队（三步必做）→ `saveNow()` → 冷读档 → 真推进到 B 段，
 * 然后**逐环节真操作**（掷骰检定 / 到货落位 / 重建与整编），每环节同时抓面板文本与 store 事实。
 *
 * 不走 `w.setPhase('reinforcement')` 之类的捷径：一切状态都由会话推进出来。
 */

type Stores = {
  g: ReturnType<typeof useGameSessionStore>
  w: ReturnType<typeof useWorkbenchStore>
  setup: ReturnType<typeof useSetupStore>
  mapView: ReturnType<typeof useMapViewStore>
  containers: ReturnType<typeof useContainersStore>
  storage: ReturnType<typeof createMemoryStorage>
}

/**
 * 「重建与整编」用的固定种子
 *
 * 该用例要测 **Pax/Eq 落位与 Eq 重建**，第 2 回合 1.6b 必须掷出 Pax>0、Eq>0，
 * 且 1.6c 不把不该进手牌的东西塞进来 —— 与规则实现无关，只钉骰序。
 *
 * 2026-12-06：增援段改成「3.3c / 3.6 用得上才掷」后，此处及之前的骰序整体前移，
 * 旧种子 22 已落到「7 or less（Pax0/Eq0）」行 ⇒ 重扫 1–30，取 13（Pax2/Eq1，
 * 且 1.6c 落在「玩家从死亡堆挑第二项」那一档，掷骰那张台账带 1 颗骰）。
 */
const REBUILD_SEED = 13

function mount(storage: ReturnType<typeof createMemoryStorage>): Stores {
  setActivePinia(createPinia())
  const g = useGameSessionStore()
  g.setSaveStorage(storage)
  useHotseatStore().setMode('solo')
  return {
    g,
    w: useWorkbenchStore(),
    setup: useSetupStore(),
    mapView: useMapViewStore(),
    containers: useContainersStore(),
    storage,
  }
}

/** 确认布设 → 放弃未布设 → 抽编队 → 存档（用户指定的三步必做） */
function setupConfirmAbandonDrawSave(s: Stores, seed?: number): void {
  const { setup, g, w } = s
  if (seed !== undefined) expect(w.setSeed(seed)).toBe(true)
  expect(setup.enterSetup('1')).toBe(true)
  if (setup.requiredSetupIssues.some((issue) => issue.id === 'spOwnership')) {
    for (const dump of setup.spDumpsOf('axis')) setup.setSpAssignment(dump.id, 'hoth')
    expect(setup.confirmSpOwnership()).toBe(true)
  }
  if (setup.truckLoadSummary.mode === 'choose_loaded' && !setup.truckLoadSummary.done) {
    expect(setup.beginTruckPick()).toBe(true)
    const seen = new Set<string>()
    for (const row of setup.truckPickRows) {
      const key = `${row.hex.col}.${row.hex.row}`
      if (seen.has(key) || row.full) continue
      seen.add(key)
      expect(setup.pickTruckAtHex(row.hex)).toBe(true)
      if (setup.truckLoadSummary.done) break
    }
    expect(setup.truckLoadSummary.done).toBe(true)
    setup.cancelTruckPick()
  }
  // ① 确认布设
  for (let guard = 0; setup.setupSideCursor !== null && guard < 2; guard++) {
    expect(setup.confirmSideSetup()).toBe(true)
  }
  expect(setup.setupSideCursor).toBeNull()
  // ② 确认初设：自动抽签 + 按原文处置 + 开局（未落位项记为本局移除）
  expect(setup.startGameNow(), setup.lastAction?.detail).toBe(true)
  expect(setup.finished).toBe(true)
  expect(s.containers.setupDrawsExecuted).toBe(true)
  const omitted = setup.notes.filter((note) => note.includes('未初设 ⇒ 本局移除'))
  expect(omitted.length).toBeGreaterThan(0)
  // ③ 抽签已在确认时自动执行：不再有单独入口，处置回执已落账
  expect(setup.setupDrawEntryVisible).toBe(false)
  expect(s.containers.formationDrawOutcomes.length).toBeGreaterThan(0)
  // ④ 存档
  expect(g.saveNow()).toBe(true)
}

/**
 * 专规 1.6c 第二项「any one」：候选多于 1 枚时 store 会挂起等玩家挑；
 * 测试里替玩家挑一枚（`preferred` 在候选内就挑它，否则取候选第一枚）。
 */
function settleSpecialReplSecond(
  w: Stores['w'],
  containers: Stores['containers'],
  preferred?: string,
): void {
  const pending = w.specialReplSecondPending
  if (pending === null) return
  const id =
    preferred !== undefined && pending.candidates.includes(preferred)
      ? preferred
      : pending.candidates[0]
  expect(id).toBeDefined()
  expect(containers.confirmSpecialReplSecondNow(id!)).toBe(true)
}

/**
 * 冷读档后**真推进**到第 2 回合轴方 B 段（12 July 有真实到货）。
 *
 * 推进途中若被「本方手牌未落位」闸门挡住（刚补上的 1.6b 守卫），
 * 测试玩家按面板「结束本段」确认放弃——这是合法玩家动作，不是跳过用例。
 */
async function advanceToAxisReinforcement(s: Stores): Promise<void> {
  const { w, g, containers } = s
  for (let n = 0; n < 3000; n++) {
    if (w.turn === 2 && w.phase === 'reinforcement' && w.activeSide === 'axis') return
    // 1.6c 第二项「any one」：骰面可能落在「从死亡堆里挑一枚」，玩家先挑定再继续推进
    if (w.specialReplSecondPending !== null) {
      settleSpecialReplSecond(w, containers)
      await nextTick()
      continue
    }
    if (g.awaiting) {
      expect(g.answerNow('first')).toBe(true)
      await nextTick()
      continue
    }
    if (w.advanceSegmentNow()) {
      await nextTick()
      continue
    }
    const blocked = w.advanceBlock
    // 1.6c 未掷：面板里「结束本段」整块不出现，正确动作是补掷特殊补员（与「掷骰检定」同一步）
    if (
      blocked?.rule === '1.6c' &&
      w.segmentStep?.id === 'reinforcement.replRoll' &&
      !w.hasSpecialReplDraw(w.activeSide, w.turn)
    ) {
      containers.drawSpecialRepl(w.activeSide)
      await nextTick()
      continue
    }
    if (
      blocked?.rule === '1.6b' &&
      w.segmentStep?.id === 'reinforcement.replRoll' &&
      w.rollHandPending
    ) {
      containers.drawSpecialRepl(w.activeSide)
      expect(w.endRollSegmentNow(true)).toBe(true)
      await nextTick()
      continue
    }
    throw new Error(`推进被阻断：${JSON.stringify(blocked)}（${w.phase}/${w.activeSide}）`)
  }
  throw new Error(
    `未能在限定步数内到达第 2 回合轴方 B 段（现在 ${w.turn}/${w.phase}/${w.activeSide}）`,
  )
}

/** 完整链路：确认/放弃/抽签 → 存档 → 冷读档 → 推进到 B 段 */
async function bootToAxisReinforcement(seed?: number): Promise<Stores> {
  const storage = createMemoryStorage()
  const first = mount(storage)
  setupConfirmAbandonDrawSave(first, seed)
  const loaded = mount(storage)
  expect(loaded.g.loadNow()).toBe(true)
  expect(loaded.setup.finished).toBe(true)
  expect(loaded.g.session).not.toBeNull()
  await nextTick()
  await advanceToAxisReinforcement(loaded)
  return loaded
}

describe('B 增援段操作级实测（剧本 1）', () => {
  it('掷骰检定：骰点 / SP 与补员数量 / 来源都落账，手牌只含本方本次所得', async () => {
    const s = await bootToAxisReinforcement()
    const { w, g, mapView, containers } = s

    // 面板：B 段会话已开，先落在「当日到达」宿主
    expect(mapView.session?.kind).toBe('reinforce')
    expect(mapView.session?.title).toContain('增援')
    expect(mapView.sessionStep?.id).toBe('reinforce:arrival')

    // 切到第二段宿主（面板的补员表卡）
    const rollStep = w.playerSegmentSteps.findIndex((step) => step.id === 'reinforcement.replRoll')
    expect(rollStep).toBeGreaterThanOrEqual(0)
    expect(w.setSegmentStepIndex(rollStep)).toBe(true)
    await nextTick()
    expect(mapView.sessionStep?.id).toBe('reinforce:roll')
    expect(mapView.sessionStep?.title).toContain('掷骰')
    expect(mapView.sessionStep?.title).toContain('落位')

    // store 事实：1.6b 的掷骰结果
    const repl = w.lastVariableRepl
    expect(repl).not.toBeNull()
    expect(repl!.rule).toBe('1.6b')
    expect(repl!.detail).toContain('补给表')
    expect(repl!.detail).toContain('补员表')
    // 补员表行随骰面变（12 Jul 也可能落在零行）；这里只验行标已落账，数量与手牌的一致性见下
    expect(repl!.repl.rowLabel).toBeTruthy()

    // 结算记录：骰点、SP、补员数量与来源都在账上
    const rollEntry = g.log.find(
      (entry) => entry.action === 'variableRepl' && entry.turn === 2 && entry.side === 'axis',
    )
    expect(rollEntry).toBeDefined()
    expect(rollEntry!.outcome.rule).toBe('1.6b')
    // 1.6b 自己的骰：补给 2d6 / 补员 2d6 必掷；可变撤离（3.3c）与随机事件（3.6）只在各自窗口才掷
    // （剧本 1 的 12 Jul 两者都不适用：19 Aug 前 / 19 Jul 前 ⇒ 账上只有两笔，不再有空骰）
    const extraDice =
      (repl!.variableExit === null ? 0 : 1) +
      (repl!.randomEvent !== null && repl!.randomEvent.roll > 0 ? 2 : 0)
    expect(rollEntry!.rolls).toHaveLength(2 + extraDice)
    const settled = rollEntry!.outcome
    expect(settled.ok).toBe(true)
    const settledRepl = settled.ok ? (settled.data.repl as { pax: number; eq: number }) : undefined
    expect(settledRepl).toMatchObject({ pax: repl!.repl.pax, eq: repl!.repl.eq })
    // SP 去向（专规 1.6b「place new units per 2.1 and 3.1」+ 2.1/3.1 免费铁运）：
    // 进到货落账池 → 城市格每格 1 SP、余额落图边补给源格；**不再**进图外空军盒
    expect(w.offMapRollDeposit).toBeNull()
    expect(g.log.some((entry) => entry.action === 'offMapSupplyDeposit' && entry.turn === 2)).toBe(
      false,
    )
    expect(w.supplyArrivalSp).toBe(repl!.sp)

    // 1.6c「掷骰检定」：独立一掷，自己那笔台账落账（不复用 1.6b 的骰面）
    // 钉骰 1＝Supply Cache：本用例要验「1.6b 手牌与账本一一对应」，1.6c 若发返场算子会另算一项
    expect(w.hasSpecialReplDraw('axis', 2)).toBe(false)
    expect(containers.drawSpecialRepl('axis', 1)).toBe(true)
    expect(containers.specialReplLast?.side).toBe('axis')
    expect(containers.specialReplLast?.die).toBe(w.variableReplSpecialDie)
    expect(containers.specialReplLast?.detail).toContain('1.6c')
    const specialEntry = g.log.find(
      (entry) => entry.action === 'specialRepl' && entry.turn === 2 && entry.side === 'axis',
    )
    expect(specialEntry).toBeDefined()
    expect(specialEntry!.outcome.ok).toBe(true)
    // 1.6c 自己的那颗骰落在这条台账上（骰面在 data.die；「any one」档还会带 1 颗骰面记录）
    const specialOutcome = specialEntry!.outcome
    expect(specialOutcome.ok && (specialOutcome.data as { die: number }).die).toBe(
      containers.specialReplLast!.die,
    )
    expect(specialEntry!.rolls.length).toBeLessThanOrEqual(1)

    // 手牌与账本：数量只能来自本方本次掷骰（不得混入对手上一方的待放项）
    expect(w.replPending).toEqual({ pax: repl!.repl.pax, eq: repl!.repl.eq })
    // `replHoldings` 是**本阶段累计**（Ftr/Tac 到阶段末才清零），第 1 回合轴方那笔可能已经计入
    // ⇒ 这里只能断言「不少于本回合这一笔」，不能相等
    expect(w.replHoldings.ftr).toBeGreaterThanOrEqual(repl!.repl.ftr)
    expect(w.replHoldings.tac).toBeGreaterThanOrEqual(repl!.repl.tac)
    // 本回合新进的手牌只该是本回合那笔（pax/eq/SP 三项一一对应）
    const hand = new Map(w.rollHandEntries.map((entry) => [entry.id, entry.count]))
    expect(hand.get('repl:pax') ?? 0).toBe(repl!.repl.pax)
    expect(hand.get('repl:eq') ?? 0).toBe(repl!.repl.eq)
    // 补给表 SP 在同一张手牌里（判完全部骰子后可逐格点）
    expect(hand.get('sp:arrival') ?? 0).toBe(repl!.sp)
  }, 60000)

  it('★ 1.6b 补给表 SP：城市格每格 1 点（免费铁运）+ 余额落图边补给源格', async () => {
    const s = await bootToAxisReinforcement()
    const { w, containers } = s
    const rollStep = w.playerSegmentSteps.findIndex((step) => step.id === 'reinforcement.replRoll')
    expect(w.setSegmentStepIndex(rollStep)).toBe(true)
    await nextTick()
    const sp = w.lastVariableRepl!.sp
    expect(sp).toBeGreaterThan(0)
    // 修前：SP 直接进图外空军盒，手牌里没有、图上放不了
    expect(w.offMapRollDeposit).toBeNull()
    expect(w.supplyArrivalSp).toBe(sp)

    // 判定未走完 ⇒ 闸门关着（面板也不给可点卡）
    expect(w.rollPlacementOpen).toBe(false)
    expect(containers.drawSpecialRepl('axis')).toBe(true)
    settleSpecialReplSecond(w, containers)
    expect(w.rollPlacementOpen).toBe(true)

    // 免费铁运城市格（若盘面有）每格 1 SP；图边补给源格按「这一下放几」的份数落，
    // 余额可继续落到别的图边源格（用户 2026-12-05「同初设的一样分开放置」）
    const city = w.freeRailCityCandidates[0]
    if (city !== undefined) {
      expect(w.beginRollHandEntryNow('sp:arrival')).toBe(true)
      expect(w.pickHexFor(city.hex)).toBe(true)
      expect(w.supplyTableUnplaced).toBe(sp - 1)
    }
    const edges = w.openSupplySourceHexes.filter(
      (hex) => city === undefined || hex.col !== city.hex.col || hex.row !== city.hex.row,
    )
    expect(edges.length).toBeGreaterThanOrEqual(2)
    const edgeA = edges[0]!
    const edgeB = edges[edges.length - 1]!
    const rest = w.supplyTableUnplaced
    expect(rest).toBeGreaterThanOrEqual(2)
    // ① 面额 1 ⇒ 只落一份在这一个源格，余额仍在
    expect(w.beginRollHandEntryNow('sp:arrival')).toBe(true)
    w.setSupplyArrivalChunk(1)
    expect(w.pickHexFor(edgeA)).toBe(true)
    expect(w.supplyTableUnplaced).toBe(rest - 1)
    expect(w.freeRailEdgeSplit).toHaveLength(1)
    expect(w.freeRailEdgeSplit[0]!.sp).toBe(1)
    // ② 面额＝余额 ⇒ 剩下的整笔落到另一个源格
    expect(w.beginRollHandEntryNow('sp:arrival')).toBe(true)
    w.setSupplyArrivalChunk(w.supplyTableUnplaced)
    expect(w.pickHexFor(edgeB)).toBe(true)
    expect(w.supplyTableUnplaced).toBe(0)
    expect(w.freeRailEdgeHex).toEqual({ col: edgeB.col, row: edgeB.row })
    expect(w.rollHandEntries.some((entry) => entry.id === 'sp:arrival')).toBe(false)

    // 落账（12.1b）：免费铁运城市格 1 SP、edgeA 那一份 1 SP、其余整笔落在 edgeB
    const spAt = (hex: { col: number; row: number }): number =>
      w.allSpDumps
        .filter(
          (item) => item.side === 'axis' && item.hex.col === hex.col && item.hex.row === hex.row,
        )
        .reduce((sum, item) => sum + item.sp, 0)
    const cityBefore = city === undefined ? 0 : spAt(city.hex)
    const aBefore = spAt(edgeA)
    const bBefore = spAt(edgeB)
    expect(w.applySupplyArrivalsNow()).toBe(true)
    if (city !== undefined) {
      expect(spAt(city.hex) - cityBefore).toBe(1)
    }
    expect(spAt(edgeA) - aBefore).toBe(1)
    expect(spAt(edgeB) - bBefore).toBe(sp - (city === undefined ? 0 : 1) - 1)
  }, 60000)

  it('★ 1.6c：轴方抽到 Aufk/Krd（5–6）时，死亡堆里的侦察营进手牌而不是作废', async () => {
    const s = await bootToAxisReinforcement()
    const { w, containers } = s
    const rollStep = w.playerSegmentSteps.findIndex((step) => step.id === 'reinforcement.replRoll')
    expect(w.setSegmentStepIndex(rollStep)).toBe(true)
    await nextTick()

    // 死亡堆里放一枚轴方装甲侦察营（数据标记 special_repl_to_rebuild）
    const record = groundRecord('axis', (item) => item.id === 'ax-arm_rec-ge-14-mtr-14-arm-rec')
    w.deadPile.push(
      toConsoleUnit({ record, instanceId: 'ax-dead-aufk', hex: { col: 0, row: 0 }, side: 'axis' }),
    )

    expect(containers.drawSpecialRepl('axis', 5)).toBe(true)
    // 1.6c「any one」：候选多于 1 枚时由玩家挑；这里点名挑死亡堆里那一枚
    settleSpecialReplSecond(w, containers, 'ax-dead-aufk')
    // 修前：第二项按苏方 Alarm 清单找 ⇒ 永远 `void`，手牌里没有这一枚
    expect(w.specialReplPending.map((item) => item.instanceId)).toContain('ax-dead-aufk')
    const returned = w.specialReplPending.find((item) => item.instanceId === 'ax-dead-aufk')!
    const returnedUnit = w.deadPile.find((item) => item.instanceId === returned.instanceId)
    expect(returnedUnit?.side).toBe('axis')
    // 面板摘要只写实际落到的：这一项是「unit」，不是凭空承诺
    expect(containers.specialReplLast?.grant).toBe('unit')
    await nextTick()
    const hand = w.rollHandEntries.find((entry) => entry.id === 'unit:special:0')
    expect(hand).toBeDefined()
    expect(hand!.blocked).toBeNull()
  }, 60000)

  it('到货落位：候选＝卡面进场格；13.6a 允许临时超堆叠；落不下时拒绝并说明', async () => {
    const s = await bootToAxisReinforcement()
    const { w, mapView } = s
    const arrivalStep = w.playerSegmentSteps.findIndex(
      (step) => step.id === 'reinforcement.arrival',
    )
    expect(arrivalStep).toBeGreaterThanOrEqual(0)
    expect(w.setSegmentStepIndex(arrivalStep)).toBe(true)
    await nextTick()
    expect(mapView.sessionStep?.id).toBe('reinforce:arrival')
    expect(mapView.sessionStep?.title).toContain('当日到达落位')

    // 1.6a：到达卡上的 Remove 条目必须先在放置前执行
    expect(w.arrivalRemovalsPending).toBe(true)
    w.applyArrivalRemovalsNow()
    await nextTick()
    expect(w.arrivalRemovalsPending).toBe(false)

    const plan = w.arrivalPlan
    expect(plan).not.toBeNull()
    const candidatesOf = (index: number) => w.arrivalCandidates[index] ?? []
    const singleUnitIndex = (exclude: readonly number[] = []): number =>
      plan!.units.findIndex(
        (unit, index) =>
          unit.kind === 'unit' &&
          !exclude.includes(index) &&
          !w.arrivalPlaced[index] &&
          candidatesOf(index).length === 1,
      )

    // ① 正常：候选就是卡面进场格，点格即落到该格
    const normal = singleUnitIndex()
    expect(normal).toBeGreaterThanOrEqual(0)
    const entry = candidatesOf(normal)[0]!
    expect(w.arrivalPlacements[normal]?.hex).toMatchObject(entry)
    expect(w.beginArrivalPlacePickNow(normal)).toBe(true)
    expect(w.hexPickView?.candidates).toEqual([entry])
    expect(w.pickHexFor(entry)).toBe(true)
    await nextTick()
    expect(w.arrivalPlaced[normal]).toBe(true)
    const landedIds = w.arrivalPlacedUnits[normal] ?? []
    expect(landedIds.length).toBeGreaterThan(0)
    for (const id of landedIds) {
      const unit = w.units.find((item) => item.instanceId === id)
      expect(unit, id).toBeDefined()
      expect(unit!.side).toBe('axis')
      expect({ col: unit!.hex.col, row: unit!.hex.row }).toEqual(entry)
    }

    // ② 堆叠：进场格上先堆到 >10 RE，13.6a 仍允许落位；B 段不产生 4.8a 义务
    const stacked = singleUnitIndex([normal])
    expect(stacked).toBeGreaterThanOrEqual(0)
    const stackedHex = candidatesOf(stacked)[0]!
    const record = groundRecord('axis', (item) => item.isCombat === true)
    for (let n = 0; n < 6; n++) {
      placeGround(w, record, stackedHex, 'axis', `fixture-stack-${n}`)
    }
    expect(
      w.units
        .filter((unit) => unit.hex.col === stackedHex.col && unit.hex.row === stackedHex.row)
        .reduce((sum, unit) => sum + unit.re, 0),
    ).toBeGreaterThan(10)
    expect(w.beginArrivalPlacePickNow(stacked)).toBe(true)
    expect(w.pickHexFor(stackedHex)).toBe(true)
    await nextTick()
    expect(w.arrivalPlaced[stacked]).toBe(true)
    expect(w.overstackDuties).toHaveLength(0)

    // ③ 落不下：敌单位占住进场格 ⇒ 不落位，并给出可见原因（不是静默失败）
    const blockedIndex = singleUnitIndex([normal, stacked])
    expect(blockedIndex).toBeGreaterThanOrEqual(0)
    const blockedHex = candidatesOf(blockedIndex)[0]!
    const enemy = groundRecord('soviet', (item) => item.isCombat === true)
    placeGround(w, enemy, blockedHex, 'soviet', 'fixture-blocker')
    await nextTick()
    const redirected = candidatesOf(blockedIndex)
    expect(redirected.some((hex) => hex.col === blockedHex.col && hex.row === blockedHex.row)).toBe(
      false,
    )
    expect(w.beginArrivalPlacePickNow(blockedIndex)).toBe(true)
    expect(w.pickHexFor(blockedHex)).toBe(true)
    await nextTick()
    expect(w.arrivalPlaced[blockedIndex]).not.toBe(true)
    expect(w.log[0]?.text ?? '').toContain('不是「增援落点')
  }, 60000)

  it('重建与整编：补员点算子再点格落位，账本与死亡堆重建同步', async () => {
    const s = await bootToAxisReinforcement(REBUILD_SEED)
    const { w, mapView, containers } = s
    const rollStep = w.playerSegmentSteps.findIndex((step) => step.id === 'reinforcement.replRoll')
    expect(w.setSegmentStepIndex(rollStep)).toBe(true)
    await nextTick()
    // 1.6c 判定必须先完成，放置阶段才开放（钉骰 1＝Supply Cache：不进手牌、不需要挑，
    // 免得 1.6c 的返场算子混进这张手牌干扰落位断言）
    containers.drawSpecialRepl(w.activeSide, 1)
    await nextTick()

    // ① 手牌投影：点一条 → 高亮合法格 → 点格落下
    const placementHex = w.replInitialPlacementHexesFor.pax[0]!
    expect(placementHex).toBeDefined()
    const paxBefore = w.replPending.pax
    const eqBefore = w.replPending.eq
    expect(paxBefore).toBeGreaterThan(0)
    expect(eqBefore).toBeGreaterThan(0)
    expect(w.replHoldings.pax).toBe(0)
    expect(w.replHoldings.eq).toBe(0)
    expect(mapView.sessionSteps.map((step) => step.id)).toContain('reinforce:roll')

    for (let n = 0; n < paxBefore; n++) {
      expect(w.beginRollHandEntryNow('repl:pax')).toBe(true)
      expect(w.hexPickView?.candidates).toEqual(w.replInitialPlacementHexesFor.pax)
      expect(w.pickHexFor(placementHex)).toBe(true)
      await nextTick()
    }
    expect(w.replPending.pax).toBe(0)
    expect(w.replHoldings.pax).toBe(paxBefore)
    expect(
      w.units.filter(
        (unit) =>
          unit.replKind === 'pax' &&
          unit.hex.col === placementHex.col &&
          unit.hex.row === placementHex.row,
      ),
    ).toHaveLength(paxBefore)

    expect(w.beginRollHandEntryNow('repl:eq')).toBe(true)
    expect(w.pickHexFor(placementHex)).toBe(true)
    await nextTick()
    expect(w.replPending.eq).toBe(0)
    expect(w.replHoldings.eq).toBe(eqBefore)
    expect(w.rollHandEntries.filter((entry) => entry.id.startsWith('repl:'))).toHaveLength(0)
    // 1.6b 补给表 SP 也在这张手牌里：点一个图边补给源格（面额＝余额 ⇒ 整笔落那里）才清零
    const edgeSpHex = w.openSupplySourceHexes[0]!
    expect(w.beginRollHandEntryNow('sp:arrival')).toBe(true)
    w.setSupplyArrivalChunk(w.supplyTableUnplaced)
    expect(w.pickHexFor(edgeSpHex)).toBe(true)
    expect(w.rollHandPending).toBe(false)
    expect(w.rollHandPoints).toBe(0)

    // ② 死亡堆重建：右键单位 → 高亮合法格（含刚放下补员的格）→ 点格扣点回场
    const rebuildStep = w.playerSegmentSteps.findIndex(
      (step) => step.id === 'reinforcement.rebuild',
    )
    expect(w.setSegmentStepIndex(rebuildStep)).toBe(true)
    await nextTick()
    expect(mapView.session?.title).toBe('增援阶段')
    expect(mapView.session?.subtitle).toContain('重建与整编')
    expect(mapView.sessionStep?.id).toBe('reinforce:endRebuild')

    const deadId = w.deadPile
      .map((unit) => unit.instanceId)
      .find((id) => {
        const hexes = w.rebuildLegalHexes(id)
        return hexes.some((hex) => hex.col === placementHex.col && hex.row === placementHex.row)
      })
    expect(deadId, '死亡堆里应有一枚能用刚放下的补员重建的单位').toBeDefined()
    const deadBefore = w.deadPile.find((unit) => unit.instanceId === deadId)!
    expect(w.beginDeadPileRebuildNow(deadId!)).toBe(true)
    expect(w.hexPickView?.candidates).toContainEqual(placementHex)
    expect(w.pickHexFor(placementHex)).toBe(true)
    await nextTick()

    expect(w.deadPile.some((unit) => unit.instanceId === deadId)).toBe(false)
    const rebuilt = w.units.find(
      (unit) =>
        unit.hex.col === placementHex.col &&
        unit.hex.row === placementHex.row &&
        unit.name === deadBefore.name,
    )
    expect(rebuilt, deadBefore.name).toBeDefined()
    expect(rebuilt!.steps).toBeGreaterThan(0)
    // 账本同步：Eq 补员被扣掉，Pax 仍留在图上（跨段可用，不清空）
    expect(w.replHoldings.eq).toBe(eqBefore - 1)
    expect(w.replHoldings.pax).toBe(paxBefore)
    expect(w.log.some((line) => line.text.includes('重建'))).toBe(true)
  }, 60000)

  it('★ 13.5 死亡堆重建：右键合法落点格直接出「重建 <名>（13.5）」，点即回场', async () => {
    /*
     * 实走（2026-11-17）：重建面板只写"盘面右键"，可死亡堆里的算子并不在图上，
     * 右键任意格都没有菜单 ⇒ 玩家找不到 13.5 的入口。
     * 口径：右键**合法落点格 / 空军基地**时，菜单直接列出此刻能在此重建的死亡堆单位；
     * 点它即在该格回场（落点就是玩家右键的格，不再二次点图）。
     */
    const s = await bootToAxisReinforcement(REBUILD_SEED)
    const { w, mapView, containers } = s
    const rollStep = w.playerSegmentSteps.findIndex((step) => step.id === 'reinforcement.replRoll')
    expect(w.setSegmentStepIndex(rollStep)).toBe(true)
    await nextTick()
    containers.drawSpecialRepl(w.activeSide, 1)
    await nextTick()
    const placementHex = w.replInitialPlacementHexesFor.pax[0]!
    expect(placementHex).toBeDefined()
    for (const kind of ['pax', 'eq'] as const) {
      if (w.replPending[kind] <= 0) continue
      expect(w.beginRollHandEntryNow(`repl:${kind}`)).toBe(true)
      expect(w.pickHexFor(placementHex)).toBe(true)
      await nextTick()
    }

    const rebuildStep = w.playerSegmentSteps.findIndex(
      (step) => step.id === 'reinforcement.rebuild',
    )
    expect(w.setSegmentStepIndex(rebuildStep)).toBe(true)
    await nextTick()

    const dead = w.deadPile.find(
      (unit) =>
        w.deadPileRebuildBlockedReason(unit.instanceId) === null &&
        w
          .rebuildLegalHexes(unit.instanceId)
          .some((hex) => hex.col === placementHex.col && hex.row === placementHex.row),
    )
    expect(dead, '死亡堆里应有一枚能在这格重建的单位').toBeDefined()

    mapView.onHexContext(placementHex, { x: 99999, y: 99999 }, { x: 10, y: 10 }, 1)
    const key = `rein.rebuild.deadPile:${dead!.instanceId}`
    const keys = mapView.contextOptions.flatMap((option) =>
      option.actions.map((action) => action.key),
    )
    expect(keys).toContain(key)
    expect(mapView.openContextAction('__hex_target__', key)).toBe(true)
    await nextTick()

    expect(w.deadPile.some((unit) => unit.instanceId === dead!.instanceId)).toBe(false)
    expect(
      w.units.some(
        (unit) =>
          unit.name === dead!.name &&
          unit.hex.col === placementHex.col &&
          unit.hex.row === placementHex.row,
      ),
    ).toBe(true)
  }, 60000)
})
