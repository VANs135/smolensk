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
  /* 设置 · 图层勾选：两列八格，勾是方块填充，不用 emoji 与字形 */
  .cks { display: grid; grid-template-columns: 1fr 1fr; gap: 1px 10px; padding: 2px 10px; }
  .ck { display: flex; align-items: center; gap: 6px; font-size: 11px; line-height: 15px; color: #b3bab4; }
  .ck__b { position: relative; flex: 0 0 auto; width: 11px; height: 11px; border: 1px solid #6f776f; }
  .ck__b.on::after { content: ''; position: absolute; inset: 2px; background: #e7ece7; }
  /* 菜单当前项：v10 只写了 on 类、没给样式，这里补一条左缘白线 */
  .mi.on { color: #f2f6f3; box-shadow: inset 2px 0 0 #f2f6f3; }
</style>
`

/* ── 一、记录轨与盒（240，只读；轴 / 苏各一帧，名册与本方盒子按边给） ── */
const trackRowsOf = (rows) =>
  rows
    .map(([k, v]) => `              <div class="rl__r"><span class="rl__k">${k}</span><b>${v}</b></div>`)
    .join('\n')

const modeTrackPanel = (sideLabel, cache, boxRows) => `          <div class="sheet sheet--mid">
            <div class="sheet__head"><b>战况</b><span class="sub">记录轨与盒</span><span class="x">×</span></div>
            <div class="rl">
              <div class="rl__r"><span class="rl__k">回合</span><b>T13 · 1941.8.19</b></div>
              <div class="rl__r"><span class="rl__k">轨位</span><b>13 / 16</b></div>
              <div class="rl__r"><span class="rl__k">天气</span><b>受限飞行</b></div>
              <div class="rl__r"><span class="rl__k">铁路容量</span><b>轴 1 · 苏 3</b><i class="hint">7.19 升</i></div>
              <div class="rl__r"><span class="rl__k">缓存 · ${sideLabel}</span><b>${cache}</b></div>
            </div>
            <div class="rl__h">盒 · 名册 · ${sideLabel}</div>
            <div class="rl">
${trackRowsOf(boxRows)}
            </div>
          </div>`

const trackPanel = modeTrackPanel('轴', '1', [
  ['死亡堆', '26 枚'],
  ['损毁池', '3 枚'],
  ['编队抽牌', '0 枚'],
  ['特殊补员', '2 枚'],
  ['空军盒 · 轴', '4 枚'],
])

const trackPanelSoviet = modeTrackPanel('苏', '2', [
  ['死亡堆', '22 枚'],
  ['损毁池', '2 枚'],
  ['编队抽牌', '3 枚'],
  ['特殊补员', '1 枚'],
  ['空军盒 · 苏', '2 枚'],
  ['图边盒 · 苏', '3 枚'],
])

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

/* ── 四、设置（320，四节） ── */
const layerBoxes = [
  ['扫描图', ['image', true]],
  ['网格', ['grid', true]],
  ['格号', ['labels', false]],
  ['河 / 路 / 铁', ['edges', true]],
  ['控制标记', ['control', true]],
  ['ZOC', ['zoc', true]],
  ['整堆叠', ['stack', false]],
  ['深色界面', ['dark', false]],
]
const layerGrid = layerBoxes
  .map(
    ([label, [, on]]) =>
      `                <label class="ck"><span class="ck__b${on ? ' on' : ''}"></span>${label}</label>`,
  )
  .join('\n')

const settingsPanel = `          <div class="sheet sheet--full">
            <div class="sheet__head"><b>设置</b><span class="x">×</span></div>
            <div class="rlwrap">
            <div class="rl__h">视图</div>
            <div class="cks">
${layerGrid}
            </div>
            <div class="rl__h">对局控制</div>
            <div class="rl">
              <div class="rl__r"><span class="rl__k">对局模式</span><b>热座</b></div>
              <div class="rl__r"><span class="rl__k">视角</span><span class="mini mini--on">轴心国</span><span class="mini">苏联</span></div>
            </div>
            <div class="rl__h">联机</div>
            <div class="rl">
              <div class="rl__r"><span class="rl__k">状态</span><b>未联机</b><span class="rl__sp"></span><span class="mini">加入房间</span></div>
            </div>
            <div class="rl__h">记录器</div>
            <div class="rl">
              <div class="rl__r"><span class="rl__k">日志</span><i class="hint">smolensk-log-*.jsonl</i><span class="rl__sp"></span><span class="mini">开始记录</span></div>
            </div>
            </div>
          </div>`

const frames =
  addStyle +
  wrap(
    'p42',
    `<b>p42 · 战况 → 记录轨与盒（240，只读）· 轴方</b>
        这窗只摆读数：回合 / 轨位 / 天气 / 铁路容量 / 缓存五行（前四项是记录轨的三个标记——2.2 回合标记、专规 1.5 天气、13.3b 铁路容量，8.19 后轴 1 · 苏 3），下面「盒 · 名册」列本方盒各自在册多少枚。**轴苏分开给帧**：本帧只列轴方的盒（死亡堆 / 损毁池 / 编队抽牌 / 特殊补员 / 空军盒），图边盒是苏方专属（offMapBox.edge.sovietOnly），轴方窗里整行不出现；缓存也只写本方那一枚数`,
    mkFrame('p42', trackPanel, '战况', '增援阶段', '当日援军')
      .split('1941.7.12')
      .join('1941.8.19')
      .split('<b class="num">3/8</b>')
      .join('<b class="num">13/16</b>'),
  ) +
  wrap(
    'p46',
    `<b>p46 · 同一扇窗的苏方（底行决策方改苏军、算子换苏军，名册只列苏方盒）</b>
        同一个组件换个边就是另一扇：底行「决策方 苏军」、左上格盒「控制 苏军」、堆叠条四枚一起换成苏军算子；名册多出「图边盒 · 苏」（1.4b / 6.1b 的图边进场盒是苏方专属），空军盒只写本方那 2 枚。缓存那行也只写苏方的 2 枚，不把对面数混进来`,
    mkFrame('p46', trackPanelSoviet, '战况', '增援阶段', '当日援军', true)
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
  ) +
  wrap(
    'p45',
    `<b>p45 · 设置（320，栏底齿轮）</b>
        原来那条 `+"`settings`"+` 抽屉拆成四节直摆：视图（五个图层图层勾选 + ZOC + 整堆叠 + 深色界面，共八格两列）、对局控制（对局模式只读、视角两枚单选、快捷键入口）、联机（未联机一行 + 加入房间）、记录器（日志文件名与开始记录）。模式与视角按 `+"`hotseat`"+` 真值走：热座才给视角切换，PVE 与联机锁视角时整块不出现；快捷键进 L5 的 `+"`HotkeyHelpPanel`"+``,
    mkFrame('p45', settingsPanel, '战况', '增援阶段', '当日援军')
      .split('1941.7.12')
      .join('1941.8.19')
      .split('<b class="num">3/8</b>')
      .join('<b class="num">13/16</b>'),
  )

/* 战况菜单（v10 的 p23）：撤掉「补给账本」一项，把「记录轨与盒」标成当前项，并改说明文字 */
const menuPatched = src
  .replace(/\n\s*<div class="mi on"><span>补给账本<\/span><\/div>/g, '')
  .replace('<div class="mi"><span>记录轨与盒</span></div>', '<div class="mi on"><span>记录轨与盒</span></div>')
  .replace(
    '战况拆成五块，一个图标装不下 ⇒ 图标先出菜单，点条目才出面板；当前项带标记（此处示意「补给账本」）',
    '战况拆成四块（操作反馈 / 记录轨与盒 / 增援 / 胜利条件），一个图标装不下 ⇒ 图标先出菜单，点条目才出面板；当前项带标记（此处示意「记录轨与盒」）',
  )

fs.writeFileSync(OUT, menuPatched.replace('  </body>', frames + '  </body>'), 'utf8')
console.log('written', OUT)
