import fs from 'node:fs'
import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const SHOTS = DIR + '/shots'
const dataUri = (file) => 'data:image/png;base64,' + fs.readFileSync(SHOTS + '/' + file).toString('base64')

const items = [
  ['v16-修建基地.png', 'p57 修建空军基地 · 15.3 · 1 SP/级 · 本格'],
  ['v16-改进基地.png', 'p58 改进空军基地 · 15.3 · 1 → 2 级 · 2 格内'],
  ['v16-缩减基地.png', 'p59 缩减空军基地 · 15.4 · 0 SP · 每阶段一次'],
  ['v16-修建工事.png', 'p60 修建环形工事 · 16.0b · 2 SP/级'],
  ['v16-缩减工事.png', 'p61 缩减环形工事 · 16.0c · 0 SP'],
  ['v16-建造标记.png', 'p62 放置建造标记 · 专规 3.5 · 桥 / 简易机场'],
  ['v16-苏方工事.png', 'p63 苏方同窗 · 16.0b · 按边分'],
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

fs.writeFileSync(DIR + '/gallery-v16.tmp.html', html)

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1780, height: 1200 }, deviceScaleFactor: 1 })
await page.goto('file:///' + encodeURI(DIR + '/gallery-v16.tmp.html'))
await page.waitForTimeout(400)
const el = await page.$('#sheet')
await el.screenshot({ path: SHOTS + '/v16-工程窗总览.png' })
console.log('ok')
await browser.close()
