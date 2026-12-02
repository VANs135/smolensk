import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const OUT = [
  ['p127', 'v32-右键菜单定任务.png'],
  ['p128', 'v32-轰炸四步窗.png'],
  ['p129', 'v32-低空扫射三步.png'],
  ['p130', 'v32-破交铁路格.png'],
  ['p131', 'v32-空运选机.png'],
  ['p132', 'v32-空投选机.png'],
  ['p133', 'v32-战机扫荡.png'],
  ['p134', 'v32-基地转移.png'],
  ['p135', 'v32-拦截选机.png'],
  ['p136', 'v32-援军落下压暗.png'],
  ['p137', 'v32-援军点灰回手.png'],
]
const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 900, height: 560 }, deviceScaleFactor: 2 })
await page.goto('file:///' + encodeURI(DIR + '/mockup-v32.html'))
await page.waitForTimeout(1100)
for (const [id, name] of OUT) {
  const el = await page.$('#' + id)
  if (!el) throw new Error('missing ' + id)
  await el.screenshot({ path: `${DIR}/shots/${name}` })
  console.log('shot: ' + name)
}
await browser.close()
