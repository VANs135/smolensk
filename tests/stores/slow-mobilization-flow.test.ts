import fs from 'node:fs'

import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'

import {
  toConsoleUnit,
  unitChoices,
  useGameSessionStore,
  useMapViewStore,
  useWorkbenchStore,
} from '@/stores'

/**
 * 专规 2.4 慢动员的 **store 端到端**（真实到达卡、真实单位库）
 *
 * 现行口径（v7.1，2026-11-11）：
 * - 30/28/24 集团军的师**到场即锁定**，归属来自到达卡分组（单位库没有集团军字段）；
 * - **累计解锁**：已解锁的师由算子 `locked` 旗标承载、跨回合保留；表 2-2 的日期数字是
 *   "当日再解锁几枚"，当日应解锁数 = min(当日剩余配额, 仍锁定师数)；
 * - 用户原话：「7 个师一回合动 3 个、二回合动剩下 4 个、最后日期全部可动；
 *   配额大于剩余则全部解锁」；
 * - 一次提交=整批校验：未用满 / 超当日配额 / 跨集团军 / 无归属一律拒绝，规则号 2.4；
 * - 同日重复提交不会重复拿到配额；换方往返、读档后当日去重不重置（日志随档保存）；
 * - 未达"与指挥部同一到达卡分组"判据的师不进入专规集合。
 *
 * ★ 2026-11-05 旧裁定①⑨「不要管配额、按回合能动就行、不维护累计账本」已作废
 *   （作废原因与依据见 `engine/rules/arrival.ts → slowMobilizationQuotaRemaining`）。
 *
 * 用户给的验收例子（30th 共 5 师）：7.12 选 2 ⇒ 2 可动、3 仍锁；7.15 其余 3 一并可动。
 */

const newStore = () => {
  setActivePinia(createPinia())
  // 2.4 的"本回合已解锁"从会话日志推导（不新增存档字段）⇒ 测试需要真实会话
  useGameSessionStore().startGame()
  return useWorkbenchStore()
}

const pickSovietDivision = () => {
  const record = unitChoices('soviet').find((item) => /Div/i.test(item.vassalName ?? ''))
  if (record === undefined) throw new Error('苏军单位库中没有师级记录')
  return record
}

/**
 * 进慢动员段
 *
 * 2026-12-06 用户口径：慢动员是**独立一段**（放完援军之后、重建之前），
 * 解锁的环节闸因此只在本段放行 —— 用例要解锁，先站到这一段。
 */
const armSlowSegment = (store: ReturnType<typeof useWorkbenchStore>): void => {
  const index = store.playerSegmentSteps.findIndex(
    (step) => step.id === 'reinforcement.slowMobilization',
  )
  if (index < 0) throw new Error('B 段没有慢动员环节')
  if (!store.setSegmentStepIndex(index)) throw new Error('无法进入慢动员段')
}

describe('专规 2.4：慢动员（store 流程）', () => {
  it('2.4：12 Jul 到达的 30th 集团军师到场即锁定并带归属', () => {
    const store = newStore()
    store.setActiveSide('soviet')
    store.setTurn(2)
    store.setPhase('reinforcement')
    const plan = store.arrivalPlan
    if (plan === null) throw new Error('12 Jul 应有到达计划')
    const index = plan.units.findIndex((unit) => unit.slowMobilizationArmy === '30th')
    expect(index).toBeGreaterThanOrEqual(0)
    expect(store.placeArrivalNow(index, pickSovietDivision().id)).toBe(true)

    const arrived = store.units.filter((unit) => unit.slowMobilizationArmy === '30th')
    expect(arrived.length).toBeGreaterThan(0)
    expect(arrived.every((unit) => unit.locked)).toBe(true)
  })

  it('2.4：解锁只作用于玩家选中的师，当日配额用尽后第三枚被拒', () => {
    const store = newStore()
    store.setActiveSide('soviet')
    store.setTurn(2)
    store.setPhase('reinforcement')
    const plan = store.arrivalPlan
    if (plan === null) throw new Error('12 Jul 应有到达计划')
    const indices: number[] = []
    plan.units.forEach((unit, index) => {
      if (unit.slowMobilizationArmy === '30th') indices.push(index)
    })
    expect(indices.length).toBeGreaterThanOrEqual(3)
    const record = pickSovietDivision()
    for (const index of indices) {
      expect(store.placeArrivalNow(index, record.id)).toBe(true)
    }

    const lockedIds = store.units
      .filter((unit) => unit.slowMobilizationArmy === '30th' && unit.locked)
      .map((unit) => unit.instanceId)
    expect(lockedIds.length).toBeGreaterThanOrEqual(3)

    armSlowSegment(store)
    // 12 Jul 表 2-2 只给 30th 两个配额
    expect(store.unlockSlowMobilizationNow(lockedIds[0]!)).toBe(true)
    expect(store.unlockSlowMobilizationNow(lockedIds[1]!)).toBe(true)
    expect(store.unlockSlowMobilizationNow(lockedIds[2]!)).toBe(false)

    const unlocked = store.units.filter(
      (unit) => unit.slowMobilizationArmy === '30th' && !unit.locked,
    )
    expect(unlocked.map((unit) => unit.instanceId).sort()).toEqual(
      [lockedIds[0]!, lockedIds[1]!].sort(),
    )
  })

  it('2.4：30th 共 5 师——7.12 整批选 2（剩 3 锁），7.15 再整批 3 全解锁', () => {
    const store = newStore()
    store.setActiveSide('soviet')
    store.setTurn(2)
    store.setPhase('reinforcement')
    const plan = store.arrivalPlan
    if (plan === null) throw new Error('12 Jul 应有到达计划')
    const record = pickSovietDivision()
    plan.units.forEach((unit, index) => {
      if (unit.slowMobilizationArmy === '30th')
        expect(store.placeArrivalNow(index, record.id)).toBe(true)
    })
    expect(store.slowMobilizationLockedOf('30th').length).toBe(5)
    expect(store.slowMobilizationQuotaOf('30th')).toBe(2)
    expect(store.slowMobilizationRequiredOf('30th')).toBe(2)

    armSlowSegment(store)
    const ids = store.slowMobilizationLockedOf('30th').map((unit) => unit.instanceId)
    // 超配额整批 3 枚 ⇒ 整批拒绝，规则号 2.4，账本不动
    expect(store.unlockSlowMobilizationBatch(ids.slice(0, 3))).toBe(false)
    expect(store.reinforcementError?.rule).toBe('2.4')
    expect(store.slowMobilizationLockedOf('30th').length).toBe(5)

    expect(store.unlockSlowMobilizationBatch(ids.slice(0, 2))).toBe(true)
    expect(store.slowMobilizationLockedOf('30th').length).toBe(3)

    // 同日再提交不重复给配额
    expect(store.unlockSlowMobilizationBatch(ids.slice(2, 4))).toBe(false)
    expect(store.slowMobilizationLockedOf('30th').length).toBe(3)

    // 7.15：表 2-2 当日 3；累计态由算子 locked 旗标承载，剩余 3 ⇒ 全部解锁
    store.setTurn(3)
    armSlowSegment(store)
    expect(store.slowMobilizationQuotaOf('30th')).toBe(3)
    // 配额 3 > 剩余 3？相等；剩余不足时 required 取剩余（"全部解锁"由 min 保证）
    expect(store.slowMobilizationRequiredOf('30th')).toBe(3)
    const rest = store.slowMobilizationLockedOf('30th').map((unit) => unit.instanceId)
    expect(rest.length).toBe(3)
    expect(store.unlockSlowMobilizationBatch(rest)).toBe(true)
    expect(store.slowMobilizationLockedOf('30th').length).toBe(0)
  })

  it('2.4：跨集团军一次提交被拒（同批只能同一集团军）', () => {
    const store = newStore()
    store.setActiveSide('soviet')
    store.setTurn(2)
    store.setPhase('reinforcement')
    const first = store.arrivalPlan
    if (first === null) throw new Error('12 Jul 应有到达计划')
    const record = pickSovietDivision()
    first.units.forEach((unit, index) => {
      if (unit.slowMobilizationArmy === '30th') store.placeArrivalNow(index, record.id)
    })
    armSlowSegment(store)
    // 28th 于 15 Jul 到场；换回合后两边都仍有锁定师
    store.setTurn(3)
    const second = store.arrivalPlan
    if (second === null) throw new Error('15 Jul 应有到达计划')
    second.units.forEach((unit, index) => {
      if (unit.slowMobilizationArmy === '28th') store.placeArrivalNow(index, record.id)
    })
    armSlowSegment(store)
    const a = store.slowMobilizationLockedOf('30th')[0]
    const b = store.slowMobilizationLockedOf('28th')[0]
    expect(a).toBeDefined()
    expect(b).toBeDefined()
    expect(store.unlockSlowMobilizationBatch([a!.instanceId, b!.instanceId])).toBe(false)
  })

  it('2.4：锁定的师不能开拔；换方往返后当日配额不重置，15 Jul 才放下一批', () => {
    const store = newStore()
    store.setActiveSide('soviet')
    store.setTurn(2)
    store.setPhase('reinforcement')
    const record = pickSovietDivision()
    // 表 2-2 中 30th 两批合计只有 5 个师（12 Jul 2 + 15 Jul 3）；多摆一个用于验证上限
    const ids: string[] = []
    for (let index = 0; index < 6; index += 1) {
      const unit = toConsoleUnit({
        record,
        instanceId: `ru-locked-${index}`,
        hex: { col: 36, row: 13 },
        side: 'soviet',
      })
      unit.locked = true
      unit.slowMobilizationArmy = '30th'
      ids.push(unit.instanceId)
      store.units.push(unit)
    }

    store.setPhase('movement')

    // 锁定的师不能开拔：选中 36,13 的栈即被 2.4 拦下
    store.clickHex({ col: 36, row: 13 })
    expect(store.confirmMovePick()).toBe(false)
    expect(store.moveBlocked?.rule).toBe('专规 2.4')

    store.setPhase('reinforcement')
    armSlowSegment(store)
    expect(store.unlockSlowMobilizationNow(ids[0]!)).toBe(true)
    expect(store.unlockSlowMobilizationNow(ids[1]!)).toBe(true)
    expect(store.unlockSlowMobilizationNow(ids[2]!)).toBe(false)

    // 换方往返不重置当日配额；当日配额已用满 ⇒ 本回合不再有慢动员段
    store.setActiveSide('axis')
    store.setActiveSide('soviet')
    expect(store.playerSegmentSteps.map((step) => step.id)).not.toContain(
      'reinforcement.slowMobilization',
    )
    expect(store.unlockSlowMobilizationNow(ids[2]!)).toBe(false)

    // 15 Jul：当日表值 3，剩余 4 ⇒ 应解锁 3（配额小于剩余时用满配额）
    store.setTurn(3)
    armSlowSegment(store)
    expect(store.unlockSlowMobilizationNow(ids[2]!)).toBe(true)
    expect(store.unlockSlowMobilizationNow(ids[3]!)).toBe(true)
    expect(store.unlockSlowMobilizationNow(ids[4]!)).toBe(true)
    // 第 6 个永远超出表 2-2 的合计 5（30th 再无后续批次）
    expect(store.unlockSlowMobilizationNow(ids[5]!)).toBe(false)
    expect(store.units.filter((unit) => unit.locked).map((unit) => unit.instanceId)).toEqual([
      ids[5]!,
    ])
    // 为何显式超时：该用例建会话 + 6 枚算子 + 两次推进回合，**单跑 2.0s**、并行全量负载下
    // **5.2s（曾观测到 7.5s）**，超过默认 5000ms ⇒ 会误报 `Test timed out in 5000ms`。
    // 这是**并行负载导致的测试级超时，不是规则回归**；断言一字未改，只放宽执行时间。
    // 取值 30000 与仓内同类重流程用例（`sp-ownership-load-merge`、`setup-obligations-flow`）一致。
  }, 30000)

  it('2.4：首回合（7.08）表 2-2 无配额 ⇒ 不出慢动员段，也不弹慢动员窗', () => {
    const store = newStore()
    store.setActiveSide('soviet')
    store.setTurn(1)
    store.setPhase('reinforcement')

    // 首回合晚于剧本起点、早于 7.12：即便盘上已有锁定师，也没有当日配额可解锁
    const locked = toConsoleUnit({
      record: pickSovietDivision(),
      instanceId: 'ru-slow-first-turn',
      hex: { col: 36, row: 13 },
      side: 'soviet',
    })
    locked.locked = true
    locked.slowMobilizationArmy = '30th'
    store.units.push(locked)

    expect(store.date).toBe('1941-07-08')
    expect(store.slowMobilizationRequiredOf('30th')).toBe(0)
    expect(store.slowMobilizationVisible).toBe(false)
    expect(store.playerSegmentSteps.map((step) => step.id)).not.toContain(
      'reinforcement.slowMobilization',
    )

    // 窗口来自会话步骤：没有这一步，增援 sheet 里就不会出现“慢动员”小窗
    const map = useMapViewStore()
    expect(map.sessionSteps.map((step) => step.id)).not.toContain('reinforce:slow')
  })

  it('2.4：慢动员窗只在表 2-2 有配额的回合出现（第 2–5 回合）', () => {
    const store = newStore()
    store.setActiveSide('soviet')
    store.setPhase('reinforcement')

    // 三个集团军各放一枚锁定师：只要当日表 2-2 有该集团军配额，就应出窗
    const record = pickSovietDivision()
    for (const army of ['30th', '28th', '24th'] as const) {
      const locked = toConsoleUnit({
        record,
        instanceId: `ru-slow-quota-${army}`,
        hex: { col: 36, row: 13 },
        side: 'soviet',
      })
      locked.locked = true
      locked.slowMobilizationArmy = army
      store.units.push(locked)
    }

    const dates: Record<number, string> = {
      1: '1941-07-08',
      2: '1941-07-12',
      3: '1941-07-15',
      4: '1941-07-19',
      5: '1941-07-22',
      6: '1941-07-26',
      7: '1941-07-29',
    }
    const quotaTurns = new Set([2, 3, 4, 5])

    for (let turn = 1; turn <= 7; turn += 1) {
      store.setTurn(turn)
      store.setPhase('reinforcement')
      const visible = quotaTurns.has(turn)
      expect(store.date).toBe(dates[turn])
      expect(store.slowMobilizationVisible).toBe(visible)
      expect(
        store.playerSegmentSteps.map((step) => step.id).includes('reinforcement.slowMobilization'),
      ).toBe(visible)
    }
  })

  it('2.4：有活的慢动员窗可正常关掉（× / Esc 共用 cancelSession）', () => {
    const store = newStore()
    store.setActiveSide('soviet')
    store.setTurn(2)
    store.setPhase('reinforcement')
    const locked = toConsoleUnit({
      record: pickSovietDivision(),
      instanceId: 'ru-slow-close',
      hex: { col: 36, row: 13 },
      side: 'soviet',
    })
    locked.locked = true
    locked.slowMobilizationArmy = '30th'
    store.units.push(locked)
    armSlowSegment(store)

    const map = useMapViewStore()
    expect(map.sessionStep?.id).toBe('reinforce:slow')
    expect(map.cancelSession()).toBe(true)
    expect(map.session).toBeNull()
  })

  it('2.4：轴方增援阶段不出现慢动员 UI（按侧 + 编制双重过滤）', () => {
    const store = newStore()
    store.setActiveSide('axis')
    store.setTurn(2)
    store.setPhase('reinforcement')

    // ① 可见性：2.4 是苏联专规 ⇒ 轴方增援阶段不出现
    expect(store.slowMobilizationVisible).toBe(false)

    /*
     * ② 候选双重过滤：即便一枚**德军**算子被错标成 `30th` 集团军归属，也不能进苏方慢动员集合、
     *    更不能被"按表解锁"（侧 + 编制两道过滤）。
     */
    const axisRecord = unitChoices('axis')[0]
    if (axisRecord === undefined) throw new Error('轴方单位库为空')
    const german = toConsoleUnit({
      record: axisRecord,
      instanceId: 'ax-slow-mob',
      hex: { col: 5, row: 27 },
      side: 'axis',
    })
    german.locked = true
    german.slowMobilizationArmy = '30th'
    store.units.push(german)

    expect(store.slowMobilizationLockedOf('30th').map((unit) => unit.instanceId)).not.toContain(
      'ax-slow-mob',
    )
    expect(store.unlockSlowMobilizationBatch(['ax-slow-mob'])).toBe(false)
    expect(german.locked).toBe(true)

    // ③ 面板源码守卫：整段 2.4 UI 由可见性门包住；候选只取"苏方 + 30/28/24"（由 store 筛）
    const panel =
      fs.readFileSync('src/components/reinforcement/ReinforcementPanel.vue', 'utf8') +
      fs.readFileSync('src/components/reinforcement/SlowMobilizationStep.vue', 'utf8')
    // 用户 2026-12-06：慢动员是**独立一段**（不是当日援军、不是重建），但仍挂在「重建」页签内显示
    expect(panel).toContain('v-if="showsRebuild && workbench.slowMobilizationVisible"')
    // 2026-12-09 实盘：面板里同一段被挂了两遍（重建前后各一次）⇒ 只留“援军之后、重建之前”的一处
    expect(
      fs
        .readFileSync('src/components/reinforcement/ReinforcementPanel.vue', 'utf8')
        .match(/<SlowMobilizationStep/g),
    ).toHaveLength(1)
    expect(panel).toContain('item="reinforce:slow"')
    // 用户 2026-12-09：同日多支集团军 ⇒ 同一窗口上下分栏（不再单支下拉 + 自动跳下一支）
    expect(panel).toContain('v-for="group in slowMobilizationGroups"')
    expect(panel).toContain('slowMobilizationLockedOf(army)')
    // 用户 2026-11-30（定稿）：解锁＝点这一排算子图（不是打勾）；复选框那第二遍已删
    expect(panel).toContain('v-for="item in group.items"')
    expect(panel).toContain('toggleSlowMobilizationPick(group.army, item.id)')
    // 用户 2026-12-09：分栏只摆阵列，窗底一个「提交」一次交完所有集团军
    expect(panel).toContain('@click="submitSlowMobilizationAll()"')
    expect(panel).not.toContain('submitSlowMobilizationPick')
    expect(panel).not.toContain('提交本回合解锁')
    expect(panel).not.toContain('slowMobilizationUnitItems(')
    expect(panel).not.toContain('type="checkbox"')
    expect(panel).not.toMatch(/慢动员[\s\S]{0,400}:items="rebuildUnitItems/)

    // ④ 苏方增援阶段：没有可解锁师时同样不出段（德军那枚不能把它顶出来）；有锁定师才恢复可见
    store.setActiveSide('soviet')
    expect(store.slowMobilizationVisible).toBe(false)
    const sovietLocked = toConsoleUnit({
      record: pickSovietDivision(),
      instanceId: 'ru-slow-visible',
      hex: { col: 36, row: 13 },
      side: 'soviet',
    })
    sovietLocked.locked = true
    sovietLocked.slowMobilizationArmy = '30th'
    store.units.push(sovietLocked)
    expect(store.slowMobilizationVisible).toBe(true)
    store.setPhase('movement')
    expect(store.slowMobilizationVisible).toBe(false)
  })

  it('2.4：没有到达卡集团军归属的算子不能按表解锁（不按番号前缀猜）', () => {
    const store = newStore()
    store.setActiveSide('soviet')
    store.setTurn(2)
    store.setPhase('reinforcement')
    const unit = toConsoleUnit({
      record: pickSovietDivision(),
      instanceId: 'ru-unverifiable',
      hex: { col: 1, row: 26 },
      side: 'soviet',
    })
    unit.locked = true
    store.units.push(unit)

    // 本回合确有应解锁的合法师 ⇒ 慢动员段才会出现；随后验证无归属者仍被拒
    const anchor = toConsoleUnit({
      record: pickSovietDivision(),
      instanceId: 'ru-slow-anchor',
      hex: { col: 36, row: 13 },
      side: 'soviet',
    })
    anchor.locked = true
    anchor.slowMobilizationArmy = '30th'
    store.units.push(anchor)

    armSlowSegment(store)
    expect(store.unlockSlowMobilizationNow('ru-unverifiable')).toBe(false)
    expect(unit.locked).toBe(true)
  })

  it('2.4：最后一个集团军提交完 ⇒ 自动进入重建段', () => {
    const store = newStore()
    store.setActiveSide('soviet')
    store.setTurn(3)
    store.setPhase('reinforcement')
    const record = pickSovietDivision()
    const ids = new Map<'30th' | '28th' | '24th', string>()
    for (const army of ['30th', '28th', '24th'] as const) {
      const locked = toConsoleUnit({
        record,
        instanceId: `ru-slow-auto-${army}`,
        hex: { col: 36, row: 13 },
        side: 'soviet',
      })
      locked.locked = true
      locked.slowMobilizationArmy = army
      store.units.push(locked)
      ids.set(army, locked.instanceId)
    }

    armSlowSegment(store)
    // 7.15 三支集团军同回合都有配额 ⇒ 界面应在同一个窗口里上下分三栏
    const armies = ['30th', '28th', '24th'] as const
    expect(armies.map((army) => store.slowMobilizationRequiredOf(army))).toEqual([1, 1, 1])
    expect(store.slowMobilizationOutstanding()).toBe(true)
    // 7.15 三个集团军各 3 个配额；每方盘上只有 1 枚 ⇒ 逐个提交，前两批后仍留在本段
    expect(store.unlockSlowMobilizationBatch([ids.get('30th')!])).toBe(true)
    expect(store.slowMobilizationOutstanding()).toBe(true)
    expect(store.endSlowMobilizationSegmentNow()).toBe(false)
    expect(store.unlockSlowMobilizationBatch([ids.get('28th')!])).toBe(true)
    expect(store.slowMobilizationOutstanding()).toBe(true)
    expect(store.endSlowMobilizationSegmentNow()).toBe(false)
    expect(store.unlockSlowMobilizationBatch([ids.get('24th')!])).toBe(true)
    expect(store.slowMobilizationOutstanding()).toBe(false)
    expect(store.segmentStep?.id).toBe('reinforcement.rebuild')
    expect(store.endSlowMobilizationSegmentNow()).toBe(true)
    expect(store.segmentStep?.id).toBe('reinforcement.rebuild')
  })

  it('2.4：慢动员是独立一段——放完援军之后、重建之前，既不并进当日援军也不并进重建', () => {
    const store = newStore()
    store.setActiveSide('soviet')
    store.setTurn(2)
    store.setPhase('reinforcement')
    // 本回合有应解锁的 30th 锁定师 ⇒ 慢动员段才成立（无活则不占流程条）
    const locked = toConsoleUnit({
      record: pickSovietDivision(),
      instanceId: 'ru-slow-order',
      hex: { col: 36, row: 13 },
      side: 'soviet',
    })
    locked.locked = true
    locked.slowMobilizationArmy = '30th'
    store.units.push(locked)
    // 用户 2026-12-07：到达与掷骰合并成一窗两屏 ⇒ 一段两格（到达屏 / 掷骰放置屏），段头不再分开
    const ids = store.playerSegmentSteps.map((step) => step.id)
    expect(ids).toEqual([
      'reinforcement.arrival',
      'reinforcement.replRoll',
      'reinforcement.slowMobilization',
      'reinforcement.rebuild',
    ])
    const slowAt = ids.indexOf('reinforcement.slowMobilization')

    // 合并段（到达屏 / 掷骰屏）：慢动员不归这里 ⇒ 收束入口直接拒绝
    expect(store.segmentStep?.id).toBe('reinforcement.arrival')
    expect(store.endSlowMobilizationSegmentNow()).toBe(false)

    // 慢动员段：当日有 1 枚锁定师、配额 2 ⇒ 应解锁 1，未提交不得收束
    expect(store.setSegmentStepIndex(slowAt)).toBe(true)
    expect(store.segmentStep?.id).toBe('reinforcement.slowMobilization')
    expect(store.slowMobilizationOutstanding()).toBe(true)
    expect(store.endSlowMobilizationSegmentNow()).toBe(false)

    // 回到达屏走收束（这里放弃手牌 ⇒ 2.3 的慢动员例外生效）
    expect(store.setSegmentStepIndex(0)).toBe(true)
    expect(store.endArrivalSegmentNow(true)).toBe(true)
    expect(store.segmentStep?.id).toBe('reinforcement.replRoll') // 同窗换第二屏，段未推进
    expect(store.endSlowMobilizationSegmentNow()).toBe(false)

    // 已放弃本回合增援 ⇒ 2.3 例外：慢动员可以整段跳过，推进到重建段
    expect(store.setSegmentStepIndex(slowAt)).toBe(true)
    expect(store.segmentStep?.id).toBe('reinforcement.slowMobilization')
    expect(store.endSlowMobilizationSegmentNow()).toBe(true)
    expect(store.segmentStep?.id).toBe('reinforcement.rebuild')
  })
})
