import { chromium } from 'playwright-core'
const b = await chromium.launch({ channel: 'msedge' })
const p = await b.newPage({ viewport: { width: 900, height: 560 } })
await p.goto('file:///D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配/mockup-v20.html')
await p.waitForTimeout(600)
const r = await p.evaluate(() => {
  const q = (s) => document.querySelector('#p77 ' + s)
  const box = (el) => el ? { y: Math.round(el.getBoundingClientRect().y), h: Math.round(el.getBoundingClientRect().height) } : null
  const sb = q('.setbox')
  return {
    setbox: box(sb),
    list: box(q('.setb__list')),
    foot: box(q('.setb__foot')),
    rows: [...document.querySelectorAll('#p77 .setrow')].length,
    disp: sb ? getComputedStyle(sb).display : null,
  }
})
console.log(JSON.stringify(r))
await b.close()
