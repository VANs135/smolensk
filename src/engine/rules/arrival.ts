import { arrivalsAxis, arrivalsSoviet, rulesConstants } from '@/data'
import { isArrivalTurnOf } from '../turn-driver'
import type { HexRef, Side } from '@/data'

import { fail, succeed, type RuleOutcome } from '../result-types'
import { hexesWithin } from '../hex-geometry'
import { isEntryLShutDown, isSouthSourcesShutDown } from './timing'

/**
 * 条文索引（本文件与本仓库实现的对应）
 *   通规：13.6 / 专规 1.6a / 13.6b/c / 13.3e
 *   专规：专规 1.6 / 专规 2.1 / 专规 3.1 落点；专规 2.1a Entry L/E 关闭；专规 2.3c/2.4 方面军预备队
 */

/**
 * 到达表执行（通规 13.6 / 专规 1.6a ← 专规 1.6 / 2.1 / 3.1 / 2.1a / 2.3c / 2.4）
 *
 * ## 条文索引
 *   - **13.6 增援**：「增援是通过**抵达表**或可变增援表而进入游戏的新单位。在友方增援阶段中，
 *     它们会被放置在**它们的入场格**中。玩家**不能延迟**增援单位的进入……增援的飞机会在
 *     **任意友方空军基地**处，以**激活**状态到达。」
 *   - **13.6b**：增援可以以任何主动模式进入；**可以放置在有敌方 ZOC 的格中**；也可通过铁路抵达
 *     （忽略 13.3e 通常要求的「登车」）；**若地图边缘的入场格被敌方单位阻挡，增援可以放置在
 *     最近的且未被阻挡的地图边缘格内**。
 *   - **13.6c**：编内卡车抵达时是装载 SP 的；其他运输点数只有与 SP 在该回合抵达同一地点时才装载 SP 抵达。
 *     （本作到达卡表头另明写：「All types of Transport Points arrive loaded with SP.」）
 *   - **专规 1.6a Removals**：被 Arrival Chart 要求「Removed」的单位（或一个 factors 完全相同的单位）
 *     **立即**移出游戏，**不论处境**（在 dead pile、被包围也算）；出图不需燃油（不进行实际移动），
 *     但必须补足 internal stocks（从下一次 Supply Table 增援中扣除）。
 *   - **专规 2.1 / 3.1 落点**：Supply Table 的 SP 放「可卸货城市格（每格 1 SP，用免费 Rail Cap，
 *     须本方可轨距通路）+ 其余放地图边缘补给源格」；**Pax / Eq / special repls / breakout returns
 *     抵达任何能直接抽取 trace supply 的 HQ，或任一地图边缘补给源格**。
 *   - **专规 2.1a**：Entry L 于 19 July 关闭；Entry E 及以西所有南缘源于 19 August 关闭（永久）。
 *   - **专规 2.3c / 2.4**：方面军预备队三批（2 SP + 编制转化 + 两次免费重建，**必须当即领取**）；
 *     慢动员按表 2-2 逐日释放被锁的师。
 *
 * ## 设计口径
 *   - 本模块把到达卡解析成**投放需求**（`ArrivalUnitDemand`），再按注入的地图事实
 *     （入口格 / 空军基地 / HQ / 边缘补给源）算出**落点**；引擎不持有地图，故事实一律注入。
 *   - **不做「到达卡条目 → 算子记录」的映射**：本作工程数据库未落该映射，引擎不臆造
 *     —— 由操作台的裁判按到达卡清单选算子落盘（`ArrivalUnitDemand` 已带番号/母类/印值供核对）。
 *   - 数值只取自 `rules-constants.json` 与到达卡数据（`arrivals-*.json`），无硬编码。
 */

/* ────────────────────────────── 日期规范化 ────────────────────────────── */

const MONTHS: readonly string[] = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
]

/**
 * 到达卡的日期文本 → `{ month, day }`
 *
 * 卡面日期写法不统一（`8 July` / `12 Jul 41` / `1 Sep 41`），故先规范化再与 ISO 日期比对。
 */
export function normalizeArrivalDate(text: string): { month: number; day: number } | null {
  const match = /^(\d{1,2})\s+([A-Za-z]+)/.exec(text.trim())
  if (match === null) return null
  const day = Number(match[1])
  const token = match[2]!.toLowerCase()
  const month = MONTHS.findIndex((name) => name.startsWith(token.slice(0, 3)))
  if (month < 0) return null
  return { month: month + 1, day }
}

/** ISO 日期 → `{ month, day }`；非法格式返回 null */
export function isoMonthDay(iso: string): { month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim())
  if (match === null) return null
  return { month: Number(match[2]), day: Number(match[3]) }
}

/**
 * 到达卡日期文本 → **ISO 日期**
 *
 * 本作全部日程都在 1941 年（卡面只写月日，个别写两位年号）⇒ 年份由卡面缺省补 1941。
 * 归到执行回合的判据见 `timingArrivalTurnOf`（`turn-driver.arrivalTurnOf` 的再导出）。
 */
export function arrivalDateIso(text: string): string | null {
  const parsed = normalizeArrivalDate(text)
  if (parsed === null) return null
  return `1941-${String(parsed.month).padStart(2, '0')}-${String(parsed.day).padStart(2, '0')}`
}

/* ────────────────────────────── 投放需求 ────────────────────────────── */

/** 落点类别（照到达卡的分栏与 专规 2.1 / 3.1 的落点条文） */
export type ArrivalPlacement =
  /** 指定入口字母（如 `Entry K` / `Entry I or J` / `B or C`） */
  | { kind: 'entryHex'; letters: readonly string[]; label: string }
  /** 地理参照（`w/i 3 of 60.34`：以锚点格为圆心的半径内） */
  | { kind: 'geographic'; anchor: HexRef; radiusHexes: number; label: string }
  /** `North Edge, east of 32.xx`（北缘 32 列以东的入口格） */
  | { kind: 'northEdgeEastOf'; col: number; label: string }
  /** 任一友方空军基地（13.6：飞机以激活状态到达） */
  | { kind: 'anyAirbase'; label: string }
  /** `Any west edge hexes`（轴方 RR Eng Bn 入场卡原文） */
  | { kind: 'anyWestEdge'; label: string }
  /** 能直接抽取 trace supply 的 HQ，或任一地图边缘补给源格（专规 2.1 / 3.1：Pax/Eq/special repls/回归） */
  | { kind: 'hqOrEdgeSource'; label: string }
  /** 直接进死亡堆 */
  | { kind: 'deadPile'; label: string }

/** 专规 2.4：慢动员涉及的集团军（到达卡以 `Nth Army HQ (see 2.4)` 标注） */
export type SlowMobilizationArmy = '30th' | '28th' | '24th'

/** 到达卡的投放需求（一条 = 到达卡上的一个条目） */
export interface ArrivalUnitDemand {
  side: Side
  /** ISO 日期（由卡面日期规范化而来） */
  date: string
  /** 卡面原文串（保真；供裁判逐个核对） */
  raw: string
  /** 分栏标签（`Entry K` / `w/i 3 of 60.34` / `Any Airbase` …） */
  label: string
  /** 条目类别（卡面/结构化视图给出） */
  kind: 'unit' | 'hq' | 'aircraft' | 'transportPoint' | 'sp' | 'airbase' | 'unclassified'
  name: string | null
  designation: string | null
  parentType: string | null
  factors: string | null
  /** 条目数量（`2x IL.2` ⇒ 2；缺省 1） */
  count: number
  /**
   * **编成条目的部件名**（`19 Pz Div (I-27 Pz, II-27 Pz, …)` ⇒ 那几枚的名字；非编成条目为空数组）
   *
   * 卡面把"多枚算子共同到场"写成一个条目。投放侧据此逐枚解析记录（§5-A）；
   * 解析不出唯一记录时不猜——整条交裁判手工逐枚摆入。
   */
  formationComponents: readonly string[]
  /** 13.6 / 到达卡：`-N step(s)` ⇒ 到场即带损的军力数 */
  stepsLost: number
  /** 13.6c / 卡头：运输点数**满载 SP** 入场 */
  loadedWithSp: boolean
  /**
   * 专规 2.4：该条目是某集团军的**师**时给出集团军归属
   *
   * 卡面只在分栏里用 `30th/28th/24th Army HQ (see 2.4)` 标明集团军，单位库本身没有集团军字段；
   * 故归属只能从**到达卡分组**得到。HQ 与本条独立单位不带此字段（专规 2.4 只锁师）。
   */
  slowMobilizationArmy: SlowMobilizationArmy | null
  placement: ArrivalPlacement
  rule: string
  detail: string
}

/** 到达卡的强制移除（专规 1.6a） */
export interface ArrivalRemoval {
  side: Side
  date: string
  raw: string
  /**
   * 专规 1.6a 的两种去向：
   * - `remove`：**移出游戏**（盘面、空军、死亡堆都清；「gone for good」）；
   * - `deadPile`：到达卡写的是「To Dead Pile」⇒ 放进**死亡堆**（13.5 可重建）。
   *
   * 两者在卡面是不同列，落盘方向相反；修前合并成一个列表且一律按"移出游戏"处理。
   */
  kind: 'remove' | 'deadPile'
  rule: '1.6a'
  detail: string
}

/** 一日的到达计划 */
export interface ArrivalPlan {
  side: Side
  date: string
  /** 当日到达卡上的投放需求 */
  units: readonly ArrivalUnitDemand[]
  /** 专规 1.6a 强制移除 */
  removals: readonly ArrivalRemoval[]
  /** 当日按 专规 2.1a 关闭的补给源（供界面提示） */
  shutdowns: readonly string[]
  /** 卡面上的规则提示原文（照录） */
  notes: readonly string[]
  rule: string
  detail: string
}

/* ────────────────────────────── 解析 ────────────────────────────── */

/** 取该方的到达卡数据 */
function arrivalsDataOf(side: Side) {
  return side === 'axis' ? arrivalsAxis : arrivalsSoviet
}

/** 解析分栏标签订为落点 */
export function parseArrivalPlacement(label: string): ArrivalPlacement | null {
  const text = label.trim()

  const airbase = /^any\s+airbase$/i.exec(text)
  if (airbase !== null) return { kind: 'anyAirbase', label: text }

  const westEdge = /^any\s+west\s+edge/i.exec(text)
  if (westEdge !== null) return { kind: 'anyWestEdge', label: text }

  const northEdge = /north\s+edge.*east\s+of\s+(\d{1,2})/i.exec(text)
  if (northEdge !== null) return { kind: 'northEdgeEastOf', col: Number(northEdge[1]), label: text }

  const geographic = /w\/i\s+(\d{1,2})\s+of\s+(\d{1,2})\.(\d{1,2})/i.exec(text)
  if (geographic !== null) {
    return {
      kind: 'geographic',
      radiusHexes: Number(geographic[1]),
      anchor: { col: Number(geographic[2]), row: Number(geographic[3]) },
      label: text,
    }
  }

  // 入口字母：`Entry K` / `Entry I or J` / `A / D or E` / `B or C`
  const letters = /[A-L]/g
  const stripped = text.replace(/^entry\s+/i, '')
  const found = stripped.match(letters)
  if (found !== null && found.length > 0 && /^[A-L][\sA-Lor/|]*$/i.test(stripped)) {
    return { kind: 'entryHex', letters: [...new Set(found)], label: text }
  }

  return null
}

/**
 * 编成条目的**部件名**：括号里以逗号分隔的每一项（去掉卡面附带的说明性尾巴）
 *
 * 只认「括号里有逗号」的形态，且**丢掉非部件**的片段（`; one is -1 step`、`each -1 step` 之类）——
 * 那些是卡面批注，不是算子名。
 */
export function arrivalComponentNames(raw: string): readonly string[] {
  const inner = /\(([^)]*)\)/.exec(raw)
  if (inner === null) return []
  const body = inner[1] ?? ''
  if (!body.includes(',')) return []
  return body
    .split(',')
    .map((part) => part.replace(/;.*$/, '').trim())
    .filter((part) => part !== '' && !/^(each|one|two|three)\b/i.test(part))
}

/** 卡面条目类别 → 需求类别 */
function demandKindOf(rosterKind: string | undefined, raw: string): ArrivalUnitDemand['kind'] {
  if (rosterKind === 'hq') return 'hq'
  // 编成条目（`19 Pz Div (I-27 Pz, …)`）是**若干枚算子共同到场**，按算子需求走投放（逐枚，见 `formationComponents`）
  if (rosterKind === 'formation') return 'unit'
  if (rosterKind === 'unit') {
    return /(Truck|Wagon|Mule)\s+Point/i.test(raw) ? 'transportPoint' : 'unit'
  }
  if (/Airbase/i.test(raw)) return 'airbase'
  if (/Points?\b/i.test(raw)) return 'transportPoint'
  if (/^SP\b|\d+\s*SP\b/i.test(raw)) return 'sp'
  return 'unclassified'
}

/** `2x IL.2` / `3 Truck Points` / `4-2-3 NKVD Inf Rgt` 的数量 */
function countOf(raw: string, rosterCount: number | undefined): number {
  if (typeof rosterCount === 'number' && rosterCount > 0) return rosterCount
  const match = /^(\d+)\s*x?\s+/i.exec(raw.trim())
  if (match !== null) {
    const value = Number(match[1])
    // `4-2-3 Inf Div` 的 4 是战斗值，不是数量 ⇒ 仅在带 `x` 或后接地名/点数时取数量
    if (/^(\d+)\s*x\s/i.test(raw) || /^\d+\s+(Truck|Wagon|Mule|Reserve|SP|Airbase)/i.test(raw))
      return value
  }
  return 1
}

/** 到达卡结构化条目（groups[].units[]）的最小视图 */
interface RosterItem {
  raw: string
  factors?: string
  count?: number
  kind?: string
  name?: string
  designation?: string
  parentType?: string
  stepsLost?: number
  locationKind?: string
  location?: string
}

/**
 * 执行一日的到达表（13.6 / 专规 1.6a / 专规 2.1a）
 *
 * 产出**投放需求**与**强制移除**；具体落到哪一格由 `resolveArrivalPlacement` 按注入的地图事实算出。
 */
export function planArrivals(input: { side: Side; date: string }): RuleOutcome<ArrivalPlan> {
  const { side, date } = input
  const data = arrivalsDataOf(side)
  if (isoMonthDay(date) === null) return fail('13.6', `invalidDate:${date}`)

  /*
   * 13.6 / 专规 2.3c：日程归位走 `arrivalTurnOf`（**轨上第一个 ≥ 卡面日期的回合**）。
   *
   * ★ 回合轨日期已于 2026-09-15 按用户裁定修正（8 月/9 月首回合＝1 日）⇒ 到货卡的 26 块
   *   **逐条精确命中**，归位对既有日程是恒等映射；保留它是为了确定性（口径只有一处）。
   *   背景与证据见 `turn-driver.arrivalTurnOf` 的注释。
   */
  const blocks = data.blocks.filter((block) => {
    const scheduled = arrivalDateIso(block.date)
    return scheduled !== null && isArrivalTurnOf(scheduled, date)
  })

  const units: ArrivalUnitDemand[] = []
  const removals: ArrivalRemoval[] = []
  const notes: string[] = []
  const shutdowns: readonly string[] = shutdownsFor(side, date)

  for (const block of blocks) {
    for (const note of block.notes ?? []) notes.push(note)
    for (const raw of block.remove ?? []) {
      removals.push({
        side,
        date,
        raw,
        kind: 'remove',
        rule: '1.6a',
        detail: `${raw}：按到达卡**立即**移出游戏（1.6a：不论处境，含死亡堆与包围中；出图不耗燃油，但须补足部队储备并从下次 Supply Table 中扣除）`,
      })
    }
    for (const raw of block.deadPile ?? []) {
      removals.push({
        side,
        date,
        raw,
        kind: 'deadPile',
        rule: '1.6a',
        detail: `${raw}：按到达卡**直接进入死亡堆**（1.6a 的到达卡用法）`,
      })
    }

    const groups = block.groups ?? []
    for (const group of groups) {
      const placement = parseArrivalPlacement(group.label)
      if (placement === null) continue
      const roster = group.units as readonly RosterItem[]
      const slowArmy = slowMobilizationArmyOfGroup(roster)
      for (const item of roster) {
        units.push(
          buildDemand({
            side,
            date,
            placement,
            item,
            // 专规 2.4 只锁**师**；HQ 与独立单位照常可动
            slowMobilizationArmy: slowArmy !== null && isDivisionItem(item) ? slowArmy : null,
          }),
        )
      }
    }

    // 无结构化视图时退化为按分栏标签 + 原文串（仍可执行，只是没有番号/印值细节）
    if (groups.length === 0) {
      for (const [label, raws] of Object.entries(block.entries)) {
        const placement = parseArrivalPlacement(label)
        if (placement === null) continue
        for (const raw of raws) units.push(buildDemand({ side, date, placement, item: { raw } }))
      }
    }

    // 独立子块：Any Airbase / Any west edge / 死亡堆
    for (const raw of block.anyAirbase ?? []) {
      units.push(
        buildDemand({
          side,
          date,
          placement: { kind: 'anyAirbase', label: 'Any Airbase' },
          item: { raw },
        }),
      )
    }
    for (const raw of block.anyWestEdge ?? []) {
      units.push(
        buildDemand({
          side,
          date,
          placement: { kind: 'anyWestEdge', label: 'Any west edge hexes' },
          item: { raw },
        }),
      )
    }
    for (const raw of block.deadPile ?? []) {
      units.push(
        buildDemand({
          side,
          date,
          placement: { kind: 'deadPile', label: 'Dead Pile' },
          item: { raw },
        }),
      )
    }
  }

  const aircraft = units.filter((unit) => unit.kind === 'aircraft').length
  return succeed('13.6', {
    side,
    date,
    units,
    removals,
    shutdowns,
    notes,
    rule: '13.6',
    detail:
      `${side === 'axis' ? '轴心' : '苏联'}方 ${date} 到达表：投放需求 ${units.length} 条` +
      `（其中空中 ${aircraft} 条，落点为任一友方空军基地且以激活状态到达）、强制移除 ${removals.length} 条` +
      (shutdowns.length === 0 ? '' : `；当日生效的补给源关闭：${shutdowns.join('、')}（2.1a）`),
  })
}

/**
 * 该到达分组属于哪个慢动员集团军（专规 2.4）
 *
 * 只认卡面明写的 `30th/28th/24th Army HQ (see 2.4)`；不按番号前缀猜。
 */
function slowMobilizationArmyOfGroup(items: readonly RosterItem[]): SlowMobilizationArmy | null {
  for (const item of items) {
    const matched = /^(30th|28th|24th)\s+Army\s+HQ/i.exec(item.raw.trim())
    if (matched !== null) return matched[1] as SlowMobilizationArmy
  }
  return null
}

/** 该条目是否为**师**（专规 2.4 锁定对象；编成条目与 HQ/独立单位都不算） */
function isDivisionItem(item: RosterItem): boolean {
  if (item.kind === 'formation' || item.kind === 'hq') return false
  if (/Div\b/i.test((item.parentType ?? '').trim())) return true
  return /\b(Inf|Tk|Mtr|Militia|Rifle)\s+Div\b/i.test(item.raw)
}

/** 组装一条投放需求 */
function buildDemand(input: {
  side: Side
  date: string
  placement: ArrivalPlacement
  item: RosterItem
  slowMobilizationArmy?: SlowMobilizationArmy | null
}): ArrivalUnitDemand {
  const { side, date, placement, item } = input
  const raw = item.raw
  let kind = demandKindOf(item.kind, raw)
  if (kind === 'unclassified' && placement.kind === 'anyAirbase') kind = 'aircraft'
  if (kind === 'unit' && /IL\.2|MiG|SB\.|Yak|LaGG|Pe\.|Ju\.|Bf\.|He\.|Fw\./i.test(raw)) {
    kind = 'aircraft'
  }

  const count = countOf(raw, item.count)
  const stepsLost = Math.max(0, Math.trunc(item.stepsLost ?? 0))
  // 编成条目的部件名（只有 rosterKind === 'formation' 才算；`20-4-3 Inf Div (5, 35; …)` 那种点名**不是**编成）
  const formationComponents = item.kind === 'formation' ? arrivalComponentNames(raw) : []
  // 13.6c：运输点满载 SP 入场；其余依卡头「All types of Transport Points arrive loaded with SP.」
  const loadedWithSp = kind === 'transportPoint' || /loaded with SP/i.test(raw)

  const rule = kind === 'aircraft' ? '13.6' : placement.kind === 'deadPile' ? '1.6a' : '13.6'
  return {
    side,
    date,
    raw,
    label: placement.label,
    kind,
    name: item.name ?? null,
    designation: item.designation ?? null,
    parentType: item.parentType ?? null,
    factors: item.factors ?? null,
    count,
    formationComponents,
    stepsLost,
    loadedWithSp,
    slowMobilizationArmy: input.slowMobilizationArmy ?? null,
    placement,
    rule,
    detail:
      `${raw}：数量 ${count}` +
      (stepsLost > 0 ? `，到场即带损 ${stepsLost} step（到达卡 -${stepsLost} step）` : '') +
      (loadedWithSp ? '，满载 SP 入场（13.6c）' : '') +
      (input.slowMobilizationArmy
        ? `，到场为第 ${input.slowMobilizationArmy} 集团军的**锁定师**（2.4，解锁前不能移动/拆分）`
        : '') +
      `；落点 ${describePlacement(placement)}`,
  }
}

/**
 * 13.6：该条目**应当投放几枚算子**
 *
 * 修前 `count` 只写进了 `detail` 文案、**投放侧从不读**：卡面写 `2x ...`（两枚一模一样的算子）
 * 时，界面只能放一枚，且放完即被"已投放"账本挡住 ⇒ 另一半永远进不了场。
 *
 * 只有**同型复制**才是多枚：
 * - `2x 26-2-2 Arty Grp` / `2x 2-1-3 Alarm Tk Bn` / `2x 26-1-1 Arty Bde` ⇒ 2 枚；
 * - 但卡面在括号里**逐枚点名**的（`2x Corps HQ (9, 12)`：第 9 与第 12 军部是两枚**不同**算子）
 *   ⇒ 不是复制，仍按一枚算（裁判各挑各的记录分别投放，13.6 不臆造"哪两枚"）；
 * - 运输点数/补给点（`3 Truck Points`）的"3"是**运力点数**而不是枚数（13.6c）⇒ 恒 1 枚；
 * - 编成条目（`19 Pz Div (I-27 Pz, …)`）由数枚**不同**算子共同到场，本函数也返回 1
 *   （其逐枚投放需要「条目→多枚记录」的映射数据，属 §5-A 剩余项，不由本函数臆造）。
 */
export function arrivalCopiesOf(demand: ArrivalUnitDemand): number {
  if (demand.kind !== 'unit' && demand.kind !== 'hq' && demand.kind !== 'aircraft') return 1
  if (!/^\d+\s*x\s/i.test(demand.raw.trim())) return 1
  // 括号里有逗号 ⇒ 卡面在逐枚点名（不同算子），不能拿同一枚复制
  if (/\([^)]*,[^)]*\)/.test(demand.raw)) return 1
  return Math.max(1, Math.min(demand.count, MAX_ARRIVAL_COPIES))
}

/** 一次投放最多复制几枚（防数据错写成 `99x` 时把盘面刷爆） */
export const MAX_ARRIVAL_COPIES = 8

/**
 * 13.6：卡面 `Nx … (a, b, …)` **逐枚点名**时，本条要投放的那几枚（按卡面点名顺序）
 *
 * `2x Corps HQ (9, 12)`：第 9 与第 12 军部是两枚**不同**算子，不能拿同一枚复制 ⇒
 * 每次投放消耗一枚、各占一次投放，全部落位后本条目才算投放完毕。
 *
 * 只在「数量与括号里的点名枚数一致且 ≥ 2」时认（防止把 `20-4-3 Inf Div (5, 35; -1 step)`
 * 那种番号列表或批注当成分枚投放）；其余返回空数组＝按普通条目（一次投放一枚或 `Nx` 同型复制）。
 */
export function arrivalNamedCopiesOf(demand: ArrivalUnitDemand): readonly string[] {
  if (demand.kind !== 'unit' && demand.kind !== 'hq' && demand.kind !== 'aircraft') return []
  if (!/^\d+\s*x\s/i.test(demand.raw.trim())) return []
  const names = arrivalComponentNames(demand.raw)
  if (names.length < 2 || names.length !== demand.count) return []
  return names
}

/** 落点描述（日志与界面用） */
export function describePlacement(placement: ArrivalPlacement): string {
  switch (placement.kind) {
    case 'entryHex':
      return `入口 ${placement.letters.join(' / ')}（13.6；若被敌方阻挡则取最近的未被阻挡边缘格，13.6b）`
    case 'geographic':
      return `以 ${placement.anchor.col}.${placement.anchor.row} 为圆心 ${placement.radiusHexes} 格内（地理参照）`
    case 'northEdgeEastOf':
      return `北缘 ${placement.col} 列以东的入口格`
    case 'anyAirbase':
      return '任一**友方空军基地**（13.6：飞机以激活状态到达）'
    case 'anyWestEdge':
      return '西缘任意格（入场卡原文）'
    case 'hqOrEdgeSource':
      return '能直接抽取追溯补给的 HQ，或任一地图边缘补给源格（2.1 / 3.1）'
    case 'deadPile':
      return '死亡堆（1.6a）'
  }
}

/** 专规 2.1a：当日生效的补给源关闭 */
export function shutdownsFor(side: Side, date: string): readonly string[] {
  const out: string[] = []
  if (side === 'soviet') {
    if (isEntryLShutDown(date)) out.push('Entry L')
    if (isSouthSourcesShutDown(date)) out.push('Entry E 及以西所有南缘源')
  }
  return out
}

/**
 * 专规 2.1a ＋ 用户 2026-11-12 / 2026-11-13 裁定（5-D4）：**入口关闭是地图事实，对双方同时生效**
 *
 * 裁定原文：「苏联补给源关闭后谁也不是」「L 开局肯定是苏联的，然后到日期关闭」。Entry L 是苏方
 * 补给源入口（`map-config.entryHexes.L` = 20.35）；剧本关闭该补给源后，这个入口对**双方**都不可用
 * ——轴方到达表已随裁定把 10 条 `Entry K or L` 落定为 `Entry K`，既不从 L 入场，也不把 L 转归轴心。
 * 故判关闭时不区分当前行动方（`shutdownsFor` 仍按方给「当日生效的关闭」清单，供各自到达表提示；
 * 这里只回答「这个字母还能不能用」）。
 */
export function entryClosedForAllSides(letter: string, date: string): boolean {
  return (['axis', 'soviet'] as const).some((side) =>
    shutdownsFor(side, date).some(
      (name) => name === `Entry ${letter}` || name.startsWith(`Entry ${letter} `),
    ),
  )
}

/* ────────────────────────────── 落点解算（注入地图事实） ────────────────────────────── */

/** 落点解算所需的地图与盘面事实（由调用方注入；引擎不持有地图） */
export interface ArrivalPlacementFacts {
  /** 入口字母 → 该入口在图上的格（map-config 的 entryHexes） */
  entryHexes(letter: string): readonly HexRef[]
  /** 13.6b：该格是否被**敌方单位**阻挡（被阻挡则改最近的未被阻挡的边缘格） */
  isBlocked(hex: HexRef): boolean
  /** 13.6b：从给定格出发，最近的**未被阻挡的地图边缘格** */
  nearestOpenEdgeHex(from: HexRef): HexRef | null
  /** 13.6：该方当前可用的友方空军基地格 */
  friendlyAirBaseHexes(): readonly HexRef[]
  /**
   * 专规 1.4a / 13.6（U25）：该方的**图外空军盒**——盒按空军基地计，
   * 故「任意友方空军基地」包含它（盒无格号，单独作为落点类型返回）。
   * 缺省不传＝不把盒算进候选（既有调用方不必改）。
   */
  friendlyAirBox?(): { id: string; label: string } | null
  /** 专规 2.1 / 3.1：能以**直接拖取**取得追溯补给的友方 HQ 格 */
  directDrawHqHexes(): readonly HexRef[]
  /** 专规 2.1 / 3.1：地图边缘补给源格 */
  edgeSupplySourceHexes(): readonly HexRef[]
  /** 西缘格（轴方 RR Eng Bn 的「Any west edge hexes」） */
  westEdgeHexes(): readonly HexRef[]
  /**
   * 专规 2.1a：该入口字母是否**已按日期关闭**
   *
   * Entry L 自 19 July 关闭；Entry E 及以西所有南缘源自 19 August 关闭。
   * ★ 用户 2026-11-12 裁定（5-D4）：关闭的入口「谁也不是」——对双方同时生效，
   *   不因当前行动方是轴方就重新开放（`entryClosedForAllSides`）。
   * 缺省不传＝不判关闭（既有调用方不必改）；接线见 `workbench.arrivalFacts`。
   */
  entryShutDown?(letter: string): boolean
  /**
   * `North Edge, east of 32.xx` 的判据：该格是否位于**北缘**
   *
   * 本作的朝向裁定为「行号增大＝向北」（见 CODE_SPEC 坐标约定），故「北缘」由调用方按地图给出，
   * 引擎不写死行号。
   */
  isNorthEdge(hex: HexRef): boolean
}

/** 落点解算结论 */
export interface ArrivalPlacementResult {
  status:
    | 'placed'
    | 'placedInAirBox'
    | 'fallbackEdge'
    | 'entryShutDown'
    | 'noHex'
    | 'noAirbase'
    | 'noHq'
    | 'deadPile'
  hex: HexRef | null
  /** 专规 1.4a：`placedInAirBox` 时落的是哪个图外空军盒（无地图格号） */
  airBox?: string
  rule: string
  detail: string
}

/**
 * 13.6b：图边补给源格的候选（被敌方单位阻挡的源格 ⇒ 改投最近的未阻挡边缘格）
 *
 * 专规 2.1 / 3.1 对补员的落点只写「any map-edge supply source hexes」；13.6b 给了唯一的退路：
 * 「If an entry hex at the map edge is blocked by enemy units, reinforcements can be placed
 *  in the nearest unblocked map-edge hex.」补员的到货格就是这些边缘源格，故同源奉行。
 * **HQ 分支不受此影响**（HQ 格有己方 HQ，不会被敌单位占据）。
 */
function edgeSourceCandidates(facts: ArrivalPlacementFacts): readonly HexRef[] {
  const sources = facts.edgeSupplySourceHexes()
  const free = sources.filter((hex) => !facts.isBlocked(hex))
  const fallbacks = sources
    .filter((hex) => facts.isBlocked(hex))
    .map((hex) => facts.nearestOpenEdgeHex(hex))
    .filter((hex): hex is HexRef => hex !== null)
  const seen = new Set<string>()
  return [...free, ...fallbacks].filter((hex) => {
    const key = `${String(hex.col)},${String(hex.row)}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * 13.6：**该落点声明允许哪些格**（卡面口径 ⇒ 候选；与 `resolveArrivalPlacement` 同源）
 *
 * ★ 用户 2026-10-25 实测 BUG①：「放增援的时候可以任意放，没按剧本要求做好限制」——
 *   修前界面给的是"任意格"（`candidates: 'any'`），于是入场卡写 `Entry K` 的条目能被摆到地图另一头。
 *   现在"落点由谁定"改成**卡面定范围**：13.6 的原文就是「放置在它们的**入场格**中」，
 *   13.6b 另给了唯一的退路（入场格被敌方阻挡 ⇒ 最近的未被阻挡边缘格）。
 *
 * 返回空数组＝该条目**没有可放的格**（进死亡堆 / 无基地 / 无可用入口）⇒ 调用方应说明原因，
 * 而不是退回"任意格"（不猜）。
 */
export function arrivalPlacementCandidates(
  placement: ArrivalPlacement,
  facts: ArrivalPlacementFacts,
): readonly HexRef[] {
  switch (placement.kind) {
    case 'deadPile':
      return []

    case 'anyAirbase':
      // 通规 4.8c / 13.6b：不得落在**敌单位格**（可进敌方 ZOC，但不得与敌单位同格）
      // 专规 1.4a：图外空军盒也算基地，但盒没有格号 ⇒ 由 `arrivalPlacementAirBox` 单独给出
      return facts.friendlyAirBaseHexes().filter((hex) => !facts.isBlocked(hex))

    case 'anyWestEdge':
      return facts.westEdgeHexes().filter((hex) => !facts.isBlocked(hex))

    case 'hqOrEdgeSource': {
      const hqs = facts.directDrawHqHexes()
      // 专规 2.1 / 3.1：有"可直接拖取"的 HQ 就只落在那些 HQ；没有才退到边缘补给源格
      return hqs.length > 0 ? hqs : edgeSourceCandidates(facts)
    }

    case 'geographic':
      return hexesWithin(placement.anchor, placement.radiusHexes, { onMapOnly: true }).filter(
        (hex) => !facts.isBlocked(hex),
      )

    case 'northEdgeEastOf':
      return facts
        .edgeSupplySourceHexes()
        .filter((hex) => facts.isNorthEdge(hex) && hex.col >= placement.col)

    case 'entryHex': {
      const open: HexRef[] = []
      const blockedFirst: HexRef[] = []
      for (const letter of placement.letters) {
        // 专规 2.1a：已关闭的入口不提供候选（关闭的入口不得在该处入场）
        if (facts.entryShutDown?.(letter) === true) continue
        const candidates = facts.entryHexes(letter)
        if (candidates.length === 0) continue
        const free = candidates.filter((hex) => !facts.isBlocked(hex))
        if (free.length > 0) {
          open.push(...free)
          continue
        }
        // 13.6b：该入口全被敌方单位阻挡 ⇒ 最近的未被阻挡边缘格（唯一的合法退路）
        const fallback = facts.nearestOpenEdgeHex(candidates[0]!)
        if (fallback !== null) blockedFirst.push(fallback)
      }
      return open.length > 0 ? open : blockedFirst
    }
  }
}

/**
 * 专规 1.4a + 13.6（U25）：`anyAirbase` 的**图外空军盒**候选
 *
 * 「增援的飞机会在任意友方空军基地处以激活状态到达」；盒按空军基地计（用户 2026-11-13 裁定），
 * 故盒也是合法落点。盒无格号，不能混进 `arrivalPlacementCandidates` 的 `HexRef[]`，
 * 由界面把它作为同级的第二个落点入口（投放动作走 `placeArrivalInAirBoxNow`）。
 */
export function arrivalPlacementAirBox(
  placement: ArrivalPlacement,
  facts: ArrivalPlacementFacts,
): { id: string; label: string } | null {
  if (placement.kind !== 'anyAirbase') return null
  return facts.friendlyAirBox?.() ?? null
}

/**
 * 把一个落点声明解算成具体格（13.6 / 13.6b / 专规 2.1a）
 *
 * - 入口格被敌方阻挡 ⇒ 取**最近的未被阻挡的地图边缘格**（13.6b）；
 * - 该入口已按 专规 2.1a 关闭 ⇒ `entryShutDown`（不得在该处入场，须改走仍开放的入口）；
 * - 飞机 ⇒ 任一友方空军基地；无基地即 `noAirbase`；
 * - Pax/Eq/特殊补员/回归 ⇒ 能直接拖取的 HQ，否则边缘补给源格；都没有即 `noHq`。
 */
export function resolveArrivalPlacement(
  placement: ArrivalPlacement,
  facts: ArrivalPlacementFacts,
): ArrivalPlacementResult {
  switch (placement.kind) {
    case 'deadPile':
      return { status: 'deadPile', hex: null, rule: '1.6a', detail: '直接进入死亡堆（1.6a）' }

    case 'anyAirbase': {
      const bases = facts.friendlyAirBaseHexes()
      const box = facts.friendlyAirBox?.() ?? null
      // 专规 1.4a（U25）：盒按空军基地计，「任意友方空军基地」包含盒
      if (bases.length === 0)
        return box === null
          ? {
              status: 'noAirbase',
              hex: null,
              rule: '13.6',
              detail: '该方没有友方空军基地，飞机无法以激活状态到达（13.6）',
            }
          : {
              status: 'placedInAirBox',
              hex: null,
              airBox: box.id,
              rule: '13.6 / 1.4a',
              detail: `任一友方空军基地：图外空军盒（${box.label}；13.6：以激活状态到达）`,
            }
      const open = bases.filter((hex) => !facts.isBlocked(hex))
      if (open.length === 0)
        return box === null
          ? {
              status: 'noAirbase',
              hex: null,
              rule: '13.6b',
              detail: '友方空军基地格均被敌方单位占据，飞机不得与敌方单位同格（13.6b / 4.8c）',
            }
          : {
              status: 'placedInAirBox',
              hex: null,
              airBox: box.id,
              rule: '13.6b / 1.4a',
              detail: `图上友方基地格均被敌单位占据 ⇒ 落图外空军盒（${box.label}；1.4a）`,
            }
      return {
        status: 'placed',
        hex: open[0]!,
        rule: '13.6',
        detail:
          box === null
            ? `任一友方空军基地（共 ${open.length} 处候选；13.6：以激活状态到达）`
            : `任一友方空军基地（图上 ${open.length} 处候选，另含图外空军盒；13.6：以激活状态到达）`,
      }
    }

    case 'anyWestEdge': {
      const hexes = facts.westEdgeHexes()
      if (hexes.length === 0)
        return { status: 'noHex', hex: null, rule: '13.6', detail: '地图上没有西缘格' }
      const open = hexes.filter((hex) => !facts.isBlocked(hex))
      if (open.length === 0)
        return {
          status: 'noHex',
          hex: null,
          rule: '13.6b',
          detail: '西缘格均被敌方单位占据，不得落在敌单位格（13.6b / 4.8c）',
        }
      return {
        status: 'placed',
        hex: open[0]!,
        rule: '13.6',
        detail: `西缘任意格（共 ${open.length} 处候选，入场卡原文）`,
      }
    }

    case 'hqOrEdgeSource': {
      const hqs = facts.directDrawHqHexes()
      if (hqs.length > 0)
        return {
          status: 'placed',
          hex: hqs[0]!,
          rule: '2.1',
          detail: `能直接抽取追溯补给的 HQ（共 ${hqs.length} 处候选；2.1 / 3.1）`,
        }
      const edges = edgeSourceCandidates(facts)
      if (edges.length > 0) {
        const blocked = facts.edgeSupplySourceHexes().filter((hex) => facts.isBlocked(hex)).length
        return {
          status: 'placed',
          hex: edges[0]!,
          rule: '2.1',
          detail:
            blocked > 0
              ? `地图边缘补给源格（无可用 HQ；${String(blocked)} 处被敌阻挡 ⇒ 改投最近的未阻挡边缘格；共 ${String(edges.length)} 处候选）`
              : `地图边缘补给源格（无可用 HQ ⇒ 退到边缘源格；共 ${String(edges.length)} 处候选）`,
        }
      }
      return {
        status: 'noHq',
        hex: null,
        rule: '2.1',
        detail: '既无「可直接拖取追溯补给的 HQ」也无边缘补给源格，无法投放（2.1 / 3.1）',
      }
    }

    case 'geographic': {
      const hexes = hexesWithin(placement.anchor, placement.radiusHexes, {
        onMapOnly: true,
      }).filter((hex) => !facts.isBlocked(hex))
      if (hexes.length === 0)
        return {
          status: 'noHex',
          hex: null,
          rule: '13.6b',
          detail: `以 ${placement.anchor.col}.${placement.anchor.row} 为圆心 ${placement.radiusHexes} 格内没有可用落点（图上格均被敌方单位占据，13.6b / 4.8c）`,
        }
      return {
        status: 'placed',
        hex: hexes[0]!,
        rule: '13.6',
        detail: `以 ${placement.anchor.col}.${placement.anchor.row} 为圆心 ${placement.radiusHexes} 格内任选（地理参照，共 ${hexes.length} 处候选）`,
      }
    }

    case 'northEdgeEastOf': {
      const hexes = facts
        .edgeSupplySourceHexes()
        .filter((hex) => facts.isNorthEdge(hex) && hex.col >= placement.col)
      if (hexes.length === 0)
        return {
          status: 'noHex',
          hex: null,
          rule: '13.6',
          detail: `北缘 ${placement.col} 列以东没有可用的边缘格`,
        }
      return {
        status: 'placed',
        hex: hexes[0]!,
        rule: '13.6',
        detail: `北缘 ${placement.col} 列以东的边缘格（共 ${hexes.length} 处候选）`,
      }
    }

    case 'entryHex': {
      const shutDown: string[] = []
      for (const letter of placement.letters) {
        // 专规 2.1a：该入口已按日期关闭 ⇒ 跳过（不得在该处入场，须改走仍开放的入口）
        if (facts.entryShutDown?.(letter) === true) {
          shutDown.push(letter)
          continue
        }
        const candidates = facts.entryHexes(letter)
        if (candidates.length === 0) continue
        const open = candidates.find((hex) => !facts.isBlocked(hex))
        if (open !== undefined) {
          return {
            status: 'placed',
            hex: open,
            rule: '13.6',
            detail: `入口 ${letter}：${open.col}.${open.row}（13.6：按入场格放置）`,
          }
        }
        // 13.6b：该入口的所有格都被敌方单位阻挡 ⇒ 取最近的未被阻挡边缘格
        const fallback = facts.nearestOpenEdgeHex(candidates[0]!)
        if (fallback !== null) {
          return {
            status: 'fallbackEdge',
            hex: fallback,
            rule: '13.6b',
            detail:
              `入口 ${letter} 被敌方单位阻挡 ⇒ 改投最近的未被阻挡边缘格 ${fallback.col}.${fallback.row}` +
              `（13.6b）`,
          }
        }
      }
      // 专规 2.1a：全部入口都已按日期关闭 ⇒ 明确报「关闭」，而不是笼统的"无可用入场格"
      if (shutDown.length > 0 && shutDown.length === placement.letters.length) {
        return {
          status: 'entryShutDown',
          hex: null,
          rule: '专规 2.1a',
          detail:
            `入口 ${shutDown.join(' / ')} 已按专规 2.1a 关闭（Entry L 自 19 July、` +
            `Entry E 及以西所有南缘源自 19 August），不得在该处入场——须改走仍开放的入口或边缘补给源`,
        }
      }
      return {
        status: 'noHex',
        hex: null,
        rule: '13.6b',
        detail:
          `入口 ${placement.letters.join(' / ')} 无可用的入场格，也没有可用的边缘格（13.6b）` +
          (shutDown.length > 0 ? `；其中 ${shutDown.join(' / ')} 已按专规 2.1a 关闭` : ''),
      }
    }
  }
}

/* ────────────────────────────── 专规 2.1 / 3.1：免费铁运落点 ────────────────────────────── */

/**
 * 专规 2.1 / 3.1 + 通规 13.3c：**免费铁运**的候选格（**可卸载城市格**）
 *
 * 原文（源库 `rules.json → exclusive_rules_smolensk.free_rail_cap_sp.rule_text_free_rail`）：
 * 「**1 SP of Supply Table arrivals can be placed in each detrainable city hex using 'free' Rail Cap.
 *   The hexes must have valid rail movement paths (per OCS 13.3e) via broad gauge rails [Soviet] /
 *   standard gauge rails [Axis]. The rest of the SP is put in map-edge supply source hexes.**」
 * ⇒ ① 只有**补给表到货**的 SP 能用免费铁运；② 每格**最多 1 SP**；③ 只限**可卸载城市格**
 *    （13.3c 的运行时结论，且是其中的**城市**格 —— 村庄不在内）；④ **不扣铁路运量**（13.3b 的运量另算）；
 *    ⑤ 其余 SP 放**图边补给源格**。
 */
export interface FreeRailCandidate {
  hex: HexRef
  name: string
}

/** 免费铁运 / 专规 3.6 补给列车 / 余额 的落点（一条 = 一个格） */
export interface FreeRailPlacement {
  hex: HexRef
  sp: number
  /** 这一笔的依据：免费铁运（专规 2.1/3.1）／3.6 补给列车／图边补给源格（余额） */
  reason: 'freeRail' | 'supplyTrain' | 'edgeSource'
}

/** 免费铁运的落点计划 */
export interface FreeRailPlan {
  placements: readonly FreeRailPlacement[]
  /** 走免费铁运的 SP（＝勾选的格数，每格 1 SP） */
  freeSp: number
  /** 其余落到图边补给源格的 SP */
  edgeSp: number
  /** 专规 3.6 Supply Train 给的额外 SP（不用 Rail Cap） */
  supplyTrainSp: number
  /**
   * 本笔消耗的铁路运量 —— **恒 0**
   *
   * 专规 2.1/3.1 明写用「free Rail Cap」，3.6 明写「no Rail Cap used」⇒ 这一项是**判据的表达**，
   * 不是"还没算"：日后若给免费铁运加运量上限，这里就是唯一要改的地方。
   */
  railCapUsed: 0
  rule: string
  detail: string
}

/**
 * 专规 2.1 / 3.1 / 3.6：算出补给表到货 SP 的落点
 *
 * 判据全部取自原文（见 `FreeRailCandidate` 的摘录）：
 *   - 每格最多 1 SP（同一格勾两次 ⇒ 拒）——**只针对城市格勾选**，图边余量的拆分不受此限；
 *   - 只能勾**候选格**（候选＝13.3c 可卸货格中的城市格；候选本身必须 ⊆ 注入的可卸货格 —— 接线守卫）；
 *   - 勾的数量不能超过当日到货 SP（否则是"多给了 SP"）；
 *   - 还有余额（`edgeSp > 0`）⇒ **必须**给定一个图边补给源格；余额为 0 时不需要；
 *   - 专规 3.6 的 Supply Train（2 SP）落**任一可卸货格**（不限城市），也**不用 Rail Cap**。
 *
 * 本函数**只算落点**（哪个格几 SP）；落盘（12.1b 的账本条目）由调用方做。
 */
export function planFreeRailArrivals(input: {
  /** 专规 1.6b 补给表当日到货 SP */
  sp: number
  /** 免费铁运候选（可卸载**城市**格；运行时结论由调用方按 13.3c 注入） */
  candidates: readonly FreeRailCandidate[]
  /** 运行期的 13.3c 可卸货格全集（用于校验候选与 专规 3.6 的落点） */
  detrainableHexes: readonly HexRef[]
  /** 玩家勾选的格（每格 1 SP；允许为空＝全部走图边源） */
  picked: readonly HexRef[]
  /**
   * 余额的落点：**图边补给源格，可拆成多处**（每处 sp ≥ 1，合计＝余额）
   *
   * 原文写的是复数 "map-edge supply source hexes" ⇒ 余量并不要求堆在一格
   * （用户 2026-11-30 口径：掷骰得到的 SP 要能拆分放置）。
   * 同一格出现多条 ⇒ **同格累加**（原文没有每格上限），不拒。
   * 余额为 0 时应为空。
   */
  edgePlacements?: readonly { hex: HexRef; sp: number }[]
  /** 本剧本本方的图边补给源格（专规 2.1 / 3.1） */
  edgeSourceHexes: readonly HexRef[]
  /** 专规 3.6 Supply Train 的额外 SP（缺省 0） */
  supplyTrainSp?: number
  /** 专规 3.6 的落点：**任一可卸货格**（有额外 SP 时必须给） */
  supplyTrainHex?: HexRef | null
}): RuleOutcome<FreeRailPlan> {
  const key = (hex: HexRef): string => `${hex.col}.${hex.row}`
  const sp = input.sp
  if (!Number.isInteger(sp) || sp < 0) return fail('2.1', `badArrivalSp:${sp}`)
  const supplyTrainSp = input.supplyTrainSp ?? 0
  if (!Number.isInteger(supplyTrainSp) || supplyTrainSp < 0)
    return fail('3.6', `badSupplyTrainSp:${supplyTrainSp}`)

  const detrainableKeys = new Set(input.detrainableHexes.map(key))
  const candidateKeys = new Set(input.candidates.map((item) => key(item.hex)))
  // 接线守卫：候选必须是「13.3c 可卸货格」——城市格的静态筛选不能替掉运行期判定（否则会摆到被敌占的城里）
  for (const candidate of input.candidates) {
    if (!detrainableKeys.has(key(candidate.hex)))
      return fail('2.1', `freeRailCandidateNotDetrainable:${key(candidate.hex)}`)
  }

  const placements: FreeRailPlacement[] = []
  const seen = new Set<string>()
  for (const hex of input.picked) {
    const text = key(hex)
    if (seen.has(text)) return fail('2.1', `duplicateFreeRailHex:${text}`)
    seen.add(text)
    if (!candidateKeys.has(text)) return fail('13.3c', `notDetrainableCityHex:${text}`)
    placements.push({ hex: { ...hex }, sp: 1, reason: 'freeRail' })
  }
  if (placements.length > sp)
    return fail('2.1', `freeRailExceedsArrivalSp:${String(placements.length)}>${String(sp)}`)

  const freeSp = placements.length
  const edgeSp = sp - freeSp
  const edgePlacements = input.edgePlacements ?? []
  if (edgeSp > 0) {
    if (edgePlacements.length === 0) return fail('2.1', 'edgeHexRequiredForRemainder')
    /*
     * 同一图边源格点两次 ⇒ **同格累加**，不是拒绝（用户 2026-11-30 口径）。
     *
     * 原文只写「余量放到一个或多个图边补给源格」，没有每格上限；「一格最多一条记录」是
     * 记账实现（落账端 `applySupplyArrivalsNow` 的 `byHex` 本来也同格合并）。
     * 「城市格每格 1 SP」那条上限（`duplicateFreeRailHex`）只针对免费铁运的城市格勾选。
     */
    const merged = new Map<string, { hex: HexRef; sp: number }>()
    let edgeSum = 0
    for (const item of edgePlacements) {
      const text = key(item.hex)
      if (!Number.isInteger(item.sp) || item.sp <= 0)
        return fail('2.1', `badEdgePlacementSp:${String(item.sp)}`)
      if (!input.edgeSourceHexes.some((hex) => key(hex) === text))
        return fail('2.1', `notEdgeSupplySource:${text}`)
      edgeSum += item.sp
      const existing = merged.get(text)
      if (existing === undefined) merged.set(text, { hex: { ...item.hex }, sp: item.sp })
      else existing.sp += item.sp
    }
    for (const row of merged.values())
      placements.push({ hex: row.hex, sp: row.sp, reason: 'edgeSource' })
    if (edgeSum !== edgeSp)
      return fail('2.1', `edgeSpSumMismatch:${String(edgeSum)}!=${String(edgeSp)}`)
  } else if (edgePlacements.length > 0) {
    return fail('2.1', 'edgePlacementWithoutRemainder')
  }

  if (supplyTrainSp > 0) {
    const trainHex = input.supplyTrainHex ?? null
    if (trainHex === null) return fail('3.6', 'supplyTrainHexRequired')
    const trainText = key(trainHex)
    if (!detrainableKeys.has(trainText))
      return fail('3.6', `supplyTrainHexNotDetrainable:${trainText}`)
    placements.push({ hex: { ...trainHex }, sp: supplyTrainSp, reason: 'supplyTrain' })
  }

  const edgeText =
    edgeSp > 0
      ? edgePlacements.map((item) => `${key(item.hex)}×${String(item.sp)}`).join(' / ')
      : '—'
  return succeed('2.1', {
    placements,
    freeSp,
    edgeSp,
    supplyTrainSp,
    railCapUsed: 0,
    rule: '2.1 / 3.1',
    detail:
      `免费铁运：${String(freeSp)} 格可卸载城市格各 1 SP（不扣铁路运量，2.1/3.1）` +
      (edgeSp > 0 ? `；其余 ${String(edgeSp)} SP 放图边补给源格 ${edgeText}` : '；无余额') +
      (supplyTrainSp > 0
        ? `；3.6 补给列车 ${String(supplyTrainSp)} SP 落 ${key(input.supplyTrainHex!)}（不用 Rail Cap）`
        : ''),
  })
}

/* ────────────────────────────── 专规 2.3c / 2.4 ────────────────────────────── */

/** 方面军预备队批次（专规 2.3c；数据源 rules-constants.smolensk.frontalReserves） */
export interface FrontalReservesBatch {
  date: string
  sp: number
  convertFrom: string
  convertTo: string
  freeRebuilds: readonly string[]
}

/**
 * 该日的方面军预备队批次（无则 null）
 *
 * ★ 归位走 `arrivalTurnOf`：三批的卡面日期（22 Jul / 1 Aug / 1 Sep）在**修正后的回合轨上**
 *   都是真实回合（第 5 / 8 / 17 回合）⇒ 归位即恒等；保留它是为了归位口径只有一处。
 */
export function frontalReservesBatch(date: string): FrontalReservesBatch | null {
  const batch = rulesConstants.smolensk.frontalReserves.batches.find((item) =>
    isArrivalTurnOf(item.date, date),
  )
  return batch === undefined ? null : batch
}

/**
 * 专规 2.3c：方面军预备队的领取
 *
 * 「到货**必须立刻使用**，不能保存」⇒ 本函数只返回当日批次内容，
 * 由调用方按 专规 2.1 的落点条文投放 2 SP、执行编制转化（旧单位按 1.6a Removal 处理）并发两次免费重建
 * （一架 IL.2 ＋ 一个 HQ 或 artillery，玩家择一）。
 */
export function claimFrontalReserves(date: string): RuleOutcome<FrontalReservesBatch> {
  const batch = frontalReservesBatch(date)
  if (batch === null) return fail('2.3c', `noFrontalReservesAtDate:${date}`)
  return succeed('2.3c', batch)
}

/** 慢动员释放（专规 2.4 表 2-2） */
export interface SlowMobilizationUnlock {
  date: string
  army: SlowMobilizationArmy
  /** 当日该集团军可**解锁**（转为可动）的师数 */
  unlockDivisions: number
}

/** 该日各集团军的解锁量（无则空数组；日程归位同上，走 `arrivalTurnOf`） */
export function slowMobilizationUnlocks(date: string): readonly SlowMobilizationUnlock[] {
  return rulesConstants.smolensk.slowMobilization.table.filter((row) =>
    isArrivalTurnOf(row.date, date),
  )
}

/** 玩家选中的一个锁定师（由调用方从盘面事实取出） */
export interface SlowMobilizationSelectionFact {
  instanceId: string
  /** 该算子当前是否仍被锁（专规 2.4 的锁定态） */
  locked: boolean
  /** 是否为**师**级战斗单位（专规 2.4 只锁师；独立单位不锁） */
  isDivision: boolean
  /** 该师的集团军归属（数据未落此字段时为 null） */
  army: SlowMobilizationArmy | null
}

/**
 * 专规 2.4：本回合仍可解锁的师数
 *
 * ＝表 2-2 **当日**配额 − 本回合已解锁数。
 *
 * ## 现行口径（v7.1，2026-11-11）
 *
 * 慢动员按**累计解锁**：每个日期的配额是"当日再解锁几枚"，已解锁的师由算子自身
 * `locked` 旗标承载（跨回合保留，不另记累计账本）。用户原话：
 * 「7 个师一回合动 3 个、二回合动剩下 4 个、最后日期全部可动；配额大于剩余则全部解锁」。
 * 故本函数只回答"今天还剩多少额度"；"今天必须解锁几枚"由 `planSlowMobilization`
 * 的 `required = min(当日剩余配额, 仍锁定数)` 给出（配额大于剩余 ⇒ 剩余全部解锁）。
 *
 * ## 已作废
 *
 * 2026-11-05 旧裁定①⑨「不要管什么配额、按回合能动就行、不维护累计账本」**已作废**。
 * 作废原因：该口径把同一天重复提交当成各拿一次配额，且不能表达"累计解锁到最后一日期全部可动"；
 * 依据：v7.1 设计文档 §2.3 与用户 2026-11-11 的上述复述。
 */
export function slowMobilizationQuotaRemaining(input: {
  date: string
  army: SlowMobilizationArmy
  /** 本回合该集团军**已经**解锁的师数（防同回合重复取配额；累计态由算子 locked 旗标承载） */
  alreadyUnlockedThisTurn: number
}): number {
  const quota = slowMobilizationUnlocks(input.date)
    .filter((row) => row.army === input.army)
    .reduce((sum, row) => sum + row.unlockDivisions, 0)
  const alreadyUnlocked = Math.max(0, Math.trunc(input.alreadyUnlockedThisTurn))
  return Math.max(0, quota - alreadyUnlocked)
}

/**
 * 专规 2.4：Slow Mobilization 的锁定与解锁口径
 *
 * 「被锁的师**不能移动**（也不能拆出 breakdown）；解锁按表分批（玩家自选具体哪个师）」
 * ⇒ 解锁时由玩家在**被锁的师**中自选；本函数给出数量、合法性，以及**今日应解锁数**。
 *
 * ## 现行口径（v7.1，2026-11-11）
 *
 * - 累计解锁：已解锁的师由算子 `locked` 旗标承载，跨回合保留；
 * - 当日的 `required = min(当日剩余配额, 仍锁定师数)`——**配额大于剩余则剩余全部解锁**；
 * - 表 2-2 数字照原文（12 Jul 30th 2；15 Jul 30th 3 / 28th 3 / 24th 3；
 *   19 Jul 28th 5 / 24th 5；22 Jul 24th 3）；
 * - `enforceFill`：界面提交整批时置 true ⇒ 选中数必须等于 `required`（未用满不得提交）。
 *   裁判单枚修正（`unlockSlowMobilizationNow`）不传，保留"逐枚解锁"的修正入口。
 *
 * ## 已作废
 *
 * 2026-11-05 旧裁定①⑨「不要管配额、按回合能动就行、不维护累计账本」已作废
 * （原因与依据见 `slowMobilizationQuotaRemaining` 的文档）。
 *
 * 修前 store 把**全局**锁定算子按数组前缀解锁（忽略集团军、也无法由玩家指定），
 * 且同日重复调用可重复拿到配额。故这里补上：
 * - `selected`：玩家实际选中的师，逐个校验「仍被锁 / 是师 / 属于本集团军」；
 * - `alreadyUnlockedThisTurn`：该集团军**本回合**已解锁的师数（由会话日志取，不新增存档字段）；
 *   当日可用量 = `当日配额 − 本回合已解锁数` ⇒ 同回合重试不会重复获得配额。
 *
 * 不传 `selected` 时保留旧的"只报数量"路径（既有调用与测试不变）。
 */
export function planSlowMobilization(input: {
  date: string
  army: SlowMobilizationArmy
  /** 该集团军当前仍被锁的师数 */
  lockedDivisions?: number
  /** 本次想把几个师解锁（玩家选择的数量） */
  unlockRequested?: number
  /** 玩家选中的具体师（给出时逐项校验，解锁数 = 选中数） */
  selected?: readonly SlowMobilizationSelectionFact[]
  /** 该集团军**本回合**已解锁的师数（防止同回合重复取配额） */
  alreadyUnlockedThisTurn?: number
  /** 整批提交时置 true：选中数必须等于 `required`（未用满不得提交） */
  enforceFill?: boolean
}): RuleOutcome<{
  unlocked: number
  remainingLocked: number
  /** 今日应解锁数 = min(当日剩余配额, 仍锁定数)；配额大于剩余时即"剩余全部解锁" */
  required: number
  rule: string
  detail: string
  selectedIds: readonly string[]
}> {
  const quota = slowMobilizationUnlocks(input.date)
    .filter((row) => row.army === input.army)
    .reduce((sum, row) => sum + row.unlockDivisions, 0)
  if (quota === 0) return fail('2.4', `noUnlockQuota:${input.date}:${input.army}`)

  // 现行口径：当日配额是"今天再解锁几枚"；累计态由算子 locked 旗标承载
  const alreadyUnlockedThisTurn = Math.max(0, Math.trunc(input.alreadyUnlockedThisTurn ?? 0))
  const quotaToday = slowMobilizationQuotaRemaining({
    date: input.date,
    army: input.army,
    alreadyUnlockedThisTurn,
  })
  if (quotaToday === 0)
    return fail(
      '2.4',
      `noUnlockQuotaLeft:${input.date}:${input.army}:alreadyThisTurn=${alreadyUnlockedThisTurn}`,
    )

  const lockedDivisions = Math.max(0, Math.trunc(input.lockedDivisions ?? 0))
  /*
   * 今日应解锁数：配额大于剩余 ⇒ 剩余全部解锁（用户口径）。
   * 仍锁定为 0 时 required 也为 0（没东西可解，不算违规）。
   */
  const required = Math.min(quotaToday, lockedDivisions)
  const selected = input.selected
  let requested = input.unlockRequested ?? 0
  if (selected !== undefined) {
    requested = selected.length
    if (input.unlockRequested !== undefined && input.unlockRequested !== selected.length)
      return fail(
        '2.4',
        `unlockSelectionCountMismatch:${selected.length}!=${input.unlockRequested}`,
      )
    for (const fact of selected) {
      if (!fact.locked) return fail('2.4', `selectedNotLocked:${fact.instanceId}`)
      if (!fact.isDivision) return fail('2.4', `selectedNotDivision:${fact.instanceId}`)
      if (fact.army === null) return fail('2.4', `selectedArmyUnknown:${fact.instanceId}`)
      if (fact.army !== input.army)
        return fail('2.4', `selectedWrongArmy:${fact.instanceId}:${fact.army}!=${input.army}`)
    }
  }
  if (input.enforceFill === true && requested !== required)
    return fail('2.4', `unlockMustFillQuota:${requested}!=${required}`)
  if (requested > quotaToday) return fail('2.4', `unlockExceedsQuota:${requested}>${quotaToday}`)
  if (requested > lockedDivisions && lockedDivisions > 0)
    return fail('2.4', `unlockExceedsLocked:${requested}>${lockedDivisions}`)

  const unlocked = Math.max(0, Math.trunc(requested))
  const remainingLocked = Math.max(0, lockedDivisions - unlocked)
  return succeed('2.4', {
    unlocked,
    remainingLocked,
    required,
    rule: '2.4',
    detail:
      `第 ${input.army} 集团军于 ${input.date} 解锁 ${unlocked} 个师` +
      (selected === undefined ? '' : `（${selected.map((fact) => fact.instanceId).join('、')}）`) +
      `（当日配额 ${quota}，本回合已解锁 ${alreadyUnlockedThisTurn}，今日应解锁 ${required}；` +
      `剩余锁定 ${remainingLocked} 个，2.4）`,
    selectedIds: selected?.map((fact) => fact.instanceId) ?? [],
  })
}

/*
 * 专规 1.6c 的日期闸门（「19 August 起停止」）**只有一处实现**：`timing.isSpecialReplAvailable`。
 * 消费方：`containers.specialReplBoxView`（盒的 active 旗标 → 面板按钮可用性）。
 * 本模块原先另有一个 `specialReplRollRequired` 只是它的同义转发（多一个公开名、零额外语义），已删。
 */
