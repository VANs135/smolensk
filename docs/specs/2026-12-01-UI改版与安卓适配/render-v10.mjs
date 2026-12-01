import { chromium } from 'playwright-core'

const FILE =
  'file:///D:/OCS/smolensk/docs/specs/2026-12-01-UI%E6%94%B9%E7%89%88%E4%B8%8E%E5%AE%89%E5%8D%93%E9%80%82%E9%85%8D/mockup-v10.html'
const OUT = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配/shots/'

const shots = [
  ['p23', 'v10-战况菜单.png'],
  ['p24', 'v10-增援.png'],
  ['p25', 'v10-操作反馈.png'],
  ['p26', 'v10-算子阵列.png'],
  ['p27', 'v10-增援步序.png'],
  ['p28', 'v10-增援德军.png'],
  ['p29', 'v10-增援苏军.png'],
  ['p30', 'v10-当日援军.png'],
  ['p31', 'v10-重建整编.png'],
  ['p33', 'v10-慢动员.png'],
  ['p37', 'v10-当日援军判定德军.png'],
  ['p38', 'v10-当日援军判定苏军.png'],
  ['p39', 'v10-拆点落位.png'],
  ['p40', 'v10-当日援军判定德军-撤离.png'],
  ['p41', 'v10-重建整编苏军.png'],
]

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 900, height: 520 }, deviceScaleFactor: 2 })
await page.goto(FILE)
await page.waitForTimeout(600)
for (const [id, name] of shots) {
  const el = await page.$('#' + id)
  if (!el) throw new Error('missing frame ' + id)
  await el.screenshot({ path: OUT + name })
  console.log('shot:', name)
}
await page.screenshot({ path: OUT + 'v10-总览.png', fullPage: true })
await browser.close()
