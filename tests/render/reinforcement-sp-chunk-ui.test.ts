import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 增援到货 SP 的「分开放置」（用户 2026-12-05）
 *
 * 口径：和初设一样一份一份落 —— 城市格恒 1 SP，图边补给源格按「这一下放几」的面额落，
 * 余额可以继续分到别的源格。对局里挂的是 `embedded` 会话窗，所以这两排**不能**被
 * `!embedded` 挡掉，否则面额与收回在游戏里根本点不到。
 */
describe('增援到货 SP：面额分放（源码守卫）', () => {
  const panel = readFileSync('src/components/reinforcement/ReinforcementPanel.vue', 'utf8')

  it('★ 面额行在会话窗（embedded）里也画：按钮走 store 的面额选择', () => {
    expect(panel).toContain('data-testid="roll-sp-chunk"')
    expect(panel).toContain('workbench.supplyArrivalChunkChoices')
    expect(panel).toContain('workbench.setSupplyArrivalChunk(choice)')
    // 「其余 N」一档＝把余额一次放完
    expect(panel).toContain('其余 ${choice}')
    // 余量随行报数，免得落了几份看不出来
    expect(panel).toContain('workbench.supplyTableUnplaced')
    expect(panel).not.toContain('!embedded && workbench.supplyArrivalChunkChoices')
  })

  it('★ 已指定的落点行也进会话窗：城市 / 主落点 / 拆出份都能点一下收回', () => {
    expect(panel).toContain('data-testid="roll-hand-sp-placed"')
    expect(panel).toContain('workbench.toggleFreeRailPick(hex)')
    expect(panel).toContain('workbench.pickFreeRailEdgeHex(null)')
    expect(panel).toContain('workbench.freeRailEdgeSplit')
    expect(panel).toContain('workbench.setFreeRailEdgeSplitSp(item.hex, 0)')
  })
})
