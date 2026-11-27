# AGENTS.md · 斯摩棱斯克 Godot 客户端

> 给接手本仓库的 AI / 人看的说明书。**先读完这一页再动代码。**
> 规则内核不在这里：它在 `D:\OCS\smolensk`（TypeScript 引擎），本项目只是它的客户端。

## 一句话结构

```
Godot 4.7 客户端（本仓库，分支 godot）
   └─ scripts/engine_bridge.gd  ──stdio JSON 行──▶  node.exe
                                                   └─ engine/train-stdio.mjs
                                                        └─ engine/training-runner.mjs（预编译引擎）
```

- 协议：`ocs-train-stdio/1`（trainVersion 3）。命令：`reset / observe / candidates / step / checkpoint / restore / close`。
- 线程：管道读写全在工作线程，主线程只收 `call_deferred` 回来的数据。**不要在 `_worker` 里碰 Node/UI**。

## 铁律（违反等于作弊）

1. **Godot 侧不能自己编动作**。任何一次操作都必须下发引擎当前候选表里的 `key`，用 `step { key }`。
   候选里没有的东西（例如「撤销整次移动」）就是没有，别在前端造。
2. **拒绝原因原样透传**，不要翻译成友好提示后吞掉——排查全靠它。
3. 引擎规则一行不改。要改规则，去 `D:\OCS\smolensk` 开分支（`fix/*`），跑它的门禁，再重打 bundle。
4. UI 与交互口径以 Web 版为准：`D:\OCS\smolensk\src\views\WorkbenchView.vue`（第 356 行操作说明、656–725 选中算子卡）、
   `src/components/map/MapDock.vue`、`src/components/base/BasePanel.vue`、`src/render/map-render.ts`（调色板）、`src/styles/tokens.css`。
   视觉令牌抄在 `scripts/palette.gd`，改配色请两边一起改。
5. 未获用户明确同意，**不要跑 ai-selfplay 回归**（单轮 4–5 分钟）。

## 目录

| 路径 | 作用 |
| --- | --- |
| `main.tscn` | 唯一场景（`MapView` 挂 `scripts/map_view.gd`） |
| `scripts/map_view.gd` | 主控：光标、点格派发、选中态、面板接线、`--demo*` / `--selftest` / `--regress` 入口 |
| `scripts/engine_bridge.gd` | 桥：起 node、收发 JSON、`observation_ready` / `step_result` 信号 |
| `scripts/layers.gd` | 三个绘制层：地形 / 单位 / 覆盖（可达格、MP 数字、徽标、光标） |
| `scripts/action_panel.gd` | 右侧会话框（dock）：选中算子卡 / 单位动作 / 状态+结束移动 / 候选 |
| `scripts/legend_panel.gd` | 图例面板（dock）：读 `data/charts-tec.json` 的 `tec.legend`，阶段条「图例」按钮开关 |
| `scripts/phase_bar.gd` | 顶部阶段条（回合 · 阶段 · 活动方 · advance） |
| `scripts/map_layout.gd` | 六角格布局、屏幕↔格子换算 |
| `scripts/palette.gd` | 颜色令牌（取自 web `tokens.css` / `MAP_PALETTE`）+ 字号档位 `FS_*` + 圆角档位 `RADIUS_*`。**界面不写裸字号/裸圆角** |
| `engine/` | 便携引擎：`train-stdio.mjs` + `lib/training-runtime.mjs` + `training-runner.mjs`（**bundle 不提交时可按下面重建**） |
| `bin/node.exe` | 便携 Node（v22.12.0）。`bin/`、`engine/training-runner.mjs` 不进 git |
| `bridge.config.json` | 开发用路径（`D:/OCS/smolensk`）。便携包存在时**不生效** |
| `tools/build-engine-portable.mjs` | 重打便携 bundle（`ssr.noExternal` 内联 pinia/vue/zod） |
| `tools/make-dist.ps1` | 出免安装文件夹 `dist/` |
| `docs/迁移方案.md` | 分阶段方案与状态账 |
| `docs/regress/` | 整回合基准 JSON |

## 跑起来

```powershell
# 开发（直接跑项目，编辑器二进制即可）
& 'E:\godot\Godot_v4.7.2-stable_win64_console.exe' --path 'E:\godot\Smolensk'
# 语法检查
& 'E:\godot\Godot_v4.7.2-stable_win64_console.exe' --headless --check-only --script res://scripts/map_view.gd
# 门禁
... --path <proj> -- --selftest      # checkpoint/restore 回退一致
... --path <proj> -- --demo          # 逐格移动 20 → 5 → 3
... --path <proj> -- --demo-unit     # 单位族（铁路 / 装载）
... --path <proj> -- --demo-b1       # 目标格徽标（建造 / 爆破）
... --path <proj> -- --demo-facts    # 控制标记（整盘 + 近景）
... --path <proj> -- --demo-combat   # C：选防御格 → 宣布进攻 → 子步结算
... --path <proj> -- --demo-barrage  # C：炮击入口 → 选炮 → 开炮 → 补给/横移/骰/结果
... --path <proj> -- --regress       # 整回合 T1→T2，写 docs/regress/
```

`--` 之后的参数才是本项目的；Godot 自己的参数在 `--` 之前。

**要截图的入口（`--demo` / `--demo-unit` / `--demo-b1` / `--demo-facts` / `--demo-combat` / `--demo-barrage`）必须窗口模式跑**：`_settle()` 等 `RenderingServer.frame_post_draw`，
`--headless` 下等不到，会卡在"可达 N 格"之后再无输出（不是死锁，是等一帧渲染）。`--selftest` / `--regress` 可以 headless。

## 引擎档位（`--profile`）

`engine_bridge.gd` 启动 node 时固定带 `--profile=<bridge.config.json 的 profile，默认 full>`。

理由：引擎的 `attackPlanRelevant = aiProfile === 'full' && (phase === combat|exploitation)`，而档位按剧本给（只有 `Intro` 是 `full`）。
客户端**不是 AI**，但借的是同一套候选面：传 `baseline` 会让 `state.combat.adjacentDefenderHexes` 在战役剧本里恒空，
结果是地图上根本选不到防御格、也打不了仗。`full` 只影响投影丰富度，规则的裁决仍在 `runAiStep` → store 那一层。

## 引擎路径解析（`engine_bridge.gd::_resolve_runtime`）

1. `res://bin/node.exe` + `res://engine/train-stdio.mjs` + `res://engine/training-runner.mjs` 三件齐全 → **全部用项目内路径**（便携/离线可跑）。
2. 缺任何一件 → 退回 `bridge.config.json`（`D:/OCS/smolensk` + `D:\war game\node-v22.12.0-win64\node.exe`）。

所以：**改了引擎就要重打 bundle**，否则客户端还在跑旧的：

```powershell
cd D:\OCS\smolensk
node scripts\build-training-bundle.mjs                 # web / 开发用
node E:\godot\Smolensk\tools\build-engine-portable.mjs # 便携用（必须重打，否则依赖 pinia/vue/zod 解不到）
```

## 观察字段（渲染只吃这些）

- `observation.turn`（浮点，整数回合）、`phase` / `segment` / `activeSide` / `advanceAvailable` / `awaitingPrompt` / `awaitingOptionIds`
- `observation.entities[]`：`{id, kind, side, libraryId, label, hex{col,row}, steps, mode, re, attack, ar, ma, mobility, mpSpent, fuelled, movementEnded, sp, level, airStatus}`
- `observation.state.mapFacts.controlMarkers`：`[{col,row,side}]` —— 专规 5.0c 胜利格归属（**地图事实**，不是算子、不可选中、不进候选）。
  判据在引擎 store（`victoryControlOf` → `controlOfHex`），客户端只照着画；画在 `facts` 层（`z=0`，扫描图之上、算子之下），
  尺寸 `layout.radius * 0.28`（web `HEX_CHIP_SIZE_RATIO`），贴图 `assets/counters/markers/Neutral_Control_Marker_{B,F}.png`。
  尺寸 `layout.radius * 0.28`（web `HEX_CHIP_SIZE_RATIO`），贴图 `assets/counters/markers/Neutral_Control_Marker_{B,F}.png`。
- `observation.state.move`：`{active, hasStepped, selectedIds, reachableHexes[{col,row,mp,path?}], enemyHexes, candidates, triedUnits, triedTargets}`
  - `mp` = 走到该格的累计 MP（原值，可能带 .5）；`path` = 引擎推荐路径（起点＝当前格、终点＝该格），**画线只能用它，别自己找路**。
- `state.combat`：`{state{step,finished,declaredAttackerArUnitId?}, defenderHex, adjacentDefenderHexes, attackerSupplyConfirmed, defenderSupplyConfirmed, requirement{side,losses,options}, optionLadder, optionCapacity, retreatPlans}`
  —— `adjacentDefenderHexes` 只在 `combat.combat` 环节才有意义（`combat.barrage` 段只认炮兵），客户端据此画红圈。
  —— `arOptions.{attacker,defender}[] = {unitId(运行时实例 id), label(「名字（ARx）」), selected}`：9.6 那一步的可选单位，
     `selected` 是引擎跟 `combatInputs` 比对的结果；**文案用这个 label**，别自己拼「名字+AR」。`combatArUnit` 候选只列未选中的。
  —— `lossPlan`（只在 `step === 'losses'`）`= {canonical:[{unitId,steps}], swapChoices:[{unitId,label}], takerId, ignored}`：
     `canonical` 是 store 的 9.11c 规范分配、`swapChoices` 是「多受的那一点」可改派给谁（9.11a）、
     `ignored` 是 9.11b 超出可承受军力被忽略的点数。状态行照抄这三个数，**不要自己减**。
  —— `extraLoss`（只在 `step === 'retreat'` 且 store 预演非 null）`= {points, choices:[{unitId,label,selected}]}`：
     9.12e 撤退要额外付的损失由谁承受；`choices` 为空即"没得改派"。预演依赖撤退落点选齐，落点没选齐时整块不出现。

- `state.facilities`（F 阶段）：`[{unitId, label, hex}]` —— 此刻可开右键菜单的本方设施
  （判据＝web `mapView.unitActionOptions(id)` 非空，已含 本方 + 本环节闸门 + 动作族 三层过滤）。
  每枚设施在候选里给**两条通道**（`unitOpen` 左键、`contextOpen` 右键），客户端各接各的输入，
  **不许**把两条合并成一个按钮（合并了就分不出左键/右键）。
- `state.contextMenu`（F 阶段）：`null` 或 `{hex, targetId, targetLabel, items:[{key,label,rule,group,disabled}]}` ——
  原样取 web `mapView.contextOptions` 的单目标支。**项文案用 `label`，别自己拼动作名**；`disabled === true` 的项不列（不置灰）。
- `state.barrage`：`{state{step,kind,targetHex,costT}, choices, selectedUnitIds, targetHex, supplyDumpIds, triedTargets, enemyHexes, entryHexes, lossTargets}`
  —— `entryHexes` 是本次给引擎补的「炮击入口格」（store `barrageEntryEligible` 判过）；`step ∈ supply|shifts|dice|outcome|done`。
- `state.panel`：`{kind, step{id,title,why,decision,optional}, steps[]}` —— **会话框那几句话的唯一出处**。
  引擎 `src/ai/training/panel-steps.ts` 直接调 web 版 `src/stores/session-steps.ts::planSessionSteps`（提交 `152d69f1`），
  所以 `title / why / decision` 与 web 逐字同源；`kind ∈ combat|barrage|supply|move|null`（`null`＝本环节无待决，整块隐藏）。
  **客户端不许自己造句**：`action_panel.gd::set_engine_step(kind, step)` 只往 label 里填；改文案去改引擎/web，别改 GDScript。
  `id` 形如 `combat:supply` / `combat:ar:attacker` / `combat:terrain` / `combat:losses` / `barrage:declare` …
- `state.branch` / `state.fuel` / `state.rein` / `state.supply` 等族状态，见 `docs/迁移方案.md`。

## 候选 key 形态（`parse_key()` 解析后 `family/u/side/library/index/extra`）

```
moveBegin:<稳定id>              moveClick:<col>.<row>          moveFinish
moveUndo / moveCancel          ← 6.1 回退（撤销一步 / 取消整次移动），只在 hasStepped 时给
fuelPay:<稳定id>                dumpBlow:<实体id>              overrun:<…>
constructionMarker:<marker>:<col>.<row>                        barrageTarget:<col>.<row>
combatSelect:<col>.<row>        combatBegin                    combatSkip
combatSupply:<side>:<dump…>     combatDeclareAr:<attacker|defender>
combatArUnit:<attacker|defender>:<稳定id>    ← 9.6 换行动值单位（只换预选，宣布仍是 combatDeclareAr）
combatLossTaker:<稳定id|canonical>           ← 9.11a 损失改派（canonical＝回到规范分配）
combatExtraLossTaker:<稳定id>                ← 9.12e 撤退额外损失的承受者（池子取自 extraLoss.choices）
contextOpen:<稳定id>                         ← F 阶段：**右键**这一枚设施＝弹它的动作菜单（web `openUnitContext`）
unitOpen:<稳定id>                            ← F 阶段：**左键**这一枚设施＝选中并开它自己的动作会话（web `openUnitActionAt`）
contextAct:<稳定id>:<菜单key>                ← F 阶段：点菜单里的某一项（web `openContextAction`）；key 原样取 contextMenu.items[].key
contextClose                                 ← F 阶段：收起右键菜单
combatAutoResolve / combatLosses / combatOptions:<retreatHexes>/<lossPoints>
combatRetreatPaths:<…> / combatAdvance
barrageTarget:<col>.<row>       barrageToggleUnit:<稳定id>     barrageBegin / barrageCancel
barrageSupply:<稳定id|none>     barrageShifts / barrageDice / barrageOutcome:[损失分配]
railMove:<稳定id>:<col>.<row>   transportLoad:<稳定id>:<amount> transportUnload:<…>
modeChange / reserveRelease / advance / supplyPlan / supplyRecovery / supplyFeeding
```

单位 id 有两种风格：编制单位是稳定 id `u:soviet:su-xxx:1`；运行中生成的单位是 `u-mwyg…-N`。
**候选 `key` 里是稳定 id，候选 `action.unitId` 里常是运行时实例 id**（同一个单位两套写法）：
显示名字一律从 key 取（`labels_by_id` 只有稳定 id），`action.unitId` 只当下发参数用（而实际下发用的是 key，所以别混）。

## 已踩过的坑（省几小时）

- `OS.execute_with_pipe` 在 4.7 返回 `{stdio, stderr, pid}`，`stdio` 是双向 `FileAccess`。
- `class_name` 在 headless 无编辑器扫描时可能解析不到 → 用 `const Palette = preload("res://scripts/palette.gd")`，且必须写在 `extends` 之后。
- `Dictionary.get()` 返回 Variant；`hex.col` 是 float，直接拼字符串会出 `13.0.5.0`，必须 `int()`。
- 引擎 bundle 默认把 `pinia/vue/zod` externalize，脱仓库跑不起来 → 用 `tools/build-engine-portable.mjs`。
- C 阶段两个**引擎侧自锁**（客户端怎么点都不会有反应，先查引擎再查 UI）：
  1) `candidates.ts` 把 `barrageTarget/barrageBegin` 压在 `barrage.state !== null` 里，而 state 只有 `barrageBegin` 之后才建；
  2) 战役剧本 `aiProfile = baseline` ⇒ `state.combat.adjacentDefenderHexes` 恒空。两者已在引擎 `438a5989` 修掉（`entryHexes` + `--profile`）。
- `barrageOutcome` 必须两条都给（零损失 / 按目标分配）：10.0a 对 `noLossExpected` 的目标会拒「硬塞损失」那条。
- `declareAr` 是**两步**（9.6 守方后宣布）：重复点攻方会 `info.ok=true` 但 `state.step` 不动，看着像死循环。
- GitHub 直连下载卡死时走 `gh-proxy.com` 镜像。

## 交付形态

`tools/make-dist.ps1` 产出 `dist/smolensk-godot/`：Godot 可执行 + `project/`（含 `bin/node.exe`、`engine/`）+ `启动.bat`。
目标机不需要装 Node、不需要装 Godot、不需要 `D:\OCS`。导出模板未安装（`export_templates` 无版本子目录），所以走"便携文件夹 + bat"而不是 `--export-release`。
