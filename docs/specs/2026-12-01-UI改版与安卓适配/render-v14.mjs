import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const SHOTS_OUT = [
  ['p51', 'v14-战斗补给步.png'],
  ['p52', 'v14-战斗地形步.png'],
  ['p53', 'v14-战斗选项步.png'],
  ['p54', 'v14-战斗推进步.png'],
]

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 900, height: 520 }, deviceScaleFactor: 2 })
await page.goto('file:///' + encodeURI(DIR + '/mockup-v14.html'))
await page.waitForTimeout(600)

for (const [id, name] of SHOTS_OUT) {
  const el = await page.$('#' + id)
  if (!el) throw new Error('missing frame ' + id)
  await el.screenshot({ path: `${DIR}/shots/${name}` })
  console.log('shot: ' + name)
}

await browser.close()
