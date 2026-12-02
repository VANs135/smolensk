/* eslint-disable no-unused-vars -- 样稿生成脚本：保留的草稿片段不参与门禁 */
import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
let src = fs.readFileSync(DIR + '/mockup-v26.html', 'utf8')

const baseAt = src.indexOf('<div class="phone" id="p56">')
const barAt = src.indexOf('<div class="bar">', baseAt)
const mapAt = src.indexOf('<div class="map"', barAt)
const barHTML = src.slice(barAt, mapAt).trim()

const css = `<style>
  /* 固定单格的 SP 点：盘面预置，不进待落栏 */
  .pre { position: absolute; z-index: 3; width: 34px; height: 34px; }
  .pre img { width: 100%; height: 100%; object-fit: contain; }
</style>
`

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
          <span>决策方 <b>苏联</b></span>
          <span>初设</span>
          <span>待落位 ${pend}</span>
          <i class="fd"></i>
          <span class="vp num">控制 轴 9 · 苏 2</span>
        </div>
      </div>`
}

const pc = (img, o = {}) =>
  `<div class="pk__c ${o.on ? 'on' : ''} ${o.off ? 'off' : ''}"><img src="样稿素材/${img}" alt="" /></div>`

/* 苏方剧本 1：可选位置的 SP/运输点共 6 张
   A 组 w/i 3 of 34.17 or 34.18：SP 2 / Wagon 1 / SP 2
   B 组 任一指挥部同格：Truck 2 / SP 5 / SP 4（9 SP 拆两张点图） */
const chipsAll = () =>
  pc('点-SP2.png') + pc('点-Wagon1.png') + pc('点-SP2.png') + pc('点-Truck2.png') + pc('点-SP5.png') + pc('点-SP4.png')

const preHTML = `<div class="pre" style="left:282px;top:73px"><img src="样稿素材/点-SP5.png" alt="" /></div>
          <div class="pre" style="left:321px;top:95.5px"><img src="样稿素材/点-Wagon2.png" alt="" /></div>`

const SEG = ['战斗单位 <i>0</i>', 'SP 与运输点 <i>6</i>', '飞机 <i>0</i>']
const ACTS =
  `            <div class="axt"><span>编内卡车满载</span><span class="ct">3 / 6</span><span class="chip chip--p">点图指定满载</span></div>\n` +
  `            <div class="axt"><span>3.4b · Guderian 组</span><span class="chip chip--p">Guderian</span><span class="chip chip--p">Hoth</span></div>\n`
const FOOT2 = `<div class="bbtn bbtn--g">自动放置</div><div class="bbtn bbtn--p">确认</div>`
const TRAY = `<div class="tray">
            <div class="unit"><span class="dot"></span><img class="uimg" src="样稿素材/苏-109步兵师.png" alt="" /></div>
          </div>`

/* p107 一面整阵列：无组头，同位置相邻 */
const p107 = phoneSetup('p107', {
  seg: SEG,
  segOn: 1,
  body: `            <div class="setb__arr" style="padding:7px 9px 6px">\n              ${chipsAll()}\n            </div>\n`,
  acts: ACTS,
  foot: FOOT2,
  extra: preHTML,
  pend: '6 项',
  tray: TRAY,
})

/* p108 选中一张 A 组 SP：地图把该组可放格整片高亮 */
const p108 = phoneSetup('p108', {
  seg: SEG,
  segOn: 1,
  body: `            <div class="setb__arr" style="padding:7px 9px 6px">\n              ${pc('点-SP2.png', { on: true })}${pc('点-Wagon1.png')}${pc('点-SP2.png')}${pc('点-Truck2.png')}${pc('点-SP5.png')}${pc('点-SP4.png')}\n            </div>\n`,
  acts: ACTS,
  foot: FOOT2,
  extra:
    preHTML +
    '\n          ' +
    ['<svg class="hxg" style="left:234px;top:45px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>',
      '<svg class="hxg" style="left:273px;top:45px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>',
      '<svg class="hxg" style="left:312px;top:45px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>',
      '<svg class="hxg" style="left:234px;top:90px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>',
      '<svg class="hxg" style="left:273px;top:90px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>'].join('\n          '),
  pend: '6 项',
  tray: TRAY,
})

/* p109 落一张：该张压暗，同位置的下一位自动接上 */
const p109 = phoneSetup('p109', {
  seg: ['战斗单位 <i>0</i>', 'SP 与运输点 <i>5</i>', '飞机 <i>0</i>'],
  segOn: 1,
  body: `            <div class="setb__arr" style="padding:7px 9px 6px">\n              ${pc('点-SP2.png', { off: true })}${pc('点-Wagon1.png', { on: true })}${pc('点-SP2.png')}${pc('点-Truck2.png')}${pc('点-SP5.png')}${pc('点-SP4.png')}\n            </div>\n`,
  acts: ACTS,
  foot: FOOT2,
  extra:
    preHTML +
    '\n          ' +
    `<div class="pre" style="left:282px;top:118px"><img src="样稿素材/点-SP2.png" alt="" /></div>` +
    '\n          ' +
    '<svg class="hxg on" style="left:234px;top:45px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>',
  pend: '5 项',
  tray: TRAY,
})

const frames =
  css +
  `    <div class="wrap">
      <p class="cap"><b>p107 · 一面整阵列，无组头</b>
        待落的 SP/运输点就是一排 40dp 点图，正常左到右、上到下；<b>不写组头</b>——哪儿能放由地图高亮说。相同可放置位置的张<b>挨在一起</b>（前 3 张＝34.17/34.18 三格内，后 3 张＝任一指挥部同格），组界不画线、不加标题。固定单格的那些<b>不进这一栏</b>：地图上已按剧本摆好（左图两枚）。</p>
${p107}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p108 · 点一张，地图整片高亮</b>
        点第一张 SP 2 ⇒ 贴白框，地图把这一组所有可放格一起铺出来（34.17/34.18 三格内＋任一指挥部同格两组的格各是一次选中）。落位点＝任一高亮格。</p>
${p108}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p109 · 落一张压暗，同位置的下一位接上</b>
        点一个高亮格只落这张（SP 2），它原地压暗；相邻那张同组的 Wagon 1 自动贴白框可接着落。点压暗那张＝收回，段头计数跟着回。</p>
${p109}
    </div>
`

fs.writeFileSync(DIR + '/mockup-v27.html', src.replace('</body>', frames + '</body>'), 'utf8')
console.log('ok')
