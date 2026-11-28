import type { HexRef } from '@/data'

import { panzerGroupBoundaryPath, type BoundaryPathFacts } from './panzer-groups'

/**
 * 2v2 分区方案的全图铁路分界线（`1.19 → 62.23`，63 格）。
 *
 * 这条线只服务团队席位归属，不替代《斯摩棱斯克》专规 3.4a 的
 * `19.19 → 62.23` 装甲集群分界线；两条线共用同一套多轨铁路路径推导。
 */
export interface TeamBoundary {
  west: HexRef
  east: HexRef
  /** 沿线多轨铁路格序列；缺省时调用方按两端点直线插值 */
  path?: readonly HexRef[]
}

/**
 * 从西端到东端的多轨铁路路径；数据不连通时返回 `null`。
 *
 * 复用 `panzerGroupBoundaryPath()` 的 BFS 实现，避免两套路径算法漂移。
 */
export function teamBoundaryPath(input: {
  from: HexRef
  to: HexRef
  facts: BoundaryPathFacts
}): HexRef[] | null {
  return panzerGroupBoundaryPath(input)
}
