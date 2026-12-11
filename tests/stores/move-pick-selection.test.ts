import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import type { HexRef } from '@/data'
import { isReplUnit, replRecordOf, toConsoleUnit, unitChoices, useWorkbenchStore } from '@/stores'

/**
 * 用户 2026-11-10 实机 #8：**移动只按玩家点选的集合走，不得自动扩堆叠**
 *
 * 现场：移动栏只选了 900 摩步旅，移动准备窗却显示「当前选中：Ge Pax Repl」，
 * 同格的补员算子也被收进待开拔。
 *
 * 判据（6.1f「取子」/ 8.1h「未勾选者留在格内」）：
 *   · 开拔集＝玩家点选/勾选的那些实例，任何路径都不得把未选中的同格算子塞进来；
 *   · 补员算子（13.5，`replKind !== null`）**默认不进**开拔集，但玩家可以逐枚勾它
 *     （★ 2026-12-11 用户：两族补员算子都要能开拔，13.5a 的盘面补步才能凑到同格）。
 */
const HEX: HexRef = { col: 36, row: 13 }

type Store = ReturnType<typeof useWorkbenchStore>

/** 徒步战斗单位（能走、能战斗；6.1 的移动主体，且不触发 12.5a 加油） */
function combatRecord() {
  const found = unitChoices('axis').find(
    (record) =>
      record.isCombat === true &&
      record.classes?.movementClass === 'leg' &&
      (record.factors?.combat?.ma ?? 0) >= 2,
  )
  if (found === undefined) throw new Error('轴心单位库中没有徒步战斗单位')
  return found
}

function place(store: Store, record: ReturnType<typeof unitChoices>[number], instanceId: string) {
  const unit = toConsoleUnit({ record, instanceId, hex: HEX, side: 'axis' })
  store.units.push(unit)
  return unit
}

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('#8：点选集合＝开拔集合，不自动扩堆叠', () => {
  it('只选摩步旅：默认开拔集不带同格的补员算子（补员可逐枚点选）', () => {
    const store = useWorkbenchStore()
    store.setActiveSide('axis')
    store.setPhase('movement')
    const brigade = place(store, combatRecord(), 'b1')
    const repl = place(store, replRecordOf('axis', 'pax')!, 'r1')
    expect(isReplUnit(repl)).toBe(true)

    // 点这一格 ⇒ 默认取子清单只应有战斗单位
    store.clickHex(HEX)
    expect(store.movePick?.ids).toEqual([brigade.instanceId])
    // ★ 2026-12-11（用户）：补员算子能开拔 ⇒ 取子清单必须列出它，默认不勾
    expect(store.movePickChoices.some((unit) => isReplUnit(unit))).toBe(true)

    // 玩家显式点它才进集合（13.5a 要把补员走到打残单位同格）
    store.toggleMovePick(repl.instanceId)
    expect(store.movePick?.ids).toEqual([brigade.instanceId, repl.instanceId].sort())

    // 回到"只点战斗单位"：开拔的实例集合＝点选集合
    store.toggleMovePick(repl.instanceId)
    expect(store.movePick?.ids).toEqual([brigade.instanceId])
    expect(store.confirmMovePick()).toBe(true)
    expect(store.moveInteraction?.unitIds).toEqual([brigade.instanceId])
  })
})
