import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { hexCanvasPoint } from '@/render/map-layout'
import {
  setPvpViewerLocked,
  useGameSessionStore,
  useHotseatStore,
  useMapViewStore,
  useSetupStore,
  useWorkbenchStore,
} from '@/stores'

import { CORE_HEX, NEAR_HEX, combatRecord, placeGround } from '../flows/sop-harness'

describe('联机 PVP 地图视角移动权限', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    setPvpViewerLocked(false)
  })

  afterEach(() => {
    setPvpViewerLocked(false)
  })

  function mountPvp() {
    const session = useGameSessionStore()
    const workbench = useWorkbenchStore()
    const mapView = useMapViewStore()
    const hotseat = useHotseatStore()
    const setup = useSetupStore()

    expect(session.startGame(workbench.seed)).toBe(true)
    setup.$patch({ finished: true })
    session.patchRecords({ phase: 'movement', activeSide: 'axis' })
    const index = workbench.playerSegmentSteps.findIndex(
      (step) => step.id === 'movement.modeAndMovement',
    )
    expect(index).toBeGreaterThanOrEqual(0)
    expect(workbench.setSegmentStepIndex(index)).toBe(true)

    const unit = placeGround(workbench, combatRecord('axis'), CORE_HEX, 'axis', 'pvp-axis-1')
    unit.fuelled = true
    hotseat.mode = 'pvp'
    return { session, workbench, mapView, hotseat, unit }
  }

  it('联机非行动视角不能选中/移动行动方单位', () => {
    const { workbench, mapView, hotseat, unit } = mountPvp()
    hotseat.lockViewer('soviet')
    setPvpViewerLocked(true)
    expect(hotseat.viewerSide).toBe('soviet')
    expect(hotseat.viewerLockedTo).toBe('soviet')
    expect(workbench.activeSide).toBe('axis')

    const point = hexCanvasPoint(CORE_HEX)
    mapView.onHexClick(CORE_HEX, point, point, 1)
    expect(workbench.movePick).toBeNull()

    // 其他写入口同样只读：双击、右键、盒入口、盒落点都不放行。
    expect(mapView.onHexDoubleClick(CORE_HEX, point, 1)).toBe(false)
    expect(mapView.selectStackChip(unit.instanceId)).toBe(false)
    mapView.onHexContext(CORE_HEX, point, point, 1)
    expect(mapView.popup).toBeNull()
    expect(mapView.counterForBoxAt(CORE_HEX, point, 1)).toBeNull()
    expect(mapView.counterBoxTargets(unit.instanceId)).toEqual([])

    // 即使本地残留了待开拔集，非行动视角也不能从地图拖走或拖放它。
    workbench.movePick = { hex: { ...CORE_HEX }, ids: [unit.instanceId] }
    expect(mapView.counterForMoveDragAt(CORE_HEX, point, 1)).toBeNull()
    expect(mapView.dropMovingCounterAt(unit.instanceId, NEAR_HEX)).toBe(false)

    const dest = hexCanvasPoint(NEAR_HEX)
    mapView.onHexClick(NEAR_HEX, dest, dest, 1)
    expect(workbench.units.find((item) => item.instanceId === unit.instanceId)?.hex).toEqual(
      CORE_HEX,
    )
  })

  it('联机行动视角仍能选中并移动本方单位', () => {
    const { workbench, mapView, hotseat, unit } = mountPvp()
    hotseat.lockViewer('axis')
    expect(workbench.activeSide).toBe('axis')

    const point = hexCanvasPoint(CORE_HEX)
    mapView.onHexClick(CORE_HEX, point, point, 1)
    expect(workbench.movePick?.ids ?? []).toContain(unit.instanceId)

    const dest = hexCanvasPoint(NEAR_HEX)
    mapView.onHexClick(NEAR_HEX, dest, dest, 1)
    expect(workbench.units.find((item) => item.instanceId === unit.instanceId)?.hex).toEqual(
      NEAR_HEX,
    )
  })

  it('只读位同时封锁全局撤销与推段', () => {
    const { workbench, mapView, hotseat, unit } = mountPvp()
    hotseat.lockViewer('axis')
    const point = hexCanvasPoint(CORE_HEX)
    mapView.onHexClick(CORE_HEX, point, point, 1)
    const dest = hexCanvasPoint(NEAR_HEX)
    mapView.onHexClick(NEAR_HEX, dest, dest, 1)
    expect(workbench.units.find((item) => item.instanceId === unit.instanceId)?.hex).toEqual(
      NEAR_HEX,
    )

    setPvpViewerLocked(true)
    expect(workbench.undoLastOperationNow()).toBe(false)
    expect(workbench.advanceSegmentNow()).toBeNull()
    expect(workbench.units.find((item) => item.instanceId === unit.instanceId)?.hex).toEqual(
      NEAR_HEX,
    )
  })

  it('本机热座无锁定视角时仍按行动方操作', () => {
    const { workbench, mapView, hotseat, unit } = mountPvp()
    hotseat.setViewerSide('soviet')
    expect(hotseat.viewerSide).toBe('soviet')
    expect(hotseat.viewerLockedTo).toBeNull()

    const point = hexCanvasPoint(CORE_HEX)
    mapView.onHexClick(CORE_HEX, point, point, 1)
    expect(workbench.movePick?.ids ?? []).toContain(unit.instanceId)
  })
})
