/* eslint-disable no-unused-vars -- 样稿生成脚本：保留的草稿片段不参与门禁 */
import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const FILE = DIR + '/mockup-v13.html'
const OUT = DIR + '/mockup-v14.html'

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

function withPanel(text, panel) {
  const ls = text.split('\n')
  const footAt = ls.findIndex((l) => l.includes('<div class="foot">'))
  let closeAt = footAt - 1
  while (ls[closeAt].trim() === '') closeAt--
  if (!ls[closeAt].includes('</div>')) throw new Error('map close not found: ' + ls[closeAt])
  return ls.slice(0, closeAt).concat(panel.split('\n'), ls.slice(closeAt)).join('\n')
}

const SOVIET_SWAP = [
  ['轴心', '苏军'],
  ['轴-106步兵师', '苏-145步兵师'],
  ['轴-129步兵师', '苏-210步兵师'],
  ['轴-15步兵师', '苏-26坦克步兵师'],
  ['轴-184装甲营', '苏-38坦克步兵师'],
]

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
  if (soviet === true) out = SOVIET_SWAP.reduce((acc, [a, b]) => acc.split(a).join(b), out)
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
  /* 战斗会话：一步一屏，顶上一条步序，底行唯一出口 */
  .stepline { display: flex; align-items: center; gap: 8px; padding: 0 10px 3px; font-size: 10px;
    letter-spacing: 0.06em; color: #7f8880; }
  .stepline b { color: #f2f6f3; font-variant-numeric: tabular-nums; letter-spacing: 0; }
  .stebar { flex: 1 1 auto; height: 2px; background: #2a2f2a; }
  .stebar i { display: block; height: 2px; background: #c6d0cb; }
  .pk__c { position: relative; }
  .pk__n { position: absolute; right: -4px; bottom: -4px; padding: 0 2px; font-size: 9px; line-height: 11px;
    background: #c1483b; color: #121412; font-weight: 600; font-variant-numeric: tabular-nums; }
  .minirow { display: flex; flex-wrap: wrap; gap: 4px; padding: 2px 10px; }
  .minirow > .lbl { flex: 0 0 auto; font-size: 10px; color: #7f8880; align-self: center; margin-right: 2px; }
</style>
`

const BAD = '          '

/* ── p51：第 2 / 9 步 · 战斗补给（9.5 / 12.4） ── */
const supplyStep = `          <div class="dock">
            <div class="dock__head"><span class="dock__grip"></span><span class="dock__title">战斗结算（9.2）· 格 36.13</span><i class="tag">9.2</i><span class="dock__sp"></span><span class="x">×</span></div>
            <div class="dock__body">
              <div class="stepline"><b>2</b> / 9 · 战斗补给<div class="stebar"><i style="width: 22%"></i></div></div>
              <div class="dln">攻方来源 <b>36.13</b>（5 SP / 2 T）</div>
              <div class="dsec">参战攻方</div>
              <div class="pk">
                <div class="pk__c"><img src="./样稿素材/轴-106步兵师.png" alt=""></div>
                <div class="pk__c"><img src="./样稿素材/轴-184装甲营.png" alt=""></div>
                <div class="pk__c"><img src="./样稿素材/轴-SSR-德意志团.png" alt=""></div>
                <div class="pk__c"><img src="./样稿素材/轴-SSR-摩托营.png" alt=""></div>
              </div>
            </div>
            <div class="dock__foot">
              <div class="dbtn dbtn--p">确认攻方补给</div>
            </div>
          </div>`

/* ── p52：第 4 / 9 步 · 宣布地形（9.4b / 9.4c） ── */
const terrainStep = `          <div class="dock">
            <div class="dock__head"><span class="dock__grip"></span><span class="dock__title">战斗结算（9.2）· 格 36.13</span><i class="tag">9.4b</i><span class="dock__sp"></span><span class="x">×</span></div>
            <div class="dock__body">
              <div class="stepline"><b>4</b> / 9 · 地形<div class="stebar"><i style="width: 44%"></i></div></div>
              <div class="dln">攻方堆叠 <b>35.13</b>（106 步兵师 · 4 枚）</div>
              <div class="minirow"><span class="lbl">格内 / 格边</span><span class="mini mini--on">沿用守方</span><span class="mini">格内：Open</span><span class="mini">格内：Village</span></div>
              <div class="dline"></div>
              <div class="dln">守方防御地形 <b>36.13</b></div>
              <div class="minirow"><span class="lbl">只取格内</span><span class="mini">Open</span><span class="mini mini--on">Village</span></div>
            </div>
            <div class="dock__foot">
              <div class="dbtn dbtn--p">确认地形 ⇒ 自动结算到战果</div>
            </div>
          </div>`

/* ── p53：第 8 / 9 步 · 选项（9.10） ── */
const optionStep = `          <div class="dock">
            <div class="dock__head"><span class="dock__grip"></span><span class="dock__title">战斗结算（9.2）· 格 36.13</span><i class="tag">9.10</i><span class="dock__sp"></span><span class="x">×</span></div>
            <div class="dock__body">
              <div class="stepline"><b>8</b> / 9 · 选项<div class="stebar"><i style="width: 88%"></i></div></div>
              <div class="dln">攻方结算 · <b>Ao1</b> · 还剩 <b>2</b> 点</div>
              <div class="dsec">受损</div>
              <div class="pk">
                <div class="pk__c on"><img src="./样稿素材/轴-106步兵师.png" alt=""><span class="pk__n">−1</span></div>
                <div class="pk__c on"><img src="./样稿素材/轴-184装甲营.png" alt=""><span class="pk__n">−1</span></div>
                <div class="pk__c"><img src="./样稿素材/轴-SSR-德意志团.png" alt=""></div>
                <div class="pk__c"><img src="./样稿素材/轴-SSR-摩托营.png" alt=""></div>
              </div>
              <div class="dsec">撤退 · 已分配 1 格</div>
              <div class="pk">
                <div class="pk__c"><img src="./样稿素材/轴-106步兵师.png" alt=""></div>
                <div class="pk__c"><img src="./样稿素材/轴-SSR-德意志团.png" alt=""></div>
                <div class="pk__c"><img src="./样稿素材/轴-SSR-摩托营.png" alt=""></div>
                <div class="pk__c"><img src="./样稿素材/轴-184装甲营.png" alt=""></div>
              </div>
            </div>
            <div class="dock__foot">
              <div class="dbtn dbtn--g">撤销上一次</div>
              <div class="dbtn dbtn--p">提交选项</div>
            </div>
          </div>`

/* ── p54：第 9 / 9 步 · 战后推进（9.12g / 9.13，突袭强制） ── */
const advanceStep = `          <div class="dock">
            <div class="dock__head"><span class="dock__grip"></span><span class="dock__title">突袭结算（8.1）· 格 36.13</span><i class="tag">8.1</i><span class="dock__sp"></span><span class="x">×</span></div>
            <div class="dock__body">
              <div class="stepline"><b>9</b> / 9 · 战后推进<div class="stebar"><i style="width: 100%"></i></div></div>
              <div class="dln"><b>突袭 · 本次必须推进</b></div>
              <div class="dln">防御格 <b>36.13</b> 已空 · 可推进</div>
              <div class="dsec">在图上点攻击格里的算子</div>
              <div class="dln">带选中环的那几枚会移进防御格；点防御格＝<b>一键全选</b></div>
              <div class="dln">可推进 <b>4</b> 枚 · 已选 <b>2</b> 枚</div>
            </div>
            <div class="dock__foot">
              <div class="dbtn dbtn--p">推进并结束</div>
            </div>
          </div>`

const frames =
  addStyle +
  wrap(
    'p51',
    `<b>p51 · 战斗会话 · 第 2/9 步「战斗补给」（430）</b>
        战斗是一条九步链（9.2 状态机），所以会话框里**一次只摆一步**：顶上一条步序「2 / 9 · 战斗补给」加进度条，底下只有这一步要的东西。本步三件：攻方来源（地图上点了补给站才写得出 36.13（5 SP / 2 T））、参战攻方阵列（点一枚＝退出 / 加入参战，9.5b）、底行唯一出口「确认攻方补给」`,
    mkFrame('p51', supplyStep, '战况', '战斗阶段', '战斗环节'),
  ) +
  wrap(
    'p52',
    `<b>p52 · 第 4/9 步「地形」（430）</b>
        地形是**玩家选的，骰子与查表是自动的**：这一步只做选择，点底行「确认地形 ⇒ 自动结算到战果」会连跑 9.7 攻防比 / 9.8 奇袭 / 9.9 战斗骰 / 查表。攻方每堆叠二选一（格内地形或所穿越的格边地形，不累计，默认沿用守方）；守方只能选格内地形并决定横行。样稿这两组取值直接来自 map-layers.json 格 36.13 的 terrainsPresent（Open / Village），不是编的`,
    mkFrame('p52', terrainStep, '战况', '战斗阶段', '战斗环节'),
  ) +
  wrap(
    'p53',
    `<b>p53 · 第 8/9 步「选项」（430）</b>
        一屏一决策：「攻方结算 · Ao1 · 还剩 2 点」一行给结论（CRT 原文记号直接照抄，不另造译名），下面两组阵列——「受损」按 9.11c 点人记损（角标 −1 是已记的点数）、「撤退」点任一参战单位即整方各撤 1 格（副标写已分配几格）。底行两个出口：「撤销上一次」与「提交选项」；点数没分完时**「提交选项」不出现**（不是灰按钮），9.10c 可忽略时那一枚替到同样位置`,
    mkFrame('p53', optionStep, '战况', '战斗阶段', '战斗环节'),
  ) +
  wrap(
    'p54',
    `<b>p54 · 末步「战后推进」（430，突袭 8.1）</b>
        推进会改地图状态，所以**入口只留在地图上**：窗里只报三件事——突袭强制推进、防御格空没空、已选几枚；点哪枚算哪枚用图上的金色选中环表达，点防御格＝一键全选。这是本套样稿的通则：**窗只做决策与回执，格子的事不搬到窗里**。底行一枚「推进并结束」，不推进时同一位置换成「结束战斗（不推进）」`,
    mkFrame('p54', advanceStep, '苏军', '战斗阶段', '战斗环节', true),
  )

const patched = src.replace('</body>', frames + '</body>')
fs.writeFileSync(OUT, patched)
console.log('written ' + OUT)
