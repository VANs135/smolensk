import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import type { HexRef } from '@/data'
import { hexCanvasPoint } from '@/render/map-layout'
import { stackFanLayout } from '@/render/stack-fan'
import { stackFanOrder } from '@/render/token-layer'
import { useHotseatStore, useMapViewStore, useSetupStore, useWorkbenchStore } from '@/stores'

import { groundRecord, placeGround } from '../flows/sop-harness'
import type { Workbench } from '../flows/sop-harness'

/**
 * 用户 2026-12-08（2026-12-07 PvE 实测）复核的撤销口径：
 *
 *   **掷骰之后不可撤回；其它操作（含「结束移动」之后）都应能撤回。**
 *
 * 取代 2026-11-18 的「结束移动＝提交、此后一律不可撤」：结束在引擎里只是 `kind:'end'`
 * 的一条记录（`undoMoveStep` 本就支持退它），真正的不可逆边界是掷骰封账（`sealUndo`）。
 *
 * 仍然保留的硬边界：
 *   · 交互已被收走（`clearMoveInteraction`，例如点别的格 / Esc 收窗）⇒ 没有可还原的锚点；
 *   · 掷骰封账 ⇒ 本笔移动的撤销入口一律拒绝；
 *   · 结束移动收窗时盘面不得自行回滚（位置 / MP / SP 保持）。
 */

const START: HexRef = { col: 15, row: 10 }

function stores() {
  setActivePinia(createPinia())
  useSetupStore().finished = true
  useHotseatStore().setViewerSide('soviet')
  return { workbench: useWorkbenchStore(), mapView: useMapViewStore() }
}

function placeTransport(workbench: Workbench, id = 'tp-1') {
  const record = groundRecord(
    'soviet',
    (item) =>
      item.noncombatKind === 'transport_point' && (item.noncombatDetails?.transport ?? 0) >= 2,
  )
  return placeGround(workbench, record, START, 'soviet', id)
}

function placeInfantry(workbench: Workbench, id = 'inf-1') {
  return placeGround(
    workbench,
    groundRecord('soviet', (item) => item.isCombat === true),
    START,
    'soviet',
    id,
  )
}

function enterMovement(workbench: Workbench): void {
  workbench.setActiveSide('soviet')
  workbench.setPhase('movement')
  const index = workbench.playerSegmentSteps.findIndex(
    (step) => step.id === 'movement.modeAndMovement',
  )
  expect(index).toBeGreaterThanOrEqual(0)
  expect(workbench.setSegmentStepIndex(index)).toBe(true)
}

/** 开拔并走一步，返回落点 */
function stepOnce(workbench: Workbench): HexRef {
  workbench.clickHex(START)
  const node = workbench.groupReachable.hexes.find((item) => item.path.length === 2)
  if (node === undefined) throw new Error('可到达范围里没有一步可达的格')
  workbench.clickHex(node.hex)
  expect(workbench.moveInteraction?.steps).toHaveLength(1)
  return node.hex
}

function loadOne(workbench: Workbench, instanceId: string): void {
  workbench.selectTransportLoadPointNow(instanceId)
  workbench.transportLoadInputs.loadAmount = 1
  expect(workbench.loadTransportPointNow()).toBe(true)
}

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('结束移动仍可撤回，掷骰后才封账', () => {
  it.each(['地图', '堆叠栏'])(
    '20 摩编内卡车退回 14.27 后，点%s取消选中，重走后才停车',
    (source) => {
      const { workbench: w, mapView: map } = stores()
      useHotseatStore().setViewerSide('axis')
      w.setActiveSide('axis')
      w.setPhase('movement')
      w.setSegmentStepIndex(
        w.playerSegmentSteps.findIndex((s) => s.id === 'movement.modeAndMovement'),
      )
      const start = { col: 14, row: 27 }
      const truck = placeGround(
        w,
        groundRecord('axis', (r) => r.id === 'ax-motorized-ge-20-mtr-truck'),
        start,
        'axis',
        'truck',
        'move',
      )
      placeGround(
        w,
        groundRecord('axis', (r) => r.id === 'ax-motorized-ge-20-mtr-76-mot-inf'),
        start,
        'axis',
        'inf',
      )
      const group = map.overlay.tokens.filter((t) => t.hex.col === 14 && t.hex.row === 27)
      const slot = stackFanLayout({
        hex: start,
        total: group.length,
        order: stackFanOrder(group),
      }).slots.find((s) => group[s.index]?.id === truck.instanceId)!
      const point = { x: slot.x + slot.size / 2, y: slot.y + slot.size / 2 }
      const clickTruck = () => map.onHexClick(start, point, point, 1)
      clickTruck()
      expect(w.movePick?.ids).toEqual([truck.instanceId])
      const path = w.groupReachable.hexes.find((n) => n.path.length === 3)?.path
      if (!path) throw new Error('卡车没有两步可达格')
      map.onHexClick(path[2]!, undefined, hexCanvasPoint(path[2]!), 1)
      expect(w.undoLastOperationNow()).toBe(true)
      expect(truck.hex).toEqual(path[1])
      expect(w.undoLastOperationNow()).toBe(true)
      expect(truck.hex).toEqual(start)
      if (source === '地图') clickTruck()
      else expect(map.selectStackChip(truck.instanceId)).toBe(true)
      expect(w.movePick?.ids).toEqual([])
      expect(truck.movementEnded).toBe(false)
      expect(truck.mpSpent).toBe(0)
      clickTruck()
      expect(w.movePick?.ids).toEqual([truck.instanceId])
      const dest = path[1]!
      map.onHexClick(dest, undefined, hexCanvasPoint(dest), 1)
      expect(truck.hex).toEqual(dest)
      map.onHexClick(dest, undefined, hexCanvasPoint(dest), 1)
      expect(truck.movementEnded).toBe(true)
    },
  )

  it('点掉最后一枚后撤回一次只退一格，退回起点后也能直接重走', () => {
    const { workbench, mapView } = stores()
    enterMovement(workbench)
    const unit = placeGround(
      workbench,
      groundRecord(
        'soviet',
        (r) =>
          r.isCombat === true &&
          (r.factors?.move?.ma ?? 0) >= 3 &&
          r.classes?.movementClass === 'leg',
      ),
      START,
      'soviet',
      'inf-1',
      'move',
    )
    workbench.clickHex(START)
    const path = workbench.groupReachable.hexes.find((node) => node.path.length === 3)?.path
    if (path === undefined) throw new Error('需要两步可达格')
    workbench.clickHex(path[1]!)
    const firstCost = unit.mpSpent
    workbench.clickHex(path[2]!)
    expect(mapView.selectStackChip(unit.instanceId)).toBe(true)
    expect(workbench.moveInteraction?.finished).toBe(true)
    expect(workbench.undoLastOperationNow()).toBe(true)
    expect(unit.hex).toEqual(path[1])
    expect(unit.mpSpent).toBe(firstCost)
    expect(unit.movementEnded).toBe(false)
    expect(workbench.undoLastOperationNow()).toBe(true)
    expect(unit.hex).toEqual(START)
    expect(unit.mpSpent).toBe(0)
    expect(workbench.canUndoOperation).toBe(false)
    mapView.onHexClick(path[1]!, undefined, hexCanvasPoint(path[1]!), 1)
    expect(unit.hex).toEqual(path[1])
    expect(unit.mpSpent).toBe(firstCost)
    expect(mapView.selectStackChip(unit.instanceId)).toBe(true)
    expect(unit.movementEnded).toBe(true)
  })

  it.each(['地图', '堆叠栏', '双击'])('逐步撤回起点后通过%s重新点选不消耗本轮移动', (source) => {
    const { workbench, mapView } = stores()
    enterMovement(workbench)
    const unit = placeInfantry(workbench)
    const next = stepOnce(workbench)
    if (source === '双击') {
      expect(mapView.selectStackChip(unit.instanceId)).toBe(true)
      expect(unit.movementEnded).toBe(true)
    }
    expect(workbench.undoLastOperationNow()).toBe(true)
    expect(unit.movementEnded).toBe(false)
    const center = hexCanvasPoint(START)
    if (source === '地图') mapView.onHexClick(START, center, center, 1)
    if (source === '堆叠栏') expect(mapView.selectStackChip(unit.instanceId)).toBe(true)
    if (source === '双击') mapView.onHexDoubleClick(START, center, 1)
    expect(unit.movementEnded).toBe(false)
    expect(unit.mpSpent).toBe(0)
    if (source !== '双击') {
      expect(workbench.moveInteraction).toBeNull()
      expect(workbench.movePick?.ids).toEqual([])
      expect(mapView.stackSelection).toEqual([])
      expect(mapView.selectStackChip(unit.instanceId)).toBe(true)
    }
    expect(workbench.movePick?.ids).toEqual([unit.instanceId])
    mapView.onHexClick(next, undefined, hexCanvasPoint(next), 1)
    expect(unit.hex).toEqual(next)
  })

  it('逐格退回起点后取消选中，再点回来仍能走', () => {
    const { workbench, mapView } = stores()
    enterMovement(workbench)
    const unit = placeGround(
      workbench,
      groundRecord('soviet', (r) => r.id === 'su-infantry-ru-38-rifle-div'),
      START,
      'soviet',
      'ru38',
      'move',
    )
    const point = hexCanvasPoint(START)
    mapView.onHexClick(START, point, point, 1)
    const path = workbench.groupReachable.hexes.find((n) => n.path.length === 3)?.path
    if (!path) throw new Error('需要两步可达格')
    mapView.onHexClick(path[2]!, undefined, hexCanvasPoint(path[2]!), 1)
    expect(workbench.undoLastOperationNow()).toBe(true)
    expect(unit.hex).toEqual(path[1])
    expect(workbench.undoLastOperationNow()).toBe(true)
    expect(unit.hex).toEqual(START)
    mapView.onHexClick(START, point, point, 1)
    expect(workbench.movePick?.ids).toEqual([])
    expect(mapView.session?.title).toBe('移动准备 · 未选单位')
    expect(unit.movementEnded).toBe(false)
    expect(unit.mpSpent).toBe(0)
    mapView.onHexClick(START, point, point, 1)
    expect(workbench.movePick?.ids).toEqual([unit.instanceId])
    mapView.onHexClick(path[1]!, undefined, hexCanvasPoint(path[1]!), 1)
    expect(unit.hex).toEqual(path[1])
  })

  it('未结束直接撤到起点，可以改选远处的友军，再选回原单位', () => {
    const { workbench, mapView } = stores()
    enterMovement(workbench)
    const unit = placeInfantry(workbench)
    const far = { col: 36, row: 13 }
    const other = placeGround(
      workbench,
      groundRecord('soviet', (r) => r.isCombat === true),
      far,
      'soviet',
      'other',
    )
    stepOnce(workbench)
    expect(workbench.undoLastOperationNow()).toBe(true)
    mapView.onHexClick(far, undefined, hexCanvasPoint(far), 1)
    expect(workbench.movePick?.ids).toEqual([other.instanceId])
    mapView.onHexClick(START, undefined, hexCanvasPoint(START), 1)
    expect(workbench.movePick?.ids).toEqual([unit.instanceId])
    expect(unit.movementEnded).toBe(false)
    expect(unit.mpSpent).toBe(0)
  })

  it('结束移动收窗：位置 / MP 保持不动（收窗本身不回滚）', () => {
    const s = stores()
    enterMovement(s.workbench)
    const unit = placeInfantry(s.workbench)
    const here = stepOnce(s.workbench)
    const mpAfterStep = unit.mpSpent
    expect(mpAfterStep).toBeGreaterThan(0)

    s.workbench.finishMove()
    expect(unit.hex).toEqual(here)
    expect(unit.mpSpent).toBe(mpAfterStep)
    // 用户 2026-12-04：结束即收窗
    expect(s.mapView.session).toBeNull()
    expect(s.workbench.moveInteraction?.finished).toBe(true)
    expect(s.workbench.log[0]?.text).not.toContain('取消本次移动')
  })

  it('★ 未掷骰：结束之后「撤回上一步」仍可用，一击退回最后一步并离开结束态', () => {
    const s = stores()
    enterMovement(s.workbench)
    const unit = placeInfantry(s.workbench)
    const here = stepOnce(s.workbench)
    expect(here).not.toEqual(START)

    s.workbench.finishMove()
    expect(unit.movementEnded).toBe(true)
    expect(s.workbench.canUndoStep).toBe(true)
    expect(s.workbench.canUndoOperation).toBe(true)
    expect(s.workbench.undoBlockedReason).toBeNull()

    expect(s.workbench.undoLastOperationNow()).toBe(true)
    expect(unit.hex).toEqual(START)
    expect(unit.mpSpent).toBe(0)
    expect(unit.movementEnded).toBe(false)
    expect(s.workbench.moveInteraction?.finished).toBe(false)
    expect(s.workbench.moveInteraction?.steps).toHaveLength(0)
    // 只退了一笔：账上不再连着这笔移动
    expect(s.workbench.canUndoOperation).toBe(false)
  })

  it('★ 未掷骰：结束之后「放弃本次移动」仍可用（整次回起点）', () => {
    const s = stores()
    enterMovement(s.workbench)
    const unit = placeInfantry(s.workbench)
    const here = stepOnce(s.workbench)
    expect(here).not.toEqual(START)

    s.workbench.finishMove()
    expect(s.workbench.canAbortMove).toBe(true)
    expect(s.workbench.abortMoveNow()).toBe(true)
    expect(unit.hex).toEqual(START)
    expect(unit.mpSpent).toBe(0)
    expect(s.workbench.moveInteraction).toBeNull()
  })

  it('★ 掷骰封账之后：结束也撤回不了，强行调用不动盘面', () => {
    const s = stores()
    enterMovement(s.workbench)
    const unit = placeInfantry(s.workbench)
    const here = stepOnce(s.workbench)

    // 9.x 掷骰结算 ⇒ 封账
    s.workbench.sealUndoNow('本次移动已掷骰结算（9.x），不能再撤回')
    s.workbench.finishMove()
    expect(unit.movementEnded).toBe(true)
    expect(s.workbench.canUndoStep).toBe(false)
    expect(s.workbench.canUndoOperation).toBe(false)

    expect(s.workbench.undoLastOperationNow()).toBe(false)
    expect(unit.hex).toEqual(here)
    expect(s.workbench.moveInteraction?.finished).toBe(true)
    expect(s.workbench.log.some((line) => line.text.includes('已掷骰结算'))).toBe(true)
  })

  it.each(['结束移动', '点掉最后一枚'])(
    '运输点数：%s之后撤回装载，SP / MP 一并退回该步之后',
    (source) => {
      const s = stores()
      enterMovement(s.workbench)
      const point = placeTransport(s.workbench)
      const here = stepOnce(s.workbench)
      s.workbench.spDumps.push({ id: 'd1', hex: { ...here }, side: 'soviet', sp: 4, t: 0 })
      loadOne(s.workbench, point.instanceId)
      const mpAfterLoad = point.mpSpent
      expect(point.loadedSpT).toBe(4)

      if (source === '结束移动') s.workbench.finishMove()
      else expect(s.workbench.dropUnitFromMove(point.instanceId)).toBe(true)
      expect(point.hex).toEqual(here)
      expect(point.loadedSpT).toBe(4)
      // 收窗＝提交面：SP 已扣在车上（不因收窗而回滚）
      expect(s.workbench.spDumps.find((item) => item.id === 'd1')).toMatchObject({ sp: 3, t: 0 })

      // 栈顶是 13.2f 装卸：先退装载（SP 回空投堆、MP 回装载之前）
      expect(s.workbench.canUndoOperation).toBe(true)
      expect(s.workbench.undoLastOperationNow()).toBe(true)
      expect(point.loadedSpT).toBe(0)
      expect(point.mpSpent).toBeLessThan(mpAfterLoad)
      expect(point.movementEnded).toBe(false)
      expect(s.workbench.moveInteraction?.finished).toBe(false)
      expect(s.workbench.moveInteraction?.steps).toHaveLength(1)
      expect(s.workbench.spDumps.find((item) => item.id === 'd1')).toMatchObject({ sp: 4, t: 0 })

      // 再退一步才撤回移动
      expect(s.workbench.undoLastOperationNow()).toBe(true)
      expect(point.hex).toEqual(START)
      expect(point.mpSpent).toBe(0)
    },
  )
})
