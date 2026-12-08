import { describe, expect, it } from 'vitest'

import { createAiMemory, snapshotOf, type AiContext } from '@/ai/driver'

import { fresh } from '../flows/flow-harness'

/**
 * 「AI 得知道地图上有多少单位、移动力分别能有多少」（2026-12-03 用户口径）
 *
 * 修前 `AiSnapshot` 只有 id 列表：策略层看不到这枚是装甲还是炮兵、朝哪一面、MA 多少、
 * 本阶段还剩几 MP，于是既判断不了"这堆走得到 18.25 之后还够不够连突三格"，
 * 也算不出 5.4 换面能多拿几格。
 */

function startIntro(seed: number): AiContext {
  const ctx = fresh()
  ctx.w.seed = seed
  expect(ctx.setup.enterSetup('Intro')).toBe(true)
  expect(ctx.setup.presetSelfSetupNow().remaining).toBe(0)
  expect(ctx.setup.startGameNow()).toBe(true)
  if (ctx.setup.setupDrawEntryVisible) expect(ctx.setup.drawSetupEffectsNow()).toBe(true)
  expect(ctx.setup.startGameNow()).toBe(true)
  return { workbench: ctx.w, session: ctx.g, setup: ctx.setup }
}

describe('快照里有整张单位清单与移动力', () => {
  it('每一枚地面单位都带朝向印值、换面值与剩余 MP', () => {
    const ctx = startIntro(87963831)
    const snapshot = snapshotOf(ctx, createAiMemory(), 'both')
    const units = snapshot.units ?? []
    expect(units.length).toBeGreaterThan(20)

    for (const unit of units) {
      expect(unit.label.length).toBeGreaterThan(0)
      expect(unit.ma).toBeGreaterThanOrEqual(0)
      expect(unit.mpSpent).toBeGreaterThanOrEqual(0)
      // 12.5a：未加油 ⇒ 一步也走不了
      expect(unit.mpLeft).toBe(
        unit.needsFuel && !unit.fuelled ? 0 : Math.max(0, unit.ma - unit.mpSpent),
      )
    }
  })

  it('7.Pz 在 14.24：战斗面消灭力高、移动面 MA 高，两者都能查到', () => {
    const ctx = startIntro(87963831)
    const snapshot = snapshotOf(ctx, createAiMemory(), 'both')
    const mc = (snapshot.units ?? []).find((unit) => unit.label.includes('7 MC'))
    expect(mc).toBeDefined()
    // 初设朝战斗面：MA 低、A 高；换到移动面后反过来
    expect(mc!.ma).toBeLessThan(mc!.maOtherFace)
    expect(mc!.attack).toBeGreaterThan(mc!.attackOtherFace)
    // 未加油 ⇒ 12.5a 脸上一分 MP 也没有
    expect(mc!.fuelled).toBe(false)
    expect(mc!.mpLeft).toBe(0)
  })

  it('家底按编队聚合：7.Pz 是 7 枚、可攻击单位 5 枚；两侧都列出来', () => {
    const ctx = startIntro(87963831)
    const snapshot = snapshotOf(ctx, createAiMemory(), 'both')
    const axis = (snapshot.inventory ?? []).find((item) => item.side === 'axis')
    const soviet = (snapshot.inventory ?? []).find((item) => item.side === 'soviet')
    expect(axis).toBeDefined()
    expect(soviet).toBeDefined()

    const pz7 = (axis!.formations ?? []).find((item) => item.formation === '7PZ')
    expect(pz7).toBeDefined()
    expect(pz7!.units).toBe(7)
    expect(pz7!.attack).toBeGreaterThanOrEqual(25)
    expect(pz7!.maMax).toBe(8)

    expect(axis!.combat).toBeGreaterThan(5)
    expect(soviet!.ground).toBeGreaterThan(5)
    // 图上补给合计：轴心 5.27 的 5SP + 四座 1SP 卡车装载 = 9 SP
    expect(axis!.sp).toBeGreaterThanOrEqual(9)
  })
})
