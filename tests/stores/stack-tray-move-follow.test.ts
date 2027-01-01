import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import type { HexRef } from '@/data'
import { areAdjacent } from '@/engine/hex-geometry'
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
 * 2026-12-05（用户）：「选中堆叠移动时下方堆叠栏就该是**那一堆**的单位；玩家取消选中就停下」
 *
 * 钉三件事：
 *   ① 移动交互在跑时，堆叠栏列的是本次移动的单位（不是起始格里"所有算子"）；
 *   ② 走了一步之后，栏仍跟着这一堆（列的是它**此刻**所在格里的那几枚）；
 *   ③ 栏里点掉一枚＝就地放下（6.1f），点掉最后一枚＝本次移动收束；
 *   ④ 待开拔清单被点空 ⇒ 移动会话收起（不开拔）。
 */

const START: HexRef = { col: 36, row: 13 }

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

function place(
  store: ReturnType<typeof useWorkbenchStore>,
  record: ReturnType<typeof unitChoices>[number],
  hex: HexRef,
  side: 'axis' | 'soviet',
  instanceId: string,
) {
  const unit = toConsoleUnit({ record, instanceId, hex, side })
  store.units.push(unit)
  return unit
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

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('堆叠栏跟随移动中的这一堆', () => {
  it('剧本 1：右键 Lepel 可选 3 点马车，进友军格后能点底栏停车', () => {
    const setup = useSetupStore()
    const w = useWorkbenchStore()
    const map = useMapViewStore()
    useHotseatStore().setMode('solo')
    expect(setup.enterSetup('1')).toBe(true)
    useHotseatStore().setViewerSide('axis')
    const lepel = { col: 5, row: 27 }
    const wagon = w.units.find(
      (u) => u.hex.col === 5 && u.hex.row === 27 && u.noncombatTransportKind === 'wagon',
    )!
    expect(wagon?.noncombatTransport).toBe(3)
    const point = hexCanvasPoint(lepel)
    map.onHexContext(lepel, point, point, 1)
    expect(map.stackTrayTokens.map((t) => t.id)).toContain(wagon.instanceId)
    expect(setup.presetSelfSetupNow().remaining).toBe(0)
    expect(setup.startGameNow()).toBe(true)
    useHotseatStore().setViewerSide('axis')
    w.setActiveSide('axis')
    w.setPhase('movement')
    w.setSegmentStepIndex(
      w.playerSegmentSteps.findIndex((s) => s.id === 'movement.modeAndMovement'),
    )
    map.onHexContext(lepel, point, point, 1)
    expect(map.stackTraySelectableIds).toContain(wagon.instanceId)
    expect(map.stackTrayTokens.some((t) => t.combat)).toBe(true)
    expect(map.stackTrayTokens.some((t) => t.noncombatKind === 'sp')).toBe(false)
    expect(map.selectStackChip(wagon.instanceId)).toBe(true)
    expect(w.movePick?.ids).toEqual([wagon.instanceId])
    const dest = w.groupReachable.hexes.find((n) => n.path.length === 2)?.hex
    if (!dest) throw new Error('Lepel 马车没有相邻可达格')
    const staying = place(w, legRecord('axis'), dest, 'axis', 'already-here')
    map.onHexClick(dest, undefined, hexCanvasPoint(dest), 1)
    expect(wagon.hex).toEqual(dest)
    expect(map.stackTrayTokens.map((t) => t.id)).toEqual([wagon.instanceId])
    expect(map.selectStackChip(wagon.instanceId)).toBe(true)
    expect(wagon.movementEnded).toBe(true)
    expect(staying.movementEnded).toBe(false)
    expect(w.moveInteraction?.finished).toBe(true)
    map.onHexContext(dest, hexCanvasPoint(dest), point, 1)
    expect(map.stackTrayTokens.map((t) => t.id)).toEqual(
      expect.arrayContaining([wagon.instanceId, staying.instanceId]),
    )
  })

  it.each(['wagon', 'truck'])('非编队运输点 %s 在混合堆叠里可选，默认不随战斗单位移动', (kind) => {
    const { workbench: w, mapView: map } = newStores()
    const transport = unitChoices('axis').find((r) => r.id === `ax-transport-${kind}-1`)!
    place(w, legRecord('axis'), START, 'axis', 'inf')
    place(w, transport, START, 'axis', 'tp')
    map.openPopup(START, 0, 0)
    expect(map.popupContent?.selectableIds).toContain('tp')
    map.expandStackAt(START)
    expect(w.movePick?.ids).toEqual(['inf'])
    expect(map.selectStackChip('tp')).toBe(true)
    expect(w.movePick?.ids).toContain('tp')
  })

  it('★ 开拔后栏里就是这一堆（不是整格全部），走一步后仍跟着它', () => {
    const { workbench, mapView } = newStores()
    // 一格两枚可开拔的战斗单位（同格会一起摊开）
    const a = place(workbench, legRecord('axis'), START, 'axis', 'a1')
    const b = place(workbench, legRecord('axis'), START, 'axis', 'a2')
    workbench.setStackSelect(true)
    mapView.onHexClick(START, { x: 400, y: 300 })
    expect(workbench.confirmMovePick()).toBe(true)
    workbench.setStackSelect(false)

    const ids = mapView.stackTrayTokens.map((token) => token.id).sort()
    expect(ids).toEqual([a.instanceId, b.instanceId].sort())

    const step = workbench.groupReachable.hexes.find((node) => areAdjacent(START, node.hex))?.hex
    if (step === undefined) throw new Error('起点没有相邻的可到达格')
    workbench.clickHex(step)

    const after = mapView.stackTrayTokens.map((token) => token.id).sort()
    expect(after).toEqual([a.instanceId, b.instanceId].sort())
    // 栏里的令牌必须是"此刻"的格（起始格已经空了）
    for (const token of mapView.stackTrayTokens) {
      expect(token.hex.col === step.col && token.hex.row === step.row).toBe(true)
    }
  })

  it('★ 栏里点掉一枚＝就地放下（6.1f）；点掉最后一枚＝本次移动收束', () => {
    const { workbench, mapView } = newStores()
    const a = place(workbench, legRecord('axis'), START, 'axis', 'a1')
    const b = place(workbench, legRecord('axis'), START, 'axis', 'a2')
    workbench.setStackSelect(true)
    mapView.onHexClick(START, { x: 400, y: 300 })
    expect(workbench.confirmMovePick()).toBe(true)
    workbench.setStackSelect(false)

    expect(mapView.selectStackChip(a.instanceId)).toBe(true)
    expect(a.movementEnded).toBe(true)
    expect(workbench.moveInteraction?.finished).toBe(false)
    expect(mapView.stackTrayTokens.map((token) => token.id)).toEqual([b.instanceId])

    expect(mapView.selectStackChip(b.instanceId)).toBe(true)
    expect(workbench.moveInteraction?.finished).toBe(true)
    // 结束即收窗（不留「移动工具就绪」），栏也一并收起
    expect(mapView.session).toBeNull()
    expect(mapView.stackTrayMovingIds).toEqual([])
    expect(mapView.stackTrayTokens).toEqual([])
  })

  it('★ 待开拔清单被点空 ⇒ 只清名单、作业还在；点回即恢复（2026-12-06）', () => {
    const { workbench, mapView } = newStores()
    const a = place(workbench, legRecord('axis'), START, 'axis', 'a1')
    mapView.onHexClick(START, { x: 400, y: 300 })
    expect(mapView.session?.kind).toBe('move')
    expect(workbench.movePick?.ids).toEqual([a.instanceId])

    /*
     * 点空：名单空、**作业与锚点格都还在**、会话仍在（标题转「未选单位」）、可落点撤掉。
     * 修前这里 `cancelMovePick()` 把作业整个毁掉 ⇒ 后续点回来只剩"图标亮、不能走"。
     */
    expect(mapView.selectStackChip(a.instanceId)).toBe(true)
    expect(workbench.movePick?.ids).toEqual([])
    expect(workbench.movePick?.hex).toEqual(START)
    expect(workbench.moveInteraction).toBeNull()
    expect(mapView.session?.kind).toBe('move')
    expect(mapView.session?.title).toBe('移动准备 · 未选单位')
    expect(workbench.groupReachable.hexes).toEqual([])

    // 点回：名单恢复、可落点回来、仍是同一份作业（同一格）
    expect(mapView.selectStackChip(a.instanceId)).toBe(true)
    expect(workbench.movePick?.ids).toEqual([a.instanceId])
    expect(workbench.movePick?.hex).toEqual(START)
    expect(mapView.session?.title).toBe('移动准备 · 1 枚')
    expect(workbench.groupReachable.hexes.length).toBeGreaterThan(0)

    // 而且真的能走：点相邻可到达格即开拔
    const step = workbench.groupReachable.hexes.find((node) => areAdjacent(START, node.hex))?.hex
    if (step === undefined) throw new Error('起点没有相邻的可到达格')
    workbench.clickHex(step)
    expect(workbench.moveInteraction).not.toBeNull()
    expect(a.hex).toEqual(step)
  })

  it('★ 2026-12-08：收束 ⇒ 栏自动收起；点它停下的那一格 ⇒ 栏重新出来', () => {
    const { workbench, mapView } = newStores()
    const a = place(workbench, legRecord('axis'), START, 'axis', 'a1')
    workbench.setStackSelect(true)
    mapView.onHexClick(START, { x: 400, y: 300 })
    expect(workbench.confirmMovePick()).toBe(true)
    workbench.setStackSelect(false)

    const step = workbench.groupReachable.hexes.find((node) => areAdjacent(START, node.hex))?.hex
    if (step === undefined) throw new Error('起点没有相邻的可到达格')
    workbench.clickHex(step)
    expect(a.hex).toEqual(step)

    // 开拔前点过别的空格，展开锚点还停在起始格（此时已空）
    mapView.expandedStack = { hex: START, page: 0 }

    expect(mapView.selectStackChip(a.instanceId)).toBe(true)
    expect(workbench.moveInteraction?.finished).toBe(true)
    /*
     * 用户 2026-12-07 PvE 实测缺陷①：单位行动完 ⇒ 栏必须自动收起。
     * 修前这里反把锚点挪到最终格，栏继续挂在屏上，下一击点新格又被 finished 交互吞掉。
     */
    expect(mapView.activeHex).toBeNull()
    expect(mapView.stackTrayTokens).toEqual([])

    // 想再看这一堆：点它停下的那一格即可（同一击走常规摊开，栏跟着新格）
    mapView.onHexClick(step, { x: 400, y: 300 }, { x: 0, y: 0 }, 1)
    expect(mapView.activeHex).toEqual(step)
    expect(mapView.stackTrayTokens.map((token) => token.id)).toEqual([a.instanceId])
  })

  it('★ 作业被 × / Esc 显式关掉后，点回该枚 ⇒ 就地重建，不落进死路', () => {
    const { workbench, mapView } = newStores()
    const a = place(workbench, legRecord('axis'), START, 'axis', 'a1')
    mapView.onHexClick(START, { x: 400, y: 300 })
    expect(mapView.session?.kind).toBe('move')

    // × 是显式销毁（唯一该销毁的入口）
    expect(mapView.cancelSession()).toBe(true)
    expect(workbench.movePick).toBeNull()
    expect(mapView.session).toBeNull()

    // 但栏里还列着这一枚：点回来要把作业立起来，而不是只亮个图标
    expect(mapView.selectStackChip(a.instanceId)).toBe(true)
    expect(workbench.movePick?.ids).toEqual([a.instanceId])
    expect(workbench.movePick?.hex).toEqual(START)
    expect(mapView.session?.kind).toBe('move')
    expect(workbench.groupReachable.hexes.length).toBeGreaterThan(0)
  })
})
