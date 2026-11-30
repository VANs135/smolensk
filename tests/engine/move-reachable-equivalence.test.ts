import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { reachableSnapshots } from './move-reachable-fixture'

/**
 * A 闸门：可达格 BFS 的等价性
 *
 * 基线由**优化前代码**生成并固化在 `fixtures/move-reachable-baseline.txt`，
 * 覆盖开阔地/道路/过河/EZOC（抵消与未抵消）/敌方占格/战略断补/预备+工事/最小移动/边界。
 * 任何优化都必须是等价变换：本文件逐字符比对，不允许更新基线来「修绿」。
 * 例外：2026-11-26 按 6.2b 把无桥大河的 `All` 从目标格费率改为**实际耗尽剩余 MA**，
 * 这是规则语义修正而非优化；基线随之按修复后输出重生成，并新增
 * `move.test.ts` / `move-interaction.test.ts` 的定向回归。
 * 另一次：2026-11-30 按用户裁定取消 4.5b「垫人承诺」——格内有己方战斗单位即抵消
 * （进入敌 ZOC 本就被强制停止），S4 由"承诺才抵消 + 承诺者被拒"改为"占格即抵消"，
 * 基线同步重生成。
 * 再一次：2026-11-30 补 6.2b「All 只对**本轮尚未消耗 MP**的单位可用」（无桥大河对步行）——
 * 已动过的单位不再能靠过河收尾，S1/S4/S5 里"先走几步再过河"的终点消失、改走绕行路线，
 * 基线按修复后输出重生成。
 */
const BASELINE = readFileSync(
  new URL('./fixtures/move-reachable-baseline.txt', import.meta.url),
  'utf8',
)

describe('可达格 BFS 等价性（性能优化 A）', () => {
  it('基线覆盖全部 10 个场景且含 ZOC 的停止/抵消分支', () => {
    expect(BASELINE).toContain('# S1 步行·开阔地')
    expect(BASELINE).toContain('# S9 边界格')
    expect(BASELINE).toContain('# S10 堆叠两枚')
    // S3：轮式进入敌 ZOC 被迫停；S4：同格有己方战斗单位即抵消（2026-11-30 取消"垫人承诺"）
    expect(BASELINE).toContain('13.13@1:stop')
    expect(BASELINE).toContain('# S4 轮式·EZOC 被己方战斗单位占格抵消')
  })

  it('现状输出与基线逐字符一致', () => {
    expect(reachableSnapshots()).toBe(BASELINE)
  })
})
