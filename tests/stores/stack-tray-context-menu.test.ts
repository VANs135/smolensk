import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import type { HexRef } from '@/data'
import { useHotseatStore, useMapViewStore, useSetupStore, useWorkbenchStore } from '@/stores'

import { groundRecord, placeGround } from '../flows/sop-harness'

/**
 * 2026-12-05（用户）：**堆叠栏右键某一枚 ⇒ 这一枚自己的菜单**
 *
 * 堆叠栏（`StackTray`）是全系统唯一一份算子清单：左键只做勾选/取消，修前右键被
 * `App` 的全局"禁原生菜单"吃掉、什么也不发生。口径与「地图上命中这一枚」「窗内右键」
 * 同源（`openUnitContext`）：菜单标题＝**被点的那一枚**，不按整格/整堆叠泛化。
 */

const HEX: HexRef = { col: 36, row: 13 }

function stores() {
  setActivePinia(createPinia())
  useSetupStore().finished = true
  const workbench = useWorkbenchStore()
  workbench.setActiveSide('soviet')
  useHotseatStore().setViewerSide('soviet')
  return { workbench, mapView: useMapViewStore() }
}

function infantryRecord() {
  return groundRecord(
    'soviet',
    (record) => record.isCombat === true && record.classes?.movementClass === 'leg',
  )
}

/** 非移动环节：左键点格＝只读查看 + 摊开（堆叠栏因此有内容） */
function showStackTray(
  mapView: ReturnType<typeof stores>['mapView'],
  workbench: ReturnType<typeof stores>['workbench'],
) {
  workbench.setPhase('aircraftRefit')
  expect(workbench.setSegmentStepIndex(0)).toBe(true)
  mapView.onHexClick(HEX, { x: 10, y: 10 })
}

describe('堆叠栏右键：某一枚 ⇒ 它自己的菜单', () => {
  let s: ReturnType<typeof stores>

  beforeEach(() => {
    s = stores()
  })

  it('★ 右键第一枚 ⇒ 菜单标题是第一枚（不是整格）', () => {
    const first = placeGround(s.workbench, infantryRecord(), HEX, 'soviet', 'c1', 'combat')
    const second = placeGround(s.workbench, infantryRecord(), HEX, 'soviet', 'c2', 'combat')
    showStackTray(s.mapView, s.workbench)

    expect(s.mapView.stackTrayTokens.length).toBeGreaterThanOrEqual(2)
    expect(s.mapView.openStackTrayContext(first.instanceId, { x: 200, y: 200 })).toBe(true)
    expect(s.mapView.popup?.variant).toBe('context')
    expect(s.mapView.contextOptions).toHaveLength(1)
    expect(s.mapView.contextOptions[0]!.label).toBe(first.name)
    expect(s.mapView.contextOptions[0]!.id).toBe(first.instanceId)

    // 换一枚再右键 ⇒ 菜单跟着改，不是"整格共用"
    s.mapView.openStackTrayContext(second.instanceId, { x: 220, y: 200 })
    expect(s.mapView.contextOptions[0]!.label).toBe(second.name)
  })

  it('★ 这一枚此刻没有可执行项 ⇒ 也出它自己的空态菜单（不留白、不弹原生菜单）', () => {
    const first = placeGround(s.workbench, infantryRecord(), HEX, 'soviet', 'c1', 'combat')
    placeGround(s.workbench, infantryRecord(), HEX, 'soviet', 'c2', 'combat')
    showStackTray(s.mapView, s.workbench)
    // 观察方切到对手 ⇒ 不是行动方，动作项全被筛掉
    useHotseatStore().setViewerSide('axis')

    expect(s.mapView.openStackTrayContext(first.instanceId, { x: 200, y: 200 })).toBe(true)
    expect(s.mapView.popup?.variant).toBe('context')
    expect(s.mapView.contextOptions[0]!.label).toBe(first.name)
    expect(s.mapView.contextOptions[0]!.actions).toHaveLength(0)
  })
})
