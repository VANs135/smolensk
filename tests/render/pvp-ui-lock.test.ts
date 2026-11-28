import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 联机 PVP 的“操作 / UI 零泄露”接线守卫
 *
 * 行为面由 `pvp-viewer-movement-lock.test.ts` 钉（只读时点格/拖放/双击/右键/盒入口全拒绝）；
 * 这里只钉视图层不要把这些硬闸门绕过去：地图小窗的只读态、左栏盒组/撤销/存读档的收起、
 * 悬停动作提示与右键入口的关闭。仓里没有 `@vue/test-utils`，沿用画布输入的源码切片守卫。
 */
const table = readFileSync('src/views/GameTableView.vue', 'utf8')
const isolation = readFileSync('src/components/game/online-isolation.ts', 'utf8')
const popover = readFileSync('src/components/game/MapActionPopover.vue', 'utf8')
const mapView = readFileSync('src/stores/map-view.ts', 'utf8')
const scenario = readFileSync('src/views/ScenarioSetupView.vue', 'utf8')
const app = readFileSync('src/App.vue', 'utf8')
const questionPrompt = readFileSync('src/components/session/QuestionPrompt.vue', 'utf8')

describe('PVP 操作与 UI 零泄露', () => {
  it('对局台把“只读观察”作为独立投影，并在地图小窗上传 readOnly', () => {
    expect(table).toContain('onlineSpectating')
    expect(table).toContain('<MapActionPopover :read-only="onlineSpectating" />')
    expect(isolation).toContain('onlineSpectating,')
    expect(isolation).toContain('mapView.closePopup()')
    expect(isolation).toContain('containers.setPopupCard(null)')
    expect(isolation).toContain('ui.closeSaveDialog()')
  })

  it('只读时收起盒组、盒卡、撤销与存读档，悬停提示和右键菜单不再出现', () => {
    expect(isolation).toContain('if (onlineSpectating.value) return []')
    expect(table).toContain('v-for="chip in onlineSpectating ? [] : quickBoxes"')
    expect(table).toContain('v-if="androidUi && quickBoxCard !== null && !onlineSpectating"')
    expect(table).toContain(
      'v-if="!onlineSpectating"\n            type="button"\n            class="gt__rail-button gt__rail-undo"',
    )
    expect(table).toContain('v-if="!online.active"')
    expect(table).toContain('const boxAnchorCards = computed(() => boxRailGroups.value.flatMap')
    expect(table).toContain('if (onlineSpectating.value) return null')
    expect(table).toContain('if (onlineSpectating.value) return')
    expect(table).toContain(':overlay="onlineSpectating ? null : mapView.overlay"')
    expect(table).toContain(':hint="onlineSpectating ? null : workbench.mapHint"')
    expect(table).toContain(':edge-bands="onlineSpectating ? [] : mapView.edgeBands"')
  })

  it('只读小窗只保留图面：芯片不可点，特殊战斗/整备/转场段不渲染', () => {
    expect(popover).toContain('defineProps<{ readOnly?: boolean }>()')
    expect(popover).toContain('if (readOnly.value) return false')
    expect(popover).toContain('v-if="special !== null && !readOnly"')
    expect(popover).toContain('v-if="variant === \'context\' && !readOnly"')
    expect(popover).toContain('refitAllowedHere && !readOnly')
    expect(popover).toContain('workbench.transferCandidates.length > 0 && !readOnly')
  })

  it('地图 store 的只读闸门盖住点格、右键、盒入口与堆叠勾选', () => {
    expect(mapView).toContain('const onlineViewerReadOnly = computed<boolean>')
    expect(mapView).toContain('pvpViewerLocked.value')
    expect(mapView).toContain('if (onlineViewerReadOnly.value) {')
    expect(mapView).toContain('const observerStack = stackTokensAt(hex)')
    expect(mapView).toContain('if (onlineViewerReadOnly.value) return null')
    expect(mapView).toContain('if (onlineViewerReadOnly.value) return []')
    expect(mapView).toContain('if (onlineViewerReadOnly.value) return false')
  })

  it('待答窗只给当前写权席作答，同方另一席只看题面', () => {
    expect(questionPrompt).toContain(
      'online.canWrite && online.mySide === question.value.responder',
    )
  })

  it('联机客人不能在选剧本页改选/进入初设，也不能打开全局存档窗', () => {
    expect(scenario).toContain('if (online.active && !online.host) return')
    expect(scenario).toContain(':disabled="onlineActive && !online.host"')
    expect(scenario).toContain('v-if="selected !== null && (!onlineActive || online.host)"')
    expect(app).toContain('v-if="currentView !== \'game\' && !online.active"')
  })
})
