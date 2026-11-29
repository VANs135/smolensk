import { computed, onBeforeUnmount, watch } from 'vue'

import { useHotseatStore, useOnlineStore, useWorkbenchStore } from '@/stores'

/**
 * 离线 PVE 四席演练接线
 *
 * 只把本机“控制本方两席”的投影挂到 workbench；AI 仍由棋桌的 `aiControlMode`
 * 按整方驱动，不改 AI 的决策入口。联机时由 `online` store 接管，这里必须让位。
 *
 * 单独成文件是给 `GameTableView.vue` 留出行数余量；这里不渲染任何界面。
 */
export function useTeamPveSeats() {
  const workbench = useWorkbenchStore()
  const hotseat = useHotseatStore()
  const online = useOnlineStore()

  const localTeamPve = computed<boolean>(
    () =>
      !online.active && hotseat.mode === 'pve' && hotseat.aiSide !== null && hotseat.teamPveActive,
  )

  /** 棋桌设置抽屉的对局模式文案（含四席演练） */
  const modeLabel = computed<string>(() => {
    if (hotseat.mode === null) return '未设置'
    if (online.active) return `ONLINE · ${online.mySideLabel}`
    if (hotseat.mode === 'pvp') return 'PVP · 双人热坐'
    if (hotseat.mode === 'solo') return 'SOLO · 单人'
    if (hotseat.teamPveActive) {
      const playerSide = hotseat.aiSide === 'axis' ? '苏联' : '轴心国'
      return `PVE · 2v2 四席 · 你执${playerSide}`
    }
    const aiSide = hotseat.aiSide === 'axis' ? '轴心国' : '苏联'
    return `PVE · AI 打${aiSide}`
  })

  /** 四席演练席位说明（棋桌设置抽屉只读展示） */
  const teamPveSeatText = computed<string>(() => {
    if (!hotseat.teamPveActive) return ''
    const playerSide = hotseat.aiSide === 'axis' ? '苏联' : '轴心国'
    const aiSide = hotseat.aiSide === 'axis' ? '轴心国' : '苏联'
    return `你执${playerSide}北/南两席 · AI 补${aiSide}北/南两席`
  })

  watch(
    localTeamPve,
    (active) => {
      if (active) {
        workbench.setTeamMySeatId(null)
        workbench.setTeamModeActive(true)
        workbench.setTeamControlledSeats(hotseat.teamPvePlayerSeats)
        return
      }
      // 联机由 online store 自己收口；只清理本机四席演练留下的多席投影
      if (!online.active && workbench.teamControlledSeatIds.length > 0) {
        workbench.setTeamModeActive(false)
      }
    },
    { immediate: true },
  )

  watch(
    () => hotseat.teamPvePlayerSeats,
    (seats) => {
      if (localTeamPve.value) workbench.setTeamControlledSeats(seats)
    },
  )

  onBeforeUnmount(() => {
    if (!online.active && workbench.teamControlledSeatIds.length > 0) {
      workbench.setTeamModeActive(false)
    }
  })

  return { localTeamPve, modeLabel, teamPveSeatText }
}
