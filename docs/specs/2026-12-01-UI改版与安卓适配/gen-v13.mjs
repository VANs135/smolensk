import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const FILE = DIR + '/mockup-v12.html'
const OUT = DIR + '/mockup-v13.html'

const src = fs.readFileSync(FILE, 'utf8')
const lines = src.split('\n')

function frameById(id) {
  const startLine = lines.findIndex((l) => l.includes(`class="phone" id="${id}"`))
  if (startLine < 0) throw new Error('frame not found: ' + id)
  let depth = 0
  for (let i = startLine; i < lines.length; i++) {
    depth += (lines[i].match(/<div\b/g) || []).length - (lines[i].match(/<\/div>/g) || []).length
    if (depth === 0) return lines.slice(startLine, i + 1)
  }
  throw new Error('unclosed frame: ' + id)
}

const base = frameById('p15').join('\n')

/** 顶栏图标：按名取 path */
const PATH = {
  deadpile: 'M7 21V10a5 5 0 0 1 10 0v11 M5 21h14 M12 7.4v6.4 M9.4 10.2h5.2',
  airbox: 'M12 3.4 14 10.8 21 13.2v2.2l-7 .5 1 4.6-2 .9-2-5.2-2 5.2-2-.9 1-4.6-7-.5v-2.2l7-2.4z',
  breakdown: 'M5 20h14 M7 20v-5.2h4V20 M13 20v-8.4h4V20',
  special: 'M4.4 6h15.2v12H4.4z M8.6 10.2h.01 M12 10.2h.01 M15.4 10.2h.01 M8.6 13.8h.01 M12 13.8h.01 M15.4 13.8h.01',
  draw: 'M5.4 9.6h13.2V20H5.4z M9.2 9.6V5h5.6v4.6 M10.4 14.4h3.2',
  edgeNE: 'M13.6 4H6.4v16h11.2v-6.4 M20.4 3.6l-8 8 M14.4 3.6h6v6',
  edgeSE: 'M13.6 20H6.4V4h11.2v6.4 M20.4 20.4l-8-8 M14.4 20.4h6v-6',
  capacity: 'M4 8.4h16v7.2H4z M8 8.4v2.4 M12 8.4v3.6 M16 8.4v2.4',
  status: 'M3 12h4l3-7 4 14 3-7h4',
  log: 'M6 3h9l3 3v15H6z M9 10h6 M9 14h6 M9 17h4',
  undo: 'M9 14 4 9l5-5 M4 9h9a6 6 0 0 1 0 12h-3',
  gear: 'M4 7h16 M4 17h16 M9 4v6 M15 14v6',
  adv: 'M7 3h10 M7 21h10 M8.6 3v3.2l3.4 4.4 3.4-4.4V3 M8.6 21v-3.2l3.4-4.4 3.4 4.4V21',
}

const icon = (cls, title, path, extra = '') =>
  `          <div class="ico${cls === '' ? '' : ' ' + cls}" title="${title}"${extra}>
            <svg class="i" viewBox="0 0 24 24">
              <path d="${path}" />
            </svg>
          </div>`

const sep = '          <div class="sep"></div>'

/** 本方盒组：轴苏各有自己的那一批，单方专属盒只在该方出现 */
const BOXES = {
  axis: [
    ['ax', '死亡堆', 'deadpile'],
    ['ax', '损毁池', 'breakdown'],
    ['ax', '特殊补员盒', 'special'],
    ['ax', '空军盒', 'airbox'],
    ['ax', '剧本抽取盒（13.7）', 'draw'],
  ],
  soviet: [
    ['sv', '死亡堆', 'deadpile'],
    ['sv', '损毁池', 'breakdown'],
    ['sv', '特殊补员盒', 'special'],
    ['sv', '空军盒', 'airbox'],
    ['sv', '图边盒 · 东北（1.4b）', 'edgeNE'],
    ['sv', '图边盒 · 东南（1.4b）', 'edgeSE'],
  ],
}

function barHtml(side) {
  const boxes = BOXES[side].map(([cls, title, key]) => icon(cls, title, PATH[key]).trimStart())
  return [
    icon('adv', '推进（沙漏）', PATH.adv).trimStart(),
    ...boxes,
    sep,
    icon('', '容量轨（共用）', PATH.capacity).trimStart(),
    sep,
    icon('', '战况', PATH.status).trimStart(),
    icon('', '战报', PATH.log).trimStart(),
    sep,
    icon('dim', '撤回上一步（无可撤）', PATH.undo).trimStart(),
    icon('', '设置（表 / 存档 / 主菜单 已并入本菜单）', PATH.gear).trimStart(),
  ]
    .map((l) => '          ' + l)
    .join('\n')
}

/** 换掉整条顶栏 */
function withBar(text, side) {
  const ls = text.split('\n')
  const barStart = ls.findIndex((l) => l.includes('<div class="bar">'))
  let depth = 0
  let barEnd = barStart
  for (let i = barStart; i < ls.length; i++) {
    depth += (ls[i].match(/<div\b/g) || []).length - (ls[i].match(/<\/div>/g) || []).length
    if (depth === 0) {
      barEnd = i
      break
    }
  }
  const head = '        <div class="bar">'
  const tail = '        </div>'
  return ls
    .slice(0, barStart)
    .concat([head], barHtml(side).split('\n'), [tail], ls.slice(barEnd + 1))
    .join('\n')
}

const SOVIET_SWAP = [
  ['轴心', '苏军'],
  ['轴-106步兵师', '苏-145步兵师'],
  ['轴-129步兵师', '苏-210步兵师'],
  ['轴-15步兵师', '苏-26坦克步兵师'],
  ['轴-184装甲营', '苏-38坦克步兵师'],
]

function mkFrame(id, side, stage, seg) {
  let out = withBar(base.replace('id="p15"', `id="${id}"`), side)
  if (stage !== undefined) out = out.split('移动阶段').join(stage)
  if (seg !== undefined) out = out.split('模式与移动环节').join(seg)
  if (side === 'soviet') out = SOVIET_SWAP.reduce((acc, [a, b]) => acc.split(a).join(b), out)
  return out
}

function wrap(id, cap, body) {
  return `    <div class="wrap">
      <p class="cap">${cap}</p>
${body}
    </div>
`
}

const addStyle = `<style>
  /* 盒组按边：一方的盒按钮只列本方那一批；单方专属盒（轴：剧本抽取 / 苏：图边盒两支）只在所属方出现 */
  .ico.ax { color: #9dc0e2; }
  .ico.sv { color: #e0a79d; }
</style>
`

const frames =
  addStyle +
  wrap(
    'p49',
    `<b>p49 · 主界面顶栏 · 轴方盒组（6 枚盒按钮）</b>
        轴方一批＝死亡堆 / 损毁池 / 特殊补员盒 / 空军盒 / 剧本抽取盒（13.7 的编队抽取盒在引擎里就是 axis，scenarioDrawBoxView 写死 side: axis），再接共用的容量轨。**没有**图边盒——那两支是苏方专属（专规 1.4b 的 edge.sovietOnly），轴方顶栏根本不出现，不做灰按钮`,
    mkFrame('p49', 'axis', '增援阶段', '当日援军'),
  ) +
  wrap(
    'p50',
    `<b>p50 · 主界面顶栏 · 苏方盒组（7 枚盒按钮）</b>
        苏方一批＝死亡堆 / 损毁池 / 特殊补员盒 / 空军盒 / 图边盒 · 东北 / 图边盒 · 东南，再接共用的容量轨。图边盒两支的形状按出框方向区分（东北朝右上、东南朝右下），不靠 title 也看得出；轴方专属的剧本抽取盒在这里同样不出现`,
    mkFrame('p50', 'soviet', '增援阶段', '当日援军'),
  )

const patched = src.replace('</body>', frames + '</body>')
fs.writeFileSync(OUT, patched)
console.log('written ' + OUT)
