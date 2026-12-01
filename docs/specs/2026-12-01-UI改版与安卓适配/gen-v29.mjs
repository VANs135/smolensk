import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
let src = fs.readFileSync(DIR + '/mockup-v28.html', 'utf8')

const baseAt = src.indexOf('<div class="phone" id="p56">')
const barAt = src.indexOf('<div class="bar">', baseAt)
const mapAt = src.indexOf('<div class="map"', barAt)
const barHTML = src.slice(barAt, mapAt).trim()

const css = `<style>
  /* 合并后的 SP：一枚点标记，右下角小方牌写合计（合并不封顶） */
  .spm2 { overflow: visible; }
  .spm2__v { position: absolute; left: 2px; right: 2px; bottom: 2px; height: 12px;
    display: grid; place-items: center; padding: 0 1px; background: #151815;
    border: 1px solid #c6d0cb; color: #f2f6f3; font: 700 9px/1 var(--mono); }
  /* 增援窗的副行：只有一个环节，不做三段签 */
  .setb__sub { display: flex; align-items: center; height: 28px; padding: 0 9px;
    border-bottom: 1px solid #2a2f2a; font-size: 11px; color: #b3bab4; }
  .setb__sub b { color: #e7ece7; font-weight: 600; }
  .setb__sub .n { margin-left: auto; font: 600 11px/1 var(--mono); color: #c6d0cb; }
</style>
`

function shell(id, o) {
  const { head, tag, segOrSub, body, acts = '', foot, extra = '', pend, footBar, side = '苏联' } = o
  return `      <div class="phone setup" id="${id}">
        ${barHTML}

        <div class="map">
          <div class="grid"></div>
${extra}

        </div>

        <div class="setbox">
          <div class="setbox__hd"><span>${head}</span><i>${tag}</i></div>
          ${segOrSub}
          <div class="setb__arr" style="display:block;padding:0">
${body}          </div>
${acts ? `          <div class="setb__acts">\n${acts}          </div>\n` : ''}          <div class="setb__foot">${foot}</div>
        </div>
        <div class="foot">
          <span class="num">${footBar[0]}</span>
          <span>回合 <b class="num">${footBar[1]}</b></span>
          <span>${footBar[2]}</span>
          <i class="fd"></i>
          <span>决策方 <b>${side}</b></span>
          <span>${footBar[3]}</span>
          <span>待落位 ${pend}</span>
          <i class="fd"></i>
          <span class="vp num">控制 轴 9 · 苏 2</span>
        </div>
      </div>`
}

const SEG = (a, b, c, on = 0) =>
  `          <div class="setb__seg">` +
  [`战斗单位 <i>${a}</i>`, `SP 与运输点 <i>${b}</i>`, `飞机 <i>${c}</i>`]
    .map((t, i) => `<span class="${i === on ? 'on' : ''}">${t}</span>`)
    .join('') +
  `</div>\n`

const SUB = (title, n) => `          <div class="setb__sub"><b>${title}</b><span class="n">${n}</span></div>\n`

const FOOT2 = `<div class="bbtn bbtn--g">自动放置</div><div class="bbtn bbtn--p">确认</div>`
const FOOT1 = `<div class="bbtn bbtn--p">完成</div>`
const FB_SETUP = ['1941.7.8', '1/19', '正常飞行', '初设']
const FB_REINF = ['1941.7.19', '4/19', '正常飞行', '增援阶段']

const pc = (img, o = {}) =>
  `<div class="pk__c ${o.on ? 'on' : ''} ${o.off ? 'off' : ''}"><img src="样稿素材/${img}" alt="" /></div>`
const pk2 = (img, o = {}) =>
  `<div class="pk2 ${o.on ? 'on' : ''} ${o.off ? 'off' : ''}"><img src="样稿素材/${img}" alt="" /></div>`

const ARR = (cards) => `            <div class="setb__arr" style="padding:7px 9px 6px">\n              ${cards}\n            </div>\n`

/* ---------- p114 战斗单位：去掉动作带那排「已落 X 枚 / XX 枚」 ---------- */
const axisUnits = [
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
  '轴-SSR-侦察营.png',
  '轴-SSR-11步兵团.png',
]
const p114 = shell('p114', {
  head: '初设与开局',
  tag: 'IV / 2.2',
  segOrSub: SEG(11, 0, 0, 0),
  body: ARR(axisUnits.map((f, i) => pc(f, { off: i === 0 })).join('')),
  foot: FOOT2,
  extra: `<div class="stk" style="left:282px;top:73px"><div class="c2"></div><img class="c" src="样稿素材/${axisUnits[0]}" alt="" /></div>`,
  pend: '11 项',
  footBar: FB_SETUP,
  side: '轴心',
})

/* ---------- p115 SP 落到已有 SP 的格 → 自动合并，合计不封顶 ---------- */
const p115 = shell('p115', {
  head: '初设与开局',
  tag: 'IV / 2.2',
  segOrSub: SEG(0, 5, 0, 1),
  body: ARR(
    pc('点-SP2.png', { off: true }) +
      pc('点-Wagon1.png') +
      pc('点-SP2.png') +
      pc('点-Truck3苏.png') +
      pc('点-SP5.png') +
      pc('点-SP4.png'),
  ),
  foot: FOOT2,
  extra: `<div class="spm2" style="left:282px;top:73px"><img src="样稿素材/点-SP5.png" alt="" /><span class="spm2__v">7</span></div>`,
  pend: '5 项',
  footBar: FB_SETUP,
})

/* ---------- p116 同类运输点不合并；单枚最大 5 点 ---------- */
const p116 = shell('p116', {
  head: '初设与开局',
  tag: 'IV / 2.2',
  segOrSub: SEG(0, 4, 0, 1),
  body: ARR(
    pk2('点-SP2.png', { off: true }) +
      pk2('点-Truck3苏.png') +
      pk2('点-Truck2苏.png', { off: true }) +
      pk2('点-Wagon1.png'),
  ),
  foot: FOOT2,
  extra:
    `<div class="pre" style="left:282px;top:73px"><img src="样稿素材/点-Truck3苏.png" alt="" /></div>` +
    '\n          ' +
    `<div class="pre" style="left:313px;top:73px"><img src="样稿素材/点-Truck2苏.png" alt="" /></div>`,
  pend: '2 项',
  footBar: FB_SETUP,
})

/* ---------- p117 当日援军：窗的原样不动，只换成同一套放置/置灰/回手 ---------- */
const reinfUnits = [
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
const p117 = shell('p117', {
  head: '增援阶段',
  tag: '13.6',
  segOrSub: SUB('当日援军', '8'),
  body: ARR(reinfUnits.map((f, i) => pc(f, { off: i < 2 })).join('')),
  foot: FOOT1,
  extra:
    `<div class="stk" style="left:282px;top:73px"><div class="c2"></div><img class="c" src="样稿素材/${reinfUnits[0]}" alt="" /></div>` +
    '\n          ' +
    `<div class="stk" style="left:321px;top:95.5px"><div class="c2"></div><img class="c" src="样稿素材/${reinfUnits[1]}" alt="" /></div>`,
  pend: '8 项',
  footBar: FB_REINF,
  side: '轴心',
})

const frames =
  css +
  `    <div class="wrap">
      <p class="cap"><b>p114 · 战斗单位：动作带那排字去掉</b>
        阵列下面不再写「已落 1 枚 / 11 枚」，落了几枚看压暗的卡与段头就够了；动作带整块让位，底行只剩「自动放置」与「确认」。</p>
${p114}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p115 · SP 落进已有 SP 的格就自动合并</b>
        原来那格是剧本预置的 SP 5；玩家落一张 SP 2 后合成一枚 <b>7</b>（右下小方牌写合计）。SP 一格不封顶，7、12、20 都照写；预置点与玩家放的画法完全一致，不另加底衬。</p>
${p115}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p116 · 运输点不合并，单枚封顶 5 点</b>
        同类运输点在同格只并排、不合成一枚：先有 Truck 3，再落 Truck 2 就是两枚各自计数；单枚最大 5 点，所以永远不会出现 7 点一张卡车，缺口由再落一枚补。</p>
${p116}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p117 · 当日援军：窗不动，机制跟初设一套</b>
        头仍是「增援阶段 13.6」＋「当日援军」，没有三段签；阵列、底行「完成」都照原样。变的只是行为：落下的算子留在原位压暗，点它即收回该枚，「当日援军」右的数字随之回。</p>
${p117}
    </div>
`

fs.writeFileSync(DIR + '/mockup-v29.html', src.replace('</body>', frames + '</body>'), 'utf8')
console.log('ok')
