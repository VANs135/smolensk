import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 专规 1.6c 第二项：待挑格长在**当日援军阵列里**（用户 2026-12-06）
 *
 * 口径：增援阶段只有「援军 / 重建」两个主窗，苏方指定回合另加慢动员解锁；
 * 骰子抽出来的、要玩家挑的单位都在援军窗那一个 `repl-pk` 阵列里——
 * 不另起一条 32px 选择条、不另开窗。形态是**虚线待选格**：点它才展开死亡堆候选。
 */
describe('1.6c 待挑单位：阵列内虚线格（源码守卫）', () => {
  const panel = readFileSync('src/components/reinforcement/ReinforcementPanel.vue', 'utf8')
  const slot = readFileSync('src/components/reinforcement/SecondReplPick.vue', 'utf8')

  it('★ 会话窗阵列里挂待挑格，且挂起时阵列不消失', () => {
    expect(panel).toContain('<SecondReplPick />')
    expect(panel).toContain('data-testid="roll-hand-cards"')
    // 阵列条件从「可落位」放宽到「已掷」：待挑时手牌与虚线格同屏
    expect(panel).toContain('v-if="workbench.variableReplRolled"')
    expect(panel).toContain('workbench.specialReplSecondPending !== null')
  })

  it('★ 待挑期间阵列照排、格子退成状态格，只有虚线格可点', () => {
    expect(panel).toContain('data-testid="roll-hand-card"')
    // 闸门关着 ⇒ 阵列里那几格渲染成 span（不是点了没反应的按钮）
    expect(panel).toContain(`:is="workbench.rollPlacementOpen ? 'button' : 'span'"`)
    expect(panel).not.toContain(':disabled')
  })

  it('★ 完整面板仍留旧挑选条，会话窗不再多一条', () => {
    expect(panel).toContain('!embedded && workbench.specialReplSecondPending !== null')
    expect(panel).toContain('data-testid="roll-special-repl-pick-panel"')
  })

  it('★ 待挑格：虚线、点开才出候选、点候选即返场', () => {
    expect(slot).toContain('data-testid="roll-special-repl-pick"')
    expect(slot).toContain('data-testid="roll-special-repl-candidate"')
    expect(slot).toContain('border: 1px dashed')
    expect(slot).toContain('specialReplSecondPickItems')
    expect(slot).toContain('confirmSpecialReplSecondNow')
  })
})
