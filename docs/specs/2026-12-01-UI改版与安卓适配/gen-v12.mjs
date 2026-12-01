import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const FILE = DIR + '/mockup-v11.html'
const OUT = DIR + '/mockup-v12.html'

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

/** 面板插到 .map 闭合 </div> 之前（foot 之前那一行） */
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
  /* 会话框：可拖动浮窗（MapDock 430，安卓 94% 上限；与右侧只读 sheet 是两回事） */
  .dock { position: absolute; z-index: 40; left: 12px; top: 10px; width: 430px; display: flex; flex-direction: column;
    background: linear-gradient(180deg, #1c2119, #14170f); border: 1px solid #6f776f;
    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.62); }
  .dock__head { flex: 0 0 30px; display: flex; align-items: center; gap: 8px; padding: 0 10px;
    border-bottom: 1px solid #2a2f2a; background: rgba(255, 255, 255, 0.03); cursor: grab; }
  /* 拖动柄：两列三点，纯像素画，不依赖字体字形 */
  .dock__grip { flex: 0 0 auto; width: 9px; height: 13px;
    background-image: radial-gradient(#7f8880 0.9px, transparent 1.1px); background-size: 4px 4.5px; }
  .dock__title { font-size: 12.5px; color: #f2f6f3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dock__sp { flex: 1 1 auto; }
  .dock__body { display: flex; flex-direction: column; gap: 2px; padding: 6px 0 4px; }
  .dock__foot { display: flex; gap: 6px; padding: 6px 10px 8px; border-top: 1px solid #2a2f2a; }
  .dbtn { flex: 1 1 0; height: 24px; display: grid; place-items: center; font-size: 11px;
    border: 1px solid #6f776f; color: #f2f6f3; }
  .dbtn--p { border-color: #c6d0cb; background: rgba(198, 208, 203, 0.10); }
  .dbtn--g { border-color: #2a2f2a; color: #b3bab4; }
  .dsec { padding: 4px 10px 0; font-size: 10px; letter-spacing: 0.06em; color: #7f8880; }
  .dln { padding: 0 10px; font-size: 11px; line-height: 16px; color: #b3bab4; }
  .dln b { color: #e7ece7; font-variant-numeric: tabular-nums; }
  .dln i.tg { font-style: normal; margin-right: 6px; font-size: 10px; padding: 0 3px; border: 1px solid #2a2f2a; color: #a8d1a4; }
  .dline { height: 1px; margin: 4px 10px; background: #2a2f2a; }
</style>
`

/* ── 会话框一：盒内动作（死亡堆，13.5） ── */
const deadPilePanel = `          <div class="dock">
            <div class="dock__head"><span class="dock__grip"></span><span class="dock__title">盒内动作：死亡堆</span><span class="dock__sp"></span><span class="x">×</span></div>
            <div class="dock__body">
              <div class="dsec">在册 · 轴</div>
              <div class="dln">26 枚 · 已选 <b>1</b></div>
              <div class="pk">
                <div class="pk__c on"><img src="./样稿素材/轴-106步兵师.png" alt=""></div>
                <div class="pk__c"><img src="./样稿素材/轴-129步兵师.png" alt=""></div>
                <div class="pk__c"><img src="./样稿素材/轴-15步兵师.png" alt=""></div>
                <div class="pk__c"><img src="./样稿素材/轴-184装甲营.png" alt=""></div>
                <div class="pk__c"><img src="./样稿素材/轴-29摩步侦察营.png" alt=""></div>
                <div class="pk__c"><img src="./样稿素材/轴-SSR-德意志团.png" alt=""></div>
              </div>
              <div class="dline"></div>
              <div class="dln">选中 <b>106 步兵师</b> · 军力 <b>4</b> · 重建后 <b>3</b></div>
            </div>
            <div class="dock__foot">
              <div class="dbtn dbtn--p">重建（13.5，付 Pax/Eq）</div>
              <div class="dbtn dbtn--g">永久移除（13.5c）</div>
            </div>
          </div>`

/* ── 会话框二：移动结算（6.1，苏方） ── */
const movePanel = `          <div class="dock">
            <div class="dock__head"><span class="dock__grip"></span><span class="dock__title">移动结算（6.1）· 145 步兵师 + 210 步兵师</span><i class="tag">6.1</i><span class="dock__sp"></span><span class="x">×</span></div>
            <div class="dock__body">
              <div class="dsec">移动编组 · 4 枚</div>
              <div class="pk">
                <div class="pk__c"><img src="./样稿素材/苏-145步兵师.png" alt=""></div>
                <div class="pk__c"><img src="./样稿素材/苏-210步兵师.png" alt=""></div>
                <div class="pk__c"><img src="./样稿素材/苏-26坦克步兵师.png" alt=""></div>
                <div class="pk__c"><img src="./样稿素材/苏-38坦克步兵师.png" alt=""></div>
              </div>
              <div class="dline"></div>
              <div class="dln"><i class="tg">6.1</i>40.20 → 40.19｜<b>1 MP</b> 公路</div>
              <div class="dln">路径 <b>2</b> 格 · 累计 <b>2 MP</b> · 剩 <b>2 MP</b></div>
            </div>
            <div class="dock__foot">
              <div class="dbtn dbtn--g">撤销一步</div>
              <div class="dbtn dbtn--p">结束移动</div>
              <div class="dbtn dbtn--g">放弃本次移动</div>
            </div>
          </div>`

const frames =
  addStyle +
  wrap(
    'p47',
    `<b>p47 · 会话框 · 盒内动作（430 可拖动浮窗）</b>
        规格出处：盒卡只负责「选谁」，动作进会话——展开一张盒卡即在图上摊开这一扇（containers.openCardNeedsWindow），标题点明是哪张卡且标题栏不挂条款号 tag。本帧是死亡堆 13.5：阵列里点一枚，底行才给该枚的两个动作（重建（13.5，付 Pax/Eq）与永久移除（13.5c），文案逐字取 deadPileActionsOf）。底行按钮区钉在窗底、不随阵列滚动`,
    mkFrame('p47', deadPilePanel, '战况', '增援阶段', '当日援军'),
  ) +
  wrap(
    'p48',
    `<b>p48 · 会话框 · 移动结算（430，苏方同形）</b>
        窗里三件：本次移动编组（点一枚＝就地放下，6.1f）、上一步结论（引擎给的格对与 MP 消耗）、累计与剩余；底行三个收束入口 撤销一步 / 结束移动 / 放弃本次移动（6.1f / 6.1h / 13.2a）。**面板按边分**：会话框里的算子、格号、决策方一律本方，苏方帧只换身份四件，窗形与按钮位不动；浮窗可拖动，位置不记忆`,
    mkFrame('p48', movePanel, '战况', undefined, undefined, true),
  )

const patched = src.replace('</body>', frames + '</body>')
fs.writeFileSync(OUT, patched)
console.log('written ' + OUT)
