/**
 * 13.5a：补员算子“能否用于补充损失”的唯一投影（Pax / Eq 都走这一处）
 *
 * 规则链：
 *   · 13.5：补员永不能进入战斗模式，但可进入**所有其他模式**（预备/战略/DG）；
 *   · 补员只有移动面（通规 5.5c / 5.6b）；
 *   · 13.5a 首句：「用于补充损失的补员**必须处于移动模式**」。
 *
 * 故判据取**生效模式**（通规 5.4a）：计数与摘取同用 `replUsableForRebuild`，
 * 否则会出现“数得到、扣不掉”，或把预备/战略里的那几枚扣走。
 */

import type { HexRef } from '@/data'
import type { ModeState } from '@/engine/rules'
import { replUsableForRebuild } from '@/engine/rules'

/** 计数 / 摘取所需的最小视图（`ConsoleUnit` 直接满足） */
export interface ReplCounterView {
  replKind: 'pax' | 'eq' | null
  hex: HexRef
  mode: ModeState
}

/** 该格里**可用于补充损失**的某一族补员算子（13.5a） */
export function usableReplsAtHex<T extends ReplCounterView>(
  units: readonly T[],
  hex: HexRef,
  kind: 'pax' | 'eq',
): T[] {
  return units.filter(
    (unit) =>
      unit.replKind === kind &&
      unit.hex.col === hex.col &&
      unit.hex.row === hex.row &&
      replUsableForRebuild(unit.mode),
  )
}
