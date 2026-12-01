import fs from 'node:fs'
import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const SHOTS = DIR + '/shots'

const dataUri = (file) => 'data:image/png;base64,' + fs.readFileSync(SHOTS + '/' + file).toString('base64')

const sections = [
  {
    title: '右挂 sheet（战况 · 增援 · 设置）　320 全高，钉右，内容区自滚',
    cls: 'right',
    items: [
      ['v11-战况菜单.png', '战况菜单 · 168'],
      ['v10-操作反馈.png', '操作反馈 · 240'],
      ['v11-记录轨与盒.png', '记录轨与盒 · 轴 · 240'],
      ['v11-记录轨与盒苏军.png', '记录轨与盒 · 苏 · 240'],
      ['v10-当日援军判定德军.png', '当日援军 · 轴 · 320'],
      ['v10-当日援军判定苏军.png', '当日援军 · 苏 · 320'],
      ['v10-慢动员.png', '慢动员 · 苏 · 320'],
      ['v10-重建整编.png', '重建与整编 · 轴 · 320'],
      ['v10-重建整编苏军.png', '重建与整编 · 苏 · 320'],
      ['v10-拆点落位.png', '拆点落位 · 320'],
      ['v11-胜利条件.png', '胜利条件 · 320'],
      ['v11-设置.png', '设置 · 320'],
    ],
  },
  {
    title: '可拖动会话浮窗（430，压在图上）',
    cls: 'left',
    items: [
      ['v12-盒内动作.png', '盒内动作 · 轴'],
      ['v12-移动结算苏军.png', '移动结算 · 苏'],
      ['v14-战斗补给步.png', '战斗 · 2/9 补给'],
      ['v14-战斗地形步.png', '战斗 · 4/9 地形'],
      ['v14-战斗选项步.png', '战斗 · 8/9 选项'],
      ['v14-战斗推进步.png', '突袭 · 9/9 推进'],
    ],
  },
  {
    title: 'L1 页面（战役部署）',
    cls: 'full',
    items: [
      ['v15-战役部署.png', 'p55 战役部署 · 844 全屏'],
      ['v15-初设棋桌.png', 'p56 初设棋桌 · 队列卡 + 右挂箱'],
    ],
  },
  {
    title: '顶栏盒组按边（轴 11 格 / 苏 12 格）',
    cls: 'bar',
    items: [
      ['v13-顶栏盒组轴.png', '轴方顶栏'],
      ['v13-顶栏盒组苏.png', '苏方顶栏'],
    ],
  },
]

const cell = (it, cls) => {
  const [file, cap] = it
  return `<figure class="c c--${cls}"><div class="win win--${cls}"><img src="${dataUri(file)}" alt=""></div><figcaption>${cap}</figcaption></figure>`
}

const body = sections
  .map(
    (s) => `<h2>${s.title}</h2><div class="row row--${s.cls}">${s.items.map((it) => cell(it, s.cls)).join('')}</div>`,
  )
  .join('')

const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>
  html,body { margin:0; background:#0b0c0b; font-family:'Source Han Sans SC','Microsoft YaHei',system-ui,sans-serif; }
  #sheet { width:1136px; padding:18px 20px 22px; }
  h2 { margin:14px 0 8px; font-size:12px; font-weight:400; color:#7f8880; letter-spacing:0.06em; }
  h2:first-child { margin-top:0; }
  .row { display:flex; flex-wrap:wrap; gap:12px; }
  .c { margin:0; }
  .win { overflow:hidden; border:1px solid #2a2f2a; background:#0b0c0b; }
  .win img { display:block; }
  figcaption { padding:4px 0 0; font-size:11px; color:#b3bab4; }
  /* 右挂：x 520..844, y 40..378 */
  .win--right { width:340px; height:338px; }
  .win--right img { width:844px; margin-left:-520px; margin-top:-40px; }
  /* 左浮窗：x 0..470, y 46..296 */
  .win--left { width:470px; height:250px; }
  .win--left img { width:844px; margin-left:-4px; margin-top:-46px; }
  /* 顶栏：full width 0..844, y 0..76 */
  .win--full { width:844px; height:390px; }.win--full img { width:844px; }.win--bar { width:844px; height:58px; }
  .win--bar img { width:844px; margin-top:0; }
</style></head><body><div id="sheet">${body}</div></body></html>`

fs.writeFileSync(DIR + '/gallery.tmp.html', html)

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1180, height: 900 }, deviceScaleFactor: 1 })
await page.goto('file:///' + encodeURI(DIR + '/gallery.tmp.html'))
await page.waitForTimeout(500)
const el = await page.$('#sheet')
await el.screenshot({ path: SHOTS + '/v14-窗口总览.png' })
console.log('shot ok')
await browser.close()
