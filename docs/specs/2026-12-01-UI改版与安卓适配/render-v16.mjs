import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const OUT = [
  ['p57', 'v16-修建基地.png'],
  ['p58', 'v16-改进基地.png'],
  ['p59', 'v16-缩减基地.png'],
  ['p60', 'v16-修建工事.png'],
  ['p61', 'v16-缩减工事.png'],
  ['p62', 'v16-建造标记.png'],
  ['p63', 'v16-苏方工事.png'],
]

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 900, height: 560 }, deviceScaleFactor: 2 })
await page.goto('file:///' + encodeURI(DIR + '/mockup-v16.html'))
await page.waitForTimeout(600)
for (const [id, name] of OUT) {
  const el = await page.$('#' + id)
  if (!el) throw new Error('missing ' + id)
  await el.screenshot({ path: `${DIR}/shots/${name}` })
  console.log('shot: ' + name)
}
await browser.close()
