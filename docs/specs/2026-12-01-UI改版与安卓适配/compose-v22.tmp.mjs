import fs from 'node:fs'
import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const SHOTS = DIR + '/shots'
const dataUri = (file) => 'data:image/png;base64,' + fs.readFileSync(SHOTS + '/' + file).toString('base64')

const items = [
  ['v22-初设战斗阵列.png', 'p86 战斗单位段：阵列左到右、上到下，4dp 间距'],
  ['v22-初设SP阵列.png', 'p87 SP 与运输点段：SP/TP 进阵列，卡车与 3.4b 留动作行'],
  ['v22-初设压暗回栏.png', 'p88 已落压暗、点它回栏'],
  ['v22-初设右键模式.png', 'p89 右键初设模式（IV-B）'],
  ['v22-初设落满.png', 'p90 落满：整张阵列压暗，底行只剩完成初设'],
]

const body = items
  .map(
    ([f, cap]) =>
      `<figure><div class="win"><img src="${dataUri(f)}" alt=""></div><figcaption>${cap}</figcaption></figure>`,
  )
  .join('')

const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>
  html,body { margin:0; background:#0b0c0b; font-family:'Source Han Sans SC','Microsoft YaHei',system-ui,sans-serif; }
  #sheet { width:1732px; padding:16px 14px 18px; display:flex; flex-wrap:wrap; gap:10px; }
  figure { margin:0; }
  .win { width:844px; height:390px; overflow:hidden; border:1px solid #2a2f2a; }
  .win img { display:block; width:844px; }
  figcaption { padding:5px 0 0; font-size:11px; color:#b3bab4; }
</style></head><body><div id="sheet">${body}</div></body></html>`

fs.writeFileSync(DIR + '/gallery-v22.tmp.html', html)

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1780, height: 1300 }, deviceScaleFactor: 1 })
await page.goto('file:///' + encodeURI(DIR + '/gallery-v22.tmp.html'))
await page.waitForTimeout(500)
const el = await page.$('#sheet')
await el.screenshot({ path: SHOTS + '/v22-初设五态总览.png' })
console.log('ok')
await browser.close()
