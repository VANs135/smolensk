import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 初设队列**段条三段 + 算子阵列 + 单底行**的源码守卫（v32 定稿 · 窗口按钮定稿 §3.2 / 样稿 p114）
 *
 * 2026-12-05（用户「开局的初设窗口要严格按照设定好的样式来」）：三组折叠块
 * （必做事项 / 可自主放弃项 / 已完成项）已删，正文只剩「段条 → 算子阵列」，
 * 底行只剩「自动放置」与唯一主键，放弃未布设单位的两段式钉在同一底行。
 *
 * 硬约束：组件只读 store 投影，**不得写完成标记**（不出现 `completed.value`）；
 * 既有落位入口（分方游标 / 算子图 / 卡车点选 / 完成初设）一个都不许丢。
 */
describe('初设队列：段条三段 + 底行收口（源码守卫）', () => {
  const queue = readFileSync('src/components/game/DecisionQueue.vue', 'utf8')

  it('★ 三组折叠块已删，正文只有段条与阵列（计数一律取 store 投影）', () => {
    expect(queue).not.toContain('必做事项')
    expect(queue).not.toContain('可自主放弃项')
    expect(queue).not.toContain('已完成项')
    expect(queue).toContain('segmentRows')
    expect(queue).toContain('stack.count')
    // 已落项不再单开清单，也不在底栏报「待落位」
    expect(queue).not.toContain('viewerCompleted')
    expect(queue).not.toContain('待落位')
  })

  it('★ 段条三 chip 与当前段阵列（战斗单位 / SP 与运输点 / 飞机）', () => {
    expect(queue).toContain(':data-stack="stack.key"')
    expect(queue).toContain("label: '战斗单位'")
    expect(queue).toContain("label: 'SP 与运输点'")
    expect(queue).toContain('activeRow.key')
    expect(queue).toContain('activeRow.items')
  })

  it('★ 卡上不标余数（段头计数 + 「剩 N」行承担）', () => {
    expect(queue).not.toContain('{{ item.placed }}/{{ item.total }}')
    expect(queue).toContain("item.kind === 'truck'")
    expect(queue).toContain('剩 {{ placing.remaining }}')
  })

  it('★ 组件不写完成标记（只读盘面与既有台账）', () => {
    expect(queue).not.toContain('completed.value')
  })

  it('★ 既有入口仍在：分方游标 / 算子图 / 卡车点选 / 完成初设', () => {
    expect(queue).toContain('setup.sideQueue')
    expect(queue).toContain('item.imageUrl')
    expect(queue).toContain('setup.confirmSideSetup()')
    expect(queue).toContain('setup.beginTruckPick()')
    expect(queue).toContain('setup.startGameNow()')
    // 卡车装载已改地图点选，卡片上不得再出现勾选入口
    expect(queue).not.toContain('setup.toggleTruckFull(')
  })

  it('★ 四席满房按操作者占用判定：AI / 同方兼控不是空席', () => {
    // 真机复现：AI 补位后 4/4，但补位席 playerId 为 null，只看 playerId 会误判“还有空席”，
    // 房主因此点不到「完成初设」。判据必须与大厅/服务端共用 onlineTeamSeatOccupied。
    const online = readFileSync('src/stores/online.ts', 'utf8')
    expect(online).toContain('teamRosterFull')
    expect(online).toContain('onlineTeamSeatOccupied(seat)')
    expect(queue).toContain('online.teamRosterFull')
    expect(queue).not.toContain('seat.playerId !== null')
  })
})
