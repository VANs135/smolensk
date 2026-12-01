import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
let src = fs.readFileSync(DIR + '/mockup-v30.html', 'utf8')

const baseAt = src.indexOf('<div class="phone" id="p56">')
const barAt = src.indexOf('<div class="bar">', baseAt)
const mapAt = src.indexOf('<div class="map"', barAt)
const barHTML = src.slice(barAt, mapAt).trim()

/* 壳照 v26 的 p106：初设同款 setbox（头「增援」＋ tag 13.6 ＋ 一段签「当日援军」＋ 40dp 阵列 ＋ 动作带 ＋ 底行） */
function winReinf(id, o) {
  const { seg, body, acts, foot, extra = '', pend, side = '轴心', date = '1941.7.19', turn = '4/19' } = o
  return `      <div class="phone setup" id="${id}">
        ${barHTML}

        <div class="map">
          <div class="grid"></div>
${extra}

        </div>

        <div class="setbox">
          <div class="setbox__hd"><span>增援</span><i>13.6</i></div>
          <div class="setb__seg"><span class="on">${seg}</span></div>
          <div class="setb__arr" style="display:block;padding:0">
${body}          </div>
          <div class="setb__acts">
${acts}          </div>
          <div class="setb__foot">${foot}</div>
        </div>
        <div class="foot">
          <span class="num">${date}</span>
          <span>回合 <b class="num">${turn}</b></span>
          <span>正常飞行</span>
          <i class="fd"></i>
          <span>决策方 <b>${side}</b></span>
          <span>增援阶段</span>
          <i class="fd"></i>
          <span class="vp num">控制 轴 9 · 苏 2</span>
        </div>
      </div>`
}

const FOOT1 = `<div class="bbtn bbtn--p">完成</div>`

const units = [
  '轴-12军HQ.png',
  '轴-106步兵师.png',
  '轴-129步兵师.png',
  '轴-15步兵师.png',
  '轴-184装甲营.png',
  '轴-29摩步侦察营.png',
  '轴-SSR-德意志团.png',
  '轴-SSR-元首团.png',
  '轴-SSR-炮兵团.png',
  '轴-SSR-摩托营.png',
]

const pc = (img, o = {}) =>
  `<div class="pk__c ${o.on ? 'on' : ''} ${o.off ? 'off' : ''}"><img src="样稿素材/${img}" alt="" /></div>`
const ARR = (cards) => `            <div class="setb__arr" style="padding:7px 9px 6px">\n              ${cards}\n            </div>\n`

const stk = (i, left, top) =>
  `<div class="stk" style="left:${left}px;top:${top}px"><div class="c2"></div><img class="c" src="样稿素材/${units[i]}" alt="" /></div>`

/* p125 两枚已投放：窗里那两枚压暗，其余亮着 */
const p125 = winReinf('p125', {
  seg: '当日援军 <i>10</i>',
  body: ARR(units.map((f, i) => pc(f, { off: i < 2 })).join('')),
  acts: `            <div class="axt"><span>已投放 2 枚</span><span class="ct">8 枚</span></div>\n`,
  foot: FOOT1,
  extra: stk(0, 282, 73) + '\n          ' + stk(1, 321, 95.5),
  pend: '8 项',
})

/* p126 点第一张压暗的回手：那张亮回，已投放降到 1 枚 */
const p126 = winReinf('p126', {
  seg: '当日援军 <i>10</i>',
  body: ARR(units.map((f, i) => pc(f, { off: i === 1, on: i === 0 })).join('')),
  acts: `            <div class="axt"><span>已投放 1 枚</span><span class="ct">9 枚</span></div>\n`,
  foot: FOOT1,
  extra: stk(1, 321, 95.5),
  pend: '9 项',
})

const frames =
  `    <div class="wrap">
      <p class="cap"><b>p125 · 当日援军：窗照 v26 的 p106，一点不改</b>
        头「增援 13.6」、一段签「当日援军 10」、40dp 阵列、动作带、底行「完成」——全是 v26 的版式。变的只有操作：落下的两枚<b>留在原位压暗</b>，不抽走、不重排。</p>
${p125}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p126 · 点那张灰图就回窗口</b>
        点压暗的第一张 ⇒ 它亮回原位、地图上那枚消失、动作带「已投放 2 枚 → 1 枚」、底行「8 项 → 9 项」。窗还是那扇窗，只这一下不一样。</p>
${p126}
    </div>
`

fs.writeFileSync(DIR + '/mockup-v31.html', src.replace('</body>', frames + '</body>'), 'utf8')
console.log('ok')
