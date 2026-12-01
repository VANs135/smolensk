import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const OUT = [
  ['p95', 'v24-初设飞机四栏.png'],
  ['p96', 'v24-初设飞机选中.png'],
  ['p97', 'v24-初设飞机落一枚.png'],
  ['p98', 'v24-初设飞机无基地格.png'],
  ['p99', 'v24-初设飞机段满.png'],
]
const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 900, height: 560 }, deviceScaleFactor: 2 })
await page.goto('file:///' + encodeURI(DIR + '/mockup-v24.html'))
await page.waitForTimeout(1100)
for (const [id, name] of OUT) {
  const el = await page.$('#' + id)
  if (!el) throw new Error('missing ' + id)
  await el.screenshot({ path: `${DIR}/shots/${name}` })
  console.log('shot: ' + name)
}
await browser.close()
