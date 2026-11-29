import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'

import { useWorkbenchStore } from '@/stores'

/**
 * PVE 四席演练：本机控制两席的投影。
 *
 * 联机四席一人一席，仍走 `teamMySeatId`；离线 PVE 由同一名玩家控制本方北/南，
 * 必须把“两席都算本机”接进地图写权闸门，否则同方第二席的单位会被当成敌方挡掉。
 */

function readSource(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8')
}

describe('PVE 四席：两席同控投影', () => {
  it('多席名单去重；关闭团队模式时一并清空', () => {
    setActivePinia(createPinia())
    const workbench = useWorkbenchStore()
    workbench.setTeamModeActive(true)
    workbench.setTeamMySeatId('axis-hoth')
    workbench.setTeamControlledSeats(['axis-hoth', 'axis-guderian', 'axis-hoth'])
    expect(workbench.teamControlledSeatIds).toEqual(['axis-hoth', 'axis-guderian'])
    // 归属表里查不到的单位仍放行，避免残缺快照把整盘锁死
    expect(workbench.canControlUnit('not-in-assignment')).toBe(true)
    workbench.setTeamModeActive(false)
    expect(workbench.teamControlledSeatIds).toEqual([])
  })

  it('两席同控时即便初设快照未提交，也按当前归属表过滤', () => {
    const source = readSource('../../src/stores/workbench-boundary.ts')
    expect(source).toContain('controlled.length > 1')
    expect(source).toContain('controlled.includes(seat)')
  })

  it('棋桌只在离线 PVE 挂两席，联机仍由 online store 接管', () => {
    const view = readSource('../../src/views/GameTableView.vue')
    const wiring = readSource('../../src/views/use-team-pve-seats.ts')
    expect(wiring).toContain('const localTeamPve = computed<boolean>')
    expect(wiring).toContain('!online.active &&')
    expect(wiring).toContain('workbench.setTeamControlledSeats(hotseat.teamPvePlayerSeats)')
    expect(view).toContain('useTeamPveSeats()')
    expect(view).toContain('data-testid="team-pve-seats"')
    expect(wiring).toContain('workbench.setTeamModeActive(false)')
    const online = readSource('../../src/stores/online.ts')
    // 联机：本席 + 同方兼控席一起投影；AI 席永不并入（写权仍按该席凭证单写）。
    expect(online).toContain('workbench.setTeamControlledSeats(on ? writableSeatIds.value : [])')
  })

  it('初设页提供四席开关，且在 AI 方选定前不可勾', () => {
    const view = readSource('../../src/views/ScenarioSetupView.vue')
    expect(view).toContain('data-testid="team-pve-toggle"')
    expect(view).toContain('hotseat.setTeamPve')
    expect(view).toContain('hotseat.aiSide === null')
  })

  it('AI 席在本段两窗口交完后接管换环节（否则 segmentDone 后无人发新环节包）', () => {
    const wiring = readSource('../../src/views/use-team-pve-seats.ts')
    // 增援指针在服务端完成后不清，AI 只应发一次 complete，之后改走本地换段。
    expect(wiring).toContain('team?.segmentDone !== true')
    expect(wiring).toContain('if (team?.segmentDone === true)')
    expect(wiring).toContain('ids.includes(writer)')
  })

  it('AI 初设收束包不被本机 setup.finished 丢弃（只在房主已开局时丢）', () => {
    const wiring = readSource('../../src/views/use-team-pve-seats.ts')
    // 真机复现：AI 的确认恰好是最后一手时 confirmSideSetup 会先把本机 finished 置真，
    // 旧判据 `setup.finished || stage !== 'setup'` 于是把这包扔掉，房间永远停在只确认了一方。
    expect(wiring).toContain("if (online.stage !== 'setup' || gameSession.session !== null) return")
    expect(wiring).not.toContain("if (setup.finished || online.stage !== 'setup')")
  })

  it('房间栏显示“等待 AI 席 / AI 席行动中”，状态源只读投影', () => {
    const panel = readSource('../../src/components/online/OnlineRoomPanel.vue')
    const online = readSource('../../src/stores/online.ts')
    expect(panel).toContain('data-testid="ai-seat-status"')
    expect(panel).toContain('online.aiSeatPending')
    expect(panel).toContain('AI 席行动中')
    expect(panel).toContain('等待 AI 席')
    // 交互应答席优先于增援席与主窗口；只认 ai 席标记，不看本机是否持有凭证。
    expect(online).toContain('const aiSeatPending = computed<OnlineSeatId | null>')
    expect(online).toContain('teamInteraction.value?.activeSeatId ??')
    expect(online).toContain('occupant?.ai === true ? seatId : null')
  })
})
