# Smolensk OCS · Godot 客户端（桥接版）

把 `D:\OCS\smolensk` 这套 Vue/TS 工程的**规则内核**原样复用，Godot 只做显示层：
地图、算子、状态全部来自活引擎的实时输出，规则一行没改。

## 进程链

```
Godot（本项目）
  └─ engine_bridge.gd（工作线程，双向管道）
       └─ node D:\OCS\smolensk\scripts\train-stdio.mjs --scenario=1 --seed=…
            └─ .training-bundle/training-runner.mjs（预编译引擎，7.6MB）
```

协议是工程里**已经存在**的 `ocs-train-stdio/1`（逐行 JSON）：`ping / reset / observe / candidates / step / snapshot / checkpoint / restore / close`。
本项目用到 `reset / observe / step / checkpoint / restore`：右侧面板点候选动作即下发 `step`（带候选 key），
存档点与回退走 `checkpoint` / `restore`，所以引擎状态被改坏可以直接倒回上一存档。

## 目录

| 路径 | 内容 |
|---|---|
| `data/` | 18 个标定与规则 JSON（map-config 标定封版 / map-layers 2156 格 / units / scenario-setup …） |
| `assets/map/` | 地图扫描图 6027×3953 |
| `assets/counters/` | 算子 919 张（axis 440 / soviet 418 / markers 58） |
| `scripts/map_layout.gd` | 六角格几何，逐条对齐 `src/render/map-layout.ts`、`src/engine/hex-geometry.ts` |
| `scripts/engine_bridge.gd` | Node 桥接客户端（线程 + 双向管道 + 命令队列 + step/checkpoint/restore） |
| `scripts/map_view.gd` | 场景主控：铺地图、摆算子、HUD、缩放平移、选格、下发动作 |
| `scripts/action_panel.gd` | 右侧面板：该格单位清单 + 候选动作按钮 + 存档点/回退 |
| `scripts/phase_bar.gd` | 阶段条：回合/阶段（中文＋引擎原值）/当前方 + `advance` 主按钮 + 最近两步日志 |
| `scripts/layers.gd` | 三个绘制层：格网 / 覆盖层（可达格高亮、选中环、堆叠角标、补给筹码） |
| `scripts/palette.gd` | 视觉令牌，颜色逐一取自 web 版 `tokens.css` 与 `MAP_PALETTE` |
| `assets/fonts/` | web 版 5 个 TTF（Outfit / InstrumentSans / IBMPlexMono），备用 |
| `bridge.config.json` | node 路径、引擎目录、剧本号、种子 |
| `addons/godot_ai/` | Godot AI 4.4.2 插件 |
| `_captures/` | 自动化截图（`-- --capture` 生成） |

## 运行

编辑器：Godot 4.7.2 → 导入 `E:\godot\Smolensk` → F5。
命令行：`E:\godot\Godot_v4.7.2-stable_win64.exe --path E:\godot\Smolensk`

操作：

- 阶段条（左上）：`T1 · 移动` + `换模式与移动（movement.modeAndMovement）` + 当前方，右侧**「推进阶段」**主按钮即 `advance`；
  候选里没有 `advance` 时按钮自动禁用并标出"本段待处理"。引擎给盘面提问时会显示 `⚠ 待回答：…（N 个选项）`。
  日志行滚动最近两步（长实体 id 已压缩，完整原文在右侧面板）。
- 滚轮缩放 / 中键·右键拖拽平移 / R 重新拉取引擎状态。
- **目标格动作**：候选自带六角格的族（建造标记 `造`、爆破补给堆 `爆`、突袭 `冲`，将来的炮击 `炮`/战斗 `战`）
  会在该格画一枚小徽标，**点该格即下发**对应候选 key；同格多条时先发第一条并在状态行注明条数。
- 一键门禁：`--regress` 从 reset 跑到回合翻面，输出 `_captures/regress-T1_0.json`（同一 seed 两次必须逐字节一致）。
- **选中算子卡**（照 web 版）：点己方算子，右栏给整张卡 —— `名字 @ 格` / `A AR MA · 机动 · RE · 燃料` /
  `已耗 MP / MA · 模式 · 步`；同格其它单位只给一行压缩信息。
- **圈内数字＝累计 MP（6.1a）**：可达格里的小数字是走到那格的累计 MP（引擎原值，0.5 照写，不在本地换算）。
- **悬停预演路径**：移动中把鼠标停在某个可达格上，会画出引擎给的那条推荐路径（绿线 + 终点圆点）。
  路径来自 `move.reachableHexes[].path`（引擎 `1898e82a` 投影），**地图端不重算**；停在不属于可达集的格上不画线。
- **「结束移动」**：移动中面板出这个按钮（即 `moveFinish`），不用去候选列表里找；`Esc` 同效。
- **单位动作（铁路/装载）**：点这类单位时**只选中、不自动开拔**（铁路与常规移动二选一，代劳会把选项吃掉），
  右栏"单位动作"区第一项是"常规移动"，其余条目（`铁路运输 → 13.5`、`装载 2 SP`）点一下即下发；
  铁路目的地格会画"铁"徽标——只在选中该单位时画，点它就是运这个单位。
- **地图落子（逐格）**：左键点自己的算子 → 下发 `moveBegin`；引擎回 `move.reachableHexes` 后地图上把可达格染绿；
  点一格 → `moveClick:<col>.<row>`，**引擎按该段路径扣 MP**，余量还在就把新的可达格重新染绿、可以继续点；
  `Esc`（或面板里的 `moveFinish`）结束该单位移动。
- 同格有多枚算子时，被引擎拒过（如 12.5a 未加油）的单位会被记住，**再点一次自动换下一枚**，不必猜是谁不能动。
- **加油要在开拔之前**（实测）：`fuelPay` 先付 → 再点该格 → `moveBegin` 成功（本例 21 格可达）。
  反过来（先点被 12.5a 拒、再加油、再点）现在也能救回来：`fuelPay` 成功会把该单位从 `triedUnits` 解冻，
  实测 `tried 1 → 加油 → tried 0、moveBegin 回到候选 → 再开拔 47 格可达`（与 web 版一致）。
- 引擎的拒绝原因原样透传到底部状态行（例：`不能移动：Ge 10.Pz 10 MC 不能开拔：未加油，不能消耗 MP（12.5a）`）。
- 右侧面板列出引擎当前给出的候选动作（`candidates`），点一条即下发 `step`；
  移动中面板会隐藏逐格 `moveClick`（改在地图上点绿格），只留收尾动作。
- **控制标记（专规 5.0c）**：胜利格归谁由引擎投出（`state.mapFacts.controlMarkers`），地图上画 `Neutral_Control_Marker_B/F.png`（轴心 B、苏军 F），
  尺寸按 web 的 `0.28 × 六角半径`；它是地图事实——不可选中、不占候选、算子压在它上面。核对用 `--demo-facts`。
- 「存档点 / 回退」对应 `checkpoint` / `restore`。
- **图例**（左上阶段条上的「图例」按钮）：dock 面板，内容取 `data/charts-tec.json` 的 `tec.legend`（TEC 表自带的四条符号说明），
  数据读不到会如实报错；地形数值仍以 `tec.features` 为准，面板不重写数值。
- 字号与圆角不写裸数字：`scripts/palette.gd` 的 `FS_XS/FS_SM/FS_BASE/FS_LG/FS_XL`（12/14/16/18/22）与 `RADIUS_SM/MD/LG`，对应 web `tokens.css` 的 `--text-*` / `--radius-*`。

配色不另起一套：`scripts/palette.gd` 直接取 web 版 `--color-command-*` 令牌与 `MAP_PALETTE`
（暖纸底 `#f2efe7`、墨色 `#26231e`、暗红 `#8c2f22`、可达绿 `#2f7d4f`、走不通 `#b3261e`），
所以 Godot 版与 web 版观感同源，改一处两边一致。

## 版本控制

本目录是**独立仓库、分支 `godot`**，`D:\OCS\smolensk` 只作为只读备份与上游参考：

```
remote upstream → D:\OCS\smolensk（push 已置为 DISABLED，避免误写备份）
```

## 免装交付（D 阶段）

```powershell
# 1) 重打便携引擎（引擎仓库改了 driver/policy 就必须重打，否则客户端还在跑旧 bundle）
cd D:\OCS\smolensk
node E:\godot\Smolensk\tools\build-engine-portable.mjs
# 2) 出免安装文件夹
powershell -File E:\godot\Smolensk\tools\make-dist.ps1
```

产物 `dist\smolensk-godot\`（约 298MB）：

```
Godot_v4.7.2-stable_win64.exe / _console.exe   启动器（导出模板缺失，所以直接带引擎二进制）
project\                                        项目本体（含 bin\node.exe + engine\ 便携引擎 + .godot\imported）
启动.bat                                        双击即跑（GUI） 
启动-日志.bat                                   带控制台日志，排障用
```

目标机只需要 Windows x64：不装 Node、不装 Godot、不需要 `D:\OCS`。
引擎路径解析在 `scripts/engine_bridge.gd::_resolve_runtime`：项目内三件齐 → 全走项目内；缺件才退回 `bridge.config.json`。

## 已知限制

- 只接了"候选动作下发"这一层：回合/阶段推进靠候选里的 `advance`，还没有独立的阶段快捷键与提示流。
- 移动依赖引擎侧的一处修复：`src/ai/driver.ts` 原本在第一步之后把 `reachableHexes` 清空（性能取舍），
  导致客户端落一步就看不到 `moveClick` 候选，看起来像"一次落点即结束"。规则层 `reachableForMove`
  一直按 `ma - spentMp` 过滤，本就支持逐格。修复在引擎仓库分支 `fix/training-reachable-after-step`（`f761da69`），
  **改了 `driver.ts` 就必须重打 bundle**：`node scripts/build-training-bundle.mjs`；用旧 bundle 会退回旧行为。
- 地图配色仅覆盖可达格与选中环；河流/道路/铁路线、控制标记、建造标记仍由扫描图本体表达。
- 换剧本或种子只改 `bridge.config.json` 后重启。
- 引擎随 Godot 一起起停；引擎侧崩溃会在底部状态栏报错，不自动重启。
- Node 运行时：优先用项目内 `bin\node.exe`（便携包）；只有缺件时才用 `bridge.config.json` 里的 `D:\war game\node-v22.12.0-win-x64\node.exe`。
- `--demo*` 这类要截图的入口**必须窗口模式**跑：`_settle()` 等 `RenderingServer.frame_post_draw`，`--headless` 下等不到会卡住。

## 下一步（按需）

1. 阶段/回合推进 UI：把 `advanceAvailable`、`awaitingPrompt`、`control.requirement` 变成显式按钮与提示。
2. 战斗/炮击地图选目标：契约已查清（`candidates.ts` 里炮击候选只在 `snapshot.barrage.state !== null` 生成，
   入口是先点敌方格 `barrageTarget` → `barrageBegin`；战斗是 `combatSelect` → `combatBegin`）。
   但 scenario 1 / T1 实测 `combat.barrage` 与 `combat.combat` 段**没有射程内目标、无相邻守方**，一条相关候选都没出，
   所以暂不实现——等有接触的盘面再按源码契约接，避免写一段无法验证的交互。
3. 移动路径线（web 版 `dragPath` / `dragPathBlocked`）：拖动预演路线，属锦上添花。
4. ~~打包时把 node 运行时和 `.training-bundle` 一起带走，做成免装环境~~ → 已完成（见上「免装交付」）。
5. 存档文件化：`checkpoint` 目前只在内存里留一份，落盘/命名存档还是候选动作之外的东西（引擎没给对应命令）。







