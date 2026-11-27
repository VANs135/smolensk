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
| `scripts/layers.gd` | 三个绘制层：格网 / 覆盖层（选中环、堆叠角标、补给筹码） |
| `bridge.config.json` | node 路径、引擎目录、剧本号、种子 |
| `addons/godot_ai/` | Godot AI 4.4.2 插件 |
| `_captures/` | 自动化截图（`-- --capture` 生成） |

## 运行

编辑器：Godot 4.7.2 → 导入 `E:\godot\Smolensk` → F5。
命令行：`E:\godot\Godot_v4.7.2-stable_win64.exe --path E:\godot\Smolensk`

操作：滚轮缩放 / 中键·右键拖拽 / 左键选格（右侧列该格全部单位）/ R 重新拉取引擎状态。
右侧面板列出引擎当前给出的候选动作（`candidates`），点一条即下发 `step`；
上方的「存档点 / 回退」对应 `checkpoint` / `restore`。

## 版本控制

本目录是**独立仓库、分支 `godot`**，`D:\OCS\smolensk` 只作为只读备份与上游参考：

```
remote upstream → D:\OCS\smolensk（push 已置为 DISABLED，避免误写备份）
```

## 已知限制

- 只接了"候选动作下发"这一层：回合/阶段推进靠候选里的 `advance`，还没有独立的阶段快捷键与提示流。
- 换剧本或种子只改 `bridge.config.json` 后重启。
- 引擎随 Godot 一起起停；引擎侧崩溃会在底部状态栏报错，不自动重启。
- Node 依赖：本项目用 `D:\war game\node-v22.12.0-win-x64\node.exe`，路径写在 `bridge.config.json`。

## 下一步（按需）

1. 阶段/回合推进 UI：把 `advanceAvailable`、`awaitingPrompt`、`control.requirement` 变成显式按钮与提示。
2. 地图上直接落子：点算子 → 高亮 `move.reachableHexes` → 点落点生成 `move` action（现在只能从候选列表点）。
3. 打包时把 node 运行时和 `.training-bundle` 一起带走，做成免装环境。
