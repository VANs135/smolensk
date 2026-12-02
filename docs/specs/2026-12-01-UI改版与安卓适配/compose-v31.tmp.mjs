import fs from 'node:fs'
import { chromium } from 'playwright-core'
const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const SHOTS = DIR + '/shots'
const d = (f) => 'data:image/png;base64,' + fs.readFileSync(SHOTS + '/' + f).toString('base64')
const items = [
  ['v31-援军放置压暗.png', 'p125 窗样照 v26 p106，不动；落下的两枚留原位压暗'],
  ['v31-援军点灰回窗.png', 'p126 点压暗那张：亮回原位、地图撤走、计数回升'],
]
const body = items.map(([f, c]) => `<figure><div class="win"><img src="${d(f)}"></div><figcaption>${c}</figcaption></figure>`).join('')
const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>
html,body{margin:0;background:#0b0c0b;font-family:'Source Han Sans SC','Microsoft YaHei',system-ui,sans-serif}
#sheet{width:1732px;padding:16px 14px 18px;display:flex;flex-wrap:wrap;gap:10px}
figure{margin:0}.win{width:844px;height:390px;overflow:hidden;border:1px solid #2a2f2a}.win img{display:block;width:844px}
figcaption{padding:5px 0 0;font-size:11px;color:#b3bab4}
</style></head><body><div id="sheet">${body}</div></body></html>`
fs.writeFileSync(DIR + '/gallery-v31.tmp.html', html)
const b = await chromium.launch({ channel: 'msedge' })
const p = await b.newPage({ viewport: { width: 1780, height: 1000 }, deviceScaleFactor: 1 })
await p.goto('file:///' + encodeURI(DIR + '/gallery-v31.tmp.html'))
await p.waitForTimeout(900)
await (await p.$('#sheet')).screenshot({ path: SHOTS + '/v31-援军压暗回手两态.png' })
await b.close()
console.log('ok')
