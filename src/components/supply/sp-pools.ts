import type { PanzerGroup } from '@/engine/rules'
import type { SpDump } from '@/stores/supply-types'

export type SpPoolKey = PanzerGroup | 'unassigned'

export interface SpPoolTotal {
  sp: number
  t: number
}

/**
 * 专规 3.4b：把轴心 SP 按装甲集群归拢成三个池。
 *
 * 只做**投影**，不改账本：真实扣款仍走 `panzerGroupSpGate` + `planSpPayment`。
 * 苏方 SP 不参与分池；未登记归属的轴心站单列，便于玩家发现漏指定。
 */
export function panzerGroupSpPools(
  dumps: readonly Pick<SpDump, 'id' | 'side' | 'sp' | 't'>[],
  groupOfDump: (dumpId: string) => PanzerGroup | null,
): Record<SpPoolKey, SpPoolTotal> {
  const pools: Record<SpPoolKey, SpPoolTotal> = {
    guderian: { sp: 0, t: 0 },
    hoth: { sp: 0, t: 0 },
    unassigned: { sp: 0, t: 0 },
  }
  for (const dump of dumps) {
    if (dump.side !== 'axis') continue
    const pool = pools[groupOfDump(dump.id) ?? 'unassigned']
    pool.sp += dump.sp
    pool.t += dump.t
  }
  return pools
}

/** 专规 3.4b：账本标签；未登记归属时显示“未归属”，提示玩家补指定。 */
export function panzerGroupLabelOf(group: PanzerGroup | null): string {
  return group === 'guderian' ? 'Guderian' : group === 'hoth' ? 'Hoth' : '未归属'
}
