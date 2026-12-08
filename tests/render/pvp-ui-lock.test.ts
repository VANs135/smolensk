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
const roomPanel = readFileSync('src/components/online/OnlineRoomPanel.vue', 'utf8')
const onlineChat = readFileSync('src/components/online/OnlineChat.vue', 'utf8')
const lobby = readFileSync('src/views/OnlineLobbyView.vue', 'utf8')
const setupPanel = readFileSync('src/components/setup/SetupPanel.vue', 'utf8')
const decisionQueue = readFileSync('src/components/game/DecisionQueue.vue', 'utf8')
const combatPanel = readFileSync('src/components/combat/CombatPanel.vue', 'utf8')
const onlineStore = readFileSync('src/stores/online.ts', 'utf8')
const pvpGate = readFileSync('src/stores/pvp-gate.ts', 'utf8')
const boxCard = readFileSync('src/components/game/BoxCard.vue', 'utf8')
const boxFace = readFileSync('src/components/game/BoxCardFace.vue', 'utf8')

describe('PVP 操作与 UI 零泄露', () => {
  it('对局台把“只读观察”作为独立投影，并在地图小窗上传 readOnly', () => {
    expect(table).toContain('onlineSpectating')
    expect(table).toContain('<MapActionPopover :read-only="onlineSpectating" />')
    expect(isolation).toContain('onlineSpectating,')
    expect(isolation).toContain('mapView.closePopup()')
    expect(isolation).toContain('containers.setPopupCard(null)')
    expect(isolation).toContain('ui.closeSaveDialog()')
  })

  it('只读时收起会改盘面的按钮，但本方信息仍按阵营保留', () => {
    expect(isolation).toContain("group.key === hotseat.viewerSide || group.key === 'shared'")
    expect(isolation).not.toContain('if (onlineSpectating.value) return []')
    expect(table).toContain('v-for="item in topBoxButtons"')
    expect(table).toContain(
      'const { buttons: topBoxButtons, capacityCard, iconPath: topBoxIconPath }',
    )

    expect(table).toContain('v-if="boxAnchorCards.length > 0"')
    expect(table).toContain(
      'v-if="!onlineSpectating"\n        type="button"\n        class="gt__band-btn gt__band-undo"',
    )
    expect(table).toContain('v-if="!online.active"')
    expect(table).toContain('const boxAnchorCards = computed(() => boxRailGroups.value.flatMap')
    expect(table).toContain('if (onlineSpectating.value) return null')
    expect(table).toContain('if (onlineSpectating.value) return')
    // 2026-12-05 用户：只读不等于空盘——覆盖层改为"盘面事实投影"（只保算子/尾迹/ZOC，
    // 可达格与路径等操作投影全空），铁路/边界等盘面图层也照画。
    expect(table).toContain(':overlay="tableOverlay"')
    expect(isolation).toContain('mapView.readOnlyOverlay')
    expect(isolation).toContain('mapView.overlay')
    expect(table).toContain(':hint="onlineSpectating ? null : workbench.mapHint"')
    expect(table).toContain(':edge-bands="mapView.edgeBands"')
  })

  it('等待席看本方盒只读：盒内算子选中/右键/整备/拆分动作全封', () => {
    expect(boxCard).toContain('const online = useOnlineStore()')
    expect(boxCard).toContain('props.readOnly === true || (online.active && !online.canWrite)')
    expect(boxCard).toContain(':read-only="viewerReadOnly"')
    expect(boxFace).toContain('readOnly?: boolean')
    expect(boxFace).toContain('if (props.readOnly === true) return')
    expect(boxFace).toContain(':disabled="readOnly"')
    expect(boxFace).toContain("region.kind === 'breakdown_pool'")
    expect(boxFace).toContain('&& !readOnly')
  })

  it('房间面板给所有玩家同一份成员名单，邀请入口不再堆在房间面板与大厅当前房间卡', () => {
    expect(roomPanel).toContain('aria-label="房间成员"')
    expect(roomPanel).toContain('v-for="row in rosterRows"')
    expect(roomPanel).toContain('ONLINE_SEAT_META')
    expect(roomPanel).toContain('v-else-if="waitingForHost && online.host && roomFull"')
    expect(roomPanel).not.toContain('邀请链接')
    expect(roomPanel).not.toContain('copyInvite')
    // 初设确认只留底栏（2026-12-08）：房间栏那枚只写 ready 标记、不换手的按钮已移除
    expect(roomPanel).not.toContain('确认本方初设')
    expect(roomPanel).not.toContain('markSetupReady')
    expect(lobby).toContain('const roomCapacity = computed')
    expect(lobby).not.toContain('const roomFull = computed')
    expect(lobby).not.toContain('邀请链接')
    expect(lobby).not.toContain('copyInvite')
    expect(lobby).toContain('· 房主')
  })

  it('2v2 聊天只在团队房出现，发送走席位凭证且不与盘面写房混在一起', () => {
    expect(onlineChat).toContain('data-testid="online-team-chat"')
    expect(onlineChat).toContain('v-if="teamLive"')
    expect(onlineChat).toContain('v-for="message in chatMessages"')
    expect(onlineChat).toContain('sendChat(quick)')
    expect(roomPanel).toContain('<OnlineChat />')
    expect(lobby).toContain('<OnlineChat />')
    expect(onlineStore).toContain('function sendTeamChat')
    expect(onlineStore).toContain('transport.appendChat')
    expect(onlineStore).toContain('mergeChatRoom(latest, record)')
    expect(onlineStore).toContain('latest.chat?.[latest.chat.length - 1]?.id')
    expect(onlineChat).toContain('list.scrollTop = list.scrollHeight')
    expect(onlineChat).toContain('@scroll="onChatScroll"')
  })

  it('观察者入口不占四席、房间名单可见，聊天与初设全只读', () => {
    expect(lobby).toContain('const joinAsObserver = ref(false)')
    expect(lobby).toContain("role: 'observer' as const")
    expect(lobby).toContain('以观察者加入（只读）')
    expect(lobby).toContain('观察者只读：可看双方盘面与聊天')
    expect(roomPanel).toContain('v-if="online.observerId !== null"')
    expect(roomPanel).toContain('观察者只读')
    expect(onlineChat).toContain('const canSend = computed<boolean>(() => online.canChat)')
    expect(onlineChat).toContain('v-if="canSend"')
    expect(onlineChat).toContain('观察者只读，不能发消息。')
    expect(setupPanel).toContain(':inert="online.isObserver"')
    expect(decisionQueue).toContain(':inert="online.isObserver"')
  })

  it('只读小窗只保留图面：特殊战斗/整备/转场段不渲染', () => {
    expect(popover).toContain('defineProps<{ readOnly?: boolean }>()')
    // 2026-12-05：窗内不再列算子（堆叠只在下方堆叠栏），只读端因此没有"芯片可点"这回事
    expect(popover).not.toContain('chipPickable')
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

  it('混编战斗不再拆逐席子窗口：每方参战单位多者统一处理损失/选项/撤退', () => {
    expect(combatPanel).toContain('确认强制损失')
    expect(combatPanel).toContain('提交选项')
    expect(combatPanel).toContain('确认撤退')
    expect(combatPanel).toContain('pickRetreatUnit(row.unitId)')
    expect(combatPanel).not.toContain('confirmTeamCombatSubwindow')
    expect(combatPanel).not.toContain('teamCombatSubwindow')
    expect(combatPanel).not.toContain('teamCombatMixedDefender')
    expect(onlineStore).toContain('combatUnitSeatIds')
    expect(onlineStore).toContain('teamCombatDominantSeat')
    expect(onlineStore).not.toContain('confirmTeamCombatSubwindow')
    expect(onlineStore).not.toContain('combatOptionDraft')
    expect(pvpGate).not.toContain('pvpRetreatLocked')
    expect(mapView).not.toContain('pvpRetreatLocked.value')
  })

  it('联机客人不能在选剧本页改选/进入初设，也不能打开全局存档窗', () => {
    expect(scenario).toContain('if (online.active && !online.host) return')
    expect(scenario).toContain(':disabled="onlineActive && !online.host"')
    expect(scenario).toContain('v-if="selected !== null && (!onlineActive || online.host)"')
    expect(scenario).toContain('v-if="selected !== null && !onlineActive"')
    expect(scenario).toContain('v-if="onlineActive && !online.host"')
    expect(scenario).toContain('(!onlineActive || online.host)')
    expect(app).toContain('v-if="currentView !== \'game\' && !online.active"')
  })
})
