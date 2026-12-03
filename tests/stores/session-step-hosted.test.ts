import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { sessionStepVisible } from '@/stores'

/**
 * 批二 ②：不该出现的出现了
 *
 * 现场（用户截图）：轴方 B 段「补给列车落点」窗，内容却是 13.9 整编 + 苏方 2.3c 方面军预备队。
 * 根因：`SessionStep` 把「没有宿主」和「宿主无待决」都当成 `gate === null` ⇒ 全量渲染。
 * 本节只钉判据与模板形态；像素靠人眼。
 */
describe('宿主会话：无待决 ≠ 全量渲染', () => {
  it('无宿主（验证页 / 右栏）仍全量渲染', () => {
    expect(sessionStepVisible(false, null, 'reinforce:consolidation')).toBe(true)
  })

  it('有宿主且无待决：任何节都不渲染（不再整块铺出）', () => {
    expect(sessionStepVisible(true, null, 'reinforce:consolidation')).toBe(false)
    expect(sessionStepVisible(true, null, 'reinforce:frontalReserves')).toBe(false)
  })

  it('有宿主：只渲染当前暴露项', () => {
    expect(sessionStepVisible(true, 'reinforce:consolidation', 'reinforce:consolidation')).toBe(
      true,
    )
    expect(sessionStepVisible(true, 'reinforce:consolidation', 'reinforce:frontalReserves')).toBe(
      false,
    )
  })
})

describe('游戏桌 dock：自动步无待决不误报完成态', () => {
  it('★ 自动步（sessionStep 为 null）时 dock 不再回落成「本环节已完成」', () => {
    const dock = readFileSync('src/components/map/MapDock.vue', 'utf8')
    // 用户 2026-11-12：9.8/9.9 自动步期间 sessionStep 为 null，回落"已完成"会让人以为流程结束
    expect(dock).not.toContain('本环节已完成')
    // 会话真要收束时靠卸载，而不是靠这句文案
    expect(dock).toContain('<slot />')
  })
})

describe('轴方增援窗：2.3c 块只属于苏方', () => {
  it('★ 方面军预备队 SessionStep 带 activeSide 判据', () => {
    const panel = readFileSync('src/components/reinforcement/ReinforcementPanel.vue', 'utf8')
    // v32 起规则说明条已撤，锚点改用实际分支变量
    const at = panel.indexOf('没有方面军预备队到货')
    expect(at).toBeGreaterThan(-1)
    const stepOpen = panel.lastIndexOf('<SessionStep', at)
    expect(stepOpen).toBeGreaterThan(-1)
    expect(panel.slice(stepOpen, at)).toMatch(/activeSide === 'soviet'/)
  })
})
