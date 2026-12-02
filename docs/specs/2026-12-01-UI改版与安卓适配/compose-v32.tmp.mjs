import fs from 'node:fs'
import { chromium } from 'playwright-core'
const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const SHOTS = DIR + '/shots'
const d = (f) => 'data:image/png;base64,' + fs.readFileSync(SHOTS + '/' + f).toString('base64')
const items = [
  ['v32-右键菜单定任务.png', 'p127 右键 19.28：射击三项 + 空军任务两项，不满足的整项不出现'],
  ['v32-选择编队分栏.png', 'p128 选择编队（1/3）：按飞机所在格分栏，栏头＝格号＋基地级别'],
  ['v32-轰炸结算.png', 'p129 任务结算（2/3）：防空 14.4 / 拦截 14.3 / 掷骰命中 / 敌损失分配'],
  ['v32-返航三目的地.png', 'p130 返航（3/3）：返回基地 / 地图外盒 / 转场，地图高亮可降机场'],
  ['v32-低空结算.png', 'p131 低空扫射 14.7d：单机、观察员、防空、命中'],
  ['v32-破交结算.png', 'p132 破交 14.8：战果是运输破坏标记 14.8c'],
  ['v32-空运结算.png', 'p133 空运 14.9：卸货、装载 SP、超限例外 14.9f'],
  ['v32-空投结算.png', 'p134 空投 14.10：早 ≥2、逐件 2 骰、投成／散落／损失'],
  ['v32-扫荡结算.png', 'p135 战机扫荡 14.6：只空战，对地不掷'],
  ['v32-基地转移选编队.png', 'p136 基地转移 14.11：转场任务双倍航程 88，普通降落只到 44'],
  ['v32-拦截结算.png', 'p137 拦截 14.5：防守方，14.3e-B 点名空战'],
  ['v32-援军落下压暗.png', 'p138 当日援军：落下两枚，窗里原地压暗，不抽走不重排'],
  ['v32-援军点灰回手.png', 'p139 当日援军：点压暗那张即回窗，地图堆叠 4/4 → 3/4'],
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
const p = await b.newPage({ viewport: { width: 2700, height: 2100 }, deviceScaleFactor: 1 })
await p.goto('file:///' + encodeURI(DIR + '/gallery-v32.tmp.html'))
await p.waitForTimeout(1200)
await (await p.$('#sheet')).screenshot({ path: SHOTS + '/v32-空军任务十三态总览.png' })
await b.close()
console.log('ok')
