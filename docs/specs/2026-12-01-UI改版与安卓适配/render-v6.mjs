import { chromium } from 'playwright-core'

const DIR =
  'file:///D:/OCS/smolensk/docs/specs/2026-12-01-UI%E6%94%B9%E7%89%88%E4%B8%8E%E5%AE%89%E5%8D%93%E9%80%82%E9%85%8D/mockup-v6.html'

const shots = [
  ['p15', '安卓横屏-主视图.png'],
  ['p16', '安卓横屏-菜单.png'],
  ['p17', '安卓横屏-sheet.png'],
]

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 900, height: 500 }, deviceScaleFactor: 2 })
await page.goto(DIR)
await page.waitForTimeout(400)

for (const [id, name] of shots) {
  const el = await page.$('#' + id)
  await el.screenshot({ path: 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配/shots/' + name })
  console.log('shot:', name)
}

await page.screenshot({
  path: 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配/shots/v6-总览.png',
  fullPage: true,
})
console.log('shot: v6-总览.png')
await browser.close()
