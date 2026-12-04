import { nextTick } from 'vue'
import { describe, expect, it } from 'vitest'

import { useTutorialStore } from '@/stores'
import { setTutorialAirAllInactive } from '@/stores/tutorial-settings'
import { fresh } from '../flows/flow-harness'

/**
 * 初设落满后的「确认」入口（用户 2026-12-04）
 *
 * 实机复现：教学局把 7 架飞机全部入盒后，右栏只显示「0 待落位」，
 * footer 没有「确认 / 开始游戏」，双方都卡在初设。
 *
 * 根因：`DecisionQueue` 的 `allPlaced` 复用了 `initialPlacementsComplete`，
 * 后者内含 `setupSideCursor === null`；游标正停在当前布设方时恒为 false，
 * 于是 footer 的确认分支永远不出现。
 *
 * 本用例按真实教学初设走到「轴心待落位项清零、游标仍在轴心」，钉住：
 *   `placementsComplete === true` 且 `initialPlacementsComplete === false`，
 * 二者必须分开，UI 的「确认」才能出现。
 */
describe('初设落满：确认入口不再被分方游标挡住', () => {
  it('★ 轴心待落位清零但游标仍在轴心 ⇒ placementsComplete 为真、initialPlacementsComplete 为假', async () => {
    const ctx = fresh()
    const tutorial = useTutorialStore()
    tutorial.stop()
    setTutorialAirAllInactive(true)
    tutorial.startFor()
    expect(ctx.setup.enterSetup('Intro')).toBe(true)

    // 苏方由教学脚本自动落完，游标交到轴心
    for (let guard = 0; guard < 6 && ctx.setup.setupSideCursor === 'soviet'; guard += 1)
      await nextTick()
    expect(ctx.setup.setupSideCursor).toBe('axis')

    // 轴心只剩飞机待落位；逐枚入盒，走的是与实机点击同一条 store 入口
    for (let guard = 0; guard < 30; guard += 1) {
      const row = ctx.setup.pendingPlacement.find(
        (item) => item.side === 'axis' && item.category === 'air' && item.remaining > 0,
      )
      if (row === undefined) break
      expect(ctx.setup.beginAirPlacement('axis', row.entryIndex)).toBe(true)
      const face = ctx.setup.placing?.faceIndex
      expect(face, '入盒前必须已经握住下一面').toBeTypeOf('number')
      expect(ctx.setup.placeAirInOffMapBoxNow('axis', row.entryIndex, face)).toBe(true)
    }

    expect(
      ctx.setup.pendingPlacement.filter((item) => item.remaining > 0),
      '教学轴心项应已全部落完',
    ).toHaveLength(0)
    expect(ctx.setup.setupSideCursor).toBe('axis')
    expect(ctx.setup.placementsComplete).toBe(true)
    expect(ctx.setup.initialPlacementsComplete).toBe(false)
  }, 20_000)
})
