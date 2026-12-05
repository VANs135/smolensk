import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * #10 / #7（用户 2026-11-10）：「移动准备窗」
 *
 * 现场与口径：
 *   · #10 点一格即进移动准备窗并**直接展开「支付燃料」**；
 *   · 后续更正：**加油不是"点选某一步"，而是右键菜单里的一项** ⇒ 移动准备窗不再承载付款区，
 *     「点单位/点格 → 移动窗口 → 直接跳到加油流程」这条入口整体删掉。
 *
 * 测法边界：本仓库不挂组件渲染测试 ⇒ 这里钉**源码形态**（付款区已移出、说明仍在末尾），
 * 像素与手感靠人眼。
 */

const movePanel = () => readFileSync('src/components/move/MovePanel.vue', 'utf8')
const fuelPanel = () => readFileSync('src/components/fuel/FuelPanel.vue', 'utf8')

describe('#10 移动准备窗不再承载「支付燃料」（入口改为右键）', () => {
  it('★ 付款区已移出：移动窗不再出现 payFuel / 加油按钮 / 来源阵列', () => {
    const text = movePanel()
    expect(text).not.toContain('workbench.payFuel()')
    expect(text).not.toContain('加油（未加注')
    expect(text).not.toContain('UI_COPY.paySource')
    expect(text).not.toContain('item="move:fuel"')
  })

  it('★ 加油窗存在且只做这一法：受注单位 + 来源 + 付款 + 确认', () => {
    const text = fuelPanel()
    expect(text).toContain('workbench.payFuel()')
    // 用户 2026-11-12：来源改为地图点选，面板只列候选并由 map-view 写 fuelDumpId
    expect(text).toContain('workbench.fuelDumpChoices')
    expect(readFileSync('src/stores/map-view.ts', 'utf8')).toContain(
      'workbench.pickFuelDump(payDump.id)',
    )
    expect(text).toContain('workbench.fuelSubjectId')
    expect(text).toContain('mapView.cancelSession()')
  })

  it('★ 点选单位/格子不再自动进入加油流程：会话里没有 fuelPaymentDue 自动跳转', () => {
    const mapView = readFileSync('src/stores/map-view.ts', 'utf8')
    // 旧自动跳转（kind:'move' + 标题「移动 / 燃料」）已删
    expect(mapView).not.toContain('移动 / 燃料（6.1 / 12.5）')
    // 加油会话由右键受注单位驱动
    expect(mapView).toContain('workbench.fuelSubjectId !== null')
  })
})

describe('#7 说明文字下屏，只留单位与按钮', () => {
  it('★ 结束移动的说明不再进窗内（v32：对局窗只留当前决定）', () => {
    const text = movePanel()
    expect(text).not.toContain('结束 / 撤销 / 放弃本次移动')
    expect(text).not.toContain('<RuleNote')
  })

  it('★ 收束条只留一行状态与按钮：没有分步门、没有说明块', () => {
    const text = movePanel()
    // 2026-12-05（用户）：窗口缩成一条收束条 ⇒ 不再有 SessionStep 分步与 muted 段落
    expect(text).not.toContain('<SessionStep')
    expect(text).not.toContain('class="muted"')
  })

  it('★ 加油窗的规则原文不再进窗内（v32：不做规则查询入口）', () => {
    const text = fuelPanel()
    expect(text).not.toContain('燃料：三种付法与时点')
    expect(text).not.toContain('<RuleNote')
  })
})
