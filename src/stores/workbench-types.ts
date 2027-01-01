/**
 * workbench 模型层的**类型契约**：单位/算子视图、战斗与补给事实、行动闸门、交互挂起等。
 *
 * 由 `workbench-model.ts` 拆分而来，只放 `type` / `interface`，不放任何运行时代码。
 */

import type { AircraftRecord, DeepReadonly, HexRef, Side, UnitRecord } from '@/data'
import type { SpHoldings } from '@/engine/rules'
import type { AirStatus, GamePhase, InternalStocks, RngState } from '@/engine/state-types'
import type { Derivation } from '@/engine/derivation'
import type { SlowMobilizationArmy } from '@/engine/rules'
import type { AirUnitTransportState } from '@/engine/rules/air-unit-movement'
import type {
  AtLevel,
  CombatLine,
  CombatResult,
  FuelMethod,
  ModeState,
  MoveUnitView,
  SupplyMobility,
  TransportGroupResult,
} from '@/engine/rules'

/** 单位记录视图：数据层的只读记录或测试用部分字段（不手写第二份接口） */
export type UnitRecordView = Partial<DeepReadonly<UnitRecord>> & { id: string }

/** 单位的两面（5.0：战斗面 / 移动面） */
export type UnitFace = 'combat' | 'move'

/** 某一面的印值（5.0：战斗面 / 移动面） */
export interface FaceFactors {
  attack: number
  ar: number
  ma: number
  /**
   * 3.1a：该面的**机动类型**（印值 MA 的取色判定；两面可能不同）
   *
   * 与 `attack/ar/ma` 同属「朝向那一面的印值」⇒ 与 `raw` 一起刷新，引擎按 `raw.mobility` 读。
   */
  mobility: MoveUnitView['mobility']
  /** 炮兵轰炸值与射程（仅火炮单位有） */
  barrage?: number
  range?: number
}

/** 9.4d 攻击方类别（数据层 classes.combatClass 三档；缺省 other） */
export type CombatClass = 'armor' | 'mech' | 'other'

/** 操作台摆出的算子 */
export interface ConsoleUnit {
  /** 实例 id（同一算子可摆多份；引擎用 id 索引，故直接拿它当引擎单位 id） */
  instanceId: string
  /** 单位库主键 */
  unitId: string
  /** 显示名（中文名优先，退回英文名，再退回主键） */
  name: string
  /**
   * 算子图档（单位库 `images`；渲染按朝向取正面/背面）
   *
   * 只做**透传**：画不画、画多大由渲染层决定（CODE_SPEC §3.1 渲染只读）。
   */
  images: { front: string | null; back: string | null } | null
  side: Side
  hex: HexRef
  isCombat: boolean
  attackCapable: boolean
  /** 非战斗单位类型（4.8 的「每格 1 港口/基地/工事」用） */
  noncombatKind?: string | null
  /**
   * 3.1a：**创建时**那一面的机动类型（= `faces[创建面].mobility`）
   *
   * ★ 引擎**不读**这个字段——机动类型随朝向变（`raw.mobility`），唯一读点是 `effectiveMobilityOf`。
   *   保留它只为**旧存档**（`raw` 里还没有 `mobility` 的时候）能退回修前的记录级口径。
   */
  mobility: MoveUnitView['mobility']
  /** 9.4d 攻击方类别 */
  combatClass: CombatClass
  /** 兵种（单位库 `branch`；专规 4.2b 的「4 步步兵师」判据取自此） */
  branch: string | null
  re: number
  /** 模式状态（5.x：基础面 + 层叠标记） */
  mode: ModeState & {
    /** 整叠 DG 前对手看到的顶牌，仅对本次 DG 的原格有效。 */
    dgTopHex?: HexRef
  }
  /** 朝向那一面的印值（= `faces[朝向]`；5.4a：一切数值以朝向那一面为基准） */
  raw: FaceFactors
  /** 两面的印值（5.4a / 5.7a：改朝向即改读哪一面；模式切换后须刷新 `raw`） */
  faces: { combat: FaceFactors; move: FaceFactors }
  /** 12.5a：是否已加注燃料 */
  fuelled: boolean
  /**
   * 12.5c：这枚燃料是用**哪种方法**加的（决定持续期；`null` = 未按规则记账，按持续到清理阶段处理）
   *
   * - `formation`（12.5c-A）/ `hq`（12.5c-B）：持续到**下一个友方清理阶段**（12.5d 才移除标记）；
   * - `singleUnit`（12.5c-C）：**只在当前阶段有效** ⇒ 换阶段即失效。
   */
  fuelMethod: FuelMethod | null
  /**
   * 专规 4.2c（可选）Minimal Fueling：本阶段的燃料是用「最省供油」（2T）加的
   *
   * 效果：MA ×1/4（`toMoveUnitView` 折成 `fuelMaFactor`）；燃料标记在**相位末**摘除
   * （`resetMovementTracking`），而不是等到本方清理阶段。
   */
  minimalFuel?: boolean
  /**
   * 4.5 / 12.6 / 12.8：该单位**此刻是否有补给**（断补则为 false）
   *
   * 消费方：9.5a/12.8d 战斗值减半、4.5 断补不投射 ZOC、12.8e 突围资格、界面断补图标。
   * 写入点（唯一一处）：`workbench.markTraceSupply`——由 12.3a/b 拖取成功置真、
   * 由 12.6c/d 断补处置按引擎结论落盘。
   * ★ 创建时的初值 `true` 只是「开局视为有补给」的**起始假设**，不是规则结论：
   *   12.6 的逐单位评估在补给阶段做（见接线计划 P1-1）。
   */
  hasTraceSupply: boolean
  /**
   * 12.8e：该单位**连续无追溯补给**的起点回合（`null` ＝ 此刻有补给或从未断补）
   *
   * 「在一个单位发现自己没有追溯补给的**第一个回合**（不是在『吃图上补给』之后，也不是在使用补给储备或
   *   树皮汤等特殊的追溯补给方式之后），上述条件将被免除，且成功概率会提高，即获得 **+1 的掷骰修正**，
   *   并且**运输点数也允许进行突围**。」
   * ⇒ **补给阶段**判定"是不是首回合"＝ `cutSinceTurn === turn`（21.10 补给缓存用）；
   *   **突围**（运动阶段，先于本回合补给）用 `cutSinceTurn === turn - 1` —— 断补标记后第一次
   *   突围必在下一回合（2.2 SOP：Movement/Breakout → Supply）。
   * 由 `workbench.refreshTraceSupply` 维护：有补给即清 `null`；仅在补给阶段、无补给且尚未记录时落当前回合。
   * ★ 修前突围资格取的是 `!unit.hasTraceSupply`（＝"此刻无补给"）⇒ 任何断补单位永远白拿首回合豁免。
   */
  cutSinceTurn: number | null
  /**
   * 12.6h：该单位被**空投**（14.10）下来的那一回合
   *
   * 「进行计划中的空投（14.10b）的单位，**在被空投那个回合中不需要追溯补给**。」
   * ⇒ 与当前回合相等时豁免追溯补给判定（不被标断补、不计入断补连续期）。
   */
  airDropExemptTurn: number | null
  /**
   * 12.8e 括注：该单位本回合靠**特殊续命**维生（12.6c 吃图上补给 / 12.10e 部队储备 / 21.10 补给缓存）
   *
   * 「（不是在『吃图上补给』之后，也不是在使用补给储备或树皮汤等特殊的追溯补给方式之后）」——
   * 这三种方式**不构成**追溯补给，故那一回合**不算**"被切断的第一个回合"。
   */
  sustainedBySpecialSupplyTurn: number | null
  /**
   * 21.10b：该单位本回合被 Forage 覆盖的回合（用户 2026-11-13 定稿）
   *
   * - HQ 用它做同回合幂等（`foragedTurn === turn` 时不再出现 Forage 选项）；
   * - **受益单位也记**：12.6c 的喂食计划据此把本回合已被 Forage 救过的单位排除（F6）；
   * - **不清 `cutSinceTurn`**——那一字段是「本次连续断补」的锚点，清掉会让下一回合仍断补的
   *   HQ 被重记为"第一回合"而反复 Forage。
   */
  foragedTurn?: number | null
  /** 13.8a：是否具备工程能力（5.10e 与工程类动作判定用） */
  engineerCapable: boolean
  /** 6.1a/6.1b：本阶段已消耗的 MP（MA 是一阶段的**总额度**，不是单步额度） */
  mpSpent: number
  /** 4.7d / 14.9d：本阶段运输事实；真实地面MP另计，换环节和读档不解除。 */
  airTransportThisPhase?: AirUnitTransportState | null
  /** 本阶段本轮移动是否已结束（4.5a-A 强制停止 / 6.1c 最小移动 / 6.2b All 地形耗尽 / 6.1f 掉队） */
  movementEnded: boolean
  /**
   * 8.1：**本环节开始时**该单位所在格（突袭「须阶段开始即同格堆叠」的判据快照）
   *
   * 由 `resetMovementTracking`（换段/换方/换回合）在环节起步时拍下；建号落位时取落位格。
   * 突袭时按「环节起始格与当前堆叠求交」判定 —— 本环节内才移动过来汇合的单位起始格不同，
   * 整组突袭即被拒（8.1）。旧档没有该键 ⇒ 读档时补成当前格（不追溯）。
   */
  phaseStartHex: HexRef | null
  /**
   * 5.7a：**本移动阶段内**刚进入预备模式（当前朝向锁定到下一个移动阶段）
   *
   * 阶段级瞬时事实，与 `mpSpent`/`movementEnded` 同层；换段/换方/换回合由
   * `resetMovementTracking` 清零，不写入引擎 `state-types.Unit`（不改存档格式）。
   */
  reserveEnteredThisPhase: boolean
  /** 单位库的规则化标签（5.5c 补员 / 5.7f 运输点数 / 6.1b 设施等模式归类用） */
  specialized: readonly string[]
  /**
   * 3.1c：所属**多单位编队**的番号（`null` ＝ 不属于任何多单位编队）
   *
   * 由**数据**定死（用户 2026-09-17 裁定：「编队单位肯定是定死的」），玩家不可声明。
   * 用途：3.2f 的"独立单位"判据（12.5c-B/12.5e 的 HQ 法只覆盖独立单位）、12.6f 的编队同源。
   */
  formation: string | null
  /** 印值军力点数（3.2d：多军力单位 9.11d 的减半判据） */
  printedSteps: number
  /** 当前剩余军力（9.11 损失后递减；0 = 应移入死亡堆） */
  steps: number
  /** 部队储备（12.10；null = 未判定） */
  internalStocks: InternalStocks
  /** 反坦克效果等级（9.4e：重 / 轻 / 无） */
  atEffects: AtLevel
  /** 非战斗单位等级（16.0 环形工事等级用；无则 0） */
  noncombatLevel: number
  /**
   * 12.1a：SP 算子的**当前点数**（数据层 `noncombatDetails.spValue`；非 SP 为 0）
   *
   * 用于渲染选图（不同点数对应不同算子图）与拆并补给台；点数变了图就要跟着变。
   */
  noncombatSp: number
  /**
   * 9.14c：运输点算子的**点数**（数据层 `noncombatDetails.transport`；非运输点为 0）
   *
   * 夺取表按「MA > 10 = 卡车列 / MA ≤ 10 = 马车列」**先合并同类再掷骰**，本项是该算子的点数份额。
   */
  noncombatTransport: number
  /** 9.14c：运输点类别（`truck` / `wagon`；非运输点为 null，由数据层给出） */
  noncombatTransportKind: string | null
  /**
   * 13.2f：该运输点数**当前装载的 SP**（吨位；未装为 0）
   *
   * 「运输点数在一个格内装载/卸载任意数量的 SP 时，需支付它印刷 MA 的 10%」——装卸是**点数自身的**状态，
   * 故记账落在算子上。★ 修前这笔账根本不存在（`specialObjectsAt` 里 `loadedSpT` 恒写 0），
   * 于是 9.14 的夺取表从运输点算子上「夺取到」的 SP 恒为 0，而 13.6c 的「到货满载 SP」也只是一句提示。
   */
  loadedSpT: number
  /**
   * 13.1b：HQ 的**印值投递距离**（战斗面与移动面不同；非 HQ 为 null）
   *
   * 12.3b 的投递距离就是它；按**当前朝上的那一面**取（5.4a：一切数值以朝向面为基准）。
   */
  throwRange: { combatFace: number; moveFace: number } | null
  /**
   * 12.3b / 12.3a：投递距离的**移动类型**（印值颜色，逐面；缺省 null ＝ 按轮式计算）
   *
   * 「投递距离印值的颜色表示其移动类型」⇒ 轮式/徒步/履带决定计费地形表；
   * 计费复用单位移动代价（同一套 `selectMovementTerrain`），不另写一份代价表。
   */
  throwMobility: { combatFace: SupplyMobility | null; moveFace: SupplyMobility | null } | null
  /**
   * 单位库的能力标签（`special_abilities`；专规 2.3b 的 NKVD 判据取自此）
   *
   * 与 `specialized` 分开保留：`specialized` 是**模式/规模分类**（replacement/hq/breakdown…），
   * `specialAbilities` 是**规则能力**（nkvd_border_forced_roll 等），两者判据不同，不可混用。
   */
  specialAbilities: readonly string[]
  /**
   * 专规 2.4：Slow Mobilization 的**锁定**师
   *
   * 「被锁的师不能移动、不能移动（也不能拆出 breakdown）」⇒ 锁定期间不得移动，也不得创建拆分单位；
   * 按表 2-2 逐日解锁（玩家自选具体哪个师）。
   */
  locked: boolean
  /**
   * 专规 2.4：到达卡分组标明的集团军归属（`30th/28th/24th Army HQ (see 2.4)`）
   *
   * 只落在**师**上；HQ/独立单位与初设摆入的算子为 null（单位库没有集团军字段，归属只能取自到达卡）。
   */
  slowMobilizationArmy: SlowMobilizationArmy | null
  /** 13.5c：AR 后是否有黄点（`rebuildable === false` ⇒ 摧毁即永久移除，不可重建） */
  rebuildable: boolean
  /**
   * 13.5e：该卡车是否**因敌方行动**被摧毁或夺取
   *
   * 「只有被敌方行动摧毁（或夺取）的卡车才能以这种方式重建，因此玩家拥有的卡车数量永远不能
   *   超过剧本提供给他的数量」⇒ 由裁判在摧毁时置真（缺省 false ＝ 不能重建）。
   */
  destroyedByEnemy: boolean
  /**
   * 装甲集群归属（Smolensk 专规 3.4：`guderian` = 2nd Panzer Group / `hoth` = 3rd Panzer Group）
   *
   * 取自**素材库的编队目录**（由 `sync-units` 落到单位数据）⇒ 玩家不必逐个声明编队归属；
   * 非装甲集群单位（步兵师 / 独立单位 / 中立单位）为 null。
   */
  panzerGroup: 'guderian' | 'hoth' | null
  /**
   * 13.5：**补员算子标记**（`null` ＝ 普通算子）
   *
   * §5-D（用户 2026-10-25 裁定「规则字面，一次掷骰给 5 点就摆 5 枚」）：补员从"账本数字"
   * 升级为**盘面算子**——每 1 点 Pax / Eq 就是一枚独立的 `Pax Repl` / `EQ Repl` 算子，
   * 与普通算子同链移动、堆叠、被攻击、被轰炸摧毁。判据只用这一个字段（不另立实体类型），
   * 于是移动/战斗/损失/渲染全部复用既有链路，只在下列几处按 13.5 特判：
   *   · 恒为**移动模式**（「补员永远无法进入战斗模式」）⇒ 创建即 move，切面被拒；
   *   · 被摧毁 ⇒ **直接消灭移除，不进死亡堆**（用户裁定）；
   *   · 重建时按「所在格内的枚数」供给（13.5a「所需补员必须都在一个格中」由结构保证）。
   */
  replKind: ReplKind | null
}

/** 13.5：补员种类（Pax＝人员补员 / Eq＝装备补员；Ftr/Tac 按专规 1.6 只走账本，不做盘面算子） */
export type ReplKind = 'pax' | 'eq'

/**
 * 13.5 / 13.5b / 13.5c / 13.5e：一个地面条目被消灭后**该去哪儿**
 *
 * - `pool`：13.5b 拆分单位 ⇒ 返回拆分资源池，不进死亡堆；
 * - `remove`：补员（13.5，是资源不是可重建单位）、`rebuildable === false`（13.5c 黄点）、
 *   以及**重建表里没有行的设施/标记** ⇒ 永久移出，不进死亡堆；
 * - `deadPile`：其余单位（含 HQ、运输点/编内卡车 13.5e、飞机另走空军死亡堆）。
 *
 * 设施/标记判据来自重建表（`charts-supply-repl.json`）：airbase / supply / extender /
 * hedgehog / port 都没有对应行（`suggestRebuildRow` 也明确"不猜"），它们不是可重建单位，
 * 因此不能出现在死亡堆/重建候选/特殊补员池里。
 */
export type DeadPileDisposition = 'deadPile' | 'remove' | 'pool'

/** 一条操作反馈（界面按 tone 上色、按 rule 显示规则号） */
export interface FeedbackRow {
  id: string
  tone: 'info' | 'success' | 'warning' | 'danger'
  text: string
  /** 规则编号（无则 null） */
  rule: string | null
}

/** 地图内就地一行的提示（给渲染层用；无提示时上层传 null） */
export interface MapHint {
  text: string
  /** 规则编号（有则原样显示，方便玩家翻条文） */
  rule: string | null
  /** 语气：拒绝=warning、移动受阻=danger、额度等信息=info（与操作反馈区的 tone 同词表） */
  tone: 'info' | 'warning' | 'danger'
}

/**
 * 12.6 / 12.8a：供给状态的**唯一派生**（显示与判定同源）
 *
 * `marked` 是 12.8a 的结算结论（断补标记，回合内不变）；
 * `trace` 只是「是否有追溯补给」，不含 12.6c 续命；
 * `sustained` 表示本回合靠吃图上/储备/缓存续命（12.8e 括注：不算断补）。
 *
 * 4.5 / 9.5a / 12.8d 一律看 `marked`；界面若要提示"当前线"再看 `trace`。
 */
export interface SupplyStatusView {
  marked: boolean
  trace: boolean
  sustained: boolean
  status: 'inSupply' | 'sustained' | 'outOfSupply' | 'notRequired'
}

/**
 * P2（M3）：**按 attackType 参数化的参战投影**——某格可以由哪些单位攻击 / 突袭
 *
 * 常规战斗与突袭的「谁能上」共用这一份判据：
 *   · `regular`：3.2b 可攻击 + 9.1e 模式（战略 / 未释放预备不可进攻）+ 14.9d 空运后不可攻击 + 9.0 相邻；
 *   · `overrun`：逐单位过一次 `overrunEligibility`（8.1/8.1a/12.5b/14.9d/4.5a…），
 *     再用整组复判（8.1 阶段起始同格、4.8a 发起格 ≤10RE、8.1b 进格费）。
 *
 * ★ 突袭的**逐人过滤**保留：不合格者不参突、也不阻塞其余单位（8.1h 允许留驻）；
 *   整组复判失败才返回 null（这一格整体不可突袭）。常规侧返回全部合格者。
 */
export type AttackForce =
  | { attackType: 'regular'; unitIds: string[] }
  | {
      attackType: 'overrun'
      unitIds: string[]
      /** 8.1a：合格者中最紧的剩余 MP */
      mpRemaining: number
      mpCost: number
      entryCost: number
      /**
       * 8.1b（用户 2026-11-13 裁定）：候选堆叠里**因自身进格费不够**（>3 MP / All / 禁入 /
       * 违反 6.1d 对等）而不参突、留在原格的 id。它们视同本次移动已动完（由状态层落盘），
       * 与「玩家主动不勾选」（8.1h 留驻、不受结果影响）不是一回事，故单列。
       */
      entryExcludedIds: string[]
    }

/** 机型记录视图（数据层只读记录或测试用部分字段；不手写第二份接口） */
export type AircraftRecordView = Partial<DeepReadonly<AircraftRecord>> & { aircraftId: string }

/**
 * 空军算子（运行期实例：A5 空军专表的印值 + 14.1a 的部署位置）
 *
 * ★ 与地面算子（`ConsoleUnit`）分开建模：飞机没有移动模式/MA/ZOC 等地面属性，
 *   其轰炸相关的印值在 `src/data/aircraft.json`（不是 `units-*.json`）。
 *
 * ★ `hex` 同时是它的**空军基地格**（14.1a：飞机算子停在其空军基地上），故 `baseHex` 不另存。
 */
export interface ConsoleAirUnit {
  instanceId: string
  aircraftId: string
  name: string
  /**
   * 算子图档（空军专表 `images`；渲染按此取图，与地面算子同口径）
   *
   * 只做透传：画不画由渲染层决定（CODE_SPEC §3.1 渲染只读）。
   */
  images: { front: string | null; back: string | null } | null
  side: Side
  /**
   * 14.1a：飞机算子**停在其空军基地格**（激活的放在空军基地算子上方、非激活的放下方）
   *
   * ⇒ 此格**就是** 10.2b 所说的「它们基地」，也是 C9 的起飞/返航基地格。
   */
  hex: HexRef
  /** 14.1：机型代号（F 战斗机 / T 战术轰炸机 / **S 战略轰炸机** / Tpt 运输机 / comb 组合） */
  aircraftType: string
  /** 14.1a：激活/非激活（整备后转激活；出击/返航后转非激活） */
  airStatus: AirStatus
  /** 14.2e：本阶段已执行的任务数（≥1 ⇒ 本阶段不能再执行任务） */
  missionsFlownThisPhase: number
  /** 14.3e：空战值（**正面印值**；减损后用减损面值 → `airCombatRatingOf`） */
  airCombatRating: number
  /** 14.1b/14.3e：**减损面**（1 step）的空战值（null ＝ 与正面相同） */
  airCombatRatingBack: number | null
  /** 14.3a：能否发起空战（带括号空战值为 false） */
  canInitiateAirCombat: boolean
  /** 14.4c：可否产生巡逻区（战斗机） */
  canPatrolZone: boolean
  /** 14.7b：可否轰炸 */
  canBarrage: boolean
  /** 14.7d：可否低空扫射（苏军另有专规 2.2a） */
  canHipShoot: boolean
  /** 14.10：可否空投 */
  canAirDrop: boolean
  /** 印刷轰炸值（10.0e-B：不得低于它轰炸；减损后用减损面值 → `airBarrageStrengthOf`） */
  barrageStrength: number
  /** 14.1b/14.4f：**减损面**（1 step）的轰炸值（null ＝ 与正面相同） */
  barrageStrengthBack: number | null
  /** 14.1：航程（格）——与 10.2b 的「10 格短程」是两回事，勿混用 */
  rangeHexes: number
  /** 14.9a：运输容量（T；非运输机为 0） */
  transportCapacity: number
  /** 14.4f/14.4g：减损面（1 step）的运输容量（T；null ＝ 与正面相同） */
  transportCapacityBack: number | null
  /** 14.1b：军力（飞机通常 2；运行时随损失递减） */
  steps: number
  /** 14.1b：**印值**军力（飞机通常 2；IL.2 等单军力机为 1）——「是否已减损」的判据基准 */
  printedSteps: number
}

/**
 * **参战机**的可选性（B14：空军面板的算子图阵列要逐机说明「为什么点不动」）
 *
 * 三道闸的结论逐机算好（14.2f 加机窗口 / 14.2a 合计上限 / 14.2e 一阶段一次），
 * `disabledReason` 为 null 即此刻可以加进任务。**已选中的恒可点**（取消勾选不受任何闸限制）。
 */
export interface AirMissionJoinChoice {
  /** 该机（面板据它取图、名字与所在格） */
  air: ConsoleAirUnit
  /** 是否已在本次任务的参战名单里 */
  selected: boolean
  /** 此刻不能加进任务的原因（null = 可以加）；点它由面板就地出一行灰提示 */
  disabledReason: string | null
}

/**
 * 死亡堆条目：**地面算子与空军算子共用同一个死亡堆**（用户裁定）
 *
 * 依据：OCS 14.1b 里被消灭的飞机与地面单位一样进入死亡堆并可重建，
 * 故死亡堆不是「地面专用容器」。两者以 `unitId`（地面）/ `aircraftId`（空军）区分。
 */
export type DeadPileEntry = ConsoleUnit | ConsoleAirUnit

/** 专规 4.1c：一条早期换轨走廊（Entry H→Mogilev / Entry J→Orsha） */
export interface EarlyRailCorridor {
  /** 对应单位记录 id（`units-axis.json`） */
  unitId: string
  /** 走廊标签（给玩家看：`Entry H → Mogilev`） */
  label: string
  /** 目标城市格（`col.row`）；该格已换轨 ⇒ 本走廊解除限制 */
  objectiveHexKey: string | null
  /** 走廊上的铁路格（`col.row`，含两端） */
  hexKeys: readonly string[]
  /** 解不出唯一走廊的原因（非空时调用方**不做限制**，如实提示，不猜） */
  unresolved: string | null
}

/** 战斗打点输入 */
export interface BattleInput {
  rng: RngState
  attackers: readonly ConsoleUnit[]
  defenders: readonly ConsoleUnit[]
  /** 防御方选定的地形（9.3b 由防御方从候选集中选） */
  chosenTerrain: string
  /** 守方环形工事等级（16.0；无则 0） */
  hedgehogLevel?: number
  /** 9.6：攻方选定的参战单位行动值（省略则取参与单位中最高者，仅供默认展示） */
  attackerAr?: number
  /** 9.6：守方选定的参战单位行动值（省略则取参与单位中最高者，仅供默认展示） */
  defenderAr?: number
}

/** 战斗打点报告（可直接显示） */
export interface BattleReport {
  rule: CombatResult
  /** 2d6 明细 */
  dice: { count: number; faces: number[]; total: number }
  /** 攻方实际军力（已按 9.4d 地形倍率修正） */
  attackerStrength: number
  defenderStrength: number
  /** 各攻方单位所用的地形倍率（9.4d） */
  multipliers: number[]
  /** 所用地形与由此得到的 Combat Table 列位（9.3b） */
  terrain: string
  terrainLine: CombatLine
  /** 攻守所用行动值（9.6：各取参与单位中最高者） */
  attackerAR: number
  defenderAR: number
  hedgehogLevel: number
}

/** 战斗打点结果 */
export type BattleOutcome =
  { ok: true; report: BattleReport; rng: RngState } | { ok: false; reason: string }

/**
 * 界面**动作族**（阶段闸门的键）
 *
 * 与引擎的 `ActionKind` 分工不同、**不替代它**：
 *   · `ActionKind`（`engine/rules/legality.ts`）＝**时机合法性**的词表，判"这个动作在这一段合不合法"；
 *   · `ActionKey`（本处）＝**界面动作族**，判"此刻这个环节里，这条操作该不该给玩家点"，
 *     粒度贴着界面走（例如 `supply.draw` 在引擎里是 `supplyTrace` + `hqThrow` 两个 kind）。
 * 两者的**对应关系由测试钉住**（见 `ACTION_KEY_KIND`）：每个键必须能说出它在引擎里对应哪些 kind，
 * 免得界面自造一套"看起来像规则"的动作。
 */
export type ActionKey =
  /* A 整备（15.1 / 15.4） */
  | 'air.refit'
  | 'air.baseReduce'
  /* B 增援（13.6 / 13.5 / 20.0c / 专规 13.7 / 1.6c / 2.3c） */
  | 'rein.arrival'
  | 'rein.supplyArrival'
  | 'rein.rebuild'
  | 'rein.specialRepl'
  | 'rein.frontalReserves'
  /* 专规 2.4：慢动员按表解锁（2026-12-06 单列一节，位次在放完援军之后、重建之前） */
  | 'rein.slowMobilization'
  /* C 移动（12.8e / 5.4a / 6.x / 8.0 / 13.x / 15.3 / 16.0 / 20.0a / 12.11a） */
  | 'move.breakout'
  | 'move.modeChange'
  | 'move.order'
  | 'move.overrun'
  | 'move.railTransport'
  | 'move.railConversion'
  | 'move.loadUnload'
  /* 13.2c：运输点数的合并 / 拆分（只在**移动阶段**；不耗 MP） */
  | 'move.transportMerge'
  /* 13.2c：拆分单列一个键（用户 2026-12-07：两个右键项、两个窗；同一条款、同一环节闸门） */
  | 'move.transportSplit'
  /* 专规 3.6：随机事件「补给列车」的 2 SP 落点（B 段） */
  | 'rein.supplyTrain'
  | 'move.construction'
  | 'move.hedgehog'
  | 'move.breakdown'
  | 'move.dumpBlow'
  /* 12.7a/d（第五批批 B 切片 2）：运输点数 ⇄ 延补队的双向转换 */
  | 'move.extenderConvert'
  /* 轰炸（10.0；段限定见 BARRAGE_SOURCES_BY_PHASE） */
  | 'barrage.declare'
  /* F/G 战斗（9.x / 11.0） */
  | 'combat.declare'
  /* D 补给（12.10e / 12.6 / 12.8；**燃料不在本段**，12.5c 见下） */
  | 'supply.recovery'
  | 'supply.draw'
  | 'supply.fuel'
  | 'supply.attrition'
  /* E/G 预备（5.7b） */
  | 'reserve.release'
  /* 空中任务（14.2e） */
  | 'air.mission'
  /* 14.11 基地转移（14.2e 的 movementSegment：C 移动 / G 进击） */
  | 'air.transfer'
  /* 专规（B37：把"按时机分散"的三条补上闸门） */
  | 'exclusive.forage'
  | 'exclusive.panzerObligation'

/** 这一环的**行动者**是谁（2.2：E 反应段是**非行动方**的回合） */
export type ActionRole = 'active' | 'nonActive'

/** 某动作族在哪个（段，环节）被允许 */
export interface ActionGateWhere {
  /** 段（2.2 的 A–H / Pre-Turn / Turn End） */
  phase: GamePhase
  /** 环节 id（唯一出处：`engine/rules/sop-segments.ts` 的 `SopSegmentStep.id`） */
  segment: string
  /** 行动者（缺省 `active`） */
  role?: ActionRole
  /** 只对某一方存在（缺省＝双方）；B 段的抽取类动作按方不同 */
  sides?: readonly Side[]
  /**
   * **段末**（B37 新增的时机类别）
   *
   * `'end'` ＝ 该动作只在「**本段的最后一个环节**」才交给玩家（查询方用
   * `ActionGateQuery.atSegmentEnd` 声明"此刻是不是段末"）。
   * 为什么需要这一类：专规 3.4a 的分界线义务原文是**相位末**结算的事 —— 它既不是"随时可做"，
   * 也不是"整段都能做"，用现有的 (段, 环节) 二元组表达不出来。
   */
  at?: 'end'
  /**
   * 仅当该 (段, 环节) 的**允许范围比契约键本身窄**时，写明窄在哪一条
   *
   * 例：`barrage.declare` 在 C 段移动环节只放行低空扫射的空军（10.0 第二段）。
   * 菜单/面板的取值不变（仍按 key 判），本条只给动作族表落一句人话说明。
   */
  note?: string
}

/** 一个动作族的闸门条目（逐条带规则号：界面只查表，不比较规则号） */
export interface ActionGate {
  key: ActionKey
  /** 界面用语（简短） */
  label: string
  /** 规则出处（条文号） */
  rule: string
  /** 允许它的去处（空数组＝**永不交给玩家点**，如 B 段的掷骰与事件） */
  where: readonly ActionGateWhere[]
}

/** 闸门查询（界面只传这四个量：段 / 环节 / 行动者 / 本方） */
export interface ActionGateQuery {
  phase: GamePhase
  /** 环节 id（`SopSegmentStep.id`） */
  segment: string
  /** 行动者（E 反应段为 `nonActive`） */
  role: ActionRole
  /** 本方（用于按方限定的动作族） */
  side?: Side
  /**
   * 此刻是不是**本段的最后一个环节**（B37）
   *
   * 只有它显式为 `true` 时，标了 `at: 'end'` 的动作族才会被放行 —— 默认不声明即"不是段末"，
   * 免得别处的调用方在段中就把"段末才结算的事"放出去。
   */
  atSegmentEnd?: boolean
}

/**
 * 「这个算子此刻能不能被拾起」的结论
 *
 * `ok:false` 时给**规则号 + 一句人话**：界面照口径只在地图内就地冒一行灰提示（不弹窗、不换页），
 * 不参与本环节的算子**不高亮、点击不产生会话框**（用户口径：不参与环节的算子无法点击）。
 */
export type ParticipationVerdict =
  { ok: true; rule: string } | { ok: false; rule: string; reason: string }

/** 参与判定输入（地面算子） */
export interface ParticipationQuery {
  unit: ConsoleUnit
  phase: GamePhase
  /** 环节 id（`SopSegmentStep.id`） */
  segment: string
  /** 当前行动方（2.2：反应段的行动者是**非**行动方） */
  activeSide: Side
  /**
   * 9.1c：本**战斗环节**已攻击过的单位 id（账本由 store 持有，缺省＝空账本）
   *
   * 原文「在一个战斗环节中，同一个单位只能攻击一次」⇒ 已攻击过的单位在本环节**不再可拾起**
   * （用户口径 9.17⑤：「战斗环节只列**没攻击过**的可攻击战斗单位」）。
   * ★ 只影响战斗环节：同一份账本对突袭**不适用**（9.1c 下一条：移动环节同一单位可多次突袭），
   *   而 `combat.combat` / `exploitation.combat` 两个环节 id 本身就只出现在**战斗环节**上。
   */
  attackedUnitIds?: readonly string[]
}

/** 操作台日志条目（按类别着色） */
export interface WorkbenchLogEntry {
  id: string
  kind: 'info' | 'success' | 'warning' | 'danger'
  /** 规则编号（有则显示，便于对着规则书核对） */
  rule?: string
  text: string
  /**
   * 结算复核过程（W7 C11：骰点 / 计算过程 / 规则编号 / 修正来源）
   *
   * 有则界面可展开逐项复核；由 `engine/derivation-builders.ts` 的构造器给出
   * （与引擎实际用的算式同源，不是另写一遍规则）。
   */
  derivation?: Derivation
}

/**
 * 操作台可选阶段（2.2 SOP 段的一个子集，外加没有行动段的「回合准备」）
 *
 * `preTurn`（天气 / 先手判定）不属于 A–H 任何一段，但**界面停在哪、引擎就必须在哪**：
 * 等待 2.3 应答时 `phase` 必须如实为 `preTurn`，不能回退到本地段的 C 移动。
 *
 * C 移动 / E 反应 / G 进击 三段是**移动环节**（6.0/6.3a/11.0a）；F 战斗段只有轰炸与常规战斗（9.0），
 * 不能移动；A **飞机整备阶段**（15.1A）是整备的唯一时机，同样没有移动环节。
 */
export type ConsolePhase =
  | 'preTurn'
  | 'aircraftRefit'
  | 'reinforcement'
  | 'movement'
  | 'supply'
  | 'reaction'
  | 'combat'
  | 'exploitation'
  | 'cleanUp'

/**
 * 9.2 / 10.0：**结算进行中**（一场战斗或轰炸已开局、尚未收束）
 *
 * 用途：见 `settlementInProgress` 的说明 —— 它是「结算期间不许动任何单位」的唯一判据。
 */
export interface SettlementLock {
  kind: 'combat' | 'barrage'
  /** 流程所在的规则条文 */
  rule: string
  /** 给界面/日志看的中文名 */
  label: string
}

/** 已选定的交战（9.3b 地形与 9.6 行动值在此由双方选定后再结算） */
export interface BattleTarget {
  hex: HexRef
  /** 目标格内参与防御的单位（实例 id，按摆放顺序） */
  defenderIds: string[]
}

// ── B2-2b：待点格类型（从 facade 迁入，切片与 facade 共用） ──

export type HexPickCandidates = readonly HexRef[] | 'any'

export interface PendingHexPick {
  /** 用途名（界面显示"正在选格：<label>"） */
  label: string
  /** 规则号（提示里带上，玩家知道凭什么） */
  rule: string
  candidates: HexPickCandidates
  /** 命中后写回（返回是否真的写成功；false ⇒ 保留待点态） */
  apply: (hex: HexRef) => boolean
  /** 13.6：这一格属于第几条到达条目（同一格也可能改走图外盒，届时要把选格态收掉） */
  arrivalIndex?: number
}

// ── B2-2a：从 facade 迁入（空军动作切片要用；留在 facade 会造回边）──
/**
 * 9.14c：运输点组的**算子级分配**（哪些被夺取、哪些被位移）
 *
 * 规则把「混合类型时哪些被夺取」交给**拥有者玩家**选择，故界面须让他能改；
 * 默认值取引擎 `planTransportSplit` 的方案（能精确拼出表值时即精确）。
 */
export interface SpecialTransportSplit {
  group: TransportGroupResult
  /** 该组算子的**原主**（9.14c 的「拥有者玩家」；取消勾选时按它复原归属） */
  ownerSide: Side
  counters: { id: string; label: string; points: number; loadedT: number }[]
  /** 玩家当前勾选为「被夺取」的算子 */
  capturedIds: string[]
  exact: boolean
  detail: string
}

/** 9.14c/d：待玩家选择**落点**的位移项（在地图上点格） */
export interface SpecialDisplacementItem {
  unitId: string
  label: string
  kind: 'transport' | 'extender'
  detail: string
  /** 合法落点（9.14c：格距 ≤ 上限的任意图内格；9.14d：特殊拖取距离内且该格有追溯补给） */
  candidates: HexRef[]
  chosen: HexRef | null
}

/** 9.14：一次「进入敌方设施格」触发的全部待决事项 */
export interface SpecialCombatPending {
  hex: HexRef
  enteringSide: Side
  /** 9.14c：各运输点组的分配（玩家可改） */
  splits: SpecialTransportSplit[]
  /** 9.14c/d：待选落点的位移项 */
  items: SpecialDisplacementItem[]
  /** 即时处置的说明（dump/基地/工事的夺取与摧毁） */
  notes: string[]
  /** 本次掷骰（展示与复核） */
  dice: { dump?: number; trucks?: number; wagons?: number }
}

// ── B2-1：空军输入类型（原在 workbench.ts 模块级；切片需要它，按 P2-1 先例搬到这里） ──
/**
 * C9：空军交互里的玩家输入（界面 v-model 绑定）
 *
 * 纪律同 C6/C7/C8：本项**只承载玩家的选择与骰面**，不含任何规则结论；装备/归属/距离/命中
 * 一律由引擎裁定（`air-interaction.ts`）。
 */
export interface AirInputs {
  /**
   * 14.1f：天气是否允许飞行。
   *
   * 2026-12-08：本作天气只有正常 / 受限两档（专规 1.5），没有「完全禁飞」⇒ 恒为 true；
   * 面板也不再有手动开关，保留字段只为引擎规则面完整。
   */
  flyingAllowed: boolean
  /**
   * 14.7d：天气是否「正常」（专规 3.2a 轴方低空扫射的前提）
   *
   * 2026-12-08：不再由面板手动勾，唯一来源是记录轨天气标记（`workbench` 的 watch 同步）。
   */
  weatherNormal: boolean
  /** 14.2f-A：任务格（`列.行`文本） */
  targetHexText: string
  /** 14.2f-D：拦截方是否决定拦截（14.5：不强制） */
  interceptDeclared: boolean
  /**
   * 14.3e-B：**任务方点名的迎战机**（从参战飞机中任选一架；null ＝ 交引擎按 ACV 最高自动取）
   *
   * 条文：「防守方（任务方）从参战机中**指定一架**迎战」⇒ 这是玩家的**选择**，不是掷骰，
   * 故 B29 把它透出来（修前 store 里写死"名单第一架"）。
   */
  namedDefenderId: string | null
  /**
   * 14.3e-B：**逐轮点名的参战机**（下标＝第几轮；该轮不给字段 ⇒ 引擎按 ACV 最高自动取）
   *
   * 原文 B：「攻击方选择他的一个**非括号**的空军单位，然后防御方选择**任意一个**他的空军单位；
   * 这些就是**当前战斗轮**中使用的飞机」+ D：「**为每对进行一轮战斗**，直到一方成为唯一的一方」
   * ⇒ 点名是逐轮的玩家选择。攻方**只有非括号机**可选（引擎会拒括号机，见
   * `attackerMustPickNonBracketedAircraft`），守方任选。
   */
  airCombatPicks: { attackerAircraftId: string | null; defenderAircraftId: string | null }[]
  /**
   * 14.3e：逐轮空战的 2 骰 / 损失骰覆写（留空＝照常从会话 RNG 掷）
   *
   * 教学模式用它钉住「Bf.110 扫荡 LaGG.3：双方返航且各损 1 军力」这一课的骰面；
   * 与 `interceptDie` / `flakDie` 同类，只提供已存在的裁判骰入口，不改空战判定。
   */
  airCombatDice: { die: number; lossDie: number }[] | null
  /** 14.2f-D：出动的拦截机实例 id（单架，14.5） */
  interceptorId: string | null
  /** 14.5/14.3e：拦截空战的 2 骰（留空＝自动掷） */
  interceptDie: number | null
  /** 14.3e-C：拦截空战的损失骰（留空＝自动掷） */
  interceptLossDie: number | null
  /** 14.2f-E：防空 2 骰之和（留空＝自动掷） */
  flakDie: number | null
  /** 14.2f-E：14.4f 的损失归属骰（留空＝自动掷） */
  lossDie: number | null
  /** 14.2f-F：任务本身的结果说明（由玩家记入，如 C7 的轰炸结论） */
  missionNote: string
  /** 15.1B：本次整备请求的架数（逐基地操作） */
  refitCount: number
  /**
   * 15.1B：本次整备**勾选的具体飞机**（实例 id；空数组 = 按 `refitCount` 自动取前 N 架）
   *
   * 用户口径：「点机场整备按钮 → 勾选要整备的飞机」⇒ 玩家点的就是这几架。
   */
  refitAircraftIds: string[]
  /** 15.1B：付款补给站（SP 账本条目 id；缺省＝自动取最近可拖取者） */
  refitDumpId: string | null
  /** 14.11：基地转移的目的地（`列.行`文本） */
  transferToHexText: string
  /** 15.4：被指定执行缩减的地面单位实例 id（多不退、少必须补） */
  reductionUnitIds: string[]
  /** 14.2f-G：逐机返航目的地（实例 id → `列.行`文本） */
  returnHexText: Record<string, string>
  /** 14.2f-G / 专规 1.4a：逐机选择“移入图外空军盒”（true 时忽略 returnHexText） */
  returnToBox: Record<string, boolean>
  /** 14.9a：本次空运/空投装载的 **SP（T）** */
  cargoSpT: number
  /**
   * 14.9a / 14.9e（T14）：逐机货单（实例 id → 该机承运的货物 id）。
   * null＝由引擎按编成顺序确定性自动分配；显式分单时每机不得超过自身有效运力。
   */
  cargoByAircraft: { aircraftId: string; cargoIds: string[] }[] | null
  /**
   * 14.9f / 15.0b-C 的例外：**超出卸载限额的那部分货物由"在目的地格变为非激活"的运输机承运**
   *
   * 原文：「如果货物超过此限额，**如果超出部分对应的运输机在目的地格变为非激活状态**，则可以卸载
   *   超额部分的货物。」（14.9e-A 的双程飞法即在目的地变非激活）
   */
  unloadOverLimitInactive: boolean
  /** F步显式选择本次卸载的完整货物；null为自动（含单位且超限时必须选择）。 */
  unloadCargoIds: string[] | null
  /** 14.10a：本次空投的**战斗单位**（从己方已摆放单位中勾选） */
  cargoUnitIds: string[]
  /** 14.10b：空投计划的制定回合（须比执行回合早 ≥2） */
  airdropPlannedTurn: number
  /** 14.10b：计划执行回合 */
  airdropScheduledTurn: number
  /** 14.10d：逐件 2 骰和（留空自动掷；按货物件数依次取用） */
  cargoDice: number | null
  /** 表 17-4：目标格在**本阶段开始时**有己方单位（Friendly 列） */
  targetFriendlyAtPhaseStart: boolean
  /** 14.10e-E：滑翔机降落（+1） */
  gliderLanding: boolean
  /** 可选 21.12e：目标格地形 DRM（0＝不用该可选规则） */
  optionalTerrainDrm: number
  /** 14.10d：目标格内有**敌方战斗单位**（在其上着陆的货物摧毁） */
  enemyCombatUnitInTarget: boolean
  /** 9.14f：本次夺取是否**战后推进**所致（+2 DRM，表 17-6） */
  baseCaptureByAdvance: boolean
  /** 9.14f：逐机 2 骰（留空自动掷） */
  baseCaptureDice: number | null
}

/**
 * 13.2f：装卸动作的撤销账（与移动步同一把「撤销」键，按发生顺序退）
 *
 * 用户 2026-11-18 口径：「装完继续走、装完撤销（MP 与载荷都要回退）」。
 * 装卸不产生移动步，但仍是可逆的一步：记下动作前后的载荷 / MP / 补给站持仓，
 * `undoTransportHandlingNow()` 只在它比最后一个移动步更晚发生时生效。
 * 只在内存中按阶段存活（`resetMovementTracking` 清零），不进存档。
 */
export interface TransportHandlingUndoEntry {
  kind: 'load' | 'unload'
  unitId: string
  loadedBefore: number
  mpBefore: number
  /** 动作发生时已完成的移动步数：小于当前步数 ⇒ 之后又走过，撤销先退移动 */
  stepsAt: number
  /** 装载：被扣的补给站；卸载：接收 SP 的补给站 */
  dumpId?: string
  dumpHoldingsBefore?: SpHoldings
  /** 卸载时该格原本没有补给站 ⇒ 记下新建的那本，撤销时整条删掉 */
  dumpCreatedId?: string
  /** 卸载会写 12.2a 接力锁：撤销按动作前的快照回退 */
  relayLocksBefore?: Array<{
    phaseKey: string
    hex: string
    side: Side
    mode: 'transport' | 'rail'
    t: number
  }>
}
