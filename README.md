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
- **「结束移动」**：移动中面板出这个按钮（即 `moveFinish`），不用去候选列表里找；`Esc` 同效。
- **单位动作（铁路/装载）**：点这类单位时**只选中、不自动开拔**（铁路与常规移动二选一，代劳会把选项吃掉），
  右栏"单位动作"区第一项是"常规移动"，其余条目（`铁路运输 → 13.5`、`装载 2 SP`）点一下即下发；
  铁路目的地格会画"铁"徽标——只在选中该单位时画，点它就是运这个单位。
- **地图落子（逐格）**：左键点自己的算子 → 下发 `moveBegin`；引擎回 `move.reachableHexes` 后地图上把可达格染绿；
  点一格 → `moveClick:<col>.<row>`，**引擎按该段路径扣 MP**，余量还在就把新的可达格重新染绿、可以继续点；
  `Esc`（或面板里的 `moveFinish`）结束该单位移动。
- 同格有多枚算子时，被引擎拒过（如 12.5a 未加油）的单位会被记住，**再点一次自动换下一枚**，不必猜是谁不能动。
- **加油要在开拔之前**（实测）：`fuelPay` 先付 → 再点该格 → `moveBegin` 成功（本例 21 格可达）。
  反过来（先点被 12.5a 拒、再加油、再点）本段内救不回来——引擎 `move.triedUnits` 是策略层记账（`driver.ts` 每次 moveBegin 都记，含被拒），
  `candidates.ts` 据此过滤，候选不再出现。UI 会如实提示"本段已尝试过开拔，advance 或 restore 后才会重新出现"，不会装作点了没反应。
- 引擎的拒绝原因原样透传到底部状态行（例：`不能移动：Ge 10.Pz 10 MC 不能开拔：未加油，不能消耗 MP（12.5a）`）。
- 右侧面板列出引擎当前给出的候选动作（`candidates`），点一条即下发 `step`；
  移动中面板会隐藏逐格 `moveClick`（改在地图上点绿格），只留收尾动作。
- 「存档点 / 回退」对应 `checkpoint` / `restore`。

配色不另起一套：`scripts/palette.gd` 直接取 web 版 `--color-command-*` 令牌与 `MAP_PALETTE`
（暖纸底 `#f2efe7`、墨色 `#26231e`、暗红 `#8c2f22`、可达绿 `#2f7d4f`、走不通 `#b3261e`），
所以 Godot 版与 web 版观感同源，改一处两边一致。

## 版本控制

本目录是**独立仓库、分支 `godot`**，`D:\OCS\smolensk` 只作为只读备份与上游参考：

```
remote upstream → D:\OCS\smolensk（push 已置为 DISABLED，避免误写备份）
```

## 已知限制

- 只接了"候选动作下发"这一层：回合/阶段推进靠候选里的 `advance`，还没有独立的阶段快捷键与提示流。
- 移动依赖引擎侧的一处修复：`src/ai/driver.ts` 原本在第一步之后把 `reachableHexes` 清空（性能取舍），
  导致客户端落一步就看不到 `moveClick` 候选，看起来像"一次落点即结束"。规则层 `reachableForMove`
  一直按 `ma - spentMp` 过滤，本就支持逐格。修复在引擎仓库分支 `fix/training-reachable-after-step`（`f761da69`），
  **改了 `driver.ts` 就必须重打 bundle**：`node scripts/build-training-bundle.mjs`；用旧 bundle 会退回旧行为。
- 地图配色仅覆盖可达格与选中环；河流/道路/铁路线、控制标记、建造标记仍由扫描图本体表达。
- 换剧本或种子只改 `bridge.config.json` 后重启。
- 引擎随 Godot 一起起停；引擎侧崩溃会在底部状态栏报错，不自动重启。
- Node 依赖：本项目用 `D:\war game\node-v22.12.0-win-x64\node.exe`，路径写在 `bridge.config.json`。

## 下一步（按需）

1. 阶段/回合推进 UI：把 `advanceAvailable`、`awaitingPrompt`、`control.requirement` 变成显式按钮与提示。
2. 战斗/炮击地图选目标：契约已查清（`candidates.ts` 里炮击候选只在 `snapshot.barrage.state !== null` 生成，
   入口是先点敌方格 `barrageTarget` → `barrageBegin`；战斗是 `combatSelect` → `combatBegin`）。
   但 scenario 1 / T1 实测 `combat.barrage` 与 `combat.combat` 段**没有射程内目标、无相邻守方**，一条相关候选都没出，
   所以暂不实现——等有接触的盘面再按源码契约接，避免写一段无法验证的交互。
3. 移动路径线（web 版 `dragPath` / `dragPathBlocked`）：拖动预演路线，属锦上添花。
4. 打包时把 node 运行时和 `.training-bundle` 一起带走，做成免装环境。







