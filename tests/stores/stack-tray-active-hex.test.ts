import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it } from 'vitest'

import type { HexRef } from '@/data'
import { hexCanvasPoint } from '@/render/map-layout'
import {
  toConsoleUnit,
  unitChoices,
  useHotseatStore,
  useMapViewStore,
  useSetupStore,
  useWorkbenchStore,
} from '@/stores'

/**
 * 2026-12-07（用户实测）：**点格内任意一枚、点格内空白，都要出下方堆叠栏**
 *
 * 修前栏的锚点只有 `expandedStack?.hex ?? popup?.hex`：
 *   · 点中某一枚（`handleStackClick` 的点枚分支只 `selectForMove`）从不建锚；
 *   · 会话一起来 `closePopup()` 就把 `expandedStack` 清掉；
 *   ⇒ 栏整条不渲染，看起来"点了没反应"，只有右键开窗才有。
 * 修法：栏改读独立锚点 `activeHex`（点枚 / 摊开 / 开窗 / 单枚设施捷径都写它）。
 */
const START: HexRef = { col: 36, row: 13 }
const EMPTY: HexRef = { col: 35, row: 12 }

const legRecord = (side: 'axis' | 'soviet') => {
  const found = unitChoices(side).find(
    (record) =>
      record.isCombat === true &&
      record.classes?.movementClass === 'leg' &&
      (record.factors?.combat?.ma ?? 0) >= 2,
  )
  if (found === undefined) throw new Error(`${side} 单位库中没有徒步战斗单位`)
  return found
}

const newStores = () => {
  setActivePinia(createPinia())
  useSetupStore().finished = true
  const workbench = useWorkbenchStore()
  workbench.setActiveSide('axis')
  useHotseatStore().setViewerSide('axis')
  const mapView = useMapViewStore()
  workbench.setPhase('movement')
  return { workbench, mapView }
}

function place(store: ReturnType<typeof useWorkbenchStore>, hex: HexRef, instanceId: string) {
  const unit = toConsoleUnit({
    record: legRecord('axis'),
    instanceId,
    hex,
    side: 'axis',
  })
  store.units.push(unit)
  return unit
}

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('堆叠栏：点枚 / 点空白都出栏（2026-12-07）', () => {
  it('★ 点格内某一枚 ⇒ 栏里有这一格的全部算子（修前 tray 为空）', () => {
    const { workbench, mapView } = newStores()
    const a = place(workbench, START, 'a1')
    const b = place(workbench, START, 'a2')

    const world = hexCanvasPoint(START)
    mapView.onHexClick(START, { x: 400, y: 300 }, world, 1)

    expect(mapView.activeHex).toEqual(START)
    expect(mapView.stackTrayTokens.map((token) => token.id).sort()).toEqual(
      [a.instanceId, b.instanceId].sort(),
    )
    // 这一击确实是"点中某一枚"那条路（移动会话起来了），不是摊开
    expect(mapView.session?.kind).toBe('move')
  })

  it('★ 会话起来（closePopup 触发）后栏仍在——锚点不再依赖小窗/摊开态', () => {
    const { workbench, mapView } = newStores()
    place(workbench, START, 'a1')
    mapView.onHexClick(START, { x: 400, y: 300 }, hexCanvasPoint(START), 1)
    expect(mapView.session?.kind).toBe('move')
    expect(mapView.expandedStack).toBeNull()
    expect(mapView.stackTrayTokens).toHaveLength(1)
  })

  it('★ 点格内空白（未命中任何算子）⇒ 摊开整格，栏同样出现', () => {
    const { workbench, mapView } = newStores()
    place(workbench, START, 'a1')
    place(workbench, START, 'a2')
    mapView.onHexClick(START, { x: 400, y: 300 }, { x: 0, y: 0 }, 1)
    expect(mapView.activeHex).toEqual(START)
    expect(mapView.stackTrayTokens.length).toBeGreaterThan(0)
  })

  it('★ 点没有算子的格 ⇒ 栏清空（不残留上一格的名单）', () => {
    const { workbench, mapView } = newStores()
    place(workbench, START, 'a1')
    mapView.activeHex = START
    expect(mapView.stackTrayTokens).toHaveLength(1)

    // 空格一击：没有可见算子 ⇒ 锚点清空（这一击本身不开会话，不触发移动）
    mapView.onHexClick(EMPTY, { x: 400, y: 300 }, { x: 0, y: 0 }, 1)
    expect(mapView.activeHex).toBeNull()
    expect(mapView.stackTrayTokens).toEqual([])
  })

  it('★ 栏里点一枚时锚点取 `activeHex`（没有摊开/小窗也能找到那一格）', () => {
    const { workbench, mapView } = newStores()
    const a = place(workbench, START, 'a1')
    place(workbench, START, 'a2')
    // 只有独立锚点：既没摊开、也没小窗（正是"点中某一枚之后"的真实状态）
    mapView.activeHex = START
    expect(mapView.expandedStack).toBeNull()
    expect(mapView.selectStackChip(a.instanceId)).toBe(true)
  })

  it('★ 2026-12-08：移动收束后点**新**格，第一击就出那一格的栏（不再被惰性收尾吞掉）', () => {
    const { workbench, mapView } = newStores()
    const a = place(workbench, START, 'a1')
    // 隔壁一格站着另一枚（本回合还没动过）
    const next: HexRef = { col: START.col + 1, row: START.row }
    const c = place(workbench, next, 'c1')

    mapView.onHexClick(START, { x: 400, y: 300 }, hexCanvasPoint(START), 1)
    expect(mapView.session?.kind).toBe('move')
    expect(workbench.confirmMovePick()).toBe(true)
    workbench.clickHex(next)
    expect(a.hex).toEqual(next)

    workbench.finishMove()
    expect(workbench.moveInteraction?.finished).toBe(true)
    expect(mapView.activeHex).toBeNull()

    /*
     * 用户 2026-12-07 PvE 实测缺陷②③：
     * 修前 `moveInteraction` 以 `finished:true` 留在 store ⇒ `isIdleForStack()` 判成"有交互"，
     * 这一击走 `clickHex` 的惰性收尾（只清会话），`activeHex` 不动 ⇒ 栏不出；
     * 只能长按某一枚（借小窗锚点）才补回来，还要再点栏内算子才留住。
     * 现在：入口先收掉已结束的交互，同一击继续按闲置态分派。
     */
    mapView.onHexClick(next, { x: 400, y: 300 }, hexCanvasPoint(next), 1)
    expect(mapView.activeHex).toEqual(next)
    expect(mapView.stackTrayTokens.length).toBeGreaterThan(0)
    // 这一格此时只剩 c1 还能开拔（a1 本回合已停下）
    expect(mapView.stackTrayTokens.map((token) => token.id)).toContain(c.instanceId)
  })

  it('★ 初设收尾（`setup.finished`）⇒ 锚点清空，开局首屏不挂初设期点过的格', async () => {
    setActivePinia(createPinia())
    useSetupStore().finished = false
    const workbench = useWorkbenchStore()
    workbench.setActiveSide('axis')
    useHotseatStore().setViewerSide('axis')
    const mapView = useMapViewStore()
    workbench.setPhase('movement')
    place(workbench, START, 'a1')
    mapView.onHexClick(START, { x: 400, y: 300 }, hexCanvasPoint(START), 1)
    expect(mapView.activeHex).toEqual(START)
    expect(mapView.stackTrayTokens).toHaveLength(1)

    useSetupStore().finished = true
    await nextTick()
    expect(mapView.activeHex).toBeNull()
    expect(mapView.stackTrayTokens).toEqual([])
  })
})
