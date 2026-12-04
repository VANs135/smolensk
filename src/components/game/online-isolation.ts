import { computed, watch, type ComputedRef } from 'vue'

import {
  useContainersStore,
  useHotseatStore,
  useMapViewStore,
  useOnlineStore,
  useUiStore,
} from '@/stores'

import type { BoxRailGroup } from './box-rail'
import type { MovementOverlay } from '@/render/token-layer'

/**
 * 联机棋桌的 UI 隔离投影
 *
 * 只做三件界面层的事，不参与规则：
 *   · `onlineSpectating`：本机不是当前写权窗口（对方回合 / 同方另一席 / 待答方不是本机）；
 *   · `onlineWaiting`：对局阶段等待对方时，收起会改盘面的窗口与「进入下一环节」；
 *   · `boxRailGroups`：左栏只列本阵营 + 共用盒。**信息按阵营**，不按写权：
 *     同方等待席也保留本方盒；操作入口另由 `BoxCardFace` 的只读态封住。
 *
 * 判据与 `online.canWrite` 同源（初设席/游标 / 待答方 / 战斗角色 / 环节方）；
 * 可信玩家前提下不在这里做任何防作弊校验。
 */
export function useOnlineTableIsolation(allGroups: ComputedRef<BoxRailGroup[]>): {
  onlineSpectating: ComputedRef<boolean>
  onlineWaiting: ComputedRef<boolean>
  boxRailGroups: ComputedRef<readonly BoxRailGroup[]>
  tableOverlay: ComputedRef<MovementOverlay | null>
} {
  const online = useOnlineStore()
  const hotseat = useHotseatStore()
  const mapView = useMapViewStore()
  const containers = useContainersStore()
  const ui = useUiStore()

  /* 进入房间即收回全局存读档窗：联机盘面不得被本地存档覆盖。 */
  watch(
    () => online.active,
    (activeNow) => {
      if (activeNow) ui.closeSaveDialog()
    },
    { immediate: true },
  )

  /** 联机且本机当前没有写权：所有“会改盘面”的 UI 一律进入只读档 */
  const onlineSpectating = computed<boolean>(() => online.active && !online.canWrite)

  /*
   * 写权一交出去，先把“上一次操作留下的浮窗”收干净。
   * 否则对方回合开始后，旧地图小窗 / 盒卡仍挂在屏上，能从残影里点到上一轮的动作入口。
   */
  watch(
    onlineSpectating,
    (readOnly) => {
      if (!readOnly) return
      mapView.closePopup()
      containers.setPopupCard(null)
    },
    { immediate: true },
  )

  /** 对局阶段等待对方：初设另由 `DecisionQueue` 的布设席/游标分支处理，不在此一刀切 */
  const onlineWaiting = computed<boolean>(() => onlineSpectating.value && online.stage !== 'setup')
  const boxRailGroups = computed<readonly BoxRailGroup[]>(() => {
    if (!online.active) return allGroups.value
    return allGroups.value.filter(
      (group) => group.key === hotseat.viewerSide || group.key === 'shared',
    )
  })

  /**
   * 地图覆盖层（用户 2026-12-05「UI 是隔离窗口，不是把盘面也隔离掉」）
   *
   * 修前 `GameTableView` 在只读时直接把 `overlay` 传 null ⇒ 对方回合地图上一枚算子都不画，
   * 玩家只能看空地图。现在只读时换成 `mapView.readOnlyOverlay`：
   * 保留已过 4.9a 的 tokens、远端移动尾迹与 ZOC，清掉可达格/路径/候选这些操作投影。
   * 这样等待方始终看得到「符合战争迷雾要求的对方单位」，也看得到它们在地图上移动。
   */
  const tableOverlay = computed<MovementOverlay | null>(() =>
    onlineSpectating.value ? mapView.readOnlyOverlay : mapView.overlay,
  )

  return { onlineSpectating, onlineWaiting, boxRailGroups, tableOverlay }
}
