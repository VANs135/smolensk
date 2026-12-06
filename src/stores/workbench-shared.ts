/**
 * workbench 模型层的**无状态小工具**：单位属性判定、名称归一、十六进制与日期格式化。
 *
 * 由 `workbench-model.ts` 拆分而来；不依赖模型层的视图/事实构造，可被任意切片调用。
 */

import type { HexRef, Side } from '@/data'
import { hexDistance } from '@/engine/hex-geometry'
import type { GamePhase, SessionLogEntry } from '@/engine/state-types'
import {
  canEngineer,
  modeUnitClass,
  type FuelMethod,
  type ModeUnitClass,
  type ModeUnitProfile,
  type MoveContext,
  type MoveUnitView,
  type MovementSegmentPhase,
} from '@/engine/rules'
import type {
  UnitRecordView,
  UnitFace,
  CombatClass,
  ConsoleUnit,
  ReplKind,
  DeadPileDisposition,
  ConsoleAirUnit,
  DeadPileEntry,
  ConsolePhase,
} from './workbench-types'

/** 机动类型映射（3.1a：数据层写 tracked，引擎口径写 track） */
export const MOBILITY_BY_CLASS: Record<string, MoveUnitView['mobility']> = {
  leg: 'leg',
  truck: 'truck',
  tracked: 'track',
}

/**
 * 3.1a 机动类型（**逐面**）
 *
 * 「颜色表示地面单位的移动类型……**算子一面和另一面的颜色可能不同**」⇒ 机动类型随面而异
 * （本作已落值记录里 48 条 leg↔truck、24 条 truck↔leg 两面不同）。取值优先级：
 *   ① 该面的 `mobilityByFace[face]`；② 记录级 `classes.movementClass`（缺面时的回退）；③ 徒步。
 */
export function mobilityOf(
  record: UnitRecordView,
  face: UnitFace = 'combat',
): MoveUnitView['mobility'] {
  const className = record.mobilityByFace?.[face] ?? record.classes?.movementClass
  return (className !== undefined ? MOBILITY_BY_CLASS[className] : undefined) ?? 'leg'
}

/** 是否战斗单位（3.2：优先取 isCombat，缺省按「有无非战斗分类」推断） */
export function isCombatUnit(record: UnitRecordView): boolean {
  if (typeof record.isCombat === 'boolean') return record.isCombat
  return record.noncombatKind === undefined || record.noncombatKind === null
}

/**
 * 13.0：是否**运输单位**（运输点数 / 编内卡车 / 延补队）
 *
 * 用户 2026-09-15 裁定：「**运输单位只有移动模式，没有战斗模式**，参见规则书 13.0」。
 * 故这三类的模式恒为 `move`，且它们的「两面」**不表示战斗/移动**：
 *   · 编内卡车：两面是**满载 1F-45 / 空载 1-45**（13.2h 印法）⇒ 面由**装载**决定；
 *   · 普通运输点数：**单面**（数据里 `images.back = null`），点数不同才是不同算子；
 *   · 延补队：两面是**延补队面 / 5 点运输点数面**（12.7），按记录整体切换、不走朝向。
 */
export function isTransportUnit(record: UnitRecordView): boolean {
  const kind = record.noncombatKind ?? null
  return kind === 'transport_point' || kind === 'organic_truck' || kind === 'supply_extender'
}

/** 团当量（4.6）：取单位库 reSize；缺失按 0（非战斗单位不计入堆叠上限） */
export function reOf(record: UnitRecordView): number {
  return record.reSize ?? 0
}

/** 是否补员算子（§5-D：盘面补员的唯一判据） */
export function isReplUnit(unit: { replKind?: ReplKind | null }): boolean {
  return unit.replKind != null
}

export const NON_UNIT_FACILITY_KINDS: ReadonlySet<string> = new Set([
  'air_base',
  'sp',
  'hedgehog',
  'supply_extender',
  'port',
])

export function deadPileDispositionOf(unit: {
  replKind?: ReplKind | null
  rebuildable?: boolean
  noncombatKind?: string | null
  specialized?: readonly string[]
  isBreakdown?: boolean
}): DeadPileDisposition {
  if (unit.replKind != null) return 'remove'
  if (unit.isBreakdown === true || (unit.specialized ?? []).includes('breakdown')) return 'pool'
  if (unit.rebuildable === false) return 'remove'
  if (NON_UNIT_FACILITY_KINDS.has(unit.noncombatKind ?? '')) return 'remove'
  return 'deadPile'
}

/**
 * 专规 1.6c：第二项「待玩家挑一枚」的挂起态（**从会话日志反推**，同 3.3c 的写法）
 *
 * 原文「…or **any one** Alarm unit / any one Aufk·Krd battalion」＝玩家从死亡堆候选里挑。
 * 掷表那次只落一条 `mode: 'select'` 的结算（骰面 + 抽定的师 + 候选清单），
 * 玩家选定后落 `mode: 'confirm'` ⇒ 最新一条不是 `select` 即自然清空。存档往返不丢。
 */
export interface SpecialReplSecondPending {
  side: Side
  die: number
  divisionId: string | null
  secondKind: 'alarm' | 'recon'
  candidates: readonly string[]
}

export function specialReplSecondPendingOf(
  log: readonly SessionLogEntry[],
): SpecialReplSecondPending | null {
  const entry = [...log].reverse().find((item) => item.action === 'specialRepl')
  if (entry === undefined || !entry.outcome.ok) return null
  const data = entry.outcome.data as unknown as Record<string, unknown>
  if (data.mode !== 'select') return null
  if (data.secondKind !== 'alarm' && data.secondKind !== 'recon') return null
  if (!Array.isArray(data.candidates)) return null
  const candidates = data.candidates.filter((id): id is string => typeof id === 'string')
  if (candidates.length === 0) return null
  return {
    side: entry.side,
    die: typeof data.die === 'number' ? data.die : 0,
    divisionId: typeof data.divisionId === 'string' ? data.divisionId : null,
    secondKind: data.secondKind,
    candidates,
  }
}

/**
 * 13.6 / §5-A：**单位名的规则化归一**（到达卡条目 ↔ 算子库记录的匹配用）
 *
 * 为什么需要：到达卡面名**不带方前缀**（"5 Inf Div"），而算子库的印刷名**带**（"Ge 5 Inf Div"）——
 * 精确相等匹配实测 **0/90**（轴）、**0/117**（苏）⇒ 玩家永远要手选"库中型号"。
 * 这里只做**几件确定的事**：去掉方前缀（Ge/Ru/So/Fi/It/Hu/Ro/Ax/Su）、折叠空白、转小写。
 * ★ 匹配方仍有"**归一后唯一命中**"守卫：同名歧义 ⇒ 不匹配（绝不猜一个）。
 */
export function normalizeUnitName(name: string | null | undefined): string {
  return (name ?? '')
    .trim()
    .replace(/^(?:Ge|Ru|So|Fi|It|Hu|Ro|Ax|Su)\s+/i, '')
    .replace(/\s+/g, ' ')
    .toLowerCase()
}

/**
 * 13.6 / §5-A：**兵种/编成的同义词归一表**（卡面用词 ↔ 算子库印刷用词）
 *
 * 只收"两边确实同一件事、只是写法不同"的对应，**不做语义推断**：
 * - `Inf`（卡面）↔ `Rifle`（苏军库）——同一批步兵师，库内统一叫 Rifle Div；
 * - `Mtr`/`Motorized`（卡面）↔ `Mot`（库）；
 * - `Mil` ↔ `Militia`、`Abn`/`Para` ↔ `Airborne`、`Mtn` ↔ `Mountain`、
 *   `AT`/`PJ` ↔ `AntiTank`、`Tk` ↔ `Tank`、`Pz` ↔ `Panzer`、`Cav` ↔ `Cavalry`、`Arty` ↔ `Artillery`。
 * ★ 表里没有的词**不做任何假设**（原样保留），故不会把"A 兵种"匹配成"B 兵种"。
 */
export const UNIT_NAME_ALIASES: Readonly<Record<string, string>> = {
  inf: 'rifle',
  mil: 'militia',
  mtr: 'mot',
  motorized: 'mot',
  mtn: 'mountain',
  abn: 'airborne',
  para: 'airborne',
  tk: 'tank',
  pz: 'panzer',
  cav: 'cavalry',
  arty: 'artillery',
  at: 'antitank',
  pj: 'antitank',
  bde: 'brigade',
  rgt: 'regiment',
  bn: 'battalion',
  co: 'company',
  div: 'division',
}

/** 归一化时**丢弃**的修饰词（对"哪一枚算子"没有区分力） */
export const UNIT_NAME_NOISE = new Set([
  'each',
  'step',
  'loaded',
  'with',
  'sp',
  '2x',
  '3x',
  '4x',
  'see',
  'and',
  'the',
  'points',
  'point',
  'markers',
  'reserve',
])

/**
 * 13.6 / §5-A：**单位名的词集键**（顺序无关、强度无关）
 *
 * 与 `normalizeUnitName` 的区别：卡面与库里的**词序不同、多带强度/修饰**——
 * 如卡面 `5th Corps HQ` vs 库 `Ge HQ 5th Corps`；卡面 `1 NKVD Inf Rgt` vs 库 `Ru 1 NKVD Mot Inf Rgt`；
 * 卡面 `194 Mtn Inf Div` vs 库 `Ru 194 Mtn Div`。所以键必须**丢顺序、丢强度**。
 *
 * 确定地做这几件事（每一条都能对回原文，不做语义猜测）：
 * 1. 去方前缀、小写、`1.Cav` 的点当分隔、`/` 当分隔；
 * 2. 丢**括号内容**（`(2)-2-2`、`(see 2.4)`、`(9, 12)`）；
 * 3. 丢**纯强度数码**（`12-2-2`）、丢只由数字与连字符组成的残片；
 * 4. 序数词归基数（`5th`→`5`、`53rd`→`53`）；
 * 5. 走同义词表（`Inf`→`rifle`…）；`4M` 在含 militia 时归 `4`（民兵师的"M"是编成标记）；
 * 6. 丢修饰词（`loaded with SP`、`each -1 step`、`2x`…）。
 *
 * 结果按字典序拼接成字符串，可直接当 Map 键比较。
 */
export function unitNameKey(name: string | null | undefined): string {
  const raw = normalizeUnitName(name)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\./g, ' ')
    .replace(/['’]/g, '')
    .replace(/\//g, ' ')
  // 字母之间的连字符是分隔（`2-8 PJ`→`2 8 PJ`、`I-1` 保留编号语义则不动）
  const spaced = /[a-z]-[a-z]/.test(raw) ? raw.replace(/-/g, ' ') : raw
  const tokens: string[] = []
  for (const rawToken of spaced.split(/[\s,]+/)) {
    let token = rawToken.replace(/^[.,;:-]+|[.,;:-]+$/g, '')
    if (token === '' || UNIT_NAME_NOISE.has(token)) continue
    // 纯强度数码（12-2-2 / 2-1-3）与"数字+连字符"残片（-2-2）
    if (token.includes('-') && /^[\d-]+$/.test(token)) continue
    token = token.replace(/^(\d+)(?:st|nd|rd|th)$/, '$1')
    tokens.push(UNIT_NAME_ALIASES[token] ?? token)
  }
  // 民兵：`4M Mil Div` 的 "4M" 就是 `4`（含 militia 才归，避免动到别的番号）
  const keyed = tokens.includes('militia')
    ? tokens.map((token) => token.replace(/^(\d+)m$/, '$1'))
    : tokens
  return [...new Set(keyed)].sort().join(' ')
}

/** 词集键切成 set（子集容错比较用） */
export function unitNameTokenSet(name: string | null | undefined): Set<string> {
  const key = unitNameKey(name)
  return new Set(key === '' ? [] : key.split(' '))
}

/**
 * 13.8a / 5.5b / 5.10e：该单位**此刻**是否具备工程能力（印值适格 **×** 模式）
 *
 * 13.8 首段：「**指挥部和工程兵 (Engineer)** 是唯二可执行工程能力（架桥、建造和创建火车卸货格）
 * 的单位」⇒ 印值一侧仍由 `specialized` 定（`rail_repair` / `pioneer` 不算）。
 * 5.5b：「Units must be in Combat Mode to convert railroad gauge (13.3f) and perform
 * Engineering functions (13.8a)」——原文对**全部**工程职能一律要求战斗模式，没有按动作分档的例外；
 * 唯一的例外来自 13.8a 自身：「or else be in **DG Mode and oriented toward Combat Mode** (per 5.10e)」。
 * ⇒ 模式一侧**直接复用** `canEngineer`（`modes.ts` 里已是这两条原文的唯一实现），不另写判据。
 */
export function engineerCapableNow(unit: Pick<ConsoleUnit, 'engineerCapable' | 'mode'>): boolean {
  return unit.engineerCapable === true && canEngineer(unit.mode)
}

/**
 * §5-D：这条记录是哪一种补员算子（`null` ＝ 不是补员）
 *
 * 判据只用单位库的结构化字段：`branch === 'replacement'` + 印刷名里的 `Pax` / `EQ`
 * （两侧各两条：`Ge/Ru Pax Repl`、`Ge/Ru EQ Repl`），不靠猜。
 */
export function replKindOfRecord(record: UnitRecordView): ReplKind | null {
  if (record.branch !== 'replacement') return null
  const name = (record.vassalName ?? record.nameEn ?? record.nameZh ?? record.id).toUpperCase()
  if (/\bPAX\b/.test(name)) return 'pax'
  if (/\bEQ\b/.test(name)) return 'eq'
  return null
}

/**
 * 3.1a：单位**此刻生效**的机动类型（按朝向那一面）
 *
 * ★ 唯一读点：全仓凡「引擎要机动类型」处（6.2 TEC 列 / 4.5a-A 轮式 EZOC 必停 / 12.5a 燃料 /
 *   4.7b 铁路当量 / 9.14d 位移）都从这里取，不读 `unit.mobility`。
 * `raw` 就是「朝向那一面的印值」（5.4a），模式切换与换朝向时由 store 刷新 ⇒ 无须另设缓存字段。
 * 旧存档的 `raw` 里没有 `mobility` ⇒ 退回 `unit.mobility`（修前的记录级口径，只降级不崩）。
 */
export function effectiveMobilityOf(unit: ConsoleUnit): MoveUnitView['mobility'] {
  return unit.raw?.mobility ?? unit.mobility
}

/**
 * 5.5c/5.7f/5.8c/6.1b：该单位的模式归类
 *
 * 判据交给引擎的 `modeUnitClass`（唯一实现），本函数只把操作台算子折成它的输入视图。
 */
export function modeUnitClassOf(unit: ConsoleUnit): ModeUnitClass {
  return modeUnitClass({
    isCombat: unit.isCombat,
    specialized: unit.specialized,
    noncombatKind: unit.noncombatKind ?? null,
    ma: unit.raw.ma,
  })
}

/**
 * 12.5c：加油方法的**中文说明**（界面用）
 *
 * 三种方法的代价与持续期不同（单独单位法只在本阶段有效；编队/HQ 法持续到本方清理阶段
 * ——见 `fuelExpiresOnPhaseChange`），界面必须把它说清，否则玩家分不清"为什么这枚油下个阶段没了"。
 * 判据不在这里（判据只有一处：引擎 `fuel.ts`），本函数只给文案。
 */
export function fuelMethodLabelOf(method: FuelMethod | null): string {
  if (method === 'formation') return '编队法（12.5c-A）'
  if (method === 'hq') return '指挥部法（12.5c-B）'
  if (method === 'singleUnit') return '单独单位法（12.5c-C）'
  return ''
}

/** 移动环节 → 2.2 流程阶段名（U0 只在这三段里切；三者都是 GamePhase 的成员，故为恒等映射） */
export function gamePhaseOf(phase: MoveContext['phase']): GamePhase {
  return phase
}

/**
 * 9.11d：**当前 RE 规模 = 印刷 RE − 已损失的军力**
 *
 * 原文：「一个**多军力师**当前的 RE 规模，等于该单位印刷的 RE 规模减去已损失的军力。」
 * 单个算子（印刷 1 步）损失即被消灭，故只有多步单位会出现"损失后仍存在"；本作单位库里
 * 多步单位的印刷 RE 等于印刷步数，减去的损失军力就是 `printedSteps - steps`。
 */
export function currentReOf(unit: Pick<ConsoleUnit, 're' | 'steps' | 'printedSteps'>): number {
  const lostSteps = Math.max(0, unit.printedSteps - unit.steps)
  return Math.max(0, unit.re - lostSteps)
}

/** 格号比较（对象坐标不便用 ===） */
export function sameHexRef(a: HexRef, b: HexRef): boolean {
  return a.col === b.col && a.row === b.row
}

/** 敌对方（轰炸的「敌方」＝当前行动方的对手） */
export function opposingSide(side: Side): Side {
  return side === 'axis' ? 'soviet' : 'axis'
}

/**
 * 2.2 反应 / 进击两段的**地面射击**资格
 *
 * 原文（`OCS_SOP_CN` 2.2）：
 *   · 反应·射击：「飞机单位，舰船单位（1 回合只能 1 次），或**释放预备模式的地面单位**可以射击。」
 *   · 进击·射击：「飞机单位，舰船单位，**释放预备模式的火炮单位**可以射击。」
 * ⇒ 这两段的火炮射击只认**已释放的预备**；其余阶段（F 战斗的炮击环节）不设此限。
 */
export function isGroundBarrageEligible(phase: GamePhase, unit: ConsoleUnit): boolean {
  if (phase !== 'reaction' && phase !== 'exploitation') return true
  return unit.mode.releasedFromReserve === true
}

/** 判别：空军条目带 `aircraftId`，地面条目带 `unitId` */
export function isAirDeadPileEntry(entry: DeadPileEntry): entry is ConsoleAirUnit {
  return 'aircraftId' in entry
}

/**
 * 专规 2.3c 的免费重建标签（`IL.2` / `HQ or artillery`）该不该收这个死亡堆算子
 *
 * 原文「Two free rebuilds: an **IL.2 air unit** and either an **HQ or an artillery unit**
 * (player's choice)」⇒ 两条判据：`IL.2` 只认名字里带 IL.2 的机；另一条是地面 HQ 或
 * **带印刷轰炸值的火炮**（飞机不在其列）。
 *
 * 放在共享层是为了让 facade（领取时列候选）与 containers（玩家挑定后落子）走同一份判据。
 */
export function matchesFreeRebuildLabel(entry: DeadPileEntry, label: string): boolean {
  if (/^IL\.2$/i.test(label)) return /IL\.2/i.test(entry.name)
  if (isAirDeadPileEntry(entry)) return false
  return entry.specialized.includes('hq') || entry.raw.barrage !== undefined
}

/**
 * 14.1b：该机的**印值**军力（「每个飞机算子都有两点军力」；IL.2 等单军力机为 1）
 *
 * ★ 旧存档（加字段之前写出的）没有 `printedSteps` ⇒ 按标准 2 兜底；那一档里能"减损"的
 *   都是 2 军力机（单军力机一损即毁、不会留下减损态），故兜底不会造成误判。
 */
export function airPrintedStepsOf(air: ConsoleAirUnit): number {
  return air.printedSteps ?? 2
}

/**
 * 14.1b/14.4f：该机**此刻朝上那一面**的轰炸值
 *
 * 「使用算子的反面 (减损面)来表示军力损失」（14.1b）；「剩下一 点军力的飞机将**使用其
 * 减少后的数值**来完成任务」（14.4f）⇒ 减损（`steps < 印值军力`）时取背面值；
 * **没有背面数据**（含旧存档）时回退正面值。
 */
export function airBarrageStrengthOf(air: ConsoleAirUnit): number {
  return air.steps < airPrintedStepsOf(air)
    ? (air.barrageStrengthBack ?? air.barrageStrength)
    : air.barrageStrength
}

/** 14.1b/14.3e：该机**此刻朝上那一面**的空战值（判据同 `airBarrageStrengthOf`） */
export function airCombatRatingOf(air: ConsoleAirUnit): number {
  return air.steps < airPrintedStepsOf(air)
    ? (air.airCombatRatingBack ?? air.airCombatRating)
    : air.airCombatRating
}

/**
 * 14.1e：是否**战略轰炸机**（机型代号 **S**）
 *
 * 规则书 14.1：「游戏中有五种类型的飞机……**战略轰炸机 (S)** 主要用于空军轰炸，但受到不能低空扫射等
 * 规则限制。见 14.1e」⇒ 唯一依据是 A5 专表里的机型代号 `S`，不做名字猜测。
 *
 * 战略轰炸机在轰炸里有两处特殊（本模块只提供事实，判定在引擎）：
 *   - 10.2b：**永不享受**短程 +1；
 *   - 14.1e-A / 10.0b：其轰炸**总被认为没有观察员**⇒ 左移 3 列。
 */
export function isStrategicBomberAircraft(aircraftType: string): boolean {
  return aircraftType.trim().toUpperCase() === 'S'
}

/**
 * 10.2b：该机距其**基地**的格数（= 目标格到该机所在格的格距）
 *
 * 依据链：14.1a 飞机算子停在其**空军基地格**（⇒ `air.hex` 即基地格）；10.2a 空中任务时
 * 「空军单位需要**放置在目标上**来结算它们的轰炸」⇒ 判「飞机是否在基地 10 格以内」即判
 * **目标格**与**基地格**的距离。航程是否够（`rangeHexes`）另判，两者不可混为一谈。
 */
export function airRangeFromBase(air: ConsoleAirUnit, targetHex: HexRef): number {
  return hexDistance(air.hex, targetHex)
}

/** 格序列 → 撤退路径文本（界面回显） */
export function formatHexPath(path: readonly HexRef[]): string {
  return path.map((hex) => `${hex.col}.${hex.row}`).join(',')
}

/* ────────────────────────────── C8 补给交互与 SP 管理：事实与视图 ────────────────────────────── */

/**
 * 13.1b：HQ 的**印值投递距离**（MP）——按**当前朝上的那一面**取
 *
 * 「投递距离印在算子的底部左边（战斗面与移动面不同）」；5.4a：一切数值以朝向那一面为基准。
 * 非 HQ（无印值投递距离）返回 0。
 */
export function throwRangeMpOf(unit: ConsoleUnit): number {
  if (unit.throwRange === null) return 0
  return unit.mode.orientation === 'move' ? unit.throwRange.moveFace : unit.throwRange.combatFace
}

/** 是否指挥部（13.1b：数据层 `specialized` 含 `hq`，或带印值投递距离） */
export function isHqUnit(unit: ConsoleUnit): boolean {
  return unit.specialized.includes('hq') || unit.throwRange !== null
}

/** 是否延补队（12.7：数据层 `noncombatKind = supply_extender`） */
export function isExtenderUnit(unit: ConsoleUnit): boolean {
  return unit.noncombatKind === 'supply_extender'
}

/**
 * 14.1：是否**战斗机**（机型代号 `F`）
 *
 * 「战斗机(F)是唯一能执行拦截任务，以及能在空战中进行攻击的空军单位」——故 14.6 战机扫荡与
 * 14.11「战斗机在正常距离内保持激活」都以机型代号 F 为准；组合型 `comb` 按 14.1 是
 * 「战术轰炸机 + 运输机」的组合，不按战斗机处理。
 */
export function isFighterAircraft(aircraftType: string): boolean {
  return aircraftType.trim().toUpperCase() === 'F'
}

/** 由操作台算子取 9.4d 类别 */
export function combatClassOf(unit: ConsoleUnit): CombatClass {
  return unit.combatClass
}

/** 供界面显示的格号（与地图标定一致：col.row） */
export function hexLabel(hex: HexRef): string {
  return `${hex.col}.${hex.row}`
}

/** 该算子当前的印值面是否有轰炸值（10.0：能轰炸的单位） */
export function hasBarrageFactor(unit: ConsoleUnit): boolean {
  return (unit.raw.barrage ?? 0) > 0
}

/**
 * P8：轰炸资格的唯一判据出口（界面入口与候选表共用）
 *
 * 10.0：只有印值面带轰炸值的单位能参炸；不在这里判环节/阵营（那是闸门与 store 的事）。
 */
export function isBarrageCapableUnit(unit: ConsoleUnit): boolean {
  return hasBarrageFactor(unit)
}

/**
 * 造引擎的模式归类输入（`modeUnitClass` / `isMobileUnit` 的入参）
 *
 * 为什么在这里造一次：那两个谓词吃的是**同一个 profile**（"归哪类"与"有没有 MA"是两条判据），
 * 各造一份就会漂移；本函数是 ConsoleUnit → profile 的唯一换算处。
 */
export function modeProfileOf(unit: ConsoleUnit): ModeUnitProfile {
  return {
    isCombat: unit.isCombat,
    specialized: unit.specialized,
    noncombatKind: unit.noncombatKind ?? null,
    ma: unit.raw.ma,
  }
}

/**
 * 该算子能否作为"可攻击的攻方"（9.1e：可攻击 + 印刷战斗值 > 0）
 *
 * 不再用 `movementEnded` 拦阻——原文没有"移动后不得攻击"的限制；9.1e 列举的不能攻击情形
 * 只有模式、战斗补给、地形与单位类型。移动过的单位在本阶段战斗环节仍可当攻方。
 */
export function canBeAttacker(unit: ConsoleUnit): boolean {
  return unit.attackCapable && unit.raw.attack > 0
}

/**
 * 移动环节阶段的映射（6.0/6.3a/11.0a）
 *
 * A 整备段、B 增援段、D 补给段、F 战斗段、H 清理段都**没有移动环节**，故落到 `movement`
 * 只为给引擎一个合法枚举值；移动本身在 `beginMoveFor` 里按非移动段明确拦下（同 C5 既有做法）。
 */
export function movementPhaseOf(phase: ConsolePhase): MovementSegmentPhase {
  switch (phase) {
    case 'movement':
    case 'reaction':
    case 'exploitation':
      return phase
    default:
      return 'movement'
  }
}
