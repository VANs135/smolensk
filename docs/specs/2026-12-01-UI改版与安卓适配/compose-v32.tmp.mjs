import fs from 'node:fs'
import { chromium } from 'playwright-core'
const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const SHOTS = DIR + '/shots'
const d = (f) => 'data:image/png;base64,' + fs.readFileSync(SHOTS + '/' + f).toString('base64')
const items = [
  ['v32-右键菜单定任务.png', 'p127 右键 19.28：射击三项 + 空军任务两项，不满足的整项不出现'],
  ['v32-轰炸四步窗.png', 'p128 空军轰炸 14.7b：第一步在窗里选机，四步、不吃补给'],
  ['v32-低空扫射三步.png', 'p129 低空扫射 14.7d：选机即单机，观察员 + 天气'],
  ['v32-破交铁路格.png', 'p130 破交 14.8：先选机，目标铁路格、落运输破坏标记'],
  ['v32-空运选机.png', 'p131 空运 14.9：第一步选运输机，货舱按 14.9a 报容量'],
  ['v32-空投选机.png', 'p132 空投 14.10：第一步选机，计划回合早执行 ≥2'],
  ['v32-战机扫荡.png', 'p133 战机扫荡 14.6：选两架 Bf.110，只空战、对地不掷'],
  ['v32-基地转移.png', 'p134 基地转移 14.11：选机 / 目标基地 / 落位'],
  ['v32-拦截选机.png', 'p135 拦截 14.5：防守方那一扇，在窗里选拦截机'],
  ['v32-援军落下压暗.png', 'p136 当日援军：落下两枚，窗里原地压暗，不抽走不重排'],
  ['v32-援军点灰回手.png', 'p137 当日援军：点压暗那张即回窗，地图堆叠 4/4 → 3/4'],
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
const p = await b.newPage({ viewport: { width: 2700, height: 1900 }, deviceScaleFactor: 1 })
await p.goto('file:///' + encodeURI(DIR + '/gallery-v32.tmp.html'))
await p.waitForTimeout(1200)
await (await p.$('#sheet')).screenshot({ path: SHOTS + '/v32-空军任务十一态总览.png' })
await b.close()
console.log('ok')
