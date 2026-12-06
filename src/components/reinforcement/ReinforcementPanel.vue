<script setup lang="ts">
import { computed, ref, watch, watchEffect } from 'vue'

import { BaseButton, BasePanel, BaseTag, RuleTip } from '@/components/base'
import { SessionStep } from '@/components/session'
import { CounterPicker, type CounterPickerItem } from '@/components/game'
import { auxCardImageUrl } from '@/components/game/aux-card-image'
import { arrivalCopiesOf } from '@/engine/rules'
import { counterImages, tokenImageUrl } from '@/render/token-images'
import { ooaScanOf } from '@/render/charts-view'
import { vLongPress } from '@/shared/long-press'
import { counterImageUrlOf, hexLabel, recordNameOf } from '@/stores'
import { tutorialFixedReinforcement } from '@/stores/tutorial-settings'
import { useContainersStore, useWorkbenchStore, type UnitRecordView } from '@/stores'
import SupplyEdgeSplitPanel from './SupplyEdgeSplitPanel.vue'
import RebuildPileGrid from './RebuildPileGrid.vue'
import SecondReplPick from './SecondReplPick.vue'
import SlowMobilizationStep from './SlowMobilizationStep.vue'

/**
 * 增援面板（W6 B18：OCS 13.5 / 13.6 / 13.9 / 20.0 + Smolensk 专规 1.6 / 2.1 / 2.3b / 2.4）：
 * 到达表执行（13.6 / 13.6b / 专规 1.6a）、可变增援（13.6b / 专规 1.6c / 3.3c / 3.6）、
 * 特殊补员（专规 1.6c）、重建与整编合并（13.5 / 13.9；拆分/吸收 20.0 走右键单位面板）、NKVD 强制担任行动值单位（专规 2.3b，本面板只做提示）。
 *
 * 分层纪律（CODE_SPEC）：落点、费用、可用性、合法性全部来自 store 对引擎的调用；这里只画表、收点击、把输入写回 store。 */

const workbench = useWorkbenchStore()
const containers = useContainersStore()
const specialReplRefusal = computed(() => containers.specialReplRefusal(workbench.activeSide))

/** 2.3c 编制转化的新单位图（v32 阵列用；领取前也显示，动作仍由领取键落盘） */
const frontalConversionImage = computed<string | null>(() => {
  const record = workbench.frontalReserveConversionUnit
  return record === null
    ? null
    : tokenImageUrl({ side: 'soviet', face: 'combat', images: record.images ?? null })
})

/** 卡面 `12-1-4 Mtr Div (69)` → `69 Mtr`（v32 消息行只留番号与兵种） */
function conversionShort(cardText: string): string {
  const designation = /\(([^)]*)\)/.exec(cardText)?.[1]?.trim() ?? cardText.trim()
  const kind = /\b(Mtr|Mot)\b/.test(cardText)
    ? 'Mtr'
    : /\bTk\b/.test(cardText)
      ? 'Tk'
      : /\b(Inf|Rifle)\b/.test(cardText)
        ? 'Inf'
        : ''
  return `${designation}${kind === '' ? '' : ` ${kind}`}`
}

/** `69 Mtr → 107 Mtr` */
const frontalConvertPair = computed<string>(() => {
  const batch = workbench.frontalReservesToday
  return batch === null
    ? ''
    : `${conversionShort(batch.convertFrom)} → ${conversionShort(batch.convertTo)}`
})

/**
 * B34 余项②：**本方的到达卡（OOA）**
 *
 * 用户口径 2026-09-16 #4：「OOA 卡的窗口都做了，把图加进去吧」——
 * 增援窗显示**对应方**的那一张（到达卡按方成对印；13.6 / 专规 1.6a）。
 * 取图走 `ooaScanOf`（唯一入口）+ `auxCardImageUrl`（唯一 URL 规则），本组件不拼路径、不挑文件名。
 */
const ooaCard = computed(() => ooaScanOf(workbench.activeSide))
const ooaImageUrl = computed(() =>
  ooaCard.value === null ? null : auxCardImageUrl(ooaCard.value.image),
)
const ooaReady = computed(
  () => ooaImageUrl.value !== null && counterImages.get(ooaImageUrl.value) !== null,
)
// 卡面按需加载：窗开着才拉图（与 BoxCard 的 preload 同一套）
watchEffect(() => {
  if (ooaImageUrl.value !== null) void counterImages.preload([ooaImageUrl.value])
})

/**
 * 专规 1.6c + 专规 1.6b 的**一次掷骰检定**（用户 2026-11-13：判定只留一个入口）
 *
 * 次序照原文：先 专规 1.6b 可变增援/补给表，再用同一颗骰结算 专规 1.6c 特殊补员。
 * 按钮在「还没掷过」或「专规 1.6c 仍可掷」时出现；两者都不成立即不再出现。
 */
const replCheckVisible = computed(
  () => !workbench.variableReplRolled || specialReplRefusal.value === null,
)

function runReplCheck(): void {
  // 单入口单笔事务：专规 1.6b 掷表 + 专规 1.6c 用**同一颗**骰结算登记（见 containers.runReinforcementCheckNow）。
  containers.runReinforcementCheckNow()
}

/**
 * 批 F 切片 3：**到货 SP 落位**（专规 2.1 / 3.1 免费铁运 + 3.6 补给列车）
 *
 * 判据全在引擎与 store；本组件只把"哪些格能点、点了哪些、余额放哪"画出来并把选择写回。
 * v7.1 第二段起，落点统一在「待放上手牌」里点格给出（不再有块内表单）。
 */

/** 专规 3.4b：到货 SP 的逐格归属（空值 ⇒ 未选） */
function onArrivalSpGroupChange(text: string, value: string): void {
  workbench.setArrivalSpGroup(text, value === 'guderian' || value === 'hoth' ? value : null)
}

/**
 * 到达卡条目 → **单位库里的哪一枚算子**（B21：投放这一步自带选型）
 *
 * ★ 为什么必须有它：13.6 的条目是**卡面文字**（番号 / 母体 / 印值），而本作工程库**未落**
 *   「到达卡条目 → 算子记录」的映射，故 13.6 的投放由玩家（裁判）指认用哪一枚算子。
 *   修前这个指认要去「摆算子」工具的单位清单里选 —— 而**正式界面已删掉摆算子**
 *   （用户口径：一律由流程驱动）⇒ 指认入口必须长在**投放这一行**上，否则投放永远找不到算子。
 *   缺省留空＝交给 store 按显示名精确匹配（`placeArrivalNow` 的第二参数缺省时的口径）。
 */
const arrivalRecordIds = ref<Record<number, string>>({})

function arrivalRecordIdOf(index: number): string {
  return arrivalRecordIds.value[index] ?? ''
}

function onArrivalRecordPick(index: number, id: string): void {
  arrivalRecordIds.value = { ...arrivalRecordIds.value, [index]: id }
}

/**
 * ★ 2026-11-17：这里原来是**229 项原始 id 下拉**（`nameZh ?? nameEn ?? id`，而全库 nameZh/nameEn
 *   均为空 ⇒ 实际显示的是 `ax-hq-ge-hq-9th-corps` 这种主键）。改成**按兵种分段 + 算子图阵列**：
 *   点图即选型，名字只进 title/aria-label（与 `CounterPicker` 的既定口径一致）；
 *   没有中文名时用「兵种中文名 · 算子印刷名」（`vassalName`），**绝不拿主键当名字**。
 */
const BRANCH_LABELS: Readonly<Record<string, string>> = {
  hq: '军部 / 指挥部',
  infantry: '步兵',
  motorized: '摩托化',
  armor_pz: '装甲（Pz）',
  armor_tk: '坦克（Tk）',
  arm_rec: '装甲侦察',
  cavalry: '骑兵',
  artillery: '炮兵',
  anti_tank: '反坦克',
  machine_gun: '机枪',
  motorcycle: '摩托',
  engineer: '工兵',
  security: '保安',
  militia: '民兵',
  mountain: '山地',
  nkvd_border: '内务边防',
  fortified_region: '筑垒地域',
  airbase: '空军基地',
  transport: '运输',
  supply: '补给',
  extender: '延补队',
  hedgehog: '支撑点',
  breakdown: '拆分单位',
  replacement: '补员',
  other: '其他',
}

/** 兵种分组顺序（阵列里第一组即默认展开的组） */
const BRANCH_ORDER: readonly string[] = [
  'hq',
  'infantry',
  'motorized',
  'armor_pz',
  'armor_tk',
  'arm_rec',
  'cavalry',
  'artillery',
  'anti_tank',
  'machine_gun',
  'motorcycle',
  'engineer',
  'security',
  'militia',
  'mountain',
  'nkvd_border',
  'fortified_region',
  'airbase',
  'transport',
  'supply',
  'extender',
  'hedgehog',
  'breakdown',
  'replacement',
  'other',
]

function branchLabelOf(branch: string | undefined): string {
  return BRANCH_LABELS[branch ?? 'other'] ?? branch ?? '其他'
}

/** 一条库记录的**可读名称**：兵种中文名 · 算子印刷名（无 nameZh 时也不回落到主键） */
function arrivalRecordLabelOf(record: UnitRecordView): string {
  return `${branchLabelOf(record.branch)} · ${recordNameOf(record)}`
}

/** 当前展开型号阵列的到达行（同一时间只展开一条，避免 229 张图 × N 行同时上屏） */
const recordPickerIndex = ref<number | null>(null)

/** 该行当前的型号显示名（未指定＝按印刷名自动匹配的那一枚） */
function arrivalRecordLabel(index: number): string {
  const explicit = arrivalRecordIdOf(index)
  const record =
    explicit === ''
      ? workbench.arrivalRecordOf(index)
      : (workbench.choices.find((item) => item.id === explicit) ?? null)
  if (record === null) return explicit === '' ? '按印刷名自动匹配' : '已选型号（库中找不到）'
  return `${explicit === '' ? '自动：' : ''}${arrivalRecordLabelOf(record)}`
}

/** 型号阵列：按兵种分段，条目按 `BRANCH_ORDER` 排（组内保持单位库顺序） */
const arrivalPickerItems = computed<CounterPickerItem[]>(() => {
  const index = recordPickerIndex.value
  if (index === null) return []
  const selectedId = arrivalRecordIdOf(index)
  const autoId = workbench.arrivalRecordOf(index)?.id ?? ''
  const rankOf = (branch: string | undefined): number => {
    const at = BRANCH_ORDER.indexOf(branch ?? 'other')
    return at < 0 ? BRANCH_ORDER.length : at
  }
  return [...workbench.choices]
    .sort((left, right) => rankOf(left.branch) - rankOf(right.branch))
    .map((record) => ({
      id: record.id,
      imageUrl: tokenImageUrl({
        side: workbench.activeSide,
        face: 'combat',
        images: record.images ?? null,
      }),
      name: arrivalRecordLabelOf(record),
      selected: selectedId === '' ? autoId === record.id : selectedId === record.id,
      groupKey: record.branch ?? 'other',
      groupLabel: branchLabelOf(record.branch),
    }))
})

function pickArrivalRecord(id: string): void {
  const index = recordPickerIndex.value
  if (index === null) return
  onArrivalRecordPick(index, id)
}

/**
 * 13.6 / §5-A：到货行**出图**——只有「按显示名自动匹配」成功时才给那一枚的图（不臆造映射）。
 * 自动匹配的判据与 `placeArrivalNow` 同源（`workbench.arrivalRecordOf`）。
 */
function arrivalImageUrl(index: number): string | null {
  const record = workbench.arrivalRecordOf(index)
  if (record !== null) {
    return tokenImageUrl({
      side: workbench.activeSide,
      face: 'combat',
      images: record.images ?? null,
    })
  }
  // §5-A：编成条目没有"单枚记录"可配 ⇒ 取**第一枚部件**的图作行首缩略图（不臆造整条映射）
  const first = workbench.resolveArrivalFormation(index)?.records[0]
  if (first === undefined) return null
  return tokenImageUrl({ side: workbench.activeSide, face: 'combat', images: first.images ?? null })
}

/** 到达计划（当日到达卡） */
const plan = computed(() => workbench.arrivalPlan)

/* ── 2026-11-09：手牌式到达投放（只列本回合算子图标；点算子 → 点图落位；再点已放可回手） ── */

/** 手牌里被选中的那一枚（地图高亮期间保持描边） */
const activeArrivalIndex = ref<number | null>(null)
/** 投放/撤回被拒时的一句话原因（不弹长文） */
const handError = ref('')

interface ArrivalHandCard {
  index: number
  raw: string
  image: string | null
  aircraft: boolean
  /** 专规 1.4a：该飞机条目还能落到图外空军盒（盒无格号，走独立按钮） */
  airBoxAvailable: boolean
  noCandidates: boolean
  detail: string
  formationMissing: number
  /** 13.6：本条还剩几枚待投放（逐枚点名的多枚条目要逐次投放） */
  remaining: number
}

function arrivalCardOf(index: number): ArrivalHandCard | null {
  const unit = plan.value?.units[index]
  if (unit === undefined) return null
  const candidates = workbench.arrivalCandidates[index]?.length ?? 0
  const formation = workbench.resolveArrivalFormation(index)
  const airBoxAvailable = workbench.arrivalAirBoxAvailable(index)
  return {
    index,
    raw: unit.raw,
    image: arrivalImageUrl(index),
    aircraft: unit.kind === 'aircraft',
    airBoxAvailable,
    noCandidates: candidates === 0 && !airBoxAvailable,
    detail: workbench.arrivalPlacements[index]?.detail ?? '本条目没有可用的入场格',
    formationMissing: formation?.missing.length ?? 0,
    remaining: workbench.arrivalRemainingOf(index),
  }
}

/** 手牌＝本回合到场、尚未投放的**算子**（SP / 非算子条目走卡面记账，不在手牌里） */
const arrivalHandCards = computed<ArrivalHandCard[]>(() => {
  const units = plan.value?.units ?? []
  const cards: ArrivalHandCard[] = []
  units.forEach((unit, index) => {
    if (unit.kind === 'sp' || unit.kind === 'unclassified') return
    if (workbench.arrivalRemainingOf(index) <= 0) return
    const card = arrivalCardOf(index)
    if (card !== null) cards.push(card)
  })
  return cards
})

/** 已投放的算子（仍显示图标，点一下即撤回手牌） */
const arrivalPlacedCards = computed<ArrivalHandCard[]>(() => {
  const units = plan.value?.units ?? []
  const cards: ArrivalHandCard[] = []
  units.forEach((unit, index) => {
    if (unit.kind === 'sp' || unit.kind === 'unclassified') return
    if (workbench.arrivalPlaced[index] !== true) return
    const card = arrivalCardOf(index)
    if (card !== null) cards.push(card)
  })
  return cards
})

/**
 * 不可投放的卡是**待办状态**，不是可点动作（不可用项不出现）：
 * 专规 1.6a 强制移除未执行、或本条目没有合法入场格 ⇒ 渲染成 div，不摆一个 disabled 按钮。
 */
function arrivalCardBlocked(card: ArrivalHandCard): boolean {
  return card.noCandidates || workbench.arrivalRemovalsPending
}

/** 只有可投放的卡才收点击（不可用的卡是状态，不是动作） */
function onArrivalCardClick(card: ArrivalHandCard): void {
  if (arrivalCardBlocked(card)) return
  pickArrival(card.index)
}

/**
 * 第二段统一手牌的卡面图（照到达段范式：有图档就画算子，取不到回落短标）
 *
 * SP 在单位库里是按**当前点数**取图（与地图同一套补给算子图），其余来源的图由 store
 * 随条目给出（补员＝补员算子记录；返场／编制转化＝原算子的两面图）。
 */
function rollHandImage(entry: {
  id: string
  count: number
  images: { readonly front?: string | null; readonly back?: string | null } | null
}): string | null {
  if (entry.id === 'sp:arrival' || entry.id === 'sp:train') {
    return tokenImageUrl({
      side: workbench.activeSide,
      face: 'combat',
      noncombatKind: 'sp',
      spPoints: entry.count,
    })
  }
  return tokenImageUrl({ side: workbench.activeSide, face: 'combat', images: entry.images })
}

/** 本段已落位的**算子**（右键收回；SP 落点是账本，仍走下方那一行） */
interface PlacedRollCard {
  key: string
  raw: string
  short: string
  image: string | null
  /** 用户 2026-11-18：本段掷过骰后不提供收回入口 */
  withdraw?: () => void
}

function placedRollImage(instanceId: string): string | null {
  const unit = workbench.units.find((item) => item.instanceId === instanceId)
  return unit === undefined ? null : counterImageUrlOf(unit)
}

const placedRollCards = computed<PlacedRollCard[]>(() => {
  const cards: PlacedRollCard[] = []
  // 用户 2026-11-18：本段掷过骰 ⇒ 只显示已落位状态，不再提供收回入口
  const canWithdraw = workbench.undoSealedReason === null
  for (const placed of workbench.replPlacedThisSegment) {
    const label = placed.kind === 'pax' ? 'Pax' : 'Eq'
    cards.push({
      key: `repl:${placed.instanceId}`,
      raw: label,
      short: label,
      image: placedRollImage(placed.instanceId),
      ...(canWithdraw
        ? {
            withdraw: () => {
              workbench.withdrawReplPlacementNow(placed.instanceId)
            },
          }
        : {}),
    })
  }
  for (const placed of workbench.specialReplPlacedThisSegment) {
    cards.push({
      key: `special:${placed.instanceId}`,
      raw: placed.name,
      short: placed.name,
      image: placedRollImage(placed.instanceId),
      ...(canWithdraw
        ? {
            withdraw: () => {
              workbench.withdrawSpecialReplReturnNow(placed.instanceId)
            },
          }
        : {}),
    })
  }
  const frontal = workbench.frontalUnitPlacedThisSegment
  if (frontal !== null) {
    cards.push({
      key: `frontal:${frontal.instanceId}`,
      raw: frontal.entry.name,
      short: frontal.entry.name,
      image: tokenImageUrl({
        side: workbench.activeSide,
        face: 'combat',
        images: frontal.entry.images,
      }),
      ...(canWithdraw ? { withdraw: () => workbench.withdrawFrontalUnitNow() } : {}),
    })
  }
  return cards
})

/** 卡面记账条目（不占手牌，但必须能看到/能处理） */
const arrivalManualEntries = computed(() =>
  (plan.value?.units ?? [])
    .map((unit, index) => ({ unit, index }))
    .filter(({ unit }) => unit.kind === 'sp' || unit.kind === 'unclassified'),
)

/** 到达（13.6）的拒绝统一在 `handError` 里用一句话显示，底部不再重复原始码 */
const genericReinforcementError = computed(() => workbench.genericReinforcementError)

/** 把 store 的拒绝码翻成一句人能看懂的话 */
function arrivalErrorText(reason: string): string {
  const code = reason.split(':')[0] ?? reason
  if (code === 'arrivalUnitNotResolved') return '单位库里找不到对应算子，请在「?」里指定型号后再点'
  if (code === 'arrivalHexOutsideCandidates') return '这一格不是入场格：请点地图上高亮的图边入场格'
  if (code === 'arrivalHexEnemyOccupied')
    return '这一格有敌方单位；增援可以进敌方 ZOC，但不能与敌方同格'
  if (code === 'arrivalAirBaseOverstack') return '该基地的激活飞机已满（上限随基地等级）'
  if (code === 'arrivalNoCandidateHex')
    return '这一条没有合法落点：入场格被敌方占据、基地已停满，或该单位无处可停'
  if (code.startsWith('arrivalHex')) return '这一格现在不能落：换一处高亮格试试'
  if (code === 'arrivalWithdrawNoLedger') return '这一枚缺少投放记录，暂时不能回手'
  if (code === 'arrivalRemovalsFirst') return '先执行 1.6a 强制移除，再放置到达算子'
  if (code === 'arrivalSpGroupRequired')
    return '运输点带来的 SP 必须先选装甲集群（Guderian / Hoth）再投放（3.4b）'
  if (code === 'arrivalRailEntryNoRail') return '这一条的入场格不含铁路（13.6b）'
  if (code === 'arrivalRailEntryNotEntryHex') return '这一条的落点不是入场格（13.6b）'
  if (code === 'arrivalRailNoDetrainable') return '这一条没有可铁路抵达的卸货格（13.3c / 13.3e-2）'
  if (code === 'arrivalRailCapacity') {
    const [, need = '0', left = '0'] = reason.split(':')
    return `本回合铁路运力不足：需 ${need} 点、余 ${left} 点（13.3b）`
  }
  if (code === 'arrivalRailMultiCopy') return '这一条是多枚/编成条目，按逐枚普通投放（13.6）'
  if (code === 'arrivalRailNotGroundUnit') return '这一条不是地面单位，不能走铁路运输（13.6b）'
  if (code === 'arrivalRailNoPlacement') return '这一条的落点还没定（13.6）'
  if (code === 'arrivalRailNoRecord') return '单位库里找不到对应算子，请先指定型号（13.6）'
  if (code === 'arrivalRailAlreadyPlaced') return '这一条已经投放完毕（13.6）'
  if (code === 'arrivalRailNotPhase') return '当前不在增援到达环节（13.6）'
  if (code.startsWith('arrivalRail')) return '这一条现在不能走铁路运输'
  if (code === 'arrivalHandNotEmpty') return '手牌还没放完：要结束本段请先确认放弃上场'
  // 专规 2.1/3.1 的余额拆分（合计≠余额 / 每处 <1 / 同格重复）：一句可照着改的话
  if (code.startsWith('edge') || code.startsWith('duplicateEdgeSource'))
    return '图边余额拆分不合法：合计须等于余额、每处 ≥1、同一格不得重复——请改数量或清空「余额拆分」'
  return '这一枚现在放不下，换一条或换一处入场格试试'
}

function pickArrival(index: number): void {
  handError.value = ''
  const card = arrivalCardOf(index)
  if (card === null) return
  if (card.noCandidates) {
    handError.value = card.detail
    return
  }
  activeArrivalIndex.value = index
  // 专规 1.4a：图上没有基地格但盒可用 ⇒ 停在手牌上，由「图外空军盒」按钮投放
  if ((workbench.arrivalCandidates[index]?.length ?? 0) === 0) return
  const picked = arrivalRecordIdOf(index)
  if (!workbench.beginArrivalPlacePickNow(index, picked === '' ? undefined : picked)) {
    activeArrivalIndex.value = null
    handError.value = card.detail
  }
}

/** 专规 1.4a / 13.6（U25）：把选中的飞机条目直接投放到图外空军盒 */
function placeArrivalInBox(index: number): void {
  handError.value = ''
  if (!workbench.placeArrivalInAirBoxNow(index)) return
  activeArrivalIndex.value = null
}

function withdrawArrival(index: number): void {
  handError.value = ''
  if (!workbench.withdrawArrivalNow(index)) handError.value = '这一枚当前不能回手'
}

/**
 * 13.6b / 裁定 3：增援铁路运输
 *
 * 只在该条目的解算入场格「含铁路」时出现（不可用项不出现）；点它 → 高亮 13.3c 可达卸货格 →
 * 点目的地进确认窗（确认才扣运力、落子；撤回不动运力）。
 */
function beginArrivalRail(index: number): void {
  handError.value = ''
  if (!workbench.beginArrivalRailPickNow(index)) {
    // 具体缺哪一条由 store 给（入场格不含铁路 / 没有可达卸货格 / 运力不足各说各的）
    handError.value = arrivalErrorText(workbench.reinforcementError?.reason ?? '')
  }
}

/**
 * 第一段·结束本段（v7.1 §2.2）
 *
 * 到达块不再"放完自动关窗"；由本按钮收束整段。
 * 手牌非空 ⇒ 先问一次是否放弃上场（放弃＝未放上场的增援作废、不结转）。
 */
const arrivalFinishConfirm = ref(false)
const arrivalFinishError = ref('')

function finishArrivalSegment(): void {
  handError.value = ''
  arrivalFinishError.value = ''
  if (workbench.arrivalHandPending) {
    arrivalFinishConfirm.value = true
    return
  }
  if (!workbench.endArrivalSegmentNow(false)) {
    arrivalFinishError.value = workbench.arrivalRemovalsPending
      ? '先执行 1.6a 强制移除，再结束本段'
      : '当前不在到达段，无法结束本段'
  }
}

function confirmAbandonArrival(): void {
  handError.value = ''
  arrivalFinishError.value = ''
  if (workbench.endArrivalSegmentNow(true)) {
    arrivalFinishConfirm.value = false
    return
  }
  arrivalFinishError.value = workbench.arrivalRemovalsPending
    ? '先执行 1.6a 强制移除，再结束本段'
    : '当前不在到达段，无法结束本段'
}

/**
 * 第二段·结束本段（v7.1 §1.5 / §3.3）
 * 与第一段同一口径：段内唯一出口；手牌非空先问一次是否放弃上场。
 * 拒绝原因来自 store（未掷骰 / 专规 1.6c 未掷 / 撤离待选 / 方面军预备队未领）。 */

const rollFinishConfirm = ref(false)
const rollFinishError = ref('')

function rollErrorText(): string {
  const reason = workbench.reinforcementError?.reason ?? '',
    code = reason.split(':')[0] ?? reason
  if (reason === 'rollNotMade') return '先掷可变增援（1.6b），再结束第二段'
  if (reason === 'specialReplNotRolled') return '1.6c 特殊补员还没掷：这是每回合必掷的表'
  if (reason === 'specialReplSecondPending')
    return '1.6c 第二项还没挑定：点阵列里那格虚线，再点一枚候选返场'
  if (reason === 'variableExitSelectionPending') return '3.3c 撤离还有待选算子，先选定再结束'
  if (reason === 'frontalReservesPending') return '2.3c 方面军预备队必须当即领取'
  if (reason === 'rollHandNotEmpty') return '手牌还没放完：要结束本段请先确认放弃上场'
  // 到货 SP 落账计划被拒（免费铁运 专规 2.1/ 专规 3.1）：点名缺的是城市格、图边源格（补给站）还是归属
  if (code === 'notDetrainableCityHex')
    return '这一格不是可卸货城市格（13.3c）：请改点有铁路连通的城市格，或把余额落到图边补给源格'
  if (code === 'notEdgeSupplySource' || code === 'edgeHexRequiredForRemainder')
    return '到货 SP 的余额只能落到图边补给源格（补给站）：请先点一处高亮的图边源格'
  if (code === 'freeRailExceedsArrivalSp')
    return '勾选的城市格多于到货 SP：每格 1 SP，不能超过总点数'
  if (code === 'duplicateFreeRailHex') return '同一格只能落 1 SP'
  if (code === 'badArrivalSp') return '到货 SP 点数不合法'
  if (reason === 'supplyArrivalRejected')
    return '到货 SP 还没落完：先按 3.4b 给 Guderian / Hoth 选归属并均分，再结束'
  if (code.startsWith('edge')) return arrivalErrorText(reason)
  return '当前不能结束第二段'
}

function finishRollSegment(): void {
  rollFinishError.value = ''
  if (workbench.rollHandPending) {
    rollFinishConfirm.value = true
    return
  }
  if (!workbench.endRollSegmentNow(false)) {
    rollFinishError.value = rollErrorText()
    return
  }
  // 第二段是一个窗（`reinforce:roll`）：收束后把同一个 id 记进已办，避免回看时重复出现
  workbench.acknowledgeReinforcementStepNow('reinforce:roll')
}

function confirmAbandonRoll(): void {
  rollFinishError.value = ''
  if (workbench.endRollSegmentNow(true)) {
    workbench.acknowledgeReinforcementStepNow('reinforce:roll')
    rollFinishConfirm.value = false
    return
  }
  rollFinishError.value = rollErrorText()
}

// 地图落点选择结束（投放成功或取消）⇒ 收掉手牌描边
watch(
  () => workbench.hexPickView,
  (view) => {
    if (view === null) activeArrivalIndex.value = null
  },
)
// 投放被拒 ⇒ 用一句话说明；成功投放则清掉上一条错误
watch(
  () => workbench.reinforcementError,
  (error) => {
    if (error !== null) handError.value = arrivalErrorText(error.reason)
  },
)
watch(
  () => workbench.arrivalPlaced,
  () => {
    handError.value = ''
  },
  { deep: true },
)
/**
 * 统一手牌的**可见条目**
 *
 * 专规 3.4b 尚未选德军归属的补给列车卡：不渲染、不置灰、不放原因文字；
 * 玩家在同一窗内选完 Guderian / Hoth 后自动出现。
 * 其余挡因（没有可落位格等）同样**不进阵列**，原因在阵列下方单独成行。计数仍用 `rollHandEntries`。
 */
const visibleRollHandEntries = computed(() =>
  workbench.rollHandEntries.filter((entry) => entry.blockedKind !== 'panzerGroup'),
)

/** 可投放的条目（挡因卡是状态，不是可点动作 —— 不可用项不出现） */
const placeableRollHandEntries = computed(() =>
  visibleRollHandEntries.value.filter((entry) => entry.blocked === null),
)

/**
 * 本次检定的**结果**（只写「拿到什么、去了哪」）
 *
 * 骰面、公式、表名与条款号只在结算日志与 `?` 里（用户口径：过程不上屏）。
 * 每一项都必须能对到落点：SP 进图外盒 / Pax·Eq 进手牌 / Ftr·Tac 供重建飞机 /
 * 专规 1.6c 的免费重建进手牌、无合格单位时明确写「作废」。
 */
const rollResultLines = computed<readonly string[]>(() => {
  const plan = workbench.lastVariableRepl
  if (plan === null) return []
  const lines: string[] = []
  // ① 专规 1.6b 补给表：按 专规 2.1 / 专规 3.1 走免费铁运落点（城市格每格 1 点，余额落图边补给源格）
  if (plan.sp > 0)
    lines.push(`补给表 +${String(plan.sp)} SP → 手牌（城市格每格 1 点，余额落图边补给源格）`)
  // ② 专规 1.6b 补员表：Pax / Eq 进手牌；Ftr / Tac 供飞机重建（13.5f）
  const ground = [
    plan.repl.pax > 0 ? `Pax ${String(plan.repl.pax)}` : '',
    plan.repl.eq > 0 ? `Eq ${String(plan.repl.eq)}` : '',
  ].filter((item) => item !== '')
  const air = [
    plan.repl.ftr > 0 ? `Ftr ${String(plan.repl.ftr)}` : '',
    plan.repl.tac > 0 ? `Tac ${String(plan.repl.tac)}` : '',
  ].filter((item) => item !== '')
  if (ground.length > 0) lines.push(`补员表 ${ground.join(' / ')} → 手牌（下方落位）`)
  if (air.length > 0) lines.push(`补员表 ${air.join(' / ')} → 重建飞机时用（13.5f，不可保存）`)
  if (ground.length === 0 && air.length === 0) lines.push('补员表：无')
  /*
   * ③ 专规 1.6c：只在**它自己掷过**之后列（独立一掷，不复用 专规 1.6b 的骰面）。
   *    逐项对账全部读 `specialReplLast`（专规 1.6c 自己的骰面）与
   *    `specialReplPending` / `specialReplPlacedThisSegment`，不另存判断。
   */
  if (
    workbench.hasSpecialReplDraw(workbench.activeSide, workbench.turn) ||
    workbench.specialReplSecondPending !== null
  ) {
    const draw = containers.specialReplLast
    const axis = workbench.activeSide === 'axis'
    const kind = axis ? 'Aufk / Krd 营' : 'Alarm 单位'
    if (draw === null) {
      // 教学局（用户 2026-11-19）：专规 1.6c 不掷，补员由 专规 1.6b 补员表发放
      lines.push(
        tutorialFixedReinforcement.value
          ? '1.6c 特殊补员：教学不掷（补员已由补员表发放）'
          : '1.6c 特殊补员：未掷 / 无结果',
      )
    } else if (draw.grant === 'pending') {
      // 骰面已出、第二项等玩家挑：此时什么都还没返场，不能提前报"已重建"
      lines.push(
        `1.6c 特殊补员：1 骰 ${String(draw.die ?? '?')} ⇒ ${kind}：点阵列里那格虚线，再点一枚候选返场`,
      )
    } else {
      // 苏方两档都带「随机师」；轴方两档都不带
      if (!axis) {
        lines.push(
          draw.divisionGranted
            ? '1.6c 特殊补员：免费重建 1 个步兵/民兵师（−1 step）→ 手牌'
            : '1.6c 特殊补员：免费重建 1 个步兵/民兵师 ⇒ 作废（死亡堆无合格师）',
        )
      }
      lines.push(
        draw.grant === 'supplyCache'
          ? '1.6c 特殊补员：Supply Cache ×1 → 已入账（1.7）'
          : draw.grant === 'unit'
            ? `1.6c 特殊补员：免费重建 1 个${kind} → 手牌`
            : `1.6c 特殊补员：免费重建 1 个${kind} ⇒ 作废（死亡堆无可用${kind}）`,
      )
    }
    // 返场单位的落位状态：手牌＝待落位，已放置的进本段登记（撤回会退回手牌）
    const pending = workbench.specialReplPending.length
    const placed = workbench.specialReplPlacedThisSegment.length
    if (pending + placed > 0) {
      lines.push(
        pending === 0
          ? `1.6c 返场：已落位 ${String(placed)} 枚`
          : placed === 0
            ? '1.6c 返场：待落位（点下方手牌落位）'
            : `1.6c 返场：已落位 ${String(placed)} 枚 / 待落位 ${String(pending)} 枚（下方手牌）`,
      )
    }
  }
  // ④ 专规 3.6 随机事件：补给列车进手牌；机型结果自动转非激活
  const event = plan.randomEvent
  if (event !== null) {
    lines.push(
      event.kind === 'supplyTrain'
        ? `随机事件 Supply Train ⇒ +${String(event.sp ?? 0)} SP → 手牌（任一可卸货铁路格）`
        : `随机事件：${event.aircraftType ?? '飞机'}全部转非激活`,
    )
  }
  // ⑤ 专规 3.3c 可变撤离（轴方 19 Aug 起）
  if (plan.variableExit !== null && plan.variableExit !== undefined) {
    lines.push(`3.3c 可变撤离：${plan.variableExit.description}`)
  }
  return lines
})

/**
 * B17a-1：**只渲染哪一段**（默认全渲染，引擎验证页照旧）
 *
 * 与 B15d/B15e 的分段同一套做法，理由也一样（方案 §10①「右侧栏只读」）：
 * 本面板里混着两类东西——
 *   · **只读信息**（`info`）：当日到达卡的条目与落点、专规 1.6a 移除清单、专规 2.1a 关闭、
 *     可变增援/补员/重建/合并的**结果摘要**、补员账本当前值、死亡堆计数、专规 3.3c 窗口、
 *     方面军预备队当日批次、NKVD 提示、错误条 —— 这些是"随时想看一眼"的东西，留右栏；
 *   · **动作**（`actions`）：执行强制移除、逐条投放（含手改落点）、掷可变增援、清零不可保存、
 *     重建、创建/吸收拆分单位、合并、缓慢动员锁定、领取方面军预备队、补员账本订正 ——
 *     这些是"一次行动的收束"，按方案 §4.3 进**会话框**（由"当前环节是增援段某一步"触发）。
 */
const props = withDefaults(
  defineProps<{
    only?: 'info' | 'actions' | 'rebuild' | null
    /** 挂在 MapDock 会话框里：不画内层标题，窗头已给「增援阶段 · 子环节」 */
    embedded?: boolean
  }>(),
  {
    only: null,
    embedded: false,
  },
)

/** 已领后仍留在同窗的两次免费重建标签（候选点选走死亡堆流程，不在这里展开） */
const frontalFreeRebuilds = computed<readonly string[]>(
  () => workbench.frontalReservesToday?.freeRebuilds ?? [],
)

/**
 * 本次检定可点的点数（v32 定稿：SP / PAX / EQ 各占一个 40×40 方盒）
 *
 * 与 `rollResultLines` 同源，不另算一遍：0 点不占位；每格带上对应手牌 id，
 * 点格子即等同点同名手牌条目（SP 额外一格来自 3.6 补给列车）。
 */
const rollTotals = computed<readonly { label: string; value: number; handId: string | null }[]>(
  () => {
    const plan = workbench.lastVariableRepl
    if (plan === null) return []
    const eventSp = plan.randomEvent?.kind === 'supplyTrain' ? (plan.randomEvent.sp ?? 0) : 0
    return [
      { label: 'SP', value: plan.sp, handId: 'sp:arrival' },
      ...(eventSp > 0 ? [{ label: 'SP', value: eventSp, handId: 'sp:train' }] : []),
      { label: 'PAX', value: plan.repl.pax, handId: 'repl:pax' },
      { label: 'EQ', value: plan.repl.eq, handId: 'repl:eq' },
      { label: 'FTR', value: plan.repl.ftr, handId: null },
      { label: 'TAC', value: plan.repl.tac, handId: null },
    ].filter((item) => item.value > 0)
  },
)

/** v32 手牌阵列：SP 已由状态格承担，不再重复画一张 SP 卡 */
const rollGridCards = computed(() =>
  placeableRollHandEntries.value.filter((entry) => !entry.id.startsWith('sp:')),
)

/** 本回合这批方面军预备队是否已领（领后仍在同一窗续接，不再另开一块） */
const frontalClaimedToday = computed<boolean>(() => {
  const today = workbench.frontalReservesToday
  return today !== null && workbench.frontalReservesClaimed.includes(today.date)
})

/**
 * v32 状态格：只留 SP / PAX / EQ；Ftr / Tac 只以算子卡出现（定稿不摆点数格）
 *
 * 方面军预备队的 2 SP 是**并入到货池的独立来源**：p38 把它与补给表的 SP 7
 * 并列成第二枚 SP 状态格（合计 9 才是本窗可落的点数），不并进第一枚。
 */
const rollGridTotals = computed(() => {
  const stats = rollTotals.value.filter((stat) => stat.label !== 'FTR' && stat.label !== 'TAC')
  const sp = stats.filter((stat) => stat.label === 'SP')
  const rest = stats.filter((stat) => stat.label !== 'SP')
  const frontal = workbench.frontalReservesToday
  const frontalSp =
    frontalClaimedToday.value && frontal !== null && frontal.sp > 0
      ? [{ label: 'SP', value: frontal.sp, handId: null }]
      : []
  return [...sp, ...frontalSp, ...rest]
})

/**
 * v32 随机判定行：一条消息一行，只排「表名 + 结果」，不铺去向与条款号。
 *
 * 与 `rollResultLines` 同源（同一份 `lastVariableRepl` / `specialReplLast`），只是把
 * 长句压成 `补给表 SP 5`、`补员表 Pax 2 · Eq 1` 这类词条，供窗内单行换行排列。
 */
const rollHeadline = computed<readonly { label: string; value: string }[]>(() => {
  const plan = workbench.lastVariableRepl
  if (plan === null) return []
  const result: { label: string; value: string }[] = [
    { label: '补给表', value: `SP ${String(plan.sp)}` },
  ]
  const ground = [
    plan.repl.pax > 0 ? `Pax ${String(plan.repl.pax)}` : '',
    plan.repl.eq > 0 ? `Eq ${String(plan.repl.eq)}` : '',
  ].filter((item) => item !== '')
  const air = [
    plan.repl.ftr > 0 ? `Ftr ${String(plan.repl.ftr)}` : '',
    plan.repl.tac > 0 ? `Tac ${String(plan.repl.tac)}` : '',
  ].filter((item) => item !== '')
  const repl = [...ground, ...air]
  result.push({ label: '补员表', value: repl.length === 0 ? '无' : repl.join(' · ') })

  if (
    workbench.hasSpecialReplDraw(workbench.activeSide, workbench.turn) ||
    workbench.specialReplSecondPending !== null
  ) {
    const draw = containers.specialReplLast
    const axis = workbench.activeSide === 'axis'
    let value = '未掷'
    if (draw !== null && draw.grant === 'pending') {
      // 骰面已出、第二项等玩家挑：只报"待挑"，不提前报结果
      value = axis ? '选 1 营（待挑）' : '师 −1 · 待挑'
    } else if (draw !== null) {
      if (axis) {
        value =
          draw.grant === 'supplyCache'
            ? 'Supply Cache ×1'
            : draw.grant === 'unit'
              ? '选 1 营'
              : '作废'
      } else {
        value =
          draw.grant === 'supplyCache'
            ? '师 −1 · 缓存'
            : draw.grant === 'unit'
              ? '师 −1 · Alarm'
              : '师 −1 · 作废'
      }
    } else if (tutorialFixedReinforcement.value) {
      value = '教学不掷'
    }
    result.push({ label: '特殊补员', value })
  }

  const event = plan.randomEvent
  if (event !== null) {
    result.push({
      label: '随机事件',
      value:
        event.kind === 'supplyTrain'
          ? `补给列车 SP +${String(event.sp ?? 0)}`
          : `${event.aircraftType ?? '飞机'} 非激活`,
    })
  }
  if (plan.variableExit !== null && plan.variableExit !== undefined) {
    result.push({ label: '可变撤离', value: plan.variableExit.description })
  }
  return result
})

/**
 * 本实例是否要画"动作"那一段
 *
 * ★ B34：**重建与拆分合并已从这一段移到 `rebuild` 段**（用户口径 #13：
 *   增援段按子环节分成「可下增援单位」与「重建与整编」两个窗口，
 *   后者是 13.5 / 20.0 / 13.9 的动作）。
 */
const showsActions = computed(() => props.only === null || props.only === 'actions')
/** 本实例是否要画"重建与整编"那一段（B34：增援段的第二个窗口） */
const showsRebuild = computed(() => props.only === null || props.only === 'rebuild')
/** v32 sheet 的唯一出口统一是「完成」，抽屉/工坊的完整页仍用「结束本段」 */
const finishLabel = computed<string>(() => (props.embedded ? '完成' : '结束本段'))
/** 点状态格＝点同名手牌条目（SP 5 / SP 2 分别对应到货与补给列车） */
function beginTotalPlacement(handId: string | null): void {
  if (handId === null) return
  workbench.beginRollHandEntryNow(handId)
}
</script>

<template>
  <BasePanel :class="{ 'panel--embedded': embedded }">
    <template v-if="!embedded" #header>
      <h3 class="head-title">
        增援与编制
        <RuleTip rule="13.5">到达投放</RuleTip>
        <RuleTip rule="13.6">重建</RuleTip>
        <RuleTip rule="13.9">合并</RuleTip>
        <RuleTip rule="20.0">拆分</RuleTip>
      </h3>
    </template>

    <!--
      窗内只留状态签与当前子环节；「只铺本环节要做的区块」这句说明不再上屏
      （用户口径：窗内不留说明段落）。
    -->
    <p
      v-if="!embedded && workbench.phase === 'reinforcement'"
      class="repl-driver num"
      data-testid="repl-driver"
    >
      <BaseTag :kind="workbench.segmentDriver === 'automatic' ? 'neutral' : 'info'">
        {{ workbench.segmentDriver === 'automatic' ? '自动结算' : '人工操作' }}
      </BaseTag>
      {{ workbench.segmentStep?.label ?? '—' }}
    </p>

    <!--
      第二段（v7.1）：**掷骰与落位一个窗**（用户 2026-11-15）

      掷骰全部是自动的：点一次「掷骰检定」，1.6c / 3.6 / 3.3c / 1.6b 一次掷完；
      结果（SP / 补员点数与来源）与可落位单位同屏，落完由「结束本段」收束。
      修前随机事件 / 补员表 / 手牌 / 结束本段各占一个窗，玩家点了检定还要再点两次
      「本步完成 / 跳过」才看得到可放的算子。
    -->
    <SessionStep v-if="showsActions" item="reinforce:roll" :bare="embedded" data-testid="roll-step">
      <div v-if="replCheckVisible" class="repl-foot" data-testid="roll-check-row">
        <BaseButton variant="primary" size="sm" @click="runReplCheck">掷骰检定</BaseButton>
      </div>
      <template v-if="workbench.variableReplRolled">
        <template v-if="!embedded">
          <div v-if="rollTotals.length > 0" class="repl-stats" data-testid="roll-totals">
            <span v-for="stat in rollTotals" :key="stat.label" class="repl-stat">
              <i>{{ stat.label }}</i>
              <b>{{ stat.value }}</b>
            </span>
          </div>
          <!-- 只列「拿到什么、去了哪」：骰面 / 表名 / 条款号不上屏（收进 ?） -->
          <ul v-if="rollResultLines.length > 0" class="num repl-result" data-testid="roll-results">
            <li v-for="line in rollResultLines" :key="line">{{ line }}</li>
          </ul>
        </template>
        <template v-else>
          <!-- v32 定稿：顶上一条「随机判定」消息行（表名 + 结果），不铺去向与说明 -->
          <div
            v-if="rollHeadline.length > 0"
            class="repl-msg"
            :class="{ 'repl-msg--stacked': frontalClaimedToday }"
            data-testid="roll-results"
          >
            <span class="repl-msg__h">随机判定</span>
            <span v-for="token in rollHeadline" :key="token.label" class="mv">
              <em>{{ token.label }}</em
              >{{ token.value }}
            </span>
          </div>
          <!-- 领后仍在同一窗续接：p38 的第三行，不另开方面军预备队块 -->
          <div
            v-if="frontalClaimedToday"
            class="repl-msg repl-msg--front"
            data-testid="roll-frontal-msg"
          >
            <span class="repl-msg__h">方面军预备队到达</span>
            <span class="mv"><em>SP</em>{{ workbench.frontalReservesToday?.sp }}</span>
            <span class="mv"><em>编制</em>{{ frontalConvertPair }}</span>
          </div>
          <!-- 40×40 方盒阵列：状态格（SP/PAX/EQ）在前，算子图接后；点状态格＝点同名手牌 -->
          <template v-if="workbench.variableReplRolled">
            <div
              v-if="
                rollGridTotals.length > 0 ||
                rollGridCards.length > 0 ||
                workbench.specialReplSecondPending !== null
              "
              class="repl-pk"
              data-testid="roll-hand-cards"
            >
              <component
                :is="workbench.rollPlacementOpen ? 'button' : 'span'"
                v-for="(stat, at) in rollGridTotals"
                :key="`${stat.label}-${at}`"
                class="repl-pk__c repl-pk__sp"
                :class="{
                  'repl-pk__c--read': stat.handId === null || !workbench.rollPlacementOpen,
                }"
                :title="`${stat.label} ${stat.value}`"
                @click="beginTotalPlacement(stat.handId)"
              >
                <span>{{ stat.label }}</span>
                <b>{{ stat.value }}</b>
              </component>
              <component
                :is="workbench.rollPlacementOpen ? 'button' : 'span'"
                v-for="entry in rollGridCards"
                :key="entry.id"
                class="repl-pk__c"
                :class="{ 'repl-pk__c--read': !workbench.rollPlacementOpen }"
                :title="`${entry.label}：${entry.detail}`"
                data-testid="roll-hand-card"
                @click="workbench.beginRollHandEntryNow(entry.id)"
              >
                <img
                  v-if="rollHandImage(entry) !== null"
                  :src="rollHandImage(entry) ?? undefined"
                  alt=""
                  class="arrival-hand__img"
                />
                <span v-else class="arrival-hand__fallback" :title="entry.label">{{
                  entry.short
                }}</span>
                <span
                  v-if="entry.count > 1"
                  class="arrival-hand__badge num"
                  data-testid="roll-hand-badge"
                >
                  {{ entry.count }}
                </span>
              </component>
              <component
                :is="workbench.rollPlacementOpen && card.withdraw !== undefined ? 'button' : 'span'"
                v-for="card in placedRollCards"
                :key="card.key"
                class="repl-pk__c repl-pk__c--placed"
                :title="card.withdraw === undefined ? card.raw : `${card.raw}：点一下收回`"
                data-testid="roll-hand-placed"
                @click="card.withdraw?.()"
              >
                <img
                  v-if="card.image !== null"
                  :src="card.image"
                  alt=""
                  class="arrival-hand__img"
                />
                <span v-else class="arrival-hand__fallback">{{ card.short }}</span>
              </component>
              <span
                v-for="(label, at) in frontalClaimedToday ? frontalFreeRebuilds : []"
                :key="`${label}-${at}`"
                class="repl-pk__c repl-pk__c--read repl-pk__free"
                :title="`免费重建：${label}`"
              >
                <span>{{ label === 'HQ or artillery' ? 'HQ/炮' : label }}</span>
              </span>
              <!-- 专规 1.6c 第二项：阵列里的虚线格；点它才展开死亡堆候选，点候选即返场（骰子只判类别） -->
              <SecondReplPick />
            </div>
          </template>
        </template>
        <!-- 3.3c：目标编队盘面与死亡堆都无算子 ⇒ 玩家挑一枚同印值算子移出游戏（1.6a） -->
        <div v-if="workbench.variableExitSelectionOpen" class="row">
          <CounterPicker
            title="3.3c 撤离替补"
            :items="workbench.variableExitPickItems"
            :size="32"
            @pick="workbench.confirmVariableExitSubstitute"
            @hover="workbench.setVariableExitHover"
          />
        </div>
        <!-- 1.6c：第二项「any one Alarm / Aufk·Krd」⇒ 玩家从死亡堆候选里挑一枚（骰子只判类别）
             会话窗（embedded）里它就是阵列里那格虚线，不另起一条；完整面板（右栏 / 验证页）沿用这一条 -->
        <div
          v-if="!embedded && workbench.specialReplSecondPending !== null"
          class="row"
          data-testid="roll-special-repl-pick-panel"
        >
          <CounterPicker
            title="1.6c 死亡堆候选（挑 1 枚返场）"
            :items="containers.specialReplSecondPickItems"
            :size="32"
            @pick="containers.confirmSpecialReplSecondNow"
          />
        </div>
        <!--
          判定没走完（1.6c 未掷 / 3.3c 待选）⇒ 手牌与「结束本段」一律不出现：
          卡片有挡因就在下面单列一行，绝不能渲染成「点了没反应」的假入口。
        -->
        <template v-if="workbench.rollPlacementOpen">
          <!-- 3.4b：德军补给列车 SP 的归属（未选不落账；选完手牌里才出现该卡） -->
          <div
            v-if="
              workbench.panzerGroupRulesOn &&
              workbench.activeSide === 'axis' &&
              workbench.supplyTrainPending &&
              workbench.supplyTrainGroup === null
            "
            class="row"
            data-testid="roll-train-group"
          >
            <BaseButton
              variant="secondary"
              size="sm"
              @click="workbench.setSupplyTrainGroup('guderian')"
            >
              Guderian
            </BaseButton>
            <BaseButton
              variant="secondary"
              size="sm"
              @click="workbench.setSupplyTrainGroup('hoth')"
            >
              Hoth
            </BaseButton>
          </div>
          <!-- 统一手牌（非 sheet 态）：点一条 → 地图只剩该来源的合法格 → 点格落一枚 -->
          <div v-if="!embedded" class="arrival-hand" data-testid="roll-hand-cards">
            <button
              v-for="entry in placeableRollHandEntries"
              :key="entry.id"
              type="button"
              class="arrival-hand__card"
              :title="`${entry.label}：${entry.detail}`"
              data-testid="roll-hand-card"
              @click="workbench.beginRollHandEntryNow(entry.id)"
            >
              <img
                v-if="rollHandImage(entry) !== null"
                :src="rollHandImage(entry) ?? undefined"
                alt=""
                class="arrival-hand__img"
              />
              <span v-else class="arrival-hand__fallback" :title="entry.label">{{
                entry.short
              }}</span>
              <span
                v-if="entry.count > 1"
                class="arrival-hand__badge num"
                data-testid="roll-hand-badge"
              >
                {{ entry.count }}
              </span>
            </button>
          </div>
          <!-- 挡因是状态不是动作：不摆灰卡，原因单独成行 -->
          <p
            v-for="entry in visibleRollHandEntries.filter((item) => item.blocked !== null)"
            :key="`hand-blocked:${entry.id}`"
            class="warn num"
          >
            {{ entry.label }}：{{ entry.blocked }}
          </p>
          <!-- 3.4b：德军到货 SP 的逐格归属（未选不落账；归属在选择落点后给出） -->
          <div
            v-if="
              workbench.panzerGroupRulesOn &&
              workbench.activeSide === 'axis' &&
              workbench.arrivalSpGroupTargets.length > 0
            "
            class="row"
          >
            <span class="muted num">3.4b 德军 SP 归属（未选不落账）</span>
            <label
              v-for="target in workbench.arrivalSpGroupTargets"
              :key="target.hexText"
              class="field"
            >
              {{ target.hexText }} {{ target.sp }} SP
              <span v-if="target.fixed" class="muted">
                跟随既有：{{ target.group === 'guderian' ? 'Guderian' : 'Hoth' }}
              </span>
              <BaseButton
                v-else
                :variant="target.group === 'guderian' ? 'primary' : 'secondary'"
                size="sm"
                @click="onArrivalSpGroupChange(target.hexText, 'guderian')"
              >
                Guderian
              </BaseButton>
              <BaseButton
                v-if="!target.fixed"
                :variant="target.group === 'hoth' ? 'primary' : 'secondary'"
                size="sm"
                @click="onArrivalSpGroupChange(target.hexText, 'hoth')"
              >
                Hoth
              </BaseButton>
            </label>
          </div>
          <!--
            专规 2.1 / 3.1（用户 2026-12-05「增援的 SP 能同初设的一样分开放置」）：
            城市格恒 1 SP；图边源格按这一份落 —— 选面额后点源格，余额可继续分到别的源格。
            联机/对局里的会话窗（embedded）也要给这一排，否则面额只能在面板外定。
          -->
          <div
            v-if="workbench.supplyArrivalChunkChoices.length > 0"
            class="row"
            data-testid="roll-sp-chunk"
          >
            <span class="muted num">
              到货 SP 这一下放几 · 余 {{ workbench.supplyTableUnplaced }}
            </span>
            <BaseButton
              v-for="choice in workbench.supplyArrivalChunkChoices"
              :key="`sp-chunk:${choice}`"
              :variant="workbench.supplyArrivalChunk === choice ? 'primary' : 'secondary'"
              size="sm"
              @click="workbench.setSupplyArrivalChunk(choice)"
            >
              {{ choice === workbench.supplyTableUnplaced ? `其余 ${choice}` : choice }}
            </BaseButton>
          </div>
          <!-- 已落位的算子：右键收回（只在本段有效）；SP 落点是账本，仍在下一行点收回 -->
          <div v-if="!embedded && placedRollCards.length > 0" class="row">
            <span class="muted num">{{
              workbench.undoSealedReason === null ? '本段已落位（右键收回）' : '本段已落位'
            }}</span>
            <div class="arrival-hand" data-testid="roll-hand-placed-cards">
              <button
                v-for="card in placedRollCards"
                :key="card.key"
                v-long-press="() => card.withdraw?.()"
                type="button"
                class="arrival-hand__card arrival-hand__card--placed"
                :title="
                  card.withdraw === undefined ? card.raw : `${card.raw}：右键收回（只在本段有效）`
                "
                data-testid="roll-hand-placed"
                @contextmenu.prevent.stop="card.withdraw?.()"
              >
                <img
                  v-if="card.image !== null"
                  :src="card.image"
                  alt=""
                  class="arrival-hand__img"
                />
                <span v-else class="arrival-hand__fallback">{{ card.short }}</span>
                <span class="arrival-hand__undo">↩</span>
              </button>
            </div>
          </div>
          <div
            v-if="
              workbench.freeRailPicked.length > 0 ||
              workbench.freeRailEdgeHex !== null ||
              workbench.freeRailEdgeSplit.length > 0
            "
            class="row"
            data-testid="roll-hand-sp-placed"
          >
            <span class="muted num">本段已指定的 SP 落点（点一下收回）</span>
            <BaseButton
              v-for="hex in workbench.freeRailPicked"
              :key="`sp-picked:${hexLabel(hex)}`"
              variant="ghost"
              size="sm"
              @click="workbench.toggleFreeRailPick(hex)"
            >
              城市 {{ hexLabel(hex) }} 1 SP ↺
            </BaseButton>
            <BaseButton
              v-if="workbench.freeRailEdgeHex !== null"
              variant="ghost"
              size="sm"
              @click="workbench.pickFreeRailEdgeHex(null)"
            >
              图边 {{ hexLabel(workbench.freeRailEdgeHex) }}（余额）↺
            </BaseButton>
            <BaseButton
              v-for="item in workbench.freeRailEdgeSplit"
              :key="`sp-split:${hexLabel(item.hex)}`"
              variant="ghost"
              size="sm"
              @click="workbench.setFreeRailEdgeSplitSp(item.hex, 0)"
            >
              图边 {{ hexLabel(item.hex) }} {{ item.sp }} SP ↺
            </BaseButton>
          </div>
          <!-- 专规 2.1/3.1：余额允许拆成多处落到图边源格（单机/联机同一条路径） -->
          <SupplyEdgeSplitPanel v-if="!embedded" />
          <!-- 13.5：Ftr / Tac 不可保存 ⇒ 只有确实还有存量时才给这一处清零点 -->
          <div
            v-if="!embedded && workbench.replHoldings.ftr + workbench.replHoldings.tac > 0"
            class="row"
            data-testid="roll-clear-ftrtac"
          >
            <BaseButton variant="ghost" size="sm" @click="workbench.clearNonSavableReplNow()">
              清零不可保存的 Ftr / Tac
            </BaseButton>
          </div>
          <!-- 本段唯一出口：所有骰子判完、手牌清空（或确认放弃） -->
          <div v-if="!rollFinishConfirm" class="repl-foot" data-testid="roll-end-step">
            <span v-if="!embedded" class="repl-foot__meta num"
              >手牌 {{ workbench.rollHandPoints }} 点待放</span
            >
            <BaseButton variant="primary" size="sm" @click="finishRollSegment()">
              {{ finishLabel }}
            </BaseButton>
          </div>
          <div v-if="rollFinishConfirm" class="repl-foot" data-testid="roll-end-abandon">
            <span class="repl-foot__meta num">
              手牌还没放完：结束本段将把未落位的增援作废（不结转）。
            </span>
            <BaseButton variant="primary" size="sm" @click="confirmAbandonRoll()"
              >放弃上场</BaseButton
            >
            <BaseButton variant="ghost" size="sm" @click="rollFinishConfirm = false"
              >返回</BaseButton
            >
          </div>
          <p v-if="rollFinishError !== ''" class="warn" role="status">{{ rollFinishError }}</p>
        </template>
        <p v-else class="warn" data-testid="roll-hand-gate">
          {{ workbench.rollPlacementBlockedReason }}
        </p>
      </template>
      <!-- 说明与条款收进 ?：窗内只留当前决定 -->
    </SessionStep>

    <SessionStep v-if="showsActions" item="reinforce:arrival" :bare="embedded">
      <!-- ── 1.6a：强制移除先于放置（原文次序）────────────────────────── -->
      <div v-if="(plan?.removals.length ?? 0) > 0" class="row" data-testid="arrival-removals">
        <span class="num">强制移除（1.6a，先执行）</span>
        <ul class="arrival-removals__list">
          <li v-for="(removal, at) in plan?.removals ?? []" :key="`rm-${at}`" class="num">
            {{ removal.raw }}
          </li>
        </ul>
        <BaseButton
          v-if="workbench.arrivalRemovalsPending"
          variant="secondary"
          size="sm"
          data-testid="arrival-removals-apply"
          @click="workbench.applyArrivalRemovalsNow()"
        >
          执行移除
        </BaseButton>
        <BaseTag v-else kind="neutral" data-testid="arrival-removals-done">已执行</BaseTag>
      </div>
      <p v-if="workbench.arrivalRemovalsPending" class="muted" data-testid="arrival-removals-first">
        先执行 1.6a 强制移除，再放置到达算子。
      </p>

      <!-- ── 手牌式到达投放（13.6）：只列本回合算子图标；点算子 → 点图落位；已放可点回手 ── -->
      <div class="arrival-hand" data-testid="arrival-hand">
        <component
          :is="arrivalCardBlocked(card) ? 'div' : 'button'"
          v-for="card in arrivalHandCards"
          :key="`hand-${card.index}`"
          :type="arrivalCardBlocked(card) ? undefined : 'button'"
          class="arrival-hand__card"
          :class="{
            'arrival-hand__card--active': activeArrivalIndex === card.index,
            'arrival-hand__card--blocked': arrivalCardBlocked(card),
          }"
          :aria-disabled="arrivalCardBlocked(card) ? 'true' : undefined"
          :title="
            card.noCandidates
              ? `${card.raw}：${card.detail}`
              : card.airBoxAvailable
                ? `${card.raw}：点一下 → 地图入场格或图外空军盒（1.4a）`
                : `${card.raw}：点一下 → 地图高亮入场格 → 点格落位`
          "
          data-testid="arrival-hand-card"
          @click="onArrivalCardClick(card)"
        >
          <img v-if="card.image !== null" :src="card.image" alt="" class="arrival-hand__img" />
          <span v-else class="arrival-hand__fallback" :title="card.raw" :aria-label="card.raw"
            >?</span
          >
          <span v-if="card.aircraft" class="arrival-hand__badge arrival-hand__badge--air">✈</span>
          <span
            v-if="card.remaining > 1"
            class="arrival-hand__badge"
            :title="`本条还剩 ${card.remaining} 枚待投放（13.6）`"
            data-testid="arrival-hand-remaining"
            >×{{ card.remaining }}</span
          >
        </component>
        <button
          v-for="card in arrivalPlacedCards"
          :key="`placed-${card.index}`"
          type="button"
          class="arrival-hand__card arrival-hand__card--placed"
          :title="`${card.raw}：点一下回手（可撤销重放）`"
          data-testid="arrival-hand-placed"
          @click="withdrawArrival(card.index)"
        >
          <img v-if="card.image !== null" :src="card.image" alt="" class="arrival-hand__img" />
          <span v-else class="arrival-hand__fallback" :title="card.raw" :aria-label="card.raw"
            >?</span
          >
          <span class="arrival-hand__undo">↩</span>
        </button>
      </div>
      <p class="arrival-hand__meta num" data-testid="arrival-hand-meta">
        剩余
        <strong>{{ arrivalHandCards.reduce((sum, card) => sum + card.remaining, 0) }}</strong>
        枚<template v-if="arrivalPlacedCards.length > 0">
          · 已放 {{ arrivalPlacedCards.length }}</template
        >
      </p>
      <!-- 13.6b / 裁定 3：入场格含铁路时才出现；点目的地后进确认窗 -->
      <div
        v-if="activeArrivalIndex !== null && workbench.arrivalRailEligible(activeArrivalIndex)"
        class="row"
        data-testid="arrival-rail-entry"
      >
        <BaseButton variant="secondary" size="sm" @click="beginArrivalRail(activeArrivalIndex)">
          铁路运输 · 13.6b
        </BaseButton>
        <span class="muted">从含铁路的入场格出发，消耗本回合运力</span>
      </div>
      <!-- 专规 1.4a：盒按空军基地计，「任意友方空军基地」含盒（U25） -->
      <div
        v-if="activeArrivalIndex !== null && workbench.arrivalAirBoxAvailable(activeArrivalIndex)"
        class="row"
        data-testid="arrival-airbox-entry"
      >
        <BaseButton variant="secondary" size="sm" @click="placeArrivalInBox(activeArrivalIndex)">
          图外空军盒 · 1.4a
        </BaseButton>
      </div>
      <!-- 3.4b：非编队运输点带来的 SP 入场前必须选定集群 -->
      <div v-if="workbench.arrivalTransportSpNeedsGroup" class="row" data-testid="arrival-sp-group">
        <span class="num">运输点带来的 SP 归属（3.4b）：</span>
        <BaseButton
          :variant="workbench.transportSpGroupDraft === 'guderian' ? 'primary' : 'secondary'"
          size="sm"
          @click="workbench.setTransportSpGroupDraftNow('guderian')"
        >
          Guderian
        </BaseButton>
        <BaseButton
          :variant="workbench.transportSpGroupDraft === 'hoth' ? 'primary' : 'secondary'"
          size="sm"
          @click="workbench.setTransportSpGroupDraftNow('hoth')"
        >
          Hoth
        </BaseButton>
      </div>
      <p v-if="handError !== ''" class="warn" role="status" data-testid="arrival-hand-error">
        {{ handError }}
      </p>

      <!-- ── 第一段唯一出口：结束本段（收束整段，不再自动关窗）────────── -->
      <div
        v-if="!workbench.arrivalRemovalsPending || arrivalFinishConfirm"
        class="repl-foot"
        data-testid="arrival-finish-row"
      >
        <BaseButton
          v-if="!arrivalFinishConfirm && !workbench.arrivalRemovalsPending"
          variant="primary"
          size="sm"
          data-testid="arrival-finish"
          @click="finishArrivalSegment()"
        >
          {{ finishLabel }}
        </BaseButton>
        <template v-else-if="arrivalFinishConfirm">
          <span class="warn" data-testid="arrival-finish-abandon-hint">
            手牌还有 {{ arrivalHandCards.length }} 枚未上场：结束即视为放弃上场（作废、不结转）。
          </span>
          <BaseButton
            variant="primary"
            size="sm"
            data-testid="arrival-finish-abandon"
            @click="confirmAbandonArrival()"
          >
            放弃并结束
          </BaseButton>
          <BaseButton
            variant="secondary"
            size="sm"
            data-testid="arrival-finish-cancel"
            @click="arrivalFinishConfirm = false"
          >
            继续放置
          </BaseButton>
        </template>
      </div>
      <p v-if="arrivalFinishError !== ''" class="warn" data-testid="arrival-finish-error">
        {{ arrivalFinishError }}
      </p>

      <p v-if="plan !== null && plan.shutdowns.length > 0" class="warn">
        <BaseTag kind="danger">2.1a</BaseTag>
        当日生效的补给源关闭：{{ plan.shutdowns.join('、') }}
      </p>
      <!-- 说明、条款、原卡面、库中型号、卡面记账：一律收进 ? -->
      <details v-if="!embedded" class="arrival-hand__more" data-testid="arrival-hand-more">
        <summary title="到达卡原图、库中型号、卡面记账" aria-label="到达卡原图、库中型号、卡面记账">
          ?
        </summary>
        <figure v-if="ooaCard !== null" class="ooa">
          <a v-if="ooaReady" :href="ooaImageUrl ?? undefined" target="_blank" rel="noreferrer">
            <img class="ooa__img" :src="ooaImageUrl ?? ''" :alt="ooaCard.title" />
          </a>
          <span v-else class="ooa__img ooa__img--pending">正在读图…</span>
          <figcaption class="muted">
            {{ ooaCard.title
            }}<template v-if="ooaCard.note !== undefined">｜{{ ooaCard.note }}</template>
          </figcaption>
        </figure>
        <p v-for="item in arrivalManualEntries" :key="`manual-${item.index}`" class="num">
          <img
            v-if="arrivalImageUrl(item.index) !== null"
            :src="arrivalImageUrl(item.index) ?? undefined"
            alt=""
            class="arrival-thumb"
          />
          <BaseTag kind="neutral">{{ item.unit.kind }}</BaseTag>
          {{ item.unit.raw
          }}<template v-if="arrivalCopiesOf(item.unit) > 1"
            >｜{{ arrivalCopiesOf(item.unit) }} 枚</template
          >
          ｜按卡面记账
        </p>
        <p
          v-for="card in arrivalHandCards"
          v-show="card.formationMissing > 0"
          :key="`miss-${card.index}`"
          class="warn"
        >
          {{ card.raw }}：{{ card.formationMissing }} 枚未映射，请按卡面逐枚摆入
        </p>
        <div v-for="card in arrivalHandCards" :key="`pick-${card.index}`" class="row">
          <span class="num">{{ card.raw }}</span>
          <BaseButton
            variant="secondary"
            size="sm"
            :data-testid="`arrival-pick-open-${card.index}`"
            @click="recordPickerIndex = recordPickerIndex === card.index ? null : card.index"
          >
            {{ arrivalRecordLabel(card.index) }}
          </BaseButton>
        </div>
        <CounterPicker
          v-if="recordPickerIndex !== null"
          :items="arrivalPickerItems"
          hint="按兵种分段：点算子图指定这一条到达用哪一枚（不指定＝按印刷名自动匹配）"
          :size="32"
          :max-rows="3"
          @pick="pickArrivalRecord"
        />
      </details>
    </SessionStep>

    <!--
      第三段（重建 · 合并 · 整编）：**不再开大窗**（v7.1 §4.3）。
      重建＝死亡堆右键 / 盘面打残右键；整编＝盘面多选右键；本段只问「是否结束本段」。
      补员点是盘面资源：Pax / Eq 两栏各带一个「免费重建 N」**提示**（1.6c / 2.3c，不参与扣点）。
    -->
    <SessionStep
      v-if="showsRebuild"
      item="reinforce:endRebuild"
      :bare="embedded"
      data-testid="rebuild-end-step"
    >
      <p v-if="!embedded" class="muted">
        死亡堆 / 打残单位右键重建；同格多选右键整编。
        <RuleTip rule="13.5">重建</RuleTip>
      </p>
      <div v-if="!embedded" class="row">
        <span class="field">
          Pax <span class="num">{{ workbench.boardReplTotals.pax }}</span>
        </span>
        <span class="field">
          Eq <span class="num">{{ workbench.boardReplTotals.eq }}</span>
        </span>
        <!-- 用户 2026-11-30：同一句「免费重建」修前在 Pax / Eq 两栏各印一遍 ⇒ 合并成一枚 -->
        <BaseTag kind="info" data-testid="rebuild-free">
          免费重建 {{ workbench.rebuildFreeHint }}
        </BaseTag>
      </div>
      <!-- v32 定稿：只留一个键值 + 阵列；说明与条款不上屏 -->
      <p v-if="embedded" class="repl-kv num" data-testid="rebuild-candidates">
        可重建 <b>{{ workbench.rebuildCandidates.length }}</b>
      </p>
      <RebuildPileGrid v-if="embedded" />
      <p v-else class="num" data-testid="rebuild-candidates">
        可重建 / 可整编 {{ workbench.rebuildCandidates.length }} 个
        <span v-if="workbench.rebuildCandidates.length === 0" class="muted">
          （本回合没有可重建的单位，直接结束本段）
        </span>
      </p>
      <div class="repl-foot">
        <BaseButton
          variant="primary"
          size="sm"
          data-testid="rebuild-end"
          @click="workbench.endRebuildSegmentNow()"
        >
          {{ finishLabel }}
        </BaseButton>
      </div>
      <p v-if="!embedded && workbench.lastRebuild !== null" class="ok">
        <BaseTag kind="success">{{ workbench.lastRebuild.rule }}</BaseTag>
        {{ workbench.lastRebuild.detail }}
      </p>
      <p v-if="!embedded && workbench.lastConsolidation !== null" class="ok">
        <BaseTag kind="success">{{ workbench.lastConsolidation.rule }}</BaseTag>
        {{ workbench.lastConsolidation.detail }}
      </p>
      <p v-if="!embedded" class="num">
        死亡堆 {{ workbench.deadPile.length }} 个｜永久移除 {{ workbench.removedForever.length }} 个
      </p>
    </SessionStep>
    <SlowMobilizationStep
      v-if="showsActions && workbench.slowMobilizationVisible"
      :embedded="embedded"
    />

    <SessionStep
      v-if="showsActions && workbench.activeSide === 'soviet'"
      item="reinforce:frontalReserves"
      :bare="embedded"
    >
      <!-- v32 定稿：方面军预备队归入「当日援军」：一条消息行 + 同一套 40×40 阵列 + 单一窗脚 -->
      <template v-if="embedded">
        <p v-if="workbench.frontalReservesToday === null" class="muted repl-warn">
          本回合（{{ workbench.date }}）没有方面军预备队到货。
        </p>
        <template v-else>
          <div class="repl-msg" data-testid="frontal-msg">
            <span class="repl-msg__h">方面军预备队到达</span>
            <span class="mv"><em>SP</em>{{ workbench.frontalReservesToday.sp }}</span>
            <span class="mv"><em>编制</em>{{ frontalConvertPair }}</span>
          </div>
          <div class="repl-pk" data-testid="frontal-pk">
            <div class="repl-pk__c repl-pk__sp">
              <span>SP</span><b>{{ workbench.frontalReservesToday.sp }}</b>
            </div>
            <div
              v-if="frontalConversionImage !== null"
              class="repl-pk__c"
              :title="`编制转化：${workbench.frontalReservesToday.convertTo}`"
            >
              <img :src="frontalConversionImage" :alt="workbench.frontalReservesToday.convertTo" />
            </div>
            <div
              v-for="(label, at) in workbench.frontalReservesToday.freeRebuilds"
              :key="`${label}-${at}`"
              class="repl-pk__c repl-pk__c--read repl-pk__free"
              :title="`免费重建：${label}`"
            >
              <span>{{ label === 'HQ or artillery' ? 'HQ/炮' : label }}</span>
            </div>
          </div>
          <p v-if="workbench.frontalReservesError !== null" class="warn repl-warn">
            <BaseTag kind="danger">{{ workbench.frontalReservesError.rule }}</BaseTag>
            {{ workbench.frontalReservesError.reason }}
          </p>
          <div
            v-if="!workbench.frontalReservesClaimed.includes(workbench.frontalReservesToday.date)"
            class="repl-foot"
          >
            <BaseButton variant="primary" size="sm" @click="workbench.claimFrontalReservesNow()">
              领取并完成（2.3c）
            </BaseButton>
          </div>
        </template>
      </template>
      <template v-else>
        <!-- ── ⑥b 方面军预备队（专规 2.3c） ── -->
        <p v-if="workbench.frontalReservesToday === null" class="muted">
          本回合（{{ workbench.date }}）没有方面军预备队到货。
        </p>
        <template v-else>
          <p class="warn">
            <BaseTag kind="danger">专规 2.3c</BaseTag>
            本回合到货：{{ workbench.frontalReservesToday.date }} 批次 ——
            {{ workbench.frontalReservesToday.sp }} SP 与编制转化（{{
              workbench.frontalReservesToday.convertFrom
            }}
            → {{ workbench.frontalReservesToday.convertTo }}）＋ 免费重建
            {{ workbench.frontalReservesToday.freeRebuilds.join('、') }}
            <template
              v-if="workbench.frontalReservesClaimed.includes(workbench.frontalReservesToday.date)"
            >
              ✓ 已领取
            </template>
          </p>
          <div
            v-if="
              showsActions &&
              !workbench.frontalReservesClaimed.includes(workbench.frontalReservesToday.date)
            "
            class="repl-foot"
          >
            <BaseButton variant="primary" size="sm" @click="workbench.claimFrontalReservesNow()">
              领取方面军预备队（2.3c）
            </BaseButton>
          </div>
          <p v-if="workbench.lastFrontalReserves !== null" class="ok">
            <BaseTag kind="success">2.3c</BaseTag>
            {{ workbench.lastFrontalReserves.detail }}
          </p>
          <template v-if="workbench.lastFrontalReserves !== null">
            <p class="muted num">
              已落盘：{{ workbench.lastFrontalReserves.applied.join('、') || '（无）' }}
            </p>
            <p v-if="workbench.lastFrontalReserves.obligations.length > 0" class="warn">
              须手工处理（产物单位库缺相应算子，卡面原文如上）：
              {{ workbench.lastFrontalReserves.obligations.join('、') }}
            </p>
            <p
              v-for="item in workbench.lastFrontalReserves.freeRebuildCandidates"
              :key="item.label"
              class="num"
            >
              免费重建「{{ item.label }}」的死亡堆候选：{{
                item.candidates.join('、') || '（死亡堆内暂无）'
              }}
            </p>
          </template>
          <p v-if="workbench.frontalReservesError !== null" class="warn">
            <BaseTag kind="danger">{{ workbench.frontalReservesError.rule }}</BaseTag>
            {{ workbench.frontalReservesError.reason }}
          </p>
        </template>
      </template>
    </SessionStep>
    <!-- ── · NKVD 提示（专规 2.3b） ── -->
    <p v-if="workbench.combatNkvdDefenders.length > 0" class="warn">
      <BaseTag kind="danger">专规 2.3b</BaseTag>
      守方堆叠内有 NKVD 边防团（{{
        workbench.combatNkvdDefenders.map((u) => u.name).join('、')
      }}）： 该堆叠的行动值单位必须由 NKVD
      担任，且守方全部选项都须吃成军力损失（含本可因攻方撤退而抵消的选项）； 9.10c
      的「忽略选项」权利不适用。
    </p>

    <p v-if="genericReinforcementError !== null" class="warn">
      <BaseTag kind="danger">{{ genericReinforcementError.rule }}</BaseTag>
      {{ arrivalErrorText(genericReinforcementError.reason) }}
    </p>
  </BasePanel>
</template>

<style scoped src="./ReinforcementPanel.css"></style>
