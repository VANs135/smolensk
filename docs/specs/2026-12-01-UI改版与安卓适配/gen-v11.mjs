import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const FILE = DIR + '/mockup-v10.html'
const OUT = DIR + '/mockup-v11.html'

const src = fs.readFileSync(FILE, 'utf8')
const lines = src.split('\n')

/** 取 class="phone" id="pNN" 的帧整块（按 <div / </div> 计数） */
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

/** 把 on 挪到指定 title 的那枚图标 */
function barWithOn(text, onTitle) {
  return text
    .replace(/<div class="ico([^"]*)"( title="([^"]*)")?>/g, (m, cls, t) => {
      const clean = cls.replace(/\s*\bon\b/g, '').trim()
      return `<div class="ico${clean === '' ? '' : ' ' + clean}"${t ?? ''}>`
    })
    .replace(
      new RegExp(`<div class="ico([^"]*)" title="${onTitle}">`),
      `<div class="ico$1 on" title="${onTitle}">`,
    )
}

/** 把面板插到 .map 的闭合 </div> 之前（即 foot 之前那一行） */
function withPanel(text, panel) {
  const ls = text.split('\n')
  const footAt = ls.findIndex((l) => l.includes('<div class="foot">'))
  let closeAt = footAt - 1
  while (ls[closeAt].trim() === '') closeAt--
  if (!ls[closeAt].includes('</div>')) throw new Error('map close not found: ' + ls[closeAt])
  return ls.slice(0, closeAt).concat(panel.split('\n'), ls.slice(closeAt)).join('\n')
}

function mkFrame(id, panel, onTitle, stage, seg, soviet) {
  const t = withPanel(base.replace('id="p15"', `id="${id}"`), panel)
  const ls = t.split('\n')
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
  const bar = barWithOn(ls.slice(barStart, barEnd + 1).join('\n'), onTitle)
  let out = ls.slice(0, barStart).concat(bar.split('\n'), ls.slice(barEnd + 1)).join('\n')
  if (stage !== undefined) out = out.split('移动阶段').join(stage)
  if (seg !== undefined) out = out.split('模式与移动环节').join(seg)
  if (soviet === true) {
    out = out
      .split('轴心').join('苏军')
      .split('轴-106步兵师').join('苏-145步兵师')
      .split('轴-129步兵师').join('苏-210步兵师')
      .split('轴-15步兵师').join('苏-26坦克步兵师')
      .split('轴-184装甲营').join('苏-38坦克步兵师')
  }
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
  .sheet--mid.sheet { width: 240px; }
  /* 记录轨 / 账本 / 胜利点：一律「名字暗、数值亮」两列行，行高与 22dp 节奏对齐 */
  .rl { display: flex; flex-direction: column; gap: 2px; padding: 3px 10px; font-size: 11px; color: #b3bab4; }
  .rl__hr { height: 1px; background: #2a2f2a; margin: 6px 10px 3px; }
  .rl__h { padding: 7px 10px 2px; font-size: 10px; letter-spacing: 0.06em; color: #7f8880; }
  .rl__r { display: flex; align-items: baseline; gap: 6px; line-height: 16px; }
  .rl__k { flex: 0 0 64px; color: #7f8880; }
  .rl__r > b { color: #e7ece7; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .rl__sp { flex: 1 1 auto; }
  .rl__r .mini { flex: 0 0 auto; margin-left: 0; }
  .rl__r .mini--on { margin-left: 0; }
  .rl__r > i { font-style: normal; flex: 0 0 auto; }
  .rl__r i.on { color: #a8d1a4; }
  .rl__r i.off { color: #e0897c; }
  .rl__r i.hint { font-size: 10px; color: #7f8880; }
  /* 胜利条件：一方一行，四段（方 / 城 / 目标格 / 结论） */
  .vr { display: flex; flex-direction: column; gap: 4px; padding: 3px 10px; }
  .vr__r { display: flex; align-items: baseline; gap: 8px; font-size: 11px; color: #e7ece7; }
  .vr__s { flex: 0 0 14px; color: #f2f6f3; }
  .vr__c { color: #b3bab4; }
  .vr__c b, .vr__n b { color: #e7ece7; font-variant-numeric: tabular-nums; }
  .vr__n { margin-left: auto; color: #7f8880; white-space: nowrap; }
  /* 全高窗：内容区自滚，结论条钉底 */
  .sheet--full .rlwrap { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding-bottom: 4px; }
</style>
`

/* ── 一、记录轨与盒（240，只读） ── */
const trackRows = [
  ['死亡堆', '26 枚', ''],
  ['损毁池', '3 枚', ''],
  ['编队抽牌', '0 枚', ''],
  ['特殊补员', '2 枚', ''],
  ['空军盒', '轴 4 · 苏 2', ''],
  ['图边盒', '苏 3', ''],
]
const trackList = trackRows
  .map(([k, v]) => `              <div class="rl__r"><span class="rl__k">${k}</span><b>${v}</b></div>`)
  .join('\n')

const trackPanel = `          <div class="sheet sheet--mid">
            <div class="sheet__head"><b>战况</b><span class="sub">记录轨与盒</span><span class="x">×</span></div>
            <div class="rl">
              <div class="rl__r"><span class="rl__k">回合</span><b>T13 · 1941.8.19</b></div>
              <div class="rl__r"><span class="rl__k">轨位</span><b>13 / 16</b></div>
              <div class="rl__r"><span class="rl__k">天气</span><b>受限飞行</b></div>
              <div class="rl__r"><span class="rl__k">铁路容量</span><b>轴 1 · 苏 3</b><i class="hint">7.19 升</i></div>
            </div>
            <div class="rl__h">盒 · 名册</div>
            <div class="rl">
${trackList}
            </div>
          </div>`

/* ── 二、补给账本（320，SP 站 + 缓存投放） ── */
const dumpRows = [
  ['36.13', '3 SP + 2 T'],
  ['34.17', '2 SP'],
  ['19.27', '1 SP'],
]
const dumpList = dumpRows
  .map(
    ([hex, v]) => `              <div class="rl__r"><span class="rl__k">${hex}</span><b>${v}</b><span class="rl__sp"></span><span class="mini">拆 1</span><span class="mini">加总</span></div>`,
  )
  .join('\n')

const ledgerPanel = `          <div class="sheet">
            <div class="sheet__head"><b>战况</b><span class="sub">补给账本</span><span class="x">×</span></div>
            <div class="rl">
              <div class="rl__r"><span class="rl__k">持仓</span><b>轴 6 SP · 2 T</b></div>
              <div class="rl__r"><span class="rl__k"></span><b>苏 7 SP · 5 T</b></div>
              <div class="rl__r"><span class="rl__k">缓存</span><b>轴 1 · 苏 2</b><span class="rl__sp"></span><span class="mini mini--on">投放</span></div>
            </div>
            <div class="rl__h">补给站 · 轴方</div>
            <div class="rl">
${dumpList}
            </div>
            <div class="rl__h">运输点数</div>
            <div class="rl">
              <div class="rl__r"><span class="rl__k">轴方</span><b>2 枚 · 5 点</b><i class="hint">已载 1</i><span class="rl__sp"></span><span class="mini">合并</span><span class="mini">拆分</span></div>
            </div>
          </div>`

/* ── 三、胜利条件复核（320，只读） ── */
const cityRows = [
  ['Smolensk', '34.17 + 34.18', 'on'],
  ['Vitebsk', '19.27 + 19.28', 'on'],
  ['Orsha', '18.18', 'on'],
  ['Mogilev', '15.10', 'on'],
  ['Bobruysk', '2.2', 'off'],
  ['Vyazma', '56.20', 'off'],
  ['Rzhev', '60.34', 'off'],
]
const cityList = cityRows
  .map(
    ([name, hex, mark]) =>
      `              <div class="rl__r"><span class="rl__k">${name}</span><b>${hex}</b><span class="rl__sp"></span><i class="${mark}">${mark === 'on' ? '✓' : '✗'}</i></div>`,
  )
  .join('\n')

const victoryPanel = `          <div class="sheet sheet--full">
            <div class="sheet__head"><b>战况</b><span class="sub">胜利条件</span><span class="x">×</span></div>
            <div class="rlwrap">
            <div class="vr">
              <div class="vr__r"><span class="vr__s">苏</span><span class="vr__c">Vyazma + Rzhev <b>0/2</b></span><span class="vr__n">目标格 <b>3</b> · ≥9</span><span class="mini">未达成</span></div>
              <div class="vr__r"><span class="vr__s">轴</span><span class="vr__c">五城全部格 <b>4/5</b></span><span class="vr__n">目标格 <b>8</b> · ≥8</span><span class="mini">未达成</span></div>
            </div>
            <div class="rl__hr"></div>
            <div class="rl">
${cityList}
            </div>
            <div class="rl__hr"></div>
            <div class="rl">
              <div class="rl__r"><span class="rl__k">共 11 处</span><b>苏 3 · 轴 8</b></div>
              <div class="rl__r"><span class="rl__k">控制账本</span><b>94 格</b><i class="hint">已登记</i></div>
            </div>
            </div>
            <div class="st-ack">未达成 · 游戏继续</div>
          </div>`

const frames =
  addStyle +
  wrap(
    'p42',
    `<b>p42 · 战况 → 记录轨与盒（240，只读）</b>
        第一块只摆读数：回合 / 轨位 / 天气 / 铁路容量四行是记录轨的三个标记（2.2 回合标记、专规 1.5 天气、13.3b 铁路容量，8.19 后轴 1 · 苏 3），下面「盒 · 名册」列六个盒各自在册多少枚。名册与判定全来自引擎，这里不铺任何改表按钮（推进回合标记 / 置天气 / 设运力是裁判工具，只在验证页出现）`,
    mkFrame('p42', trackPanel, '战况', '增援阶段', '当日援军')
      .split('1941.7.12')
      .join('1941.8.19')
      .split('<b class="num">3/8</b>')
      .join('<b class="num">13/16</b>'),
  ) +
  wrap(
    'p43',
    `<b>p43 · 战况 → 补给账本（320）</b>
        第二块是账本：顶上两行是全方持仓（SP 与 T 分开；1 SP = 4 T）与补给缓存枚数，缓存那行右侧是唯一的动作「投放」——按下即关窗、转地图选格。下面按格列补给站（含 SP 的位置即补给站，12.1b），每行右端两枚小钮是 12.1a 的拆分 / 加总；再下面一行是运输点数（13.2c 合并 / 拆分、13.2f 装卸）。本帧在 19 Aug 之后，3.4b 的装甲集群归属行已整块消失`,
    mkFrame('p43', ledgerPanel, '战况', '增援阶段', '当日援军')
      .split('1941.7.12')
      .join('1941.8.19')
      .split('<b class="num">3/8</b>')
      .join('<b class="num">13/16</b>'),
  ) +
  wrap(
    'p44',
    `<b>p44 · 战况 → 胜利条件（320，只读）</b>
        第三块两行结论：苏方「Vyazma + Rzhev 0/2 ＋ 目标格 3 · ≥9」，轴方「五城全部格 4/5 ＋ 目标格 8 · ≥8」，阈值随日期自动切档（19 Aug 起进 5.0b 的决胜档，所以是 9 / 8 而不是 7 / 6）。下面按城列格号与 ✓/✗（双格城市 Smolensk、Vitebsk 两格都算），再一行目标格总账与 5.0c 控制账本已登记格数。窗底那一条只写结论，不写判定条文`,
    mkFrame('p44', victoryPanel, '战况', '增援阶段', '当日援军')
      .split('1941.7.12')
      .join('1941.8.19')
      .split('<b class="num">3/8</b>')
      .join('<b class="num">13/16</b>'),
  )

fs.writeFileSync(OUT, src.replace('  </body>', frames + '  </body>'), 'utf8')
console.log('written', OUT)
