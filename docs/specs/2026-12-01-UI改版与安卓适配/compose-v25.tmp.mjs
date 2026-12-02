import fs from 'node:fs'
import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const SHOTS = DIR + '/shots'
const dataUri = (file) => 'data:image/png;base64,' + fs.readFileSync(SHOTS + '/' + file).toString('base64')

const items = [
  ['v25-SP按可放置位置分组.png', 'p100 按「可放置位置」分组：组头可放格号，同组按点数分卡（真点图）'],
  ['v25-SP点一下放一张.png', 'p101 点一下放一张：落一张压暗，组头已放 1 / 2 + 回栏 1'],
  ['v25-飞机地图连放.png', 'p102 飞机连放（点基地格）：剩 3 → 1，杆上仍握同一型'],
  ['v25-飞机入盒连放.png', 'p103 飞机连放（入盒）：盒 2 → 4，点一次进一枚'],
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

fs.writeFileSync(DIR + '/gallery-v25.tmp.html', html)

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1780, height: 1000 }, deviceScaleFactor: 1 })
await page.goto('file:///' + encodeURI(DIR + '/gallery-v25.tmp.html'))
await page.waitForTimeout(900)
const el = await page.$('#sheet')
await el.screenshot({ path: SHOTS + '/v25-初设SP与连放四态总览.png' })
console.log('ok')
await browser.close()
