/* eslint-disable no-unused-vars -- 样稿生成脚本：保留的草稿片段不参与门禁 */
import fs from 'node:fs'

const FILE = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配/mockup-v9.html'
const OUT = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配/mockup-v10.html'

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

const menuPanel = `          <div class="menu menu--list">
            <div class="menu__head"><b>战况</b><span class="x">×</span></div>
            <div class="menu__grid menu__grid--one">
              <div class="mi"><span>操作反馈</span></div>
              <div class="mi"><span>记录轨与盒</span></div>
              <div class="mi"><span>增援</span></div>
              <div class="mi on"><span>补给账本</span></div>
              <div class="mi"><span>胜利条件</span></div>
            </div>
          </div>`

const reinforcePanel = `          <div class="sheet sheet--full">
            <div class="sheet__head"><b>增援与编制</b><span class="x">×</span></div>
            <div class="st-row">
              <span class="st-tag">? 13.5</span>
              <span class="st-tag">? 13.6</span>
              <span class="st-tag">? 13.9</span>
              <span class="st-tag">? 20.0</span>
            </div>
            <div class="st-line"><b>人工操作</b> · 到货落位 <span class="num">13.6 / 1.6a</span></div>
            <div class="st-sep"></div>
            <div class="st-ack">本步完成 / 跳过</div>
          </div>`

const feedbackPanel = `          <div class="sheet sheet--mid sheet--full">
            <div class="sheet__head"><b>操作反馈</b><span class="x">×</span></div>
            <div class="st-line st-line--dim">最近 6 条</div>
            <div class="fb fb--refusal">
              <span class="fb__tag">拒绝</span>
              <span class="fb__text">本次炮击结果尚未确认，不能开新的一场</span>
            </div>
            <div class="fb"><span class="fb__tag">拒绝</span><span class="fb__text">有参炸火炮射程够不到目标格</span></div>
            <div class="fb"><span class="fb__tag">拒绝</span><span class="fb__text">该格本阶段已经被轰炸过</span></div>
            <div class="fb"><span class="fb__tag">拒绝</span><span class="fb__text">至少需要 1 点轰炸值才能炮击</span></div>
          </div>`

const stepRows = [
  ['1', '掷骰与统一放置', '1.6b / 1.6c / 3.3c / 3.6 / 2.3c', 'done'],
  ['2', '到货落位', '13.6 / 1.6a', 'done'],
  ['3', '随机事件（轴方）', '专规 3.6', 'now'],
  ['4', '补给列车落点（轴方）', '专规 3.6', 'wait'],
  ['5', '可变撤离（轴方）', '专规 3.3c', 'wait'],
  ['6', '重建与整编', '13.5 / 13.9', 'wait'],
  ['7', '特殊补员抽取', '专规 1.6c', 'wait'],
  ['8', '方面军预备队（苏方）', '专规 2.3c', 'wait'],
]
const stepList = stepRows
  .map(([n, label, rule, st]) => `              <div class="stp stp--${st}"><span class="stp__n">${n}</span><span class="stp__l">${label}</span><span class="stp__r">${rule}</span></div>`)
  .join('\n')

const stepStyle = `<style>
  .stp { display: flex; align-items: center; gap: 8px; height: 22px; padding: 0 10px; border-left: 2px solid transparent; font-size: 12px; }
  .stp__n { width: 12px; color: #7f8880; font-variant-numeric: tabular-nums; }
  .stp__l { flex: 1; color: #b3bab4; white-space: nowrap; overflow: hidden; }
  .stp__r { color: #7f8880; font-size: 10px; white-space: nowrap; }
  .stp--done .stp__l { color: #a8d1a4; }
  .stp--now { border-left-color: #f2f6f3; background: #1b1f1b; }
  .stp--now .stp__l { color: #e7ece7; font-weight: 600; }
  .stp--wait { opacity: 0.5; }
</style>
`

const stepPanel = `          <div class="sheet sheet--full">
            <div class="sheet__head"><b>增援与编制</b><span class="x">×</span></div>
            <div class="st-row"><span class="st-tag">? 13.5</span><span class="st-tag">? 13.6</span><span class="st-tag">? 13.9</span><span class="st-tag">? 20.0</span></div>
${stepList}
            <div class="st-ack">本步完成 / 跳过</div>
          </div>`
const axisSteps = [
  ['1', '掷骰与统一放置', '1.6b / 1.6c / 3.6 / 3.3c', 'done'],
  ['2', '到货落位', '13.6 / 1.6a', 'now'],
  ['3', '随机事件（轴方）', '专规 3.6', 'wait'],
  ['4', '补给列车落点（轴方）', '专规 3.6 / 3.4b', 'wait'],
  ['5', '可变撤离（轴方）', '专规 3.3c', 'wait'],
  ['6', '重建与整编', '13.5 / 13.9', 'wait'],
  ['7', '特殊补员抽取', '专规 1.6c', 'wait'],
]
const sovietSteps = [
  ['1', '掷骰与统一放置', '1.6b / 1.6c', 'done'],
  ['2', '到货落位', '13.6 / 1.6a', 'now'],
  ['3', '重建与整编', '13.5 / 13.9', 'wait'],
  ['4', '特殊补员抽取', '专规 1.6c', 'wait'],
  ['5', '慢动员', '专规 2.4', 'wait'],
  ['6', '方面军预备队（苏方）', '专规 2.3c', 'wait'],
]
const renderSteps = (rows) =>
  rows
    .map(([n, label, rule, st]) => `              <div class="stp stp--${st}"><span class="stp__n">${n}</span><span class="stp__l">${label}</span><span class="stp__r">${rule}</span></div>`)
    .join('\n')
const sheetOf = (rows) => `          <div class="sheet sheet--full">
            <div class="sheet__head"><b>增援与编制</b><span class="x">×</span></div>
            <div class="st-row"><span class="st-tag">? 13.5</span><span class="st-tag">? 13.6</span><span class="st-tag">? 13.9</span><span class="st-tag">? 20.0</span></div>
${renderSteps(rows)}
            <div class="st-ack">本步完成 / 跳过</div>
          </div>`
const axisPanel = sheetOf(axisSteps)
const sovietPanel = sheetOf(sovietSteps)
const axisImgs = ['轴-106步兵师', '轴-129步兵师', '轴-15步兵师', '轴-184装甲营', '轴-12军HQ']
const sovietImgs = ['苏-145步兵师', '苏-210步兵师', '苏-26坦克步兵师', '苏-38坦克步兵师', '苏-109步兵师', '苏-103摩托化师']
const pkSlots = Array.from({ length: 24 }, (_, i) => {
  const img = axisImgs[i % axisImgs.length]
  const cls = i === 0 ? ' on' : i === 8 ? ' dim' : i === 15 ? ' off' : ''
  return `              <div class="pk__c${cls}"><img src="样稿素材/${img}.png" alt="" /></div>`
}).join('\n')

const pkStyle = `<style>
  .pk { display: grid; grid-template-columns: repeat(6, 40px); gap: 4px; padding: 0 10px; align-content: start; max-height: 176px; }
  .pk__c { width: 40px; height: 40px; border: 2px solid transparent; background: #12140f; overflow: hidden; }
  .pk__c img { display: block; width: 100%; height: 100%; object-fit: contain; }
  .pk__c.on { border-color: #f2f6f3; transform: translateY(-1px); }
  .pk__c.dim { opacity: 0.45; }
  .pk__c.off { filter: saturate(0.25); opacity: 0.55; }
  .pk-ref { margin: 8px 10px 0; font-size: 11px; color: #e0897c; }
</style>
`

const arrayPanel = `          <div class="sheet sheet--full">
            <div class="sheet__head"><b>攻方堆叠 36.13</b><span class="x">×</span></div>
            <div class="pk">
${pkSlots}
            </div>
            <div class="pk-ref">苏军炮兵合并齐射须全部同堆叠</div>
          </div>`

const addStyle = `<style>
  .sheet.sheet--narrow { width: 168px; }\n  .sheet.sheet--mid { width: 240px; }\n  .menu.menu--list { max-height: calc(100% - 20px); overflow-y: auto; }\n  .menu.menu--list .menu__grid--one .mi { height: 40px; }\n  .st-row { display: flex; gap: 4px; align-items: center; padding: 0 8px 4px; flex-wrap: wrap; }
  .st-tag { height: 18px; line-height: 16px; padding: 0 5px; border: 1px solid var(--edge); font-size: 10px; color: var(--mute); }
  .st-line { padding: 0 8px; font-size: 11px; line-height: 1.5; color: var(--ink); }
  .st-line--dim { color: var(--mute); }
  .st-sep { height: 1px; background: var(--line); margin: 6px 8px; }
  .st-ack { margin: 8px; height: 24px; display: grid; place-items: center; border: 1px solid var(--brass); color: var(--brass2); font-size: 11px; }
  .fb { display: flex; gap: 6px; align-items: baseline; padding: 3px 8px; border-bottom: 1px solid var(--line); }
  .fb + .fb { border-top: 0; }
  .fb__tag { flex: 0 0 auto; font-size: 10px; padding: 1px 4px; border: 1px solid var(--edge); color: var(--mute); }
  .fb__text { font-size: 11px; line-height: 1.4; color: var(--dim); }
  .fb--refusal { background: rgb(193 72 59 / 0.12); }
  .fb--refusal .fb__tag { border-color: #e0897c; color: #e0897c; }
  .fb--refusal .fb__text { color: #e0897c; }
</style>
`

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

function withPhase(text, stage, seg) {
  return text.split('移动阶段').join(stage).split('模式与移动环节').join(seg)
}

function wrap(id, cap, body) {
  return `    <div class="wrap">
      <p class="cap">${cap}</p>
${body}
    </div>
`
}

const subStyle = `<style>
  .sheet__head .sub { margin-left: 8px; font-size: 11px; color: #b3bab4; font-weight: 400; }
  .kvs { display: flex; gap: 14px; padding: 6px 10px 2px; font-size: 12px; color: #b3bab4; flex-wrap: wrap; row-gap: 4px; }
  .kvs b { color: #e7ece7; font-variant-numeric: tabular-nums; }
  .pk--34 { grid-template-columns: repeat(7, 34px); }
  .pk--34 .pk__c { width: 34px; height: 34px; }
  .pk__sp { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; border: 1px solid #6f776f; color: #e7ece7; }
  .pk__sp span { font-size: 8px; color: #b3bab4; letter-spacing: 0.02em; line-height: 1; }
  .pk__sp b { font-size: 15px; font-variant-numeric: tabular-nums; line-height: 1; }
  .pk__sp i { font-style: normal; font-size: 7.5px; color: #7f8880; line-height: 1; letter-spacing: 0; }

  /* 按钮钉在窗底：阵列吃满剩余高度、自己上下滚，按钮不跟着动 */
  .sheet--full .pk { flex: 1 1 auto; min-height: 0; max-height: none; overflow-y: auto; padding-bottom: 4px; }
  .sheet--full .pk--tight { flex: 0 0 auto; }
  .sheet--full .st-ack { flex: 0 0 auto; margin-top: auto; }

  /* 随机事件账：抬头一行 + 逐条（名称左、值右），不标条款号；一行不写句子 */
  .rolls { flex: 0 0 auto; display: flex; flex-direction: column; gap: 2px; padding: 4px 10px 6px; border-bottom: 1px solid #2a2f2a; }
  .rolls__h { font-size: 11px; color: #f2f6f3; letter-spacing: 0.04em; padding-bottom: 2px; }
  .rolls .r { display: flex; align-items: center; gap: 6px; font-size: 11px; color: #b3bab4; }
  .rolls .r span { opacity: 0.9; }
  .rolls .r b { margin-left: auto; color: #e7ece7; font-variant-numeric: tabular-nums; display: flex; align-items: center; gap: 6px; }

  /* 消息栏：一条消息一行，「随机判定」起头，后面直接排判定结果；不够就换行，不另起条目 */
  .msg { flex: 0 0 auto; display: flex; flex-direction: column; gap: 3px; padding: 5px 10px 6px; border-bottom: 1px solid #2a2f2a; }
  .msg__l { display: flex; flex-wrap: wrap; align-items: center; gap: 0 10px; font-size: 11px; line-height: 16px; color: #e7ece7; }
  .msg__h { color: #f2f6f3; letter-spacing: 0.04em; margin-right: 2px; }
  .msg__k { color: #b3bab4; margin-right: 2px; }
  .mv { display: inline-flex; align-items: baseline; gap: 4px; color: #e7ece7; }
  .mv em { font-style: normal; color: #7f8880; }
  .msg__l span { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .mini { border: 1px solid #6f776f; padding: 1px 7px; font-size: 10px; line-height: 15px; color: #e7ece7; }
  .mini--on { border-color: #c6d0cb; background: #2b321f; color: #f2f6f3; }
  /* 待选格：虚线框（不是骰子给的，是玩家点开死亡堆候选挑出来的那枚） */
  .pk__pick { border-style: dashed; border-color: #c6d0cb; }
  /* 二选一格：横跨两格，两枚候选并排同一虚线框内，点开才在其中定一枚 */
  .pk__either { grid-column: span 2; width: auto; padding: 1px; display: flex; gap: 2px; }
  .pk__either img { width: 40px; height: 36px; }
</style>
`

const pickGrid = (n, imgs) =>
  Array.from({ length: n }, (_, i) => {
    const img = imgs[i % imgs.length]
    return `              <div class="pk__c"><img src="样稿素材/${img}.png" alt="" /></div>`
  }).join('\n')

/* 消息栏：一条消息一行（「随机判定」起头，后面直接跟各表的判定结果，名字暗、数值亮），可选行另起 */
const msgBlock = (items, opt = '') => `            <div class="msg">
              <div class="msg__l"><span class="msg__h">随机判定</span>${items
                .map(([k, v]) => `<span class="mv"><em>${k}</em>${v}</span>`)
                .join('')}</div>${opt ? `\n              ${opt}` : ''}
            </div>`

const arrivingPanel = `          <div class="sheet sheet--full">
            <div class="sheet__head"><b>增援阶段</b><span class="sub">当日援军</span><span class="x">×</span></div>
            <div class="pk">
${pickGrid(12, axisImgs)}
            </div>
            <div class="st-ack">完成</div>
          </div>`

const rebuildPanelV2 = `          <div class="sheet sheet--full">
            <div class="sheet__head"><b>增援阶段</b><span class="sub">重建与整编</span><span class="x">×</span></div>
            <div class="kvs"><span>可重建 <b>10</b></span></div>
            <div class="pk">
              <div class="pk__c pk__sp"><span>PAX</span><b>2</b></div>
              <div class="pk__c pk__sp"><span>EQ</span><b>1</b></div>
${pickGrid(5, axisImgs)}
            </div>
            <div class="st-ack">完成</div>
          </div>`

const rebuildPanelSoviet = `          <div class="sheet sheet--full">
            <div class="sheet__head"><b>增援阶段</b><span class="sub">重建与整编</span><span class="x">×</span></div>
            <div class="kvs"><span>可重建 <b>10</b></span></div>
            <div class="pk">
              <div class="pk__c pk__sp"><span>PAX</span><b>2</b></div>
              <div class="pk__c pk__sp"><span>EQ</span><b>1</b></div>
${pickGrid(6, sovietImgs)}
            </div>
            <div class="st-ack">完成</div>
          </div>`

const ssrImgs = ['轴-SSR-德意志团', '轴-SSR-元首团', '轴-SSR-11步兵团', '轴-SSR-炮兵团', '轴-SSR-侦察营', '轴-SSR-摩托营']

/* SP 拆分落位：消息栏在上（随机判定 + 3.4b 可选）；装甲集群只在有运输点 SP 时才出现，勾哪方就记哪方 */
const splitPanel = `          <div class="sheet sheet--full">
            <div class="sheet__head"><b>增援阶段</b><span class="sub">当日援军</span><span class="x">×</span></div>
${msgBlock(
  [
    ['补给表', 'SP 5'],
    ['随机事件', '补给列车 SP +2'],
  ],
  `<div class="msg__l"><span class="msg__k">3.4b 可选</span><span class="mini mini--on">☑ Guderian</span><span class="mini">☐ Hoth</span></div>`
)}
            <div class="pk pk--tight">
              <div class="pk__c pk__sp"><span>SP</span><b>5</b></div>
              <div class="pk__c pk__sp"><span>SP</span><b>2</b></div>
${pickGrid(4, axisImgs)}
            </div>
            <div class="st-ack">完成</div>
          </div>`

const afterRollAxisExit = `          <div class="sheet sheet--full">
            <div class="sheet__head"><b>增援阶段</b><span class="sub">当日援军</span><span class="x">×</span></div>
${msgBlock(
  [
    ['补给表', 'SP 5'],
    ['补员表', 'Pax 2 · Eq 1'],
    ['特殊补员', '选 1 营'],
  ],
  `<div class="msg__l"><span class="msg__h">撤离</span><span class="mv"><em>骰</em>1</span><span class="mv"><em>SS Reich</em>移出 6 枚</span></div>`
)}
            <div class="pk">
              <div class="pk__c pk__sp"><span>SP</span><b>5</b></div>
              <div class="pk__c pk__sp"><span>PAX</span><b>2</b></div>
              <div class="pk__c pk__sp"><span>EQ</span><b>1</b></div>
              <div class="pk__c on pk__pick"><img src="样稿素材/轴-29摩步侦察营.png" alt="" /></div>
${pickGrid(4, axisImgs.slice(1))}
            </div>
            <div class="st-ack">完成</div>
          </div>`
const randomPanelAxis = `          <div class="sheet sheet--full">
            <div class="sheet__head"><b>增援阶段</b><span class="sub">随机事件</span><span class="x">×</span></div>
            <div class="kvs"><span>掷骰 <b>4</b></span><span>结果 <b>补给列车</b></span></div>
            <div class="kvs"><span>SP <b>+2</b></span><span>去向 <b>手牌</b></span></div>
            <div class="st-ack">完成</div>
          </div>`

const randomPanelSoviet = `          <div class="sheet sheet--full">
            <div class="sheet__head"><b>增援阶段</b><span class="sub">随机事件</span><span class="x">×</span></div>
            <div class="kvs"><span>掷骰 <b>6</b></span><span>结果 <b>飞机</b></span></div>
            <div class="kvs"><span>全部 <b>转非激活</b></span></div>
            <div class="st-ack">完成</div>
          </div>`
const afterRollAxis = `          <div class="sheet sheet--full">
            <div class="sheet__head"><b>增援阶段</b><span class="sub">当日援军</span><span class="x">×</span></div>
${msgBlock([['补给表', 'SP 5'], ['补员表', 'Pax 2 · Eq 1'], ['特殊补员', '选 1 营'], ['随机事件', '补给列车 SP +2']])}
            <div class="pk">
              <div class="pk__c pk__sp"><span>SP</span><b>5</b></div>
              <div class="pk__c pk__sp"><span>SP</span><b>2</b></div>
              <div class="pk__c pk__sp"><span>PAX</span><b>2</b></div>
              <div class="pk__c pk__sp"><span>EQ</span><b>1</b></div>
              <div class="pk__c on pk__pick"><img src="样稿素材/轴-29摩步侦察营.png" alt="" /></div>
${pickGrid(4, axisImgs.slice(1))}
            </div>
            <div class="st-ack">完成</div>
          </div>`

const afterRollSoviet = `          <div class="sheet sheet--full">
            <div class="sheet__head"><b>增援阶段</b><span class="sub">当日援军</span><span class="x">×</span></div>
${msgBlock(
  [
    ['补给表', 'SP 7'],
    ['补员表', 'Pax 2 · Eq 1'],
    ['特殊补员', '师 −1 · Alarm'],
  ],
  `<div class="msg__l"><span class="msg__h">方面军预备队到达</span><span class="mv"><em>SP</em>2</span><span class="mv"><em>编制</em>69 Mtr → 107 Mtr</span></div>`
)}
            <div class="pk">
              <div class="pk__c pk__sp"><span>SP</span><b>7</b></div>
              <div class="pk__c pk__sp"><span>SP</span><b>2</b></div>
              <div class="pk__c pk__sp"><span>PAX</span><b>2</b></div>
              <div class="pk__c pk__sp"><span>EQ</span><b>1</b></div>
              <div class="pk__c on"><img src="样稿素材/苏-109步兵师.png" alt="" /></div>
              <div class="pk__c on pk__pick"><img src="样稿素材/苏-IL2.png" alt="" /></div>
              <div class="pk__c on pk__pick pk__either"><img src="样稿素材/苏-20军HQ.png" alt="" /><img src="样稿素材/苏-炮兵旅.png" alt="" /></div>
${pickGrid(5, ['苏-145步兵师', '苏-210步兵师', '苏-26坦克步兵师', '苏-38坦克步兵师', '苏-103摩托化师'])}
            </div>
            <div class="st-ack">完成</div>
          </div>`
const slowPanel = `          <div class="sheet sheet--full">
            <div class="sheet__head"><b>增援阶段</b><span class="sub">慢动员</span><span class="x">×</span></div>
            <div class="kvs"><span>集团军 <b>30th</b></span><span>配额 <b>2</b></span><span>应解锁 <b>2</b></span><span>已选 <b>2</b></span></div>
            <div class="pk pk--34">
${pickGrid(6, sovietImgs)}
            </div>
            <div class="st-ack">提交本回合解锁（2.4）</div>
          </div>`

const reservePanel = null
const frames =
  addStyle +
  wrap(
    'p23',
    `<b>i · 点「战况」→ 菜单 168（抽屉不再常驻，点什么出什么）</b>
        战况拆成五块，一个图标装不下 ⇒ 图标先出菜单，点条目才出面板；当前项带标记（此处示意「补给账本」）`,
    mkFrame('p23', menuPanel, '战况'),
  ) +
  wrap(
    'p24',
    `<b>j · 点「增援」→ 168 sheet（整高，可滚）</b>
        标题「增援与编制」+ 四个 <code>?</code>（13.5 到达投放 / 13.6 重建 / 13.9 合并 / 20.0 拆分）；一行「人工操作 · 到货落位 13.6 / 1.6a」；<b>窗内不放任何陈述句</b>，只留状态与控件，落点/单位阵列由 <code>CounterPicker</code> 接（样稿留空）`,
    mkFrame('p24', reinforcePanel, '战况', '增援阶段', '到货落位'),
  ) +
  wrap(
    'p25',
    `<b>k · 点「操作反馈」→ 168 sheet</b>
        置顶是「此刻这一步为什么不能做」（<code>workbench.actionRefusal</code>），下面最近 6 条；文案全部取自 <code>rule-error-text.ts</code> 原句，类别标签沿用 提示 / 完成 / 注意 / 拒绝`,
    mkFrame('p25', feedbackPanel, '战况'),
  )

const frames2 =
  frames +
  pkStyle +
  wrap(
    'p26',
    `<b>l · 算子阵列怎么排（320 窗，六列 × 四行）</b>
        沿用 <code>CounterPicker</code> 口径：卡 40dp 见方、间距 4dp、<code>auto-fill</code> 列数由窗宽算、四行封顶（176dp）超出内部纵向滚动；选中金框 + 1px 上浮，压暗只表状态，禁用降饱和。320 窗实算 6 列 × 4 行 ＝ 24 张一屏（<code>maxRows</code> 默认四行封顶），触摸屏卡涨到 44dp 后同为 6 列`,
    mkFrame('p26', arrayPanel, '战况'),
  )

const frames3 =
  frames2 +
  stepStyle +
  wrap(
    'p27',
    `<b>m · 环节＝窗口，步＝窗内一行</b>
        增援这一环节的 8 步（<code>sop-segments.ts</code> 原值）在窗内排成一列：已完成转绿、当前行左竖线加亮、未到压暗；点行即跳到该步，底部仍只有「本步完成 / 跳过」。不再把八步的内容一屏铺开`,
    mkFrame('p27', stepPanel, '战况', '增援阶段', '随机事件'),
  )

const frames4 =
  frames3 +
  wrap(
    'p28',
    `<b>n · 德军增援：7 步</b>
        轴方无「慢动员」「方面军预备队」，多出「随机事件 3.6」「补给列车落点 3.6 / 3.4b」「可变撤离 3.3c」三步；三步都受日期闸（3.6 限 19 Jul–15 Aug，3.3c 起 19 Aug），未到日期即不出行`,
    mkFrame('p28', axisPanel, '战况', '增援阶段', '到货落位'),
  ) +
  wrap(
    'p29',
    `<b>o · 苏军增援：6 步</b>
        苏方无轴方那三步，多出「慢动员 2.4」与「方面军预备队 2.3c」；慢动员只在苏方增援阶段出现，预备队只有 22 Jul / 1 Aug / 1 Sep 三个时点`,
    mkFrame('p29', sovietPanel, '战况', '增援阶段', '到货落位'),
  )

const frames5 =
  frames4 +
  subStyle +
  wrap(
    'p30',
    `<b>p · 增援阶段 · 当日援军（320，直接铺算子）</b>
        标题只写「增援阶段」，小标题「当日援军」挂右侧；窗里就是当日到货的算子阵列（40dp、六列），点「完成」后剩余随机判定自动跑完，判定出的算子直接落进这张阵列里等玩家放；3.3c 要撤走的单位不另开窗，只在消息栏加一行`,
    mkFrame('p30', arrivingPanel, '战况', '增援阶段', '当日援军'),
  ) +
  wrap(
    'p31',
    `<b>q · 增援阶段 · 重建与整编（320）</b>
        同一张窗的下一段：只有 可重建 一个键值 ＋ 死亡堆算子阵列；点阵中算子即从死亡堆重建，点「完成」结束本段。1.6c 给的免费重建（含轴方选出的那枚营）已在当日援军那一步进场，这里不再重复列`,
    mkFrame('p31', rebuildPanelV2, '战况', '增援阶段', '重建与整编')
      .split('1941.7.12')
      .join('1941.8.19')
      .split('<b class="num">3/8</b>')
      .join('<b class="num">13/16</b>'),
  )

const frames6 =
  frames5 +
  wrap(
    'p33',
    `<b>s · 增援阶段 · 慢动员（320，仅苏方）</b>
        苏方专属窗口：集团军 / 配额 / 应解锁 / 已选 四个键值 ＋ 仍锁定师的阵列（34dp、七列），点算子选中、再点取消，凑满应解锁数后点「提交本回合解锁（2.4）」`,
    mkFrame('p33', slowPanel, '战况', '增援阶段', '慢动员', true),
  )

const frames7 =
  frames6 +
  wrap(
    'p37',
    `<b>u · 放完 → 点下一步：随机判定自动跑完，东西直接进算子栏（德军）</b>
        同一张「当日援军」窗的第二屏：玩家把当日援军放完、点「完成」后，三张表（补给表 1.6b / 补员表 1.6b / 特殊补员表 1.6c）与随机事件 3.6 一次判完，结果压成顶上一条「随机判定」，SP / Pax / Eq 直接落进阵列。特殊补员的营是虚线框那格——骰子只判「有营」，具体是哪一枚由玩家点开死亡堆候选挑，挑完当场落图（1.6c 不可保存）。本帧日期拨到 1941.7.19（回合 4/16）：3.6 随机事件只在 19 Jul–15 Aug 的轴方增援阶段才掷，7.12 那张根本没有补给列车`,
    mkFrame('p37', afterRollAxis, '战况', '增援阶段', '当日援军')
      .split('1941.7.12')
      .join('1941.7.19')
      .split('<b class="num">3/8</b>')
      .join('<b class="num">4/16</b>'),
  ) +
  wrap(
    'p38',
    `<b>v · 同一屏的苏军一侧</b>
        苏军只有补给表、补员表、特殊补员表三张，**没有随机事件、也没有可变撤离**（3.6 与 3.3c 都明写只发生在 Axis Reinforcement Phase），所以这一侧的消息栏不会出现补给列车或飞机。特殊补员是一颗独立的骰：骰 1–2 出「师 −1 + 缓存」，骰 3–6 出「师 −1 + Alarm 单位」；固定项那个师从死亡堆随机抽，不由玩家挑`,
    mkFrame('p38', afterRollSoviet, '战况', '增援阶段', '当日援军', true)
      .split('1941.7.12')
      .join('1941.7.22')
      .split('<b class="num">3/8</b>')
      .join('<b class="num">5/19</b>'),
  ) +
  wrap(
    'p39',
    `<b>w · SP 的拆分落点（点池块拆 1 点、点格落位）</b>
        合并键是 <strong>约束档 + 落点格</strong>：三条来源的允许格集合不同（<code>1.6b</code> 补给表＝免费铁运城市格每格 1 点、余额落图边补给源格；<code>3.6</code> 补给列车＝任一可卸货铁路格；<code>3.4b</code> 运输点带来的 SP＝先选装甲集群才落账），档不同就各留一枚、不合并。每枚池块的第三行是每格上限（<code>1/格</code>）或挡因（<code>待集群</code>）。落位走 <code>beginSupplyArrivalSpHexPickNow</code>：点池块拆出 1 点 → 地图高亮候格 → 点格落 1 点；图边源格吃余额、且允许再把余额拆到别的图边源格。上半区是已落账（每行一格 + 点数），下半区是还捏在手里的池`,
    mkFrame('p39', splitPanel, '战况', '增援阶段', '当日援军')
      .split('1941.7.12')
      .join('1941.7.19')
      .split('<b class="num">3/8</b>')
      .join('<b class="num">4/16</b>'),
  ) +
  wrap(
    'p40',
    `<b>x · 同一屏的德军一侧（19 Aug 之后：3.3c 撤离只落一行）</b>
        撤离是强制的、没有玩家要按的钮：骰面一出、该编队整建制移出，所以不另开窗，只在消息栏加一行「撤离 骰 1 · SS Reich 移出 6 枚」。日期拨到 1941.8.19（回合 13/16）——3.3c 从这天起每回合轴方增援阶段都掷，而 3.6 到 15 Aug 就结束，所以这一天没有补给列车那一项。骰 2–5 时这一行写「下回合再掷」，不写编队名`,
    mkFrame('p40', afterRollAxisExit, '战况', '增援阶段', '当日援军')
      .split('1941.7.12')
      .join('1941.8.19')
      .split('<b class="num">3/8</b>')
      .join('<b class="num">13/16</b>'),
  ) +
  wrap(
    'p41',
    `<b>y · 同一扇窗的苏军一侧：重建与整编（320，同一套壳，只换算子与 PAX/EQ 数）</b>
        苏军的重建窗与德军同形：窗头一枚 <code>可重建 n</code>，阵列首两格是没花完的 PAX / EQ 池，后面是死亡堆里的算子。之所以仍留这一扇，是因为"花点数从死亡堆重建"是玩家自己的选择，跟掷骰给的东西不同——后者在当日援军那一步就已落图`,
    mkFrame('p41', rebuildPanelSoviet, '战况', '增援阶段', '重建与整编', true)
      .split('1941.7.12')
      .join('1941.7.22')
      .split('<b class="num">3/8</b>')
      .join('<b class="num">5/19</b>'),
  )

fs.writeFileSync(OUT, src.replace('  </body>', frames7 + '  </body>'), 'utf8')
console.log('written', OUT)
