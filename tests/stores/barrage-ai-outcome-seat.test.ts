import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { mapLayers } from '@/data'
import type { HexRef } from '@/data'
import { HEX_DIRECTIONS, isOnMap, neighbor } from '@/engine/hex-geometry'
import { createAiMemory, runAiStep, snapshotOf, type AiContext } from '@/ai/driver'
import { decideAiAction } from '@/ai/policy'
import {
  actionGateOf,
  toConsoleUnit,
  unitChoices,
  useGameSessionStore,
  useSetupStore,
  useWorkbenchStore,
  type ActionKey,
  type ConsolePhase,
} from '@/stores'

/**
 * 10.0a：炮击的**列横移与战果**都归**目标席** ⇒ AI 控制目标方时必须在 shifts / outcome 步作答
 *
 * 修前 `decideBarrageSettlement` 两步都按 `control.activeSide` 判：真人炮击、AI 守目标席时 AI
 * 被当成“非行动方”直接 wait，交互永远停在 outcome（真机 smoke 复现：
 * 交互建立后 AI 一笔不写，`barrageFinished` 一直为 false）；`shifts` 步同病，且它是**必经步**，
 * 于是整局停在炮击（用户 2026-11-30 报障）。
 * 本用例钉住三件事（都用真实 store 的 `snapshotOf` 投影，不手搓快照）：
 *   · 控制目标方 ⇒ shifts 返回 `barrageShifts`、outcome 返回 `barrageOutcome`（哪怕它此刻不是行动方）；
 *   · 只控制行动方（炮击方）⇒ 两步都按 wait 交给目标席，不代答；
 *   · 控制双方 ⇒ 由 AI 收口；简化档（baseline）与完整档同口径。
 */

const newStore = () => {
  setActivePinia(createPinia())
  return useWorkbenchStore()
}

function goToActionStep(
  store: {
    phase: ConsolePhase
    playerSegmentSteps: readonly { id: string }[]
    setSegmentStepIndex(index: number): boolean
  },
  key: ActionKey,
): void {
  const allowed = actionGateOf(key)
    .where.filter((item) => item.phase === store.phase)
    .map((item) => item.segment)
  const index = store.playerSegmentSteps.findIndex((step) => allowed.includes(step.id))
  if (index < 0) throw new Error(`${store.phase} 段没有允许 ${key} 的环节`)
  if (!store.setSegmentStepIndex(index)) throw new Error(`进入环节失败（${key}）`)
}

/** 目标格：六邻皆图内 */
const TARGET_HEX: HexRef = (() => {
  const found = mapLayers.hexes.find((hex) => {
    const ref = { col: hex.col, row: hex.row }
    return HEX_DIRECTIONS.every((direction) => {
      const candidate = neighbor(ref, direction)
      return (
        isOnMap(candidate) &&
        mapLayers.hexes.some((item) => item.col === candidate.col && item.row === candidate.row)
      )
    })
  })
  if (found === undefined) throw new Error('地图上找不到六邻皆图内的格')
  return { col: found.col, row: found.row }
})()

/** 参炸格：目标格的图内邻格（射程 1 恒合法） */
const FIRING_HEX: HexRef = (() => {
  for (const direction of HEX_DIRECTIONS) {
    const candidate = neighbor(TARGET_HEX, direction)
    if (
      isOnMap(candidate) &&
      mapLayers.hexes.some((item) => item.col === candidate.col && item.row === candidate.row)
    ) {
      return candidate
    }
  }
  throw new Error('目标格没有图内邻格')
})()

function heavyArtilleryRecord(): ReturnType<typeof unitChoices>[number] {
  const found = unitChoices('axis').find(
    (record) => record.isCombat === true && (record.factors?.combat?.barrage ?? 0) >= 30,
  )
  if (found === undefined) throw new Error('轴心国单位库中没有轰炸值 ≥30 的火炮')
  return found
}

function defenderRecord(): ReturnType<typeof unitChoices>[number] {
  const found = unitChoices('soviet').find((record) => record.isCombat === true)
  if (found === undefined) throw new Error('苏联单位库中没有战斗单位')
  return found
}

/** ③横移 ⇒ 停在 ④掷骰 */
function driveToDice(store: ReturnType<typeof newStore>): void {
  expect(store.confirmBarrageShiftsStep()).toBe(true)
  expect(store.barrageState?.step).toBe('dice')
}

/** 苏方炮击、轴心为守的炮击，停在 outcome 步（骰面固定 12 + 4） */
function openOutcome(): { workbench: ReturnType<typeof newStore>; ctx: AiContext } {
  const store = openShifts()
  driveToDice(store)
  store.barrageInputs.die = 12
  store.barrageInputs.halfDie = 4
  expect(store.rollBarrageDiceStep()).toBe(true)
  expect(store.barrageState?.step).toBe('outcome')
  return {
    workbench: store,
    ctx: { workbench: store, session: useGameSessionStore(), setup: useSetupStore() },
  }
}

/** 苏方炮击、轴心为守的炮击，停在 shifts 步（列横移仍归目标席，10.0a） */
function openShifts(): ReturnType<typeof newStore> {
  const store = newStore()
  store.setPhase('combat')
  goToActionStep(store, 'barrage.declare')
  store.setBarrageActive(true)
  for (let i = 0; i < 2; i++) {
    store.units.push(
      toConsoleUnit({
        record: heavyArtilleryRecord(),
        instanceId: `art-${i}`,
        hex: FIRING_HEX,
        side: 'axis',
      }),
    )
    store.toggleBarrageUnit(`art-${i}`)
  }
  store.units.push(
    ...['def-1', 'def-2', 'def-3'].map((instanceId) =>
      toConsoleUnit({
        record: defenderRecord(),
        instanceId,
        hex: TARGET_HEX,
        side: 'soviet',
      }),
    ),
  )
  store.battleTarget = { hex: TARGET_HEX, defenderIds: [] }
  if (!store.beginBarrageNow()) {
    throw new Error(
      `beginBarrageNow refused: error=${JSON.stringify(store.barrageError)} ` +
        `refusal=${JSON.stringify(store.actionRefusal)}`,
    )
  }
  const id = `bd-${store.spDumps.length}`
  store.spDumps.push({ id, hex: FIRING_HEX, side: store.activeSide, sp: 0, t: 20 })
  expect(store.pickBarrageSupplyDump(id)).toBe(true)
  const group = store.groupOfUnit(store.units.find((unit) => unit.side === store.activeSide)!)
  if (group !== null) store.setDumpPanzerGroupNow(id, group)
  expect(store.confirmBarrageSupplyStep()).toBe(true)
  expect(store.barrageState?.step).toBe('shifts')
  return store
}

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('10.0a：炮击战果由目标席作答（AI 应答席）', () => {
  it('AI 只控制目标方（此刻不是行动方）⇒ 必须在 outcome 步作答', () => {
    const { ctx } = openOutcome()
    const snap = snapshotOf(ctx, createAiMemory(), 'soviet')
    expect(snap.barrage.state?.step).toBe('outcome')
    // 本次炮击由轴心发起 ⇒ 苏方是目标方；它此刻确实不是 activeSide。
    expect(snap.control.activeSide).toBe(false)
    expect(snap.control.defender).toBe(true)
    expect(decideAiAction(snap).kind).toBe('barrageOutcome')
  })

  it('AI 只控制炮击方 ⇒ 仍按 wait 把 outcome 交给目标席', () => {
    const { ctx } = openOutcome()
    const snap = snapshotOf(ctx, createAiMemory(), 'axis')
    expect(snap.control.activeSide).toBe(true)
    expect(snap.control.defender).toBe(false)
    expect(decideAiAction(snap).kind).toBe('wait')
  })

  it('AI 控制双方 ⇒ 由 AI 分配战果收口', () => {
    const { ctx } = openOutcome()
    const snap = snapshotOf(ctx, createAiMemory(), 'both')
    expect(snap.control.defender).toBe(true)
    expect(decideAiAction(snap).kind).toBe('barrageOutcome')
  })
})

/**
 * 10.0a：**列横移与战果都归目标席**（联机 `teamBarrageActiveSeat` 同口径）
 *
 * 修前 `shifts` 步被当成“发起方动作”（只看 `control.activeSide`）：目标席是 AI 时它一直
 * wait，联机/单机都没有人去点这一步 ⇒ 整局停在炮击（用户 2026-11-30 报障）。
 */
describe('10.0a：列横移由目标席作答（AI 应答席）', () => {
  it('AI 只控制目标方 ⇒ 必须在 shifts 步作答，并能真正推进到掷骰', () => {
    const store = openShifts()
    const ctx: AiContext = {
      workbench: store,
      session: useGameSessionStore(),
      setup: useSetupStore(),
    }
    const snap = snapshotOf(ctx, createAiMemory(), 'soviet')
    expect(snap.barrage.state?.step).toBe('shifts')
    expect(snap.control.activeSide).toBe(false)
    expect(snap.control.defender).toBe(true)
    expect(decideAiAction(snap).kind).toBe('barrageShifts')
    const step = runAiStep(ctx, { memory: createAiMemory(), control: 'soviet' })
    expect(step.ok, `AI 目标席应当能确认列横移：${step.reason ?? ''}`).toBe(true)
    expect(store.barrageState?.step).toBe('dice')
  })

  it('AI 只控制炮击方 ⇒ 不代答目标席的横移，按 wait 交回', () => {
    const store = openShifts()
    const ctx: AiContext = {
      workbench: store,
      session: useGameSessionStore(),
      setup: useSetupStore(),
    }
    const snap = snapshotOf(ctx, createAiMemory(), 'axis')
    expect(snap.control.activeSide).toBe(true)
    expect(snap.control.defender).toBe(false)
    expect(decideAiAction(snap).kind).toBe('wait')
    expect(store.barrageState?.step).toBe('shifts')
  })

  it('简化档（baseline）同口径：目标席仍作答，不因档位退化而卡住', () => {
    const store = openShifts()
    const ctx: AiContext = {
      workbench: store,
      session: useGameSessionStore(),
      setup: useSetupStore(),
    }
    const snap = snapshotOf(ctx, createAiMemory(), 'soviet')
    expect(decideAiAction({ ...snap, aiProfile: 'baseline' }).kind).toBe('barrageShifts')
  })
})
