/**
 * 行动闸门（ActionGate）表与判定：某一步允许哪些动作、某动作属于哪些环节。
 *
 * 由 `workbench-model.ts` 拆分而来；纯数据 + 纯函数，不读 store。
 */

import type { Side } from '@/data'
import { GAME_PHASES } from '@/engine/state-types'
import type { GamePhase } from '@/engine/state-types'
import { sopChainOf, sopStepById, type ActionKind } from '@/engine/rules'
import type {
  ActionKey,
  ActionRole,
  ActionGate,
  ActionGateQuery,
  ParticipationVerdict,
} from './workbench-types'

/**
 * **阶段闸门表**（B7；§4.1.3 的「环节 × 动作族」矩阵）
 *
 * 纪律：**每个键的去处必须落在 `sop-segments.ts` 里真实存在的环节 id 上**，且
 * 每个"给玩家点的"键至少有一个去处——两条都由测试钉住（`tests/stores/phase-gate.test.ts`）。
 * 界面侧的用法只有一句：`allowedActionsOf({phase, segment, role, side}).has(key)`。
 */
export const ACTION_GATES: readonly ActionGate[] = [
  {
    key: 'air.refit',
    label: '整备基地飞机',
    rule: '15.1',
    where: [{ phase: 'aircraftRefit', segment: 'aircraftRefit.refit' }],
  },
  {
    key: 'air.baseReduce',
    label: '缩减己方空军基地',
    rule: '15.4',
    where: [{ phase: 'movement', segment: 'movement.modeAndMovement' }],
  },
  {
    /*
     * 14.2e：基地转移归 `movementSegment`（「转移可在不同的移动环节中执行」），
     * 与引擎 `AIR_MISSION_SEGMENT.base_transfer` 同口径 ⇒ 给 C 移动 / G 进击。
     * E 反应是对方的环节、只有拦截（14.5），不排本任务。
     */
    key: 'air.transfer',
    label: '飞机转移（基地 → 基地）',
    rule: '14.11',
    where: [
      { phase: 'movement', segment: 'movement.modeAndMovement' },
      { phase: 'exploitation', segment: 'exploitation.movement' },
    ],
  },
  {
    key: 'rein.arrival',
    label: '到货落位',
    rule: '13.6',
    where: [{ phase: 'reinforcement', segment: 'reinforcement.arrival' }],
  },
  {
    // 批 F 切片 3：补给表到货 SP 的**免费铁运落点**（专规 2.1 / 3.1 + 通规 13.3c）与
    // 3.6 补给列车的 2 SP。v7.1 第二段起，掷骰与落位统一挂在宿主环「掷骰与统一放置」。
    key: 'rein.supplyArrival',
    label: '到货 SP 落位（免费铁运）',
    rule: '专规 2.1 / 3.1',
    where: [{ phase: 'reinforcement', segment: 'reinforcement.replRoll' }],
  },
  {
    key: 'rein.supplyTrain',
    label: '补给列车落点',
    rule: '专规 3.6',
    where: [{ phase: 'reinforcement', segment: 'reinforcement.replRoll', sides: ['axis'] }],
  },
  {
    key: 'rein.rebuild',
    label: '重建 / 整编',
    rule: '13.5 / 13.9',
    where: [{ phase: 'reinforcement', segment: 'reinforcement.rebuild' }],
  },
  {
    key: 'rein.specialRepl',
    label: '特殊补员抽取',
    rule: '专规 1.6c',
    /*
     * 专规 1.6c 原文「Each turn **before 19 August**, **the players** also get to roll a die on their
     * **Special Repl Table**… The Soviets always get two and the Axis one」⇒ **双方各有这一掷**，
     * 且**只在本方 B 增援段这一环**（修前写死 `sides: ['soviet']`，轴方那一掷无处安放）。
     */
    where: [{ phase: 'reinforcement', segment: 'reinforcement.replRoll' }],
  },
  {
    key: 'rein.frontalReserves',
    label: '领取方面军预备队',
    rule: '专规 2.3c',
    where: [{ phase: 'reinforcement', segment: 'reinforcement.replRoll', sides: ['soviet'] }],
  },
  {
    /*
     * 专规 2.4：慢动员按表解锁 —— **独立一段**（2026-12-06 用户口径：既不是当日援军、也不是重建，
     * 位次在放完援军之后、重建之前），故闸门只认本环节，不在到达段或重建段放行。
     */
    key: 'rein.slowMobilization',
    label: '按表解锁慢动员',
    rule: '专规 2.4',
    where: [
      { phase: 'reinforcement', segment: 'reinforcement.slowMobilization', sides: ['soviet'] },
    ],
  },
  {
    key: 'move.breakout',
    label: '突围尝试',
    rule: '12.8e',
    where: [{ phase: 'movement', segment: 'movement.breakout' }],
  },
  {
    key: 'move.modeChange',
    label: '改模式 / 翻朝向',
    rule: '5.4a',
    where: [{ phase: 'movement', segment: 'movement.modeAndMovement' }],
  },
  {
    key: 'move.order',
    label: '移动',
    rule: '6.x',
    where: [
      { phase: 'movement', segment: 'movement.modeAndMovement' },
      { phase: 'reaction', segment: 'reaction.movement', role: 'nonActive' },
      { phase: 'exploitation', segment: 'exploitation.movement' },
    ],
  },
  {
    key: 'move.overrun',
    label: '突袭',
    rule: '8.0',
    /*
     * 8.0 首句：「突袭是在**各个移动环节**中，可能发生的一种战斗形式。」
     * ⇒ C 移动 / E 反应 / G 进击 三个移动环节**都要给**（引擎 `OVERRUN_SEGMENTS` 同口径）；
     *   修前缺 E 反应 ⇒ 反应阶段的轮式单位按 4.5a-A 停车后**无处突袭**（第六批 BUG ①）。
     */
    where: [
      { phase: 'movement', segment: 'movement.modeAndMovement' },
      { phase: 'reaction', segment: 'reaction.movement', role: 'nonActive' },
      { phase: 'exploitation', segment: 'exploitation.movement' },
    ],
  },
  {
    key: 'move.railTransport',
    label: '铁路运输',
    rule: '13.3',
    where: [{ phase: 'movement', segment: 'movement.modeAndMovement' }],
  },
  {
    key: 'move.railConversion',
    label: '换轨',
    rule: '13.3f',
    where: [{ phase: 'movement', segment: 'movement.modeAndMovement' }],
  },
  {
    key: 'move.loadUnload',
    label: '装载 / 卸载 SP',
    rule: '13.2f',
    where: [{ phase: 'movement', segment: 'movement.modeAndMovement' }],
  },
  {
    // 13.2c 原文：「合并与拆分 不消耗 MP，但**只能在友方移动阶段**中进行，且所有所涉及的
    // 运输点数必须在同一格内」。★ 只取 `movement.modeAndMovement`：E 反应段与 G 进击段
    // 分别是「反应阶段」「进击阶段」，与原文的「移动阶段」不是同一段（不失之于宽）。
    key: 'move.transportMerge',
    label: '合并运输点数',
    rule: '13.2c',
    where: [{ phase: 'movement', segment: 'movement.modeAndMovement' }],
  },
  {
    // 2026-12-07：拆分单列一键（条款与环节闸门同上；菜单两项、窗口两个）
    key: 'move.transportSplit',
    label: '拆分运输点数',
    rule: '13.2c',
    where: [{ phase: 'movement', segment: 'movement.modeAndMovement' }],
  },
  {
    key: 'move.construction',
    label: '建造（基地 / 简易机场 / 建造标记）',
    rule: '13.8d / 15.3 / 15.2 / 专规 3.5',
    where: [{ phase: 'movement', segment: 'movement.modeAndMovement' }],
  },
  {
    key: 'move.hedgehog',
    label: '修建 / 缩减环形工事',
    rule: '16.0b·c',
    where: [{ phase: 'movement', segment: 'movement.modeAndMovement' }],
  },
  {
    key: 'move.breakdown',
    label: '创建拆分单位',
    rule: '20.0a',
    where: [
      { phase: 'movement', segment: 'movement.modeAndMovement' },
      { phase: 'combat', segment: 'combat.combat' },
      { phase: 'exploitation', segment: 'exploitation.combat' },
    ],
  },
  {
    key: 'move.dumpBlow',
    label: '销毁己方补给站',
    rule: '12.11a',
    where: [
      { phase: 'movement', segment: 'movement.modeAndMovement' },
      { phase: 'reaction', segment: 'reaction.movement', role: 'nonActive' },
      { phase: 'exploitation', segment: 'exploitation.movement' },
    ],
  },
  {
    // 第五批批 B 切片 2：12.7a「将运输点数转换为延补队只能在该玩家的**移动阶段**中进行……
    // 此操作消耗 1/2 的 MA」；12.7d 的翻面同理。环节与 `engine/rules/extender.ts#EXTENDER_SEGMENTS`
    // （movement / reaction / exploitation 三个移动环节）同口径 —— 引擎判一次、UI 闸放一次，双层同源。
    key: 'move.extenderConvert',
    label: '运输点数 ⇄ 延补队',
    rule: '12.7a·d',
    where: [
      { phase: 'movement', segment: 'movement.modeAndMovement' },
      { phase: 'reaction', segment: 'reaction.movement', role: 'nonActive' },
      { phase: 'exploitation', segment: 'exploitation.movement' },
    ],
  },
  {
    key: 'barrage.declare',
    label: '宣布轰炸',
    rule: '10.0',
    where: [
      // 段限定（SOP 原文）：C 段仅空中、F 段仅炮兵、E/G 不限（本作无海军）
      { phase: 'movement', segment: 'movement.barrage' },
      /*
       * ★ 10.0 第二段：「如果允许某方的空军单位执行低空扫射任务（见 14.7d），则这些轰炸还能在
       *   上述阶段的**移动环节**中进行。」⇒ C 段移动环节只放行**低空扫射的空军**；
       *   火炮**不得**借这个入口（引擎 `barrageEligibility` 按环节 id 同口径拒绝）。
       */
      {
        phase: 'movement',
        segment: 'movement.modeAndMovement',
        note: '10.0 第二段：移动环节仅「有低空扫射能力的空军单位」可轰炸；火炮不得参与',
      },
      { phase: 'reaction', segment: 'reaction.barrage', role: 'nonActive' },
      { phase: 'combat', segment: 'combat.barrage' },
      { phase: 'exploitation', segment: 'exploitation.barrage' },
    ],
  },
  {
    key: 'combat.declare',
    label: '宣告并结算战斗',
    rule: '9.2',
    where: [
      { phase: 'combat', segment: 'combat.combat' },
      { phase: 'exploitation', segment: 'exploitation.combat' },
    ],
  },
  {
    // 12.10e：D 段第一环的**恢复部队储备**（低下/耗尽 ⇒ ready）
    key: 'supply.recovery',
    label: '恢复部队储备',
    rule: '12.10e',
    where: [{ phase: 'supply', segment: 'supply.recovery' }],
  },
  {
    key: 'supply.draw',
    label: '拖取 / 投递补给',
    rule: '12.3a·b',
    where: [
      // 12.10e-B：「只要是低下或耗尽单位**可拖取**，或**可投递** SP 至这些单位的补给站，均需要按规则去恢复」
      { phase: 'supply', segment: 'supply.recovery' },
      // 12.6：「直接拖取（12.3a）和指挥部投递（12.3b）均可用于追溯补给的接收与分配」
      { phase: 'supply', segment: 'supply.check' },
    ],
  },
  {
    key: 'supply.fuel',
    label: '加油',
    rule: '12.5',
    where: [
      /*
       * ★ 12.5c：「在发生燃料消耗的**任何阶段**，单位都应在燃料消耗时支付对应的燃料补给」
       *   ⇒ 付款只发生在**会用燃料的环节**：C/E/G 三段的**移动环节**
       *   （12.5a/12.5f：开拔与离开入场格前必须已付，`needsFuelToMove`）。
       *
       * ★ H④（用户 2026-09-19 口径）：**D 补给段原先那个「加油」环节已删除** ——
       *   「燃料环节不应该存在，未加油单位是在移动前加油」。故本键**不再**挂任何 supply 环节：
       *   D 段（12.10e 恢复 / 12.6 检定）不发生燃料消耗，也就没有付款时机。
       */
      { phase: 'movement', segment: 'movement.modeAndMovement' },
      { phase: 'reaction', segment: 'reaction.movement', role: 'nonActive' },
      { phase: 'exploitation', segment: 'exploitation.movement' },
    ],
  },
  {
    key: 'supply.attrition',
    label: '断补损耗处置',
    rule: '12.8b',
    // 12.8a：「在补给阶段中……会被标记为断补，并检查损耗」⇒ 属 D 段第二环（补给检定）
    where: [{ phase: 'supply', segment: 'supply.check' }],
  },
  {
    key: 'reserve.release',
    label: '释放预备',
    rule: '5.7b / 11.0b',
    where: [
      { phase: 'reaction', segment: 'reaction.movement', role: 'nonActive' },
      // 11.0b：进击阶段的**任何环节**都可释放预备，不限于移动环节
      { phase: 'exploitation', segment: 'exploitation.movement' },
      { phase: 'exploitation', segment: 'exploitation.barrage' },
      { phase: 'exploitation', segment: 'exploitation.combat' },
    ],
  },
  {
    // B37：专规 1.7 / 21.10 补给缓存的 Forage —— 只在补给段（与引擎 forageOnlyInSupplyPhase 同口径）
    key: 'exclusive.forage',
    label: '补给缓存：Forage（就地取给）',
    rule: '专规 1.7 / 21.10',
    where: [
      { phase: 'supply', segment: 'supply.recovery' },
      { phase: 'supply', segment: 'supply.check' },
    ],
  },
  {
    // B37：专规 3.4a 分界线义务 —— **相位末**结算（对方在错误一侧/与他集群相邻 ⇒ 须投 DG）
    key: 'exclusive.panzerObligation',
    label: '3.4a 分界线义务（相位末结算）',
    rule: '专规 3.4a',
    where: [
      /*
       * 专规 3.4a 原文：「place a DG … **at the end of any phase**」——**读法 A**（用户 2026-11-09 裁定）：
       * "any phase" 不限定轴方移动段，**所有相位末（含苏军相位）**都要检查轴方多单位编队的分界线义务。
       * 实现只挂到既有的**段末**判据（`at: 'end'` → `atSegmentEnd`，即本相位最后一个玩家环节），
       * 不在各段另写逻辑：把每段**最后一个玩家环节的候选**都列进来、不按方限定。
       * 为什么不写死"某一环"：玩家环节随剧本与 `skipWhenIdle` 变化，列全 + 段末判据才是稳的。
       * E 反应段由非行动方行动（role `nonActive`），故两环单列 role。
       */
      /*
       * ★ 用户 2026-11-09 裁定：**A 段（飞机整备）只出整备动作**，不在这里挂 专规 3.4a。
       * 原文 专规 3.4a「at the end of any phase」虽字面包含整备段，但 A 段没有玩家行动环节，
       * 编队位置与上一回合末（cleanUp / turnEnd 已结算过同一局面）相同，重复展示不新增判据；
       * 义务仍在 B/C/D/E/F/G 各段末照常可结算（下列条目一条未减）。
       */
      { phase: 'reinforcement', segment: 'reinforcement.arrival', at: 'end' },
      { phase: 'reinforcement', segment: 'reinforcement.replRoll', at: 'end' },
      { phase: 'reinforcement', segment: 'reinforcement.rebuild', at: 'end' },
      { phase: 'movement', segment: 'movement.breakout', at: 'end' },
      { phase: 'movement', segment: 'movement.modeAndMovement', at: 'end' },
      { phase: 'movement', segment: 'movement.barrage', at: 'end' },
      { phase: 'supply', segment: 'supply.recovery', at: 'end' },
      { phase: 'supply', segment: 'supply.check', at: 'end' },
      { phase: 'reaction', segment: 'reaction.movement', role: 'nonActive', at: 'end' },
      { phase: 'reaction', segment: 'reaction.barrage', role: 'nonActive', at: 'end' },
      { phase: 'combat', segment: 'combat.barrage', at: 'end' },
      { phase: 'combat', segment: 'combat.combat', at: 'end' },
      { phase: 'exploitation', segment: 'exploitation.movement', at: 'end' },
      { phase: 'exploitation', segment: 'exploitation.barrage', at: 'end' },
      { phase: 'exploitation', segment: 'exploitation.combat', at: 'end' },
    ],
  },
  {
    key: 'air.mission',
    label: '执行空军任务',
    rule: '14.2e',
    where: [
      // 14.2e：任务按环节分派（低空扫射/空运/空投/基地转移/战机扫荡在移动环节，空军轰炸等在轰炸环节）
      { phase: 'movement', segment: 'movement.modeAndMovement' },
      { phase: 'movement', segment: 'movement.barrage' },
      { phase: 'reaction', segment: 'reaction.movement', role: 'nonActive' },
      { phase: 'reaction', segment: 'reaction.barrage', role: 'nonActive' },
      /*
       * ★ G① 契约变更（2026-09-19）：**F 段轰炸环节不再放行空中任务**。
       *   2.2 SOP 的 F 段括注是「Barrage (artillery only, no air)」，引擎的 `barrageEligibility`
       *   也只在移动/反应/进击段放行空军轰炸（10.0e-C，`wrongPhaseForair:combat`）。
       *   修前这里挂着 `{ phase: 'combat', segment: 'combat.barrage' }` ⇒ 界面放出按钮、引擎必然拒，
       *   玩家看到的是"点了就被拒"。空中轰炸在 C 段的轰炸环节宣布（见上一条 `movement.barrage`）。
       */
      { phase: 'exploitation', segment: 'exploitation.movement' },
      { phase: 'exploitation', segment: 'exploitation.barrage' },
    ],
  },
]

/**
 * 动作族 → 引擎的时机词表（`ActionKind`）
 *
 * 两个词表**必须能对上**（测试逐键检查）：界面键不许凭空发明"像规则的东西"。
 * 空数组＝该键在引擎的时机表里**没有对应 kind**（B6 已登记的缺口，见下）；
 * 这些键仍要出现在闸门表里（界面确实有这块操作），但要在测试里**显式列出**才允许为空。
 *
 * ★ **20.0d 吸收拆分单位不是环节动作**：原文「减损的多军力单位在**任何阶段结束时**都必须吸收……
 *   **只有在这些时机**才能吸收拆分单位」⇒ 它是**段末的强制收束**，本表**不设** `rein.absorb` 这类键。
 *   store 侧由 `settleAbsorbObligationsNow` / `absorbBreakdownNow`（`timing: 'segmentEnd'`）实现，
 *   按 20.0d **不按环节设闸**。20.0a 的**创建**才有环节（C 段「开始移动」、F/G 段的战斗环节）。
 */
export const ACTION_KEY_KIND: Readonly<Record<ActionKey, readonly ActionKind[]>> = {
  'air.refit': ['refit'],
  'air.baseReduce': [], // 15.4 缩减：engine/rules 里无 kind（`move.construction` 一族未含）
  'rein.arrival': ['arrival'],
  'rein.supplyArrival': [], // 专规 2.1/3.1 落点：时机表未收（非"由单位执行"的动作）
  'rein.supplyTrain': [], // 专规 3.6 补给列车：同上
  'rein.rebuild': ['rebuild', 'consolidate'],
  'rein.specialRepl': [], // 专规 1.6c：同上
  'rein.frontalReserves': [], // 专规 2.3c：同上
  'rein.slowMobilization': [], // 专规 2.4：同上（解锁是"改算子 locked 字段"，非单位执行）
  'move.breakout': ['breakout'],
  'move.modeChange': ['modeChange'],
  'move.order': ['move'],
  'move.overrun': ['overrun'],
  'move.railTransport': ['railTransport'],
  'move.railConversion': ['railConversion'],
  'move.loadUnload': ['loadUnload'],
  // 13.2c：合并/拆分不耗 MP、无单位执行 ⇒ 时机表未收（属补给子系统；环节闸由本表 `where` 判）
  'move.transportMerge': [],
  'move.transportSplit': [],
  'move.construction': ['engineer'],
  'move.hedgehog': ['buildHedgehog'],
  'move.breakdown': ['breakdown'],
  'move.dumpBlow': [], // 12.11a：销毁补给站，时机表未收（属补给子系统）
  'move.extenderConvert': [], // 12.7a/d：延补队转换/翻面，时机表未收（属补给子系统；环节闸由 EXTENDER_SEGMENTS 判）
  'barrage.declare': ['barrage'],
  'combat.declare': ['attack'],
  'supply.draw': ['supplyTrace', 'hqThrow'],
  'supply.recovery': [], // 12.10e 恢复部队储备：时机表未收（属补给子系统）
  'supply.fuel': ['fuel'],
  'supply.attrition': [], // 12.8b 损耗分配：时机表未收
  'reserve.release': ['reserveRelease'],
  'air.mission': ['airMission'],
  'air.transfer': ['airTransfer'],
  // B37：专规两条时机（Forage / 3.4a 段末义务）—— 引擎时机表里没有对应 kind（已登记在 ACTION_KEYS_WITHOUT_KIND）
  'exclusive.forage': [],
  'exclusive.panzerObligation': [],
}

/** 允许"在引擎时机表里没有对应 kind"的键（逐个登记；新增即须在此说明理由） */
export const ACTION_KEYS_WITHOUT_KIND: readonly ActionKey[] = [
  // B37：专规的三条时机（3.3b 移除 / 1.7 Forage / 3.4a 段末义务）——
  // 它们的"时机"由本节新加的 `at: 'end'` 与 H/补给段的（段, 环节）表达，
  // 引擎的时机表（ACTIONS_BY_PHASE）里没有对应 kind。
  'exclusive.forage',
  'exclusive.panzerObligation',
  'air.baseReduce',
  'rein.specialRepl',
  'rein.frontalReserves',
  // 专规 2.4：慢动员按表解锁 —— 同上，改的是算子 `locked` 字段，不是单位执行的动作
  'rein.slowMobilization',
  // 批 F 切片 3：专规 2.1/3.1 的到货 SP 落点（免费铁运）——同上，非"由单位执行"的动作
  'rein.supplyArrival',
  // 专规 3.6：补给列车的 2 SP 落点 —— 同上，是"SP 落点"而非"由单位执行"的动作
  'rein.supplyTrain',
  'move.dumpBlow',
  // 第五批批 B 切片 2（12.7a/d）：延补队转换/翻面 —— 同上，属"SP/运输点子的转换"而非"由单位执行"的动作
  'move.extenderConvert',
  // ★ 2026-10-25（13.2c）：运输点数的合并/拆分 —— 不耗 MP、也不由单位执行（时机表无 kind）
  'move.transportMerge',
  // 2026-12-07：拆分子键同上（同一条款、同一环节）
  'move.transportSplit',
  'supply.attrition',
  // H④（12.10e）：恢复部队储备 —— 同上，属"SP 分配"而非"由单位执行"的动作
  'supply.recovery',
]

/**
 * **store 层没有实现入口**的动作族（B8 补闸门时发现，逐个登记）
 *
 * 这些键在规则上真实存在（B6 的环节链里也有它们的位置），但 store 里**一处调用都没有**
 * ⇒ B8 无从给它们补环节闸门（要补的是**实现**，不是闸门）。登记在此是为了让缺口可见：
 * 否则界面照 `allowedActionsOf` 放行，玩家会点到一个什么都不做的按钮。
 */
export const ACTION_KEYS_WITHOUT_STORE_ENTRY: readonly ActionKey[] = [
  // B47（2026-09-17）：`move.breakout` 已接线（store 的 `breakoutNow` / `breakoutCandidates`），
  // 故从本表**删除** —— 这条守卫（`phase-gate-wiring.test.ts`）就是逼着删的那只手。
]

/**
 * **本环节允许的动作族**（B7 的唯一取用入口，纯函数）
 *
 * 语义：给定"现在在哪一段的哪一环节、谁是行动者、本方是谁"，返回玩家此刻**能点的动作族集合**。
 * 界面只做 `has(key)` 判断（架构门禁禁止组件里比较规则号，故规则号也一并由此表给出）。
 */
export function allowedActionsOf(query: ActionGateQuery): ReadonlySet<ActionKey> {
  const allowed = new Set<ActionKey>()
  for (const gate of ACTION_GATES) {
    for (const where of gate.where) {
      if (where.phase !== query.phase || where.segment !== query.segment) continue
      if ((where.role ?? 'active') !== query.role) continue
      if (
        where.sides !== undefined &&
        query.side !== undefined &&
        !where.sides.includes(query.side)
      )
        continue
      // B37：段末类动作只在"段末"放行（查询方不声明即视为段中）
      if (where.at === 'end' && query.atSegmentEnd !== true) continue
      allowed.add(gate.key)
      break
    }
  }
  return allowed
}

/** 取某动作族的闸门条目（界面要显示"这条为什么现在不能点"时用它拿规则号） */
export function actionGateOf(key: ActionKey): ActionGate {
  const found = ACTION_GATES.find((gate) => gate.key === key)
  if (found === undefined) throw new RangeError(`闸门表里没有这个动作族：${key}`)
  return found
}

/**
 * P8：某动作族允许的**环节名**（「2.2 段名·环节名」）——界面只显示，不判规则
 *
 * 判据唯一来源：`ACTION_GATES.where`（哪些环节允许该动作族）+ SOP 环节表（段/环节中文名）。
 */
export function segmentLabelsOfAction(key: ActionKey): string[] {
  const labels = actionGateOf(key).where.map((where) => {
    const chain = sopChainOf(where.phase)
    return `${chain.label}·${sopStepById(where.segment)?.label ?? where.segment}`
  })
  return [...new Set(labels)]
}

/** 该动作族此刻是否允许（`allowedActionsOf` 的便捷包装） */
export function isActionAllowed(query: ActionGateQuery, key: ActionKey): boolean {
  return allowedActionsOf(query).has(key)
}

/**
 * 环节 id → 所属阶段（`movement.modeAndMovement` ⇒ `movement`）
 *
 * 环节 id 的前缀就是阶段（`sop-segments` 的 `phase.id`），故按第一个 `.` 切即可；
 * 认不出的前缀返回 `null`（调用方据此"不猜"）。
 */
export function phaseOfSegment(stepId: string): GamePhase | null {
  const head = stepId.split('.')[0] ?? ''
  return (GAME_PHASES as readonly string[]).includes(head) ? (head as GamePhase) : null
}

/**
 * **某环节允许的动作族**（用户 2026-10-25：「按规则书分清楚每个阶段\环节有哪些操作」）
 *
 * 这是"环节 ↔ 操作"的**唯一派生出入口**：界面不比较规则号、也不自己拼阶段名，
 * 一律问本函数（或其 store 投影 `workbench.segmentActionKeys`）。
 *
 * 依据链：`ACTION_GATES.where`（每条动作族的规则原文位置）⇒ 本函数 ⇒
 *   · UI 显隐/禁用（`actionAllowedNow` 同源）；
 *   · `docs/阶段-环节-操作矩阵.md`（文档也由这条链生成）。
 *
 * @param stepId 环节 id（`SopSegmentStep.id`）
 * @param side   本方（按方限定的动作族才会被筛掉；不传＝不按方筛）
 * @param role   行动者（E 反应段是 `nonActive`）
 * @param atSegmentEnd 此刻是不是本段最后一个环节（`at: 'end'` 的动作族只在此放行）
 */
export function actionKeysOfSegment(
  stepId: string,
  side?: Side,
  role: ActionRole = 'active',
  atSegmentEnd = false,
): ReadonlySet<ActionKey> {
  const phase = phaseOfSegment(stepId)
  if (phase === null) return new Set<ActionKey>()
  return allowedActionsOf({
    phase,
    segment: stepId,
    role,
    ...(side === undefined ? {} : { side }),
    atSegmentEnd,
  })
}

/* ────────────────────────────── 阶段闸门（B7：算子参与判定） ────────────────────────────── */

export const cannotParticipate = (rule: string, reason: string): ParticipationVerdict => ({
  ok: false,
  rule,
  reason,
})
