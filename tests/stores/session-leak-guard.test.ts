import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'

import type { HexRef, Side } from '@/data'
import { mapLayers } from '@/data'
import { HEX_DIRECTIONS, isOnMap, neighbor } from '@/engine/hex-geometry'
import {
  aircraftChoices,
  toConsoleAirUnit,
  toConsoleUnit,
  unitChoices,
  useMapViewStore,
  useSetupStore,
  useWorkbenchStore,
  type ConsoleUnit,
} from '@/stores'

import { CORE_HEX } from '../flows/sop-harness'

/**
 * UI 会话泄露回归（2026-12-04）
 *
 * 用户口径：某项动作收束后再点格子 / 点别的东西，不应再冒出**已经结束**的旧窗口，
 * 也不应从更高优先级的会话回落成动作开始前那张旧面板。
 *
 * 本文件只钉两条由现有契约直接决定的行为：
 *   ① 补给检查（12.6 → 12.3 → 12.6c/d）完成后，`finished` 的补给态不再占着会话框
 *      （方案 §4.3：动作类流程一结束即自动消失；与战斗 / 移动同一口径）。
 *   ② 空军引导窗被 `clearAir` 收掉（放弃任务 / 换阶段）后，不能因残留的 `airEntryTarget`
 *      把同一条空军任务窗复活，也不能回落到动作开始前打开的旧基地窗。
 */

const newStores = () => {
  setActivePinia(createPinia())
  const setup = useSetupStore()
  setup.finished = true
  const workbench = useWorkbenchStore()
  workbench.setPhase('movement')
  const stepIndex = workbench.playerSegmentSteps.findIndex(
    (step) => step.id === 'movement.modeAndMovement',
  )
  if (stepIndex >= 0) workbench.setSegmentStepIndex(stepIndex)
  const mapView = useMapViewStore()
  return { workbench, mapView }
}

function place(
  store: ReturnType<typeof newStores>['workbench'],
  record: ReturnType<typeof unitChoices>[number],
  hex: HexRef,
  side: Side,
  instanceId: string,
): ConsoleUnit {
  const unit = toConsoleUnit({ record, instanceId, hex, side })
  store.units.push(unit)
  return unit
}

const label = (hex: HexRef): string => `${hex.col}.${hex.row}`

describe('UI 会话泄露：收束后不再复活旧窗口', () => {
  it('★ 空军工具不默认常开：只在任务进行中开，放弃 / 换环节即收，巡逻区随之消失', () => {
    const { workbench, mapView } = newStores()
    const baseRecord = unitChoices('axis').find((record) => record.noncombatKind === 'air_base')
    const fighter = aircraftChoices('axis').find((record) => record.aircraftType === 'F')
    expect(baseRecord, '轴方单位库应有空军基地').toBeDefined()
    expect(fighter, '轴方飞机库应有战斗机').toBeDefined()
    place(workbench, baseRecord!, CORE_HEX, 'axis', 'base-1')
    workbench.airUnits.push(
      toConsoleAirUnit({
        aircraft: fighter!,
        instanceId: 'fighter-1',
        hex: CORE_HEX,
        side: 'axis',
        airStatus: 'active',
      }),
    )

    // 开局 / 平时：工具关着，巡逻区覆盖层不铺
    expect(workbench.airActive).toBe(false)
    expect(mapView.overlay.patrolZone).toBeNull()

    // 发起一趟任务才开工具，巡逻区此时才可见
    workbench.setAirActive(true)
    expect(workbench.airActive).toBe(true)
    expect(mapView.overlay.patrolZone).not.toBeNull()

    // 放弃任务 ⇒ 工具与巡逻区一起收，不留常驻覆盖层
    workbench.cancelAir()
    expect(workbench.airActive).toBe(false)
    expect(mapView.overlay.patrolZone).toBeNull()

    // 换环节也不会把上一趟的工具态带过去
    workbench.setAirActive(true)
    workbench.setPhase('supply')
    expect(workbench.airActive).toBe(false)
    expect(mapView.overlay.patrolZone).toBeNull()
  })

  it('★ 补给检查完成后会话即收束，不再挂 finished 的补给窗', () => {
    const { workbench, mapView } = newStores()
    workbench.setSupplyActive(true)
    const combat = unitChoices('axis').find(
      (record) => record.isCombat === true && (record.reSize ?? 0) > 0,
    )
    expect(combat, '轴方单位库应有带规模的战斗单位').toBeDefined()
    const unit = place(workbench, combat!, CORE_HEX, 'axis', 'u1')
    // 12.1b：同格有 SP 即补给站；12.6a①：同格声明补给源 ⇒ trace 分支
    workbench.spDumpDraft = { hexText: label(CORE_HEX), sp: 1, t: 0 }
    expect(workbench.addSpDump()).toBe(true)
    workbench.supplySourceDraft = { hexText: label(CORE_HEX), kind: 'supplySourceHex' }
    expect(workbench.addSupplySource()).toBe(true)

    workbench.setPhase('supply')
    expect(workbench.beginSupplyCheckNow(unit.instanceId)).toBe(true)
    expect(mapView.session?.kind).toBe('supply')

    const dumpIndex = workbench.supplySources.findIndex((source) => source.kind === 'dump')
    expect(dumpIndex).toBeGreaterThanOrEqual(0)
    expect(workbench.chooseSupplySourceNow(dumpIndex)).toBe(true)
    workbench.supplyInputs.purpose = 'fuel'
    expect(workbench.confirmSupplyPickupNow()).toBe(true)
    expect(workbench.supplyState?.finished).toBe(true)

    expect(mapView.session).toBeNull()
  })

  it('★ 空军引导窗收掉后不复现，也不回落到动作开始前的旧基地窗', () => {
    const { workbench, mapView } = newStores()
    const baseRecord = unitChoices('axis').find((record) => record.noncombatKind === 'air_base')
    expect(baseRecord, '轴方单位库应有空军基地').toBeDefined()
    place(workbench, baseRecord!, CORE_HEX, 'axis', 'base-1')

    // 先打开基地动作会话（旧窗口）
    expect(mapView.selectCounterAt(CORE_HEX, 'base-1')).toBe(true)
    expect(mapView.session?.kind).toBe('unit')

    // 从目标侧起一次空军任务引导（此时尚未选机）
    workbench.setAirActive(true)
    workbench.setAirMissionKind('hip_shoot')
    expect(workbench.setAirTargetFromText(label(CORE_HEX))).toBe(true)
    mapView.airEntryTarget = { ...CORE_HEX }
    expect(mapView.session?.kind).toBe('air')

    // 放弃任务 / 换阶段：clearAir 清目标态，但视图侧引导 ref 也要失效
    workbench.clearAir()
    expect(workbench.airTargetHex).toBeNull()
    expect(mapView.session).toBeNull()
  })

  it('★ 从基地窗发起低空扫射、返航收束后，不再回落到旧基地窗', () => {
    const { workbench, mapView } = newStores()
    const baseRecord = unitChoices('axis').find((record) => record.noncombatKind === 'air_base')
    const spotterRecord = unitChoices('axis').find((record) => record.isCombat === true)
    const defenderRecord = unitChoices('soviet').find((record) => record.isCombat === true)
    const stuka = aircraftChoices('axis').find(
      (record) => record.aircraftId === 'ax-aircraft-ge-ju-87b',
    )
    expect(baseRecord, '轴方单位库应有空军基地').toBeDefined()
    expect(spotterRecord, '轴方单位库应有战斗单位').toBeDefined()
    expect(defenderRecord, '苏方单位库应有战斗单位').toBeDefined()
    expect(stuka, '轴方飞机库应有 Ju.87b').toBeDefined()

    place(workbench, baseRecord!, CORE_HEX, 'axis', 'base-1')
    // 旧窗口：空军基地动作会话
    expect(mapView.selectCounterAt(CORE_HEX, 'base-1')).toBe(true)
    expect(mapView.session?.kind).toBe('unit')

    // 10.0b：低空扫射要相邻友方战斗单位当观察员
    place(workbench, spotterRecord!, CORE_HEX, 'axis', 'spot-1')
    const target = HEX_DIRECTIONS.map((direction) => neighbor(CORE_HEX, direction)).find(
      (hex) =>
        isOnMap(hex) &&
        mapLayers.hexes.some((item) => item.col === hex.col && item.row === hex.row) &&
        !workbench.units.some((unit) => unit.hex.col === hex.col && unit.hex.row === hex.row),
    )
    expect(target, '应找到图内的空邻格当任务格').toBeDefined()
    place(workbench, defenderRecord!, target!, 'soviet', 'def-1')
    workbench.airUnits.push(
      toConsoleAirUnit({
        aircraft: stuka!,
        instanceId: 'stuka-1',
        hex: CORE_HEX,
        side: 'axis',
        airStatus: 'active',
      }),
    )
    workbench.barrageInputs = { ...workbench.barrageInputs, hasSpotter: true }

    expect(workbench.setAirTargetFromText(label(target!))).toBe(true)
    workbench.toggleAirMissionUnit('stuka-1')
    expect(mapView.session?.kind).toBe('air')
    workbench.setAirMissionKind('hip_shoot')
    expect(workbench.runAirMissionNow()).toBe(true)
    expect(workbench.settleAirMissionNow()).toBe(true)
    // 干净扫射全自动到返航 ⇒ 任务 finished，会话收束且不回落旧基地窗
    expect(workbench.airState?.finished).toBe(true)
    expect(mapView.session).toBeNull()
  })
})
