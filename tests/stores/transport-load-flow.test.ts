import { readFileSync } from 'node:fs'

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { holdingsToT } from '@/engine/rules'
import { useWorkbenchStore } from '@/stores'

import { groundRecord, placeGround } from '../flows/sop-harness'
import type { Workbench } from '../flows/sop-harness'

/**
 * 13.2f：运输点数的**装载 / 卸载 SP**（store 级）
 *
 * 条文：
 *   · 「运输点数在一个格内装载/卸载任意数量的 SP 时，需支付它**印刷 MA 的 10%**（45MA 的卡车 ⇒ 5MP）。」
 *   · 「运输点数必须与**补给站**位于同一格中才能装载 SP」「运输点数可在**任何格**内装载」。
 *   · 「卸载只能在包含**友方战斗单位、港口、空军基地或已经有已卸载的补给站**的格内。」
 *   · **13.2g-A**：编内卡车**永远无法**在地图上卸载它们的 SP。
 *
 * ★ 修前 `validateTransportPointLoad` / `validateTransportPointUnload` **零消费**，
 *   而且「运输点装着多少 SP」**根本没有状态**（`specialObjectsAt` 里 `loadedSpT` 恒写 0）
 *   ⇒ 9.14 的夺取表从运输点算子上夺取到的 SP 恒为 0，13.6c 的「到货满载 SP」也只是一句提示。
 */
const newStore = () => {
  setActivePinia(createPinia())
  return useWorkbenchStore()
}

beforeEach(() => {
  setActivePinia(createPinia())
})

const HEX = { col: 15, row: 10 }

/** 摆一个**运输点数**算子（13.2：本作单位库里的 `transport_point`）；13.2g 的编内卡车只有轴方有 */
function placeTransportPoint(
  store: Workbench,
  instanceId = 'tp-1',
  organic = false,
  side: 'axis' | 'soviet' = 'soviet',
) {
  const record = groundRecord(side, (item) =>
    organic
      ? item.noncombatKind === 'organic_truck'
      : item.noncombatKind === 'transport_point' && (item.noncombatDetails?.transport ?? 0) >= 2,
  )
  const unit = placeGround(store, record, HEX, side, instanceId)
  return unit
}
/** 12.1b：在该格放一座**地面**补给站 */
function dumpHere(store: Workbench, sp = 4, side: 'axis' | 'soviet' = 'soviet') {
  store.spDumps.push({ id: `d1-${side}-${String(sp)}`, hex: { ...HEX }, side, sp, t: 0 })
  return store.spDumps[0]!
}

describe('13.2f：装载 SP', () => {
  it('同格有补给站 ⇒ 装载成功：站上扣 SP、点数记「已载」、支付印刷 MA 的 10% MP', () => {
    const store = newStore()
    const point = placeTransportPoint(store)
    const dump = dumpHere(store, 4)
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 2,
      unloadAmount: 2,
    }
    const printedMa = point.raw.ma
    expect(printedMa).toBeGreaterThan(0)

    expect(store.loadTransportPointNow()).toBe(true)
    // 站上少了 2 SP（8 T）
    const after = store.spDumps.find((item) => item.id === dump.id)!
    expect(after.sp + after.t / 4).toBe(2)
    // 点数上记了 2 SP
    expect(point.loadedSpT).toBe(8)
    // 13.2f：支付印刷 MA 的 10%（按 6.1a 计入本阶段已耗 MP）
    const expected = Math.max(0, Math.ceil(printedMa * 0.1 - 0.0001))
    expect(point.mpSpent).toBe(expected)
    expect(store.transportLoadError).toBeNull()
  })

  it('同格**没有**补给站 ⇒ 拒（13.2f：装载要求与补给站同格）', () => {
    const store = newStore()
    const point = placeTransportPoint(store)
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 1,
      unloadAmount: 1,
    }
    expect(store.loadTransportPointNow()).toBe(false)
    expect(store.transportLoadError).toMatchObject({
      rule: '13.2f',
      reason: 'loadRequiresDumpInHex',
    })
    expect(point.loadedSpT).toBe(0)
    expect(point.mpSpent).toBe(0)
  })

  it('13.2c：装载量不得超过运输点数的规模 ⇒ 2 点卡车装 3 SP 被拒，账本与点数都不动', () => {
    const store = newStore()
    const point = placeTransportPoint(store)
    expect(point.noncombatTransport).toBe(2)
    const dump = dumpHere(store, 4)
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 3,
      unloadAmount: 3,
    }
    expect(store.loadTransportPointNow()).toBe(false)
    expect(store.transportLoadError).toMatchObject({
      rule: '13.2c',
      reason: 'loadExceedsCapacity',
    })
    expect(store.spDumps.find((item) => item.id === dump.id)!.sp).toBe(4)
    expect(point.loadedSpT).toBe(0)
    expect(point.mpSpent).toBe(0)
  })

  it('站上的 SP 不够 ⇒ 拒，且账本与点数都不动', () => {
    const store = newStore()
    const point = placeTransportPoint(store)
    const dump = dumpHere(store, 1)
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 2,
      unloadAmount: 2,
    }
    expect(store.loadTransportPointNow()).toBe(false)
    expect(store.transportLoadError?.reason).toBe('loadNotPayable')
    expect(store.spDumps.find((item) => item.id === dump.id)!.sp).toBe(1)
    expect(point.loadedSpT).toBe(0)
  })
})

describe('13.2f / 13.2g：卸载 SP', () => {
  it('格内有**友方战斗单位** ⇒ 卸载成功：点数减载、该格出现补给站账本', () => {
    const store = newStore()
    const point = placeTransportPoint(store)
    dumpHere(store, 4)
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 2,
      unloadAmount: 2,
    }
    expect(store.loadTransportPointNow()).toBe(true)

    // 换个格：格内放一名友方战斗单位 ⇒ 满足 13.2f 的卸载条件
    point.hex = { col: 15, row: 11 }
    const guardRecord = groundRecord('soviet', (item) => item.isCombat === true)
    placeGround(store, guardRecord, point.hex, 'soviet', 'guard-1')
    point.mpSpent = 0
    expect(store.unloadTransportPointNow()).toBe(true)
    expect(point.loadedSpT).toBe(0)
    // 卸载的 SP 落在该格
    const landed = store.spDumps.find(
      (item) => item.side === 'soviet' && item.hex.col === 15 && item.hex.row === 11,
    )
    expect(landed).not.toBeUndefined()
    expect(landed!.sp + landed!.t / 4).toBe(2)
    // 同样支付印刷 MA 的 10%
    const expected = Math.max(0, Math.ceil(point.raw.ma * 0.1 - 0.0001))
    expect(point.mpSpent).toBe(expected)
  })

  it('格内什么都不满足 ⇒ 拒（13.2f 的卸载条件）', () => {
    const store = newStore()
    const point = placeTransportPoint(store)
    dumpHere(store, 4)
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 1,
      unloadAmount: 1,
    }
    expect(store.loadTransportPointNow()).toBe(true)

    // 挪到一个空格的格（无友军、无港口/基地、无已卸载的站）
    point.hex = { col: 15, row: 13 }
    point.mpSpent = 0
    expect(store.unloadTransportPointNow()).toBe(false)
    expect(store.transportLoadError).toMatchObject({
      rule: '13.2f',
      reason: 'unloadRequirementsNotMet',
    })
    expect(point.loadedSpT).toBe(4)
  })

  it('13.2g-A：编内卡车永远不能在地图上卸载（即使格内条件都满足）', () => {
    // 编内卡车（`organic_truck`）在本作单位库里只有**轴方**有
    const store = newStore()
    const organic = placeTransportPoint(store, 'ot-1', true, 'axis')
    store.spDumps.push({ id: 'd-ax', hex: { ...HEX }, side: 'axis', sp: 4, t: 0 })
    store.transportLoadInputs = {
      pointId: organic.instanceId,
      dumpId: null,
      loadAmount: 1,
      unloadAmount: 1,
    }
    expect(store.loadTransportPointNow()).toBe(true)
    // 格内放友方战斗单位使 13.2f 的卸载条件成立
    const guardRecord = groundRecord('axis', (item) => item.isCombat === true)
    placeGround(store, guardRecord, HEX, 'axis', 'guard-1')
    organic.mpSpent = 0
    expect(store.unloadTransportPointNow()).toBe(false)
    expect(store.transportLoadError).toMatchObject({
      rule: '13.2g',
      reason: expect.stringContaining('organicTruckCannotUnload'),
    })
    expect(organic.loadedSpT).toBe(4)
  })

  it('卸得比载的多 ⇒ 拒', () => {
    const store = newStore()
    const point = placeTransportPoint(store)
    dumpHere(store, 4)
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 1,
      unloadAmount: 1,
    }
    expect(store.loadTransportPointNow()).toBe(true)
    const guardRecord = groundRecord('soviet', (item) => item.isCombat === true)
    placeGround(store, guardRecord, HEX, 'soviet', 'guard-1')
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 3,
      unloadAmount: 3,
    }
    expect(store.unloadTransportPointNow()).toBe(false)
    expect(store.transportLoadError?.reason.startsWith('unloadExceedsLoaded')).toBe(true)
  })
})

describe('13.2f：载量进入 9.14 的夺取事实', () => {
  it('`specialObjectsAt` 里的运输点带上**真实载量**（修前恒为 0）', () => {
    const store = newStore()
    const point = placeTransportPoint(store)
    dumpHere(store, 4)
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 2,
      unloadAmount: 2,
    }
    expect(store.loadTransportPointNow()).toBe(true)

    const objects = store.specialObjectsAt(HEX)
    const view = objects.find((item) => item.id === point.instanceId)
    expect(view).not.toBeUndefined()
    expect(view!.kind).toBe('transport')
    expect(view!.loadedSpT).toBe(8)
  })
})

describe('13.2f：装载—移动—卸载全流程（数量预填与阶段）', () => {
  it('选中点数即预填"可装"数；装载后自动转成"可卸"数', () => {
    const store = newStore()
    const point = placeTransportPoint(store)
    dumpHere(store, 4)
    const capacity = point.noncombatTransport

    store.selectTransportLoadPointNow(point.instanceId)
    expect(store.transportLoadableSpOf(point.instanceId)).toBe(Math.min(4, capacity))
    expect(store.transportLoadInputs.loadAmount).toBe(Math.min(4, capacity))
    expect(store.transportUnloadableSpOf(point.instanceId)).toBe(0)

    store.transportLoadInputs.loadAmount = 2
    expect(store.loadTransportPointNow()).toBe(true)
    // ① 装载后：可装余量随站存货与运力一起下降
    expect(store.transportLoadableSpOf(point.instanceId)).toBe(Math.min(4, capacity) - 2)
    // ③ 同格已有补给站 ⇒ 满足卸载条件，可卸就是已载
    expect(store.transportUnloadableSpOf(point.instanceId)).toBe(2)
  })

  it('同格没有补给站：可装 0，不预填虚数', () => {
    const store = newStore()
    const point = placeTransportPoint(store)
    store.selectTransportLoadPointNow(point.instanceId)
    expect(store.transportLoadableSpOf(point.instanceId)).toBe(0)
    expect(store.transportUnloadableSpOf(point.instanceId)).toBe(0)
    expect(store.transportLoadInputs.loadAmount).toBe(1)
  })

  it('P3：同格两本账 ⇒ 只取能**独自付清**本次数量的那本，另一本一字不动', () => {
    const store = newStore()
    const point = placeTransportPoint(store)
    store.spDumps.push({ id: 'd1', hex: { ...HEX }, side: 'soviet', sp: 1, t: 0 })
    store.spDumps.push({ id: 'd2', hex: { ...HEX }, side: 'soviet', sp: 3, t: 0 })
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 2,
      unloadAmount: 2,
    }
    expect(store.loadTransportPointNow()).toBe(true)
    expect(store.transportLoadInputs.dumpId).toBe('d2')
    expect(store.spDumps.find((item) => item.id === 'd1')!.sp).toBe(1)
    expect(store.spDumps.find((item) => item.id === 'd2')!.sp).toBe(1)
  })

  it('P3：装载来源**不认**「装载中的 SP」——点数之间不能直接转货（13.2f，用户 2026-11-30）', () => {
    /*
     * 12.1b 把「装载在运输点数上的 SP」也算 dump，那是给**取补给 / 付款 / 追溯**用的；
     * 13.2f 的装载必须与**地面**补给站同格 ⇒ 点数上的 SP 要先卸成地面站，再由另一枚装走。
     */
    const store = newStore()
    const point = placeTransportPoint(store)
    const donor = placeTransportPoint(store, 'tp-donor')
    donor.loadedSpT = 4 // 1 SP 载在另一枚运输点数上
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 1,
      unloadAmount: 1,
    }
    expect(store.loadTransportPointNow()).toBe(false)
    expect(store.transportLoadError).toMatchObject({ rule: '13.2f', reason: 'loadFromCarrier' })
    expect(donor.loadedSpT).toBe(4)
    expect(point.loadedSpT).toBe(0)

    // 对照：donor 先在**本格**卸成地面站（需 13.2f 卸载格条件：格内有友方战斗单位）
    placeGround(
      store,
      groundRecord('soviet', (item) => item.isCombat === true),
      HEX,
      'soviet',
      'guard-donor',
    )
    donor.mpSpent = 0
    store.transportLoadInputs = {
      pointId: donor.instanceId,
      dumpId: null,
      loadAmount: 1,
      unloadAmount: 1,
    }
    expect(store.unloadTransportPointNow()).toBe(true)
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 1,
      unloadAmount: 1,
    }
    expect(store.loadTransportPointNow()).toBe(true)
    expect(point.loadedSpT).toBe(4)
  })

  it('P4：剩余 MP 不足以付装载/卸载费 ⇒ 入口不出现且拒绝（13.2f / 6.1a）', () => {
    const store = newStore()
    const point = placeTransportPoint(store)
    dumpHere(store, 4)
    // 卡车印值 45 MA，装载费 5 MP；只剩 4 MP ⇒ 不够
    point.mpSpent = point.raw.ma - 4
    expect(store.transportLoadableSpOf(point.instanceId)).toBe(0)
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 1,
      unloadAmount: 1,
    }
    expect(store.loadTransportPointNow()).toBe(false)
    expect(store.transportLoadError?.rule).toBe('13.2f')
    expect(store.transportLoadError?.reason).toContain('剩余 MP 不足')
    expect(point.mpSpent).toBe(point.raw.ma - 4)

    // 卸载同理：有友方战斗单位也不放行
    point.loadedSpT = 8
    placeGround(
      store,
      groundRecord('soviet', () => true),
      HEX,
      'soviet',
      'inf-1',
    )
    expect(store.transportUnloadableSpOf(point.instanceId)).toBe(0)
    expect(store.unloadTransportPointNow()).toBe(false)
    expect(store.transportLoadError?.rule).toBe('13.2f')
    expect(point.loadedSpT).toBe(8)
  })

  it('装卸窗只渲染当前可做的动作；会话只显示被点的一枚，账本按格分组', () => {
    const src = readFileSync('src/components/supply/SupplyPanel.vue', 'utf8')
    // P1：会话模式不出现整张列表；账本模式按格分组（一格一条）
    expect(src).toContain('v-if="only !== \'loadUnload\'"')
    expect(src).toContain('transportLoadHexItems')
    // P2：12.1b 该格补给站（地面 + 装载中）
    expect(src).toContain('transportHexDumps')
    // P6：装、卸各用自己的数量与上限
    expect(src).toContain('transportLoadInputs.loadAmount')
    expect(src).toContain('transportLoadInputs.unloadAmount')
    expect(src).toContain('v-if="transportLoadable > 0"')
    expect(src).toContain('v-if="transportUnloadable > 0"')
    expect(src).not.toContain(':disabled="workbench.transportLoadInputs.pointId === null"')
  })
})

describe('13.2g-A/B：编内卡车装载的 SP 不能被别的运输点数装走', () => {
  it('同格只有编内卡车的 SP ⇒ 不作装载来源（否则等于把 SP 从编内卡车上转走）', () => {
    const store = newStore()
    const organic = placeTransportPoint(store, 'ot-1', true, 'axis')
    organic.loadedSpT = 4 // 1 SP（13.2h 满载面）
    const point = placeTransportPoint(store, 'tp-1', false, 'axis')
    point.hex = { ...HEX }
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 1,
      unloadAmount: 1,
    }
    expect(store.loadTransportPointNow()).toBe(false)
    // 13.2f：该格没有**地面**站，只有装载中的 SP ⇒ 不能直接装走（用户 2026-11-30）
    expect(store.transportLoadError).toMatchObject({
      rule: '13.2f',
      reason: 'loadFromCarrier',
    })
    expect(organic.loadedSpT).toBe(4)
    expect(point.loadedSpT).toBe(0)
    expect(point.mpSpent).toBe(0)

    // 对照：同格补一份**地面**账本 ⇒ 12.1b 的站成立，照常可装
    store.spDumps.push({ id: 'd-ax', hex: { ...HEX }, side: 'axis', sp: 4, t: 0 })
    expect(store.loadTransportPointNow()).toBe(true)
    expect(point.loadedSpT).toBe(4)
    expect(store.spDumps.find((item) => item.id === 'd-ax')!.sp).toBe(3)
  })
})

describe('12.1a / 13.2a：装载与卸载都可以是**部分**补给（面额到整 T）', () => {
  it('13.2a/13.2f：3 点运力的卡车可以只装 1 T（0.25 SP），不强制装满或整 SP', () => {
    const store = newStore()
    const point = placeTransportPoint(store)
    expect(point.noncombatTransport).toBe(2) // 夹具取 2 点以上的常规卡车
    const dump = dumpHere(store, 4)
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 0.25, // 1 T
      unloadAmount: 0.25,
    }
    expect(store.transportLoadableSpOf(point.instanceId)).toBe(2)
    expect(store.loadTransportPointNow()).toBe(true)
    // 12.1a：1 T = 0.25 SP ⇒ 车上 1 T，站上 3 SP + 3 T（= 15 T）
    expect(point.loadedSpT).toBe(1)
    expect(holdingsToT(store.spDumps.find((item) => item.id === dump.id)!)).toBe(15)
    // 13.2f：费用仍是"一次装卸 印刷 MA 的 10%"，与数量无关
    const expected = Math.max(0, Math.ceil(point.raw.ma * 0.1 - 0.0001))
    expect(point.mpSpent).toBe(expected)
  })

  it('13.2c：运力按 SP 计、货按 T 计 ⇒ 满 8 T 的 2 点卡车只差 1 T 时只能再装 1 T', () => {
    const store = newStore()
    const point = placeTransportPoint(store)
    point.loadedSpT = 7 // 已载 7 T（差 1 T 满）
    dumpHere(store, 4)
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 1, // 1 SP = 4 T > 余量 1 T
      unloadAmount: 0.25,
    }
    expect(store.transportLoadableSpOf(point.instanceId)).toBe(0.25)
    expect(store.loadTransportPointNow()).toBe(false)
    expect(store.transportLoadError).toMatchObject({ rule: '13.2c', reason: 'loadExceedsCapacity' })
    expect(point.loadedSpT).toBe(7)
  })

  it('12.1a：面额不合法的装载量（0.3 SP）⇒ 拒，不"悄悄取整"', () => {
    const store = newStore()
    const point = placeTransportPoint(store)
    dumpHere(store, 4)
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 0.3,
      unloadAmount: 1,
    }
    expect(store.loadTransportPointNow()).toBe(false)
    expect(store.transportLoadError).toMatchObject({ rule: '12.1a', reason: 'loadAmountNotWholeT' })
    expect(point.loadedSpT).toBe(0)
    expect(point.mpSpent).toBe(0)
  })

  it('13.2a/13.2f：卸载同样可以只卸一部分（1 SP 的车只卸 1 T）', () => {
    const store = newStore()
    const point = placeTransportPoint(store)
    const dump = dumpHere(store, 4)
    // 先整装 1 SP（4 T）
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 1,
      unloadAmount: 1,
    }
    expect(store.loadTransportPointNow()).toBe(true)
    expect(point.loadedSpT).toBe(4)
    // 满足 13.2f 的卸载条件（格内有友方战斗单位）
    const guardRecord = groundRecord('soviet', (item) => item.isCombat === true)
    placeGround(store, guardRecord, HEX, 'soviet', 'guard-1')
    point.mpSpent = 0
    store.transportLoadInputs = { ...store.transportLoadInputs, unloadAmount: 0.25 }
    expect(store.transportUnloadableSpOf(point.instanceId)).toBe(1)
    expect(store.unloadTransportPointNow()).toBe(true)
    // 车上剩 3 T；该格地面账本增加 1 T（原 4 SP 被装走 1 SP ⇒ 3 SP，再落 1 T）
    expect(point.loadedSpT).toBe(3)
    const landed = store.spDumps.find(
      (item) => item.side === 'soviet' && item.hex.col === HEX.col && item.hex.row === HEX.row,
    )!
    expect(holdingsToT(landed)).toBe(4 * 3 + 1)
    expect(landed.id).toBe(dump.id)
    // 12.2a 的接力锁由 `sp-relay-12-2a.test.ts` 从行为面覆盖（铁路再运即拒）
  })
})

describe('13.2f：装卸来源与对象（用户 2026-11-30 两条口径）', () => {
  it('编内卡车是装卸对象（13.2f）：站在地面站上 ⇒ 可装闸门成立、窗口能出装载按钮', () => {
    /*
     * 修前 `SupplyPanel` 用 13.2c 合并/拆分那份 `transportPointGroupsOfSide` 解析装卸对象，
     * 而那份清单按 13.2c 末句把编内卡车排除 ⇒ 点编内卡车时 `transportLoadUnit` 解析为 null，
     * 窗口只剩标题、没有装载按钮（实盘症状）。这里钉住"编内卡车在装卸清单里 + 判据成立"。
     */
    const store = newStore()
    const organic = placeTransportPoint(store, 'ot-1', true, 'axis')
    dumpHere(store, 4, 'axis')
    expect(
      store.transportLoadPointsOfSide.some((unit) => unit.instanceId === organic.instanceId),
    ).toBe(true)
    expect(store.transportLoadReadyAt(organic.instanceId)).toBe(true)
    // 编内卡车运力 1 点
    expect(store.transportLoadableSpOf(organic.instanceId)).toBe(1)
    // 13.2c 的合并/拆分清单仍按末句排除编内卡车——两张清单是各管一件事
    expect(store.transportPointsOfSide.some((unit) => unit.instanceId === organic.instanceId)).toBe(
      false,
    )
  })

  it('点数上装着的 SP 不能直接装给另一枚点数（须先卸成地面站；13.2f）', () => {
    const store = newStore()
    const a = placeTransportPoint(store, 'tp-a')
    const b = placeTransportPoint(store, 'tp-b')
    dumpHere(store, 2)
    store.transportLoadInputs = {
      pointId: a.instanceId,
      dumpId: null,
      loadAmount: 2,
      unloadAmount: 1,
    }
    expect(store.loadTransportPointNow()).toBe(true)
    expect(a.loadedSpT).toBe(8)
    // 地面账本已被装空 ⇒ 格内只剩「装载中」的 SP
    store.transportLoadInputs = {
      pointId: b.instanceId,
      dumpId: null,
      loadAmount: 1,
      unloadAmount: 1,
    }
    expect(store.transportLoadReadyAt(b.instanceId)).toBe(false)
    expect(store.transportLoadableSpOf(b.instanceId)).toBe(0)
    expect(store.loadTransportPointNow()).toBe(false)
    expect(store.transportLoadError).toMatchObject({ rule: '13.2f', reason: 'loadFromCarrier' })
    expect(b.loadedSpT).toBe(0)
    expect(a.loadedSpT).toBe(8)
  })

  it('多点运输点数：一次装载、分两处卸（13.2a 用部分补给 + 13.2f 卸载格条件）', () => {
    const store = newStore()
    const point = placeTransportPoint(store, 'tp-1')
    dumpHere(store, 2)
    store.transportLoadInputs = {
      pointId: point.instanceId,
      dumpId: null,
      loadAmount: 2,
      unloadAmount: 1,
    }
    expect(store.loadTransportPointNow()).toBe(true)
    expect(point.loadedSpT).toBe(8)

    // ① 第一处：格内有友方战斗单位 ⇒ 满足 13.2f 的卸载条件
    const dropA = { col: 15, row: 11 }
    point.hex = { ...dropA }
    placeGround(
      store,
      groundRecord('soviet', (item) => item.isCombat === true),
      dropA,
      'soviet',
      'g-a',
    )
    point.mpSpent = 0
    expect(store.unloadTransportPointNow()).toBe(true)
    expect(point.loadedSpT).toBe(4)

    // ② 第二处：另一格、另一枚友军
    const dropB = { col: 15, row: 12 }
    point.hex = { ...dropB }
    placeGround(
      store,
      groundRecord('soviet', (item) => item.isCombat === true),
      dropB,
      'soviet',
      'g-b',
    )
    point.mpSpent = 0
    expect(store.unloadTransportPointNow()).toBe(true)
    expect(point.loadedSpT).toBe(0)

    const landedA = store.spDumps.find(
      (dump) => dump.side === 'soviet' && dump.hex.col === 15 && dump.hex.row === 11,
    )!
    const landedB = store.spDumps.find(
      (dump) => dump.side === 'soviet' && dump.hex.col === 15 && dump.hex.row === 12,
    )!
    expect(holdingsToT(landedA)).toBe(4)
    expect(holdingsToT(landedB)).toBe(4)
  })
})
