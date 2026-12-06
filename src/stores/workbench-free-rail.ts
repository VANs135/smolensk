/**
 * workbench-free-rail.ts —— 到货 SP 的落点（专规 2.1 / 3.1 免费铁运 + 3.6 补给列车落点）
 *
 * 2026-11-30 从 facade 搬出（解构：`freeRailCityHexes` / `freeRailCityCandidates` /
 * `freeRailPicked` / `freeRailEdgeHex` / `freeRailPlan` / `freeRailError` /
 * `toggleFreeRailPick` / `pickFreeRailEdgeHex` / `beginFreeRailEdgeHexPickNow`，
 * **函数体零改写**），同时新增**余额拆分**：图边补给源格上的余量可拆成多处
 * （`freeRailEdgeSplit`，用户 2026-11-30：掷骰得到的 SP 要能拆分放置）。
 *
 * 端口 5 项：`cargoDetrainableHexes`（运行期 13.3c 判据，唯一实现）、
 * `openSupplySourceHexes`（2.1a 关停后的本方程）、`supplyArrivalSp`（facade 的 ref，掷骰后填）、
 * `beginHexPick`（facade 的 `function` ⇒ 提升，按值传安全）、`hexLabelOf`。
 */
import { computed, ref } from 'vue'
import type { ComputedRef, Ref } from 'vue'

import type { HexRef } from '@/data'
import { mapLayers } from '@/data'
import { planFreeRailArrivals } from '@/engine/rules'
import type { FreeRailCandidate, FreeRailPlan } from '@/engine/rules'
import { hexLabel, type PendingHexPick } from './workbench-model'

/** 到货 SP 落点域的端口（4 项，2026-11-30 实测；面额档放在 facade，见 `supplyArrivalChunkChoices`）。 */
export interface FreeRailDeps {
  /** 运行期 13.3c 的可卸货格（含货物版，U17 不接延补队） */
  cargoDetrainableHexes: ComputedRef<HexRef[]>
  /** 本剧本本方**当日仍开放**的图边补给源格（专规 2.1a） */
  openSupplySourceHexes: ComputedRef<HexRef[]>
  /** 当日到货 SP（补给表掷出后自动填；裁判也可手改） */
  supplyArrivalSp: Ref<number>
  /** 地图点格拾取（facade 的 `function beginHexPick`） */
  beginHexPick: (pick: PendingHexPick) => void
}

/** 余额拆分的一处：图边补给源格 + 该处 SP（每处 ≥ 1） */
export interface FreeRailEdgeSplit {
  hex: HexRef
  sp: number
}

export function createFreeRailDomain(deps: FreeRailDeps) {
  const { cargoDetrainableHexes, openSupplySourceHexes, supplyArrivalSp, beginHexPick } = deps
  const hexKey = hexLabel

  /**
   * 可卸载**城市**格的**静态**清单（专规 2.1/3.1 的免费铁运只适用城市格）
   *
   * 判据取两样静态事实（都与 13.3c 的第一条同源）：
   *   ① `map-layers.json` 的 `city.level` ∈ {Minor City, Major City}（**村庄不在内** —— 原文写的是
   *      "每个**可卸载城市格**"，村庄虽也是 13.3c 可卸货格，但不吃免费铁运）；
   *   ② 该格**格内有铁路**（13.3c 首句就是 "A **railroad hex** is detrainable…"）——
   *      斯摩棱斯克 34.17 是城市但格内无铁路，故按原文不是可卸货格。
   * 与工程库 `detrainable_hexes.json → free_rail_cap_city=true` 的 9 格逐格一致（用例钉住）。
   *
   * ★ 这只是**静态**筛选；真正能不能放，还要过运行期的 13.3c（受控 / 免 EZOC 铁路路径回补给源）
   *   —— 见下面的 `freeRailCityCandidates`，判据只有 `rail-supply` 那一处，不另立。
   */
  const freeRailCityHexes = computed<FreeRailCandidate[]>(() => {
    const railKeys = new Set<string>()
    for (const edge of mapLayers.edges) {
      if (edge.rail !== true) continue
      railKeys.add(`${edge.a.col}.${edge.a.row}`)
      railKeys.add(`${edge.b.col}.${edge.b.row}`)
    }
    return mapLayers.hexes
      .filter(
        (hex) =>
          hex.city !== undefined &&
          /City/.test(hex.city.level ?? '') &&
          railKeys.has(`${hex.col}.${hex.row}`),
      )
      .map((hex) => ({ hex: { col: hex.col, row: hex.row }, name: hex.city?.name ?? '' }))
  })

  /** 运行期的免费铁运候选＝静态城市格 ∩ 13.3c 可卸货格（U17：不接延补队，用 cargo 版） */
  const freeRailCityCandidates = computed<FreeRailCandidate[]>(() => {
    const detrainable = new Set(cargoDetrainableHexes.value.map((hex) => hexKey(hex)))
    return freeRailCityHexes.value.filter((item) => detrainable.has(hexKey(item.hex)))
  })

  /** 玩家勾选的免费铁运格（每格 1 SP；换段/落账后清空） */
  const freeRailPicked = ref<HexRef[]>([])
  /** 余额的**主落点**：图边补给源格（缺省取本剧本本方源清单的第一格；余量默认全落这里） */
  const freeRailEdgeHex = ref<HexRef | null>(null)
  /**
   * 余额**拆出**到其它图边补给源格的份额（每处 sp ≥ 1，不含主落点）
   *
   * 拆出后主落点自动只拿剩下的余量 ⇒ 合计恒等于余额（不会出现"分不完"的错配）。
   */
  const freeRailEdgeSplit = ref<FreeRailEdgeSplit[]>([])
  /** 落账的拒绝原因（rule + reason，与补给/重建同形状） */
  const freeRailError = ref<{ rule: string; reason: string } | null>(null)

  /** 拆出份合计（主落点拿剩下的余额） */
  const freeRailEdgeSplitSp = computed<number>(() =>
    freeRailEdgeSplit.value.reduce((sum, item) => sum + item.sp, 0),
  )

  /**
   * 缺省主落点（没点过「余额落点」时拿余量的那一格）
   *
   * 取**还没有被拆出份占用**的第一个开放源格 ⇒ 玩家先按份点到某一格时，
   * 余量自动让到下一格，不会与那一份同格相吞（用户 2026-12-05「分开放置」）。
   */
  const freeRailDefaultMainHex = computed<HexRef | null>(() => {
    if (freeRailEdgeHex.value !== null) return freeRailEdgeHex.value
    const used = new Set(freeRailEdgeSplit.value.map((item) => hexKey(item.hex)))
    const free = openSupplySourceHexes.value.find((hex) => !used.has(hexKey(hex)))
    return free ?? openSupplySourceHexes.value[0] ?? null
  })

  /**
   * 到货 SP 里**还没指定落点**的点数
   *
   * 指定了图边余额格 ⇒ 其余全部按 2.1 落到那一格，视为已指定；
   * 否则 ＝ 到货数 − 已勾选的城市格（每格 1 SP）− 已拆出的份额。
   */
  const supplyUnplaced = computed<number>(() => {
    const sp = Math.max(0, Math.trunc(supplyArrivalSp.value))
    if (sp === 0) return 0
    if (freeRailEdgeHex.value !== null) return 0
    return Math.max(0, sp - freeRailPicked.value.length - freeRailEdgeSplitSp.value)
  })

  /**
   * 专规 2.1 / 3.1（用户 2026-12-05「增援的 SP 能够同初设的一样分开放置」）：
   * 这一下落到**图边补给源格**要放几
   *
   * 原文城市格恒「每格 1 SP」，故面额只作用于图边余额；面额取本方 SP 算子印值
   * （与初设 `setup.spDenominations` 同源），再拼「其余」一档。
   * 缺省 1 ⇒ 每点一格落 1 枚；要整笔落完就点「其余」那一档。
   */
  const supplyArrivalChunk = ref(1)

  /** 设定这一下放几（钳到 [1, 未落点数]） */
  function setSupplyArrivalChunk(n: number): void {
    supplyArrivalChunk.value = Math.max(
      1,
      Math.min(Math.trunc(n), Math.max(1, supplyUnplaced.value)),
    )
  }

  /**
   * 专规 2.1/3.1：点一格落到货 SP
   *
   * 城市格恒 1 SP（原文每格 1）；图边补给源格按面额落：
   *   面额 ≥ 未落点数 ⇒ 整笔落这里（旧口径「其余全落这一格」，主落点拿余量）；
   *   否则只落这一份，余额继续留在默认主落点／可再点别的源格（走 `freeRailEdgeSplit`）。
   */
  function placeSupplyArrivalSpOneNow(hex: HexRef): boolean {
    if (supplyUnplaced.value <= 0) return false
    const city = freeRailCityCandidates.value.find(
      (item) => item.hex.col === hex.col && item.hex.row === hex.row,
    )
    if (city !== undefined) {
      if (freeRailPicked.value.some((item) => hexKey(item) === hexKey(hex))) return false
      toggleFreeRailPick(hex)
      return true
    }
    if (openSupplySourceHexes.value.some((item) => item.col === hex.col && item.row === hex.row)) {
      const chunk = Math.max(1, Math.min(supplyArrivalChunk.value, supplyUnplaced.value))
      if (chunk >= supplyUnplaced.value) pickFreeRailEdgeHex(hex)
      else addFreeRailEdgeSplitSp(hex, chunk)
      return true
    }
    return false
  }

  /**
   * 到货 SP 的待点格定义（用户 2026-12-06）
   *
   * 入口与「放完一份还连着放」共用同一份候选：城市格恒 1 SP（放过的从候选里去掉），
   * 图边补给源格没有每格上限，可以连着点同一格累加。`apply` 返回 true 后若还有余额，
   * 就再挂一次新的待点态（facade 的 `pickHexFor` 不会清掉它）。
   */
  function supplyArrivalPick(): PendingHexPick | null {
    const picked = new Set(freeRailPicked.value.map((item) => hexKey(item)))
    const candidates: HexRef[] = [
      ...freeRailCityCandidates.value
        .filter((item) => !picked.has(hexKey(item.hex)))
        .map((item) => ({ ...item.hex })),
      ...openSupplySourceHexes.value.map((item) => ({ ...item })),
    ]
    if (candidates.length === 0) return null
    return {
      label: '到货 SP 落点（城市格 1 SP；图边源格＝按这一份放）',
      rule: '专规 2.1 / 3.1',
      candidates,
      apply: (hex) => {
        if (!placeSupplyArrivalSpOneNow(hex)) return false
        // 点一下放一点：还有未落点数就继续等下一格（不必回手牌再点一次）
        if (supplyUnplaced.value <= 0) return true
        const next = supplyArrivalPick()
        if (next !== null) beginHexPick(next)
        return true
      },
    }
  }

  /** 到货 SP：开始点格落（false ⇒ 无可落格/无未落点数） */
  function beginSupplyArrivalSpPickNow(): boolean {
    if (supplyUnplaced.value <= 0) return false
    const pick = supplyArrivalPick()
    if (pick === null) return false
    beginHexPick(pick)
    return true
  }

  /** 免费铁运的落点计划（引擎判据；非法即 null，原因在 `freeRailError`） */
  const freeRailPlan = computed<FreeRailPlan | null>(() => {
    const sp = Math.max(0, Math.trunc(supplyArrivalSp.value))
    const remain = sp - freeRailPicked.value.length
    const main = freeRailDefaultMainHex.value
    const rest = remain - freeRailEdgeSplitSp.value
    const edgePlacements = [
      ...(main !== null && rest > 0 ? [{ hex: { ...main }, sp: rest }] : []),
      ...freeRailEdgeSplit.value.map((item) => ({ hex: { ...item.hex }, sp: item.sp })),
    ]
    const outcome = planFreeRailArrivals({
      sp,
      candidates: freeRailCityCandidates.value,
      detrainableHexes: cargoDetrainableHexes.value,
      picked: freeRailPicked.value,
      // 专规 2.1a：余额只能落**当日仍开放**的图边补给源格；原文是复数（可拆多处）
      edgePlacements,
      edgeSourceHexes: openSupplySourceHexes.value,
      // 3.6 补给列车已拆成独立环节（点铁路格直接落 2 SP），不再并入免费铁运落账
    })
    if (!outcome.ok) {
      freeRailError.value = { rule: outcome.rule, reason: outcome.reason }
      return null
    }
    freeRailError.value = null
    return outcome.data
  })

  /** 专规 2.1/3.1：勾选/取消一个免费铁运城市格（每格 1 SP） */
  function toggleFreeRailPick(hex: HexRef): void {
    const text = hexKey(hex)
    const found = freeRailPicked.value.some((item) => hexKey(item) === text)
    freeRailPicked.value = found
      ? freeRailPicked.value.filter((item) => hexKey(item) !== text)
      : [...freeRailPicked.value, { ...hex }]
  }

  /**
   * 专规 2.1/3.1：指定余额的主落点（图边补给源格；null ⇒ 回到缺省第一格）
   *
   * 主落点落到已拆出份的格 ⇒ 把那一份收掉：同一个格既作主落点又作拆出份时，
   * 「余额」与「拆出份」会互相吞（主落点拿的是余量，再拆一份进去等于没拆）。
   * 注意这不是引擎拒绝面：`planFreeRailArrivals` 对同格多条已按**同格累加**处理
   * （用户 2026-11-30），这里只是让账面对得上界面上那两行。
   */
  function pickFreeRailEdgeHex(hex: HexRef | null): void {
    if (hex !== null) {
      const text = hexKey(hex)
      freeRailEdgeSplit.value = freeRailEdgeSplit.value.filter((item) => hexKey(item.hex) !== text)
    }
    freeRailEdgeHex.value = hex === null ? null : { ...hex }
  }

  /**
   * 专规 2.1/3.1：把余额拆一份到某图边补给源格（sp ≤ 0 ⇒ 去掉这一份）
   *
   * `sp` 是这一格的**合计**（面板上的 ↺ 传 0 收回）；要"再点一次同一格"用
   * `addFreeRailEdgeSplitSp`（同格累加，用户 2026-11-30）。
   *
   * 写入端就卡住「拆出份合计 ≤ 余额」与「不得与主落点同格」：引擎那几条拒绝面是最后一道闸，
   * 不该让一次界面点击把整笔到货落账卡死。上限＝到货 SP − 城市格已占 − 其它拆出份；
   * 超出部分截到上限，预算为 0（余额已落完）时这一份不建。
   */
  function setFreeRailEdgeSplitSp(hex: HexRef, sp: number): void {
    const text = hexKey(hex)
    const keep = freeRailEdgeSplit.value.filter((item) => hexKey(item.hex) !== text)
    const want = Math.trunc(sp)
    /*
     * 只挡**显式指定**的主落点（`pickFreeRailEdgeHex` 那一步）；没点过时主落点是
     * `freeRailDefaultMainHex` 自动挑的空闲源格，会随这一份让开 ⇒ 这里不能拿它当冲突。
     */
    const main = freeRailEdgeHex.value
    if (want <= 0 || (main !== null && hexKey(main) === text)) {
      freeRailEdgeSplit.value = keep
      return
    }
    const budget =
      Math.trunc(supplyArrivalSp.value) -
      freeRailPicked.value.length -
      keep.reduce((sum, item) => sum + item.sp, 0)
    if (budget <= 0) {
      freeRailEdgeSplit.value = keep
      return
    }
    freeRailEdgeSplit.value = [...keep, { hex: { ...hex }, sp: Math.min(want, budget) }]
  }

  /**
   * 专规 2.1/3.1：**同一格再点一次 ⇒ 累加**（用户 2026-11-30）
   *
   * 原文对图边源格没有每格上限（只写「一个或多个源格」），「一格一条记录」是记账实现；
   * 落账端 `applySupplyArrivalsNow` 的 `byHex` 本来也按同格合并。
   */
  function addFreeRailEdgeSplitSp(hex: HexRef, sp: number): void {
    const text = hexKey(hex)
    const existing = freeRailEdgeSplit.value.find((item) => hexKey(item.hex) === text)
    setFreeRailEdgeSplitSp(hex, (existing?.sp ?? 0) + Math.trunc(sp))
  }

  /** 专规 2.1/3.1：清空所有拆出份（余额全部回到主落点） */
  function clearFreeRailEdgeSplit(): void {
    freeRailEdgeSplit.value = []
  }

  /** 专规 2.1/3.1：点地图选图边补给源格（候选＝当日本方仍开放的源格） */
  function beginFreeRailEdgeHexPickNow(): void {
    beginHexPick({
      label: '余额落点（图边补给源格）',
      rule: '专规 2.1 / 3.1',
      candidates: openSupplySourceHexes.value,
      apply: (hex) => {
        pickFreeRailEdgeHex(hex)
        return true
      },
    })
  }

  /** 还能拆出去多少 SP（到货 − 城市格 − 已拆出份） */
  function freeRailEdgeSplitBudget(): number {
    return (
      Math.trunc(supplyArrivalSp.value) - freeRailPicked.value.length - freeRailEdgeSplitSp.value
    )
  }

  /**
   * 这一份（sp 点）能落到哪些图边源格：预算够、且不是主落点
   *
   * 已拆出的格**仍可再点**（同一格累加，用户 2026-11-30），所以这里不再剔除它们；
   * 只有「主落点拿其余」那一格要排除（放进去等于没拆）。
   */
  function freeRailEdgeSplitPickable(sp: number): HexRef[] {
    if (sp <= 0 || freeRailEdgeSplitBudget() < sp) return []
    const main = freeRailEdgeHex.value ?? openSupplySourceHexes.value[0] ?? null
    return openSupplySourceHexes.value.filter(
      (hex) => main === null || hexKey(main) !== hexKey(hex),
    )
  }

  /**
   * 专规 2.1/3.1：选一份点数 → **点地图上的图边源格**把它放进去（复用通用待点格）
   *
   * 与增援落点同一套 `beginHexPick`：候选由本域算，点格即写 `freeRailEdgeSplit`，
   * 界面上不再出现格号输入（用户 2026-11-30：选点数，然后放格子里）。
   * 没有可落的格（预算不够 / 源格都被占）⇒ 不进待点态，由调用方决定要不要提示。
   */
  function beginFreeRailEdgeSplitPickNow(sp: number): boolean {
    const candidates = freeRailEdgeSplitPickable(sp)
    if (candidates.length === 0) return false
    beginHexPick({
      label: `余额拆到图边源格（这份 ${String(sp)} SP）`,
      rule: '专规 2.1 / 3.1',
      candidates: [...candidates],
      apply: (hex) => {
        addFreeRailEdgeSplitSp(hex, sp)
        return true
      },
    })
    return true
  }

  const publicSurface = {
    freeRailCityHexes,
    freeRailCityCandidates,
    freeRailPicked,
    toggleFreeRailPick,
    freeRailEdgeHex,
    pickFreeRailEdgeHex,
    beginFreeRailEdgeHexPickNow,
    freeRailEdgeSplit,
    freeRailEdgeSplitSp,
    freeRailEdgeSplitPickable,
    beginFreeRailEdgeSplitPickNow,
    setFreeRailEdgeSplitSp,
    addFreeRailEdgeSplitSp,
    clearFreeRailEdgeSplit,
    freeRailPlan,
    freeRailError,
    supplyUnplaced,
    supplyArrivalChunk,
    setSupplyArrivalChunk,
    placeSupplyArrivalSpOneNow,
    beginSupplyArrivalSpPickNow,
  }

  return { publicSurface, ...publicSurface }
}
