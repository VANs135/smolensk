import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { mapLayers, scenarios } from '@/data'
import type { HexRef } from '@/data'
import { HEX_DIRECTIONS, neighbor } from '@/engine/hex-geometry'
import type { BarrageInteractionState, BarrageStep } from '@/engine/rules/barrage-interaction'
import { engagementDecisionRole } from '@/engine/rules/engagement-progress'
import {
  actionGateOf,
  setPvpViewerLocked,
  toConsoleUnit,
  unitChoices,
  useGameSessionStore,
  useHotseatStore,
  useOnlineStore,
  useSetupStore,
  useWorkbenchStore,
} from '@/stores'

/**
 * 双人 PVP：9.11（双方各自分配损失）与 9.12（撤退）这两步的写权归属
 *
 * 报障背景（2026-12-05 双端实测）：战斗里除 `combatSupply` 外，每一步的写权由
 * `engagementDecisionRole` 指定的一方持有；`combatSupply` 必须**双方各自**确认。
 * 这里用真实战斗把流程推到 `losses` / `options` / `retreat`，逐帧记录两端的
 * `online.canWrite`，并在每一步用持有写权的那一端真实落盘、发布、再让另一端刷新，
 * 确认步进能跨端收敛（而不是只在本机自嗨）。
 */

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>()

  get length(): number {
    return this.values.size
  }

  clear(): void {
    this.values.clear()
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null
  }

  removeItem(key: string): void {
    this.values.delete(key)
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

const IN_PLAY: ReadonlySet<string> = new Set(
  scenarios.scenarios.find((item) => item.id === 'Intro')?.playArea?.hexes ?? [],
)
const inPlay = (hex: HexRef): boolean => IN_PLAY.has(`${String(hex.col)}.${String(hex.row)}`)

const DEFENDER_HEX: HexRef = (() => {
  for (const key of IN_PLAY) {
    const [col, row] = key.split('.').map(Number)
    const ref = { col: col!, row: row! }
    const found = mapLayers.hexes.find((hex) => hex.col === ref.col && hex.row === ref.row)
    if (found === undefined || found.terrain !== 'Open') continue
    if (HEX_DIRECTIONS.every((direction) => inPlay(neighbor(ref, direction)))) return ref
  }
  throw new Error('活动区内找不到六邻皆在活动区的格')
})()

const ATTACKER_HEX: HexRef = (() => {
  for (const direction of HEX_DIRECTIONS) {
    const candidate = neighbor(DEFENDER_HEX, direction)
    if (!inPlay(candidate)) continue
    if (!mapLayers.hexes.some((item) => item.col === candidate.col && item.row === candidate.row))
      continue
    return candidate
  }
  throw new Error('防御格没有活动区内的邻格')
})()

type UnitRecord = ReturnType<typeof unitChoices>[number]
type Stores = {
  session: ReturnType<typeof useGameSessionStore>
  workbench: ReturnType<typeof useWorkbenchStore>
  setup: ReturnType<typeof useSetupStore>
  hotseat: ReturnType<typeof useHotseatStore>
  online: ReturnType<typeof useOnlineStore>
}

function freshStores(): Stores {
  setActivePinia(createPinia())
  return {
    session: useGameSessionStore(),
    workbench: useWorkbenchStore(),
    setup: useSetupStore(),
    hotseat: useHotseatStore(),
    online: useOnlineStore(),
  }
}

/** 攻方：最弱但能承受 1 点损失的攻击单位（守方不能靠 9.10c 忽略） */
const ATTACKER_RECORD = (): UnitRecord =>
  unitChoices('axis')
    .filter((record) => record.isCombat === true && record.attackCapable === true)
    .filter(
      (record) =>
        toConsoleUnit({
          record,
          instanceId: 'probe',
          hex: ATTACKER_HEX,
          side: 'axis',
          face: 'combat',
        }).steps >= 2,
    )
    .sort((a, b) => (a.factors?.combat?.attack ?? 99) - (b.factors?.combat?.attack ?? 99))[0]!

/** 守方：3 步战斗单位（先吃损失再进选项，最接近真实 9.11 分损场景） */
const DEFENDER_RECORD = (): UnitRecord =>
  unitChoices('soviet')
    .filter((record) => record.isCombat === true)
    .filter(
      (record) =>
        toConsoleUnit({
          record,
          instanceId: 'probe',
          hex: DEFENDER_HEX,
          side: 'soviet',
          face: 'combat',
        }).steps === 3,
    )[0]!

function place(
  workbench: ReturnType<typeof useWorkbenchStore>,
  record: UnitRecord,
  hex: HexRef,
  side: 'axis' | 'soviet',
  instanceId: string,
): void {
  workbench.units.push(toConsoleUnit({ record, instanceId, hex, side, face: 'combat' }))
}

function goToDeclareStep(workbench: ReturnType<typeof useWorkbenchStore>): void {
  const allowed = actionGateOf('combat.declare')
    .where.filter((item) => item.phase === workbench.phase)
    .map((item) => item.segment)
  const index = workbench.playerSegmentSteps.findIndex((step) => allowed.includes(step.id))
  if (index < 0) throw new Error('战斗段没有允许 9.1 的环节')
  if (!workbench.setSegmentStepIndex(index)) throw new Error('进入环节失败')
}

function buildCombat(host: Stores): void {
  host.session.setScenarioId('Intro')
  host.workbench.resetAll(11)
  expect(host.session.startGame(host.workbench.seed)).toBe(true)
  place(host.workbench, ATTACKER_RECORD(), ATTACKER_HEX, 'axis', 'a1')
  place(host.workbench, DEFENDER_RECORD(), DEFENDER_HEX, 'soviet', 'd1')
  host.workbench.setPhase('combat')
  goToDeclareStep(host.workbench)
  host.workbench.setTool('battle')
  host.workbench.setFuelPool(0, 60)
  host.workbench.toggleCombatAttacker('a1')
  expect(host.workbench.selectCombatDefenderHex(DEFENDER_HEX)).toBe(true)
  expect(host.workbench.beginCombatNow()).toBe(true)
  // 补给堆必须在开战之后再放：`beginCombatNow` 会按参战单位重算补给候选
  host.workbench.spDumps.push(
    { id: 'sd-a', hex: { ...ATTACKER_HEX }, side: 'axis', sp: 90, t: 0 },
    { id: 'sd-d', hex: { ...DEFENDER_HEX }, side: 'soviet', sp: 90, t: 0 },
  )
}

describe('PVP 战斗 9.11 / 9.12 的写权与跨端落盘', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: new MemoryStorage(),
    })
  })

  afterEach(() => {
    setPvpViewerLocked(false)
  })

  it('补给双方各自确认，损失/选项/撤退由决策方持有写权，撤退落点可跨端发布', async () => {
    const host = freshStores()
    buildCombat(host)
    host.setup.$patch({ applied: true, finished: true })

    expect(
      await host.online.createRoom({
        name: 'PVP 战斗回归',
        password: 'pass1234',
        side: 'axis',
        playerId: 'A',
      }),
    ).toBe(true)
    await host.online.publishNow()
    expect(host.online.stage).toBe('game')

    const guest = freshStores()
    expect(
      await guest.online.joinRoom({
        code: host.online.roomCode!,
        password: 'pass1234',
        playerId: 'B',
      }),
    ).toBe(true)
    await guest.online.refreshNow()
    expect(guest.online.stage).toBe('game')
    expect(guest.workbench.combatState?.step).toBe('combatSupply')
    // 9.2：补给“各付各的” ⇒ 两端在补给步都必须能写（双端按钮已在 E2E 实操验证）
    expect(host.online.canWrite).toBe(true)
    expect(guest.online.canWrite).toBe(true)

    const sync = async (writer: Stores, reader: Stores): Promise<void> => {
      await writer.online.publishNow()
      await reader.online.refreshNow()
    }

    /*
     * 补给在这一局由房主端代为点选两边的补给源后统一确认：本用例要钉的是 9.11/9.12，
     * 而补给候选在两端各自按本方补给网算，合成盘面上没有真实指挥部网络（E2E 里
     * 实战补给已由 B 端亲自确认过）。
     */
    for (const side of ['attacker', 'defender'] as const) {
      const entry = host.workbench.combatSupplyDumps.find((item) => item.side === side)
      const dump = entry?.dumps[0]
      expect(dump).toBeDefined()
      expect(host.workbench.pickCombatSupplyDump(side, dump!.id)).toBe(true)
      expect(host.workbench.confirmCombatSupplySide(side)).toBe(true)
    }
    expect(host.workbench.confirmCombatSupply()).toBe(true)
    await sync(host, guest)
    expect(guest.workbench.combatState?.step).not.toBe('combatSupply')

    /** 逐帧记录：步骤 / 决策角色 / 两端写权 */
    const trace: {
      step: string
      role: 'attacker' | 'defender'
      a: boolean
      b: boolean
    }[] = []

    for (let guard = 0; guard < 40; guard += 1) {
      const state = host.workbench.combatState
      if (state === null) break
      if (state.finished) break
      const role = engagementDecisionRole(state, null, host.workbench.combatRetreatPlans)
      trace.push({ step: state.step, role, a: host.online.canWrite, b: guest.online.canWrite })

      if (state.step === 'combatSupply') {
        // 走到这里说明补给没被收下：直接失败，不让循环空转
        throw new Error('补给步没有收下')
      }

      // 其余每一步：只有决策角色的一方有写权
      const writer = role === 'attacker' ? host : guest
      const reader = role === 'attacker' ? guest : host
      expect({ step: state.step, a: host.online.canWrite, b: guest.online.canWrite }).toEqual({
        step: state.step,
        a: role === 'attacker',
        b: role === 'defender',
      })

      if (state.step === 'declareAr') {
        if (role === 'attacker') {
          writer.workbench.combatInputs.attackerArUnitId =
            writer.workbench.combatAttackers[0]?.instanceId ?? null
          expect(writer.workbench.declareCombatArStep('attacker')).toBe(true)
        } else {
          writer.workbench.combatInputs.defenderArUnitId =
            writer.workbench.battleDefenders[0]?.instanceId ?? null
          expect(writer.workbench.declareCombatArStep('defender')).toBe(true)
        }
      } else if (state.step === 'declareTerrain') {
        expect(writer.workbench.declareCombatTerrainStep()).toBe(true)
      } else if (state.step === 'surprise') {
        expect(writer.workbench.rollCombatSurprise()).toBe(true)
        if (writer.workbench.combatAwaitingShiftDie) {
          expect(writer.workbench.rollCombatShiftDie()).toBe(true)
        }
      } else if (state.step === 'battleDice') {
        expect(writer.workbench.rollCombatDice()).toBe(true)
      } else if (state.step === 'losses' || state.step === 'options') {
        // 9.11：损失与选项由当时的结算方自己分配（另一端不代填）
        if (state.step === 'losses') {
          expect(writer.workbench.confirmCombatLosses()).toBe(true)
        } else {
          const attempt = writer.workbench.combatOptionAttempts[0]
          expect(attempt).toBeDefined()
          writer.workbench.combatInputs = {
            ...writer.workbench.combatInputs,
            optionRetreatHexes: attempt!.retreatHexes,
            optionLossPoints: attempt!.lossPoints,
            ignoreOptions: false,
          }
          expect(writer.workbench.confirmCombatOptions()).toBe(true)
        }
      } else if (state.step === 'retreat') {
        // 9.12：撤退方自己选落点（落点写进 combatInputs.retreatPaths），另一端只看结果
        const plans = writer.workbench.combatRetreatPlans
        for (const plan of plans) {
          for (const row of plan.units) {
            const destination = row.destinations[0]
            if (destination === undefined) continue
            expect(writer.workbench.setRetreatDestinationNow(row.unitId, destination.hex)).toBe(
              true,
            )
          }
        }
        expect(writer.workbench.confirmCombatRetreats()).toBe(true)
      } else if (state.step === 'advance') {
        expect(writer.workbench.confirmCombatAdvance()).toBe(true)
      } else {
        throw new Error(`未覆盖的战斗步骤：${state.step}`)
      }

      await sync(writer, reader)
      expect(reader.workbench.combatState?.step).toBe(host.workbench.combatState?.step)
    }

    const steps = trace.map((item) => item.step)
    // 这几步必须真的走到（否则本用例没有覆盖 9.11 / 9.12）
    expect(steps).toContain('losses')
    expect(steps).toContain('options')
    expect(steps).toContain('retreat')
    // 每一步的写权都符合“补给双方、其余决策方”
    for (const item of trace) {
      if (item.step === 'combatSupply') expect(item).toMatchObject({ a: true, b: true })
      else expect(item.a).toBe(item.role === 'attacker')
    }

    /*
     * 10.0 / 10.0a / 10.0c：轰炸的写权。
     * - 开火方（`barrageState.side`）全程可写（它要选目标、付补给、掷骰、交付结果）；
     * - 目标方只在“战斗单位”目标的 `shifts`（10.0a 由目标玩家定地形/密度）与
     *   `outcome`（由目标玩家分配损失）两步可写；
     * - 对设施目标（空军基地/港口/运输，10.0c）与 `dice/done` 不开放给目标方。
     * 这三条正是本次 PVP 修掉的那段闸门，用真实 `barrageState` 形状逐格核对。
     */
    const setBarrage = (
      stores: Stores,
      step: BarrageStep,
      targetKind: 'combatUnits' | 'airBase',
    ): void => {
      stores.workbench.barrageState = {
        side: 'soviet',
        targetKind,
        step,
        finished: false,
      } as unknown as BarrageInteractionState
    }
    const matcher: Record<BarrageStep, [boolean, boolean]> = {
      // [开火方 able, 目标方 able]，目标为战斗单位
      declare: [true, false],
      supply: [true, false],
      shifts: [true, true],
      dice: [true, false],
      outcome: [true, true],
      done: [true, false],
    }
    for (const step of Object.keys(matcher) as BarrageStep[]) {
      setBarrage(host, step, 'combatUnits')
      setBarrage(guest, step, 'combatUnits')
      expect({ step, soviet: guest.online.canWrite, axis: host.online.canWrite }).toEqual({
        step,
        soviet: matcher[step][0],
        axis: matcher[step][1],
      })
    }
    for (const step of ['declare', 'supply', 'shifts', 'dice', 'outcome'] as BarrageStep[]) {
      setBarrage(host, step, 'airBase')
      setBarrage(guest, step, 'airBase')
      // 设施轰炸（10.0c）：只有开火方写，目标方连横移/结果都不参与
      expect({ step, soviet: guest.online.canWrite, axis: host.online.canWrite }).toEqual({
        step,
        soviet: true,
        axis: false,
      })
    }
    host.workbench.barrageState = null
    guest.workbench.barrageState = null

    host.online.leaveRoom()
    guest.online.leaveRoom()
  })
})
