import { ref } from 'vue'

/**
 * 联机 PVP 的**只读闸门**（唯一写权来源：`online.canWrite`）
 *
 * ## 为什么单独一只 ref
 *   · `online` 已经 import `map-view` / `workbench`（状态同步要应用整盘），反过来再 import 会成环；
 *   · 地图与操作台的写入口很多（点格、拖放、右键、盒入口、初设落位、撤销、推段），
 *     如果各自再算一份“现在轮到谁”，迟早漏一条。
 *
 * 于是由 `online` 监听 `canWrite` 后写入本 ref；其余 store / 视图只读它。
 * 默认 `false`＝不锁，单机 / 热座 / PVE 行为不变。
 *
 * 语义严格限定为“本机当前**不得写盘面**”：
 *   · 不是规则判据，不参与引擎结算；
 *   · 不改变 `viewerSide`，也不改行动方；
 *   · 只用于 UI 与动作入口的硬闸门。
 */

const locked = ref(false)
const retreatLocked = ref(false)

/** 当前联机客户端是否处于“只读观察”（非本机写权窗口） */
export const pvpViewerLocked = locked
/** 混编守方撤退在目标主守席收束时锁住地图落点改写（确认按钮仍可用） */
export const pvpRetreatLocked = retreatLocked

/** 由 `online` 在 `active && !canWrite` 时置 true；离开房间 / 单机恢复 false */
export function setPvpViewerLocked(next: boolean): void {
  locked.value = next
}

/** 由 `online` 在混编守方各席已确认、只剩目标主守席收束时置 true */
export function setPvpRetreatLocked(next: boolean): void {
  retreatLocked.value = next
}
