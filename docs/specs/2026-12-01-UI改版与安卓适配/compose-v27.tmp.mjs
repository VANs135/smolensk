import fs from 'node:fs'
import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const SHOTS = DIR + '/shots'
const dataUri = (file) => 'data:image/png;base64,' + fs.readFileSync(SHOTS + '/' + file).toString('base64')

const items = [
  ['v27-SP整阵列无组头.png', 'p107 一面整阵列：无组头，同可放置位置相邻；固定单格的已预置在图上'],
  ['v27-SP选中整片高亮.png', 'p108 点一张：地图整片铺该组可放格，落位点＝任一高亮格'],
  ['v27-SP落一张接一位.png', 'p109 落一张压暗，同组下一位自动接上；点灰卡即收回'],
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

fs.writeFileSync(DIR + '/gallery-v27.tmp.html', html)

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1780, height: 1000 }, deviceScaleFactor: 1 })
await page.goto('file:///' + encodeURI(DIR + '/gallery-v27.tmp.html'))
await page.waitForTimeout(900)
const el = await page.$('#sheet')
await el.screenshot({ path: SHOTS + '/v27-初设SP三态总览.png' })
console.log('ok')
await browser.close()
