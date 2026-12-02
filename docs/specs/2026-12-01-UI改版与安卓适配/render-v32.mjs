import { chromium } from 'playwright-core'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const OUT = [
  ['p127', 'v32-右键菜单定任务.png'],
  ['p128', 'v32-选择编队分栏.png'],
  ['p129', 'v32-结算拦截应答.png'],
  ['p130', 'v32-结算拦截空战.png'],
  ['p131', 'v32-结算防空.png'],
  ['p132', 'v32-结算战果DG.png'],
  ['p133', 'v32-结算战果扣兵力.png'],
  ['p134', 'v32-返航三目的地.png'],
  ['p144', 'v32-返航点灰重选.png'],
  ['p135', 'v32-低空结算.png'],
  ['p136', 'v32-破交结算.png'],
  ['p137', 'v32-空运结算.png'],
  ['p138', 'v32-空投结算.png'],
  ['p139', 'v32-扫荡结算.png'],
  ['p140', 'v32-基地转移选编队.png'],
  ['p141', 'v32-拦截结算.png'],
  ['p142', 'v32-援军落下压暗.png'],
  ['p143', 'v32-援军点灰回手.png'],
  ['p145', 'v32-炮击付补给.png'],
  ['p146', 'v32-战斗付补给.png'],
  ['p147', 'v32-工事付补给.png'],
  ['p148', 'v32-炮击付补给-编内卡车.png'],
  ['p149', 'v32-修建付补给.png'],
  ['p150', 'v32-整备付补给.png'],
  ['p151', 'v32-炮击发起.png'],
  ['p153', 'v32-炮击战果.png'],
  ['p154', 'v32-补给阶段选单位.png'],
  ['p155', 'v32-补给阶段付补给.png'],
  ['p156', 'v32-炮击用缓存.png'],
  ['p157', 'v32-炮击缓存降列.png'],
  ['p158', 'v32-炮击缓存浪费.png'],
  ['p159', 'v32-战斗宣布AR.png'],
  ['p160', 'v32-强制战果攻方.png'],
  ['p161', 'v32-强制战果守方.png'],
  ['p162', 'v32-可选战果攻方.png'],
  ['p163', 'v32-可选战果守方.png'],
  ['p164', 'v32-战斗结算撤退.png'],
  ['p165', 'v32-战斗结算推进.png'],
  ['p166', 'v32-结算跳过战果段.png'],
  ['p169', 'v32-结算守方被消灭.png'],
  ['p170', 'v32-结算攻方被判撤退.png'],
  ['p171', 'v32-结算撤退收尾.png'],
  ['p172', 'v32-推进防御格未空.png'],
  ['p173', 'v32-推进无人能进.png'],
  ['p174', 'v32-推进一枚不进.png'],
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
