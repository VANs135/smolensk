import fs from 'node:fs'
import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const SHOTS = DIR + '/shots'
const dataUri = (file) => 'data:image/png;base64,' + fs.readFileSync(SHOTS + '/' + file).toString('base64')

const items = [
  ['v19-初设地面段.png', 'p72 初设 · 地面段进行中（确认 / 自动放置 / 取消选格）'],
  ['v19-初设SP归属.png', 'p73 初设 · 3.4b SP 归属（Guderian / Hoth 二选一）'],
  ['v19-初设飞机.png', 'p74 初设 · 飞机落位（入盒 / 取消选格，苏方）'],
  ['v19-初设放弃开局.png', 'p75 初设 · 落不完（勾选后才出确认放弃并开局）'],
  ['v19-初设落满.png', 'p76 初设 · 落满（唯一开局出口 完成初设）'],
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

fs.writeFileSync(DIR + '/gallery-v19.tmp.html', html)

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1780, height: 1300 }, deviceScaleFactor: 1 })
await page.goto('file:///' + encodeURI(DIR + '/gallery-v19.tmp.html'))
await page.waitForTimeout(500)
const el = await page.$('#sheet')
await el.screenshot({ path: SHOTS + '/v19-初设五态总览.png' })
console.log('ok')
await browser.close()
