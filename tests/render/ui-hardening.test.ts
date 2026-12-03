import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 界面硬伤整改的**源码守卫**（2026-11-25）
 *
 * 仓库不挂浏览器挂载测试 ⇒ 运行时观感（重叠 / 裁字 / 对比度）在源码形态上钉死：
 *   · UI-1 当前步：品牌红底 + `on-accent` 浅字（不再"绿底压红字"）；
 *   · UI-2 通知条：从顶栏下方 72px 起，宿主本身不吃指针；
 *   · UI-3 空军选机提示：允许换行，不裁字；
 *   · P2-3 决策栈按钮：可点高度 ≥32px；
 *   · P2-7 深色主按钮：提亮后与浅字仍 ≥4.5:1。
 *
 * 真正的像素级回归（截图比对）留给 `scripts/ui-regression.mjs`；这里只防"改回去"。
 */
const read = (path: string): string => readFileSync(path, 'utf8')

/** 相对亮度（WCAG 2.x；`#rrggbb` 入参） */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => {
    const value = parseInt(hex.slice(index, index + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!
}

function ratio(a: string, b: string): number {
  const [light, dark] = luminance(a) > luminance(b) ? [a, b] : [b, a]
  return (luminance(light) + 0.05) / (luminance(dark) + 0.05)
}

describe('界面硬伤：源码守卫', () => {
  it('UI-1 当前步不再是「绿底压红字」', () => {
    const strip = read('src/components/session/FlowStrip.vue')
    const block = strip.slice(strip.indexOf("[aria-current='step']"))
    expect(block).toContain('background: var(--color-accent)')
    expect(block).toContain('color: var(--color-on-accent)')
    expect(block).not.toContain('background: var(--color-accent-2)')
  })

  it('UI-2 通知条从顶栏下方起，且宿主不吃指针', () => {
    const toast = read('src/components/base/ToastHost.vue')
    // 顶栏 ≈ 64px；20px 时正好压在存档按钮上
    expect(toast).toMatch(/\.toast-host\s*\{[^}]*top:\s*72px/s)
    expect(toast).toMatch(/\.toast-host\s*\{[^}]*pointer-events:\s*none/s)
    expect(toast).toMatch(/\.toast-host > \*\s*\{[^}]*pointer-events:\s*auto/s)
  })

  it('UI-3 空军选机提示允许换行（不再 nowrap + ellipsis 裁字）', () => {
    const queue = read('src/components/game/DecisionQueue.vue')
    const block = queue.slice(queue.indexOf('.queue__air-pickbar .queue__hint'))
    // 注释里会写"修前是 nowrap" ⇒ 先把注释剥掉再判规则体
    const rule = block.slice(0, block.indexOf('}')).replace(/\/\*[\s\S]*?\*\//g, '')
    expect(rule).toContain('white-space: normal')
    expect(rule).not.toContain('nowrap')
    expect(rule).not.toContain('text-overflow')
  })

  it('P2-3 决策栈按钮可点高度 ≥32px', () => {
    const queue = read('src/components/game/DecisionQueue.vue')
    expect(queue).not.toContain('min-height: 24px')
    expect(queue).toMatch(/\.queue__stack-btn\s*\{[^}]*min-height:\s*32px/s)
  })

  it('P2-7 深色主按钮提亮后，浅字仍 ≥4.5:1', () => {
    const css = read('src/styles/tokens.css')
    const dark = css.slice(css.indexOf(":root[data-theme='dark']"))
    const solid = dark.match(/--color-command-accent-solid:\s*(#[0-9a-f]{6})/)?.[1]
    const onAccent = dark.match(/--color-command-on-accent:\s*(#[0-9a-f]{6})/)?.[1]
    expect(solid).toBeTruthy()
    expect(onAccent).toBeTruthy()
    expect(ratio(solid!, onAccent!)).toBeGreaterThanOrEqual(4.5)
  })

  // UI-6（2026-12-02 v8 重排）：左栏已删，教学卡不再让 62px，回到贴左 12px
  it('UI-6 教学卡贴左（左栏已删，不再让栏宽）', () => {
    const guide = read('src/components/tutorial/TutorialGuide.vue')
    const block = guide.slice(guide.indexOf('.tut__card {'))
    const rule = block.slice(0, block.indexOf('}')).replace(/\/\*[\s\S]*?\*\//g, '')
    expect(rule).toContain('left: 12px')
    expect(rule).not.toContain('--command-rail')
  })

  // UI-7（2026-12-02 用户「主页面按 v8 完整重排」）：左栏整条删除，44px 顶栏图标带一条排下；
  // 盒组按方着色、功能图标随后、设置钉最右，撤销在设置左侧。
  it('UI-7 顶栏图标带：盒组在前、功能图标随后、设置钉最右，且不再有左栏与底部托盘', () => {
    const table = read('src/views/GameTableView.vue')
    expect(table).not.toContain('class="gt__rail"')
    expect(table).toContain('<header class="gt__band"')
    expect(table).toContain('boxRailGroups')
    expect(table).toContain('containers.setPopupCard(card.id)')
    const band = table.slice(table.indexOf('<header class="gt__band"'))
    expect(band.indexOf('boxRailGroups')).toBeLessThan(band.indexOf('railDrawers'))
    expect(band.indexOf('railDrawers')).toBeLessThan(band.indexOf('gt__band-undo'))
    expect(band.indexOf('gt__band-undo')).toBeLessThan(band.indexOf('gt__band-gear'))
    // 设置菜单只四行：设置 / 表 / 存读档 / 退出对局（退出最后一行）；2026-12-03 起菜单独立成件
    const gear = read('src/components/game/GearMenu.vue')
    expect(gear).toContain('退出对局')
    expect(gear.indexOf('退出对局')).toBeGreaterThan(gear.indexOf('存读档'))
    // 图标一律居中（不是 icon 上字下）
    const rule = table.slice(
      table.indexOf('.gt__band-btn {'),
      table.indexOf('.gt__band-btn {' + 900),
    )
    expect(rule).toContain('justify-content: center')
    // 下方不留栏：托盘整条删除（组件不再挂、样式也清掉）
    expect(table).not.toContain('BottomTray')
    expect(table).not.toContain('.gt__tray-dock')
    // 应用头仍隐藏，地图上方只这一条 44px 工具带
    const app = read('src/App.vue')
    expect(app).toMatch(/\.shell--board \.shell__bar\s*\{[^}]*display:\s*none/s)
  })
})
