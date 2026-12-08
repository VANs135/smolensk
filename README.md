# OCS 斯摩棱斯克 · 电子裁判台

OCS《斯摩棱斯克》（Smolensk: Barbarossa Derailed, OCS #17）的兵棋推演程序：掷骰、查表、路径与补给追溯、状态记录交由引擎完成，玩家只做决策与反应。

- 规则底本：OCS 系列规则 v4.3 + Smolensk 专规 Living Rules 1.1
- 对局形态：单地图、19 回合（1941/7/8–9/8）；同机热坐、双人房联机、2v2 四席团队房、AI 席（PVE）
- 生产形态：静态前端为唯一主体；跨设备联机另起**可选**的房间中继 `server/online-room-relay.mjs`，不配地址时自动退回同浏览器双标签的本机通道

## 快速开始

```bash
npm ci          # 按 package-lock.json 安装依赖
npm run dev     # 开发服务器 http://127.0.0.1:5173
npm run build   # 构建到 dist/
npm run check   # 门禁九关：lint → format → typecheck → 端口 → 条款号 → 失败文案 → TDZ → 算子数据 → test:fast → arch
```

打包发布（dist + 静态服务器 + 双击启动脚本）：

```bash
npm run pack
npm run serve:dist
```

改「看得见的东西」（贴图、标记、面板样式）时的实证入口——开生产包、进对局、按需操作并截图：

```bash
npx vite build --outDir dist
npm run probe:ui -- --out shot.png            # 另见 --preset / --zoom / --steps
```

`npm run check` 是本地门禁；push / PR 上由 `.github/workflows/check.yml` 跑同一条命令。
AI 对打回归（`tests/flows/ai-selfplay.test.ts`）当前有既有红灯、已从门禁排除，见 `docs/开发文档.md` §7.3。

## 联机与 AI

**联机**：开始台进「联机大厅」，房主设房名/密码/阵营建房，客人凭密码加入；2v2 团队房固定四席（`axis-hoth` / `axis-guderian` / `soviet-western` / `soviet-reserve`），每席独立凭证、按窗口席交棒。

- 默认通道是**同浏览器双标签**（`localStorage` 房间表，不是跨设备联机）。
- 跨设备要起中继并注入地址：

```bash
PORT=8787 ROOMS_FILE=/var/lib/ocs-online/rooms.json node server/online-room-relay.mjs
VITE_ONLINE_ROOM_URL=https://rooms.example.com npm run build
```

中继只存**不透明 JSON** + `seq` CAS，不做服务端反作弊；接口、席位与窗口/初设/增援交棒契约见 [docs/online/README.md](docs/online/README.md)。

**AI**：`src/ai/policy.ts` 只吃只读快照、只吐一个动作，`driver.ts` 只调既有 store 提交入口；单机棋桌循环在 `src/views/ai-play.ts`，团队 PVE 席位循环在 `src/views/use-team-pve-seats.ts`。训练侧有独立的无 UI 单步环境与版本化观测契约：

```bash
npm run build:train     # 生成 .training-bundle/
npm run train:stdio     # stdio 单步交接（Python 侧驱动）
npm run collect:ai      # 采集对局样本
```

交接面与奖励边界见 [docs/训练对接.md](docs/训练对接.md)。

## 安卓安装包（触摸屏）

盘面是手机/平板上"摊开看"的东西，故提供安卓壳：Capacitor 包一层 WebView，
产物是可直接侧载的 `release/SmolenskOCS-v<版本>-android.apk`。

```bash
npm run android:apk     # build → cap sync → gradle assembleRelease → 搬到 release/
```

首次构建需要本机具备 **JDK 21** 与 **Android SDK**（`platforms;android-35` +
`build-tools;35.0.0`）。JDK 必须是 21：`@capacitor/android` 7.6 的库以 Java 21 编译，
17 会在编译期报「无效源发行版: 21」：

```bash
export JAVA_HOME=<jdk21 目录>
export ANDROID_HOME=<android sdk 目录>
# 也可写进 android/local.properties：sdk.dir=<android sdk 目录>（该文件不入库）
```

签名用本地自签密钥 `android/keystore/ocs-release.jks`（口令在
`android/keystore.properties`，两者都**不入库**）。换机器打包时这两样要一起带走，
否则签名不一致，只能卸载重装——而卸载会连同 WebView 域里的存档一起清掉。

桌面端不受影响：`src-tauri/` 原样保留，`npm run tauri:build` 仍出 Windows 安装包；
网页端就是 `npm run build` 出来的 `dist/`。三端共用同一份前端产物。

触摸端与鼠标端的差异（同一套代码、按 `pointer` 类型分派）：

| 操作         | 鼠标 / 桌面 | 触摸屏                                  |
| ------------ | ----------- | --------------------------------------- |
| 打开单位菜单 | 右键        | **长按 500ms**                          |
| 地图缩放     | 滚轮        | **双指捏合**（同时可拖）                |
| 平移地图     | 左键拖动    | 单指拖动                                |
| 控件命中区   | 36 / 28px   | 46 / 36px（`@media (pointer: coarse)`） |

安卓壳还会在根元素挂 `data-platform="android"`，启用 `src/styles/android.css` 的
Material 3 触摸皮肤：48dp 命中区、底部导航（选中药丸）、抽屉/初设队列转底部 sheet、
地图缩放转右下 FAB、安全区让位。桌面与手机浏览器不命中这段样式。

实现落点：`src/shared/long-press.ts`（长按判定与 `v-long-press` 指令）、
`src/render/viewport.ts#pinchViewport`（捏合几何）、`src/components/map/MapCanvas.vue`
（地图侧接线）、`src/styles/base.css` 与 `src/styles/tokens.css`（触摸基线）。

## 技术栈

TypeScript（strict）· Vue 3（组合式 API）· Vite · Pinia · Canvas 2D 自绘 · Zod · Vitest。

依赖方向固定为 `components/views → stores → engine`，`render/` 只读引擎输出，`net/` 只搬运房间状态、`ai/` 只读快照并调用既有提交入口；`engine/` 不引 Vue/Pinia/store/DOM，随机一律走 `engine/rng.ts`（种子可重放）。完整约定见 [CODE_SPEC.md](CODE_SPEC.md)。

## 目录

```
src/engine/   规则内核（纯 TS）
src/data/     JSON 数据 + Zod schema + 唯一加载入口
src/render/   Canvas 绘制与命中检测
src/stores/   Pinia 状态与投影（workbench 为 facade + 各域 domain 工厂）
src/components/  Vue 组件
src/views/    布局视图 + 轻量视图路由（不引 vue-router）
src/net/      房间通道（HTTP 中继 / 同浏览器本机）
src/ai/       决策策略、提交驱动与训练投影
server/       可选的联机房间中继（Node，单文件）
public/       地图、算子图档、字体等运行时素材
scripts/      数据同步/校验、发布打包、静态服务器、训练包
tests/        引擎规则用例、数据校验、固定种子整局回归
docs/         方案、清单与修改记录（联机部署见 docs/online/）
```

**第一次接触本项目，先读 [开发文档](docs/开发文档.md)**：环境搭建、架构地图、一次点击的完整链路、规则改动 SOP、测试与门禁、存档兼容、构建发版（含安卓）都在那里。

改动前先看 [docs/程序目录与清单.md](docs/程序目录与清单.md)（功能落点）与 [docs/数值修改指南.md](docs/数值修改指南.md)（数值落点）。两者都停在 2026-09/11 的旧口径，联机、AI 与训练三块的落点以本文与开发文档为准。

后续重构顺序、已知缺口及每批验收条件见 [重构计划（已归档）](docs/archive/重构计划.md)。

模块职责、状态所有权与性能优化依据见 [解耦与优化方案（已归档）](docs/archive/解耦与优化方案.md)。

## 仓库口径

以下内容**不入库**：

- `backup/`：手工备份，须逐字节保持原样
- `dist/`、`release/`、`node_modules/`、`coverage/`、`.training-bundle/`：构建与依赖产物
- `.env.local` / `.env.*.local`：本地环境覆盖
- `server/online-rooms.json`：中继本地房间表（含真实对局内容）

素材（地图扫描、算子图）版权归原作出版方所有，仅用于本机推演，请勿再分发。
