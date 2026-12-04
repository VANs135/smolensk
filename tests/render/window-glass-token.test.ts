import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 2026-12-04：窗口底色统一
 *
 * 用户口径：部分窗口在叠地图时透度过高，看不清字；所有 UI 窗统一成"带一点透明的黑"。
 * 本用例只钉两件事：①窗壳与浮层共用同一个令牌；②桌面 / 深色 / 安卓都是同一个 6% 透度。
 */
const read = (path: string): string => readFileSync(path, 'utf8')

describe('窗口透明度统一', () => {
  it('窗壳与浮层共用一个 94% 黑玻璃令牌', () => {
    const tokens = read('src/styles/tokens.css')
    expect(tokens).toContain('--color-window-glass: rgb(18 21 15 / 0.94)')
    expect(tokens).toContain('--color-frame-glass: var(--color-window-glass)')
    // 深色主题只换色相，不换透度
    expect(tokens).toContain('--color-window-glass: rgb(6 8 6 / 0.94)')
  })

  it('安卓沙盘沿用同一透度，窗壳令牌反指框壳', () => {
    const css = read('src/styles/android.css')
    expect(css).toContain('--color-frame-glass: rgb(20 23 18 / 0.94)')
    expect(css).toContain('--color-window-glass: var(--color-frame-glass)')
  })

  it('对局台窗内面板也读同一个窗壳令牌，不再另调 90% 底', () => {
    const view = read('src/views/GameTableView.vue')
    expect(view).toContain('--color-panel: var(--color-window-glass)')
    expect(view).toContain('background: var(--color-window-glass)')
  })

  it('待答窗里的掷骰块、堆叠条与地图提示不再各自调淡', () => {
    expect(read('src/components/session/QuestionPrompt.vue')).toContain(
      'background: var(--color-window-glass)',
    )
    expect(read('src/components/game/StackTray.vue')).toContain(
      'background: var(--color-window-glass)',
    )
    const canvas = read('src/components/map/MapCanvas.vue')
    expect(canvas).not.toContain('rgb(32 30 26 / 0.72)')
    expect(canvas).not.toContain('rgb(32 30 26 / 0.82)')
  })
})
