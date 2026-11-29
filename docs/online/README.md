# 联机（大厅版）

## 当前形态

远程热座 + 全量状态复制，外加一层**公开大厅 + 房间密码**：

- 玩家在大厅先设置自己的显示 ID；房主再设置房间名、房间密码与阵营建房；
- 大厅列表只公开房名、房主/客人 ID、人数、阶段与剧本，**不显示密码、写房令牌或座位凭证**；
- 加入者在大厅选房间、输入房主私下分享的密码，服务端校验后才下发写房令牌；
- 建房响应只把 `hostSecret` 交给房主；客人首次加入时由服务端生成并只把 `guestSecret` 交给该客人。
  公开的显示 ID **不是权限**：同一 ID 但没有对应凭证不能顶替房主或客人座位；
- 每间房固定两人；房主离开会关闭房间，客人离开会释放座位；超过 TTL 未活动的房间自动清理；
- 大厅列表直接找房；不再生成邀请链接，房主把房名与密码私下发给其余玩家。

## 对局协议（房间内容）

房间分三阶段：

- `lobby`：只带协议/数据版本与已选剧本；房主此时去选剧本；
- `setup`：带完整初设现场但 `session.session=null`；双方各自布设本方，按
  `setup.setupSideCursor` 交棒，当前布设方才能写；
- `game`：双方完成初设并开局，房间带完整对局状态。

每个客户端固定一个阵营（`online.mySide`），`setup` / `game` 阶段
`hotseat.viewerSide` 都会被锁住。房间只存一份完整状态，写入用 `seq` CAS、读取用轮询；
**不做服务端反作弊**：玩家可信，服务端只存不透明 JSON。

房间恒为 PVP 外壳：新建 `lobby` 不复制本机旧盘面/会话；进入 `setup` / `game`
强制 `pvp`、`aiSide=null`。

先手判定确认窗仍覆盖每回合 2.3：双方 2d6 骰面、点数、重掷次数与胜者选择先手/后手。
首回合先手由剧本指定，不掷骰。

## 两种通道

### 1. 本机双标签（默认，无后端）

未设置 `VITE_ONLINE_ROOM_URL` 时使用 `LocalRoomTransport`：房间行写进 `localStorage`，
同一浏览器两个标签共享。大厅/密码流程同样可用，但密码只存在本机存储里，不是安全边界。
房间行带 24h TTL：超过 24h 无活动会在列表读取时删除，不再永久占用房名。
这**不是跨设备联机**；主页/棋桌会显示“本机双标签”。

### 2. HTTP 中继（跨设备）

部署 `server/online-room-relay.mjs`：

```bash
PORT=8787 ROOMS_FILE=/var/lib/ocs-online/rooms.json node server/online-room-relay.mjs
```

用 HTTPS 反向代理暴露该端口（静态站点是 HTTPS，浏览器不允许 HTTPS 页面请求 HTTP 中继），
构建时注入地址：

```bash
VITE_ONLINE_ROOM_URL=https://rooms.example.com npm run build
```

也可以给中继直接配证书：

```bash
TLS_CERT=/path/fullchain.pem TLS_KEY=/path/privkey.pem node server/online-room-relay.mjs
```

中继接口：

- `GET /rooms`：大厅列表；只返回公开摘要；
- `POST /rooms`：创建房间，body 含 `name` / `password` / `hostId` / `hostSide` / `state` /
  `stateHash`；服务端用 scrypt 存密码哈希，返回带 `hostSecret` 与令牌的完整房间行；
- `POST /rooms/:code/join`：body 含 `password` / `playerId`，以及重连时的 `hostSecret` 或
  `guestSecret`；校验密码与对应座位凭证后下发令牌；新客人首次加入时响应带 `guestSecret`；
- `GET /rooms/:code` + `x-room-token`：读取最新房间（不含座位凭证）；
  带 `?since=<seq>&sinceUpdatedAt=<iso>` 时，房间自该游标后无变化返回 `204`，不再重复传整包状态；
- `PUT /rooms/:code` + `x-room-token` + `If-Match: <seq>`：CAS 写入；冲突返回
  `409 { latest }`；
- `POST /rooms/:code/leave`：body 含 `password` / `playerId` / 对应座位凭证；双人房房主离开删房、
  客人离开释放座位；团队房只释放该席并把窗口/角色席交同方另一席，四席全空才删房；
- `POST /rooms/:code/window/advance`：2v2 当前窗口席交棒到同方另一席；第二窗口再交棒后
  `segmentDone=true`，有交互时返回 `interactionActive`；
- `POST /rooms/:code/reinforcement/complete`：2v2 B 段由 `reinforcementSeatId` 完成，直接
  `segmentDone=true`；
- `POST /rooms/:code/ready`：2v2 本方初设席确认本方初设完成，非该席返回 `notSetupSeat`；
- `GET /health`：存活与房间数。

`server/online-rooms.json` 是本地房间表，已加入 `.gitignore`；生产建议挂持久卷。
密码不落明文；服务端只保存 `passwordSalt` / `passwordHash`，任何列表/读取接口都不返回它们。
`hostSecret` / `guestSecret` 只在建房/首次加入/对应座位重连的响应里出现，不进入公开摘要。
同一 IP 连续输错密码会触发短时 429；反向代理部署时按 `x-forwarded-for` 识别客户端。
旧版 server 房间行没有 `hostSecret` / `guestSecret`，升级后不会被载入；需要让玩家重新建房。

## 2v2 团队房

大厅建房时可把模式切成「2v2 团队房」，固定四席：

| 席位             | 阵营 | 历史指挥                |
| ---------------- | ---- | ----------------------- |
| `axis-hoth`      | 轴心 | 第3装甲集群（霍特）     |
| `axis-guderian`  | 轴心 | 第2装甲集群（古德里安） |
| `soviet-western` | 苏联 | 西方面军                |
| `soviet-reserve` | 苏联 | 预备方面军              |

- 2v2 只走 HTTP 中继，本机双标签通道仍只支持双人房；
- 建房必须同时选席位，且席位阵营与房主阵营一致；响应只下发房主席的 `seatSecret`；
- 加入必须显式选席；空席直接落座，已占席只能凭该席 `seatSecret` 重连，公开 ID 不是权限；
- `PUT` 除共享 `x-room-token` 外还带 `x-seat-id` / `x-seat-secret`；房间状态里的
  `team.setupSeatId` / `team.turnSeatId` 指向某席时，只有该席能写，否则 `notYourWindow`；
  `team.reinforcementSeatId` 优先于 `turnSeatId`，用于 B 增援单窗口；
- 每席有独立凭证，保存在当前标签 `sessionStorage`；刷新后从大厅重进可选原席「重连」；
- 房主离开时房主身份迁给仍在座第一席（按上表顺序），四席全空才删房；
- 公开房间摘要只带 `mode`、`interceptionMode` 与每席 `seatId/playerId/side/command`，不带任何 secret。

客户端已接通建房、选席加入、四席当前房间卡、席位连接态与窗口/初设/增援/交互闸门；
`POST /window/advance` 由当前窗口席交棒，`POST /reinforcement/complete` 由增援席完成 B 段，
`POST /ready` 由本方初设席确认。`interaction.activeSeatId` 存在时只允许该席写房。
四席未满时房主只能看到等待提示，`PUT` 的 `setup→game` 首包会被 `teamRoomNotFull` 拒绝；
空席不会被指派为初设/增援/首窗/交棒席（同方有已落座玩家时优先交给该席）。
团队房进入棋桌后自动打开团队模式：画 63 格全图线、按归属快照锁住同方另一席的算子，
初设队列显示本席南北计数与平衡池组数，右侧初设面板可逐组改选南北；`OnlineRoomPanel`
提供「完成本席窗口 / 完成增援段 / 确认本方初设」按钮。普通环节首窗按 A/C/E/G 北、
D/F 南起手，同一阵营下一玩家回合反向；战斗时按目标格守方地面单位数固定主守席，
`interaction.step` 记录 9.2 当前步骤，`participantSeatIds` 标出攻方/守方参与席，
`activeSeatId` 随步骤在发起席与主守席间切换，服务端允许当前 active 席写出同 id 的交接。
防空拦截没有“目标主守席”：14.5 的对象是来袭任务，应答席固定为守方北席（任务方轴心 ⇒ `soviet-western`；任务方苏联 ⇒ `axis-hoth`）。默认 `interceptionMode:'primary'` 只问北席：`ask-primary` 一次应答后进入 `done`，由北席提名 1 架或放弃。建房时可选 `interceptionMode:'both'` 恢复两席询问：`ask-primary` 先问固定北席、`ask-secondary` 再问同方另一席；两席各提名 1 架，两席都接受时进入 `choose-interceptor`，由北席在 2 个提名中二选一，实际仍只升空 1 架。`interceptionResponses`、`interceptorSeatId`、`interceptorUnitId` 随交互写入房间；顶栏横幅显示当前步骤、参与席与实际拦截席。
每个玩家回合开始时只重算本方的过线单位：线上保留，3.4 有效期内轴心 `panzerGroup` 冻结，
面板会显示“过线移交 N / 3.4 冻结 N”。本方地面算子画席位环：N 北席（青）、S 南席（橙）、
紫虚环待移交、灰虚环 3.4 冻结；敌方顶牌不透露席位。9.1 选攻方与 9.5b 改名单时，同方另一席的算子可以
加入金框选择集参加本次战斗，战斗仍由当前窗口席发起和结算。

## 使用流程

1. 开始台点「联机大厅」；
2. 设置自己的显示 ID；
3. 房主填房间名、房间密码、选自己执的阵营；2v2 房再选自己的席位与防空拦截应答模式（默认「北席应答」，需要两席协商时选「两席应答」），点「创建房间并选剧本」；
4. 房主进入选剧本页；客人刷新大厅，选中房名、输入密码加入；
5. 房主选剧本并进入初设；房间转 `setup`，客人自动进入棋桌；
6. 初设按剧本的先后手交棒：轮到苏联时客人布苏联，轮到轴心时房主布轴心；当前方点「确认」
   后自动交给下一位。等待方只读，但能看到“某某正在初设”；
7. 两方确认后游标归空：房主面板显示「完成初设」，客人显示“等待房主开局”。房主收束后，
   同一房间从 `setup` 转成 `game`，客人自动进入对局；
8. 双方各自只看到自己阵营、自己的盒与本方可见信息；进入 `setup` / `game` 后切视角入口收起。

## 已知边界

- 初设必须由两位玩家各自完成本方，不能由一人替对方落子；当前布设方未确认时，另一方只读等待。
- 联机 PVP 只列可双人推进的常规剧本；单回合 `1 player turn` 的 Intro 不进入联机列表。
- 先手判定窗只覆盖需要掷骰的常规回合（2.3）；首回合先手由剧本指定、不掷骰。
- 双方必须使用**同一构建 / 同一 `DATA_VERSION`**；协议头不匹配会拒收。
- 全量状态复制是可信对局方案，不是排位/防作弊方案；客户端能读到自己的完整状态（包含对方算子数据），
  战雾只是显示层。用户已接受该边界。
- 房间不保存历史版本；最新状态在房间行里。座位凭证、房间密码与当前房间号保存在当前标签的
  `sessionStorage`：**刷新/同标签重开**会在进入联机大厅时自动恢复上次房间（无需重输密码）；
  **新标签或换设备不会自动带回凭证**，需要重新建房，或由房主在其它标签重新创建。
- 轮询使用 `since` 游标：房间无变化时服务端返回 `204`，不再每 900ms 重传整包状态。
- 自定义 FunctionWeb 中继把房间 best-effort 落盘到系统临时目录（`ROOMS_FILE` 可覆盖）：
  单实例重启可恢复；多实例之间不共享，跨实例仍可能丢房，TTL 仍是兜底清理。
- 房主关闭浏览器而没有点「离开房间」时，房间会保留到 TTL（默认 24h）；本机房间同样按 24h
  无活动清理，不再永久占用房名。房主用同一标签 + 凭证重连后仍可关闭房间。
