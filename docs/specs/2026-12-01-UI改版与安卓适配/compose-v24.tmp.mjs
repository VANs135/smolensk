import fs from 'node:fs'
import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const SHOTS = DIR + '/shots'
const dataUri = (file) => 'data:image/png;base64,' + fs.readFileSync(SHOTS + '/' + file).toString('base64')

const items = [
  ['v24-初设飞机四栏.png', 'p95 飞机段四栏：激活/未激活 × 完好/减损，40dp 一面一卡，减损挂「减」'],
  ['v24-初设飞机选中.png', 'p96 选中一枚：杆上入盒 + 取消选格 + 机型·剩 3，地图铺基地候选格'],
  ['v24-初设飞机落一枚.png', 'p97 落一枚 IL.2：剩 2，栏头与段头同步减，盒 2 不动'],
  ['v24-初设飞机无基地格.png', 'p98 无基地格 14.1a：只留入盒主钮，不铺候选格'],
  ['v24-初设飞机段满.png', 'p99 飞机段落满：只剩完成初设，留一行盒 12 · 基地 2'],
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

fs.writeFileSync(DIR + '/gallery-v24.tmp.html', html)

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1780, height: 1450 }, deviceScaleFactor: 1 })
await page.goto('file:///' + encodeURI(DIR + '/gallery-v24.tmp.html'))
await page.waitForTimeout(900)
const el = await page.$('#sheet')
await el.screenshot({ path: SHOTS + '/v24-初设飞机五态总览.png' })
console.log('ok')
await browser.close()
