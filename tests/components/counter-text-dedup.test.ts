import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const read = (path: string): string => readFileSync(path, 'utf8')

/**
 * 用户 2026-11-11：有算子图就只排图与必要按钮
 *
 * 名字 / A·AR·MA 等印值不再平铺成一行文字；图上没有的状态（DG / 已动完）只作角标或悬停。
 */
describe('算子图与文字去重', () => {
  it('堆叠栏：chip 不再有文字行，信息走 title 与角标', () => {
    /*
     * 2026-12-05（用户）：算子清单只剩下方堆叠栏一条 ⇒ 这条口径的落点从
     * `MapActionPopover.vue` 搬家到 `StackTray.vue`（窗内已不列算子）。
     */
    const popover = read('src/components/game/MapActionPopover.vue')
    expect(popover).not.toContain('chip__label')
    const tray = read('src/components/game/StackTray.vue')
    expect(tray).not.toContain('chip__label')
    expect(tray).toContain(':title="chipTip(token)"')
    expect(tray).toContain('tray__chip--off')
    // 机名 / 印值只在 title，不铺文字行
    expect(tray).not.toContain('{{ token.name }}')
  })

  it('选炮击 / 轰炸单位：只留图与图上没有的瞄距角标', () => {
    const ops = read('src/components/ops/OpsFlowPanel.vue')
    const air = read('src/components/air/AirPanel.vue')
    expect(ops).not.toContain('<span>{{ unit.name }}</span>')
    expect(air).not.toContain('<span>{{ item.air.name }}</span>')
    expect(ops).not.toContain('>炸 {{ unit.raw.barrage')
    // 距离 / 航程是图上没有的计算值 ⇒ 允许保留角标（用户 2026-11-13：选机已并入 AirPanel 的面板 1）
    expect(air).toContain('item.air.rangeHexes')
  })

  it('空军面板：本方飞机清单不再平铺印值，整行进 title', () => {
    const src = read('src/components/air/AirPanel.vue')
    expect(src).not.toContain('{{ air.name }}（{{ air.aircraftType }}）@')
    expect(src).toContain('air-row__thumb')
    expect(src).toContain('ACV ${air.airCombatRating}')
  })

  it('决策队列：有图就不再用文字重复名称，无图才退回文字', () => {
    const src = read('src/components/game/DecisionQueue.vue')
    expect(src).toContain('v-if="item.imageUrl === null" class="queue__label"')
    // 2026-12-05 v32：已落项清单（旧 roster 行）已删 ⇒ 只剩阵列卡这一处文字回退
    expect(src).not.toContain('placement.imageUrl')
  })
})
