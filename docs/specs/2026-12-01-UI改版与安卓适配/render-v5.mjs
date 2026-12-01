import { chromium } from 'playwright-core'

const DIR = 'file:///D:/OCS/smolensk/docs/specs/2026-12-01-UI%E6%94%B9%E7%89%88%E4%B8%8E%E5%AE%89%E5%8D%93%E9%80%82%E9%85%8D/mockup-v5.html'

const shots = [
  ['p13', 'PC现状.png'],
  ['p14', 'PC-PZC式.png'],
]

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 1.5 })
await page.goto(DIR)
await page.waitForTimeout(400)

for (const [id, name] of shots) {
  const el = await page.$('#' + id)
  await el.screenshot({ path: 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配/shots/' + name })
  console.log('shot:', name)
}

await page.screenshot({
  path: 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配/shots/v5-总览.png',
  fullPage: true,
})
console.log('shot: v5-总览.png')
await browser.close()
