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
... --path <proj> -- --selftest     # checkpoint/restore 回退一致
... --path <proj> -- --demo         # 逐格移动 20 → 5 → 3
... --path <proj> -- --demo-unit    # 单位族（铁路 / 装载）
... --path <proj> -- --demo-b1      # 目标格徽标
... --path <proj> -- --regress      # 整回合 T1→T2，写 docs/regress/
```

`--` 之后的参数才是本项目的；Godot 自己的参数在 `--` 之前。

**要截图的入口（`--demo` / `--demo-unit` / `--demo-b1`）必须窗口模式跑**：`_settle()` 等 `RenderingServer.frame_post_draw`，
`--headless` 下等不到，会卡在"可达 N 格"之后再无输出（不是死锁，是等一帧渲染）。`--selftest` / `--regress` 可以 headless。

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
- `state.combat` / `state.barrage` / `state.branch` / `state.fuel` / `state.rein` / `state.supply` 等族状态，见 `docs/迁移方案.md`。

## 候选 key 形态（`parse_key()` 解析后 `family/u/side/library/index/extra`）

```
moveBegin:<稳定id>              moveClick:<col>.<row>          moveFinish
fuelPay:<稳定id>                dumpBlow:<实体id>              overrun:<…>
constructionMarker:<marker>:<col>.<row>                        barrageTarget:<col>.<row>
railMove:<稳定id>:<col>.<row>   transportLoad:<稳定id>:<amount> transportUnload:<…>
modeChange / reserveRelease / advance / supplyPlan / supplyRecovery / supplyFeeding
```

单位 id 有两种风格：编制单位是稳定 id `u:soviet:su-xxx:1`；运行中生成的单位是 `u-mwyg…-N`。
候选归属先按 key 里的稳定 id 认，认不出再退回 `action.unitId`。

## 已踩过的坑（省几小时）

- `OS.execute_with_pipe` 在 4.7 返回 `{stdio, stderr, pid}`，`stdio` 是双向 `FileAccess`。
- `class_name` 在 headless 无编辑器扫描时可能解析不到 → 用 `const Palette = preload("res://scripts/palette.gd")`，且必须写在 `extends` 之后。
- `Dictionary.get()` 返回 Variant；`hex.col` 是 float，直接拼字符串会出 `13.0.5.0`，必须 `int()`。
- 引擎 bundle 默认把 `pinia/vue/zod` externalize，脱仓库跑不起来 → 用 `tools/build-engine-portable.mjs`。
- GitHub 直连下载卡死时走 `gh-proxy.com` 镜像。

## 交付形态

`tools/make-dist.ps1` 产出 `dist/smolensk-godot/`：Godot 可执行 + `project/`（含 `bin/node.exe`、`engine/`）+ `启动.bat`。
目标机不需要装 Node、不需要装 Godot、不需要 `D:\OCS`。导出模板未安装（`export_templates` 无版本子目录），所以走"便携文件夹 + bat"而不是 `--export-release`。
