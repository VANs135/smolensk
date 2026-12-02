import fs from 'node:fs'
import { chromium } from 'playwright-core'
const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const SHOTS = DIR + '/shots'
const d = (f) => 'data:image/png;base64,' + fs.readFileSync(SHOTS + '/' + f).toString('base64')
const items = [
  ['v30-空军宣布.png', 'p118 宣布 14.7b 1/7：按基地分组选参战机，超航程压暗'],
  ['v30-附带轰炸五步.png', 'p119 附带轰炸 14.7b：五段链，付货步先报补给 6 → 3'],
  ['v30-空运装载.png', 'p120 空运 14.9：装载 SP 步进器、超限卸载勾、单位货物点选'],
  ['v30-空投回合.png', 'p121 空投 14.10：计划 / 执行回合两个步进器'],
  ['v30-拦截非拦截方.png', 'p122 拦截 14.5：非拦截方只读，底行等对手'],
  ['v30-拦截点名迎战机.png', 'p123 拦截 14.5：拦截方点名迎战机 3 架'],
  ['v30-返航三选一.png', 'p124 返航 14.1c 7/7：三选一，选完才出返航'],
]
const body = items.map(([f, c]) => `<figure><div class="win"><img src="${d(f)}"></div><figcaption>${c}</figcaption></figure>`).join('')
const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>
html,body{margin:0;background:#0b0c0b;font-family:'Source Han Sans SC','Microsoft YaHei',system-ui,sans-serif}
#sheet{width:1732px;padding:16px 14px 18px;display:flex;flex-wrap:wrap;gap:10px}
figure{margin:0}.win{width:844px;height:390px;overflow:hidden;border:1px solid #2a2f2a}.win img{display:block;width:844px}
figcaption{padding:5px 0 0;font-size:11px;color:#b3bab4}
</style></head><body><div id="sheet">${body}</div></body></html>`
fs.writeFileSync(DIR + '/gallery-v30.tmp.html', html)
const b = await chromium.launch({ channel: 'msedge' })
const p = await b.newPage({ viewport: { width: 1780, height: 1400 }, deviceScaleFactor: 1 })
await p.goto('file:///' + encodeURI(DIR + '/gallery-v30.tmp.html'))
await p.waitForTimeout(900)
await (await p.$('#sheet')).screenshot({ path: SHOTS + '/v30-空军任务七态总览.png' })
await b.close()
console.log('ok')
