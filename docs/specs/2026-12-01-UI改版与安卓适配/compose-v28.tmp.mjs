import fs from 'node:fs'
import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const SHOTS = DIR + '/shots'
const dataUri = (file) => 'data:image/png;base64,' + fs.readFileSync(SHOTS + '/' + file).toString('base64')

const items = [
  ['v28-飞机一枚一张全显.png', 'p110 一枚一张：IL.2 三枚＝三张 IL.2，Su.2 两枚＝两张，同型挨着'],
  ['v28-飞机点哪张落哪张.png', 'p111 点第一张：同型第二张仍亮着，一眼看出还有一架没落'],
  ['v28-飞机连放留图.png', 'p112 连落两枚：两张原地压暗不消失，杆仍握 IL.2 剩 1'],
  ['v28-飞机四栏滚到底.png', 'p113 四栏超一窗：区内滚到下方，第四栏那 1 枚在此'],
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

fs.writeFileSync(DIR + '/gallery-v28.tmp.html', html)

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1780, height: 1000 }, deviceScaleFactor: 1 })
await page.goto('file:///' + encodeURI(DIR + '/gallery-v28.tmp.html'))
await page.waitForTimeout(900)
const el = await page.$('#sheet')
await el.screenshot({ path: SHOTS + '/v28-初设飞机四态总览.png' })
console.log('ok')
await browser.close()
