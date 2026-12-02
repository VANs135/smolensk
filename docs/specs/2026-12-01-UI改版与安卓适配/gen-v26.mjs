/* eslint-disable no-unused-vars -- 样稿生成脚本：保留的草稿片段不参与门禁 */
import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
let src = fs.readFileSync(DIR + '/mockup-v25.html', 'utf8')

const baseAt = src.indexOf('<div class="phone" id="p56">')
const barAt = src.indexOf('<div class="bar">', baseAt)
const mapAt = src.indexOf('<div class="map"', barAt)
const barHTML = src.slice(barAt, mapAt).trim()

const css = `<style>
  /* 通则：落下的那一枚留在原位压暗，点它撤回 */
  .pk__c.off { position: relative; }
  .pk__c.off img { filter: grayscale(1) brightness(0.5); opacity: 0.55; }
  .pk__c.off::after { content: ''; position: absolute; inset: 0; background: rgba(11,12,11,.18); }
  .ac.off img { filter: grayscale(1) brightness(0.5); opacity: 0.55; }
  .ac.off::after { content: ''; position: absolute; inset: 0; background: rgba(11,12,11,.18); }
</style>
`

/* ── 初设壳（战斗/飞机共用） ── */
function phoneSetup(id, o) {
  const { seg, segOn, body, acts = '', foot, extra = '', pend, tray = '' } = o
  const segHTML = seg.map((t, i) => `<span class="${i === segOn ? 'on' : ''}">${t}</span>`).join('')
  return `      <div class="phone setup" id="${id}">
        ${barHTML}

        <div class="map">
          <div class="grid"></div>
${extra}

        </div>

        <div class="setbox">
          <div class="setbox__hd"><span>初设与开局</span><i>IV / 2.2</i></div>
          <div class="setb__seg">${segHTML}</div>
          <div class="setb__arr" style="display:block;padding:0">
${body}          </div>
${acts ? `          <div class="setb__acts">\n${acts}          </div>\n` : ''}          <div class="setb__foot">${foot}</div>
        </div>
        <div class="foot">
          <span class="num">1941.7.8</span>
          <span>回合 <b class="num">1/19</b></span>
          <span>正常飞行</span>
          <i class="fd"></i>
          <span>决策方 <b>轴心</b></span>
          <span>初设</span>
          <span>待落位 ${pend}</span>
          <i class="fd"></i>
          <span class="vp num">控制 轴 9 · 苏 2</span>
        </div>
      </div>`
}

const AXIS = [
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

const pc = (img, o = {}) =>
  `<div class="pk__c ${o.on ? 'on' : ''} ${o.off ? 'off' : ''}"><img src="样稿素材/${img}" alt="" /></div>`

/* p104 战斗单位：一枚已落，压暗留在原位 */
const grid104 = AXIS.map((f, i) => pc(f, { off: i === 1 })).join('')

const p104 = phoneSetup('p104', {
  seg: ['战斗单位 <i>11</i>', 'SP 与运输点 <i>0</i>', '飞机 <i>0</i>'],
  segOn: 0,
  body: `            <div class="setb__arr" style="padding:7px 9px 6px">\n              ${grid104}\n            </div>\n`,
  acts: `            <div class="axt"><span>已落 1 枚</span><span class="ct">11 枚</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">自动放置</div><div class="bbtn bbtn--p">确认</div>`,
  extra: `<div class="stk" style="left:282px;top:73px"><div class="c2"></div><img class="c" src="样稿素材/轴-106步兵师.png" alt="" /></div>`,
  pend: '11 项',
  tray: `<div class="tray">
            <div class="unit"><span class="dot"></span><img class="uimg" src="样稿素材/轴-12军HQ.png" alt="" /></div>
            <div class="unit"><span class="dot"></span><img class="uimg" src="样稿素材/轴-129步兵师.png" alt="" /></div>
          </div>`,
})

/* p105 飞机：一枚面已落，压暗留在栏里 */
const p105 = phoneSetup('p105', {
  seg: ['战斗单位 <i>0</i>', 'SP 与运输点 <i>0</i>', '飞机 <i>13</i>'],
  segOn: 2,
  body:
    `              <div class="apb apb--sel"><span class="b2 b2--p">入盒</span><span class="b2">取消选格</span><span class="lab">IL.2</span><span class="rest">剩 2</span><span class="box">盒 2</span></div>\n` +
    `              <div class="airb"><div class="airb__hd"><span>激活 · 完好</span><span class="n">5</span></div><div class="airrow">` +
    `<div class="ac off"><img src="样稿素材/苏-IL2-F.png" alt="" /></div>` +
    `<div class="ac on"><img src="样稿素材/苏-IL2-F.png" alt="" /></div>` +
    `<div class="ac"><img src="样稿素材/苏-Su2-F.png" alt="" /></div>` +
    `<div class="ac"><img src="样稿素材/苏-I16-F.png" alt="" /></div>` +
    `<div class="ac"><img src="样稿素材/苏-MiG3-F.png" alt="" /></div>` +
    `<div class="ac"><img src="样稿素材/苏-Yak4-F.png" alt="" /></div></div></div>\n` +
    `              <div class="airb"><div class="airb__hd"><span>激活 · 减损</span><span class="n">2</span></div><div class="airrow"><div class="ac"><img src="样稿素材/苏-Su2-B.png" alt="" /><span class="rd">减</span></div><div class="ac"><img src="样稿素材/苏-Yak4-B.png" alt="" /><span class="rd">减</span></div></div></div>\n` +
    `              <div class="airb"><div class="airb__hd"><span>未激活 · 完好</span><span class="n">5</span></div><div class="airrow"><div class="ac"><img src="样稿素材/苏-I153-F.png" alt="" /></div><div class="ac"><img src="样稿素材/苏-SB2-F.png" alt="" /></div><div class="ac"><img src="样稿素材/苏-Pe2-F.png" alt="" /></div><div class="ac"><img src="样稿素材/苏-DB3-F.png" alt="" /></div><div class="ac"><img src="样稿素材/苏-TB3-F.png" alt="" /></div></div></div>\n` +
    `              <div class="airb"><div class="airb__hd"><span>未激活 · 减损</span><span class="n">1</span></div><div class="airrow"><div class="ac"><img src="样稿素材/苏-IL2-B.png" alt="" /><span class="rd">减</span></div></div></div>\n`,
  foot: `<div class="bbtn bbtn--g">自动放置</div><div class="bbtn bbtn--p">确认</div>`,
  extra:
    `<div class="stk" style="left:282px;top:73px"><div class="c2"></div><img class="c" src="样稿素材/苏-IL2-F.png" alt="" /></div>` +
    '\n          ' +
    `<svg class="hxg on" style="left:234px;top:45px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>`,
  pend: '13 项',
})

/* p106 增援：两枚已投放，压暗留在阵列里，点它撤回手牌 */
function phoneReinf(id) {
  const grid = AXIS.map((f, i) => pc(f, { off: i < 2 })).join('')
  return `      <div class="phone setup" id="${id}">
        ${barHTML}

        <div class="map">
          <div class="grid"></div>
          <div class="stk" style="left:282px;top:73px"><div class="c2"></div><img class="c" src="样稿素材/轴-12军HQ.png" alt="" /></div>
          <div class="stk" style="left:321px;top:95.5px"><div class="c2"></div><img class="c" src="样稿素材/轴-129步兵师.png" alt="" /></div>

        </div>

        <div class="setbox">
          <div class="setbox__hd"><span>增援</span><i>13.6</i></div>
          <div class="setb__seg"><span class="on">当日援军 <i>10</i></span></div>
          <div class="setb__arr" style="display:block;padding:0">
            <div class="setb__arr" style="padding:7px 9px 6px">
              ${grid}
            </div>
          </div>
          <div class="setb__acts">
            <div class="axt"><span>已投放 2 枚</span><span class="ct">10 枚</span></div>
          </div>
          <div class="setb__foot"><div class="bbtn bbtn--p">完成</div></div>
        </div>
        <div class="foot">
          <span class="num">1941.7.19</span>
          <span>回合 <b class="num">4/19</b></span>
          <span>正常飞行</span>
          <i class="fd"></i>
          <span>决策方 <b>轴心</b></span>
          <span>增援阶段</span>
          <i class="fd"></i>
          <span class="vp num">控制 轴 9 · 苏 2</span>
        </div>
      </div>`
}

const p106 = phoneReinf('p106')

const frames =
  css +
  `    <div class="wrap">
      <p class="cap"><b>p104 · 战斗单位：置灰留在原位，点它回栏</b>
        放下的那一枚<b>不抽走</b>，就压暗在原格；点压暗的那一枚＝收回<b>这一枚</b>。段头剩余数与地图同时回退。</p>
${p104}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p105 · 飞机：同一套</b>
        落下的那一个「面」压暗留在栏里（不再从阵列消失），` +
  `点它撤回栏；同型另一面仍亮着，可继续连放。杆上 <b>剩 2</b> 与栏头同步。</p>
${p105}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p106 · 增援：同一套（源码本来就这样）</b>
        投放后的算子在阵列里压暗、点一下撤回手牌（arrivalPlacedCards / withdrawReplPlacementNow，ReinforcementPanel.vue:406-505）；初设窗这套做法与之对齐，四处（战斗单位 / SP 运输点 / 飞机 / 增援）读同一种手势。</p>
${p106}
    </div>
`

fs.writeFileSync(DIR + '/mockup-v26.html', src.replace('</body>', frames + '</body>'), 'utf8')
console.log('ok')
