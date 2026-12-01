import fs from 'node:fs'
import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const SHOTS = DIR + '/shots'
const dataUri = (file) => 'data:image/png;base64,' + fs.readFileSync(SHOTS + '/' + file).toString('base64')

const items = [
  ['v18-战役部署常规.png', 'p68 战役部署 · 常规（01 · SOLO）'],
  ['v18-战役部署教学.png', 'p69 战役部署 · 教学模式（Intro 教学卡）'],
  ['v18-战役部署纯PVE.png', 'p70 战役部署 · 纯 PVE（Intro 走常规组）'],
  ['v18-任务目标窗.png', 'p71 任务目标 / 胜利条件（进初设前唯一一道门）'],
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

fs.writeFileSync(DIR + '/gallery-v18.tmp.html', html)

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1780, height: 900 }, deviceScaleFactor: 1 })
await page.goto('file:///' + encodeURI(DIR + '/gallery-v18.tmp.html'))
await page.waitForTimeout(500)
const el = await page.$('#sheet')
await el.screenshot({ path: SHOTS + '/v18-战役部署总览.png' })
console.log('ok')
await browser.close()
