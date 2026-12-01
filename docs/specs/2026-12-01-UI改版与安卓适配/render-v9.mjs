import { chromium } from 'playwright-core'

const FILE =
  'file:///D:/OCS/smolensk/docs/specs/2026-12-01-UI%E6%94%B9%E7%89%88%E4%B8%8E%E5%AE%89%E5%8D%93%E9%80%82%E9%85%8D/mockup-v9.html'
const OUT = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配/shots/'

const shots = [
  ['p21', 'v9-表.png'],
  ['p22', 'v9-战报.png'],
]

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 900, height: 500 }, deviceScaleFactor: 2 })
await page.goto(FILE)
await page.waitForTimeout(600)
for (const [id, name] of shots) {
  const el = await page.$('#' + id)
  await el.screenshot({ path: OUT + name })
  console.log('shot:', name)
}
await page.screenshot({ path: OUT + 'v9-总览.png', fullPage: true })
console.log('shot: v9-总览.png')
await browser.close()
