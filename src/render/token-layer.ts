import type { HexRef, Side } from '@/data'

import { HEX_COL_SPACING_PX, HEX_RADIUS_PX, hexCanvasCorners, hexCanvasPoint } from './map-layout'
import { HEX_CHIP_ANCHORS, HEX_CHIP_SIZE_RATIO, HEX_CHIP_SLOT_STEP } from './hex-chips'
import {
  counterHitSize,
  hitStackFan,
  insideCounter,
  isNoncombatTokenLike,
  stackFanLayout,
  TOKEN_SIZE_PX,
} from './stack-fan'

export { TOKEN_INSET_RATIO, TOKEN_SIZE_PX } from './stack-fan'
import {
  MARKER_TEXTURES,
  counterImages,
  exploitTextureUrl,
  markerTextureUrl,
  reserveModeTextureUrl,
  spDenominationDiffers,
  stepLossTextureUrl,
  tokenImageUrl,
} from './token-images'

/**
 * 移动交互的地图覆盖层（C5）——算子与移动提示的 Canvas 绘制
 *
 * 本模块只画**给定数据**：可到达范围、预览路径、算子令牌。规则结论一律由
 * `engine/rules/move-interaction.ts` 给出，本模块不重算任何规则数值（CODE_SPEC §3.1）。
 *
 * 绘制前提：调用方（`map-render.drawMap`）已把变换设为世界坐标，
 * 故此处一切坐标都是世界坐标，线宽/字号只需除以 `scale` 即为「屏幕恒定粗细」。
 */

/** 算子令牌（呈现用视图，由状态层投影） */
export interface UnitToken {
  id: string
  hex: HexRef
  side: Side
  /**
   * 单位库主键（选**算子图**用；缺省 ⇒ 无图，回退矢量画法）
   *
   * 本字段是「印值以外的信息」的载体：改数值只改 `label`，换图要按 unitId + 朝向查 `images`。
   */
  unitId?: string
  /** 当前朝向（5.4a：一切数值以朝向那一面为基准，图同理）；缺省按战斗面 */
  face?: 'combat' | 'move'
  /** 该记录的算子图文件名（`units-*.json` 的 `images`）；缺省 = 无图 */
  images?: { front?: string | null; back?: string | null } | null
  /**
   * 非战斗单位类别（`noncombatKind`）
   *
   * **计数类**非战斗算子的图**随当前数值走**（SP 看点数、机场看等级、工事看等级），
   * 故要把类别与数值一并交给渲染层选图（选图逻辑在 `token-images.tokenImageUrl`）。
   */
  noncombatKind?: string | null
  /**
   * 13.5：**补员算子**种类（`pax` / `eq`；普通算子为 null）
   *
   * 补员记录在数据层写的是 `isCombat: true`（`unitKind: 'combat'`），单看 `combat` 分不出
   * 它是不是战斗单位；左键堆叠窗只摆战斗单位，故把这一项一并交出去（判据仍取自 store 的 `replKind`）。
   */
  replKind?: string | null
  /** 12.1a：SP 当前点数（决定用哪张 SP 图） */
  spPoints?: number | null
  /** 13.8d / 16.0：非战斗单位当前等级（空军基地 1–3 / 环形工事 1–4） */
  noncombatLevel?: number | null
  /**
   * 13.2f/h：已装 SP（内部以 T 计）
   *
   * **编内卡车**的两面就是「满载 1F-45 / 空载 1-45」（用户 2026-09-15 裁定），而运输单位
   * 只有移动模式（13.0）⇒ 它的面由**装载**决定，故这里把装载量交给选图入口。
   */
  loadedSpT?: number | null
  /**
   * 13.2f/h：运输点当前**载着几点 SP**（空载为 null）
   *
   * 用户 2026-11-15（实机试玩第 2 项）：运输点载补给时，点数上方挂一个运载 SP 标记。
   * 值由 store 从 `loadedSpT / SP_TO_T` 折出，本层只负责画（不重复折算规则）。
   */
  carriedSp?: number | null
  /** 令牌上显示的印值文本（如 `5-4-6`） */
  label: string
  /**
   * **全称**（单位名；角标 `label` 仍是印值）
   *
   * 拒绝/提示文案要能点名是哪一枚（2026-11-14：日志曾用印值当标识，
   * 打出「0-0-0 不参与本环节…」玩家看不出是谁）；绘制层不读这一项。
   */
  name?: string
  /**
   * 悬停 / 点开时的**全称**（缺省＝无提示）
   *
   * 只给"角标写不下全称"的令牌用：3.4b 未归属 SP 的角标是 `? N SP`（令牌 ~36px，
   * 三汉字会溢出到邻格），全称「未归属（3.4b）」放在这里，由地图悬停与右侧清单读。
   */
  tip?: string | null
  /** 是否被选中 */
  selected: boolean
  /**
   * 9.x：本方在该场战斗里的角色（只给本方；敌方顶牌不标，4.9b 不展示具体参与枚）
   */
  combatRole?: 'attacker' | 'defender' | null
  /** 9.x：当前结算步是否由这一侧决策（更粗的角色环） */
  combatEmphasis?: boolean
  /** 4.8b 的显示顺序来自状态层。 */
  combat?: boolean
  projectsZoc?: boolean
  /** 本轮移动是否已结束（4.5a-A / 6.1c / 6.2b / 掉队） */
  ended: boolean
  /**
   * B9：**本环节不参与**（B7 的 participatesIn 说不参与）⇒ 灰显且点不动
   *
   * 只标**本方**算子：敌方算子本就只读（4.9a 的雾显已在管它），再灰一层反而看不出敌我。
   */
  disabled?: boolean
  /** 生效模式字母：C 战斗 / M 移动 / R 预备 / S 战略 */
  modeLetter: string
  /** 是否混乱（5.10） */
  dg: boolean
  /** 是否需要燃料且尚未加注（12.5a） */
  awaitingFuel: boolean
  /** 是否已加注燃料（12.5） */
  fuelled: boolean
  /** 5.9：带**进击**标记（贴进击贴图标出；原先只能靠模式字母猜基础模式） */
  exploit?: boolean
  /** 5.8：处于**战略模式**（贴战略贴图） */
  strat?: boolean
  /** 12.8：**断补**（贴断补贴图） */
  outOfSupply?: boolean
  /**
   * W7 C13（4.9a）：该枚是**敌方堆叠的可见顶牌**，其下还有不可见的单位
   *
   * 只画一个提示环；**不得**据此显示枚数（枚数属于「看穿堆叠」，4.9a 不允许）。
   */
  hiddenStack?: boolean
  /**
   * 3.6e / 4.6：**已损失军力点数**（多军力单位专用 ⇒ 左上角标 `(-N)`）
   *
   * 规则原文（通规 v4.3）：
   *   3.6e「**军力损失标记**。用于显示**多军力单位**的军力损失。」
   *   4.6「一个多军力单位每损失 1 点军力，其 RE 规模便减一（9.11）。所有其他战斗单位在承受
   *        军力损失时，都视为只有 1 点军力，与其 RE 规模无关。」
   *   ⇒ 只有**多军力**单位（印值军力 > 1）才用得上这个标记，N ＝ 印值军力 − 当前军力。
   *
   * ★ **战雾纪律（4.9a）**：「虽然敌方玩家会得知最上方单位是否处于战略模式、DG，或是否断补，
   *   但**无权获取部队储备或损失军力**的情况」⇒ 敌方那一枚**不画**这个角标。
   *   裁剪在 store 的令牌投影里做（只给己方算 `stepsLost`），本模块**只画传进来的数**，
   *   不自己判敌我——判据只有一处，免得两处口径打架。
   */
  stepsLost?: number
  /**
   * W7 C16：该枚是**飞机**（14.1a：停在其空军基地格）
   *
   * 飞机与地面算子画法不同（菱形 + 机型字母），以免玩家把停在同一基地格的飞机当地面单位。
   */
  air?: boolean
  /** 初设时让基地边露出可操作的本方飞机。 */
  setupAir?: boolean
  /**
   * 2v2 席位提示环：北/南归属、待过线移交、3.4 冻结。
   *
   * 只给**本阵营**算子；敌方顶牌不透露席位（4.9a）。由状态层投影，本层只画。
   */
  teamRing?: 'north' | 'south' | 'transfer' | 'frozen' | null
  /**
   * 批 E（用户 2026-11-16）：该枚是**指挥部**（13.1b：`specialized` 含 `hq` 或带印值投递距离）
   *
   * 只在**本方**令牌上给（4.9a：敌方顶牌不额外透露"这格有 HQ"）；标记画在格内**左中**。
   */
  hq?: boolean
}

/** 可到达格提示 */
export interface ReachableHint {
  hex: HexRef
  /** 走到该格的累计 MP（圈内数字） */
  mpSpent: number
  /** 到达后被迫停止（4.5a-A） */
  forcedStop: boolean
  /** 只能靠 6.1c 最小移动到达 */
  minimumMove: boolean
  /** 该格处于未抵消的敌方 ZOC（4.5a-A：进入须确认） */
  inEnemyZoc: boolean
}

/** 9.x 战斗中段的格级构成（攻方格 / 防御格 / 当前强调侧） */
export interface CombatHexOverlay {
  attackerHexes: readonly HexRef[]
  defenderHex: HexRef
  /** 当前结算步该强调的一侧；null = 双方并列（补给/奇袭/战斗骰） */
  emphasis: 'attacker' | 'defender' | null
}

/** 移动覆盖层 */
export interface MovementOverlay {
  tokens: readonly UnitToken[]
  /** 可到达范围（本次移动中的活跃单位） */
  reachable: readonly ReachableHint[]
  /** 预览路径（起点…目标；空数组表示无预览） */
  path: readonly HexRef[]
  /** 本次移动的起点格（高亮起脚点） */
  startHex: HexRef | null
  /** 已选中的单位实例 id（高亮用） */
  selectedIds: readonly string[]
  /**
   * **就地展开的堆叠**（B2，用户 2026-09-16 #1）
   *
   * 点格即在该格内把每一枚摊开（不再只画顶牌）：`page` 为当前页（>4 枚时分页，点角标翻页）。
   * 未展开（undefined/null）时维持原状：一格只画顶牌 + 枚数角标。
   */
  expandedStack?: { hex: HexRef; page: number } | null
  /**
   * 可突袭目标（W7 C16：8.0/8.1 的**行进间强攻**）
   *
   * 移动中，相邻且满足 8.1a（剩余 MP ≥ 3）/8.1b（进格 ≤ 3 MP）/8.1c 的敌方格即候选；
   * 判定由 `engine/rules/move.ts#canOverrun` 与 `overrun.ts#overrunEligibility` 给出，
   * 本模块只画一个与前两者**不同色**的环 + 代价文字（3 MP），让玩家一眼看出「这里能突袭」。
   */
  overrunTargets?: readonly OverrunTargetHint[]
  /**
   * 条 21（批 F·F2）：战斗段「可攻击位置」高亮（9.0/9.1）
   *
   * 战斗工具已开、且尚未选定防御格时，把「当前攻方选择集能合法攻击的敌方战斗单位所在格」
   * 实时算出来画一个与前两者**不同色**的环，让玩家一眼看出「这里能打」。判定一律来自
   * 状态层的 `combatAttackableHexes`（引擎 `checkLegality` 裁决），本模块只画环。
   */
  combatAttackableHexes?: readonly HexRef[]
  /**
   * 9.x 战斗中段的**战斗构成**（用户 2026-11-18）
   *
   * 进 9.2 之后仍要看清「哪一格在攻、哪一格在守」；当前结算步（宣布/损失/撤退/推进）
   * 用更粗的环强调该决策的一侧。参与枚的角色只放在本方 token 上（`combatRole`），
   * 敌方顶牌不标具体参与枚（4.9b）。
   */
  combat?: CombatHexOverlay | null
  /**
   * 9.12 撤退落点（W7 C16：战斗收尾的「就在地图上选撤退格」）
   *
   * 分两组画：`safe`＝走**最优路径**可绕开敌方未抵消 ZOC 的落点，`zoc`＝最优也必须进 ZOC
   * （9.12e：进入即 DG；此前已 DG 再损 1 点）。分档取自 `RetreatDestinationPlan.outcome`，
   * 与确认撤退的逐格结算是同一份判定；数据来自 `engine/rules/battle.ts#planRetreatDestinations`。
   */
  retreat?: RetreatOverlay | null
  /**
   * 批 C（9.10b 攻先守后）：**对手已经定下**的撤退路径与落点
   *
   * 守方选自己的落点时，攻方的撤退已摆在图上（9.12c 无隐藏信息规则）。用与 `retreat`
   * 不同的蓝色虚线画，避免和自己的候选（青绿/橙红）混成一个图例；只读、不可点。
   */
  retreatOther?: RetreatOtherOverlay | null
  /**
   * 9.12g 战后推进格（W7 C16）
   *
   * 防御格已清空时，攻方可以推进到该格；数据来自状态层（`combatDefendingHexCleared` + 防御格坐标）。
   */
  advance?: readonly HexRef[]
  /**
   * 可消耗的补给站（W7 C16：发起战斗/轰炸时「高亮该方可选择的补给站」）
   *
   * 数据来自状态层的 SP 账本（12.1b 任何含 SP 的位置都是补给站）。
   */
  payDumps?: readonly SupplyPickHint[]
  /** 补给覆盖层（C8：拖取/投递可视化；无则 null） */
  supply?: SupplyOverlay | null
  /** 巡逻区覆盖层（C9：14.4c；无则 null） */
  patrolZone?: PatrolZoneOverlay | null
  /**
   * 9.14c/d：设施/后勤目标被夺取后，**由原主选择的位移落点**（无待决则 null）
   *
   * 规则原文（9.14c）：「其余的则会被转移（有点像撤退）」＋「敌方单位、ZOC 和禁入地形都**不会影响**
   * 运输点数的转移，只需拿起运输点数并将其放置在新的位置上即可」；9.14d 同理（另加「该格此时拥有
   * 追溯补给」）。故候选格按**格距上限**（9.14c＝rules-constants 的 transportDisplaceMaxHexes；
   * 9.14d＝该延补队的特殊拖取距离）铺出，由玩家在地图上点选。
   */
  specialDisplace?: SpecialDisplaceOverlay | null
  /**
   * 初设落点候选（W7 C14：地图点选放置）
   *
   * 玩家在「初设单位 box」里点了一项 ⇒ 该项的合法落点在此高亮。数据一律来自引擎
   * （自选格项＝`setupCandidates`；飞机＝`planAirSetup` 的 `candidates`），故高亮的一定合法。
   * 点其中一格即落位（`setup.placeAtHex`）；与其它覆盖层互斥使用。
   */
  setupCandidates?: readonly HexRef[] | null
  /**
   * B27：**通用「待点格」的候选**（增援落点 / 工事格 / 补给站 / 铁路卸货格 / 空军基地格 …）
   *
   * 与 `setupCandidates` 同一种画法（青柠虚线环），区别只在触发源：初设走 `setup.placing`，
   * 其余"要一个格号"的动作全走 store 的待点态。候选为 `'any'` 时不铺高亮（map-view 给 null），
   * 此时那一行提示会说"点地图上任意一格"。
   */
  pickCandidates?: readonly HexRef[] | null
  /**
   * 15.1：整备的付款补给站候选（W7 C16）
   *
   * 用户口径：「勾选要整备的飞机后，吃补给的方式与其它方式一致 —— 点地图上高亮的可用补给进行消耗」。
   * 与 12.4 的战斗付款（`payDumps`）同一种画法（金黄方框），点它即付 1T 并结算整备。
   */
  refitPay?: readonly SupplyPickHint[] | null
  /**
   * ⑦ 12.3a / 12.3b：**选源时可点的来源格**（地图上点格即选定；再点同一格取消）
   *
   * 数据来自状态层的 `supplyPickSourceHints`（只收引擎判过 `ok` 且带 SP 的来源，一格一条）。
   */
  supplyPick?: readonly SupplyPickHint[] | null
  /**
   * 统一「可选补给源」通道（用户 2026-11-16 报告 #2）
   *
   * 整备、加油、攻击、炮击、建造/工事这些「点补给站付具象补给」的操作**共用这一套画法**
   * （金黄方框 ＋ 角标；不够付＝虚线空心）。状态层把各操作的候选合到这里，同屏只画一套，
   * 不再让每个操作各自用一层地图高亮。
   */
  supplyPay?: readonly SupplyPickHint[] | null
  /**
   * 条 4：**可整备的机场格**（15.1/15.1B；本轮补的 27 条核对缺口）
   *
   * 判据在状态层 `workbench.refitAirbaseHexes`（本方基地 ∧ 本阶段未整备过 ∧ 有非激活机 ∧ 能拖到 1T）。
   * 与付款来源的金黄方框**不同色**（青蓝实线环），让玩家先看到"哪些机场此刻能整备"；
   * 整备后该基地进 `refitDoneBaseIds`、飞机转激活 ⇒ 下一帧自动不再高亮。
   */
  refitAirbases?: readonly HexRef[] | null
  /**
   * 条 6（R3）：**可突围堆叠**高亮（12.8e）
   *
   * 突围环节里，能真正突围（过 `canBreakout` 判据）的单位所在格在此高亮——琥珀金实心环，
   * 与"待点格候选"同色系但更实，提示玩家"点这枚即自动结算突围"。无则 undefined（不铺）。
   */
  breakoutHexes?: readonly HexRef[] | null
  /**
   * 4.5：**控制区（ZOC）覆盖格集合**（无则 null）
   *
   * 数据来自 `engine/rules/zoc.ts#zocHexes`（唯一实现）：只收**投射 ZOC** 的单位
   * （可攻击 + 战斗模式 + 有追溯补给，4.5）的六邻格，图外格不计。
   * 分两组画：`friendly`＝本方 ZOC（浅色描边），`enemy`＝敌方 ZOC（警示色虚线）。
   */
  zoc?: ZocOverlay | null
  /**
   * 联机只读：**对方刚走完的一步**（短时轨迹，用户 2026-12-05）
   *
   * 只在"本机没有写权、正在看对方操作"时由状态层生成；生成端已按 4.9a 过滤：
   * 该枚在起点格与终点格都必须对本方可见，否则不进来（轨迹本身也会泄露未公开位置）。
   * `progress` 由视图层按时间推进（0→1），绘制只做淡出，不参与任何规则判定。
   */
  remoteMoves?: readonly RemoteMoveTrail[] | null
}

/** 远端移动尾迹（联机只读视角的一条虚线；渲染只读） */
export interface RemoteMoveTrail {
  /** 单位实例 id（去重/测试用） */
  id: string
  from: HexRef
  to: HexRef
  /** 描画进度 0…1（1 = 完全显示，越小越淡） */
  progress: number
}

/** 4.5：ZOC 覆盖层（按方分两组） */
export interface ZocOverlay {
  friendly: readonly HexRef[]
  enemy: readonly HexRef[]
}

/** 9.14c/d 位移落点的两组候选（`chosen` ＝玩家已选定的落点，用实心强调） */
export interface SpecialDisplaceOverlay {
  /** 全部合法落点（格距上限内；不过滤地形与敌情——规则明说无影响） */
  candidates: readonly HexRef[]
  /** 玩家已选定的落点 */
  chosen: readonly HexRef[]
}

/** 9.12 撤退落点的三组候选（安全格 / 有 ZOC 影响格 / 选了会被消灭的落点） */
export interface RetreatOverlay {
  /** 不在敌方未抵消 ZOC 内的落点 */
  safe: readonly HexRef[]
  /** 9.12e：在敌方未抵消 ZOC 内的落点（进入即 DG） */
  zoc: readonly HexRef[]
  /**
   * 9.12 / 9.12b：选它会被消灭的落点
   *
   * 「必须穿过敌方占据的格或禁入地形 ⇒ 消灭这些单位」与「任何模式下都不可移动者被迫撤退时
   * 被直接摧毁」——规则允许的结局，故同样画出来，但用危险色与虚线区分。
   */
  doomed?: readonly HexRef[]
}

/** 批 C：对手已定的撤退（落点 + 路径） */
export interface RetreatOtherOverlay {
  /** 已选落点（画蓝色虚线环） */
  hexes: readonly HexRef[]
  /** 撤退路径（含起点与落点；画蓝色虚线折线） */
  paths: readonly (readonly HexRef[])[]
}

/** 可消耗的补给站提示（12.1b；`selected` 为已选中的那一个） */
export interface SupplyPickHint {
  hex: HexRef
  /** 显示的持仓文本（如 `3 SP / 2 T`） */
  label: string
  /** 是否已被选中 */
  selected: boolean
  /**
   * 本次付款**付得出**（12.1a：该来源的 T 够本次需求）
   *
   * `false` ⇒ 仍画在图上（让玩家看到"这处不够"），但用**虚线空心**方框，与可付的金黄实心方框区分。
   * 缺省按可付处理（旧调用点不传）。
   */
  affordable?: boolean
}

/** 可突袭目标提示（W7 C16：8.1a 每次 3 MP） */
export interface OverrunTargetHint {
  hex: HexRef
  /** 每次突袭的固定 MP 代价（8.1a：本作 3） */
  mpCost: number
  /** 该格是否为当前**预览路径的下一步**（点它＝沿路径走到相邻格后立即突袭） */
  adjacentToPath: boolean
}

/**
 * 巡逻区覆盖层（C9：14.4c 的可视化）
 *
 * 「巡逻区是由任何拥有一个或多个激活战斗机的空军基地创建的防御区域，从空军基地向所有方向延伸 10 格」
 * ⇒ `friendly` 为本方巡逻区（拦截与防空都由此产生），`enemy` 为对手巡逻区（进入即受更猛烈防空）。
 * 数据来自 `engine/rules/air-interaction.ts#patrolZoneHexes`，本模块只画给定数据。
 */
export interface PatrolZoneOverlay {
  /** 本方巡逻区覆盖的格 */
  friendly: readonly HexRef[]
  /** 对手巡逻区覆盖的格 */
  enemy: readonly HexRef[]
  /**
   * 产生本方巡逻区的基地格（14.4c：基地格内有激活战斗机）
   *
   * 覆盖格是大范围虚线；来源基地用**浅色粗环 + 阵营色细环**另画，避免"有巡逻区但看不出从哪来"。
   */
  friendlySources?: readonly HexRef[]
  /** 产生对手巡逻区的基地格（同上，对手色） */
  enemySources?: readonly HexRef[]
}

/**
 * 补给覆盖层（C8：12.3a 拖取 / 12.3b 投递的**可视化**）
 *
 * 数据全部来自 `engine/rules/supply-interaction.ts`：
 *   - `coverage` = `supplyCoverage`（12.3d：沿补给路径逐格移动能到达的范围）；
 *   - `path`     = 来源到单位的**最省路径**（12.3d，含起终点）；
 *   - `viaAdjacency` = 12.3c「相邻即可」（路径终点是单位的相邻格而非其自身）。
 * 本模块只画给定数据，不做任何规则计算（CODE_SPEC §3.1）。
 */
export interface SupplyOverlay {
  /** 12.3a/12.3b：该来源的覆盖范围（含到每格的补给消耗 MP） */
  coverage: readonly { hex: HexRef; mp: number }[]
  /** 12.3d：来源到受补给单位的最省路径（含起终点） */
  path: readonly HexRef[]
  /** 补给来源格（高亮） */
  sourceHex: HexRef | null
  /** 受补给单位所在格（高亮） */
  targetHex: HexRef | null
  /** 12.3c：是否靠「相邻即可」成立 */
  viaAdjacency: boolean
}

/** 覆盖层配色（呈现用；与 tokens.css 的语义色一致） */
export const OVERLAY_PALETTE = {
  axis: '#7a2b2b',
  soviet: '#2f4a6b',
  axisEdge: '#4a1a1a',
  sovietEdge: '#1b2c41',
  ended: 'rgba(32, 30, 26, 0.45)',
  /** B9：本环节不参与的算子（比 ended 浅一档，免得与"本轮已动过"混淆；描边换中性灰） */
  disabled: 'rgba(32, 30, 26, 0.28)',
  disabledEdge: '#8a8377',
  reachable: 'rgba(70, 96, 76, 0.16)',
  reachableEdge: 'rgba(70, 96, 76, 0.75)',
  forcedStopEdge: 'rgba(160, 106, 31, 0.95)',
  zocEdge: 'rgba(140, 47, 34, 0.9)',
  path: '#8a6420',
  select: '#e0b64a',
  start: '#3a5a78',
  /** 2v2 团队席位环：北席青、南席橙、待过线紫、3.4 冻结灰。 */
  teamNorthEdge: '#4c9ec9',
  teamSouthEdge: '#c98a3f',
  teamTransferEdge: '#9a6ec4',
  teamFrozenEdge: '#8a8f94',
  tokenText: '#ffffff',
  badge: '#201e1a',
  fuel: '#a06a1f',
  /** 3.6e：多军力单位的**军力损失**角标 `(-N)`（醒目但不压过 DG / 断补这些状态色） */
  lossBadge: '#8c2f22',
  /** W7 C13（4.9a）：敌方格「其下还有不可见单位」的提示环（只用虚线描边，不透露枚数） */
  hiddenStackEdge: 'rgba(232, 226, 210, 0.9)',
  /** 联机只读（2026-12-05）：对方刚走完的一步——冷青色虚线，与本地操作的琥珀/绿色区分 */
  remoteMove: 'rgba(120, 190, 210, 0.95)',
  // C8 补给覆盖层（与移动范围的绿色区分：用青色系）
  supplyCoverage: 'rgba(58, 122, 138, 0.16)',
  supplyCoverageEdge: 'rgba(58, 122, 138, 0.7)',
  supplyMpText: '#20505c',
  supplyPath: '#1f7f8f',
  supplySource: '#14606e',
  supplyTarget: '#e0b64a',
  // C9 巡逻区（14.4c）：本方蓝、对手红，虚线只描边
  patrolZoneFriendly: 'rgba(47, 74, 107, 0.55)',
  patrolZoneEnemy: 'rgba(140, 47, 34, 0.55)',
  /** C9 巡逻区来源基地：先用浅色粗环打底，再叠阵营色细环 ⇒ 在虚线区里也能一眼认出 */
  patrolSourceHalo: 'rgba(255, 249, 230, 0.92)',
  patrolSourceFriendly: 'rgba(32, 74, 140, 1)',
  patrolSourceEnemy: 'rgba(176, 30, 20, 1)',
  /** 4.5：本方 ZOC（极轻填充 + 细描边，避免盖住地图） */
  zocFriendly: 'rgba(47, 74, 107, 0.10)',
  zocFriendlyEdge: 'rgba(47, 74, 107, 0.45)',
  /** 4.5：敌方 ZOC（警示色填充 + 虚线描边） */
  zocEnemy: 'rgba(140, 47, 34, 0.12)',
  zocEnemyEdge: 'rgba(140, 47, 34, 0.6)',
  /** W7 C16：可突袭目标（8.0/8.1）——用紫色系与「可到达（绿）/强制停止（琥珀）/ZOC（红）」区分 */
  overrunTarget: 'rgba(96, 62, 122, 0.22)',
  overrunTargetEdge: 'rgba(96, 62, 122, 0.95)',
  overrunText: '#4a2f60',
  /** W7 C16：9.12 撤退落点——安全格（青绿）/ 有 ZOC 影响格（橙红，进入即 DG）/ 会被消灭的落点（暗红） */
  retreatSafe: 'rgba(38, 122, 108, 0.18)',
  retreatSafeEdge: 'rgba(38, 122, 108, 0.95)',
  retreatZoc: 'rgba(186, 96, 34, 0.18)',
  retreatZocEdge: 'rgba(186, 96, 34, 0.95)',
  retreatDoomed: 'rgba(140, 47, 34, 0.16)',
  retreatDoomedEdge: 'rgba(140, 47, 34, 0.95)',
  retreatText: '#1f5f54',
  /** 批 C：对手已定的撤退（蓝色，与自己的青绿/橙红候选分开） */
  retreatOther: 'rgba(47, 74, 107, 0.16)',
  retreatOtherEdge: 'rgba(47, 74, 107, 0.95)',
  retreatOtherText: '#2f4a6b',
  /** W7 C16：9.12g 战后推进格（橄榄绿） */
  advance: 'rgba(104, 122, 32, 0.20)',
  advanceEdge: 'rgba(104, 122, 32, 0.95)',
  /** W7 C16：可消耗的补给站（12.1b）——金黄方框；选中者实心 */
  payDump: 'rgba(224, 182, 74, 0.85)',
  payDumpSelected: 'rgba(138, 100, 32, 0.95)',
  payDumpEdge: '#5a4415',
  /** 9.14c/d：位移落点候选（青色系，与撤退的青绿区分：更偏蓝） */
  displace: 'rgba(42, 96, 138, 0.16)',
  displaceEdge: 'rgba(42, 96, 138, 0.9)',
  displaceChosen: 'rgba(42, 96, 138, 0.42)',
  displaceChosenEdge: '#1d4a6b',
  displaceText: '#1d4a6b',
  /** 同格枚数角标（4.8：一格只画一枚，其余以枚数标出） */
  stackBadge: '#1d2330',
  stackBadgeEdge: '#f2e6c8',
  stackBadgeText: '#f2e6c8',
  /** 初设落点候选（W7 C14）——青柠色，与移动/撤退/位移各色区分 */
  setupCandidate: 'rgba(122, 168, 42, 0.24)',
  setupCandidateEdge: 'rgba(96, 138, 32, 0.95)',
  setupCandidateText: '#4a6b1d',
  /** 条 6（R3）：可突围堆叠高亮（12.8e）——琥珀金与通用待点格区分，醒目提示"点这枚即突围" */
  breakout: 'rgba(214, 138, 30, 0.24)',
  breakoutEdge: 'rgba(214, 138, 30, 0.96)',
  breakoutText: '#8a5a14',
  /** 条 21（批 F·F2）：战斗段「可攻击位置」高亮——暖红环（攻击=红，与突袭紫、到达绿区分） */
  combatAttackable: 'rgba(176, 42, 38, 0.20)',
  combatAttackableEdge: 'rgba(176, 42, 38, 0.95)',
  combatAttackableText: '#8a1f1c',
  /** 9.x 战斗中段：攻方格（暖红虚环）与守方格（蓝实环），同一 OVERLAY_PALETTE 内 */
  combatAttacker: 'rgba(176, 42, 38, 0.16)',
  combatAttackerEdge: 'rgba(176, 42, 38, 0.95)',
  combatDefender: 'rgba(42, 96, 138, 0.18)',
  combatDefenderEdge: 'rgba(42, 96, 138, 0.95)',
  /** 条 4：可整备机场格（15.1）——青蓝环，与付款来源金黄、可攻击暖红区分 */
  refitAirbase: 'rgba(26, 116, 138, 0.18)',
  refitAirbaseEdge: 'rgba(26, 116, 138, 0.95)',
} as const

/** 可到达圈的半径（世界像素） */
const REACHABLE_RADIUS_PX = HEX_COL_SPACING_PX * 0.3

/**
 * 该覆盖层要用到的**算子图** URL（供 `MapCanvas` 预载；已去重）
 *
 * 与「贴图」分开：算子图随盘面走（每个单位一张），贴图固定 9 张。
 * 与 `drawToken` 用**同一个**选图入口（`tokenImageUrl`），否则预载的与实际画的不一致。
 */
export function overlayImageUrls(overlay: MovementOverlay): string[] {
  const urls = new Set<string>()
  for (const token of overlay.tokens) {
    const url = tokenImageUrl(token)
    if (url !== null) urls.add(url)
  }
  return [...urls]
}

/** 格键（`列.行`；与 `map-layout.BOARD_HEX_KEYS` 同一写法，供视口裁剪做 O(1) 判定） */
export function overlayHexKey(hex: HexRef): string {
  return `${hex.col}.${hex.row}`
}

/**
 * 视口裁剪（W7 C16：`视口内算子与重绘的性能底线`）
 *
 * 只保留落在 `visibleKeys` 里的元素：算子、可到达格、可突袭目标、补给覆盖格、巡逻区格。
 * **路径（`path`）与起点格不过滤** —— 它们是「玩家此刻正在操作的这一条线」，通常几十格以内，
 * 且一旦被裁掉会让玩家看不到自己刚点的路线（正确性优先于这点开销）。
 *
 * 这是纯函数：给定 overlay 与可见格集合，返回**新的** overlay（不改原对象），故可单测。
 */
export function cullOverlay(
  overlay: MovementOverlay,
  visibleKeys: ReadonlySet<string>,
): MovementOverlay {
  const visible = (hex: HexRef): boolean => visibleKeys.has(overlayHexKey(hex))
  return {
    tokens: overlay.tokens.filter((token) => visible(token.hex)),
    reachable: overlay.reachable.filter((hint) => visible(hint.hex)),
    path: overlay.path,
    startHex: overlay.startHex,
    selectedIds: overlay.selectedIds,
    ...(overlay.overrunTargets === undefined
      ? {}
      : { overrunTargets: overlay.overrunTargets.filter((hint) => visible(hint.hex)) }),
    ...(overlay.combatAttackableHexes === undefined
      ? {}
      : {
          combatAttackableHexes: overlay.combatAttackableHexes.filter((hint) => visible(hint)),
        }),
    ...(overlay.combat === undefined || overlay.combat === null
      ? { combat: overlay.combat }
      : {
          combat: visible(overlay.combat.defenderHex)
            ? {
                ...overlay.combat,
                attackerHexes: overlay.combat.attackerHexes.filter((hex) => visible(hex)),
              }
            : null,
        }),
    ...(overlay.retreat === undefined || overlay.retreat === null
      ? { retreat: overlay.retreat }
      : {
          retreat: {
            safe: overlay.retreat.safe.filter((hex) => visible(hex)),
            zoc: overlay.retreat.zoc.filter((hex) => visible(hex)),
            ...(overlay.retreat.doomed === undefined
              ? {}
              : { doomed: overlay.retreat.doomed.filter((hex) => visible(hex)) }),
          },
        }),
    ...(overlay.retreatOther === undefined || overlay.retreatOther === null
      ? { retreatOther: overlay.retreatOther }
      : {
          retreatOther: {
            hexes: overlay.retreatOther.hexes.filter((hex) => visible(hex)),
            // 路径与 `path` 同口径：不裁，保证玩家能看到对手完整的撤退线
            paths: overlay.retreatOther.paths,
          },
        }),
    ...(overlay.advance === undefined
      ? {}
      : { advance: overlay.advance.filter((hex) => visible(hex)) }),
    ...(overlay.payDumps === undefined
      ? {}
      : { payDumps: overlay.payDumps.filter((hint) => visible(hint.hex)) }),
    ...(overlay.refitPay === undefined || overlay.refitPay === null
      ? { refitPay: overlay.refitPay }
      : { refitPay: overlay.refitPay.filter((hint) => visible(hint.hex)) }),
    ...(overlay.supplyPick === undefined || overlay.supplyPick === null
      ? { supplyPick: overlay.supplyPick }
      : { supplyPick: overlay.supplyPick.filter((hint) => visible(hint.hex)) }),
    ...(overlay.supplyPay === undefined || overlay.supplyPay === null
      ? { supplyPay: overlay.supplyPay }
      : { supplyPay: overlay.supplyPay.filter((hint) => visible(hint.hex)) }),
    ...(overlay.refitAirbases === undefined || overlay.refitAirbases === null
      ? { refitAirbases: overlay.refitAirbases }
      : { refitAirbases: overlay.refitAirbases.filter((hex) => visible(hex)) }),
    ...(overlay.supply === undefined || overlay.supply === null
      ? { supply: overlay.supply }
      : {
          supply: {
            ...overlay.supply,
            coverage: overlay.supply.coverage.filter((row) => visible(row.hex)),
          },
        }),
    ...(overlay.patrolZone === undefined || overlay.patrolZone === null
      ? { patrolZone: overlay.patrolZone }
      : {
          patrolZone: {
            ...overlay.patrolZone,
            friendly: overlay.patrolZone.friendly.filter((hex) => visible(hex)),
            enemy: overlay.patrolZone.enemy.filter((hex) => visible(hex)),
            ...(overlay.patrolZone.friendlySources === undefined
              ? {}
              : {
                  friendlySources: overlay.patrolZone.friendlySources.filter((hex) => visible(hex)),
                }),
            ...(overlay.patrolZone.enemySources === undefined
              ? {}
              : {
                  enemySources: overlay.patrolZone.enemySources.filter((hex) => visible(hex)),
                }),
          },
        }),
    ...(overlay.specialDisplace === undefined || overlay.specialDisplace === null
      ? { specialDisplace: overlay.specialDisplace }
      : {
          specialDisplace: {
            candidates: overlay.specialDisplace.candidates.filter((hex) => visible(hex)),
            chosen: overlay.specialDisplace.chosen,
          },
        }),
    ...(overlay.setupCandidates === undefined || overlay.setupCandidates === null
      ? { setupCandidates: overlay.setupCandidates }
      : { setupCandidates: overlay.setupCandidates.filter((hex) => visible(hex)) }),
    // B27：通用待点格的候选同法裁剪（视角外不画）
    ...(overlay.pickCandidates === undefined || overlay.pickCandidates === null
      ? { pickCandidates: overlay.pickCandidates }
      : { pickCandidates: overlay.pickCandidates.filter((hex) => visible(hex)) }),
    // 条 6（R3）：可突围堆叠高亮同理裁剪（视角外不画）
    ...(overlay.breakoutHexes === undefined || overlay.breakoutHexes === null
      ? { breakoutHexes: overlay.breakoutHexes }
      : { breakoutHexes: overlay.breakoutHexes.filter((hex) => visible(hex)) }),
    /*
     * B2 就地摊开：**必须透传**（不可省）。
     *
     * 展开态是"整格"的属性，不随单个 token 裁剪；省略它的后果不是"少画一点"，
     * 而是 `drawMovementOverlay` 里 `visible.expandedStack ?? null` 恒为 null ⇒
     * 扇面一枚都不画，可 store 侧的命中（`handleStackClick` 读的是 store 的 `expandedStack`）
     * 仍按"已摊开"消费点击 ⇒ 玩家看到"点堆叠第一次没反应、第二次连点也没反应"。
     */
    expandedStack: overlay.expandedStack,
    // 4.5：控制区图层同理——`visible.zoc` 恒 undefined 等于"图层开关完全无效"
    zoc:
      overlay.zoc === undefined || overlay.zoc === null
        ? overlay.zoc
        : {
            friendly: overlay.zoc.friendly.filter((hex) => visible(hex)),
            enemy: overlay.zoc.enemy.filter((hex) => visible(hex)),
          },
    /*
     * 联机只读的移动尾迹：**整条透传**（两端格已在生成端按 4.9a 过滤；轨迹必须成对出现，
     * 单独裁掉一端只剩一条断线，反而看不出"从哪走到哪"）。
     */
    ...(overlay.remoteMoves === undefined ? {} : { remoteMoves: overlay.remoteMoves }),
  }
}

/** 绘制给定格的六角外框 */
function traceHex(ctx: CanvasRenderingContext2D, hex: HexRef): void {
  const corners = hexCanvasCorners(hex)
  ctx.beginPath()
  corners.forEach((corner, index) => {
    if (index === 0) ctx.moveTo(corner.x, corner.y)
    else ctx.lineTo(corner.x, corner.y)
  })
  ctx.closePath()
}

/**
 * 绘制移动覆盖层
 *
 * @param scale 当前视口倍率（用于把线宽/字号换算回世界单位）
 * @param visibleKeys 视口内格键集合（W7 C16：给了就**只画视口内的元素**；缺省全画，兼容旧调用）
 */
export function drawMovementOverlay(
  ctx: CanvasRenderingContext2D,
  overlay: MovementOverlay,
  scale: number,
  visibleKeys?: ReadonlySet<string>,
): void {
  // W7 C16 性能底线：视口裁剪放在**唯一入口**里，绘制代码不再关心可见性
  const visible = visibleKeys === undefined ? overlay : cullOverlay(overlay, visibleKeys)

  // ① 可突袭目标（8.0/8.1）：紫色环 + 代价，画在可到达范围**之下**以免盖住 MP 数字
  if (visible.overrunTargets !== undefined && visible.overrunTargets.length > 0) {
    ctx.lineWidth = 3 / scale
    for (const hint of visible.overrunTargets) {
      traceHex(ctx, hint.hex)
      ctx.fillStyle = OVERLAY_PALETTE.overrunTarget
      ctx.fill()
      ctx.strokeStyle = OVERLAY_PALETTE.overrunTargetEdge
      ctx.setLineDash(hint.adjacentToPath ? [] : [5 / scale, 3 / scale])
      ctx.stroke()
      ctx.setLineDash([])
      const center = hexCanvasPoint(hint.hex)
      ctx.font = `${(11 / scale).toFixed(1)}px ui-monospace, monospace`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = OVERLAY_PALETTE.overrunText
      ctx.fillText(
        `突袭 ${formatMp(hint.mpCost)} MP`,
        center.x,
        center.y + REACHABLE_RADIUS_PX * 1.1,
      )
    }
  }

  // ①-a 条 21（批 F·F2）：战斗段「可攻击位置」高亮（9.0/9.1）——暖红环，画在可突袭环之上、撤退格之下
  if (visible.combatAttackableHexes !== undefined && visible.combatAttackableHexes.length > 0) {
    ctx.lineWidth = 3 / scale
    for (const hex of visible.combatAttackableHexes) {
      traceHex(ctx, hex)
      ctx.fillStyle = OVERLAY_PALETTE.combatAttackable
      ctx.fill()
      ctx.strokeStyle = OVERLAY_PALETTE.combatAttackableEdge
      ctx.setLineDash([4 / scale, 3 / scale])
      ctx.stroke()
      ctx.setLineDash([])
    }
  }

  // ①-a1b 9.x 战斗中段：攻方格（红虚环）/ 守方格（蓝实环）；当前决策侧加粗
  if (visible.combat !== undefined && visible.combat !== null) {
    const { combat } = visible
    for (const hex of combat.attackerHexes) {
      traceHex(ctx, hex)
      ctx.fillStyle = OVERLAY_PALETTE.combatAttacker
      ctx.fill()
      ctx.strokeStyle = OVERLAY_PALETTE.combatAttackerEdge
      ctx.lineWidth = (combat.emphasis === 'attacker' ? 4.5 : 3) / scale
      ctx.setLineDash([4 / scale, 3 / scale])
      ctx.stroke()
      ctx.setLineDash([])
    }
    traceHex(ctx, combat.defenderHex)
    ctx.fillStyle = OVERLAY_PALETTE.combatDefender
    ctx.fill()
    ctx.strokeStyle = OVERLAY_PALETTE.combatDefenderEdge
    ctx.lineWidth = (combat.emphasis === 'defender' ? 4.5 : 3) / scale
    ctx.stroke()
  }

  // ①-a2 条 4：可整备机场格（15.1）——青蓝点线环（与付款来源金黄、可攻击暖红区分）
  if (
    visible.refitAirbases !== undefined &&
    visible.refitAirbases !== null &&
    visible.refitAirbases.length > 0
  ) {
    ctx.lineWidth = 3 / scale
    for (const hex of visible.refitAirbases) {
      traceHex(ctx, hex)
      ctx.fillStyle = OVERLAY_PALETTE.refitAirbase
      ctx.fill()
      ctx.strokeStyle = OVERLAY_PALETTE.refitAirbaseEdge
      ctx.setLineDash([2 / scale, 2 / scale])
      ctx.stroke()
      ctx.setLineDash([])
    }
  }

  // ①-a3 批 C（9.10b）：对手已定的撤退路线与落点（蓝色虚线；与自己的青绿/橙红候选分开）
  if (visible.retreatOther !== undefined && visible.retreatOther !== null) {
    ctx.strokeStyle = OVERLAY_PALETTE.retreatOtherEdge
    ctx.lineWidth = 3 / scale
    for (const path of visible.retreatOther.paths) {
      if (path.length < 2) continue
      ctx.setLineDash([6 / scale, 4 / scale])
      ctx.beginPath()
      path.forEach((hex, index) => {
        const point = hexCanvasPoint(hex)
        if (index === 0) ctx.moveTo(point.x, point.y)
        else ctx.lineTo(point.x, point.y)
      })
      ctx.stroke()
      ctx.setLineDash([])
    }
    for (const hex of visible.retreatOther.hexes) {
      traceHex(ctx, hex)
      ctx.fillStyle = OVERLAY_PALETTE.retreatOther
      ctx.fill()
      ctx.setLineDash([4 / scale, 3 / scale])
      ctx.stroke()
      ctx.setLineDash([])
    }
    const first = visible.retreatOther.hexes[0]
    if (first !== undefined) {
      const center = hexCanvasPoint(first)
      ctx.font = `${(11 / scale).toFixed(1)}px ui-monospace, monospace`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = OVERLAY_PALETTE.retreatOtherText
      ctx.fillText('对方已撤', center.x, center.y - REACHABLE_RADIUS_PX * 1.1)
    }
  }

  // ①-b 9.12 撤退落点：安全格（青绿实线）/ 有 ZOC 影响格（橙红虚线，9.12e 进入即 DG）
  //     / 选它会被消灭的落点（暗红点线，9.12 必胜穿敌 ⇒ 消灭；9.12b 不可移动者 ⇒ 摧毁）
  if (visible.retreat !== undefined && visible.retreat !== null) {
    const doomed = visible.retreat.doomed ?? []
    const groups: readonly (readonly [readonly HexRef[], string, string, number[]])[] = [
      [visible.retreat.safe, OVERLAY_PALETTE.retreatSafe, OVERLAY_PALETTE.retreatSafeEdge, []],
      [visible.retreat.zoc, OVERLAY_PALETTE.retreatZoc, OVERLAY_PALETTE.retreatZocEdge, [5, 3]],
      [doomed, OVERLAY_PALETTE.retreatDoomed, OVERLAY_PALETTE.retreatDoomedEdge, [2, 3]],
    ]
    ctx.lineWidth = 3 / scale
    for (const [hexes, fill, edge, dash] of groups) {
      for (const hex of hexes) {
        traceHex(ctx, hex)
        ctx.fillStyle = fill
        ctx.fill()
        ctx.strokeStyle = edge
        ctx.setLineDash(dash.map((value) => value / scale))
        ctx.stroke()
        ctx.setLineDash([])
      }
    }
    // 图例文字只写一次，避免每格都写字把地图糊住
    const first = visible.retreat.safe[0] ?? visible.retreat.zoc[0] ?? doomed[0]
    if (first !== undefined) {
      const center = hexCanvasPoint(first)
      ctx.font = `${(11 / scale).toFixed(1)}px ui-monospace, monospace`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = OVERLAY_PALETTE.retreatText
      ctx.fillText('可撤退', center.x, center.y + REACHABLE_RADIUS_PX * 1.1)
    }
  }

  // ①-c 9.12g 战后推进格：橄榄绿实线环
  if (visible.advance !== undefined && visible.advance.length > 0) {
    ctx.lineWidth = 3 / scale
    for (const hex of visible.advance) {
      traceHex(ctx, hex)
      ctx.fillStyle = OVERLAY_PALETTE.advance
      ctx.fill()
      ctx.strokeStyle = OVERLAY_PALETTE.advanceEdge
      ctx.stroke()
    }
  }

  // ①-d 9.14c/d 位移落点：候选（细虚线）/ 已选（实心 + 实线），由玩家在地图上点选
  if (visible.specialDisplace !== undefined && visible.specialDisplace !== null) {
    const { candidates, chosen } = visible.specialDisplace
    ctx.lineWidth = 2 / scale
    for (const hex of candidates) {
      traceHex(ctx, hex)
      ctx.fillStyle = OVERLAY_PALETTE.displace
      ctx.fill()
      ctx.strokeStyle = OVERLAY_PALETTE.displaceEdge
      ctx.setLineDash([4 / scale, 3 / scale])
      ctx.stroke()
      ctx.setLineDash([])
    }
    ctx.lineWidth = 3 / scale
    for (const hex of chosen) {
      traceHex(ctx, hex)
      ctx.fillStyle = OVERLAY_PALETTE.displaceChosen
      ctx.fill()
      ctx.strokeStyle = OVERLAY_PALETTE.displaceChosenEdge
      ctx.stroke()
    }
    const first = chosen[0] ?? candidates[0]
    if (first !== undefined) {
      const center = hexCanvasPoint(first)
      ctx.font = `${(11 / scale).toFixed(1)}px ui-monospace, monospace`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = OVERLAY_PALETTE.displaceText
      ctx.fillText('位移落点', center.x, center.y + REACHABLE_RADIUS_PX * 1.1)
    }
  }

  // ①-e 初设落点候选（W7 C14）：青柠色实线环 + 图例，点其中一格即落位
  if (visible.setupCandidates !== undefined && visible.setupCandidates !== null) {
    const candidates = visible.setupCandidates
    ctx.lineWidth = 3 / scale
    for (const hex of candidates) {
      traceHex(ctx, hex)
      ctx.fillStyle = OVERLAY_PALETTE.setupCandidate
      ctx.fill()
      ctx.strokeStyle = OVERLAY_PALETTE.setupCandidateEdge
      ctx.setLineDash([6 / scale, 4 / scale])
      ctx.stroke()
      ctx.setLineDash([])
    }
    const first = candidates[0]
    if (first !== undefined) {
      const center = hexCanvasPoint(first)
      ctx.font = `${(11 / scale).toFixed(1)}px ui-monospace, monospace`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = OVERLAY_PALETTE.setupCandidateText
      ctx.fillText('初设可放置', center.x, center.y + REACHABLE_RADIUS_PX * 1.1)
    }
  }

  // ①-f B27：通用待点格的候选（同一种青柠虚线环；提示文字由界面的"正在选格…"一行承担）
  if (visible.pickCandidates !== undefined && visible.pickCandidates !== null) {
    ctx.lineWidth = 3 / scale
    for (const hex of visible.pickCandidates) {
      traceHex(ctx, hex)
      ctx.fillStyle = OVERLAY_PALETTE.setupCandidate
      ctx.fill()
      ctx.strokeStyle = OVERLAY_PALETTE.setupCandidateEdge
      ctx.setLineDash([6 / scale, 4 / scale])
      ctx.stroke()
      ctx.setLineDash([])
    }
  }

  // ①-g 条 6（R3）：可突围堆叠高亮（12.8e）——琥珀金实心环，"点这枚即突围"
  if (visible.breakoutHexes !== undefined && visible.breakoutHexes !== null) {
    const hexes = visible.breakoutHexes
    ctx.lineWidth = 3 / scale
    for (const hex of hexes) {
      traceHex(ctx, hex)
      ctx.fillStyle = OVERLAY_PALETTE.breakout
      ctx.fill()
      ctx.strokeStyle = OVERLAY_PALETTE.breakoutEdge
      ctx.setLineDash([])
      ctx.stroke()
    }
    const first = hexes[0]
    if (first !== undefined) {
      const center = hexCanvasPoint(first)
      ctx.font = `${(11 / scale).toFixed(1)}px ui-monospace, monospace`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = OVERLAY_PALETTE.breakoutText
      ctx.fillText('可突围', center.x, center.y + REACHABLE_RADIUS_PX * 1.1)
    }
  }

  // ② 可到达格：淡填充 + 圈内累计 MP（4.5a-A 的强制停止格用琥珀色描边）
  if (visible.reachable.length > 0) {
    const fontPx = 10 / scale
    ctx.font = `${fontPx.toFixed(1)}px ui-monospace, monospace`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineWidth = 1.5 / scale
    for (const hint of visible.reachable) {
      traceHex(ctx, hint.hex)
      ctx.fillStyle = OVERLAY_PALETTE.reachable
      ctx.fill()
      ctx.strokeStyle = hint.inEnemyZoc
        ? OVERLAY_PALETTE.zocEdge
        : hint.forcedStop
          ? OVERLAY_PALETTE.forcedStopEdge
          : OVERLAY_PALETTE.reachableEdge
      ctx.stroke()

      const center = hexCanvasPoint(hint.hex)
      ctx.fillStyle = '#201e1a'
      ctx.fillText(
        `${formatMp(hint.mpSpent)}${hint.minimumMove ? '·' : ''}`,
        center.x,
        center.y - REACHABLE_RADIUS_PX * 1.1,
      )
    }
  }

  // ③ 预览路径：折线 + 折点
  if (visible.path.length >= 2) {
    ctx.strokeStyle = OVERLAY_PALETTE.path
    ctx.lineWidth = 3 / scale
    ctx.setLineDash([6 / scale, 4 / scale])
    ctx.beginPath()
    visible.path.forEach((hex, index) => {
      const point = hexCanvasPoint(hex)
      if (index === 0) ctx.moveTo(point.x, point.y)
      else ctx.lineTo(point.x, point.y)
    })
    ctx.stroke()
    ctx.setLineDash([])
    for (const hex of visible.path) {
      const point = hexCanvasPoint(hex)
      ctx.fillStyle = OVERLAY_PALETTE.path
      ctx.beginPath()
      ctx.arc(point.x, point.y, 3 / scale, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // ④ 起点格外框（提示本次移动从哪一格起脚）
  if (visible.startHex !== null) {
    ctx.strokeStyle = OVERLAY_PALETTE.start
    ctx.lineWidth = 2 / scale
    traceHex(ctx, visible.startHex)
    ctx.stroke()
  }

  /*
   * ④b 联机只读：对方刚走完的一步（用户 2026-12-05）
   *
   * 只画一条「起点虚影 → 落点脉冲」的短时虚线：让等待方看得见对面在动，
   * 同时不展开对方堆叠、不带出任何未公开的位置（生成端已按 4.9a 过滤两端格）。
   */
  if (visible.remoteMoves !== undefined && (visible.remoteMoves?.length ?? 0) > 0) {
    for (const trail of visible.remoteMoves ?? []) {
      const progress = Math.max(0, Math.min(1, trail.progress))
      const from = hexCanvasPoint(trail.from)
      const to = hexCanvasPoint(trail.to)
      ctx.save()
      ctx.globalAlpha = 0.2 + 0.7 * progress
      ctx.strokeStyle = OVERLAY_PALETTE.remoteMove
      ctx.lineWidth = 2.5 / scale
      ctx.setLineDash([7 / scale, 5 / scale])
      ctx.beginPath()
      ctx.moveTo(from.x, from.y)
      ctx.lineTo(to.x, to.y)
      ctx.stroke()
      ctx.setLineDash([])
      // 起点虚影：原位留下的空心圈（"这一步是从这格起脚的"）
      ctx.beginPath()
      ctx.arc(from.x, from.y, HEX_RADIUS_PX * 0.55, 0, Math.PI * 2)
      ctx.stroke()
      // 落点脉冲：由小到大扩一圈
      ctx.beginPath()
      ctx.arc(to.x, to.y, HEX_RADIUS_PX * (0.35 + 0.5 * progress), 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
    }
  }

  // ⑤ 算子令牌（**按格只画一枚**：算子已按六角格内接正方形定尺，横向摊开会越过格边压到相邻格；
  //    同格多枚时在角上标出枚数，点该格即在小窗里展开逐枚查看/选取）
  const byHex = new Map<string, UnitToken[]>()
  for (const token of visible.tokens) {
    const key = `${token.hex.col}.${token.hex.row}`
    const list = byHex.get(key)
    if (list === undefined) byHex.set(key, [token])
    else list.push(token)
  }

  /*
   * ⑤ 算子层（用户 2026-11-10：**格内常态摊开**）
   *
   * 任何格子的多枚可见算子/设施，**不需要点击**就已经在格内错位展开（≥2 枚即走扇面，
   * 枚数多时按 `SIZE_RATIOS` 缩小；>6 枚分页，右下角标 `+N`）。仅敌方受战雾限制者
   * （`hiddenStack`）不参与摊开，仍只露可见顶牌。
   * `expandedStack` 现在只承载"这一格翻到第几页"，不再决定摊不摊。
   */
  const expanded = visible.expandedStack ?? null
  const expandedKey = expanded === null ? null : hexKeyOf(expanded.hex)
  const drawn: TokenDrawView[] = []

  for (const [key, group] of byHex) {
    const hex = group[0]!.hex
    /*
     * 批 E（用户 2026-11-16）：**设施不参与扇面/分页**，固定画在左下角常显。
     *
     * ★ 用户 2026-11-18：格内堆叠**只放地面单位**——
     *   · 飞机不进地面堆叠（停在基地时只在「飞机堆叠窗」里看；执行任务时按 `selected` 单独画）；
     *   · HQ 不再占堆叠席位，缩成真实算子贴图画在**左中**（占位与原 `HQ` 标记一致）。
     */
    const facilities = group.filter((token) => isFacilityToken(token))
    const ground = group.filter(
      (token) => !isFacilityToken(token) && token.air !== true && token.hq !== true,
    )
    const fan = ground.filter((token) => token.hiddenStack !== true)
    if (fan.length >= 2) {
      const layout = stackFanLayout({
        hex: fan[0]!.hex,
        total: fan.length,
        page: expandedKey === key ? expanded!.page : 0,
        order: stackFanOrder(fan),
      })
      for (const slot of layout.slots) {
        const token = fan[slot.index]
        if (token === undefined) continue
        const centerX = slot.x + slot.size / 2
        const centerY = slot.y + slot.size / 2
        drawToken(ctx, token, centerX, centerY, scale, slot.size)
        drawn.push({ token, centerX, centerY, size: slot.size })
      }
      if (layout.pageBadge !== null) {
        drawStackPageBadge(ctx, `+${layout.total - layout.slots.length}`, layout.pageBadge, scale)
      }
    } else if (ground.length > 0) {
      const tokens = collapsedStackViews(ground)
      for (const view of tokens) {
        drawToken(ctx, view.token, view.centerX, view.centerY, scale, view.size)
        drawn.push(view)
      }
      const top = tokens[0]!
      if (ground.length > 1 && !ground.some((token) => token.hiddenStack === true)) {
        drawStackBadge(ctx, ground.length, { x: top.centerX, y: top.centerY }, scale)
      }
    }
    // 设施：左下角固定席位，缩小常显（有就画、没有就不占位）
    for (const view of facilityTokenViews(hex, facilities)) {
      drawFacilityToken(ctx, view.token, view.centerX, view.centerY, scale, view.size)
      drawn.push(view)
    }
    // HQ：格内左中，画**真实算子贴图**（只画本方投影出来的 `hq`；敌方不额外透露）
    const hqToken = group.find((token) => token.hq === true)
    if (hqToken !== undefined) drawHqToken(ctx, hqToken, scale)
    /*
     * 飞机：只画**正在执行任务**（`selected`）或初设未落位（`setupAir`）的那些，
     * 停在基地的飞机只在「飞机堆叠窗」里出现（用户 2026-11-18）。
     */
    const airborne = group.filter(
      (token) =>
        token.air === true &&
        token.hiddenStack !== true &&
        (token.selected === true || token.setupAir === true),
    )
    if (airborne.length >= 2) {
      const layout = stackFanLayout({ hex, total: airborne.length, order: stackFanOrder(airborne) })
      for (const slot of layout.slots) {
        const token = airborne[slot.index]
        if (token === undefined) continue
        const centerX = slot.x + slot.size / 2
        const centerY = slot.y + slot.size / 2
        drawToken(ctx, token, centerX, centerY, scale, slot.size)
        drawn.push({ token, centerX, centerY, size: slot.size })
      }
    } else if (airborne.length === 1) {
      const token = airborne[0]!
      const center = hexCanvasPoint(hex)
      drawToken(ctx, token, center.x, center.y, scale)
      drawn.push({ token, centerX: center.x, centerY: center.y, size: TOKEN_SIZE_PX })
    }
  }

  drawTokenStatusTextures(ctx, drawn)

  // ⑥ 补给覆盖层（C8：拖取/投递的可视化）——画在算子之上，路径与来源格最清楚
  if (visible.supply !== undefined && visible.supply !== null) {
    drawSupplyOverlay(ctx, visible.supply, scale)
  }

  // ⑥-b 统一「可选补给源」（12.1b；用户 2026-11-16 报告 #2）
  //     整备 / 加油 / 攻击 / 炮击 / 建造 / 12.3 选源共用一套：金黄实心方框 ＋ 角标；
  //     付不出（`affordable === false`）改虚线空心方框。同格重复的候选只画一次（同屏一套视觉）。
  const payHints = dedupePayHints([
    ...(visible.payDumps ?? []),
    ...(visible.refitPay ?? []),
    ...(visible.supplyPick ?? []),
    ...(visible.supplyPay ?? []),
  ])
  if (payHints.length > 0) {
    ctx.lineWidth = 2 / scale
    for (const hint of payHints) {
      const center = hexCanvasPoint(hint.hex)
      const half = TOKEN_SIZE_PX * 0.42
      const affordable = hint.affordable !== false
      if (affordable) {
        ctx.fillStyle = hint.selected ? OVERLAY_PALETTE.payDumpSelected : OVERLAY_PALETTE.payDump
        ctx.fillRect(center.x - half, center.y - half, half * 2, half * 2)
      } else {
        // 12.1a：持仓不够本次付款 ⇒ 保留位置提示，但用虚线空框区分（不假装能付）
        ctx.setLineDash([4 / scale, 3 / scale])
      }
      ctx.strokeStyle = OVERLAY_PALETTE.payDumpEdge
      ctx.strokeRect(center.x - half, center.y - half, half * 2, half * 2)
      ctx.setLineDash([])
      if (hint.label !== '') drawPaySourceBadge(ctx, hint.label, center, half, scale)
    }
  }

  // ⑦ 巡逻区覆盖层（C9：14.4c）——只描边不填充，避免盖住地图
  if (visible.patrolZone !== undefined && visible.patrolZone !== null) {
    drawPatrolZoneOverlay(ctx, visible.patrolZone, scale)
  }

  // ⑦-b 4.5 控制区（ZOC）：用**极轻填充 + 细描边**，算子（上方已画）依旧一眼可读；
  //     敌方 ZOC 用虚线以示警示。
  if (visible.zoc !== undefined && visible.zoc !== null) {
    ctx.lineWidth = 1.5 / scale
    for (const [hexes, fill, edge, dash] of [
      [visible.zoc.friendly, OVERLAY_PALETTE.zocFriendly, OVERLAY_PALETTE.zocFriendlyEdge, []],
      [visible.zoc.enemy, OVERLAY_PALETTE.zocEnemy, OVERLAY_PALETTE.zocEnemyEdge, [5, 3]],
    ] as const) {
      ctx.setLineDash(dash.map((value) => value / scale))
      for (const hex of hexes) {
        traceHex(ctx, hex)
        ctx.fillStyle = fill
        ctx.fill()
        ctx.strokeStyle = edge
        ctx.stroke()
      }
      ctx.setLineDash([])
    }
  }
}

/** 绘制巡逻区覆盖层（C9：14.4c 的 10 格防御区域） */
function drawPatrolZoneOverlay(
  ctx: CanvasRenderingContext2D,
  zone: PatrolZoneOverlay,
  scale: number,
): void {
  ctx.lineWidth = 1.5 / scale
  ctx.setLineDash([5 / scale, 4 / scale])
  for (const [hexes, color] of [
    [zone.friendly, OVERLAY_PALETTE.patrolZoneFriendly],
    [zone.enemy, OVERLAY_PALETTE.patrolZoneEnemy],
  ] as const) {
    ctx.strokeStyle = color
    for (const hex of hexes) {
      traceHex(ctx, hex)
      ctx.stroke()
    }
  }
  ctx.setLineDash([])

  // 来源基地：浅色粗环打底 + 阵营色细环（与巡逻区虚线区分）。基地格恰在巡逻区内，不填充。
  const friendlySources = zone.friendlySources ?? []
  const enemySources = zone.enemySources ?? []
  if (friendlySources.length > 0 || enemySources.length > 0) {
    const allSources = [...friendlySources, ...enemySources]
    ctx.lineWidth = 5 / scale
    ctx.strokeStyle = OVERLAY_PALETTE.patrolSourceHalo
    for (const hex of allSources) {
      traceHex(ctx, hex)
      ctx.stroke()
    }
    ctx.lineWidth = 3 / scale
    for (const [hexes, color] of [
      [friendlySources, OVERLAY_PALETTE.patrolSourceFriendly],
      [enemySources, OVERLAY_PALETTE.patrolSourceEnemy],
    ] as const) {
      ctx.strokeStyle = color
      for (const hex of hexes) {
        traceHex(ctx, hex)
        ctx.stroke()
      }
    }
  }
}

/** 统一补给源高亮：同格只留一条（可付优先、选中合并、标签取首个非空） */
function dedupePayHints(hints: readonly SupplyPickHint[]): SupplyPickHint[] {
  const byHex = new Map<string, SupplyPickHint>()
  for (const hint of hints) {
    const key = `${hint.hex.col}.${hint.hex.row}`
    const current = byHex.get(key)
    if (current === undefined) {
      byHex.set(key, hint)
      continue
    }
    byHex.set(key, {
      hex: current.hex,
      label: current.label !== '' ? current.label : hint.label,
      selected: current.selected || hint.selected,
      affordable: current.affordable !== false && hint.affordable !== false,
    })
  }
  return [...byHex.values()]
}

/**
 * 「可选补给源」角标：格右上角的深底浅字小牌
 *
 * 复用既有角标三色（`stackBadge / stackBadgeEdge / stackBadgeText`），与堆叠枚数角标同一套令牌。
 */
function drawPaySourceBadge(
  ctx: CanvasRenderingContext2D,
  text: string,
  center: { x: number; y: number },
  half: number,
  scale: number,
): void {
  const fontPx = 10 / scale
  ctx.font = `600 ${fontPx.toFixed(1)}px ui-monospace, monospace`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const padding = 3 / scale
  // 等宽字体估算：不依赖 `measureText`（离屏/测试的 2D 上下文未必实现它）
  const width = text.length * fontPx * 0.6 + padding * 2
  const height = 12 / scale
  const x = center.x + half - width / 2
  const y = center.y - half - height / 2
  ctx.fillStyle = OVERLAY_PALETTE.stackBadge
  ctx.fillRect(x, y, width, height)
  ctx.strokeStyle = OVERLAY_PALETTE.stackBadgeEdge
  ctx.lineWidth = 1 / scale
  ctx.strokeRect(x, y, width, height)
  ctx.fillStyle = OVERLAY_PALETTE.stackBadgeText
  ctx.fillText(text, x + width / 2, y + height / 2)
}

/** 绘制补给覆盖层（C8：12.3a 拖取范围 / 12.3b 投递范围 + 最省路径） */
function drawSupplyOverlay(
  ctx: CanvasRenderingContext2D,
  supply: SupplyOverlay,
  scale: number,
): void {
  // 覆盖范围：淡填充 + 描边 + 圈内补给消耗（与移动范围同一画法，颜色区分）
  if (supply.coverage.length > 0) {
    const fontPx = 10 / scale
    ctx.font = `${fontPx.toFixed(1)}px ui-monospace, monospace`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineWidth = 1.5 / scale
    for (const hint of supply.coverage) {
      traceHex(ctx, hint.hex)
      ctx.fillStyle = OVERLAY_PALETTE.supplyCoverage
      ctx.fill()
      ctx.strokeStyle = OVERLAY_PALETTE.supplyCoverageEdge
      ctx.stroke()

      const center = hexCanvasPoint(hint.hex)
      ctx.fillStyle = OVERLAY_PALETTE.supplyMpText
      ctx.fillText(formatMp(hint.mp), center.x, center.y + REACHABLE_RADIUS_PX * 1.6)
    }
  }

  // 最省路径：实线 + 折点（与移动预览的虚线区分）
  if (supply.path.length >= 2) {
    ctx.strokeStyle = OVERLAY_PALETTE.supplyPath
    ctx.lineWidth = 3 / scale
    ctx.beginPath()
    supply.path.forEach((hex, index) => {
      const point = hexCanvasPoint(hex)
      if (index === 0) ctx.moveTo(point.x, point.y)
      else ctx.lineTo(point.x, point.y)
    })
    ctx.stroke()
    for (const hex of supply.path) {
      const point = hexCanvasPoint(hex)
      ctx.fillStyle = OVERLAY_PALETTE.supplyPath
      ctx.beginPath()
      ctx.arc(point.x, point.y, 3 / scale, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // 来源格（实心方框角标）与受补给格（外框）
  if (supply.sourceHex !== null) {
    const center = hexCanvasPoint(supply.sourceHex)
    const half = TOKEN_SIZE_PX * 0.3
    ctx.fillStyle = OVERLAY_PALETTE.supplySource
    ctx.fillRect(center.x - half, center.y - half, half * 2, half * 2)
  }
  if (supply.targetHex !== null) {
    ctx.strokeStyle = OVERLAY_PALETTE.supplyTarget
    ctx.lineWidth = 2.5 / scale
    traceHex(ctx, supply.targetHex)
    ctx.stroke()
  }
}

/** MP 文本：整数不带小数点，半格消耗保留一位小数（6.1h 不取整） */
function formatMp(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

/**
 * 取该令牌**该朝向那一面**的算子图；未就绪 / 无图 ⇒ null（调用方回退矢量画法）
 *
 * 5.4a：一切数值以朝向那一面为基准——图同理（正面/背面是两枚不同的印刷面）。
 */
function counterImageOf(token: UnitToken): CanvasImageSource | null {
  const url = tokenImageUrl(token)
  return url === null ? null : counterImages.get(url)
}

/**
 * 已经**画出的**一枚算子（令牌层产出，状态贴图层消费）
 *
 * 就地展开时同一格会画出多枚、且边长更小 ⇒ 状态贴图必须按「这一枚自己的中心与边长」贴，
 * 故这里带上 centerX/centerY/size，而不是只给 token。
 */
interface TokenDrawView {
  token: UnitToken
  centerX: number
  centerY: number
  size: number
}

/**
 * 模式/状态角标的尺寸与落位（用户 2026-11-18）
 *
 * · **小**：单枚至少为算子边长的 `MODE_BADGE_SIZE_RATIO`（约 1/4），一排多枚算子并排时也不互相压住；
 * · **成排**：多状态并存时在算子**下沿中段**横排（左右两侧留给扣兵力 / DG，见 `statusTextureSlots`）；
 * · 枚数多时按 `MODE_BADGE_MAX_SPAN_RATIO` 均分，保证整排仍在算子框内（不会压到邻格）。
 */
export const MODE_BADGE_SIZE_RATIO = 0.26
/** 整排角标最多占算子边长的比例（留出边框） */
const MODE_BADGE_MAX_SPAN_RATIO = 0.88
/** 相邻角标之间的空隙（相对角标自身边长） */
const MODE_BADGE_GAP_RATIO = 0.15
/** 角标行中心相对算子中心的纵向偏移（下沿中段） */
const MODE_BADGE_BOTTOM_RATIO = 0.34

/** 有官方贴图的模式/状态（基础战斗/移动面本身已印在算子图上，不需要角标） */
export type ModeBadgeKind = 'exploit' | 'reserve' | 'strat' | 'outOfSupply'

export interface ModeBadgeSlot {
  kind: ModeBadgeKind
  centerX: number
  centerY: number
  size: number
}

/**
 * 模式角标的**落位**（纯函数：绘制与用例共用；不碰画布、不判规则）
 *
 * 预备模式只读呈现层已有的 `modeLetter === 'R'`（规则状态由 `workbench` 判定，这里只显示）；
 * 没有对应模式 ⇒ 空数组（不占位）。
 */
export function modeBadgeSlots(input: {
  centerX: number
  centerY: number
  size: number
  /** 生效模式字母：C / M / **R（预备）** / S */
  modeLetter: string
  exploit?: boolean
  strat?: boolean
  outOfSupply?: boolean
}): ModeBadgeSlot[] {
  const { centerX, centerY, size } = input
  const kinds: ModeBadgeKind[] = []
  if (input.exploit === true) kinds.push('exploit')
  if (input.modeLetter === 'R') kinds.push('reserve')
  if (input.strat === true) kinds.push('strat')
  if (input.outOfSupply === true) kinds.push('outOfSupply')
  if (kinds.length === 0) return []

  const badgeSize =
    size *
    Math.min(
      MODE_BADGE_SIZE_RATIO,
      MODE_BADGE_MAX_SPAN_RATIO /
        (kinds.length * (1 + MODE_BADGE_GAP_RATIO) - MODE_BADGE_GAP_RATIO),
    )
  const step = badgeSize * (1 + MODE_BADGE_GAP_RATIO)
  return kinds.map((kind, index) => ({
    kind,
    centerX: centerX + (index - (kinds.length - 1) / 2) * step,
    centerY: centerY + size * MODE_BADGE_BOTTOM_RATIO,
    size: badgeSize,
  }))
}

/** 画一张贴图（居中；`side` 为最终边长）；未就绪则跳过（不占位、不报错） */
function drawMarkerTexture(
  ctx: CanvasRenderingContext2D,
  url: string,
  centerX: number,
  centerY: number,
  side: number,
): boolean {
  const image = counterImages.get(url)
  if (image === null) return false
  ctx.drawImage(image, centerX - side / 2, centerY - side / 2, side, side)
  return true
}

/**
 * 模式/状态贴图（5.8 战略 / 5.9 进击 / 3.6b 预备 / 12.8 断补）
 *
 * 贴图**叠在该算子自己的图之上**（真实桌面玩法就是把标记压在算子上的）；各状态各画各、
 * 不互相 `else`。用户 2026-11-18：贴图改为**小角标**并成排落在算子下沿中段——
 * 左右两侧留给扣兵力 / DG（`statusTextureSlots`），一排多枚算子也不互相压住。
 * 图未就绪时跳过（不占位、不报错）。
 *
 * ★ 用户 2026-09-16 #2：「给单位标状态的贴图要显示在**该单位图片上层**」⇒ 本函数不再由 `drawToken`
 *   内部调用，改由 `drawTokenStatusTextures` 在**算子层画完之后**统一跑一遍（见 `MAP_LAYER_ORDER`
 *   的 `statusTextures` 层）。这样就地展开的多枚算子也各自贴自己的状态，且层次顺序固定可断言。
 */
function drawModeTextures(
  ctx: CanvasRenderingContext2D,
  token: UnitToken,
  centerX: number,
  centerY: number,
  size: number,
): void {
  const slots = modeBadgeSlots({
    centerX,
    centerY,
    size,
    modeLetter: token.modeLetter,
    exploit: token.exploit === true,
    strat: token.strat === true,
    outOfSupply: token.outOfSupply === true,
  })
  for (const slot of slots) {
    const url =
      slot.kind === 'exploit'
        ? exploitTextureUrl(token.id)
        : slot.kind === 'reserve'
          ? reserveModeTextureUrl(token.side)
          : slot.kind === 'strat'
            ? markerTextureUrl(MARKER_TEXTURES.strat)
            : markerTextureUrl(MARKER_TEXTURES.outOfSupply)
    drawMarkerTexture(ctx, url, slot.centerX, slot.centerY, slot.size)
  }
}

/**
 * **状态贴图层**（进击 / 预备 / 战略 / 断补）—— 在算子层之后调用一次
 *
 * 传入「实际画出的那些算子」（同格只画顶牌 ⇒ 传顶牌集合，与算子层一致），逐枚把状态贴图
 * 压在该算子图之上。层次顺序见 `MAP_LAYER_ORDER`（用户 2026-09-16 #2）。
 */
export function drawTokenStatusTextures(
  ctx: CanvasRenderingContext2D,
  views: readonly TokenDrawView[],
): void {
  for (const view of views) {
    drawModeTextures(ctx, view.token, view.centerX, view.centerY, view.size)
  }
}

/**
 * B31b：**设施类算子**（不参与"一格一枚"的顶牌竞争，单独一层画）
 *
 * 判据只看"是不是设施/计数算子"：机场（14.1a）、SP（12.1b）、工事（16.0）。
 * 这三类被别的算子顶掉时，玩家会以为"这张图没画出来"（用户 #20 的苏联机场）。
 */
export function isFacilityToken(token: UnitToken): boolean {
  const kind = token.noncombatKind ?? null
  return kind === 'air_base' || kind === 'sp' || kind === 'hedgehog'
}

/**
 * 格子标记层：**六处固定槽位**（用户 2026-11-16；2026-11-26 统一尺）
 *
 *   · **左下**＝设施（机场 / SP / 工事）：统一尺常显，不参与扇面分页；
 *   · **左上**＝占领标记、**上中**＝通用地图标记、**右上**＝印刷工事、**右下**＝建造标记
 *     （都在 `map-render` 的各层，本模块不画）；
 *   · **左中**＝HQ；
 *   · 堆叠枚数角标钉在顶牌算子自己的右上角（随算子走，不占格子槽位）。
 *
 * 尺寸与锚点全部来自 `hex-chips`（`HEX_CHIP_SIZE_RATIO` / `HEX_CHIP_ANCHORS`），
 * 不在这里另立一套数值；数值区间已由 `tests/render/ui-ux-batchE-hex-markers.test.ts`
 * 与 `tests/render/hex-chips.test.ts` 钉死（六者矩形互不相交）。
 */
export const FACILITY_CORNER = HEX_CHIP_ANCHORS.facility
/** 同格多枚设施沿左下角**向右**依次排开（步长也是 R 的倍数） */
export const FACILITY_SLOT_STEP = HEX_CHIP_SLOT_STEP
/** 设施边长（R 的倍数）——与 HQ / 占领标记同一个尺 */
export const FACILITY_TOKEN_SIZE_RATIO = HEX_CHIP_SIZE_RATIO
/** HQ 标记中心（左中）与边长（R 的倍数，与设施同一个尺） */
export const HQ_BADGE_CORNER = HEX_CHIP_ANCHORS.hq
export const HQ_BADGE_RATIO = HEX_CHIP_SIZE_RATIO

/**
 * 批 I（用户 2026-11-16 返修）：**扣兵力 / DG 是单位自身状态，锚定在各自算子身上**
 *
 * · 扣兵力（3.6e / 4.6）与混乱 DG（5.10）一边一个，尺寸随该枚算子的绘制框**等比缩放**；
 * · 锚点＝**该算子自己的中心**（不是格子中心）：同格多枚各贴各的；
 * · HQ / 编队 / 飞机等一切会画算子的地方都走同一条 `drawToken`，自然适用；
 * · 贴在算子框内左右侧边中段：不压顶部名称、也不压底部战斗/移动印值；
 * · 没有对应状态 ⇒ 不占位（空数组）；格级设施仍留在格子左下角，两套互不相干。
 */
export const STATUS_TEXTURE_SIZE_RATIO = 0.3

export interface StatusTextureSlot {
  kind: 'dg' | 'stepsLost'
  centerX: number
  centerY: number
  size: number
  /** `kind === 'stepsLost'` 时的损失点数（取 1/2/3 档贴图） */
  stepsLost?: number
}

/**
 * 状态贴图的**落位**（纯函数：绘制与用例共用；不碰画布）
 *
 * `centerX/centerY/size` 是**该枚算子**的绘制框参数 —— 同格两枚各传各的，互不影响。
 */
export function statusTextureSlots(input: {
  centerX: number
  centerY: number
  size: number
  dg: boolean
  stepsLost: number
}): StatusTextureSlot[] {
  const { centerX, centerY, size, dg, stepsLost } = input
  const slots: StatusTextureSlot[] = []
  const slotSize = size * STATUS_TEXTURE_SIZE_RATIO
  if (stepsLost > 0) {
    slots.push({
      kind: 'stepsLost',
      centerX: centerX - size * 0.33,
      centerY,
      size: slotSize,
      stepsLost,
    })
  }
  if (dg) slots.push({ kind: 'dg', centerX: centerX + size * 0.33, centerY, size: slotSize })
  return slots
}

/** 一枚设施在左下角的画法（中心与边长，世界坐标） */
export interface FacilityView {
  token: UnitToken
  centerX: number
  centerY: number
  size: number
}

/**
 * 设施的**固定角位**视图（纯函数：绘制与命中测试共用同一份口径）
 *
 * 与格内枚数/分页无关 —— 有就画，没有就空数组（不可用项不出现）。
 */
export function facilityTokenViews(hex: HexRef, facilities: readonly UnitToken[]): FacilityView[] {
  const center = hexCanvasPoint(hex)
  const size = HEX_RADIUS_PX * FACILITY_TOKEN_SIZE_RATIO
  return facilities.map((token, index) => ({
    token,
    centerX: center.x + HEX_RADIUS_PX * (FACILITY_CORNER.x + FACILITY_SLOT_STEP * index),
    centerY: center.y + HEX_RADIUS_PX * FACILITY_CORNER.y,
    size,
  }))
}

/** HQ 标记在格内**左中**的位置与边长（世界坐标） */
export function hqBadgeView(hex: HexRef): { centerX: number; centerY: number; side: number } {
  const center = hexCanvasPoint(hex)
  return {
    centerX: center.x + HEX_RADIUS_PX * HQ_BADGE_CORNER.x,
    centerY: center.y + HEX_RADIUS_PX * HQ_BADGE_CORNER.y,
    side: HEX_RADIUS_PX * HQ_BADGE_RATIO,
  }
}

function stackPriority(token: UnitToken): number {
  if (token.projectsZoc === true) return 3
  if (token.combat ?? !isNoncombatTokenLike(token)) return 2
  if (token.noncombatKind === 'air_base') return 1
  return 0
}

export function stackFanOrder(group: readonly UnitToken[]): number[] {
  return group
    .map((_, index) => index)
    .sort((a, b) => stackPriority(group[a]!) - stackPriority(group[b]!))
}

export function topTokenOf(group: readonly UnitToken[]): UnitToken {
  const first = group[0]
  if (first === undefined) throw new Error('topTokenOf：堆叠不能为空')
  return group.reduce(
    (top, token) => (stackPriority(token) >= stackPriority(top) ? token : top),
    first,
  )
}

function collapsedStackViews(group: readonly UnitToken[]): TokenDrawView[] {
  /*
   * 3.4b：同格轴方 SP 被拆成 Guderian / Hoth（以及漏归属时的「未归属」第三枚，`spDumpTokens`）
   * ——它们**都要看得见**，不能一枚算顶牌、其余缩成底部设施小牌，否则玩家只看得到一部分 SP。
   * 故 2–3 枚一律并排同高（3 枚时略缩小并拉开，互不压住）。
   */
  const first = group[0]
  if (
    first !== undefined &&
    group.length >= 2 &&
    group.length <= 3 &&
    group.every((token) => token.noncombatKind === 'sp')
  ) {
    const center = hexCanvasPoint(first.hex)
    const ratio = group.length === 2 ? 0.74 : 0.64
    const spread = group.length === 2 ? 0.26 : 0.32
    return group.map((token, index) => ({
      token,
      centerX: center.x + (index - (group.length - 1) / 2) * HEX_RADIUS_PX * spread,
      centerY: center.y,
      size: TOKEN_SIZE_PX * ratio,
    }))
  }
  const top = topTokenOf(group)
  const center = hexCanvasPoint(top.hex)
  /*
   * 用户 2026-11-18：飞机不再混进地面堆叠（停在基地的飞机在「飞机堆叠窗」里看，
   * 执行任务的飞机走单独的 `airborne` 通道）⇒ 这里只剩被压住的那一枚顶牌。
   */
  return [
    {
      token: top,
      centerX: center.x,
      centerY: center.y,
      size: TOKEN_SIZE_PX,
    },
  ]
}

/** 使用与绘制相同的图面；图面以外的热区不盖住顶牌。 */
export function hitCollapsedToken(
  group: readonly UnitToken[],
  point: { x: number; y: number },
  scale: number,
): UnitToken | null {
  if (group.length === 0) return null
  const views = collapsedStackViews(group).reverse()
  for (const view of views) {
    if (insideCounter(point, { x: view.centerX, y: view.centerY }, view.size)) return view.token
  }
  const nearest = views
    .filter((view) =>
      insideCounter(point, { x: view.centerX, y: view.centerY }, counterHitSize(view.size, scale)),
    )
    .sort(
      (a, b) =>
        Math.hypot(point.x - a.centerX, point.y - a.centerY) -
        Math.hypot(point.x - b.centerX, point.y - b.centerY),
    )[0]
  return nearest?.token ?? null
}

/**
 * 批 E：**格内命中（绘制同源）**
 *
 * 顺序与绘制一致：先试左下角的设施（缩小但触区按屏幕最小 24px 兜底），再按扇面/折叠
 * 命中非设施。**设施不再参与扇面分页**，故不能再用 `stackFanLayout(total=全部枚数)` 的
 * 下标去取 —— 那会把点到的位置和画出来的算子对错位。
 */
export function hitHexToken(input: {
  hex: HexRef
  group: readonly UnitToken[]
  page: number
  point: { x: number; y: number }
  scale: number
}): UnitToken | null {
  const { hex, group, page, point, scale } = input
  /*
   * 用户 2026-11-18：命中顺序与**绘制顺序反向**——
   * 飞行中的飞机（最后画）→ HQ（左中）→ 设施（左下）→ 地面扇面。
   * 飞机与 HQ 都不再参与地面扇面的分页。
   */
  const airborne = group.filter(
    (token) =>
      token.air === true &&
      token.hiddenStack !== true &&
      (token.selected === true || token.setupAir === true),
  )
  if (airborne.length === 1) {
    const center = hexCanvasPoint(hex)
    const token = airborne[0]!
    if (insideCounter(point, center, counterHitSize(TOKEN_SIZE_PX, scale))) return token
  } else if (airborne.length >= 2) {
    const layout = stackFanLayout({
      hex,
      total: airborne.length,
      order: stackFanOrder(airborne),
    })
    const hit = hitStackFan({ layout, point, scale })
    if (hit?.kind === 'slot') return airborne[hit.index] ?? null
  }
  const hqToken = group.find((token) => token.hq === true)
  if (hqToken !== undefined) {
    const badge = hqBadgeView(hex)
    if (
      insideCounter(
        point,
        { x: badge.centerX, y: badge.centerY },
        counterHitSize(badge.side, scale),
      )
    )
      return hqToken
  }
  const facilities = group.filter((token) => isFacilityToken(token))
  for (const view of facilityTokenViews(hex, facilities).reverse()) {
    if (
      insideCounter(point, { x: view.centerX, y: view.centerY }, counterHitSize(view.size, scale))
    ) {
      return view.token
    }
  }
  const others = group.filter(
    (token) => !isFacilityToken(token) && token.air !== true && token.hq !== true,
  )
  if (others.length === 0) return null
  const fan = others.filter((token) => token.hiddenStack !== true)
  if (fan.length >= 2) {
    const layout = stackFanLayout({
      hex,
      total: fan.length,
      page,
      order: stackFanOrder(fan),
    })
    const hit = hitStackFan({ layout, point, scale })
    return hit?.kind === 'slot' ? (fan[hit.index] ?? null) : null
  }
  return hitCollapsedToken(others, point, scale)
}

/** 格号比较（对象坐标不便用 === 比） */
function sameHex(a: HexRef | null, b: HexRef | null): boolean {
  if (a === null || b === null) return a === b
  return a.col === b.col && a.row === b.row
}

/**
 * 该格该点上那一枚令牌的**全称提示**（无 tip 或没命中 ⇒ null）
 *
 * 命中与绘制同源：格内常态摊开（≥2 枚走扇面布局），单枚走折叠堆叠——
 * 与右键菜单的命中（store 的 `counterForBoxAt`）一致。
 */
export function tokenTipOf(
  overlay: MovementOverlay | null | undefined,
  hex: HexRef,
  world: { x: number; y: number },
  scale: number,
): string | null {
  if (overlay === null || overlay === undefined) return null
  const tokens = overlay.tokens.filter((token) => sameHex(token.hex, hex))
  if (tokens.length === 0) return null
  const expanded = overlay.expandedStack ?? null
  // 批 E：设施在左下角常显 ⇒ 命中统一走 `hitHexToken`（与 store 右键命中同源）
  const token = hitHexToken({
    hex,
    group: tokens,
    page: expanded !== null && sameHex(expanded.hex, hex) ? expanded.page : 0,
    point: world,
    scale,
  })
  return token?.tip ?? null
}

/** 格内翻页角标与图面独立命中。 */
function drawStackPageBadge(
  ctx: CanvasRenderingContext2D,
  label: string,
  badge: { x: number; y: number; radius: number },
  scale: number,
): void {
  ctx.fillStyle = OVERLAY_PALETTE.badge
  ctx.beginPath()
  ctx.arc(badge.x, badge.y, badge.radius, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.font = `${(10 / scale).toFixed(1)}px ui-monospace, monospace`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, badge.x, badge.y)
}

/** 同格枚数角标（画在算子右上角外沿，不遮印值） */
function drawStackBadge(
  ctx: CanvasRenderingContext2D,
  count: number,
  center: { x: number; y: number },
  scale: number,
): void {
  const radius = 9 / scale
  const x = center.x + TOKEN_SIZE_PX / 2 - radius * 0.6
  const y = center.y - TOKEN_SIZE_PX / 2 + radius * 0.6
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.fillStyle = OVERLAY_PALETTE.stackBadge
  ctx.fill()
  ctx.lineWidth = 1.5 / scale
  ctx.strokeStyle = OVERLAY_PALETTE.stackBadgeEdge
  ctx.stroke()
  ctx.fillStyle = OVERLAY_PALETTE.stackBadgeText
  ctx.font = `bold ${(10 / scale).toFixed(1)}px ui-monospace, monospace`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(String(count), x, y)
}

/**
 * 画一枚**设施**（左下角固定席位，边长已缩小）
 *
 * 只画“图上有什么”：算子图（或回退色块）+ 边框 + 选中环 + SP 非标实数。
 * **不画**模式字母 / DG / 燃料这些战斗单位状态 —— 设施没有这些语义，画上只是噪音。
 */
function drawFacilityToken(
  ctx: CanvasRenderingContext2D,
  token: UnitToken,
  centerX: number,
  centerY: number,
  scale: number,
  size: number,
): void {
  const half = size / 2
  const left = centerX - half
  const top = centerY - half
  const image = counterImageOf(token)
  if (image !== null) {
    ctx.drawImage(image, left, top, size, size)
  } else {
    ctx.fillStyle = token.side === 'axis' ? OVERLAY_PALETTE.axis : OVERLAY_PALETTE.soviet
    ctx.fillRect(left, top, size, size)
  }
  ctx.lineWidth = 1.2 / scale
  ctx.strokeStyle = token.side === 'axis' ? OVERLAY_PALETTE.axisEdge : OVERLAY_PALETTE.sovietEdge
  ctx.strokeRect(left, top, size, size)
  if (token.selected) {
    ctx.strokeStyle = OVERLAY_PALETTE.select
    ctx.lineWidth = 2 / scale
    ctx.strokeRect(left - 1 / scale, top - 1 / scale, size + 2 / scale, size + 2 / scale)
  }
  // 条 27：SP 的总额标签常显（缩小后仍要读得出「这是 9 不是 10」）
  if (token.noncombatKind === 'sp' && token.label.length > 0) {
    ctx.font = `bold ${(6.5 / scale).toFixed(1)}px ui-monospace, monospace`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const width = (token.label.length * 4 + 4) / scale
    const height = 9 / scale
    ctx.fillStyle = OVERLAY_PALETTE.stackBadge
    ctx.fillRect(centerX - width / 2, centerY - height / 2, width, height)
    ctx.fillStyle = OVERLAY_PALETTE.stackBadgeText
    ctx.fillText(token.label, centerX, centerY)
  }
  // 非标总额（9 SP）再补一个实数角标：图面那枚是最近的 10
  if (
    token.noncombatKind === 'sp' &&
    token.spPoints != null &&
    spDenominationDiffers(token.spPoints)
  ) {
    const text = String(token.spPoints)
    const fontPx = 7 / scale
    ctx.font = `bold ${fontPx.toFixed(1)}px ui-monospace, monospace`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const width = (text.length * 5 + 4) / scale
    const height = 9 / scale
    ctx.fillStyle = OVERLAY_PALETTE.stackBadge
    ctx.fillRect(centerX - width / 2, centerY + size * 0.32 - height / 2, width, height)
    ctx.fillStyle = OVERLAY_PALETTE.stackBadgeText
    ctx.fillText(text, centerX, centerY + size * 0.32)
  }
}

/** 格内**左中**的 HQ：画**真实算子贴图**（占位与原 `HQ` 标记一致，不压左下设施与左上占领） */
function drawHqToken(ctx: CanvasRenderingContext2D, token: UnitToken, scale: number): void {
  const badge = hqBadgeView(token.hex)
  drawFacilityToken(ctx, token, badge.centerX, badge.centerY, scale, badge.side)
}

/** 格的键（`col.row`）——与 `overlayHexKey` 同式，文件内复用 */
function hexKeyOf(hex: HexRef): string {
  return `${hex.col}.${hex.row}`
}

/** 画一个算子令牌 */
function drawToken(
  ctx: CanvasRenderingContext2D,
  token: UnitToken,
  centerX: number,
  centerY: number,
  scale: number,
  size: number = TOKEN_SIZE_PX,
): void {
  const half = size / 2
  const left = centerX - half
  const top = centerY - half

  // ① 底：优先贴**真实算子图**（按朝向那一面）；无图/未就绪则回退原来的色块画法
  //   飞机与地面算子同画法（正方形）——只要它停在空军基地格，图本身就是飞机算子
  const image = counterImageOf(token)
  if (image !== null) {
    ctx.drawImage(image, left, top, size, size)
  } else {
    ctx.fillStyle = token.side === 'axis' ? OVERLAY_PALETTE.axis : OVERLAY_PALETTE.soviet
    ctx.fillRect(left, top, size, size)
  }
  // 本轮移动已结束（4.5a-A / 6.1c / 6.2b / 掉队）→ 压一层半透明灰，一眼可辨
  if (token.ended) {
    ctx.fillStyle = OVERLAY_PALETTE.ended
    ctx.fillRect(left, top, size, size)
  }

  // B9：本环节不参与 ⇒ 再压一层更浅的灰，且描边换中性灰（与"已动过"的深灰区分开）
  if (token.disabled === true) {
    ctx.fillStyle = OVERLAY_PALETTE.disabled
    ctx.fillRect(left, top, size, size)
  }

  ctx.lineWidth = 2 / scale
  ctx.strokeStyle =
    token.disabled === true
      ? OVERLAY_PALETTE.disabledEdge
      : token.side === 'axis'
        ? OVERLAY_PALETTE.axisEdge
        : OVERLAY_PALETTE.sovietEdge
  ctx.strokeRect(left, top, size, size)

  // 选中环
  if (token.selected) {
    ctx.strokeStyle = OVERLAY_PALETTE.select
    ctx.lineWidth = 3 / scale
    ctx.strokeRect(left - 2 / scale, top - 2 / scale, size + 4 / scale, size + 4 / scale)
  }

  // 9.x 战斗角色环：只标本方参与枚；当前决策侧加粗
  if (token.combatRole === 'attacker' || token.combatRole === 'defender') {
    ctx.strokeStyle =
      token.combatRole === 'attacker'
        ? OVERLAY_PALETTE.combatAttackerEdge
        : OVERLAY_PALETTE.combatDefenderEdge
    ctx.lineWidth = (token.combatEmphasis === true ? 4 : 2.5) / scale
    const inset = 4 / scale
    ctx.strokeRect(left - inset, top - inset, size + inset * 2, size + inset * 2)
  }

  // 2v2 席位环：北/南归属、待过线移交、3.4 冻结；只由状态层给本方算子
  if (token.teamRing !== undefined && token.teamRing !== null) {
    const ringColor =
      token.teamRing === 'north'
        ? OVERLAY_PALETTE.teamNorthEdge
        : token.teamRing === 'south'
          ? OVERLAY_PALETTE.teamSouthEdge
          : token.teamRing === 'transfer'
            ? OVERLAY_PALETTE.teamTransferEdge
            : OVERLAY_PALETTE.teamFrozenEdge
    ctx.save()
    if (token.teamRing === 'transfer' || token.teamRing === 'frozen') {
      ctx.setLineDash([3 / scale, 3 / scale])
    }
    ctx.strokeStyle = ringColor
    ctx.lineWidth = 3 / scale
    const ringInset = 4 / scale
    ctx.strokeRect(left + ringInset, top + ringInset, size - ringInset * 2, size - ringInset * 2)
    ctx.restore()
    if (token.teamRing === 'north' || token.teamRing === 'south') {
      const badge = 11 / scale
      ctx.fillStyle = ringColor
      ctx.fillRect(left, top, badge, badge)
      ctx.fillStyle = OVERLAY_PALETTE.tokenText
      ctx.font = `bold ${(8 / scale).toFixed(1)}px ui-monospace, monospace`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(token.teamRing === 'north' ? 'N' : 'S', left + badge / 2, top + badge / 2)
    }
  }

  // W7 C13（4.9a）：敌方格顶牌的提示环 —— 虚线表示「其下还有不可见单位」，**不显示枚数**
  if (token.hiddenStack === true) {
    ctx.save()
    ctx.setLineDash([4 / scale, 3 / scale])
    ctx.strokeStyle = OVERLAY_PALETTE.hiddenStackEdge
    ctx.lineWidth = 2 / scale
    ctx.strokeRect(left - 3 / scale, top - 3 / scale, size + 6 / scale, size + 6 / scale)
    ctx.restore()
  }

  // ② 印值：**只有回退画法**才需要印（真算子图上本来就有）
  if (image === null) {
    ctx.fillStyle = OVERLAY_PALETTE.tokenText
    ctx.font = `bold ${(11 / scale).toFixed(1)}px ui-monospace, monospace`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(token.label, centerX, centerY)
  }

  /*
   * 条 27：**SP 非标总额的实数角标**（§4-7「最近面额 + 角标实数」）
   *
   * SP 图按最近面额取（9 ⇒ 取 10 面额图），图面印的是面额，**不是真实总额**。
   * 故只要「面额 ≠ 实数」就必须额外标出实数——注意这一步**与 `image === null` 无关**：
   * 真机上 SP 图会加载成功，若只在回退画法里画 label，实数 9 就被图面的 10 盖住了。
   * 画在令牌下沿（`.28·size`），小底块 + 深色字，压在图面数字上仍可读。
   */
  if (
    token.noncombatKind === 'sp' &&
    token.spPoints != null &&
    spDenominationDiffers(token.spPoints)
  ) {
    const text = String(token.spPoints)
    const bx = centerX
    const by = centerY + size * 0.28
    const w = (text.length * 6 + 8) / scale
    const h = 12 / scale
    ctx.fillStyle = OVERLAY_PALETTE.stackBadge
    ctx.fillRect(bx - w / 2, by - h / 2, w, h)
    ctx.strokeStyle = OVERLAY_PALETTE.stackBadgeEdge
    ctx.lineWidth = 1 / scale
    ctx.strokeRect(bx - w / 2, by - h / 2, w, h)
    ctx.fillStyle = OVERLAY_PALETTE.stackBadgeText
    ctx.font = `bold ${(10 / scale).toFixed(1)}px ui-monospace, monospace`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, bx, by)
  }

  /*
   * 用户 2026-11-15（实机试玩第 2 项）：**运输点载着 SP 时，点数上方挂运载标记**。
   *
   * 13.2f/h 的装载量 `loadedSpT` 在引擎里是事实，这里只把 store 折好的 `carriedSp` 画在
   * 令牌上沿；空载（null）不画 —— 不可用项不出现。
   */
  if (token.carriedSp != null && token.carriedSp > 0) {
    const text = `载 ${token.carriedSp} SP`
    const bx = centerX
    const by = top - 8 / scale
    const w = (text.length * 6 + 8) / scale
    const h = 12 / scale
    ctx.fillStyle = OVERLAY_PALETTE.stackBadge
    ctx.fillRect(bx - w / 2, by - h / 2, w, h)
    ctx.strokeStyle = OVERLAY_PALETTE.stackBadgeEdge
    ctx.lineWidth = 1 / scale
    ctx.strokeRect(bx - w / 2, by - h / 2, w, h)
    ctx.fillStyle = OVERLAY_PALETTE.stackBadgeText
    ctx.font = `bold ${(10 / scale).toFixed(1)}px ui-monospace, monospace`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, bx, by)
  }

  /*
   * 批 I（用户 2026-11-16）：**去掉右上角的战斗 / 移动字母**
   *
   * 理由：单位自身的战斗值与移动值（朝向那一面的印值）已经表达了这个信息，
   * 再叠一个 C/M 只是噪音。
   */

  /*
   * 批 I（返修）：**状态贴图锚定在这一枚算子自己的绘制框上**（一边一个）
   *
   * · 扣兵力（3.6e / 4.6）——`misc_1/2/3steploss.png`，按档位取；
   * · 混乱 DG（5.10）——`misc_DG.png`；
   * · 锚点＝`centerX/centerY/size`（本枚算子），同格多枚各贴各的；
   * · 左右侧边中段，不压名称（上沿）与战斗/移动印值（下沿）。
   */
  for (const slot of statusTextureSlots({
    centerX,
    centerY,
    size,
    dg: token.dg,
    stepsLost: token.stepsLost ?? 0,
  })) {
    drawStatusTexture(ctx, slot, scale)
  }

  // 12.5 燃料：仍是字母（用户只要求扣兵力与 DG 改贴图；且燃料是"待办"不是既定损失）
  if (token.awaitingFuel) {
    ctx.fillStyle = OVERLAY_PALETTE.fuel
    ctx.font = `${(9 / scale).toFixed(1)}px ui-monospace, monospace`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('F', left + 5 / scale, top + 5 / scale)
  } else if (token.fuelled) {
    ctx.fillStyle = OVERLAY_PALETTE.fuel
    ctx.font = `${(9 / scale).toFixed(1)}px ui-monospace, monospace`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('f', left + 5 / scale, top + 5 / scale)
  }
}

/**
 * 画一枚状态贴图（批 I 返修）
 *
 * · DG 取官方 `misc_DG.png`；扣兵力按 1/2/3 档取 `misc_Nsteploss.png`；
 * · 走与其它标记相同的 `markers/` 管线（`markerTextureUrl`）；
 * · 图未就绪时回退同一套标记牌面（DG 不写字母，扣兵力写 `-N`），保证图没加载完也能看盘。
 */
function drawStatusTexture(
  ctx: CanvasRenderingContext2D,
  slot: StatusTextureSlot,
  scale: number,
): void {
  const half = slot.size / 2
  const left = slot.centerX - half
  const top = slot.centerY - half
  const url =
    slot.kind === 'dg'
      ? markerTextureUrl(MARKER_TEXTURES.dg)
      : stepLossTextureUrl(slot.stepsLost ?? 0)
  const image = url === null ? null : counterImages.get(url)
  if (image !== null) {
    ctx.drawImage(image, left, top, slot.size, slot.size)
    return
  }
  ctx.fillStyle = slot.kind === 'stepsLost' ? OVERLAY_PALETTE.lossBadge : OVERLAY_PALETTE.badge
  ctx.fillRect(left, top, slot.size, slot.size)
  ctx.strokeStyle = OVERLAY_PALETTE.stackBadgeEdge
  ctx.lineWidth = 1 / scale
  ctx.strokeRect(left, top, slot.size, slot.size)
  if (slot.kind === 'stepsLost') {
    ctx.fillStyle = OVERLAY_PALETTE.tokenText
    ctx.font = `bold ${(7.5 / scale).toFixed(1)}px ui-monospace, monospace`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(`-${Math.min(3, Math.round(slot.stepsLost ?? 0))}`, slot.centerX, slot.centerY)
  }
}

/** 六角格外接圆半径（供上层布局参考） */
export const OVERLAY_HEX_RADIUS_PX = HEX_RADIUS_PX
