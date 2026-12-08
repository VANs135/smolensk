import { computed, watch, type ComputedRef } from 'vue'

import { useHotseatStore, useOnlineStore, useSetupStore, useUiStore } from '@/stores'

/**
 * 联机房主的「开始游戏」闸口（用户 2026-12-05、2026-12-08）
 *
 * ## 修的是什么
 *   房主先完成本方就交棒给客人 ⇒ `online.canWrite=false`，而 `DecisionQueue.setupPrimary`
 *   要求 `cursorSide === null`、模板按钮又受 `cursorWindowForViewer` 门控 ⇒ 房主在自己屏幕上
 *   找不到开局按钮；等客人确认后按钮才突然冒出，时序上很容易被误读成「对方一布完就自动开局」。
 *
 * ## 口径（用户 2026-12-08 拍板）
 *   房主在 setup 阶段**常驻**这枚底栏固定按钮，未满足条件时置灰（disabled），双方确认后才亮：
 *   · `ready`   —— 双方确认 + 全部落位：亮起，点即开局；
 *   · `waiting` —— 本方已落完、等对方：置灰，`note` 说明在等谁；
 *   · `blocked` —— 本方硬阻塞（待落位 / 超堆叠 / 抽签待处置）：置灰，`note` 给具体原因。
 *   这枚按钮**不与「确认」共用 v-if 链** —— 房主本方落齐时仍要能确认交棒。
 *   客人/观战者不显示 —— 初设收束只由房主执行（与 `canFinishOnlineSetup` 同一口径）；
 *   非房主的 `startGameNow` 由 setup store 的闸口另行挡下。
 *
 * 抽成组合函数而不是写在 `DecisionQueue.vue`：后者已顶到 1605 行上限。
 */
export function useOnlineStartGate(): {
  onlineStartPanel: ComputedRef<OnlineStartPanel | null>
  onOnlineStartClick: () => void
} {
  const setup = useSetupStore()
  const hotseat = useHotseatStore()
  const online = useOnlineStore()
  const ui = useUiStore()

  const onlineStartPanel = computed<OnlineStartPanel | null>(() => {
    if (!online.active || online.stage !== 'setup' || !online.host) return null
    if (online.isObserver || setup.finished) return null
    /*
     * 2v2 空席未补：底栏正文已经在等「四席全部落座」，开局按钮不能先亮。
     * 旧逻辑只判两面确认，四个席位只有两人时也能亮灯并收束。
     */
    if (!online.teamRosterFull) {
      return {
        kind: 'blocked',
        label: '开始游戏',
        note: '2v2 需要四席全部落座，等待空席补位后才能开始游戏',
      }
    }
    const peer: 'axis' | 'soviet' = hotseat.viewerSide === 'axis' ? 'soviet' : 'axis'
    const peerName = peer === 'axis' ? '轴心国' : '苏联'
    const peerConfirmed = setup.setupSideConfirmed[peer] === true
    const mySide = hotseat.viewerSide
    const myConfirmed = mySide !== null && setup.setupSideConfirmed[mySide] === true
    /*
     * 游标还在对方身上：此刻房主的按钮只能是「等对方布设」。
     * 不能先报「本方还有待落位项」——后手方此时本就没轮到，那样提示会让人以为
     * 现在该自己落位（2026-12-05 实测：房主是苏联、轴心先布时被误报）。
     */
    if (setup.setupSideCursor === peer) {
      return {
        kind: 'waiting',
        label: '开始游戏',
        note: `${peerName}正在布设本方；双方确认后这枚按钮才会亮`,
      }
    }
    // 本方还有待落位项（含本方飞机/卡车/SP 归属）⇒ 不能开局
    if (mySide !== null && setup.sidePendingCount(mySide) > 0) {
      return { kind: 'blocked', label: '开始游戏', note: '本方还有待落位项：落满后才能开始' }
    }
    const blocker = setup.currentSideSetupBlocker
    if (blocker !== null) return { kind: 'blocked', label: '开始游戏', note: blocker.detail }
    if (!peerConfirmed) {
      return {
        kind: 'waiting',
        label: '开始游戏',
        note: `${peerName}还在布设本方；双方确认后这枚按钮才会亮`,
      }
    }
    /*
     * 对方先确认时游标会回到本方：此时本方可能还没点「确认」，不能提前亮灯。
     * 2v2 同方两席只有初设席能写，所以提示分「自己点」与「等同方初设席」两种。
     */
    if (!myConfirmed) {
      return {
        kind: 'waiting',
        label: '开始游戏',
        note: online.isSetupSeat
          ? '本方初设尚未确认：先点「确认」交棒，双方都确认后才亮'
          : '本方初设尚未确认：等同方初设席点「确认」，双方都确认后才亮',
      }
    }
    return { kind: 'ready', label: '开始游戏', note: '双方初设已确认：点此收束并进入第一阶段' }
  })

  function onOnlineStartClick(): void {
    const panel = onlineStartPanel.value
    if (panel === null) return
    if (panel.kind !== 'ready') {
      ui.pushToast('warning', panel.note)
      return
    }
    if (!setup.startGameNow()) {
      ui.pushToast('warning', setup.lastAction?.detail ?? '无法开局：请检查初设')
    }
  }

  /** 对方确认的瞬间给房主一个提示：按钮从 waiting 变 ready，很容易被忽略 */
  watch(
    () => onlineStartPanel.value?.kind,
    (kind, previous) => {
      if (kind === 'ready' && previous === 'waiting') {
        ui.pushToast('success', '双方初设已确认：可以点「开始游戏」了')
      }
    },
  )

  return { onlineStartPanel, onOnlineStartClick }
}

export interface OnlineStartPanel {
  kind: 'ready' | 'waiting' | 'blocked'
  label: string
  note: string
}
