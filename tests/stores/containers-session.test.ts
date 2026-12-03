import { readFileSync } from 'node:fs'

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { useContainersStore, useMapViewStore, useWorkbenchStore } from '@/stores'
import { actionGateOf } from '@/stores'
import type { ActionKey, ConsolePhase } from '@/stores'

/**
 * B17a-2：**盒内动作进会话框**（方案 §4.7「在盒卡里点到需要规则判定的动作 ⇒ 不弹第二个面板，
 * 而是在地图页展开那一个会话框；**盒卡只负责『选谁』**」）
 *
 * 触发判据＝托盘里**展开着一张盒卡**（`containers.cardOpenId`）：展开本身就是在说"我要对这个盒做点什么"。
 * 收起（`Esc`/×）＝把那张卡也合上（它正是这个会话的触发源），并记在环节键上。
 */

const newStores = () => {
  setActivePinia(createPinia())
  return {
    workbench: useWorkbenchStore(),
    mapView: useMapViewStore(),
    containers: useContainersStore(),
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
})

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

describe('B17a-2：盒卡展开 ⇒ 盒内动作会话', () => {
  it('★ 没有焦点盒卡时不出会话；显式请求一张地图外盒即出现「盒内动作」', () => {
    const { mapView, containers } = newStores()
    expect(mapView.session).toBeNull()

    /*
     * 2026-11-26（v5 左栏）：托盘删除后"展开"由**浮窗**承担（`setPopupCard`）。
     * 死亡堆 / 空军盒的能力全在贴图上，运力记录轨的卡面本身就是那两条轨 ⇒ 都不开窗；
     * 仍需多字段批量动作的是**地图外盒**（拆分池），且要贴图按钮显式请求。
     */
    const card = containers.cardViews.find((item) => item.boxKind === 'offboard')
    expect(card, '本剧本应当有地图外盒卡（多字段批量动作走显式请求）').toBeDefined()
    containers.setPopupCard(card!.id)
    // 开浮窗本身不弹窗（否则就成了"同一件事两个入口"）
    expect(mapView.session).toBeNull()
    expect(containers.requestCardWindow()).toBe(true)
    expect(mapView.session).toMatchObject({ kind: 'containers' })
    expect(mapView.session?.title).toContain('盒内动作')
  })

  it('★ 收起（`Esc`/×）：会话消失、那张盒卡也合上', () => {
    const { mapView, containers } = newStores()
    const card = containers.cardViews.find((item) => item.boxKind === 'offboard')
    containers.setPopupCard(card!.id)
    containers.requestCardWindow()
    expect(mapView.session?.kind).toBe('containers')

    expect(mapView.cancelSession()).toBe(true)
    expect(containers.cardOpenId).toBeNull()
    // 焦点卡（浮窗）也要收：只清 cardOpenId 的话，会话会立刻原地重生
    expect(containers.popupCardId).toBeNull()
    expect(mapView.session).toBeNull()
  })

  it('★ C-1：展开盒卡后，`openCardBoxKinds` 必须给出**引擎盒名**（否则盒内动作全被滤掉）', () => {
    const { containers } = newStores()
    /*
     * 回执（2026-10-30 实测 BUG）：这里原先只返回数据侧分区名（`dead_pile` / `air_box_active` …），
     * 而面板按引擎名（`deadPile` / `airBox` …）过滤 ⇒ `includes` 永不命中 ⇒
     * "展开任意盒卡，会话里一个动作都没有"（1.4a/1.4b/1.6c/13.7/20.0a/死亡堆返场全消失）。
     * 该用例按"每个盒名都能被 `showsBoxActions` 命中"来钉住归一。
     */
    const deadPileCard = containers.cardViews.find((card) =>
      card.regions.some((region) => region.kind === 'dead_pile'),
    )
    expect(deadPileCard, '本剧本应当有死亡堆盒卡').toBeDefined()
    containers.toggleCardOpen(deadPileCard!.id)
    const kinds = containers.openCardBoxKinds
    expect(kinds).toContain('deadPile')
    // 原始分区名仍保留（`showsBoxActions('markers')` 这类"按分区"的调用要靠它）
    expect(kinds).toContain('dead_pile')
  })

  it('★ B 段 13.5 重建：展开死亡堆卡不再抢占增援面板（贴图右键已承载）', () => {
    /*
     * 实点缺陷（2026-11-14，后手方 B 段 13.5）：
     * 重建面板写着「重建与整编都在**盘面右键**办理」，但右键死亡堆盒卡只会 `toggleCardOpen`，
     * 而「盒内动作」会话被同环节自动出现的增援面板**抢占**（增援分支在前）⇒
     * 重建动作（13.5 返场 / 13.5c 永久移除）在这一个环节里**根本没有入口**。
     *
     * 2026-11-18 起口径变了：死亡堆/空军盒的单枚动作**直接落在盒贴图上**（左键选中、右键菜单），
     * 展开卡不再顶出内容重复的「盒内动作」窗 ⇒ 增援面板也不再被抢占。
     */
    const { workbench, mapView, containers } = newStores()
    workbench.setActiveSide('soviet')
    workbench.setPhase('reinforcement')
    goToActionStep(workbench, 'rein.rebuild')
    expect(mapView.session?.kind).toBe('reinforce')

    const deadPileCard = containers.cardViews.find(
      (card) =>
        card.side === 'soviet' && card.regions.some((region) => region.kind === 'dead_pile'),
    )
    expect(deadPileCard, '苏方应当有死亡堆盒卡').toBeDefined()
    containers.toggleCardOpen(deadPileCard!.id)
    expect(containers.openCardNeedsWindow).toBe(false)
    expect(containers.cardOpenId).toBe(deadPileCard!.id)
    expect(mapView.session?.kind).toBe('reinforce')
  })

  it('换环节后收起态失效（会话不会被"上次的收起"永久压住）', () => {
    const { workbench, mapView, containers } = newStores()
    const cards = containers.cardViews
    // 2026-11-26：改用地图外盒 + 显式请求（死亡堆/空军盒/记录轨都不再"开窗即弹"）
    const windowCard = cards.find((card) => card.boxKind === 'offboard')
    expect(windowCard, '应当有地图外盒卡（盒内动作窗的显式入口）').toBeDefined()
    containers.setPopupCard(windowCard!.id)
    containers.requestCardWindow()
    mapView.cancelSession()
    expect(mapView.session).toBeNull()

    // 换一个**不同的**阶段 ⇒ 环节键变 ⇒ 收起失效；盒卡再请求即重现
    //（★ 不能用 `setPhase('movement')`：新 store 的默认阶段就是它，环节键不会变）
    workbench.setPhase(workbench.phase === 'movement' ? 'combat' : 'movement')
    containers.setPopupCard(windowCard!.id)
    containers.requestCardWindow()
    expect(mapView.session?.kind).toBe('containers')
  })
})

describe('B17a-2：分段渲染与入口（源码守卫）', () => {
  it('★ 13.7 / 3.5：玩家动作不得被套进 `showsReferee` 的模板里（修前 3.5 与 13.7 整块不可达）', () => {
    /*
     * 回执（2026-10-30）：`showsReferee && showsBoxActions('scenarioDrawBox')` 那段
     * 「剧本抽取盒（裁判重抽）」把 ④ 编队收纳盒（13.7）与 ④b 建造标记（专规 3.5）**一起包住**了。
     * 正式对局台 `showsReferee === false` ⇒ 这两块永远不铺 ⇒ 玩家侧完全没有入口。
     * 该用例按"最近的一层 `<template` 不得含 showsReferee"来钉住，防止再被顺手包进去。
     */
    const panel = readFileSync('src/components/containers/ContainersPanel.vue', 'utf8')
    const markers = [
      "showsBoxActions('markers')",
      "showsBoxActions('scenarioDrawBox') || showsBoxActions('formationBox')",
    ]
    for (const marker of markers) {
      const at = panel.indexOf(marker)
      expect(at, `面板里应保留 ${marker}`).toBeGreaterThan(-1)
      const open = panel.lastIndexOf('<template', at)
      expect(open).toBeGreaterThan(-1)
      expect(panel.slice(open, at)).not.toContain('showsReferee')
    }
    // 裁判重抽那半仍只给裁判（别把裁掉的门一起删了）
    const drawAt = panel.indexOf("showsReferee && showsBoxActions('scenarioDrawBox')")
    expect(drawAt).toBeGreaterThan(-1)
  })

  it('★ 13.5a：死亡堆「免费返场」按钮只在裁判面上（玩家路径是 13.5 付补员重建 / 1.6c 抽取）', () => {
    /*
     * 回执（2026-10-30）：这个按钮直接调 `returnFromDeadPileNow`（只做"取出→落到指定格"），
     * 而 13.5a 要求重建**付补员**且"补员同格 + 友方指挥部 2 格内 + 不在敌方 ZOC"；
     * 1.6c 的免费返场必须先抽到特殊补员（−1 军力）。玩家面上给一个免费返场
     * ＝把 13.5a 的费用与位置约束全绕过去（盒子动作修好后这个按钮才真正露出来）。
     */
    const panel = readFileSync('src/components/containers/ContainersPanel.vue', 'utf8')
    const at = panel.indexOf('workbench.returnFromDeadPileNow({')
    expect(at).toBeGreaterThan(-1)
    const open = panel.lastIndexOf('<BaseButton', at)
    expect(open).toBeGreaterThan(-1)
    expect(panel.slice(open, at)).toContain('showsReferee')
  })

  it('★ 面板支持 `only` 分段，动作件都由 `showsActions` 管着', () => {
    const panel = readFileSync('src/components/containers/ContainersPanel.vue', 'utf8')
    expect(panel).toContain("only?: 'info' | 'actions' | null")
    expect(panel).toContain('showsInfo')
    expect(panel).toContain('showsActions')
    /*
     * 两道检查合起来才算数：
     *   ① **数量**：门至少有 12 处（本批逐个加的门：记录轨 4、逐项动作 4、盒操作区 5、两个整段 2…）；
     *   ② **作用域**：每个动作都在某道门的范围内——逐项门用"标记前 200 字符内出现 `showsActions`"判，
     *      整段门（`<template v-if="showsActions">` 包起来的两个 section）用"开闭之间"判。
     *   ★ 别用"最近一个 `</template>` 之后"这种启发式：本文件里 template 很多，
     *     属性式的门（`v-if="showsActions"` 挂在按钮上）根本没有闭合标签，那种判法会假红。
     */
    /*
     * B35 切片 C-1：逐项动作的门从 `showsActions` **细化**成 `showsBoxActions('kind')`
     * （＝ showsActions **且** 该盒属于当前展开卡覆盖的盒）⇒ 门更窄、不是更宽：
     * 数量按"两种门之和"数，`isGated` 也认两种写法（`showsBoxActions` 内部就是 `showsActions.value`）。
     */
    const gateCount =
      (panel.match(/showsActions/g)?.length ?? 0) + (panel.match(/showsBoxActions/g)?.length ?? 0)
    expect(gateCount).toBeGreaterThanOrEqual(12)

    /** 该动作是否在某道 `showsActions` 门之内（三种写法都认） */
    /*
     * ★ 2026-10-25：门分两类 ——
     *   · **动作门** `showsActions` / `showsBoxActions`（盒动作、返场、抽签…）；
     *   · **裁判工具门** `showsReferee`：记录轨的"手动改表"（2.2 回合推进 / 1.5 天气 /
     *     专规 1.2 铁路容量）与"重置全部盒子" —— 这些**都由系统自动结算**
     *     （`docs/阶段-环节-操作矩阵.md` 的"只有这 6 个环节是自动结算"），
     *     所以只挂在验证页（`only === null`），对局台的盒会话里不铺。
     */
    const ACTION_GATES = ['showsActions', 'showsBoxActions'] as const
    const REFEREE_GATES = ['showsReferee'] as const

    const hasGate = (text: string, gates: readonly string[]): boolean =>
      gates.some((gate) => text.includes(gate))

    const isGated = (marker: string, gates: readonly string[]): boolean => {
      const at = panel.indexOf(marker)
      if (at < 0) throw new Error(`${marker} 不在面板里`)
      // 写法一：门就挂在按钮自己身上 ⇒ 就近 800 字符内出现
      if (hasGate(panel.slice(Math.max(0, at - 800), at), gates)) return true
      const heading = panel.lastIndexOf('block-title', at)
      if (heading < 0) return false
      // 写法二：门挂在**本节内**的某个 div/行上（标题之后、动作之前出现门）
      if (hasGate(panel.slice(heading, at), gates)) return true
      // 写法三：整段包起来（门开在**本节标题之前**）
      const window = panel.slice(Math.max(0, heading - 400), heading)
      return gates.some((gate) => window.includes(`v-if="${gate}`))
    }

    for (const [marker, gates] of [
      ['containers.advanceTurnMarker()', REFEREE_GATES],
      ['containers.setWeatherMarker(', REFEREE_GATES],
      ['containers.applyRailCapacityForDate()', REFEREE_GATES],
      ['containers.resetContainers()', REFEREE_GATES],
      ['workbench.returnFromDeadPileNow({', ACTION_GATES],
      ['workbench.runDeadPileActionNow(', ACTION_GATES],
      /*
       * ★ 2026-11-11（体检 A 组）：「抽取编队」入口已移到地图左上角「初设」栏，容器窗只读，
       *   不再有 `setup.drawSetupEffectsNow()` 可点件（下面单独断言"不存在"）。
       */
      ['@click="hideNow()"', ACTION_GATES],
    ] as const) {
      expect(isGated(marker, gates), `${marker} 应由 ${gates.join(' / ')} 门管着`).toBe(true)
    }
    expect(panel).not.toContain('setup.drawSetupEffectsNow(')
  })

  it('★ 对局台：盒信息在盒抽屉 `only="info"`、会话 `only="actions"`；验证页仍挂全量', () => {
    const game = readFileSync('src/views/GameTableView.vue', 'utf8')
    const verify = readFileSync('src/views/WorkbenchView.vue', 'utf8')
    // v32：容器块移入盒抽屉（`table-drawer-box`），不再占战况链尾
    const boxStart = game.indexOf("openedDrawers.has('box')")
    const boxEnd = game.indexOf('</aside>', boxStart)
    expect(boxStart).toBeGreaterThan(-1)
    expect(boxEnd).toBeGreaterThan(boxStart)
    const boxBlock = game.slice(boxStart, boxEnd)
    expect(boxBlock).toMatch(/<ContainersPanel\s+only="info"\s+:box-id="boxSheetId"\s*\/>/)
    expect(game).toContain('session.kind === \'containers\'" only="actions"')
    expect(game).toContain('session.kind === \'containers\'" only="actions"')
    expect(verify).toMatch(/<ContainersPanel\s*\/>/)
  })

  it('会话路由按**盒卡展开态**判断，收起时把卡一并合上', () => {
    const store = readFileSync('src/stores/map-view.ts', 'utf8')
    expect(store).toContain('containers.cardOpenId !== null')
    expect(store).toContain("kind: 'containers'")
    expect(store).toContain('containers.cardOpenId = null')
  })
})
