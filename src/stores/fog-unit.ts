import { sameHex } from '@/engine/hex-geometry'
import { exertsZoc, type FogUnitView } from '@/engine/rules'
import { supplyStatusOf, type ConsoleUnit } from './workbench-model'

/** 操作台算子 → 战雾视图（模式判定复用 modes.exertsZoc，不在本文件另立口径） */
export function toFogUnit(unit: ConsoleUnit, turn: number): FogUnitView {
  const inCombatMode = exertsZoc(unit.mode)
  // 12.6 / 4.5：唯一派生（`supplyStatusOf`）—— 12.8e 续命当回合不算断补
  const supply = supplyStatusOf(unit, turn)
  return {
    id: unit.instanceId,
    side: unit.side,
    name: unit.name,
    kind: 'ground',
    isCombat: unit.isCombat,
    attackCapable: unit.attackCapable,
    inCombatMode,
    // 4.5：可攻击 ∧ 战斗模式 ∧ 非断补（与 zoc.ts 同一判据）
    projectsZoc: unit.attackCapable && inCombatMode && !supply.marked,
    mode: unit.mode.mode,
    dg: unit.mode.dg,
    dgStackTop: unit.mode.dg && unit.mode.dgTopHex != null && sameHex(unit.hex, unit.mode.dgTopHex),
    outOfSupply: supply.marked,
    steps: unit.steps,
    printedSteps: unit.printedSteps,
    internalStocks: unit.internalStocks,
    // B31b：设施类算子（机场 / SP / 工事）——战雾对它们放行
    //（不是"部队"，枚数口径与堆叠无关；"这格有设施"是盘面事实）
    isFacility:
      unit.noncombatKind === 'air_base' ||
      unit.noncombatKind === 'sp' ||
      unit.noncombatKind === 'hedgehog',
  }
}
