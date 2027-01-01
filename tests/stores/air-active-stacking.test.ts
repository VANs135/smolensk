import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { useHotseatStore, useSetupStore, useWorkbenchStore } from '@/stores'
import {
  CORE_HEX,
  NEAR_HEX,
  airBaseRecord,
  aircraftRecord,
  bomberRecord,
  fighterRecord,
  label,
  placeAir,
  placeGround,
} from '../flows/sop-harness'

beforeEach(() => {
  setActivePinia(createPinia())
  useHotseatStore().setMode('solo')
})

function scenarioThree() {
  const setup = useSetupStore()
  setup.selectScenario('3')
  const board = useWorkbenchStore()
  const rows = setup.airPlanOf('axis')!.placements
  const faces = rows.flatMap((row) =>
    setup
      .pendingAirFaces('axis', row.entryIndex)
      .map((face) => ({ ...face, entryIndex: row.entryIndex })),
  )
  return { setup, board, rows, faces, active: faces.filter((face) => face.status === 'active') }
}

describe('14.2a 初设的激活飞机上限', () => {
  it.each([1, 2])('%i 级基地：跨机型累计，超限不消耗这一枚，仍能改放或入盒', (level) => {
    const { setup, board, active, faces } = scenarioThree()
    const base = board.airBases.find((b) => b.side === 'axis' && b.level === level)!
    const target = base.hex
    const arm = (face: (typeof active)[number]) => {
      expect(setup.beginAirPlacement('axis', face.entryIndex, face.status, face.reduced)).toBe(true)
    }
    for (const face of active.slice(0, level + 4)) {
      arm(face)
      setup.placeAtHex(target)
      expect(setup.lastAction?.ok).toBe(true)
    }
    const extra = active[level + 4]!
    arm(extra)
    const before = setup.pendingAirFaces('axis', extra.entryIndex)
    setup.placeAtHex(target)
    expect(setup.lastAction).toMatchObject({ ok: false, rule: '14.2a' })
    expect(board.onMapAirUnits).toHaveLength(level + 4)
    expect(setup.pendingAirFaces('axis', extra.entryIndex)).toEqual(before)
    expect(setup.placing?.candidates).not.toContainEqual(target)
    expect(setup.placeAirInOffMapBoxNow('axis', extra.entryIndex, extra.faceIndex)).toBe(true)
    arm(faces.find((f) => f.status === 'inactive')!)
    expect(setup.placing?.candidates).toContainEqual(target)
    setup.placeAtHex(target)
    expect(board.onMapAirUnits.at(-1)?.airStatus).toBe('inactive')
    const id = board.onMapAirUnits[0]!.instanceId
    expect(setup.moveSetupAirToBoxNow(id)).toBe(true)
    arm(active[level + 5]!)
    expect(setup.placing?.candidates).toContainEqual(target)
    setup.placeAtHex(target)
    expect(board.onMapAirUnits.filter((a) => a.airStatus === 'active')).toHaveLength(level + 4)
  })

  it('专规 1.4a：同一个图外机场能放下全部激活飞机', () => {
    const { setup, board, active } = scenarioThree()
    expect(active.length).toBeGreaterThan(7)
    for (const f of active)
      expect(setup.placeAirInOffMapBoxNow('axis', f.entryIndex, f.faceIndex)).toBe(true)
    expect(board.airBoxMembers).toHaveLength(active.length)
    expect(board.onMapAirUnits).toHaveLength(0)
    expect(board.airUnits.every((a) => a.airStatus === 'active')).toBe(true)
  })

  it('批量初设按目标格合计，不能先落下一部分再拒绝', () => {
    const { setup, board, rows } = scenarioThree()
    for (const row of rows) setup.setAirChoice(row.entryIndex, label(row.candidates[0]!))
    expect(setup.runAirSetup('axis')).toBe(false)
    expect(setup.lastAction?.rule).toBe('14.2a')
    expect(board.airUnits).toHaveLength(0)
  })
})

function transferBoard(count: number) {
  const board = useWorkbenchStore()
  board.setPhase('movement')
  board.setActiveSide('axis')
  board.setAirActive(true)
  placeGround(board, airBaseRecord(1), CORE_HEX, 'axis', 'target')
  placeGround(board, airBaseRecord(1), NEAR_HEX, 'axis', 'origin')
  for (let i = 0; i < count; i++)
    placeAir(board, fighterRecord('axis'), CORE_HEX, 'axis', 'resident-' + i)
  return board
}

describe('14.2a 飞机返回图内基地', () => {
  it('三级机场第八架不能手动激活，入盒后可激活，未激活飞机不占机位', () => {
    const board = transferBoard(7)
    board.units.find((unit) => unit.instanceId === 'target')!.noncombatLevel = 3
    placeAir(board, fighterRecord('axis'), CORE_HEX, 'axis', 'extra', 'inactive')
    expect(board.toggleAirUnitStatus('extra')).toBe(false)
    expect(board.airUnits.at(-1)?.airStatus).toBe('inactive')
    board.setAirInBoxMembership('extra', true)
    expect(board.toggleAirUnitStatus('extra')).toBe(true)
    expect(board.toggleAirUnitStatus('resident-0')).toBe(true)
    expect(board.toggleAirUnitStatus('resident-0')).toBe(true)
  })

  it('14.11 多机转场只能整批落位，按落地后的状态计数', () => {
    const board = transferBoard(4)
    placeAir(board, fighterRecord('axis'), NEAR_HEX, 'axis', 'a')
    placeAir(board, fighterRecord('axis'), NEAR_HEX, 'axis', 'b')
    placeAir(board, bomberRecord('axis'), NEAR_HEX, 'axis', 'c')
    expect(board.beginTransferNow('base', 'origin', false)).toBe(true)
    expect(board.toggleTransferAircraft('a')).toBe(true)
    expect(board.toggleTransferAircraft('b')).toBe(true)
    expect(board.completeTransferToBaseNow(CORE_HEX)).toBe(false)
    expect(board.transferBaseCandidates).not.toContainEqual(CORE_HEX)
    expect(
      board.airUnits
        .slice(-3)
        .every((a) => a.hex.col === NEAR_HEX.col && a.hex.row === NEAR_HEX.row),
    ).toBe(true)
    board.toggleTransferAircraft('b')
    board.toggleTransferAircraft('c')
    expect(board.completeTransferToBaseNow(CORE_HEX)).toBe(true)
    expect(board.airUnits.at(-1)?.airStatus).toBe('inactive')
    expect(board.airUnits.at(-3)?.hex).toEqual(CORE_HEX)
  })

  it('1.4a 从盒内转入满员基地被拒，仍在原盒', () => {
    const board = transferBoard(5)
    const fighter = aircraftRecord(
      'axis',
      (a) => a.aircraftType === 'F' && (a.rangeHexes ?? 0) >= 41,
    )
    placeAir(board, fighter, CORE_HEX, 'axis', 'box')
    board.setAirInBoxMembership('box', true)
    expect(board.transferAircraftNow('box', label(CORE_HEX))).toBe(false)
    expect(board.airBoxMembers).toContain('box')
    expect(board.onMapAirUnits).toHaveLength(5)
  })

  it('1.6c 返场前检查简易机场的四架上限，保留死亡堆记录', () => {
    const board = transferBoard(4)
    board.airstripBaseIds = ['target']
    const dead = placeAir(board, fighterRecord('axis'), NEAR_HEX, 'axis', 'dead')
    board.airUnits.pop()
    board.deadPile.push(dead)
    expect(board.returnFromDeadPileNow({ instanceId: 'dead', hexText: label(CORE_HEX) })).toBe(
      false,
    )
    expect(board.deadPile.map((u) => u.instanceId)).toContain('dead')
    expect(board.airUnits).toHaveLength(4)
  })
})
