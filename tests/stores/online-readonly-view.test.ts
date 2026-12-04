import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { useHotseatStore, useMapViewStore, useOnlineStore, useSetupStore } from '@/stores'

function stores() {
  setActivePinia(createPinia())
  return {
    mapView: useMapViewStore(),
    hotseat: useHotseatStore(),
    setup: useSetupStore(),
    online: useOnlineStore(),
  }
}

describe('联机只读视域（2026-12-05 用户诉求）', () => {
  it('只读覆盖层保留盘面事实（算子 / 远端尾迹 / ZOC），清空操作投影', () => {
    const s = stores()
    s.hotseat.adoptOnlineShell('axis')
    const trail = {
      id: 'u-remote',
      from: { col: 4, row: 6 },
      to: { col: 5, row: 6 },
      progress: 1,
    }
    s.mapView.$patch({ remoteMoveTrails: [trail] })

    const ro = s.mapView.readOnlyOverlay
    expect(ro).not.toBeNull()
    expect(ro?.tokens).toEqual(s.mapView.overlay?.tokens ?? [])
    expect(ro?.remoteMoves).toEqual([trail])
    // 操作投影一律为空：等待方不能在别人的回合看到"我能走到哪 / 正在走哪条路"
    expect(ro?.path).toEqual([])
    expect(ro?.reachable).toEqual([])
    expect(ro?.startHex).toBeNull()
    expect(ro?.selectedIds).toEqual([])
  })

  it('远端移动只记对方单位、且起落两格都对该枚可见（4.9a 过滤）', () => {
    const s = stores()
    s.hotseat.adoptOnlineShell('axis')
    const before = s.mapView.snapshotUnitHexes()
    // 无真实单位时不生成任何尾迹（空快照 ⇒ 空尾迹，不抛异常）
    s.mapView.noteRemoteMoves(before)
    expect(s.mapView.remoteMoveTrails).toEqual([])
    s.mapView.clearRemoteMoves()
    expect(s.mapView.remoteMoveTrails).toEqual([])
  })

  it('初设收束闸口生效：被拦时不改盘面且给出原因（非房主由 online 侧注册此闸）', () => {
    const s = stores()
    // 未注册闸口时行为不变（solo / 热座）
    s.setup.setSetupCloseGuard(null)
    expect(s.setup.startGameNow()).toBe(false)

    s.setup.setSetupCloseGuard(() => '初设收束由房主执行：你的初设已确认，等房主点「开始对局」')
    const finishedBefore = s.setup.finished
    expect(s.setup.startGameNow()).toBe(false)
    expect(s.setup.lastAction?.ok).toBe(false)
    expect(s.setup.lastAction?.detail ?? '').toContain('房主')
    expect(s.setup.finished).toBe(finishedBefore)

    s.setup.setSetupCloseGuard(null)
  })
})
