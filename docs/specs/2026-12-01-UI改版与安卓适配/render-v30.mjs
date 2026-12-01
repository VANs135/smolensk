import { chromium } from 'playwright-core'
const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const OUT = [
  ['p118', 'v30-空军宣布.png'],
  ['p119', 'v30-附带轰炸五步.png'],
  ['p120', 'v30-空运装载.png'],
  ['p121', 'v30-空投回合.png'],
  ['p122', 'v30-拦截非拦截方.png'],
  ['p123', 'v30-拦截点名迎战机.png'],
  ['p124', 'v30-返航三选一.png'],
]
const b = await chromium.launch({ channel: 'msedge' })
const p = await b.newPage({ viewport: { width: 900, height: 560 }, deviceScaleFactor: 2 })
await p.goto('file:///' + encodeURI(DIR + '/mockup-v30.html'))
await p.waitForTimeout(1100)
for (const [id, name] of OUT) {
  const el = await p.$('#' + id)
  if (!el) throw new Error('missing ' + id)
  await el.screenshot({ path: `${DIR}/shots/${name}` })
  console.log('shot: ' + name)
}
await b.close()
