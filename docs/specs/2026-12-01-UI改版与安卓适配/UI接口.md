# UI 接口清单（2026-12-01 全量）

> 目的：把"改版要动的每个窗口"连同**它对外暴露的接口**（props / emits / slots）、**挂载点**、**形态与宽度**、**读的 store** 一次列全，作为样稿与后续代码落地的对照底账。
> 关系：`窗口清单.md` 出"有哪些窗、多少字、有什么毛病"；本文出"每个窗长什么样、谁挂它、接口叫什么"。`方案.md` 出设计口径。
> 口径：读源码（`src/App.vue` + `src/views/*.vue` 6 个 + `src/components/**/*.vue` 61 个），**未改任何程序**，未跑 AI 对打。行数为当前文件行数（含注释与样式）。

## 0. 覆盖证明

- `.vue` 文件共 **67** = 视图 6 + 组件 61，逐个登记在 §9，无遗漏、无"未归属"。
- 首次挂载点检查只有 2 个组件在 `.vue` 树里找不到父级：`ToastHost`、`SaveLoadDialog` —— 二者挂在 **`App.vue`**（`src/App.vue:88`、`:87`），属全局壳，不是孤儿。
- `src/App.vue`（212 行）另持有应用头 `shell__bar`（17 · 斯摩棱斯克 · 路由名 · 存档钮）与 `<component :is="activeRoute.component" />`；对局台通过 `shell--board` 收起应用头。

## 1. 全局壳与基础件接口（真值）

| 件 | 文件 | props（含默认） | emits / slots | 说明 |
| --- | --- | --- | --- | --- |
| 路由壳 | `App.vue` | — | — | `ui.currentView: home \| lobby \| scenario \| game \| workbench \| map`；对局台隐藏应用头 |
| `BaseDialog` | `base/BaseDialog.vue` 204 | `open` 必填、`title`、`width`、`zIndex`（缺省 `--z-panel`）、`titleClass`、`closable`（默认 true） | `update:open`、`close`；slots：默认 + `footer` | 所有 L5 模态的壳（遮罩 / × / Esc） |
| `BasePanel` | `base/BasePanel.vue` 97 | `title`、`flat`（可被 `PANEL_FLAT` 注入覆盖） | slots：`header` / 默认 / `footer` | L2/L4/L5 面板与验证页的统一壳 |
| `BaseButton` | `base/BaseButton.vue` 169 | `variant`、`size`、`disabled`、`loading`、`type` | `click` | 全程序 280 枚静态按钮 |
| `BaseIcon` | `base/BaseIcon.vue` 63 | `name`（`chevron-right/chevron-down/close/plus/minus/external/plane`）、`size` | — | 顶栏与列表箭头 |
| `BaseTag` | `base/BaseTag.vue` 105 | `kind`、`closable` | `close` | 标题右侧条款号徽标（`MapDock:247`） |
| `RuleTip` | `base/RuleTip.vue` 69 | `rule` 必填 | slot（说明正文） | `?` 悬停；全程序 55 处 / 16 组件 |
| `RuleNote` | `base/RuleNote.vue` 67 | `title` 必填、`rule`、`open` | slot | 折叠说明块；32 处 / 9 组件 |
| `UiField` | `components/UiField.vue` 150 | `modelValue`、`type`、`placeholder`、`stepper`、`readonly`、`min`、`step`、`max` | `update:modelValue` | 数字默认即步进 |
| `ToastHost` / `ToastItem` | `base/Toast*.vue` 64 / 101 | `toast`（Item） | `dismiss`（Item） | 全局提示，挂 `App.vue` |
| `SessionStep` | `session/SessionStep.vue` 111 | `item`、`ackable`、`ackDisabled`、`ackLabel` | `ack` | 会话窗里的"步骤行"，10 个面板在用 |
| `DerivationSteps` | `session/DerivationSteps.vue` 149 | `derivation` | — | 掷骰/复算的推导展开 |
| `CounterPicker` | `game/CounterPicker.vue` 495 | `items`、`title`、`hint`、`size`(40/32)、`maxRows`、`groupMode`(`select`/`sections`)、`pickActionLabel`、`readonly` | `pick`、`hover`、`context`、`action` | 选单位唯一范式，41 处 |
| `ChartsTable` | `game/ChartsTable.vue` 123 | `table`、`footnotes` | — | 只画表，数据由调用方给 |
| `MapPopover` | `map/MapPopover.vue` 278 | `open`、`x`、`y`、`title`、`rule`、`ruleNote`、`width`、`bounds` | `close` | 通用小窗；条款号只进 `?` 的 `title` |
| `EdgeBandTag` | `game/EdgeBandTag.vue` 62 | `x`、`y`、`label`、`hexText` | `choose(useRailCap)` | 专规 1.4b 费用二选一 |
| `SpDumpGroupTag` / `SpPoolOverview` | `supply/*.vue` 18 / 28 | `dumpId` / — | — | 补给站的组标与总览 |

## 2. 五层容器契约

| 层 | 宿主 | 契约（真值） | 现状尺寸 |
| --- | --- | --- | --- |
| L1 | `App.vue` + `views/registry` | 6 个整屏视图按 `ui.currentView` 换 `:is` | 整屏 |
| L2 | `MapDock`（`map/MapDock.vue` 374） | props：`title` 必填、`rule`、`width`、`sessionKey` 必填（位置记忆键）、`closePolicy`、`closeBlockedReason`；emit `close`；slot 默认体；头内折叠（只折体不关会话）、拖动/双击复位、`refused` 时 × 换"▣ 不可关" | 各会话 `width` 实传 `min(430px, 94%)`，`MapDock` 缺省 `min(430px, 92%)` |
| L3 | `GameTableView.vue:828-1001` 的 `aside.gt__drawer` | `drawer: 'status' \| 'charts' \| 'log' \| 'settings'`；`openedDrawers` 惰性挂载（开过才渲染，之后 `v-show` 保状态）；头 = `drawers[].label` + 收起钮；`hotkeys.panelCollapsed` 整条收起 | 桌面 `--command-drawer: 316px`，`log` 走 `--command-drawer-wide: 498px`；**安卓现状是底部 sheet**（`android.css:224-258`：`left/right:0` + `bottom: var(--android-nav-height)` + `max-height: 60%` + 顶部拖动条） |
| L4 | `MapCanvas` 的 `#overlay` slot（`GameTableView.vue:709-822`） | 浮层由本层绝对定位在自己身上（`left/top` 由事件坐标给），不占布局 | 会话/浮层均"贴图内"，不压左栏与顶栏 |
| L5 | `BaseDialog` + 各模态 | 见 §1；`SaveLoadDialog` 挂 `App.vue` 全局，`VictoryDialog`/`QuestionPrompt`/`TerminationNotice`/`mode-gate` 挂 `GameTableView` | 遮屏 |

**地图侧接口（改版要用到的三条通道）**：`MapCanvas` props 里 `highlightHex`（单格）/ `highlightHexes`（多候选）/ `hexLabels`（格上短标）/ `hint`（带 `rule` 的地图提示条）；emits `hexClick` / `hexContext` / `hexDblClick` / `hexHover` / `counterDrag` / `counterDrop` / `edgeBandClick` / `blankClick`。画布不读 store，一律"上层算好传入"。

## 3. L1 页面（6）

| 页面 | 文件 | 行数 | 进入方式 | 内部件 | 接口 |
| --- | --- | --- | --- | --- | --- |
| `HomeView` | `views/HomeView.vue` | 236 | `currentView='home'` | 3 枚入口（继续对局 / 新建对局 / 联机大厅）+ 新建确认 `BaseDialog`（2 段） | 读 `GameSession/Online/Setup/Ui`；无 props |
| `ScenarioSetupView` | `views/ScenarioSetupView.vue` | 964 | `'scenario'` | 战役部署、剧本选择；内嵌 `OnlineRoomPanel variant="scenario"`（`:380`）、`ConsensusChecklist`（`:531`）、`ScenarioBriefingDialog`（`:538`） | 读 6 store；无 props |
| `GameTableView` | `views/GameTableView.vue` | 1,606 | `'game'` | 对局台本体：顶栏 + 左栏 + 地图 + 4 抽屉 + 12 会话 + 浮层 + 模态 | 读 12 store；无 props |
| `WorkbenchView` | `views/WorkbenchView.vue` | 937 | `'workbench'` | 引擎验证页：`FlowStrip variant="panel" stepwise` + **8 个 `BasePanel`**（局况与切方 2.2/2.3/4.9a、工具与摆算子、移动 6.1/6.1b/6.1f、模式切换 5.4、燃料支付 12.5、选中算子、引擎投影表、日志）+ 各领域面板（`AirPanel`/`CombatPanel`/`SupplyPanel`/`ReinforcementPanel`/`BarragePanel`/`ContainersPanel`/`ExclusiveRulesPanel`/`SettlementLogPanel`/`VictoryPanel`/`QuestionPrompt`/`TerminationNotice`/`ChartsTable`） | 读 5 store |
| `MapView` | `views/MapView.vue` | 206 | `'map'` | 纯地图 + 3 个只读 `BasePanel`（图层 / 格信息 / 图层数据量） | 读 `Ui` |
| `OnlineLobbyView` | `views/OnlineLobbyView.vue` | 1,234 | `'lobby'` | 联机大厅：身份 / 恢复房间 / 当前房间 / 成员；内嵌 `OnlineChat` | 读 4 store |

> `WorkbenchView` 是 `stepwise` 的唯一来源，`FlowStrip stepwise` 与各面板的 `stepwise` 只在此页成立；对局台不传。

## 4. L2 地图会话框（1 壳 / 12 kind / 20 个标题）

壳契约见 §2。**所有会话宽度实传 `min(430px, 94%)`**（`map-view.ts` 12 处同值）。抢占顺序 = `sessionBase` computed 的分支先后（`map-view.ts:4266-4589`）。

| # | kind | 标题（源码实取） | rule | 面板 + 面板 props | 选单位 | 选格 | 平铺方式 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `fuel` | `加油（{三法}）· {单位名}` | 12.5c | `FuelPanel`（无 props） | 1 | — | `CounterPicker` |
| 2 | `ops` | `炮击（10.1）· 格 x.y` | 10.1b | `OpsFlowPanel`（无 props） | 否 | 高亮 | `SessionStep` 步骤行 |
| 3 | `ops` | `轰炸（10.2）· 格 x.y` | 14.2f | 同上 | 否 | 高亮 | 同上 |
| 4 | `ops` | `低空扫射（14.7d）· 格 x.y` | 14.7d | 同上 | 否 | 高亮 | 同上 |
| 5 | `combat` | `战斗结算（9.2）· 格 x.y` | 9.2 | `CombatPanel`（`stepwise?`） | 5 处 | 推进格 | **7 步向导**（补给支付→宣布 AR→防御地形→掷骰→战果） |
| 6 | `combat` | `突袭结算（8.1）· 格 x.y` | 8.1 | 同上 | 5 处 | 同上 | 同上 |
| 7 | `barrage` | `宣布轰炸（10.0d）` | 10.0d | `BarragePanel`（无 props） | 3 处 | 目标格 | `SessionStep` |
| 8 | `barrage` | `轰炸结算（10.0）` | 10.0 | 同上 | — | — | 同上 |
| 9 | `air` | `空军任务（14.2f）· {任务类}` | 14.2f / `14.2f-A`（未开任务时） | `AirPanel only="mission"`（另 `baseId?`、`stepwise?`；emit `openOnline`） | 9 处 | 目标格/基地 | 三段副题：选飞机发起 / 结算任务 / 返航 |
| 10 | `supply` | `补给检查（12.6 → 12.3 → 12.6c/d）` | 12.0 | `SupplyPanel only="check"`（另 `subjectId?`、`subjectHex?`） | 10 处 | 来源格 | 分区平铺 |
| 11 | `unit` | `{intent.label}`，或按 family 兜底（补给点 / 运输 12.1·13.2·9.14、空军基地 14.1a·15.1·15.3、工事 16.0b） | 由 `intent.rule` | `UnitPanel`（无 props；内嵌 `CounterOrderPanel` / `ExclusiveRulesPanel` / `AircraftRoster` / `ContainersPanel` / `SupplyPanel`） | 1 | 有 | 按 family 分支 |
| 12 | `move` | `移动结算（6.1）· {单位名}`（突袭时附「（突袭进行中，8.1a）」） | 6.1 / 8.1a | `MovePanel`（无 props） | 2 处 | 高亮路径 | 步骤行 |
| 13 | `move` | `移动准备（6.1）：已选 N 枚待开拔 · 开始移动` | 6.1 | 同上 | 2 处 | — | 取子清单 |
| 14 | `move` | `移动工具就绪（6.1）· 点下一支己方堆叠` | 6.1 | 同上 | — | 高亮堆叠 | linger 态 |
| 15 | `containers` | `盒内动作：{盒卡名}`（**唯一无条款号**） | 无 | `ContainersPanel only="actions"` | 1 | 4 处文字按钮 | 按盒卡分区 |
| 16 | `reinforce` | `增援`（`reinforcement.arrival`） | **字面 `'?'`** | `ReinforcementPanel`（`only?: 'info' \| 'actions' \| 'rebuild'`） | 5 处 | 合法落点 | 段内步骤行 |
| 17 | `reinforce` | `增援与编制·重建与整编（{段名}）`（rebuild） | 段 rule | 同上（`only="rebuild"`） | 5 处 | 同上 | 同上 |
| 18 | `reinforce` | `增援与编制（{段名}）` | 13.5 / 13.6 | 同上 | — | — | 同上 |
| 19 | `breakout` | `突围（12.8e）` | 12.8e | `BreakoutPanel`（无 props） | 2 处 | 返场格 | 步骤行 |
| 20 | `exclusive` | `专规动作：{分节名}` | 专规（取首个动作 rule） | `ExclusiveRulesPanel only="actions" \| ...`（`mapView.sessionExclusiveSection`） | 2 处 | 4 处文字按钮 | 分节列表 |

**会话层三项既有基建（改形态必须保住）**：`closePolicy='refused'` + `closeBlockedReason`（× 换"▣ 不可关"）；`collapsedSessionKey`（按环节 key 收起，换环节重现）；`sessionBase` 12 分支抢占顺序。

**注意（改版风险）**：12 个面板里 **7 个无任何 props**（`FuelPanel`/`OpsFlowPanel`/`BarragePanel`/`MovePanel`/`UnitPanel`/`BreakoutPanel`/`CombatPanel` 仅 `stepwise`），全部直连 `Workbench` store。因此"把会话改成右侧 sheet"只是换容器，**面板本身不用改**；但如果要改**窗内步骤形态**（如 `CombatPanel` 7 步向导），改的就是这 7 个面板的内部结构。

## 5. L3 侧栏抽屉（4）

| 抽屉 | 宿主代码 | 主体 | 接口 |
| --- | --- | --- | --- |
| 战况 `status` | `GameTableView.vue:846-870` | `ActionFeedbackStrip`（无 props）+ **按阶段三选一**：`phase==='reinforcement' && session?.kind!=='reinforce'` ⇒ `ReinforcementPanel only="info"`；`phase==='supply'` ⇒ `SupplyPanel only="ledger"`；否则 `ContainersPanel only="info"` + `VictoryPanel`（`referee?`） | 三选一靠 `workbench.phase` 与 `mapView.session.kind`；阶段互斥写死在宿主 |
| 表 `charts` | `:876-883` | `ChartTableDrawer`（**无 props**；内部 `SCREENS` 四项 = `CRT` / `补给与补员` / `TEC` / `变量与事件`，卡面来自 `src/data/panel-scans.json` 12 张） | 全内部状态，宿主不管 |
| 战报 `log` | `:885-892` | `SettlementLogPanel`（无 props；统计 chips + 筛选 + 搜索 + 复算 + 逐条行） | 读 `GameSession` |
| 设置 `settings` | `:894-1000` | 4 段 `<h2>`：视图（10 个 checkbox：图层 N + ZOC + 整堆叠 + 深色）/ 联机（`OnlineRoomPanel variant="game"`）/ 对局控制（模式只读、席位、看轴心/看苏联、快捷键）/ 记录器（开始记录 + `RuleTip rule="记录器"`）；末尾 `HotkeyHelpPanel v-if="hotkeys.helpOpen"` | `hotkeys.panelCollapsed`、`hotkeys.helpOpen` |

## 6. L4 地图浮层（8 + 3 内联小签）

| 浮层 | 文件 | 行数 | 挂载点 | 接口 | 已知问题 |
| --- | --- | --- | --- | --- | --- |
| `DecisionQueue` | `game/DecisionQueue.vue` | 1,565 | `GameTableView.vue:710`（`#overlay` 首位，`v-if setup.applied && (!setup.finished \|\| setup.setupStartEntryVisible) && !onlineWaiting`） | 无 props；读 `Hotseat/Online/Setup/Tutorial/Workbench` | 独一套头/进度/拖动，与 `MapDock` 不同壳 |
| `OverstackPanel` | `game/OverstackPanel.vue` | 149 | `:785`（`v-if setup.finished && !onlineWaiting`） | 无 props；读 `Workbench` | 唯一还用 `checkbox` + 名字行 |
| `SupplyPhasePanel` | `supply/SupplyPhasePanel.vue` | 446 | `:786`（`v-if setup.finished && phase==='supply' && session===null && !onlineWaiting`） | 无 props；读 `Workbench` | 自带 `§12.6 / §12.8` 条款显示，格式与 `?` 不一致 |
| `MapActionPopover` | `game/MapActionPopover.vue` | 1,012 | `:824` | `readOnly?`；读 `MapView/Workbench` | 9 组 → 叶子；13 条 label 自带条款号 |
| `MapPopover` | `map/MapPopover.vue` | 278 | 由 `MapActionPopover` 用 | 见 §1 | 已合规 |
| `EdgeBandTag` | `game/EdgeBandTag.vue` | 62 | `:727`（`v-if edgeBandChoice !== null && !onlineSpectating`） | `x/y/label/hexText` + `choose(useRailCap)` | 合规 |
| 铁路运输确认（内联） | `GameTableView.vue:735-765` | — | 同处 | `workbench.pendingRailTransport`（`label/cost/side`）+ `confirmRailTransportNow` / `cancelRailTransportNow` | 合规 |
| 铁路抵达撤回（内联） | `:767-783` | — | 同处 | `workbench.arrivalRailUndo`（同上）+ `undoArrivalRailNow` | 合规 |
| 空军盒菜单（内联） | `:717-725` | — | 同处 | `airBoxMenu{x,y}` + `submitAirBoxMenu`；文案「放入地图外空军盒 · 1.4a」 | 合规 |

## 7. L5 模态（8）

| 模态 | 文件 | 行数 | 挂载点 | 接口 |
| --- | --- | --- | --- | --- |
| `QuestionPrompt`（待答：先手骰 / 共识） | `session/QuestionPrompt.vue` | 290 | `GameTableView.vue:1007`、`WorkbenchView` | 无 props；读 `GameSession/Online/Workbench` |
| `VictoryDialog` | `victory/VictoryDialog.vue` | 95 | `:1006` | 无 props；读 `GameSession/Workbench` |
| `SaveLoadDialog` | `save/SaveLoadDialog.vue` | 360 | **`App.vue:87` 全局** | `open` + `update:open`；读 `GameSession/Ui/Workbench` |
| `ScenarioBriefingDialog` | `setup/ScenarioBriefingDialog.vue` | 110 | `ScenarioSetupView.vue:538` | `open`、`title`、`briefing`；emit `update:open` / `confirm` |
| `HotkeyHelpPanel` | `game/HotkeyHelpPanel.vue` | 75 | `GameTableView.vue:999`（设置抽屉内，`v-if helpOpen`） | 无 props；读 `Hotkey` |
| `mode-gate`（读档后补选模式） | `GameTableView.vue:1015-1078`（样式 `:1404-1515`） | 内联 | 同宿主 | `hotseat.modeGateNeeded`；写 `hotseat.mode` / `aiSide` |
| `TerminationNotice` | `session/TerminationNotice.vue` | 84 | `:1004`（`v-if gameSession.terminated`） | 无 props；读 `GameSession/Setup` |
| 主页新建确认 | `HomeView.vue:100-107` | 内联 `BaseDialog` | 同宿主 | `confirmNew` + `onRestart` |

## 8. 常驻件（不属于五层窗口，但改版同样要定）

| 件 | 宿主 / 契约 | 现状 |
| --- | --- | --- |
| 顶栏 `FlowStrip variant="bar"` | `FlowStrip.vue` 827；props `stepwise?`、`variant`(`panel`/`bar`)、`boardHead?`；emit `menu`；读 8 store | 已按 v8 定稿：日期 / 回合 / 天气 / 决策方 / 阶段 / 环节 / 报错位 / 控制 |
| `FlowStrip variant="panel"` | 同上 | 只在 `WorkbenchView` 与桌面右栏用，**未改版** |
| 左栏导轨 | `GameTableView` 的 `gt__rail`；`box-rail.ts` 的 `BoxRailGroup.label` 只有 `轴 \| 苏 \| 共` | v8 定稿：7 枚盒图标 + 战况/表/战报 + 设置；按阵营着色 |
| 堆叠条 | `GameTableView` 底部通栏 58dp；判据 `scrollWidth − clientWidth > 1` | v8 定稿：34dp→52dp 算子、末 44dp `mask-image` 渐隐 |
| 格盒 | `GameTableView` 左上 96×50 | 字段：格号 + 地形 + 控制 + 堆叠 + 工事 |
| 盒卡浮窗 `BoxCard` | props `card: AuxCardView`、`readOnly?`；内嵌 `BoxCardFace card/width/readOnly` | 挂 `.gt__box-anchors`，每盒一枚 |
| 教学 `TutorialGuide` | props `hexToWindow?`；读 `Tutorial/Ui`；`v-if !androidUi` | 安卓壳把教学卡内联进顶部流程条（`#trail`） |
| 教学 `IntroTurnGuide` | 无 props；读 `GameSession` | 挂在 `FlowStrip` 内 |
| 共识 `ConsensusChecklist` | 无 props；读 `GameSession/Hotseat` | 挂 `ScenarioSetupView` |

## 9. 61 个组件归属总表（防漏）

| 目录 | 组件（层 · 宿主） |
| --- | --- |
| `base/`（9） | `BaseButton`(全局) `BaseDialog`(L5 壳) `BaseIcon`(全局) `BasePanel`(各层面板壳) `BaseTag`(L2 标题) `RuleTip`(全局 `?`) `RuleNote`(全局折叠) `ToastHost`(App) `ToastItem`(ToastHost) |
| `air/`（4） | `AirPanel`(L2 `air` + 验证页) `AirConstructionSection`(AirPanel 内) `AircraftRoster`(AirPanel/ContainersPanel/UnitPanel 内) `AirTeamInterception`(AirPanel/OnlineRoomPanel 内) |
| `barrage/`（1） | `BarragePanel`(L2 `barrage`) |
| `breakout/`（1） | `BreakoutPanel`(L2 `breakout`) |
| `combat/`（1） | `CombatPanel`(L2 `combat`) |
| `containers/`（1） | `ContainersPanel`(L2 `containers` + L3 战况兜底) |
| `exclusive/`（1） | `ExclusiveRulesPanel`(L2 `exclusive` + UnitPanel + 验证页) |
| `fuel/`（1） | `FuelPanel`(L2 `fuel`) |
| `game/`（13） | `ActionFeedbackStrip`(L3 战况首块) `BoxCard`/`BoxCardFace`(盒卡浮窗) `ChartsTable`(表/验证页) `ChartTableDrawer`(L3 表) `CounterOrderPanel`(UnitPanel 内) `CounterPicker`(41 处) `DecisionQueue`(L4) `EdgeBandTag`(L4) `HotkeyHelpPanel`(L3 设置内) `MapActionPopover`(L4) `OverstackPanel`(L4) `UnitPanel`(L2 `unit`) |
| `hotseat/`（1） | `ConsensusChecklist`(剧本页) |
| `map/`（3） | `MapCanvas`(L1 对局台/调试页/验证页) `MapDock`(L2 壳) `MapPopover`(L4) |
| `move/`（1） | `MovePanel`(L2 `move` ×3 标题) |
| `online/`（2） | `OnlineChat`(联机大厅/联机面板) `OnlineRoomPanel`(L3 联机段 + 剧本页) |
| `ops/`（2） | `OpsFlowPanel`(L2 `ops` ×3) `OpsLossPicker`(OpsFlowPanel/BarragePanel/AirPanel 内) |
| `reinforcement/`（2） | `ReinforcementPanel`(L2 `reinforce` + L3 战况) `SupplyEdgeSplitPanel`(ReinforcementPanel 内) |
| `save/`（1） | `SaveLoadDialog`(App 全局 L5) |
| `session/`（7） | `DerivationSteps`(CombatPanel/SettlementLogPanel/验证页 内) `FlowStrip`(顶栏/验证页) `IntroTurnGuide`(FlowStrip 内) `QuestionPrompt`(L5) `SessionStep`(10 个面板内) `SettlementLogPanel`(L3 战报) `TerminationNotice`(L5) |
| `setup/`（2） | `ScenarioBriefingDialog`(L5，剧本页) `SetupPanel`(验证页初设) |
| `supply/`（4） | `SupplyPanel`(L2 `supply` + L3 战况) `SupplyPhasePanel`(L4) `SpDumpGroupTag`/`SpPoolOverview`(SupplyPanel 内) |
| `tutorial/`（1） | `TutorialGuide`(对局台，桌面 only) |
| `victory/`（2） | `VictoryDialog`(L5) `VictoryPanel`(L3 战况末块 + 验证页) |
| 根（1） | `UiField`(各表单) |
| `views/`（6） | `HomeView` `ScenarioSetupView` `GameTableView` `WorkbenchView` `MapView` `OnlineLobbyView` |

合计 61 + 6 = 67。

## 10. 三条形态已拍板（2026-12-01）与影响

用户裁定（原话：「抽屉变成菜单，点什么出什么，会话还是可拖动弹窗，战况拆就行了」）：

### 10.1 抽屉 → 菜单：点什么出什么

- 语义：**不再有常驻抽屉**。左栏/顶栏那几枚图标点一下，右侧浮出一个容器，点哪儿就是哪一窗；换一枚或再点同一枚即收起。`openedDrawers` 的"惰性挂载 + `v-show` 保状态"改为"单实例覆盖 + 开合"，`panelCollapsed`（整条收起）可退役。
- 形状已按内容分三档（v10 样稿）：**168** 键值/短行（记录轨、格组）、**240** 带句子的短列表（操作反馈）、**320** 要读的（增援、补给账本、胜利条件、表、战报）。
- 代码影响：`GameTableView.vue:828-1001` 的 `aside.gt__drawer` 改成浮层容器（`position:absolute` 贴右、`top` 贴顶栏下、`bottom` 贴底行上）；`android.css:224-258` 的底部 sheet 段（`bottom: var(--android-nav-height)`、`max-height:60%`、拖动条）整段退役。**四个抽屉主体的组件与 props 一律不动。**

### 10.2 L2 会话：保持 `MapDock` 可拖动弹窗

- `MapDock` 原契约全保留：`title` / `rule` / `width`（实传 `min(430px, 94%)`）/ `sessionKey`（位置记忆）/ `closePolicy` / `closeBlockedReason` / emit `close` / 头内折叠 / 拖动与双击复位。
- 因此改版只做**窗内形态**（步骤行、拒绝行、选单位阵列），不做容器替换；`sessionKey`、`collapsedSessionKey`、`sessionBase` 12 分支抢占顺序全部原地保留。

### 10.3 战况拆开

- 现宿主 `:846-870` 是"`ActionFeedbackStrip` + 阶段三选一 + `VictoryPanel`"四域塞一抽屉，靠 `v-if` 互斥；拆后每域独立成窗、独立入口，互斥链（`:858-869`）退化为"菜单项可用性"判断，不再决定同屏显示哪块。
- 拆法（v10 样稿的菜单五项，均由原抽屉内既有组件承担，不新建组件）：

  | 菜单项 | 承载组件 | 原来源 |
  | --- | --- | --- |
  | 操作反馈 | `ActionFeedbackStrip` | 原战况首块 |
  | 记录轨与盒 | `ContainersPanel only="info"` | 原战况兜底块 |
  | 增援 | `ReinforcementPanel only="info"` | 原 `phase==='reinforcement'` 分支 |
  | 补给账本 | `SupplyPanel only="ledger"` | 原 `phase==='supply'` 分支 |
  | 胜利条件 | `VictoryPanel` | 原战况末块（v8 c 帧已有 320 样稿） |

- 影响：`ContainersPanel` 从"兜底 else 分支"变成"常态可开"，它在非增援/非补给阶段也允许玩家点开（内容只读，`only="info"`）。

### 10.4 「别塞字」= 窗口内零陈述句（2026-12-01 追加）

- 允许出现在窗口正文里的只有四类：**标题**、**条款号徽标/`?`**、**键值与数字**、**控件（按钮/阵列/输入）**，外加**拒绝行**（`disabledReason` / `actionRefusal` / `closeBlockedReason` 三条既有通道）。
- 陈述句、流程说明、"本环节该做什么"一类整句，一律只进 `?` 的 `title` 或 `RuleNote` 折叠体，**不进正文**。v10 的增援帧已按此删到只剩「增援与编制 + 四个 ? + 人工操作 · 到货落位 13.6 / 1.6a + 本步完成 / 跳过」。
- 验收判据（可机检，沿用 `方案.md` §6）：窗口模板内中文陈述句 `grep` 为 0；每窗条款号出现 ≤ 3 次；窗口高度不因文字膨胀超过一屏。
- 代价与交换条件：玩家核对判定只能翻说明文档 ⇒ 条款号必须每窗都在、编号与 `audit:clauses` 一致，拒绝原因必须带号。

### 10.5 窗口内算子阵列怎么排（2026-12-01 追加，沿用 `CounterPicker` 既有口径）

`CounterPicker.vue` 不存"第几行第几列"，只给三个数：卡边长 `--picker-size`（prop `size`，默认 40；托盘/盒卡/决策队列传 32）、行封顶 `maxRows`（默认 4，高度 = `maxRows × (size + 4)`）、间距 4dp。列数由 `repeat(auto-fill, var(--picker-size))` 当场按可用宽算，所以**换成窄窗不用改代码，列数自己变**。

| 窗宽（内边距按 10dp 计） | 卡边长 | 列 | 一屏张数（4 行封顶） |
|---|---|---|---|
| 430 会话框 | 40 | 9 | 36 |
| 320 条文窗 | 40 | 6 | 24 |
| 320 条文窗 | 32 | 8 | 32 |
| 240 短列表窗 | 32 | 6 | 24 |
| 168 键值窗 | 32 | 4 | 16 |
| 320（触摸屏，`pointer: coarse` 卡涨到 44dp、间距 6dp） | 44 | 6 | 24 |

四条状态只用边框/明度表达，不加任何字：选中＝白/金框 + 1px 上浮（`.picker__cell--on`）；压暗＝只表状态（如"未激活"），仍可点、可右键（`--dim`，取值与地图堆叠窗"未选者压暗"一致）；禁用＝`saturate(.25)` + `.55` 不透明度、拒绝理由进就地拒绝行（`--off`）；只读＝不按下不弹拒绝，选中框照旧（`--readonly`）。角标落在卡下方独立 12dp 条，不压印值。

超过行封顶的卡在阵列内部纵向滚，窗不跟着长。样稿帧 `shots/v10-算子阵列.png`：320 窗、40dp、6 列 × 4 行 24 张、放过一张选中/一张压暗/一张禁用，底部一行真实拒绝原文（`rule-error-text.ts` 的 `sovietArtilleryMustStackTogether`）。



## v32 收口（2026-12-03）

窗口接口以 v32 壳为准：整高右侧 side sheet、窗头两段式、正文只留当前决定、按钮钉底；早期接口描述若与 `v32落地TODO.md` 冲突，以 v32 为准。
