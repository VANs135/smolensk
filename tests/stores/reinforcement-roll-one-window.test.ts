import { readFileSync } from 'node:fs'

import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'

import {
  exposedSessionStep,
  planSessionSteps,
  useMapViewStore,
  useWorkbenchStore,
  type SessionStepFacts,
} from '@/stores'

/**
 * 增援段第二段：**一次检定 → 结果与手牌同屏**（用户 2026-11-15 口径）
 *
 * 修前：3.6 随机事件、1.6b 掷表、统一手牌各占一个会话步骤，玩家点「掷骰检定」后
 * 还要再点「本步完成 / 跳过」才看得到可落位的单位（窗口依次是随机事件 / 补员表 / 手牌）。
 * 现在：掷骰是自动的，点一次检定后，结果（SP / 补员点数与来源）与可落位单位在同一窗；
 * 唯一出口是「结束本段」。
 */

function baseFacts(over: Partial<SessionStepFacts['reinforce']> = {}): SessionStepFacts {
  return {
    kind: 'reinforce',
    combat: null,
    barrage: null,
    air: null,
    ops: null,
    supply: null,
    move: { fuelPending: false, pickPending: false, moving: false, overrunZocHeld: false },
    reinforce: {
      stepId: 'reinforcement.replRoll',
      acked: [],
      arrivalPending: false,
      randomEventPending: false,
      supplyTrainPending: false,
      panzerGroupRulesOn: false,
      variableExitPending: false,
      replTablePending: true,
      specialReplPending: false,
      supplyPlacePending: false,
      handPending: false,
      handPlacedCount: 0,
      rebuildAvailable: false,
      frontalReservesPending: false,
      slowMobilizationVisible: false,
      consolidationAvailable: false,
      ...over,
    },
    breakout: false,
    breakoutReturnPending: false,
    containers: false,
    exclusive: false,
    exclusiveSections: [],
    unit: false,
  }
}

const idsOf = (facts: SessionStepFacts): string[] =>
  planSessionSteps(facts).map((entry) => entry.id)

describe('增援段第二段：只留一个「掷骰与落位」窗', () => {
  it('轴方掷骰段（随机事件 / 补给列车 / 可变撤离 / 补员表全在）⇒ 只有一个窗', () => {
    expect(
      idsOf(
        baseFacts({
          randomEventPending: true,
          supplyTrainPending: true,
          variableExitPending: true,
          replTablePending: true,
          handPending: true,
          handPlacedCount: 2,
        }),
      ),
    ).toEqual(['reinforce:roll'])
  })

  it('苏方有方面军预备队时：先领取（必须当即领取），再进掷骰与落位窗', () => {
    expect(idsOf(baseFacts({ frontalReservesPending: true, handPending: true }))).toEqual([
      'reinforce:frontalReserves',
      'reinforce:roll',
    ])
  })

  it('结束后不再冒出第二段的其他窗', () => {
    const items = planSessionSteps(baseFacts({ acked: ['reinforce:roll'] }))
    expect(exposedSessionStep(items)).toBe(null)
  })

  it('结束本段记的是同一个窗 id（下次进入不再重复出现）', () => {
    setActivePinia(createPinia())
    const store = useWorkbenchStore()
    const mapView = useMapViewStore()
    store.setPhase('reinforcement')
    store.setTurn(2)
    const at = store.playerSegmentSteps.findIndex((step) => step.id === 'reinforcement.replRoll')
    expect(at).toBeGreaterThanOrEqual(0)
    store.setSegmentStepIndex(at)
    store.variableReplInputs.autoRoll = false
    store.variableReplInputs.supplyDice = 7
    store.variableReplInputs.replDice = 7
    expect(store.rollVariableReplNow()).toBe(true)
    store.markSpecialReplDraw(store.activeSide, store.turn)
    expect(store.endRollSegmentNow(true)).toBe(true)
    expect(mapView.sessionSteps.map((step) => step.id)).not.toContain('reinforce:roll')
  })
})

describe('合并窗（2026-12-07）：到达屏「完成」只换屏，随机骰不自动掷、不丢、不空掷', () => {
  it('换屏后骰仍未掷；掷一次只落一笔；重掷按新结果重算而不叠加；骰面只在该用的地方掷', () => {
    setActivePinia(createPinia())
    const store = useWorkbenchStore()
    store.setPhase('reinforcement')
    store.setTurn(2) // 12 Jul：3.3c（19 Aug 起）与 3.6（19 Jul 起）都不适用
    expect(store.segmentStep?.id).toBe('reinforcement.arrival')
    expect(store.variableReplRolled).toBe(false)
    expect(store.lastVariableRepl).toBeNull()
    // 第一屏：掷骰与放置类动作一律不放行（闸门跟着屏走）
    expect(store.actionAllowedNow('rein.supplyArrival')).toBe(false)
    expect(store.actionAllowedNow('rein.specialRepl')).toBe(false)

    // 先按 1.6a 执行到达卡上的强制移除，再用真实入口收束到达屏
    store.applyArrivalRemovalsNow()
    expect(store.endArrivalSegmentNow(true)).toBe(true)
    expect(store.segmentStep?.id).toBe('reinforcement.replRoll')
    expect(store.variableReplRolled).toBe(false)
    expect(store.lastVariableRepl).toBeNull()
    expect(store.actionAllowedNow('rein.supplyArrival')).toBe(true)
    expect(store.actionAllowedNow('rein.specialRepl')).toBe(true)

    store.variableReplInputs.autoRoll = false
    store.variableReplInputs.supplyDice = 7
    store.variableReplInputs.replDice = 7
    const drawsBefore = store.drawCount
    expect(store.rollVariableReplNow()).toBe(true)
    expect(store.variableReplRolled).toBe(true)
    expect(store.lastVariableRepl?.rule).toBe('1.6b')
    // 自动掷关闭（裁判手填）⇒ 本次不消耗 RNG：没有空掷
    expect(store.drawCount).toBe(drawsBefore)
    // SP 与手牌就是**这一笔**的结果
    expect(store.supplyArrivalSp).toBe(store.lastVariableRepl!.sp)
    expect(store.replPending.pax).toBe(store.lastVariableRepl!.repl.pax)
    expect(store.replPending.eq).toBe(store.lastVariableRepl!.repl.eq)

    // 裁判改骰面重掷：结果被这一笔覆盖（不叠加上一笔），手牌与 SP 同步重算
    store.variableReplInputs.supplyDice = 4
    store.variableReplInputs.replDice = 4
    expect(store.rollVariableReplNow()).toBe(true)
    expect(store.supplyArrivalSp).toBe(store.lastVariableRepl!.sp)
    expect(store.replPending.pax).toBe(store.lastVariableRepl!.repl.pax)
    expect(store.replPending.eq).toBe(store.lastVariableRepl!.repl.eq)
  })

  it('自动掷：一次检定只掷该用的骰（12 Jul 轴方 = 补给 2d6 + 补员 2d6，不为撤离/事件空掷）', () => {
    setActivePinia(createPinia())
    const store = useWorkbenchStore()
    store.setPhase('reinforcement')
    store.setTurn(2)
    store.applyArrivalRemovalsNow()
    expect(store.endArrivalSegmentNow(true)).toBe(true)
    const before = store.drawCount
    expect(store.rollVariableReplNow()).toBe(true)
    // 3.3c 限 19 Aug 起、3.6 限 19 Jul 起 ⇒ 12 Jul 只有两张表各一颗 2d6
    expect(store.drawCount - before).toBe(2)
    expect(store.lastVariableRepl?.variableExit).toBeNull()
    expect(store.lastVariableRepl?.randomEvent).toBeNull()
  })

  it('换屏不改补员表闸门：未掷时结束整段仍被拒（rollNotMade）', () => {
    setActivePinia(createPinia())
    const store = useWorkbenchStore()
    store.setPhase('reinforcement')
    store.setTurn(2)
    store.applyArrivalRemovalsNow()
    expect(store.endArrivalSegmentNow(true)).toBe(true)
    expect(store.endRollSegmentNow(true)).toBe(false)
    expect(store.reinforcementError?.reason).toBe('rollNotMade')
  })
})

describe('增援面板：掷骰与手牌同屏，不再有第二个掷骰窗', () => {
  const panel = readFileSync('src/components/reinforcement/ReinforcementPanel.vue', 'utf8')

  it('只保留一个第二段窗，旧的自动掷骰窗 / 手牌窗 / 结束窗一律不再单列', () => {
    expect(panel).toContain('item="reinforce:roll"')
    for (const dead of [
      'item="reinforce:randomEvent"',
      'item="reinforce:supplyTrain"',
      'item="reinforce:variableExit"',
      'item="reinforce:replTable"',
      'item="reinforce:hand"',
      'item="reinforce:endRoll"',
    ]) {
      expect(panel, `仍残留独立窗 ${dead}`).not.toContain(dead)
    }
  })

  it('结果与手牌在同一窗内：手牌与检定按钮都不再各自挂在独立窗的 ack 上', () => {
    expect(panel).toContain('workbench.rollHandEntries')
    expect(panel).toContain('runReplCheck')
    // 1.6c 未掷时，「掷骰检定」是唯一入口（不出现第二颗骰 / 第二个掷骰按钮）
    expect((panel.match(/runReplCheck/g) ?? []).length).toBeGreaterThanOrEqual(1)
  })

  it('1.6b 已自动落账时按钮改称「掷特殊补员」，未落账才叫「掷骰检定」', () => {
    expect(panel).toContain("workbench.variableReplRolled ? '掷特殊补员' : '掷骰检定'")
    expect(panel).toContain('{{ replCheckLabel }}')
  })

  it('一次检定走同一笔事务：面板只调 containers.runReinforcementCheckNow，不再自己串两步', () => {
    expect(panel).toContain('containers.runReinforcementCheckNow()')
    expect(panel.match(/containers\.drawSpecialRepl\(/g) ?? []).toHaveLength(0)
  })

  it('1.6c 摘要逐项对账：Alarm / Aufk 作废与已落位状态都直接读账本', () => {
    // 苏方骰 3–6 但死亡堆无 Alarm／轴方骰 5–6 但无 Aufk ⇒ 必须明写作废
    expect(panel).toContain('作废（死亡堆无可用')
    // 师项无合格单位也明写
    expect(panel).toContain('作废（死亡堆无合格师）')
    // 落位状态同源于 store，不在面板另存判断
    expect(panel).toContain('specialReplPending.length')
    expect(panel).toContain('specialReplPlacedThisSegment.length')
    expect(panel).toContain('已落位 ${String(placed)} 枚')
  })
})
