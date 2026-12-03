import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * U1-a 源码守卫（主壳与 L0 常驻条）
 *
 * 用户交互规格：顶栏常驻显示「分数、回合、环节」，且只有**一个**推进入口；
 * 低频入口（图层、切方、AI、快捷键）收进面板，不再平铺在地图上方；
 * 正式界面不出现批次 / 调试文案。
 *
 * 这里只做源码守卫（不 mount 组件）：U1 各批的验收靠这组片段断言 + 既有 store 用例。
 */

const FLOW = readFileSync('src/components/session/FlowStrip.vue', 'utf8')
const VIEW = readFileSync('src/views/GameTableView.vue', 'utf8')
const APP = readFileSync('src/App.vue', 'utf8')

describe('U1-a：L0 常驻条', () => {
  it('常驻显示方 · 阶段 · 回合、分数与环节', () => {
    expect(FLOW).toContain('bar__turn')
    expect(FLOW).toContain('turnNow')
    expect(FLOW).toContain('bar__score')
    expect(FLOW).toContain('score.listedBySide')
    expect(FLOW).toContain('currentSegment.label')
    expect(FLOW).toContain('hotseat.decisionSide')
  })

  it('推进入口唯一；被阻断时改状态行，不摆灰按钮', () => {
    expect(FLOW).toContain('v-if="showAdvance"')
    expect(FLOW).toMatch(
      /const showAdvance = computed\(\s*\(\) =>\s*flow\.value\.canAdvance &&\s*liveBlock\.value === null/,
    )
    expect(FLOW).toContain('bar__block')
    expect(FLOW).not.toContain(':disabled="!flow.canAdvance')
    expect(FLOW).toContain('workbench.currentAdvanceBlock')
    expect(FLOW).toContain('liveBlock.value ?? workbench.advanceBlock')
    // L0 条不再自报「流程条」这种调试抬头
    expect(FLOW).not.toContain('bar__title')
  })

  it('低频入口由棋桌导轨打开设置抽屉', () => {
    // v32：战况是菜单项，其 aria-controls 同时指向 168 菜单与状态抽屉
    expect(VIEW).toContain("'table-status-menu table-drawer-status'")
    expect(VIEW).toContain("'table-drawer-' + item.id")
    expect(VIEW).toContain('id="table-drawer-settings"')
    // 批 6：设置抽屉拆成「视图 / 对局控制 / 记录器」三组
    expect(VIEW).toContain('<h2>视图</h2>')
    expect(VIEW).toContain('<h2>对局控制</h2>')
    expect(VIEW).toContain('<h2>记录器</h2>')
    expect(VIEW).not.toContain('gt__stat')
    expect(VIEW).not.toContain('gt__bar')
    // 正式界面不出现交接模式 / 规则号之类的调试文案
    expect(VIEW).not.toContain('（{{ hotseat.mode }}）')
    expect(VIEW).not.toContain('ZOC（4.5）')
  })

  it('面板默认收纳（进入对局台折叠右栏，离开时恢复）', () => {
    expect(VIEW).toContain('hotkeys.panelCollapsed = true')
    expect(VIEW).toContain('panelCollapsedOnEnter')
  })

  it('外层顶栏不再显示环境徽章', () => {
    expect(APP).not.toContain('shell__env')
  })
})
