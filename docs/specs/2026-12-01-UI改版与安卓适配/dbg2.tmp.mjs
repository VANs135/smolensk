import { chromium } from 'playwright-core'
const b = await chromium.launch({ channel: 'msedge' })
const p = await b.newPage({ viewport: { width: 900, height: 560 } })
await p.goto('file:///D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配/mockup-v20.html')
await p.waitForTimeout(400)
const r = await p.evaluate(() => [...document.querySelectorAll('#p77 .setrow')].map((el) => [Math.round(el.getBoundingClientRect().height), getComputedStyle(el).height, getComputedStyle(el).boxSizing]))
console.log(JSON.stringify(r))
await b.close()
