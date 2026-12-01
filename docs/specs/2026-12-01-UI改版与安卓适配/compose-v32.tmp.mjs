import fs from 'node:fs'
import { chromium } from 'playwright-core'
const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const SHOTS = DIR + '/shots'
const d = (f) => 'data:image/png;base64,' + fs.readFileSync(SHOTS + '/' + f).toString('base64')
const items = [
  ['v32-右键菜单定任务.png', 'p127 右键 19.28：射击三项 + 空军任务两项，不满足的整项不出现'],
  ['v32-轰炸五步窗.png', 'p128 空军轰炸 14.7b：宣布 / 付货 / 横移 / 掷骰 / 确认'],
  ['v32-低空扫射三步.png', 'p129 低空扫射 14.7d：单机 + 观察员 + 天气，不兼破交'],
  ['v32-破交铁路格.png', 'p130 破交 14.8：目标铁路格，战果落运输破坏标记'],
  ['v32-空运装载.png', 'p131 空运 14.9：装载 SP / 单位，超限卸载 14.9f'],
  ['v32-空投计划执行.png', 'p132 空投 14.10：计划回合必须早于执行回合 ≥2'],
  ['v32-战机扫荡.png', 'p133 战机扫荡 14.6：只空战，对地不掷'],
  ['v32-基地转移.png', 'p134 基地转移 14.11：距离 / 航程并排，无空战无防空'],
  ['v32-拦截防守方.png', 'p135 拦截 14.5：防守方那一扇，一次一架、不强制'],
]
const body = items.map(([f, c]) => `<figure><div class="win"><img src="${d(f)}"></div><figcaption>${c}</figcaption></figure>`).join('')
const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>
html,body{margin:0;background:#0b0c0b;font-family:'Source Han Sans SC','Microsoft YaHei',system-ui,sans-serif}
#sheet{width:2660px;padding:16px 14px 18px;display:flex;flex-wrap:wrap;gap:10px}
figure{margin:0}.win{width:844px;height:390px;overflow:hidden;border:1px solid #2a2f2a}.win img{display:block;width:844px}
figcaption{padding:5px 0 0;font-size:11px;color:#b3bab4}
</style></head><body><div id="sheet">${body}</div></body></html>`
fs.writeFileSync(DIR + '/gallery-v32.tmp.html', html)
const b = await chromium.launch({ channel: 'msedge' })
const p = await b.newPage({ viewport: { width: 2700, height: 1600 }, deviceScaleFactor: 1 })
await p.goto('file:///' + encodeURI(DIR + '/gallery-v32.tmp.html'))
await p.waitForTimeout(1200)
await (await p.$('#sheet')).screenshot({ path: SHOTS + '/v32-空军任务九态总览.png' })
await b.close()
console.log('ok')
