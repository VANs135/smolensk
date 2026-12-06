import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 专规 2.3c 两次免费重建：**当日援军阵列里的虚线槽**（源码守卫）
 *
 * 口径（用户 2026-12-06）：增援段只有「援军 / 重建」两个主窗，苏方指定回合另加慢动员解锁；
 * 方面军预备队发的两次免费重建（IL.2 一次 ＋ HQ/炮 一次）同属援军窗，长在同一个 `repl-pk` 阵列里，
 * 术语「免费重建」只在这一个窗里出现，重建窗不列额度。
 */
describe('2.3c 免费重建：阵列内虚线槽（源码守卫）', () => {
  const panel = readFileSync('src/components/reinforcement/ReinforcementPanel.vue', 'utf8')
  const slot = readFileSync('src/components/reinforcement/FrontalFreePick.vue', 'utf8')
  const store = readFileSync('src/stores/containers.ts', 'utf8')

  it('★ 阵列里挂两个槽，且已领后阵列不因手牌清空而消失', () => {
    expect(panel).toContain('<FrontalFreePick />')
    expect(panel).toContain('data-testid="roll-hand-cards"')
    expect(panel).toContain('frontalClaimedToday')
    // 旧的只读「HQ/炮」标签已由可点的槽取代（不再两套并排）
    expect(panel).not.toContain('repl-pk__free')
    // 阵列里不再塞说明行（`.mv` 只在 `.repl-msg` 下有样式，放进来会撑高 40px 行）
    expect(panel).not.toContain('frontal-free-note')
  })

  it('★ 槽形态：虚线、点开才出候选、点候选即返场；没有 disabled 假入口', () => {
    expect(slot).toContain('data-testid="roll-frontal-free-slot"')
    expect(slot).toContain('data-testid="roll-frontal-free-candidate"')
    expect(slot).toContain('data-testid="roll-frontal-free-used"')
    expect(slot).toContain('border: 1px dashed')
    expect(slot).toContain('frontalFreeCandidatesOf')
    expect(slot).toContain('pickFrontalFreeRebuildNow')
    expect(slot).not.toContain(':disabled')
  })

  it('★ 判据在 store：每槽 1 次、只在已领且放置阶段已开时出现', () => {
    expect(store).toContain('frontalFreeOffers')
    expect(store).toContain('rollPlacementOpen')
    expect(store).toContain('frontalReservesClaimed.includes(batch.date)')
    expect(store).toContain('matchesFreeRebuildLabel')
    // 已用账本必须落在 workbench 的存档键里（本 store 自留 ref ⇒ 读档后会重开一次）
    expect(store).toContain('automaticPhaseKeys')
    expect(store).not.toContain('frontalFreePicks')
    // 两个槽来自数据侧的 freeRebuilds，界面不写死「两次」以外的第三槽
    expect(store).toContain('batch.freeRebuilds.map')
  })

  it('★ 落点按规则两条：空军走 2.1 的 trace supply 机场，地面走 13.5a 的重建圆心', () => {
    expect(store).toContain('ownAirBaseHexes')
    expect(store).toContain('rebuildReplPlacementHexes')
    // 不再用 2.1 的补员到达点当重建落点（那是 Pax/Eq 的落点，不是 rebuilt 单位的）
    expect(store).not.toContain('replInitialPlacementHexesFor.pax')
    expect(store).toContain(`rule: '2.3c'`)
  })
})
