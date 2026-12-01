import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const OUT = [
  ['p81', 'v21-初设战斗段.png'],
  ['p82', 'v21-初设SP卡车.png'],
  ['p83', 'v21-初设转灰回栏.png'],
  ['p84', 'v21-初设右键模式.png'],
  ['p85', 'v21-初设落满.png'],
]
const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 900, height: 560 }, deviceScaleFactor: 2 })
await page.goto('file:///' + encodeURI(DIR + '/mockup-v21.html'))
await page.waitForTimeout(900)
for (const [id, name] of OUT) {
  const el = await page.$('#' + id)
  if (!el) throw new Error('missing ' + id)
  await el.screenshot({ path: `${DIR}/shots/${name}` })
  console.log('shot: ' + name)
}
await browser.close()
