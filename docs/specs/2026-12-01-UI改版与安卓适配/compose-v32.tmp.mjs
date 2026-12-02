import fs from 'node:fs'
import { chromium } from 'playwright-core'
const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const SHOTS = DIR + '/shots'
const d = (f) => 'data:image/png;base64,' + fs.readFileSync(SHOTS + '/' + f).toString('base64')
const items = [
  ['v32-右键菜单定任务.png', 'p127 右键 19.28：射击三项 + 空军任务两项，不满足的整项不出现'],
  ['v32-选择编队分栏.png', 'p128 选择编队（1/3）：按飞机所在格分栏，栏头＝格号＋基地级别'],
  ['v32-结算拦截应答.png', 'p129 任务结算 ①拦截应答：等对手开口，14.5 不强制，无应答即越过'],
  ['v32-结算拦截空战.png', 'p130 任务结算 ②拦截空战：双方飞机都列出，14.3e-B 任务方点名迎战'],
  ['v32-结算防空.png', 'p131 任务结算 ③防空：14.4 命中即应用损失，不另开窗'],
  ['v32-结算战果DG.png', 'p132 任务结算 ④战果只 DG：全窗没有交互，只剩一枚确认'],
  ['v32-结算战果扣兵力.png', 'p133 任务结算 ⑤战果带步数：点单位图即扣 1 点，不用 ±'],
  ['v32-返航三目的地.png', 'p134 返航（3/3）：三枚落点横排，点完即压暗＝落点已定'],
  ['v32-返航点灰重选.png', 'p144 返航：点压暗的飞机即恢复待选，重选落点；确认后飞机才真正进入目的地'],
  ['v32-低空结算.png', 'p135 低空扫射 14.7d：同一套分段，单机、观察员、命中'],
  ['v32-破交结算.png', 'p136 破交 14.8：最后一段换成运输破坏标记 14.8c'],
  ['v32-空运结算.png', 'p137 空运 14.9：只有拦截与卸货两段，装载 SP、超限 14.9f'],
  ['v32-空投结算.png', 'p138 空投 14.10：早 ≥2、逐件 2 骰、投成／散落／损失'],
  ['v32-扫荡结算.png', 'p139 战机扫荡 14.6：只有拦截 → 空战两段及战果，无防空无对地'],
  ['v32-基地转移选编队.png', 'p140 基地转移 14.11：转场任务双倍航程 88，普通降落只到 44'],
  ['v32-拦截结算.png', 'p141 拦截 14.5：应答已过，只结算 14.3e-B 点名空战'],
  ['v32-援军落下压暗.png', 'p142 当日援军：落下两枚，窗里原地压暗，不抽走不重排'],
  ['v32-援军点灰回手.png', 'p143 当日援军：点压暗那张即回窗，地图堆叠 4/4 → 3/4'],
  ['v32-炮击付补给.png', 'p145 炮击 10.1b：地图点站＋需付／来源持仓／付后余额'],
  ['v32-战斗付补给.png', 'p146 战斗 9.5/12.4：同样地图点站，攻方全额、守方可半值'],
  ['v32-工事付补给.png', 'p147 工事 16.0b：按 SP 计价同样地图点站，付光即站空'],
  ['v32-炮击付补给-编内卡车.png', 'p148 炮击：改点编内卡车上的 SP，13.2g-B 本编队独用、不卸载'],
  ['v32-修建付补给.png', 'p149 修建 15.2：每级 1 SP，同一套点站与三行数'],
  ['v32-整备付补给.png', 'p150 整备 15.1：每基地 1 T，盒内 0 T 不进此步'],
  ['v32-炮击发起.png', 'p151 炮击 10.1a：只定目标格与参炸单位，取消只在这一窗'],
  ['v32-炮击战果.png', 'p153 炮击 10.0a：横移与骰面已自动，目标格单位更多的玩家点选承受'],
  ['v32-补给阶段选单位.png', 'p154 补给阶段 12.6c：单位网格左到右、上到下，点一个进它自己的付补给'],
  ['v32-补给阶段付补给.png', 'p155 补给阶段 12.6c：同一支付条，可达逐单位算，卡车本编队独用'],
  ['v32-炮击用缓存.png', 'p156 炮击 21.10：一枚缓存抵 2 T，降不到 0 不找零'],
  ['v32-炮击缓存降列.png', 'p157 炮击 21.10：缓存只抵 2 T，补 1 T 足额或只打降列 8-11'],
  ['v32-炮击缓存降列.png', 'p157 炮击 21.10：点缓存先抵 2 T，再点 36.13 续 1 T，单一支付完成'],
  ['v32-炮击缓存浪费.png', 'p158 炮击：成本 1 T 仍花缓存，溢出的 1 T 白扔，同一枚支付完成'],
  ['v32-炮击缓存浪费.png', 'p158 炮击：成本 1 T 仍花缓存，溢出的 1 T 白扔'],
]
const body = items.map(([f, c]) => `<figure><div class="win"><img src="${d(f)}"></div><figcaption>${c}</figcaption></figure>`).join('')
const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>
html,body{margin:0;background:#0b0c0b;font-family:'Source Han Sans SC','Microsoft YaHei',system-ui,sans-serif}
#sheet{width:2660px;padding:16px 14px 18px;display:flex;flex-wrap:wrap;gap:10px}
figure{margin:0}.win{width:844px;height:390px;overflow:hidden;border:1px solid #2a2f2a}.win img{display:block;width:844px}
figcaption{padding:5px 0 0;font-size:11px;color:#b3bab4}
</style></head><body><div id="sheet">${body}</div></body></html>`
fs.writeFileSync(DIR + '/gallery-v32.tmp.html', html)
const b = await chromium.launch({ channel: 'msedge' })
const p = await b.newPage({ viewport: { width: 2700, height: 2600 }, deviceScaleFactor: 1 })
await p.goto('file:///' + encodeURI(DIR + '/gallery-v32.tmp.html'))
await p.waitForTimeout(1400)
await (await p.$('#sheet')).screenshot({ path: SHOTS + '/v32-空军任务十七态总览.png' })
await b.close()
console.log('ok')
