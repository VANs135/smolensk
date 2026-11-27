extends RefCounted

## 视觉令牌 —— 直接取自 web 版 src/styles/tokens.css 与 render/map-render.ts 的 MAP_PALETTE
## 目的：Godot 客户端与 web 版共用同一套"暖纸底 + 墨色文字 + 暗红强调 + 橄榄绿第二强调"，
## 不另造颜色，改一处两边观感一致。

const PAPER := Color("#f2efe7")
const PANEL := Color("#f8f5ee")
const RAISED := Color("#e9e4d9")
const INK := Color("#26231e")
const MUTED := Color("#6b665c")
const LINE := Color("#d5cfc2")
const TEAL := Color("#2f6b5f")

## 选中/悬停：web 版 MAP_PALETTE.highlight
const HIGHLIGHT := Color("#8c2f22")
## 可达格：web 版 MAP_PALETTE.dragPath（可达＝绿）
const REACHABLE := Color("#2f7d4f")
## 走不通/敌军格：web 版 MAP_PALETTE.dragPathBlocked
const BLOCKED := Color("#b3261e")
## 格网：web 版 EDGE_BAND_IDLE_STROKE（暖灰）
const GRID := Color("#b3aa93")

## 字号档位 —— 照 web tokens.css 的 --text-xs/sm/base/lg/xl（12 / 14 / 16 / 18 / 22）
## 界面里一律引用档位，不写裸数字；地图画布上的字按缩放走自己的倍率，不在此列。
const FS_XS := 12
const FS_SM := 14
const FS_BASE := 16
const FS_LG := 18
const FS_XL := 22

## 圆角档位 —— web tokens.css --radius-sm 3 / md 4 / lg 8（dock 收到 6 更贴纸面）
const RADIUS_SM := 3
const RADIUS_MD := 4
const RADIUS_LG := 6

