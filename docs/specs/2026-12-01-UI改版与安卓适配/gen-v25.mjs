/* eslint-disable no-unused-vars -- 样稿生成脚本：保留的草稿片段不参与门禁 */
import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
let src = fs.readFileSync(DIR + '/mockup-v24.html', 'utf8')

const baseAt = src.indexOf('<div class="phone" id="p56">')
const barAt = src.indexOf('<div class="bar">', baseAt)
const mapAt = src.indexOf('<div class="map"', barAt)
const barHTML = src.slice(barAt, mapAt).trim()

const css = `<style>
  /* 点标记卡：直接用点图（SP / Wagon / Truck），点数印在图里 */
  .pk2 { position: relative; width: 40px; height: 40px; display: grid; place-items: center;
    border: 1px solid #3a413a; background: #12140f; }
  .pk2 img { width: 100%; height: 100%; object-fit: contain; }
  .pk2.on { border: 2px solid #f2f6f3; transform: translateY(-1px); }
  .pk2.off img { filter: grayscale(1) brightness(0.5); opacity: 0.55; }
  .spg__hd .scope { color: #7f8880; }
  .spg__hd b { color: #e7ece7; }
  .spm2 { position: absolute; z-index: 4; width: 34px; height: 34px; }
  .spm2 img { width: 100%; height: 100%; object-fit: contain; }
</style>
`

const pk = (img, o = {}) =>
  `<div class="pk2 ${o.on ? 'on' : ''} ${o.off ? 'off' : ''}"><img src="样稿素材/${img}" alt="" /></div>`

function sgroup(hex, cnt, chips, retreat) {
  return (
    `              <div class="spg">
                <div class="spg__hd"><span class="scope">可放</span><b>${hex}</b><span class="cnt">${cnt}</span>` +
    (retreat ? `<span class="back">${retreat}</span>` : '') +
    `</div>
                <div class="spg__row">${chips}</div>
              </div>\n`
  )
}

function phoneSP2(id, o) {
  const { seg, segOn = 1, body, acts = '', foot, extra = '', pend, tray = '' } = o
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

const SEG = ['战斗单位 <i>6</i>', 'SP 与运输点 <i>7</i>', '飞机 <i>0</i>']
const FOOT2 = `<div class="bbtn bbtn--g">自动放置</div><div class="bbtn bbtn--p">确认</div>`
const ACTS =
  `            <div class="axt"><span>编内卡车满载</span><span class="ct">3 / 6</span><span class="chip chip--p">点图指定满载</span></div>\n` +
  `            <div class="axt"><span>3.4b · Guderian 组</span><span class="chip chip--p">Guderian</span><span class="chip chip--p">Hoth</span></div>\n`

/* 剧本 1 轴方真值：2.02 SP5+Wagon2 / 3.07 SP4 / 3.12 SP4 / 4.18 SP4 / 5.27 SP10+Wagon3 */
const groupsAll = () =>
  sgroup('2.02', '2 张', pk('点-SP5.png') + pk('点-Wagon2.png')) +
  sgroup('3.07', '1 张', pk('点-SP4.png')) +
  sgroup('3.12', '1 张', pk('点-SP4.png')) +
  sgroup('4.18', '1 张', pk('点-SP4.png')) +
  sgroup('5.27', '2 张', pk('点-SP10.png') + pk('点-Wagon3.png'))

/* p100 按可放置位置分组的总览 */
const p100 = phoneSP2('p100', {
  seg: SEG,
  body: groupsAll(),
  acts: ACTS,
  foot: FOOT2,
  extra: '',
  pend: '7 项',
})

/* p101 点一下放一张：2.02 的 SP5 已落 */
const p101 = phoneSP2('p101', {
  seg: ['战斗单位 <i>6</i>', 'SP 与运输点 <i>6</i>', '飞机 <i>0</i>'],
  body:
    sgroup('2.02', '已放 1 / 2', pk('点-SP5.png', { off: true }) + pk('点-Wagon2.png'), '回栏 1') +
    sgroup('3.07', '1 张', pk('点-SP4.png')) +
    sgroup('3.12', '1 张', pk('点-SP4.png')) +
    sgroup('4.18', '1 张', pk('点-SP4.png')) +
    sgroup('5.27', '2 张', pk('点-SP10.png') + pk('点-Wagon3.png')),
  acts: ACTS,
  foot: FOOT2,
  extra: `<div class="spm2" style="left:282px;top:73px"><img src="样稿素材/点-SP5.png" alt="" /></div>`,
  pend: '6 项',
  tray: `<div class="tray">
            <div class="unit"><span class="dot"></span><img class="uimg" src="样稿素材/轴-106步兵师.png" alt="" /></div>
          </div>`,
})

/* 飞机面板壳（复用 v24 四栏），供连放两帧 */
function phoneAir2(id, o) {
  const { seg, segOn = 2, body, foot, extra = '', pend } = o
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
          <div class="setb__foot">${foot}</div>
        </div>
        <div class="foot">
          <span class="num">1941.7.8</span>
          <span>回合 <b class="num">1/19</b></span>
          <span>正常飞行</span>
          <i class="fd"></i>
          <span>决策方 <b>苏联</b></span>
          <span>初设</span>
          <span>待落位 ${pend}</span>
          <i class="fd"></i>
          <span class="vp num">控制 轴 9 · 苏 2</span>
        </div>
      </div>`
}

/* p102 飞机连放：点基地格连落两枚，杆上仍握着 IL.2 */
const p102 = phoneAir2('p102', {
  seg: ['战斗单位 <i>0</i>', 'SP 与运输点 <i>0</i>', '飞机 <i>11</i>'],
  body:
    `              <div class="apb apb--sel"><span class="b2 b2--p">入盒</span><span class="b2">取消选格</span><span class="lab">IL.2</span><span class="rest">剩 1</span><span class="box">盒 2</span></div>\n` +
    `              <div class="airb"><div class="airb__hd"><span>激活 · 完好</span><span class="n">3</span></div><div class="airrow">` +
    `<div class="ac on"><img src="样稿素材/苏-IL2-F.png" alt="" /></div><div class="ac"><img src="样稿素材/苏-Su2-F.png" alt="" /></div><div class="ac"><img src="样稿素材/苏-I16-F.png" alt="" /></div></div></div>\n` +
    `              <div class="airb"><div class="airb__hd"><span>激活 · 减损</span><span class="n">2</span></div><div class="airrow"><div class="ac"><img src="样稿素材/苏-Su2-B.png" alt="" /><span class="rd">减</span></div><div class="ac"><img src="样稿素材/苏-Yak4-B.png" alt="" /><span class="rd">减</span></div></div></div>\n` +
    `              <div class="airb"><div class="airb__hd"><span>未激活 · 完好</span><span class="n">5</span></div><div class="airrow"><div class="ac"><img src="样稿素材/苏-I153-F.png" alt="" /></div><div class="ac"><img src="样稿素材/苏-SB2-F.png" alt="" /></div><div class="ac"><img src="样稿素材/苏-Pe2-F.png" alt="" /></div><div class="ac"><img src="样稿素材/苏-DB3-F.png" alt="" /></div><div class="ac"><img src="样稿素材/苏-TB3-F.png" alt="" /></div></div></div>\n`,
  foot: FOOT2,
  extra:
    `<div class="stk" style="left:282px;top:73px"><div class="c2"></div><img class="c" src="样稿素材/苏-IL2-F.png" alt="" /></div>` +
    '\n          ' +
    `<div class="stk" style="left:321px;top:95.5px"><div class="c2"></div><img class="c" src="样稿素材/苏-IL2-F.png" alt="" /></div>` +
    '\n          ' +
    `<svg class="hxg on" style="left:234px;top:45px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>`,
  pend: '11 项',
})

/* p103 入盒连放：连点入盒，盒 2 → 4 */
const p103 = phoneAir2('p103', {
  seg: ['战斗单位 <i>0</i>', 'SP 与运输点 <i>0</i>', '飞机 <i>11</i>'],
  body:
    `              <div class="apb apb--sel"><span class="b2 b2--p">入盒</span><span class="b2">取消选格</span><span class="lab">IL.2</span><span class="rest">剩 1</span><span class="box">盒 4</span></div>\n` +
    `              <div class="airb"><div class="airb__hd"><span>激活 · 完好</span><span class="n">3</span></div><div class="airrow">` +
    `<div class="ac on"><img src="样稿素材/苏-IL2-F.png" alt="" /></div><div class="ac"><img src="样稿素材/苏-Su2-F.png" alt="" /></div><div class="ac"><img src="样稿素材/苏-I16-F.png" alt="" /></div></div></div>\n` +
    `              <div class="airb"><div class="airb__hd"><span>激活 · 减损</span><span class="n">2</span></div><div class="airrow"><div class="ac"><img src="样稿素材/苏-Su2-B.png" alt="" /><span class="rd">减</span></div><div class="ac"><img src="样稿素材/苏-Yak4-B.png" alt="" /><span class="rd">减</span></div></div></div>\n` +
    `              <div class="airb"><div class="airb__hd"><span>未激活 · 完好</span><span class="n">5</span></div><div class="airrow"><div class="ac"><img src="样稿素材/苏-I153-F.png" alt="" /></div><div class="ac"><img src="样稿素材/苏-SB2-F.png" alt="" /></div><div class="ac"><img src="样稿素材/苏-Pe2-F.png" alt="" /></div><div class="ac"><img src="样稿素材/苏-DB3-F.png" alt="" /></div><div class="ac"><img src="样稿素材/苏-TB3-F.png" alt="" /></div></div></div>\n`,
  foot: FOOT2,
  extra: '',
  pend: '11 项',
})

const frames =
  css +
  `    <div class="wrap">
      <p class="cap"><b>p100 · 按「可放置位置」分组</b>
        组头写可放置位置（前缀 <b>可放</b> + 格号），**不是已经落在同一格才合并**——只要两枚的可放位置相同就并进同一组、同组里再按点数分卡。点标记直接用真图：<b>SP 5</b> / <b>Wagon 2</b> / <b>SP 4</b> / <b>SP 10</b> / <b>Wagon 3</b>，点数本来就印在图上，不用角标。</p>
${p100}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p101 · 点一下放一张</b>
        点卡 → 组头贴亮；点格只放 <b>一张点标记</b>（SP 5 整张），该卡压暗、组头转 <b>已放 1 / 2</b> 并出 <b>回栏 1</b>；再点同一组的 Wagon 2 才能放下一张。</p>
${p101}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p102 · 飞机连放（点基地格）</b>
        选中一型后不必每枚重选：点基地格落一枚，杆上自动握下一面（<b>剩 3 → 2 → 1</b>），接着点下一个高亮格就连放。图上 IL.2 已连落两枚，杆仍是 <b>IL.2 · 剩 1</b>。</p>
${p102}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p103 · 飞机连放（入盒）</b>
        同一套连放：点一次 <b>入盒</b> 进一枚、杆上换成下一面，可以接着连点；<b>盒 2 → 4</b> 一路累加，不用每枚回栏重选。</p>
${p103}
    </div>
`

fs.writeFileSync(DIR + '/mockup-v25.html', src.replace('</body>', frames + '</body>'), 'utf8')
console.log('ok')
