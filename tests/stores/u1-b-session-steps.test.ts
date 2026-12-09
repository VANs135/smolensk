/**
 * U1-b 守卫：**会话框一次只暴露一个待决事项**
 *
 * 用户口径：对话框必须拆分，一个会话只办一件事，按流程顺序逐件推进；完成一件才出下一件，
 * 不并列堆在一屏。先强制义务，再选做事项；同一环节内按规则先后，不按字母序。
 *
 * 本用例守三层：
 *   ① `planSessionSteps` 的顺序（引擎步骤 → 单一事项）；
 *   ② 暴露数恒为 0 或 1（**多待决同时出现即红**）；
 *   ③ 源码层：`SessionStep` 只有一个渲染条件；面板里的旧 step 判定已清掉、改走 store 投影。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  exposedSessionStep,
  planSessionSteps,
  type SessionStepFacts,
  type SessionStepItem,
} from '@/stores/session-steps'

const SRC = join(__dirname, '..', '..', 'src')

function read(rel: string): string {
  return readFileSync(join(SRC, rel), 'utf8')
}

/** 一份"什么都不待决"的事实底稿（各用例只改自己关心的字段） */
function baseFacts(over: Partial<SessionStepFacts> = {}): SessionStepFacts {
  return {
    kind: null,
    combat: null,
    barrage: null,
    air: null,
    ops: null,
    supply: null,
    move: {
      fuelPending: false,
      pickPending: false,
      moving: false,
      overrunZocHeld: false,
    },
    reinforce: null,
    breakout: false,
    breakoutReturnPending: false,
    containers: false,
    exclusive: false,
    exclusiveSections: [],
    unit: false,
    ...over,
  }
}

/** 暴露数：UI 端能同时看到的待决事项数（恒 ≤ 1） */
function exposedCount(items: readonly SessionStepItem[]): number {
  return exposedSessionStep(items) === null ? 0 : 1
}

describe('U1-b 投影：按流程顺序给单一事项', () => {
  it('R-1：未开打 / composition 不再出"发起战斗"屏（点可攻击格即开打）', () => {
    for (const combat of [
      { started: false, step: 'composition', attackerArDeclared: false },
      { started: true, step: 'composition', attackerArDeclared: false },
    ] as const) {
      const items = planSessionSteps(baseFacts({ kind: 'combat', combat }))
      expect(items.map((entry) => entry.id)).toEqual([])
    }
  })

  it('战斗 9.6：攻方已宣布 ⇒ 只出"守方宣布行动值"', () => {
    const items = planSessionSteps(
      baseFacts({
        kind: 'combat',
        combat: { started: true, step: 'declareAr', attackerArDeclared: true },
      }),
    )
    expect(items.map((entry) => entry.id)).toEqual(['combat:ar:defender'])
  })

  it('战斗 9.6：攻方未宣布 ⇒ 只出"攻方宣布行动值"', () => {
    const items = planSessionSteps(
      baseFacts({
        kind: 'combat',
        combat: { started: true, step: 'declareAr', attackerArDeclared: false },
      }),
    )
    expect(items.map((entry) => entry.id)).toEqual(['combat:ar:attacker'])
  })

  it('专规 2.3b：NKVD 守方选项 ⇒ 文案是全损、不得撤退（不再提示每点 1 格撤退）', () => {
    const items = planSessionSteps(
      baseFacts({
        kind: 'combat',
        combat: {
          started: true,
          step: 'options',
          attackerArDeclared: true,
          optionNkvdForced: true,
        },
      }),
    )
    expect(items.map((entry) => entry.id)).toEqual(['combat:options'])
    expect(items[0]?.decision).toContain('全部选项损失')
    expect(items[0]?.decision).toContain('不得撤退')
    expect(items[0]?.decision).not.toContain('每点 1 格')
  })

  it('补给 12.3：取用补给 ⇒ 只出"取用补给"', () => {
    const items = planSessionSteps(baseFacts({ kind: 'supply', supply: { step: 'pickup' } }))
    expect(items.map((entry) => entry.id)).toEqual(['supply:pickup'])
  })

  it('增援：重建环节只出「结束本段」——慢动员已是前一段的独立一件', () => {
    const items = planSessionSteps(
      baseFacts({
        kind: 'reinforce',
        reinforce: {
          stepId: 'reinforcement.rebuild',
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
          rebuildAvailable: true,
          frontalReservesPending: false,
          slowMobilizationVisible: true,
          consolidationAvailable: true,
        },
      }),
    )
    // 用户 2026-12-06：慢动员既不是当日援军也不是重建 ⇒ 重建段不再夹带它
    expect(items.map((entry) => entry.id)).toEqual(['reinforce:endRebuild'])
    expect(exposedCount(items)).toBe(1)
    expect(exposedSessionStep(items)?.id).toBe('reinforce:endRebuild')
  })

  it('增援：慢动员段只出慢动员（放完援军之后、重建之前的一件）', () => {
    const items = planSessionSteps(
      baseFacts({
        kind: 'reinforce',
        reinforce: {
          stepId: 'reinforcement.slowMobilization',
          acked: [],
          arrivalPending: false,
          randomEventPending: false,
          supplyTrainPending: false,
          panzerGroupRulesOn: false,
          variableExitPending: false,
          replTablePending: true,
          specialReplPending: true,
          supplyPlacePending: true,
          handPending: true,
          handPlacedCount: 0,
          rebuildAvailable: true,
          frontalReservesPending: true,
          slowMobilizationVisible: true,
          consolidationAvailable: true,
        },
      }),
    )
    expect(items.map((entry) => entry.id)).toEqual(['reinforce:slow'])
    expect(exposedCount(items)).toBe(1)
    expect(exposedSessionStep(items)?.id).toBe('reinforce:slow')
  })

  it('增援：到达段只出到达，掷表已迁到第二段宿主', () => {
    const items = planSessionSteps(
      baseFacts({
        kind: 'reinforce',
        reinforce: {
          stepId: 'reinforcement.arrival',
          acked: [],
          arrivalPending: true,
          randomEventPending: false,
          supplyTrainPending: false,
          panzerGroupRulesOn: false,
          variableExitPending: false,
          replTablePending: true,
          specialReplPending: false,
          supplyPlacePending: true,
          handPending: false,
          handPlacedCount: 0,
          rebuildAvailable: true,
          frontalReservesPending: false,
          slowMobilizationVisible: false,
          consolidationAvailable: false,
        },
      }),
    )
    expect(items.map((entry) => entry.id)).toEqual(['reinforce:arrival'])
  })

  it('增援：掷骰宿主按 §3 次序出块，最后是结束本段', () => {
    const items = planSessionSteps(
      baseFacts({
        kind: 'reinforce',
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
          supplyPlacePending: true,
          handPending: false,
          handPlacedCount: 0,
          rebuildAvailable: false,
          frontalReservesPending: false,
          slowMobilizationVisible: false,
          consolidationAvailable: false,
        },
      }),
    )
    expect(items.map((entry) => entry.id)).toEqual(['reinforce:roll'])
  })

  it('突围：返场与突围尝试是两件事，先返场（强制）再突围（选做）', () => {
    const items = planSessionSteps(
      baseFacts({ kind: 'breakout', breakout: true, breakoutReturnPending: true }),
    )
    expect(items.map((entry) => entry.id)).toEqual(['breakout:return', 'breakout:act'])
    // 一次只暴露一个：先返场，返场做完才轮到突围
    expect(exposedCount(items)).toBe(1)
    expect(exposedSessionStep(items)?.id).toBe('breakout:return')
  })
  it('专规：按节拆成多件，一节一件（不再是"一个框装五件事"）', () => {
    const items = planSessionSteps(
      baseFacts({ kind: 'exclusive', exclusive: true, exclusiveSections: ['panzer', 'marker'] }),
    )
    expect(items.map((entry) => entry.id)).toEqual(['exclusive:panzer', 'exclusive:marker'])
    expect(exposedCount(items)).toBe(1)
    expect(exposedSessionStep(items)?.id).toBe('exclusive:panzer')
  })

  it('会话窗按节渲染：GameTableView 不再写死 only="actions"', () => {
    const src = read('views/GameTableView.vue')
    expect(src).toContain('sessionExclusiveSection')
    expect(src).not.toMatch(/ExclusiveRulesPanel[^>]*only="actions"/)
  })
})

describe('U1-b 投影：三操作统一流程（ops 也是同一套事实）', () => {
  it('炮击第 1 步 ⇒ 只出「选参炸炮兵」', () => {
    const items = planSessionSteps(
      baseFacts({ kind: 'ops', ops: { kind: 'barrage', step: 1, air: null } }),
    )
    expect(items.map((entry) => entry.id)).toEqual(['ops:barrage:units'])
    expect(exposedCount(items)).toBe(1)
  })

  it('炮击第 3 步 ⇒ 只出「目标方受损」', () => {
    const items = planSessionSteps(
      baseFacts({ kind: 'ops', ops: { kind: 'barrage', step: 3, air: null } }),
    )
    expect(items.map((entry) => entry.id)).toEqual(['ops:barrage:loss'])
  })

  it('空军第 2 步不另起步骤名：门 id 与 AirPanel 同源', () => {
    const items = planSessionSteps(
      baseFacts({
        kind: 'ops',
        ops: {
          kind: 'bombing',
          step: 2,
          air: { step: 'flak', declared: true, cargoLossPending: false },
        },
      }),
    )
    expect(items.map((entry) => entry.id)).toEqual(['air:flak'])
  })

  it('空军货物损失优先于任务子步（与 air 会话同一顺序）', () => {
    const items = planSessionSteps(
      baseFacts({
        kind: 'ops',
        ops: {
          kind: 'hipShoot',
          step: 2,
          air: { step: 'flak', declared: true, cargoLossPending: true },
        },
      }),
    )
    expect(items.map((entry) => entry.id)).toEqual(['air:cargoLoss', 'air:flak'])
    expect(exposedSessionStep(items)?.id).toBe('air:cargoLoss')
  })

  it('空军第 1 步即面板 1：选机与发起同一张卡（不再有独立选机步）', () => {
    const items = planSessionSteps(
      baseFacts({
        kind: 'ops',
        ops: {
          kind: 'bombing',
          step: 1,
          air: { step: 'declare', declared: false, cargoLossPending: false },
        },
      }),
    )
    expect(items.map((entry) => entry.id)).toEqual(['air:declare'])
    expect(items[0]?.title).toBe('选飞机发起任务')
  })

  it('源守卫：ops 面板改按门渲染，旧的 flow.step 分支已清掉', () => {
    const panel = read('components/ops/OpsFlowPanel.vue')
    expect(panel).toContain('<SessionStep')
    for (const id of ['ops:barrage:units', 'ops:barrage:supply', 'ops:barrage:loss']) {
      expect(panel).toContain(`item="${id}"`)
    }
    /*
     * 用户 2026-11-13：选机并入面板 1 ⇒ 空军没有独立步骤；
     *   K4 损失块与「收起面板」也并进面板 2（窗内只剩 AirPanel 一张卡）。
     */
    expect(panel).not.toContain('item="ops:air:units"')
    expect(panel).toContain('<AirPanel v-if="airMissionActive" only="mission" />')
    expect(panel).not.toContain('confirmOpsAirLoss')
    expect(panel).not.toContain('收起面板')
    // 旧写法：面板自己按流程步挑内容（内联绕过会话投影）
    expect(panel).not.toMatch(/v-(?:else-)?if="[^"]*flow\.step/)
  })
})

describe('U1-b 守卫：多待决同时成立也只暴露一件', () => {
  const crowded: SessionStepFacts[] = [
    // 同一环节里三件强制义务同时成立（补员放置 / 重建 / 方面军预备队）
    baseFacts({
      kind: 'reinforce',
      reinforce: {
        stepId: 'reinforcement.rebuild',
        acked: [],
        arrivalPending: true,
        randomEventPending: true,
        supplyTrainPending: false,
        panzerGroupRulesOn: false,
        variableExitPending: false,
        replTablePending: true,
        specialReplPending: true,
        supplyPlacePending: true,
        handPending: false,
        handPlacedCount: 0,
        rebuildAvailable: true,
        frontalReservesPending: true,
        slowMobilizationVisible: true,
        consolidationAvailable: true,
      },
    }),
    // 战斗损失 + 选项事实同时成立（引擎只会给一个，但投影必须也只暴露一个）
    baseFacts({
      kind: 'combat',
      combat: { started: true, step: 'losses', attackerArDeclared: true },
    }),
    // 移动：燃料待决与其它移动事实同时成立
    baseFacts({
      kind: 'move',
      move: {
        fuelPending: true,
        pickPending: true,
        moving: true,
        overrunZocHeld: true,
      },
    }),
    // 空军：货物损失与任务宣布同时成立
    baseFacts({
      kind: 'air',
      air: { step: 'declare', declared: false, cargoLossPending: true },
    }),
    // 突围：返场与突围尝试同时成立（两件事也必须只暴露一件）
    baseFacts({ kind: 'breakout', breakout: true, breakoutReturnPending: true }),
  ]

  it('任一会话一次只暴露一个待决事项（多待决同时出现即红）', () => {
    for (const facts of crowded) {
      const items = planSessionSteps(facts)
      expect(items.length).toBeGreaterThan(0)
      expect(exposedCount(items)).toBe(1)
    }
  })

  it('强制义务优先于选做事项', () => {
    for (const facts of crowded) {
      const items = planSessionSteps(facts)
      const firstOptional = items.findIndex((entry) => entry.optional)
      if (firstOptional >= 0) {
        expect(items.slice(firstOptional).every((entry) => entry.optional)).toBe(true)
      }
    }
  })
})

describe('U1-b 源码守卫：只在门里出一件，旧判定不留两份', () => {
  it('SessionStep 只有一个渲染条件，且带 data-session-item 标记', () => {
    const source = read('components/session/SessionStep.vue')
    // 只有 `v-if="active"` 一处渲染条件（不再有并列的 v-show / 第二套判据）
    expect(source).toContain('v-if="active"')
    expect(source).toContain('data-session-item')
    expect(source).not.toContain('v-show')
    // 门只认当前事项 id；「无宿主」与「宿主无待决」由 sessionStepVisible 分开
    expect(source).toContain('sessionStepVisible(hosted, step.value?.id ?? null, props.item)')
    expect(source).not.toContain('gate.value.id === props.item')
  })

  it('战斗面板：旧 state.step 判定已清掉，改由 SessionStep 对齐投影', () => {
    const source = read('components/combat/CombatPanel.vue')
    expect(source).toContain('<SessionStep')
    expect(source).not.toContain('state.step ===')
    // R-1：发起屏整块已删（连 SessionStep 与文案都不再出现）
    expect(source).not.toContain('item="combat:declare"')
    expect(source).not.toContain('清除选择')
    for (const id of [
      'combat:supply',
      'combat:ar:attacker',
      'combat:ar:defender',
      'combat:terrain',
      'combat:losses',
      'combat:options',
      'combat:retreat',
      'combat:advance',
    ]) {
      expect(source).toContain(`item="${id}"`)
    }
  })

  it('R-1：地图不再为"已选攻方未开打"起会话（发起屏已删，点格即开打）', () => {
    const source = read('stores/map-view.ts')
    expect(source).not.toContain('发起战斗（9.1）')
    expect(source).not.toContain("kind: 'combat',\n        title: `发起战斗")
  })

  it('轰炸 / 补给面板：旧 step 判定已清掉', () => {
    const barrage = read('components/barrage/BarragePanel.vue')
    expect(barrage).toContain('<SessionStep')
    expect(barrage).not.toContain('barrageState?.step ===')

    const supply = read('components/supply/SupplyPanel.vue')
    expect(supply).toContain('<SessionStep')
    expect(supply).not.toContain("supplyState?.step === '")
    expect(supply).not.toContain('supplyChecklist')
  })

  it('空军 / 移动 / 增援面板：每个事项都有对应的门', () => {
    const air = read('components/air/AirPanel.vue')
    for (const id of [
      'air:declare',
      'air:cargoLoss',
      'air:airCombat',
      'air:interception',
      'air:flak',
      'air:resolve',
      'air:return',
    ]) {
      expect(air).toContain(`item="${id}"`)
    }

    const move = read('components/move/MovePanel.vue')
    /*
     * 2026-12-05（用户）：「移动窗只留一个小窗口、两个按钮」⇒ 取子（move:pick）与收束（move:continue）
     * 不再拆成两道门，窗里只有一条状态 + 收束键；分步门一个都不该有。
     */
    for (const dead of ['move:pick', 'move:continue']) {
      expect(move, `仍残留分步门 ${dead}`).not.toContain(`item="${dead}"`)
    }
    // 用户 2026-11-10：加油入口改为右键 ⇒ 移动准备窗不再有「支付燃料」步
    expect(move).not.toContain('item="move:fuel"')
    // 4.5a-A 的停车是规则既定后果 ⇒ 「进入并突袭 / 进入停下」面板已删，会话步 `move:zoc` 一并移除
    expect(move).not.toContain('item="move:zoc"')

    const reinforce =
      read('components/reinforcement/ReinforcementPanel.vue') +
      read('components/reinforcement/SlowMobilizationStep.vue')
    for (const id of [
      'reinforce:roll',
      'reinforce:arrival',
      'reinforce:frontalReserves',
      'reinforce:slow',
      'reinforce:endRebuild',
    ]) {
      expect(reinforce).toContain(`item="${id}"`)
    }
    // 第二段的自动骰（3.6 / 3.3c / 1.6b / 1.6c）与手牌、结束本段已全部合进 `reinforce:roll`
    for (const dead of [
      'reinforce:randomEvent',
      'reinforce:supplyTrain',
      'reinforce:variableExit',
      'reinforce:replTable',
      'reinforce:specialRepl',
      'reinforce:supplyTable',
      'reinforce:hand',
      'reinforce:endRoll',
    ]) {
      expect(reinforce, `仍残留独立窗 ${dead}`).not.toContain(`item="${dead}"`)
    }
    expect(reinforce).not.toContain("segmentIn(['reinforcement.arrival'])")
    expect(reinforce).not.toContain("segmentIn(['reinforcement.rebuild'])")
  })

  it('宿主席仍是唯一会话框，且把当前事项注入给面板', () => {
    const dock = read('components/map/MapDock.vue')
    expect(dock).toContain('provide')
    expect(dock).toContain('SESSION_STEP_GATE')
    expect(dock).toContain('mapView.sessionStep')

    const table = read('views/GameTableView.vue')
    expect(table.match(/<MapDock/g)?.length ?? 0).toBe(1)
    // 突围：点击环节操作才出现会话框
    expect(table).toContain('openBreakoutNow')
  })

  it('store 侧暴露数投影恒为 0/1（不提供"多事项"接口）', () => {
    const source = read('stores/map-view.ts')
    expect(source).toContain('sessionStepCount')
    expect(source).toContain('exposedSessionStep')
    expect(source).not.toContain('sessionStepsVisible')
  })
})
