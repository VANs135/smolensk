import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const OUT = DIR + '/shots/'
const PAGE = 'file:///' + encodeURI(DIR + '/mockup-v11.html')

const shots = [
  ['p23', 'v11-战况菜单.png'],
  ['p42', 'v11-记录轨与盒.png'],
  ['p46', 'v11-记录轨与盒苏军.png'],
  ['p44', 'v11-胜利条件.png'],
  ['p45', 'v11-设置.png'],
]

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 900, height: 520 }, deviceScaleFactor: 2 })
await page.goto(PAGE)
await page.waitForTimeout(600)
for (const [id, name] of shots) {
  const el = await page.$('#' + id)
  if (!el) throw new Error('missing frame ' + id)
  await el.screenshot({ path: OUT + name })
  console.log('shot:', name)
}
await page.screenshot({ path: OUT + 'v11-总览.png', fullPage: true })
await browser.close()
