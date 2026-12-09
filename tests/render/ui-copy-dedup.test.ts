import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const read = (path: string): string => readFileSync(path, 'utf8')

const airPanel = () => read('src/components/air/AirPanel.vue')
const combatPanel = () => read('src/components/combat/CombatPanel.vue')
const supplyPanel = () => read('src/components/supply/SupplyPanel.vue')
const movePanel = () => read('src/components/move/MovePanel.vue')
const fuelPanel = () => read('src/components/fuel/FuelPanel.vue')
const reinforcementPanel = () =>
  `${read('src/components/reinforcement/ReinforcementPanel.vue')}\n${read(
    'src/components/reinforcement/SlowMobilizationStep.vue',
  )}`
const barragePanel = () => read('src/components/barrage/BarragePanel.vue')

const occurrences = (text: string, needle: string): number => text.split(needle).length - 1

describe('U0：同一信息全界面只出现一次', () => {
  it('9.11c 原文只出现一处（战斗面板两段逐字重复已合并）', () => {
    expect(occurrences(combatPanel(), '第一点必须由 AR 单位承受')).toBe(1)
  })

  it('撤退三色说明只留地图那一行（面板图例已删，B26）', () => {
    const panel = combatPanel()
    expect(panel).not.toContain('青绿＝可撤退')
    expect(panel).not.toContain('暗红＝必被消灭')
  })

  it('12.3b-A 的「只能送即用补给」只出现一处', () => {
    expect(occurrences(supplyPanel(), '投递只能送需要立即使用的补给')).toBe(1)
  })

  it('12.6「只对战斗单位要求追溯补给」只出现一处', () => {
    expect(occurrences(supplyPanel(), '只对战斗单位要求追溯补给')).toBe(1)
  })

  it('专规 2.4 的「被锁的师不能移动」只出现一处', () => {
    expect(occurrences(reinforcementPanel(), '被锁的师不能移动')).toBe(1)
  })

  it('12.5a 的规则原文不再进对局窗', () => {
    // v32：操作面板只留当前决定，规则原文移出 FuelPanel / MovePanel
    expect(occurrences(fuelPanel(), '轮式/履带战斗单位')).toBe(0)
    expect(occurrences(movePanel(), '轮式/履带战斗单位')).toBe(0)
  })

  it('空军「停在空军基地格」只出现一处', () => {
    expect(occurrences(airPanel(), '飞机停在空军基地格')).toBe(1)
  })

  it('空军任务「每机每阶段一次」只出现一处', () => {
    expect(occurrences(airPanel(), '每机每阶段一次')).toBe(1)
  })

  it('付款来源标题跨面板共用同一短词', () => {
    expect(read('src/components/base/copy.ts')).toContain('paySource')
    // 用户 2026-11-10：加油付款在 FuelPanel（右键入口），不动 SupplyPanel 的支付
    expect(fuelPanel()).toContain('UI_COPY.paySource')
    expect(supplyPanel()).toContain('UI_COPY.paySource')
    expect(occurrences(fuelPanel(), '付款补给站（12.5c-A')).toBe(0)
    expect(occurrences(supplyPanel(), '付款补给站（12.3b')).toBe(0)
  })

  it('轰炸面板不再复述空军任务流程（由空军面板承载）', () => {
    expect(barragePanel()).not.toContain('空军任务（轰炸 / 低空扫射）请点')
  })
})

describe('U0：条款号只进 `?`，不进正文', () => {
  it('RuleTip 组件存在并从 base 出口导出', () => {
    expect(read('src/components/base/RuleTip.vue')).toContain('<details')
    expect(read('src/components/base/index.ts')).toContain('RuleTip')
  })

  it('被合并的段落用 RuleTip 承载条款号', () => {
    expect(combatPanel()).toContain('<RuleTip')
    expect(supplyPanel()).toContain('<RuleTip')
    expect(fuelPanel()).toContain('<RuleTip')
    expect(reinforcementPanel()).toContain('<RuleTip')
  })

  it('被合并的正文不再出现条款号字样', () => {
    const panel = combatPanel()
    expect(panel).not.toContain('9.11c：第一点必须')
    expect(movePanel()).not.toContain('燃料（12.5）：12.5a')
  })
})

describe('U0：人员空投死入口下线', () => {
  it('单位货物 picker 只在空运任务渲染（空投整块不渲染）', () => {
    const panel = airPanel()
    // 空运分支：保留 14.9 的单位运输能力
    expect(panel).toContain("airMissionKind === 'air_transport'")
    // 空投分支：14.10b 的计划/执行回合只在空投下出现
    expect(panel).toContain("airMissionKind === 'air_drop'")
    // 旧的「空运或空投」合并门不再包住单位货物
    expect(panel).not.toContain('isCargoMission')
  })

  it('空投不再渲染单位货物（不可用项不出现）', () => {
    // 用户 2026-11-13：不可用项不出现 ⇒ 空投不再挂「人员空投本作不启用」的说明块
    expect(airPanel()).not.toContain('人员空投本作不启用')
    expect(occurrences(airPanel(), '14.10a：空投的战斗单位')).toBe(0)
  })

  it('界面源码不再出现 N/A 字样', () => {
    for (const path of [
      'src/components/air/AirPanel.vue',
      'src/components/combat/CombatPanel.vue',
      'src/components/supply/SupplyPanel.vue',
      'src/components/move/MovePanel.vue',
      'src/components/reinforcement/ReinforcementPanel.vue',
      'src/components/barrage/BarragePanel.vue',
    ]) {
      expect(read(path), path).not.toContain('N/A')
    }
  })
})

describe('U1-c：战斗窗减负', () => {
  it('战斗面板不再有「其他入口」与九步清单', () => {
    const panel = combatPanel()
    expect(panel).not.toContain('其他入口')
    expect(panel).not.toContain('九步清单')
    expect(panel).not.toContain('一键查表')
    expect(panel).not.toContain('九步完整流程')
    expect(panel).not.toContain('setBattleMode')
  })

  it('付款仍可走：来源声明 + 确认按钮 + 9.5b 参战攻方阵列都在（阵列只读，B9）', () => {
    const panel = combatPanel()
    expect(panel).toContain('declaredDumpOf')
    expect(panel).toContain('confirmCombatSupply')
    expect(panel).toContain('参战攻方')
    expect(panel).not.toContain('toggleCombatSupplyAttacker')
    expect(panel).toContain('defenderProvides')
    expect(panel).toContain('attackerUsesInternalStocks')
    expect(panel).toContain('defenderUsesInternalStocks')
    expect(panel).toContain('<RuleTip rule="9.5 / 12.4">')
  })

  describe('R5 守卫：R1–R4 的删屏 / 合行 / 单入口 / 结束', () => {
    it('R4：发起屏整块已删，面板只在战斗开始后渲染', () => {
      const panel = combatPanel()
      expect(panel).not.toContain('item="combat:declare"')
      expect(panel).not.toContain('清除选择')
      expect(panel).not.toContain('v-if="state === null"')
      expect(panel).toContain('v-if="state !== null"')
    })

    it('B5：来源按视角方分侧列出，未声明侧只留短横（不再并排两个「未声明」）', () => {
      const panel = combatPanel()
      expect(panel).toContain("攻方来源 {{ declaredDumpOf('attacker') ?? '—' }}")
      expect(panel).toContain("守方来源 {{ declaredDumpOf('defender') ?? '—' }}")
      expect(panel).not.toContain("declaredDumpOf('attacker') ?? '未声明'")
      expect(panel).not.toContain("declaredDumpOf('defender') ?? '未声明'")
      expect(panel).not.toContain('<BaseTag kind="info"> 攻方来源')
      expect(panel).not.toContain('<BaseTag kind="info"> 守方来源')
      // 2026-11-18：来源行也按角色收口，对手那一侧不再出现在本方面板
      expect(panel).toMatch(
        /canActCombatRole\('attacker'\)[\s\S]{0,120}攻方来源 \{\{ declaredDumpOf\('attacker'\)/,
      )
      expect(panel).toMatch(
        /canActCombatRole\('defender'\)[\s\S]{0,120}守方来源 \{\{ declaredDumpOf\('defender'\)/,
      )
    })

    it('B7：「优先用储备」是条件行（v-if），不是置灰项', () => {
      const panel = combatPanel()
      expect(panel).toContain('v-if="workbench.combatDefenderStocksApplicable"')
      expect(panel).toMatch(
        /v-if="workbench\.combatDefenderStocksApplicable"[\s\S]{0,160}优先用储备/,
      )
      // 守方支付仍是唯一入口：只有一个 defenderProvides 复选框
      expect(occurrences(panel, 'workbench.combatInputs.defenderProvides')).toBe(1)
    })

    it('B9：9.5b 取消参战只留地图一个入口（面板阵列不带 @pick）', () => {
      const panel = combatPanel()
      const supply = panel.slice(
        panel.indexOf('item="combat:supply"'),
        panel.indexOf('item="combat:ar:attacker"'),
      )
      expect(supply).toContain('<StackUnitRows')
      expect(supply).toContain('readonly')
      expect(supply).not.toContain('@pick')
      expect(supply).not.toContain('点一枚即取消它的参战')
    })

    it('R-4：结束不单开屏——战果复核与「清理并关闭」只在验证页出现', () => {
      const panel = combatPanel()
      expect(panel).toContain('props.stepwise && (workbench.combatSummary !== null')
      expect(panel).toContain('v-if="props.stepwise && state.finished"')
      expect(panel).not.toContain('v-if="state.finished"')
    })
  })

  it('折扣勾选用极短标签，不再挂解释段落', () => {
    const panel = combatPanel()
    expect(panel).toContain('守方支付')
    expect(panel).not.toContain('不勾＝拒付')
    expect(panel).not.toContain('（12.10a；用一次降一级，12.10b）')
    expect(panel).not.toContain('（12.10a；须同时勾"守方支付战斗补给"）')
  })
})

describe('U3：点格气泡不再展示内部状态', () => {
  it('战斗小窗删掉 9.2 当前步与九步结算说明；推进也不在小窗', () => {
    const src = read('src/components/game/MapActionPopover.vue')
    expect(src).not.toContain('九步结算的输入在')
    expect(src).not.toContain('9.2 当前步')
    expect(src).not.toContain('青绿＝安全格')
    // 用户 2026-11-12 第二批：推进的勾选与确认已收回 CombatPanel ⇒ 小窗不再有推进段
    expect(src).not.toContain("step === 'advance'")
    expect(src).not.toContain('workbench.confirmCombatAdvance()')
  })

  it('战斗会话不再开辅助小窗（推进已回面板）', () => {
    const src = read('src/stores/map-view.ts')
    expect(src).toContain("if (sessionKindAfter === 'combat') return")
    expect(src).not.toContain("combatLiveStep !== 'advance'")
  })
})
