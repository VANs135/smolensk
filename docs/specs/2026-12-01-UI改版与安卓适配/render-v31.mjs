import { chromium } from 'playwright-core'
const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const OUT = [['p125', 'v31-援军放置压暗.png'], ['p126', 'v31-援军点灰回窗.png']]
const b = await chromium.launch({ channel: 'msedge' })
const p = await b.newPage({ viewport: { width: 900, height: 560 }, deviceScaleFactor: 2 })
await p.goto('file:///' + encodeURI(DIR + '/mockup-v31.html'))
await p.waitForTimeout(1100)
for (const [id, name] of OUT) {
  const el = await p.$('#' + id)
  if (!el) throw new Error('missing ' + id)
  await el.screenshot({ path: `${DIR}/shots/${name}` })
  console.log('shot: ' + name)
}
await b.close()
