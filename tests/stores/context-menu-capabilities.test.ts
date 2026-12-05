import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import type { HexRef } from '@/data'
import {
  toConsoleUnit,
  unitChoices,
  useMapViewStore,
  useSetupStore,
  useWorkbenchStore,
  type ConsolePhase,
} from '@/stores'

/**
 * ④ 右键菜单按能力分类（用户 2026-11-09）
 *
 * 口径：「次要功能收进右键菜单，按能力分类（移动 / 战斗 / 运输 / 工程 / 空军 / 补给），
 * 菜单项一律来自既有入口与既有判据，不新增规则判断」。
 *
 * 本组用例只钉**菜单里有没有这一项**（以及轮不到时**没有**）：
 *   · 改模式 / 突围 → 既有 `switchUnitMode` / `breakoutNow`
 *   · 炮击 → 既有 `beginBarrageNow` + `toggleBarrageUnit`（判据 `isBarrageCapableUnit`）
 *   · 建造标记（桥 / 简易机场）→ 既有 `armConstructionMarkerNow`（专规 3.5）
 */

const HEX: HexRef = { col: 36, row: 13 }

function stores() {
  setActivePinia(createPinia())
  useSetupStore().finished = true
  return { workbench: useWorkbenchStore(), mapView: useMapViewStore() }
}

function recordOf(barrage: boolean) {
  const found = unitChoices('axis').find((record) => {
    const value = record.factors?.combat?.barrage ?? 0
    return record.isCombat === true && (barrage ? value > 0 : value === 0)
  })
  if (found === undefined) throw new Error(`单位库中没有${barrage ? '带' : '不带'}轰炸值的战斗单位`)
  return found
}

function place(
  workbench: ReturnType<typeof stores>['workbench'],
  record: ReturnType<typeof unitChoices>[number],
  instanceId: string,
  side: 'axis' | 'soviet' = 'axis',
) {
  const unit = toConsoleUnit({ record, instanceId, hex: HEX, side })
  workbench.units.push(unit)
  return unit
}

/** 把操作台切到某阶段的某环节（环节 id 由 SOP 表给，不在这里猜） */
function enter(
  workbench: ReturnType<typeof stores>['workbench'],
  phase: ConsolePhase,
  stepId: string,
): void {
  workbench.setPhase(phase)
  const index = workbench.playerSegmentSteps.findIndex((step) => step.id === stepId)
  expect(index, `本阶段没有 ${stepId} 环节`).toBeGreaterThanOrEqual(0)
  expect(workbench.setSegmentStepIndex(index)).toBe(true)
}

/** 右键该格该枚算子后，菜单里出现的键 */
function menuKeys(s: ReturnType<typeof stores>, instanceId: string): string[] {
  s.workbench.selectedId = instanceId
  s.mapView.onHexContext(HEX, { x: 0, y: 0 }, { x: 0, y: 0 })
  const target = s.mapView.contextOptions.find((item) => item.id === instanceId)
  return (target?.actions ?? []).map((item) => item.key)
}

/** 右键该格该枚算子后，菜单里的完整动作项（要看 disabledReason / alwaysListed 时用） */
function menuActions(
  s: ReturnType<typeof stores>,
  instanceId: string,
): { key: string; group: string; disabledReason: string | null; alwaysListed?: boolean }[] {
  s.workbench.selectedId = instanceId
  s.mapView.onHexContext(HEX, { x: 0, y: 0 }, { x: 0, y: 0 })
  const target = s.mapView.contextOptions.find((item) => item.id === instanceId)
  return (target?.actions ?? []).map((item) => ({
    key: item.key,
    group: item.group,
    disabledReason: item.disabledReason,
    alwaysListed: item.alwaysListed,
  }))
}

describe('④ 右键菜单：按能力分类的既有入口', () => {
  let s: ReturnType<typeof stores>

  beforeEach(() => {
    s = stores()
  })

  it('★ C 段移动环节：战斗单位有「改模式」与「建造标记」两项；没有炮击（不在本环节）', () => {
    const { workbench } = s
    place(workbench, recordOf(false), 'inf-1')
    workbench.setConstructionMarkersNow(2)
    enter(workbench, 'movement', 'movement.modeAndMovement')
    const keys = menuKeys(s, 'inf-1')
    // 用户 2026-11-09：「模式改变」拆三项后，战斗面单位此刻只能「改变朝向 → 移动模式」；
    // 本夹具无预备标记 ⇒ 预备项不在列（苏军战略闸门未开同理）。
    expect(keys).toContain('move.orientation.toggle')
    expect(keys).not.toContain('move.mode.combat')
    expect(keys).toContain('move.marker.bridge')
    expect(keys).toContain('move.marker.airStrip')
    expect(keys).not.toContain('barrage.declare')
  })

  it('★ 轰炸环节：右键己方火炮不再出「炮击」（入口唯一：右键敌方目标）', () => {
    const { workbench } = s
    enter(workbench, 'combat', 'combat.barrage')
    place(workbench, recordOf(true), 'gun-1')
    place(workbench, recordOf(false), 'rifle-1')
    expect(menuKeys(s, 'gun-1')).not.toContain('barrage.declare')
    expect(menuKeys(s, 'rifle-1')).not.toContain('barrage.declare')
  })

  it('★ 专规 3.5：建造标记在「工程」组里常驻（置灰也列出），不因临时状态整组消失', () => {
    const { workbench } = s
    const infantry = place(workbench, recordOf(false), 'inf-1')
    workbench.setConstructionMarkersNow(2)
    enter(workbench, 'movement', 'movement.modeAndMovement')
    expect(infantry.hex).toEqual(HEX)
    const actions = menuActions(s, 'inf-1')
    const bridge = actions.find((item) => item.key === 'move.marker.bridge')
    const strip = actions.find((item) => item.key === 'move.marker.airStrip')
    expect(bridge?.group).toBe('工程')
    expect(strip?.group).toBe('工程')
    // 2026-12-05：`alwaysListed` ⇒ 置灰时也留一行（菜单不再把它整项吞掉）
    expect(bridge?.alwaysListed).toBe(true)
    expect(strip?.alwaysListed).toBe(true)
    // 未开拔 ⇒ 可直接点
    expect(bridge?.disabledReason).toBeNull()
    expect(s.mapView.openContextAction('inf-1', 'move.marker.bridge')).toBe(true)
    expect(workbench.constructionMarkerKind).toBe('bridge')
  })

  it('★ 10.0 第二段：C 段移动环节与轰炸环节都不给地面火炮「炮击」', () => {
    const { workbench } = s
    place(workbench, recordOf(true), 'gun-1')
    // 移动环节：只有低空扫射的空军可借 10.0 的口子，火炮不得参与
    enter(workbench, 'movement', 'movement.modeAndMovement')
    expect(menuKeys(s, 'gun-1')).not.toContain('barrage.declare')
    // C 段轰炸环节只允许空中与舰炮（炮兵轰炸在 F 段）
    enter(workbench, 'movement', 'movement.barrage')
    expect(menuKeys(s, 'gun-1')).not.toContain('barrage.declare')
  })

  it('★ 按方过滤：苏军回合右键轴心国算子不出现菜单（不渲染对方内容）', () => {
    const { workbench } = s
    place(workbench, recordOf(false), 'inf-1', 'axis')
    enter(workbench, 'movement', 'movement.modeAndMovement')
    workbench.setActiveSide('soviet')
    workbench.selectedId = 'inf-1'
    s.mapView.onHexContext(HEX, { x: 0, y: 0 }, { x: 0, y: 0 })
    expect(s.mapView.contextOptions).toEqual([])
  })

  it('★ 点菜单项即执行：落点是既有入口（改模式 / 建造标记）', () => {
    const { workbench, mapView } = s
    const infantry = place(workbench, recordOf(false), 'inf-1')
    enter(workbench, 'movement', 'movement.modeAndMovement')
    menuKeys(s, 'inf-1')
    expect(mapView.openContextAction('inf-1', 'move.orientation.toggle')).toBe(true)
    expect(infantry.mode.orientation).toBe('move')

    // 炮击的唯一入口在敌方目标菜单；己方单位菜单里没有可执行的 `barrage.declare`
    enter(workbench, 'combat', 'combat.barrage')
    place(workbench, recordOf(true), 'gun-1')
    menuKeys(s, 'gun-1')
    expect(mapView.openContextAction('gun-1', 'barrage.declare')).toBe(false)

    enter(workbench, 'movement', 'movement.modeAndMovement')
    workbench.setConstructionMarkersNow(1)
    menuKeys(s, 'inf-1')
    expect(mapView.openContextAction('inf-1', 'move.marker.bridge')).toBe(true)
    expect(workbench.constructionMarkerKind).toBe('bridge')
    expect(workbench.constructionMarkerPicked).toBe(true)
  })
})
