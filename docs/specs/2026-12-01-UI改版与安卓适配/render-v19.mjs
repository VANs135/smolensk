import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const OUT = [
  ['p72', 'v19-初设地面段.png'],
  ['p73', 'v19-初设SP归属.png'],
  ['p74', 'v19-初设飞机.png'],
  ['p75', 'v19-初设放弃开局.png'],
  ['p76', 'v19-初设落满.png'],
]
const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 900, height: 560 }, deviceScaleFactor: 2 })
await page.goto('file:///' + encodeURI(DIR + '/mockup-v19.html'))
await page.waitForTimeout(900)
for (const [id, name] of OUT) {
  const el = await page.$('#' + id)
  if (!el) throw new Error('missing ' + id)
  await el.screenshot({ path: `${DIR}/shots/${name}` })
  console.log('shot: ' + name)
}
await browser.close()
