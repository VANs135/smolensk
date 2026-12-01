import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const src = fs.readFileSync(DIR + '/mockup-v15.html', 'utf8')
const OUT = DIR + '/mockup-v16.html'

/* ── 追加样式：工程窗（320 窄 dock）+ 地图候选格/目标格标记 ── */
const addStyle = `<style>
  /* 工程窗：同一套 dock 壳，宽度 320（键值短行档，比 430 会话窄一档），钉右上让出格盒 */
  .dock--n { width: 320px; right: 6px; left: auto; }
  .dock__head .tag--who { border-color: #2a2f2a; color: #7f8880; }
  .wk { display: flex; gap: 8px; padding: 0 10px; font-size: 11px; line-height: 18px; }
  .wk .k { flex: 0 0 44px; color: #7f8880; }
  .wk .v { flex: 1 1 auto; min-width: 0; color: #b3bab4; }
  .wk .v b { color: #e7ece7; font-weight: 400; font-variant-numeric: tabular-nums; }
  .wk .v b.cost { color: #e8dfc4; }
  .wk .v b.go { color: #a8d1a4; }
  .seg2 { display: flex; gap: 4px; padding: 4px 10px 2px; }
  .seg2 span { flex: 1 1 0; text-align: center; font-size: 10px; line-height: 20px; color: #b3bab4;
    border: 1px solid #2a2f2a; }
  .seg2 span.on { border-color: #c6d0cb; background: #23281f; color: #f2f6f3; }
  /* 地图：候选格＝虚线六边形（只描边，不与格线争），目标格＝实线环 + 格号 */
  .map svg.hxg { position: absolute; width: 52px; height: 45px; pointer-events: none; z-index: 3; }
  .map svg.hxg polygon { fill: none; stroke: #c6d0cb; stroke-opacity: 0.38; stroke-width: 1.4;
    stroke-dasharray: 4 3; }
  .map svg.hxg.on polygon { stroke-opacity: 1; stroke-width: 1.8; stroke-dasharray: none; }
  .map .hxl { position: absolute; z-index: 3; width: 52px; text-align: center; font-size: 9px;
    line-height: 10px; color: #f2f6f3; letter-spacing: 0.04em; }
  .note { margin: 6px 0 0; max-width: 844px; font-size: 11px; line-height: 1.6; color: #7f8880; }
  .note b { color: #b3bab4; font-weight: 400; }
  /* 格盒四行（多一行「基地」）时值不许折行 */
  .hexbox .kv b { white-space: nowrap; }
</style>
`

function frameById(id) {
  const lines = src.split('\n')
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

/** 面板插到 .map 闭合 </div> 之前（foot 之前那一行） */
function withPanel(text, panel) {
  const ls = text.split('\n')
  const footAt = ls.findIndex((l) => l.includes('<div class="foot">'))
  let closeAt = footAt - 1
  while (ls[closeAt].trim() === '') closeAt--
  if (!ls[closeAt].includes('</div>')) throw new Error('map close not found: ' + ls[closeAt])
  return ls.slice(0, closeAt).concat(panel.split('\n'), ls.slice(closeAt)).join('\n')
}

/** 地图装饰（候选格 / 目标格）插进 .map 里、hexbox 之前 */
function withDeco(text, deco) {
  return text.replace('          <div class="hexbox">', deco + '\n          <div class="hexbox">')
}

/** 六边形环；on=true 是目标格 */
function hexg(left, top, on) {
  return (
    `          <svg class="hxg${on ? ' on' : ''}" style="left:${left}px;top:${top}px" viewBox="0 0 52 45">` +
    `<polygon points="26,0 52,11.25 52,33.75 26,45 0,33.75 0,11.25"/></svg>`
  )
}
function hexLabel(left, top, text) {
  return `          <div class="hxl" style="left:${left}px;top:${top}px">${text}</div>`
}

/** 工程窗（320 窄壳）：title + 条款 tag + 施工者 tag + 两到三行键值 + 钉底出口 */
function worksPanel({ title, rule, who, rows, foot, seg }) {
  const head =
    `          <div class="dock dock--n">\n` +
    `            <div class="dock__head"><span class="dock__grip"></span>` +
    `<span class="dock__title">${title}</span><i class="tag">${rule}</i>` +
    `<i class="tag tag--who">${who}</i><span class="dock__sp"></span><span class="x">×</span></div>\n`
  const segHtml =
    seg === undefined
      ? ''
      : `            <div class="seg2">` +
        seg.map((s, i) => `<span${i === 0 ? ' class="on"' : ''}>${s}</span>`).join('') +
        `</div>\n`
  const body =
    `            <div class="dock__body">\n` +
    rows.map(([k, v]) => `              <div class="wk"><span class="k">${k}</span><span class="v">${v}</span></div>\n`).join('') +
    `            </div>\n`
  const footHtml =
    `            <div class="dock__foot">` +
    foot.map(([label, cls]) => `<div class="dbtn ${cls}">${label}</div>`).join('') +
    `</div>\n`
  return head + segHtml + body + footHtml + `          </div>`
}

/** 组帧：换 id、关战况高亮、插装饰与面板、可选换边与底行 */
function mkFrame(id, panel, opts) {
  const o = opts || {}
  let t = base.replace('id="p15"', `id="${id}"`)
  t = t.replace('<div class="ico on" title="战况">', '<div class="ico" title="战况">')
  if (o.rows !== undefined) t = replaceHexbox(t, o.rows)
  if (o.units !== undefined) {
    t = t
      .replaceAll('轴-106步兵师', o.units[0])
      .replaceAll('轴-129步兵师', o.units[1])
      .replaceAll('轴-15步兵师', o.units[2])
      .replaceAll('轴-184装甲营', o.units[3])
  }
  if (o.deco !== undefined) t = withDeco(t, o.deco)
  t = withPanel(t, panel)
  if (o.date !== undefined) {
    const footStart = t.indexOf('<div class="foot">')
    const footEnd = t.indexOf('</div>', footStart)
    let foot = t.slice(footStart, footEnd)
    foot = foot
      .replace(/<span class="num">[^<]*<\/span>/, `<span class="num">${o.date}</span>`)
      .replace(/回合 <b class="num">[^<]*<\/b>/, `回合 <b class="num">${o.turn}</b>`)
      .replace(/决策方 <b>[^<]*<\/b>/, `决策方 <b>${o.side}</b>`)
      .replace(/<span class="vp num">控制 轴 [^<]*<\/span>/, `<span class="vp num">控制 ${o.ctrl}</span>`)
    t = t.slice(0, footStart) + foot + t.slice(footEnd)
  }
  if (o.soviet === true) {
    t = t
      .split('决策方 <b>轴心</b>')
      .join('决策方 <b>苏军</b>')
      .split('<span>控制</span><b>轴心</b>')
      .join('<span>控制</span><b>苏军</b>')
  }
  return t
}

/** 整块替换 hexbox（深度计法，避免字符串全等匹配） */
function replaceHexbox(text, rows) {
  const ls = text.split('\n')
  const start = ls.findIndex((l) => l.includes('<div class="hexbox">'))
  if (start < 0) throw new Error('hexbox not found')
  let depth = 0
  let end = start
  for (let i = start; i < ls.length; i++) {
    depth += (ls[i].match(/<div\b/g) || []).length - (ls[i].match(/<\/div>/g) || []).length
    if (depth === 0) {
      end = i
      break
    }
  }
  const block = [
    '          <div class="hexbox">',
    `            <div class="hexbox__head"><b class="num">${rows.hex}</b><span>${rows.terrain}</span></div>`,
    ...rows.kv.map(([k, v]) => `            <div class="kv"><span>${k}</span><b class="num">${v}</b></div>`),
    '          </div>',
  ]
  return ls.slice(0, start).concat(block, ls.slice(end + 1)).join('\n')
}

function wrap(id, cap, body) {
  return `    <div class="wrap">
      <p class="cap"><b>${id} · ${cap}</b></p>
${body}
    </div>
`
}

/* ── p57 修建空军基地（15.3，1 SP/级） ── */
const p57 = mkFrame(
  'p57',
  worksPanel({
    title: '修建空军基地',
    rule: '15.3',
    who: '12 军 HQ',
    rows: [
      ['目标格', '<b>36.13</b> · 本格 · 无基地'],
      ['费用', '<b class="cost">1 SP</b> / 级 · 缓存 <b>轴 5 → 4</b>'],
      ['结果', '<b class="go">落成 1 级</b> · 防空 1'],
    ],
    foot: [
      ['修建（付 1 SP）', 'dbtn--p'],
      ['取消', 'dbtn--g'],
    ],
  }),
  {
    rows: { hex: '36.13', terrain: '城镇', kv: [['控制', '轴心'], ['堆叠', '1 / 4'], ['基地', '0'], ['工事', '0']] },
    units: ['轴-12军HQ', '轴-129步兵师', '轴-15步兵师', '轴-184装甲营'],
    deco: [hexg(312, 90, false), hexg(234, 45, false), hexg(273, 112.5, false), hexg(273, 67.5, true), hexLabel(273, 115, '36.13')].join(
      '\n',
    ),
  },
)

/* ── p58 改进空军基地（1 → 2 级，2 格内） ── */
const p58 = mkFrame(
  'p58',
  worksPanel({
    title: '改进空军基地',
    rule: '15.3',
    who: '12 军 HQ',
    rows: [
      ['目标格', '<b>40.20</b> · 距 1 格 · 己方基地 1 级'],
      ['费用', '<b class="cost">1 SP</b> / 级 · 缓存 <b>轴 5 → 4</b>'],
      ['结果', '<b class="go">1 → 2 级</b> · 防空 2'],
    ],
    foot: [
      ['改进（付 1 SP）', 'dbtn--p'],
      ['取消', 'dbtn--g'],
    ],
  }),
  {
    rows: { hex: '36.13', terrain: '城镇', kv: [['控制', '轴心'], ['堆叠', '1 / 4'], ['基地', '0'], ['工事', '0']] },
    units: ['轴-12军HQ', '轴-129步兵师', '轴-15步兵师', '轴-184装甲营'],
    deco: [hexg(273, 67.5, false), hexg(273, 112.5, false), hexg(312, 90, true), hexLabel(312, 138, '40.20')].join(
      '\n',
    ),
  },
)

/* ── p59 缩减空军基地（15.4，免费） ── */
const p59 = mkFrame(
  'p59',
  worksPanel({
    title: '缩减空军基地',
    rule: '15.4',
    who: '12 军 HQ',
    rows: [
      ['目标格', '<b>40.20</b> · 距 1 格 · 己方基地 2 级'],
      ['费用', '<b class="cost">0 SP</b>'],
      ['状态', '本阶段未缩减'],
      ['结果', '<b class="go">2 → 1 级</b> · 防空 1'],
    ],
    foot: [
      ['缩减', 'dbtn--p'],
      ['取消', 'dbtn--g'],
    ],
  }),
  {
    rows: { hex: '36.13', terrain: '城镇', kv: [['控制', '轴心'], ['堆叠', '1 / 4'], ['基地', '0'], ['工事', '0']] },
    units: ['轴-12军HQ', '轴-129步兵师', '轴-15步兵师', '轴-184装甲营'],
    deco: [hexg(312, 90, true), hexLabel(312, 138, '40.20')].join('\n'),
  },
)

/* ── p60 修建环形工事（16.0b，2 SP/级） ── */
const p60 = mkFrame(
  'p60',
  worksPanel({
    title: '修建环形工事',
    rule: '16.0b',
    who: '29 摩步侦察营',
    rows: [
      ['目标格', '<b>36.13</b> · 本格 · 工事 0'],
      ['费用', '<b class="cost">2 SP</b> / 级 · 缓存 <b>轴 5 → 3</b>'],
      ['结果', '<b class="go">0 → 1 级</b>'],
    ],
    foot: [
      ['修建（付 2 SP）', 'dbtn--p'],
      ['取消', 'dbtn--g'],
    ],
  }),
  {
    rows: { hex: '36.13', terrain: '城镇', kv: [['控制', '轴心'], ['堆叠', '1 / 4'], ['基地', '0'], ['工事', '0']] },
    units: ['轴-29摩步侦察营', '轴-129步兵师', '轴-15步兵师', '轴-184装甲营'],
    deco: [hexg(312, 90, false), hexg(312, 45, false), hexg(273, 67.5, true), hexLabel(273, 115, '36.13')].join('\n'),
  },
)

/* ── p61 缩减环形工事（16.0c，免费） ── */
const p61 = mkFrame(
  'p61',
  worksPanel({
    title: '缩减环形工事',
    rule: '16.0c',
    who: '29 摩步侦察营',
    rows: [
      ['目标格', '<b>36.13</b> · 本格 · 工事 1'],
      ['费用', '<b class="cost">0 SP</b>'],
      ['结果', '<b class="go">1 → 0 级</b>'],
    ],
    foot: [
      ['缩减', 'dbtn--p'],
      ['取消', 'dbtn--g'],
    ],
  }),
  {
    rows: { hex: '36.13', terrain: '城镇', kv: [['控制', '轴心'], ['堆叠', '1 / 4'], ['基地', '0'], ['工事', '1']] },
    units: ['轴-29摩步侦察营', '轴-129步兵师', '轴-15步兵师', '轴-184装甲营'],
    deco: [hexg(273, 67.5, true), hexLabel(273, 115, '36.13')].join('\n'),
  },
)

/* ── p62 建造标记（专规 3.5，桥 / 简易机场二选一） ── */
const p62 = mkFrame(
  'p62',
  worksPanel({
    title: '放置建造标记',
    rule: '专规 3.5',
    who: '106 步兵师',
    seg: ['桥', '简易机场'],
    rows: [
      ['目标格', '未选 · 图上点'],
      ['费用', '<b class="cost">0 SP</b> · 标记 余 <b>2 / 3</b>'],
      ['结果', '<b class="go">桥</b> · 改该格过河取费'],
    ],
    foot: [
      ['放置建设标记', 'dbtn--p'],
      ['取消', 'dbtn--g'],
    ],
  }),
  {
    rows: { hex: '36.13', terrain: '城镇', kv: [['控制', '轴心'], ['堆叠', '4 / 4'], ['基地', '0'], ['工事', '2']] },
    deco: [
      hexg(273, 67.5, false),
      hexg(312, 90, false),
      hexg(312, 45, false),
      hexg(234, 45, false),
      hexg(234, 90, false),
      hexg(273, 112.5, false),
    ].join('\n'),
  },
)

/* ── p63 苏方同窗（按边分：换底行、换控制、换算子，8.1 / 回合 7） ── */
const p63 = mkFrame(
  'p63',
  worksPanel({
    title: '修建环形工事',
    rule: '16.0b',
    who: '20 军 HQ',
    rows: [
      ['目标格', '<b>36.13</b> · 本格 · 工事 0'],
      ['费用', '<b class="cost">2 SP</b> / 级 · 缓存 <b>苏 2 → 0</b>'],
      ['结果', '<b class="go">0 → 1 级</b>'],
    ],
    foot: [
      ['修建（付 2 SP）', 'dbtn--p'],
      ['取消', 'dbtn--g'],
    ],
  }),
  {
    rows: { hex: '36.13', terrain: '城镇', kv: [['控制', '苏军'], ['堆叠', '1 / 4'], ['基地', '0'], ['工事', '0']] },
    units: ['苏-20军HQ', '苏-145步兵师', '苏-109步兵师', '苏-38坦克步兵师'],
    date: '1941.8.1',
    turn: '7/19',
    side: '苏军',
    ctrl: '轴 9 · 苏 2',
    soviet: true,
    deco: [hexg(312, 90, false), hexg(273, 67.5, true), hexLabel(273, 115, '36.13')].join('\n'),
  },
)

const frames =
  addStyle +
  wrap(
    'p57',
    '修建空军基地（15.3 · 1 SP/级 · 本格）',
    p57 +
      `
      <p class="note">窗只有三行：目标格（地图点定的回执）· 费用（1 SP/级，现付 1）· 结果（落成几级）。施工者不进正文，只在窗头 tag 写这枚的名字。候选格由地图直铺（虚线六边形），点定后只留一个实线环 + 格号。</p>`,
  ) +
  wrap(
    'p58',
    '改进空军基地（1 → 2 级 · 2 格内）',
    p58 +
      `
      <p class="note">同一扇窗、同一个「修建」键：目标已是己方基地就变成改进，标题跟动作名走，费用仍是 1 SP/级。等级每回合只升一级、上限 3 级这两条不写成正文，只体现在「1 → 2 级」这一行结果里。</p>`,
  ) +
  wrap(
    'p59',
    '缩减空军基地（15.4 · 免费 · 每阶段一次）',
    p59 +
      `
      <p class="note">缩减类（15.4 / 16.0c）费用固定为 0 SP，所以费用行只写 <b>0 SP</b> 不写解释；「本阶段未缩减」是唯一需要玩家看的状态，缩减过就整项不出现。</p>`,
  ) +
  wrap(
    'p60',
    '修建环形工事（16.0b · 2 SP/级 · 本格 / 2 格内）',
    p60 +
      `
      <p class="note">工事走格内小队途径：施工者是格内那枚战斗面、本阶段未移动的小队。窗里不列「本格 / 2 格内」两个按钮——那是地图上候选格铺多大范围的事，窗只回执点定的那一格。</p>`,
  ) +
  wrap(
    'p61',
    '缩减环形工事（16.0c · 免费）',
    p61 +
      `
      <p class="note">与修建同壳，只差标题、费用与结果三处。印刷工事（1.3a 永久）与已满级格整项不出现，不摆灰按钮。</p>`,
  ) +
  wrap(
    'p62',
    '放置建造标记（专规 3.5 · 桥 / 简易机场）',
    p62 +
      `
      <p class="note">全组唯一有分支的窗：桥 / 简易机场用两格分段条（窗内只做这一个选择），落位仍在地图上点格，底行才出现「放置建设标记」。目标未选时那一行写「未选 · 图上点」，不预填格号。</p>`,
  ) +
  wrap(
    'p63',
    '苏方同窗（按边分：底行 / 控制 / 算子 / 缓存换本方）',
    p63 +
      `
      <p class="note">一套布局两帧：只换算子、控制、缓存与决策方，几何不动。苏方多一条 2.3e 禁建期口径——禁建期内这些项整项不出现，也不灰。</p>`,
  )

/* mokup-v8 的网格画笔只覆盖到 p15–p20；v16 各帧在脚本之后，这里补画一次空网格 */
const hexPainter = `<script>
  (function paintMissing() {
    var TINT = [
      'rgba(24, 26, 8, 0.10)',
      'rgba(70, 74, 28, 0.07)',
      'rgba(20, 22, 6, 0.11)',
      'rgba(96, 96, 40, 0.05)',
      'rgba(14, 16, 4, 0.13)'
    ]
    function rnd(a, b) {
      var v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453
      return v - Math.floor(v)
    }
    function paint(map) {
      var grid = map.querySelector('.grid')
      if (!grid || grid.childElementCount > 0) return
      var W = map.clientWidth
      var H = map.clientHeight
      if (W < 10 || H < 10) return
      var rows = Math.ceil((H - 45) / 45) + 2
      var cols = Math.ceil((W - 52) / 39) + 3
      for (var r = -1; r < rows; r++) {
        for (var c = -1; c < cols; c++) {
          var x = c * 39
          var y = r * 45 + (c % 2 ? 22.5 : 0)
          var el = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
          el.setAttribute('class', 'hex')
          el.setAttribute('viewBox', '0 0 52 45')
          el.style.left = x + 'px'
          el.style.top = y + 'px'
          var t = TINT[Math.floor(rnd(c + 7, r + 3) * TINT.length)]
          el.innerHTML =
            '<polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5" style="fill:' +
            t +
            ';stroke:rgba(0,0,0,0.5);stroke-width:1"/>'
          grid.appendChild(el)
        }
      }
    }
    document.querySelectorAll('.phone .map').forEach(paint)
  })()
</script>
`

fs.writeFileSync(OUT, src.replace('</body>', frames + hexPainter + '</body>'), 'utf8')
console.log('written ' + OUT)
