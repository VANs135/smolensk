import { describe, expect, it } from 'vitest'

import { fresh } from '../flows/flow-harness'

/**
 * 苏联先布设的剧本：本方落齐后必须能换手（用户 2026-12-08 实机）
 *
 * 现场（剧本 1，8 Jul 41）：玩家操控苏联落完本方全部条目，右栏三段计数归零，
 * 底栏只剩「自动放置」——「确认」不出现，初设卡死。
 *
 * 根因：底栏「确认」的闸用 `placementsComplete`（要求**双方**都落齐），
 * 而剧本 1 先布设方是苏联；苏联落完时轴心仍是空的 ⇒ 全局恒假 ⇒ 换手按钮被藏。
 * 「确认」只换手，应只看本方；全局完成另留 `placementsComplete` 给收束开局。
 */
describe('苏联先布设：本方落齐即可确认换手', { timeout: 30_000 }, () => {
  it('★ 苏联落齐、轴心未动 ⇒ placementsComplete 假，但本方已完成且可确认', () => {
    const ctx = fresh()
    expect(ctx.setup.enterSetup('1')).toBe(true)
    expect(ctx.setup.setupSideCursor).toBe('soviet')

    placeCurrentSide(ctx)

    expect(
      ctx.setup.pendingPlacement.filter((item) => item.side === 'soviet' && item.remaining > 0),
      '苏联本方条目应已全部落完',
    ).toHaveLength(0)
    expect(ctx.setup.setupSideCursor).toBe('soviet')
    // 轴心仍空着 ⇒ 全局未完成；换手只要求本方
    expect(ctx.setup.placementsComplete).toBe(false)
    expect(ctx.setup.currentSidePlacementsComplete).toBe(true)

    expect(ctx.setup.confirmSideSetup(), ctx.setup.lastAction?.detail).toBe(true)
    expect(ctx.setup.setupSideCursor).toBe('axis')
  })

  function placeCurrentSide(ctx: ReturnType<typeof fresh>): void {
    if (ctx.setup.truckLoadSummary.mode === 'choose_loaded' && !ctx.setup.truckLoadSummary.done) {
      ctx.setup.beginTruckPick()
      const seen = new Set<string>()
      for (const row of ctx.setup.truckPickRows) {
        const key = `${row.hex.col}.${row.hex.row}`
        if (seen.has(key) || row.full) continue
        seen.add(key)
        ctx.setup.pickTruckAtHex(row.hex)
        if (ctx.setup.truckLoadSummary.done) break
      }
      ctx.setup.cancelTruckPick()
    }
    for (let guard = 0; guard < 800; guard += 1) {
      const item = ctx.setup.sideQueue
        .flatMap((queue) => queue.items)
        .find((row) => row.remaining > 0 && row.kind !== 'truck')
      if (item === undefined) return
      if (item.kind === 'self') ctx.setup.beginSelfPlacement(item.entryIndex)
      else if (item.kind === 'air') ctx.setup.beginAirPlacement(item.side, item.entryIndex)
      else if (item.kind === 'shift') ctx.setup.beginShiftPlacement(item.formationId!)
      if (item.kind === 'air' && (ctx.setup.placing?.candidates.length ?? 0) === 0) {
        const face = ctx.setup.placing?.faceIndex
        expect(ctx.setup.placeAirInOffMapBoxNow(item.side, item.entryIndex, face)).toBe(true)
        continue
      }
      const done = () =>
        !ctx.setup.pendingPlacement.some(
          (row) =>
            row.kind === item.kind &&
            row.side === item.side &&
            row.entryIndex === item.entryIndex &&
            row.remaining > 0,
        )
      const candidates = [...(ctx.setup.placing?.candidates ?? [])].sort(
        (a, b) =>
          ctx.w.units.filter((u) => u.hex.col === a.col && u.hex.row === a.row).length -
          ctx.w.units.filter((u) => u.hex.col === b.col && u.hex.row === b.row).length,
      )
      expect(candidates.length, `${item.label} 无候选格`).toBeGreaterThan(0)
      for (const hex of candidates) {
        ctx.setup.placeAtHex(hex)
        if (done()) break
      }
      expect(done(), `${item.label}：${ctx.setup.lastAction?.detail ?? '落位失败'}`).toBe(true)
    }
  }
})
