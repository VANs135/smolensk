import { describe, expect, it } from 'vitest'

import { groupUnitsByHex, stackRowKeyOf, totalStepsOf } from '@/components/combat/unit-stack-rows'

/**
 * 2026-12-09：战斗阵列「按玩家选的堆叠分行」
 *
 * 钉住两件事：① 行序取**首次出现**（先点的堆叠在上面，不按格号自己排）；
 * ② 同一行内单位保持传入顺序（盘面顺序），行合计只算给出的 step。
 */
describe('groupUnitsByHex', () => {
  const labelOf = (hex: { col: number; row: number }) => `${hex.col}.${hex.row}`

  it('行序＝首次出现顺序，行内保持传入顺序', () => {
    const groups = groupUnitsByHex(
      [
        { id: 'a', hex: { col: 20, row: 8 } },
        { id: 'b', hex: { col: 41, row: 7 } },
        { id: 'c', hex: { col: 20, row: 8 } },
        { id: 'd', hex: { col: 40, row: 8 } },
      ],
      labelOf,
    )
    expect(groups.map((group) => group.label)).toEqual(['20.8', '41.7', '40.8'])
    expect(groups[0]!.units.map((unit) => unit.id)).toEqual(['a', 'c'])
    expect(groups[0]!.key).toBe('20.8')
  })

  it('空输入不造行', () => {
    expect(groupUnitsByHex([], labelOf)).toEqual([])
  })

  it('行键与渲染层格键一致', () => {
    expect(stackRowKeyOf({ col: 8, row: 15 })).toBe('8.15')
  })
})

describe('totalStepsOf', () => {
  it('合计只加存活步数，负值按 0', () => {
    expect(totalStepsOf([{ steps: 3 }, { steps: 2 }, { steps: 0 }])).toBe(5)
    expect(totalStepsOf([{ steps: 3 }, { steps: -1 }])).toBe(3)
  })
})
