import { computed, ref } from 'vue'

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
 *
 * ## 两路来源，取「合」而不是互相覆盖（P3-5 修复）
 * 修前 `use-team-pve-seats` 的 AI tick 里直接 `setPvpViewerLocked(false)`，"放开"和
 * `online` 里 `active && !canWrite` 的"上锁"会互相覆盖：watcher 一旦在 tick 中途触发，
 * AI 自己的动作就被自己的闸门拒掉；tick 抛错时若 `finally` 之前又被打断，闸门还会停在
 * 敞开状态。现在拆成两个独立来源——
 *   · `locked`：`online` 写的"本机 PVP 只读"；
 *   · `aiActing`：AI 席代打窗口（由 `online.setAiActing` 同步进来）。
 * 对外只有 `pvpViewerLocked` 一个只读投影，两者是 `locked && !aiActing`，
 * 谁后写都不会把另一方抹掉。
 */

const locked = ref(false)

/** AI 席代打窗口；由 `online.setAiActing` 同步，AI tick 结束即落回 false */
const aiActing = ref(false)

/** 当前联机客户端是否处于“只读观察”（非本机写权窗口，且 AI 席此刻没在代打） */
export const pvpViewerLocked = computed<boolean>(() => locked.value && !aiActing.value)

/**
 * AI 席代打窗口本身（只读）
 *
 * 席位闸门（`canControlUnit`）用它做豁免：AI 席代打时操作的是**对面两席**的算子，
 * 用本机真人的席位名单判就会把自己的动作一起拒掉。
 */
export const pvpAiActing = computed<boolean>(() => aiActing.value)

/** 由 `online` 在 `active && !canWrite` 时置 true；离开房间 / 单机恢复 false */
export function setPvpViewerLocked(next: boolean): void {
  locked.value = next
}

/** AI 席代打期间放开本机写权（只由 `online.setAiActing` 调用，不手写） */
export function setPvpAiActing(next: boolean): void {
  aiActing.value = next
}
