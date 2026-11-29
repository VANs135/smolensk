import { watch } from 'vue'

import type { useGameSessionStore } from '@/stores/session'
import type { useWorkbenchStore } from '@/stores/workbench'

/**
 * 自动存档：只在**回合/阶段切换**时写一次现有存档槽（用户 2026-11-27 口径）。
 *
 * 不做高频自动存，也不另开槽；战斗未结算等原因导致捕获失败时静默跳过，
 * 下一次回合/阶段边界会再试。手动存档随时可用，仍是同一个槽。
 */
export function useAutosave(
  gameSession: ReturnType<typeof useGameSessionStore>,
  workbench: ReturnType<typeof useWorkbenchStore>,
): void {
  watch(
    () => `${String(workbench.turn)}|${String(workbench.phase)}`,
    (next, previous) => {
      if (previous === undefined || next === previous) return
      if (gameSession.session === null || workbench.saveBlockedReason !== null) return
      gameSession.autoSaveNow()
    },
    { flush: 'post' },
  )
}
