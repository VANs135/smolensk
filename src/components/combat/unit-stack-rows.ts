/**
 * 战斗阵列的**按堆叠分行**（纯函数，无 Vue / 无 DOM）
 *
 * 用户 2026-12-09：参战阵列「从上到下按玩家选的堆叠排列（有几个堆叠就几行算子）」；
 * 同一套分行也用于 9.11c 损失指派（行头仍是格号）。
 *
 * 分行的唯一口径：**按传入顺序里第一次出现的格**排；行内单位保持传入顺序（盘面顺序）。
 * 不按格号排序——玩家先点的堆叠就该排在上面，避免"点完一堆、行序自己跳"。
 */

export interface StackRowHex {
  col: number
  row: number
}

/** 分行后的最小单位（调用方补 name / imageUrl / steps / selected） */
export interface StackRowUnit {
  /** 实例 id */
  id: string
  /** 所在格（悬停同步地图高亮） */
  hex: StackRowHex
}

export interface StackRowGroup<T extends StackRowUnit> {
  /** `${col}.${row}` */
  key: string
  /** 行头文字（格号） */
  label: string
  hex: StackRowHex
  units: T[]
}

/** 格键（与渲染层、地图选择集同一写法） */
export function stackRowKeyOf(hex: StackRowHex): string {
  return `${hex.col}.${hex.row}`
}

/** 一行里的一枚（呈现层需要的最小字段） */
export interface StackRowUnitView extends StackRowUnit {
  /** 显示名（只进 title / aria-label） */
  name: string
  /** 算子图 URL（取不到传 null） */
  imageUrl: string | null
  /** 当前存活步数（= 血量格里的实心格数） */
  steps: number
  /** 印值军力（有则画满血条：实心＝当前存活，空心＝此前已损） */
  stepsMax?: number
  /** 已分配的损失（损失指派窗用；进攻阵列缺省 0） */
  taken?: number
  /** 是否在名单里（进攻阵列＝参战；损失窗＝已记损） */
  selected: boolean
  /** 压暗（仍可点） */
  dimmed?: boolean
  /** 不可点（如已无步可损） */
  disabled?: boolean
  /** 不可点原因（只进 title） */
  disabledReason?: string | null
  /** 覆盖默认 title（调用方给更准确的动作说明） */
  title?: string
}

/** 一行（一个堆叠） */
export interface StackRowView {
  key: string
  label: string
  hex: StackRowHex
  units: StackRowUnitView[]
}

/**
 * 按格分行：顺序取**首次出现**，行内保持原顺序
 *
 * `labelOf` 由调用方给（一般是 `hexLabel`），本模块不引 store，便于单测。
 */
export function groupUnitsByHex<T extends StackRowUnit>(
  units: readonly T[],
  labelOf: (hex: StackRowHex) => string,
): StackRowGroup<T>[] {
  const groups: StackRowGroup<T>[] = []
  const byKey = new Map<string, StackRowGroup<T>>()
  for (const unit of units) {
    const key = stackRowKeyOf(unit.hex)
    let group = byKey.get(key)
    if (group === undefined) {
      group = { key, label: labelOf(unit.hex), hex: unit.hex, units: [] }
      byKey.set(key, group)
      groups.push(group)
    }
    group.units.push(unit)
  }
  return groups
}

/** 一组单位的 step 合计（只算 `steps` 给出的存活步数） */
export function totalStepsOf<T extends { steps: number }>(units: readonly T[]): number {
  return units.reduce((sum, unit) => sum + Math.max(0, unit.steps), 0)
}
