import { createPinia, setActivePinia } from 'pinia'
import { expect, it } from 'vitest'
import { createAiMemory, runAiStep } from '@/ai/driver'

import { counterImageUrl, tokenImageUrl } from '@/render/token-images'
import {
  useGameSessionStore,
  useHotseatStore,
  useMapViewStore,
  useSetupStore,
  useWorkbenchStore,
} from '@/stores'
import { applyOnlineState, captureOnlineState } from '@/stores/online-snapshot'

import { aircraftRecord, groundRecord, placeAir, placeGround } from '../flows/sop-harness'

const target = { col: 24, row: 24 }
const base = { col: 24, row: 23 }
const division = 'su-infantry-ru-38-rifle-div'

it.each([false, true])(
  'PvE 剧本 1 的 24.24 第 38 步兵师遭低空扫射 DG 后仍显示本师的战斗面（堆叠 %s）',
  (stacked) => {
    setActivePinia(createPinia())
    const w = useWorkbenchStore()
    const hotseat = useHotseatStore()
    const map = useMapViewStore()
    const setup = useSetupStore()
    const session = useGameSessionStore()
    hotseat.setMode('pve')
    hotseat.setAiSide('soviet')
    expect(w.setSeed(12345)).toBe(true)
    expect(setup.enterSetup('1')).toBe(true)
    const memory = createAiMemory()
    for (let i = 0; i < 4 && setup.setupSideCursor === 'soviet'; i++)
      runAiStep({ workbench: w, session, setup }, { memory, control: 'soviet' })
    expect(setup.setupSideCursor).toBe('axis')
    expect(setup.presetSelfSetupNow({ onlySide: 'axis' }).remaining).toBe(0)
    expect(setup.startGameNow()).toBe(true)
    w.setActiveSide('axis')
    hotseat.setViewerSide('axis')
    w.setPhase('movement')
    w.setSegmentStepIndex(
      w.playerSegmentSteps.findIndex((s) => s.id === 'movement.modeAndMovement'),
    )
    // 保留全剧本的苏军初设。仅在邻格补充德军基地、观察员和执行扫射的飞机。
    w.setAirActive(true)
    placeGround(
      w,
      groundRecord('axis', (r) => r.noncombatKind === 'air_base'),
      base,
      'axis',
      'base',
    )
    placeGround(
      w,
      groundRecord('axis', (r) => r.isCombat === true),
      base,
      'axis',
      'spotter',
    )
    const original = w.units.find((u) => u.unitId === division)!
    expect(original.hex).toEqual(target)
    expect(w.units.filter((u) => u.hex.col === 24 && u.hex.row === 24)).toHaveLength(1)
    const second = w.units.find((u) => u.unitId === 'su-infantry-ru-158-rifle-div')!
    if (stacked) {
      // 模拟后续回合两师同格。预备师先入数组，战斗模式的第 38 师为公开顶牌。
      second.hex = { ...target }
      second.mode.mode = 'reserve'
    }
    placeAir(
      w,
      aircraftRecord(
        'axis',
        (r) => (r.barrageStrength ?? 0) > 0 && r.airAbilities?.canHipShoot === true,
      ),
      base,
      'axis',
      'bomber',
    )
    function checkTarget(dg: boolean, view = map) {
      const atTarget = view.overlay.tokens.filter(
        (t) => t.hex.col === 24 && t.hex.row === 24 && t.side === 'soviet',
      )
      expect(atTarget).toHaveLength(1)
      expect(atTarget[0]).toMatchObject({
        id: original.instanceId,
        unitId: division,
        face: 'combat',
        label: '11-1-1',
        dg,
      })
      expect(tokenImageUrl(atTarget[0]!)).toBe(counterImageUrl('soviet', 'Ru_38_Inf_Div_F.png'))
    }
    checkTarget(false)
    expect(map.openUnitContext(target, original.instanceId, { x: 0, y: 0 })).toBe(true)
    expect(map.openContextAction(original.instanceId, 'ops.hipShoot')).toBe(true)
    w.toggleAirMissionUnit('bomber')
    w.barrageInputs = { ...w.barrageInputs, hasSpotter: true }
    expect(map.advanceOpsFlow()).toBe(true)
    expect(w.settleAirMissionNow()).toBe(true)
    expect(w.barrageState?.finished).toBe(true)
    checkTarget(true)
    const state = captureOnlineState({ session, workbench: w, hotseat, setup })
    if (state.stage !== 'game') throw new Error('没有对局快照')
    w.restoreBoard(JSON.parse(JSON.stringify(w.snapshotBoard())))
    checkTarget(true)
    hotseat.setViewerSide('soviet')
    expect(map.overlay.tokens.find((t) => t.id === original.instanceId)).toMatchObject({
      label: '11-1-1',
      dg: true,
    })
    expect(map.overlay.tokens.find((t) => t.id === second.instanceId)).toMatchObject({
      label: '12-2-2',
      dg: stacked,
    })
    // 用新客户端读房间快照，不能依赖发起方的本地渲染缓存。
    setActivePinia(createPinia())
    const guest = {
      session: useGameSessionStore(),
      workbench: useWorkbenchStore(),
      hotseat: useHotseatStore(),
      setup: useSetupStore(),
    }
    applyOnlineState(guest, state, 'axis')
    checkTarget(true, useMapViewStore())
    if (stacked) {
      guest.workbench.units = guest.workbench.units.filter(
        (u) => u.instanceId !== original.instanceId,
      )
      expect(guest.hotseat.visibleUnitIdsInHex(target)).toEqual([second.instanceId])
    }
  },
  20000,
)
