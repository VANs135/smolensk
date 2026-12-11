import { readFileSync } from 'node:fs'

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { mapLayers } from '@/data'
import type { HexRef } from '@/data'
import { HEX_DIRECTIONS, isOnMap, neighbor } from '@/engine/hex-geometry'
import {
  aircraftChoices,
  toConsoleAirUnit,
  useHotseatStore,
  useMapViewStore,
  useSetupStore,
  useWorkbenchStore,
} from '@/stores'

/**
 * 13.9-4 飞机合并的**界面入口**（用户 2026-12-11）
 *
 * 用户口径：「规则没禁止飞机合并的话就可以，那么入口一样是在规则规定的时机，
 * 选两个同型号受损的飞机，右键合并」。
 *
 * 修前的事实：`consolidateAircraftNow` / `planConsolidation` 都在，但菜单项凑不出来 ——
 * `showCounterContext` 的 `own` 只从 `ownCounterAt`（＝`units`，地面算子）取，飞机不在内；
 * 且点飞机只把选择集覆盖成 `[id]`，两枚永远凑不齐。
 *
 * 本文件验：任何阶段（13.9-4 不限阶段）两架同型减损飞机同格 ⇒ 右键菜单出「整编（13.9）」
 * 且能并掉；不同型 / 未减损 / 状态不同 / 跨格 ⇒ 项不出现。
 */

const CORE_HEX: HexRef = (() => {
  const found = mapLayers.hexes.find((hex) => {
    const ref = { col: hex.col, row: hex.row }
    return HEX_DIRECTIONS.every((direction) => {
      const candidate = neighbor(ref, direction)
      return (
        isOnMap(candidate) &&
        mapLayers.hexes.some((item) => item.col === candidate.col && item.row === candidate.row)
      )
    })
  })
  if (found === undefined) throw new Error('地图上找不到六邻皆图内的格')
  return { col: found.col, row: found.row }
})()

const OTHER_HEX: HexRef = { col: CORE_HEX.col + 1, row: CORE_HEX.row }

function aircraftRecord(side: 'axis' | 'soviet', type: 'F' | 'T') {
  const found = aircraftChoices(side).find((record) => record.aircraftType === type)
  if (found === undefined) throw new Error(`${side} 飞机库中没有 ${type} 型`)
  return found
}

function setupStores(side: 'axis' | 'soviet' = 'soviet') {
  setActivePinia(createPinia())
  useSetupStore().finished = true
  const workbench = useWorkbenchStore()
  workbench.setActiveSide(side)
  useHotseatStore().setViewerSide(side)
  return { workbench, mapView: useMapViewStore() }
}

/** 两架同型飞机（默认两架都减损 1 步、同为非激活） */
function placePair(
  store: ReturnType<typeof setupStores>['workbench'],
  options: {
    aHex?: HexRef
    bHex?: HexRef
    aStatus?: 'active' | 'inactive'
    bStatus?: 'active' | 'inactive'
    bType?: 'F' | 'T'
    bReduced?: boolean
  } = {},
) {
  const side = 'soviet' as const
  const record = aircraftRecord(side, 'F')
  const keep = toConsoleAirUnit({
    aircraft: record,
    instanceId: 'air-a',
    hex: options.aHex ?? CORE_HEX,
    side,
    airStatus: options.aStatus ?? 'inactive',
  })
  const remove = toConsoleAirUnit({
    aircraft: aircraftRecord(side, options.bType ?? 'F'),
    instanceId: 'air-b',
    hex: options.bHex ?? CORE_HEX,
    side,
    airStatus: options.bStatus ?? 'inactive',
  })
  store.airUnits.push(keep, remove)
  keep.steps = 1
  remove.steps = options.bReduced === false ? 2 : 1
  return { keep, remove }
}

/** 右键该格空白（world 给到格外的远处，避免命中算子图） */
function contextKeys(store: ReturnType<typeof setupStores>) {
  store.mapView.onHexContext(CORE_HEX, { x: 99999, y: 99999 }, { x: 10, y: 10 }, 1)
  return store.mapView.contextOptions.flatMap((option) => option.actions.map((a) => a.key))
}

describe('13.9-4 飞机合并：选两架同型减损飞机 → 右键「整编（13.9）」', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('★ 非增援阶段（移动阶段）也出项：13.9-4 不受「本方增援阶段」限制', () => {
    const store = setupStores()
    // 故意不进 B 段：证明放行不是段闸门漏判
    expect(store.workbench.phase).not.toBe('reinforcement')
    placePair(store.workbench)

    expect(store.workbench.canConsolidateSelectionNow(['air-a', 'air-b'])).toBe(true)
    expect(contextKeys(store)).toContain('rein.consolidate.selection')
  })

  it('★ 点菜单项即并：军力相加、被并掉的算子下盘', () => {
    const store = setupStores()
    const { keep } = placePair(store.workbench)
    expect(store.workbench.consolidateSelectionNow(['air-a', 'air-b'])).toBe(true)
    expect(store.workbench.airUnits.length).toBe(1)
    expect(keep.steps).toBe(2)
    expect(store.workbench.lastConsolidation?.rule).toBe('13.9')
  })

  it('★ 不同型号 ⇒ 不出现', () => {
    const store = setupStores()
    placePair(store.workbench, { bType: 'T' })
    expect(store.workbench.canConsolidateSelectionNow(['air-a', 'air-b'])).toBe(false)
    expect(contextKeys(store)).not.toContain('rein.consolidate.selection')
  })

  it('★ 有一架未减损 ⇒ 不出现', () => {
    const store = setupStores()
    placePair(store.workbench, { bReduced: false })
    expect(store.workbench.canConsolidateSelectionNow(['air-a', 'air-b'])).toBe(false)
    expect(contextKeys(store)).not.toContain('rein.consolidate.selection')
  })

  it('★ 状态不同（激活 / 非激活）⇒ 不出现', () => {
    const store = setupStores()
    placePair(store.workbench, { aStatus: 'active' })
    expect(store.workbench.canConsolidateSelectionNow(['air-a', 'air-b'])).toBe(false)
    expect(contextKeys(store)).not.toContain('rein.consolidate.selection')
  })

  it('★ 跨格 ⇒ 不出现', () => {
    const store = setupStores()
    placePair(store.workbench, { bHex: OTHER_HEX })
    expect(store.workbench.canConsolidateSelectionNow(['air-a', 'air-b'])).toBe(false)
  })

  it('★ 单架 ⇒ 不出现（合并至少要两架）', () => {
    const store = setupStores()
    placePair(store.workbench)
    expect(store.workbench.canConsolidateSelectionNow(['air-a'])).toBe(false)
  })

  it('源码守卫：飞机进选择集 / 进组菜单判据 / 右键命中其中一架也走共用菜单', () => {
    const source = readFileSync('src/stores/map-view.ts', 'utf8')
    // ① 闲置态点飞机 = 在同一份选择集里切换（不再覆盖成单枚）
    expect(source).toContain('if (isIdleForStack() && token.air === true)')
    expect(source).toContain('? toggleSelection(stackSelection.value, token.id)')
    // ② 组菜单的 own 名单包含本方飞机令牌
    expect(source).toContain('workbench.airUnits.some(')
    // ③ 显式选中一对时，右键落在其中一架上也出共用菜单
    expect(source).toContain('const pairSelected =')
    expect(source).toContain('!pairSelected &&')
    // ④ 合并后把已下盘的 id 从选择集剔掉
    expect(source).toContain('stackSelection.value.filter((id) => alive.has(id))')
  })
})
