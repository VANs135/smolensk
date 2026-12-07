import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import {
  unitChoices,
  useHotseatStore,
  useMapViewStore,
  useSetupStore,
  useWorkbenchStore,
} from '@/stores'

import { CORE_HEX, placeGround } from '../flows/sop-harness'
import type { Workbench } from '../flows/sop-harness'

/**
 * 2026-12-07（用户）：「合并 / 拆分」拆成**两个右键菜单项 + 两个窗口**，并且
 *   · 格内只有一枚运输点数、或格内是两种不同型号 ⇒ **不该出现合并入口**；
 *   · **单个运输点数上限 5 点**（合并合计超 5 不列、提交也拒）；
 *   · 拆分窗进来就预填各份规模；空输入点「拆分」要**在窗内**看到拒因（修前只写日志，观感"没反应"）。
 */
const newStores = () => {
  setActivePinia(createPinia())
  useSetupStore().finished = true
  const workbench = useWorkbenchStore()
  workbench.setActiveSide('axis')
  useHotseatStore().setViewerSide('axis')
  const mapView = useMapViewStore()
  workbench.setPhase('movement')
  const index = workbench.playerSegmentSteps.findIndex(
    (step) => step.id === 'movement.modeAndMovement',
  )
  expect(index, 'C 段没有 movement.modeAndMovement 环节').toBeGreaterThanOrEqual(0)
  expect(workbench.setSegmentStepIndex(index)).toBe(true)
  return { workbench, mapView }
}

function placeTransportPoint(
  workbench: Workbench,
  kind: 'truck' | 'wagon',
  size: number,
  id: string,
) {
  const record = unitChoices('axis').find(
    (item) =>
      item.noncombatDetails?.transport === size &&
      (item.noncombatDetails?.transportKind ?? null) === kind,
  )
  if (record === undefined) throw new Error(`单位库没有 ${kind} ${size} 运输点数算子`)
  return placeGround(workbench, record, CORE_HEX, 'axis', id)
}

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('13.2c：两个右键项（合并 / 拆分）', () => {
  it('★ 同格同型两枚 ⇒ 两项都在；只一枚 ⇒ 只有拆分', () => {
    const { workbench, mapView } = newStores()
    placeTransportPoint(workbench, 'truck', 3, 'tp-a')
    let keys = mapView.unitActionOptions('tp-a').map((item) => item.key)
    expect(keys).not.toContain('move.transportMerge')
    expect(keys).toContain('move.transportSplit')

    placeTransportPoint(workbench, 'truck', 2, 'tp-b')
    keys = mapView.unitActionOptions('tp-a').map((item) => item.key)
    expect(keys).toContain('move.transportMerge')
    expect(keys).toContain('move.transportSplit')
    // 两个菜单项各自对应一个窗（`only` 段名不同）
    const onlys = mapView.unitActionOptions('tp-a').map((item) => item.only)
    expect(onlys).toContain('transportMerge')
    expect(onlys).toContain('transportSplit')
  })

  it('★ 两种不同型号（卡车 + 马车）⇒ 同型各一枚 ⇒ 不出合并项', () => {
    const { workbench, mapView } = newStores()
    placeTransportPoint(workbench, 'truck', 3, 'tp-truck')
    placeTransportPoint(workbench, 'wagon', 3, 'tp-wagon')
    for (const id of ['tp-truck', 'tp-wagon']) {
      const keys = mapView.unitActionOptions(id).map((item) => item.key)
      expect(keys, `${id} 不该出合并`).not.toContain('move.transportMerge')
      expect(keys, `${id} 仍可拆分`).toContain('move.transportSplit')
    }
  })

  it('★ 单枚上限 5 点：两枚 4 点同型合起来 8 点 ⇒ 合并项根本不出现', () => {
    const { workbench, mapView } = newStores()
    placeTransportPoint(workbench, 'wagon', 4, 'tp-w1')
    placeTransportPoint(workbench, 'wagon', 4, 'tp-w2')
    const keys = mapView.unitActionOptions('tp-w1').map((item) => item.key)
    expect(keys).not.toContain('move.transportMerge')
  })
})

describe('13.2c：合并窗（上限 5 点）', () => {
  it('★ 2 + 3 ⇒ 合成为 5 点；3 + 3 直接被拒并在窗内留拒因', () => {
    const { workbench } = newStores()
    const two = placeTransportPoint(workbench, 'truck', 2, 'tp-2')
    const three = placeTransportPoint(workbench, 'truck', 3, 'tp-3')
    workbench.transportPointInputs = {
      ...workbench.transportPointInputs,
      mergeIds: [two.instanceId, three.instanceId],
    }
    expect(workbench.transportPointError).toBeNull()
    expect(workbench.mergeTransportPointsNow()).toBe(true)
    expect(workbench.transportPointsOfSide[0]!.noncombatTransport).toBe(5)

    // 3 + 3 = 6 > 5：换成另一对
    const a = placeTransportPoint(workbench, 'truck', 3, 'tp-3a')
    const b = placeTransportPoint(workbench, 'truck', 3, 'tp-3b')
    workbench.transportPointInputs = {
      ...workbench.transportPointInputs,
      mergeIds: [a.instanceId, b.instanceId],
    }
    expect(workbench.mergeTransportPointsNow()).toBe(false)
    expect(workbench.transportPointError).toContain('5')
    // 原算子一个不动
    expect(workbench.transportPointsOfSide.map((unit) => unit.noncombatTransport)).toEqual([
      5, 3, 3,
    ])
  })
})

describe('13.2c：拆分窗（预填 + 窗内拒因）', () => {
  it('★ 预填口径：3 点 ⇒ 「1 2」，5 点 ⇒ 「1 4」，1 点没有可拆的份', () => {
    const { workbench } = newStores()
    placeTransportPoint(workbench, 'truck', 3, 'tp-3')
    placeTransportPoint(workbench, 'truck', 5, 'tp-5')
    placeTransportPoint(workbench, 'truck', 1, 'tp-1')
    expect(workbench.transportSplitDefaultText('tp-3')).toBe('1 2')
    expect(workbench.transportSplitDefaultText('tp-5')).toBe('1 4')
    expect(workbench.transportSplitDefaultText('tp-1')).toBe('')
    expect(workbench.transportSplitDefaultText(null)).toBe('')
  })

  it('★ 空输入点「拆分」⇒ 返回 false 且**窗内有拒因**（修前只写日志，观感"没反应"）', () => {
    const { workbench } = newStores()
    placeTransportPoint(workbench, 'truck', 3, 'tp-3')
    workbench.transportPointInputs = {
      ...workbench.transportPointInputs,
      splitId: 'tp-3',
      splitSizesText: '',
    }
    expect(workbench.splitTransportPointNow()).toBe(false)
    expect(workbench.transportPointError).not.toBeNull()
    expect(workbench.transportPointError).toContain('13.2c')
    // 原算子还在
    expect(workbench.transportPointsOfSide).toHaveLength(1)
  })

  it('★ 按预填的「1 2」直接拆 ⇒ 得到两枚（1 点 + 2 点）', () => {
    const { workbench } = newStores()
    placeTransportPoint(workbench, 'truck', 3, 'tp-3')
    workbench.transportPointInputs = {
      ...workbench.transportPointInputs,
      splitId: 'tp-3',
      splitSizesText: workbench.transportSplitDefaultText('tp-3'),
    }
    expect(workbench.splitTransportPointNow()).toBe(true)
    expect(
      workbench.transportPointsOfSide
        .map((unit) => unit.noncombatTransport)
        .sort((left, right) => left - right),
    ).toEqual([1, 2])
  })

  it('★ 单份超上限（输入「6」之类）⇒ 拒，且拒因点明上限 5 点', () => {
    const { workbench } = newStores()
    placeTransportPoint(workbench, 'truck', 5, 'tp-5')
    workbench.transportPointInputs = {
      ...workbench.transportPointInputs,
      splitId: 'tp-5',
      splitSizesText: '6 1',
    }
    expect(workbench.splitTransportPointNow()).toBe(false)
    expect(workbench.transportPointError).toContain('5')
  })
})

describe('13.2c：合并窗候选（2026-12-07 review 回归）', () => {
  it('★ 同面额两枚（并成一组 ×2）⇒ 仍列这一条，不是空窗', () => {
    const { workbench } = newStores()
    const a = placeTransportPoint(workbench, 'truck', 2, 'tp-a')
    placeTransportPoint(workbench, 'truck', 2, 'tp-b')
    // 右键进来预选点中的那一枚（与 SupplyPanel 的 watch 同口径）
    workbench.transportPointInputs = { ...workbench.transportPointInputs, mergeIds: [a.instanceId] }
    const candidates = workbench.transportMergeCandidatesFor(a.instanceId)
    expect(candidates).toHaveLength(1)
    expect(candidates[0]!.ids).toEqual(['tp-a', 'tp-b'])
    expect(candidates[0]!.points).toBe(4)
  })

  it('★ 单枚 ⇒ 候选为空', () => {
    const { workbench } = newStores()
    const one = placeTransportPoint(workbench, 'truck', 3, 'tp-one')
    workbench.transportPointInputs = {
      ...workbench.transportPointInputs,
      mergeIds: [one.instanceId],
    }
    expect(workbench.transportMergeCandidatesFor(one.instanceId)).toEqual([])
  })

  it('★ 两种型号各一枚 ⇒ 候选为空', () => {
    const { workbench } = newStores()
    const truck = placeTransportPoint(workbench, 'truck', 3, 'tp-truck')
    placeTransportPoint(workbench, 'wagon', 3, 'tp-wagon')
    workbench.transportPointInputs = {
      ...workbench.transportPointInputs,
      mergeIds: [truck.instanceId],
    }
    expect(workbench.transportMergeCandidatesFor(truck.instanceId)).toEqual([])
  })

  it('★ 两枚 4 点 ⇒ 合计 8 超上限，候选为空（菜单本身也不出）', () => {
    const { workbench } = newStores()
    const a = placeTransportPoint(workbench, 'wagon', 4, 'tp-w1')
    placeTransportPoint(workbench, 'wagon', 4, 'tp-w2')
    workbench.transportPointInputs = { ...workbench.transportPointInputs, mergeIds: [a.instanceId] }
    expect(workbench.transportMergeCandidatesFor(a.instanceId)).toEqual([])
  })

  it('★ 2 + 3：选 2 时 3 点那组可并（正好 5），选 3 时 2 点那组可并；2 + 4 则 4 点组不列', () => {
    const { workbench } = newStores()
    const two = placeTransportPoint(workbench, 'truck', 2, 'tp-2')
    const three = placeTransportPoint(workbench, 'truck', 3, 'tp-3')
    workbench.transportPointInputs = {
      ...workbench.transportPointInputs,
      mergeIds: [two.instanceId],
    }
    expect(
      workbench.transportMergeCandidatesFor(two.instanceId).map((group) => group.points),
    ).toEqual([2, 3])

    workbench.transportPointInputs = {
      ...workbench.transportPointInputs,
      mergeIds: [three.instanceId],
    }
    expect(
      workbench.transportMergeCandidatesFor(three.instanceId).map((group) => group.points),
    ).toEqual([2, 3])

    const four = placeTransportPoint(workbench, 'truck', 4, 'tp-4')
    workbench.transportPointInputs = {
      ...workbench.transportPointInputs,
      mergeIds: [two.instanceId],
    }
    const points = workbench
      .transportMergeCandidatesFor(two.instanceId)
      .map((group) => group.points)
    expect(points).toContain(2)
    expect(points).toContain(3)
    // 2 + 4 = 6 > 5 ⇒ 4 点那组不列（它仍在同格同型候选里，但这一组不给选）
    expect(points).not.toContain(4)
    expect(four.instanceId).toBe('tp-4')
  })
})
