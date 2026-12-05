import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 6.1f「就地放下」的唯一入口
 *
 * 用户 2026-11-14 裁定 1：只留一处，算子窗（`MapActionPopover`）里的同名列表删掉。
 * 2026-12-05（用户）：「移动窗只留一个小窗口」⇒ 这一处从移动窗**搬到下方堆叠栏**：
 * 在栏里点掉一枚＝它就地停下（`dropUnitFromMove`），全点掉＝本次移动收束。
 *
 * 仓库不做组件挂载测试 ⇒ 用源码守卫钉入口数量。
 */
describe('6.1f：就地放下的唯一入口', () => {
  it('堆叠栏：点掉一枚即就地放下（唯一入口）', () => {
    const tray = readFileSync('src/components/game/StackTray.vue', 'utf8')
    expect(tray).toContain('mapView.selectStackChip(token.id)')
    const store = readFileSync('src/stores/map-view.ts', 'utf8')
    expect(store).toContain('workbench.dropUnitFromMove(id)')
  })

  it('移动窗：不再列「移动编组」，也不再自己调 dropUnitFromMove', () => {
    const panel = readFileSync('src/components/move/MovePanel.vue', 'utf8')
    expect(panel).not.toContain('移动编组')
    expect(panel).not.toContain('dropUnitFromMove')
  })

  it('算子窗：不再列「就地放下」，也不再调 dropUnitFromMove', () => {
    const popover = readFileSync('src/components/game/MapActionPopover.vue', 'utf8')
    expect(popover).not.toContain('就地放下')
    expect(popover).not.toContain('dropUnitFromMove')
  })
})
