import { describe, expect, it } from 'vitest'

import { panzerGroupLabelOf, panzerGroupSpPools } from '../../src/components/supply/sp-pools'

describe('专规 3.4b：SP 分池总览', () => {
  it('按 Guderian / Hoth / 未归属归拢轴心 SP 与 T，苏方不入池', () => {
    const dumps = [
      { id: 'axis-g', side: 'axis' as const, sp: 2, t: 1 },
      { id: 'axis-h', side: 'axis' as const, sp: 1, t: 3 },
      { id: 'axis-none', side: 'axis' as const, sp: 0, t: 2 },
      { id: 'soviet', side: 'soviet' as const, sp: 5, t: 0 },
    ]
    const groups = { 'axis-g': 'guderian', 'axis-h': 'hoth' } as const
    expect(panzerGroupSpPools(dumps, (id) => groups[id as keyof typeof groups] ?? null)).toEqual({
      guderian: { sp: 2, t: 1 },
      hoth: { sp: 1, t: 3 },
      unassigned: { sp: 0, t: 2 },
    })
  })

  it('没有轴心 SP 时三池都为零', () => {
    expect(panzerGroupSpPools([{ id: 'soviet', side: 'soviet', sp: 1, t: 0 }], () => null)).toEqual(
      {
        guderian: { sp: 0, t: 0 },
        hoth: { sp: 0, t: 0 },
        unassigned: { sp: 0, t: 0 },
      },
    )
  })

  it('账本标签：两集群与未归属三态', () => {
    expect(panzerGroupLabelOf('guderian')).toBe('Guderian')
    expect(panzerGroupLabelOf('hoth')).toBe('Hoth')
    expect(panzerGroupLabelOf(null)).toBe('未归属')
  })
})
