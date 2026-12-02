/* eslint-disable no-unused-vars -- 样稿生成脚本：保留的草稿片段不参与门禁 */
import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
let src = fs.readFileSync(DIR + '/mockup-v22.html', 'utf8')

const baseAt = src.indexOf('<div class="phone" id="p56">')
const barAt = src.indexOf('<div class="bar">', baseAt)
const mapAt = src.indexOf('<div class="map"', barAt)
const barHTML = src.slice(barAt, mapAt).trim()

const css = `<style>
  /* SP 与运输点：按初设位置分组，组内左到右排卡，同位置同面额才合并 */
  .spg { border-bottom: 1px solid #1c2019; }
  .spg__hd { display: flex; align-items: center; gap: 6px; height: 20px; padding: 0 9px;
    font-size: 9px; color: #7f8880; font-variant-numeric: tabular-nums; }
  .spg__hd b { font-weight: 400; color: #e7ece7; font-size: 9.5px; }
  .spg__hd .cnt { margin-left: auto; }
  .spg__hd .back { color: #7f8880; text-decoration: underline; }
  .spg__row { display: flex; flex-wrap: wrap; gap: 4px; padding: 0 9px 6px; }
  .spc2 { position: relative; width: 40px; height: 40px; display: grid; place-items: center;
    border: 1px solid #6f776f; background: #1b1f19; color: #b3bab4; }
  .spc2 i { position: absolute; left: 0; right: 0; top: 3px; font-style: normal; font-size: 6.5px;
    text-align: center; letter-spacing: 0.14em; color: #7f8880; }
  .spc2 b { font-size: 15px; font-weight: 400; line-height: 1; }
  .spc2--two { border-color: #9aa79c; color: #dbe2dc; }
  .spc2--three { border: 2px solid #c6d0cb; color: #f2f6f3; }
  .spc2--tp { border-color: #c6d0cb; background: #23281f; color: #f2f6f3; }
  .spc2--tp i { color: #c6d0cb; letter-spacing: 0.02em; }
  .spc2.on { border-color: #f2f6f3; box-shadow: 0 0 0 1px #f2f6f3; transform: translateY(-1px); }
  .spc2.off { filter: grayscale(1) brightness(0.55); opacity: 0.6; }
  .spc2 .x { position: absolute; right: 1px; bottom: 1px; font-size: 7.5px; line-height: 1;
    padding: 1px 2px; color: #f2f6f3; background: rgba(11, 12, 11, 0.8); }
  .spc2.off .x { color: #7f8880; }
  .setb__acts { border-top: 1px solid #2a2f2a; }
  .axt { display: flex; align-items: center; gap: 7px; height: 29px; padding: 0 9px;
    border-bottom: 1px solid #1c2019; font-size: 10px; color: #e7ece7; }
  .axt .ct { margin-left: auto; font-size: 9px; color: #7f8880;
    font-variant-numeric: tabular-nums; }
  .axt .chip { display: flex; align-items: center; height: 19px; padding: 0 6px;
    border: 1px solid #6f776f; font-size: 9px; color: #e7ece7; }
  .axt .chip--p { border-color: #c6d0cb; background: rgba(198, 208, 203, 0.1); color: #f2f6f3; }
</style>
`

const onHex = (img, hl, ht, badge) =>
  `          <div class="stk" style="left:${hl + 9}px;top:${ht + 5.5}px">
            <div class="c2"></div>
            <img class="c" src="样稿素材/${img}" alt="" />
            <div class="badge">${badge}</div>
          </div>`

function hxg(left, top, on) {
  return `<svg class="hxg${on ? ' on' : ''}" style="left:${left}px;top:${top}px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>`
}

function sp2(val, kind, x, cls) {
  const k = kind === 'tp' ? 'spc2--tp' : kind === '2' ? 'spc2--two' : kind === '3' ? 'spc2--three' : ''
  const label = kind === 'tp' ? 'TP' : 'SP'
  return (
    `<div class="spc2 ${k} ${cls || ''}"><i>${label}</i><b>${val}</b>` +
    (x ? `<span class="x">${x}</span>` : '') +
    `</div>`
  )
}

function group(hex, cnt, chips, retreat) {
  return (
    `              <div class="spg">
                <div class="spg__hd"><b>${hex}</b><span class="cnt">${cnt}</span>` +
    (retreat ? `<span class="back">${retreat}</span>` : '') +
    `</div>
                <div class="spg__row">${chips}</div>
              </div>\n`
  )
}

function phoneSP(id, o) {
  const { seg, segOn = 1, body, acts = '', foot, extra = '', pend, tray = '' } = o
  const segHTML = seg.map((t, i) => `<span class="${i === segOn ? 'on' : ''}">${t}</span>`).join('')
  return `      <div class="phone setup" id="${id}">
        ${barHTML}

        <div class="map">
          <div class="grid"></div>
${extra}
${tray}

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

const SEG = ['战斗单位 <i>6</i>', 'SP 与运输点 <i>9</i>', '飞机 <i>4</i>']
const SUBSEG = ['全部 9', '英军 5', '苏军 4'] // placeholder not used
const FOOT2 = `<div class="bbtn bbtn--g">自动放置</div><div class="bbtn bbtn--p">确认</div>`

const ACTS =
  `            <div class="axt"><span>编内卡车满载</span><span class="ct">3 / 6</span><span class="chip chip--p">点图指定满载</span></div>\n` +
  `            <div class="axt"><span>3.4b · Guderian 组</span><span class="chip chip--p">Guderian</span><span class="chip chip--p">Hoth</span></div>\n`

/* p91 分组总览，27.14 那组选中 */
const p91 = phoneSP('p91', {
  seg: SEG,
  body:
    group('27.14', '3 枚', sp2(2, '2', '', 'on') + sp2(1, '1', '×2'), '') +
    group('29.08', '4 枚', sp2(3, '3') + sp2(1, '1', '×2'), '') +
    group('36.13', '2 枚', sp2(2, '2') + sp2(2, '2', '×1'), '') +
    group('41.21', '已落 1 / 1', sp2(1, '1', '', 'off'), '回栏 1') +
    group('IL.2', '2 枚', sp2(1, 'tp', '', '') + sp2(1, 'tp', '×1'), ''),
  acts: ACTS,
  foot: FOOT2,
  extra: onHex('轴-29摩步侦察营.png', 273, 67.5, 1) + '\n          ' + hxg(234, 45) + '\n          ' + hxg(312, 90) + '\n          ' + hxg(273, 112.5),
  pend: '9 项',
  tray: `<div class="tray">
            <div class="unit"><span class="dot"></span><img class="uimg" src="样稿素材/轴-29摩步侦察营.png" alt="" /></div>
            <div class="unit"><span class="dot"></span><img class="uimg" src="样稿素材/轴-184装甲营.png" alt="" /></div>
          </div>`,
})

/* p92 点一下落一点：左侧落一枚后同卡剩余 */
const p92 = phoneSP('p92', {
  seg: SEG,
  body:
    group('27.14', '已落 1 / 3', sp2(2, '2', '', 'off') + sp2(1, '1', '×2'), '回栏 1') +
    group('29.08', '4 枚', sp2(3, '3') + sp2(1, '1', '×2', 'on'), '') +
    group('36.13', '2 枚', sp2(2, '2') + sp2(2, '2', '×1'), '') +
    group('41.21', '已落 1 / 1', sp2(1, '1', '', 'off'), '回栏 1') +
    group('IL.2', '2 枚', sp2(1, 'tp') + sp2(1, 'tp', '×1'), ''),
  acts: ACTS,
  foot: FOOT2,
  extra:
    onHex('轴-29摩步侦察营.png', 273, 67.5, 1) +
    '\n          ' +
    hxg(273, 67.5, true) +
    `\n          <div class="spm" style="left:283px;top:112.5px">SP 2</div>`,
  pend: '8 项',
  tray: `<div class="tray">
            <div class="unit sel"><span class="dot"></span><img class="uimg" src="样稿素材/轴-29摩步侦察营.png" alt="" /></div>
          </div>`,
})

/* p93 回栏两法：卡上点一下回一枚，组头回整组 */
const p93 = phoneSP('p93', {
  seg: SEG,
  body:
    group('27.14', '已落 3 / 3', sp2(2, '2', '', 'off') + sp2(1, '1', '×2', 'off'), '回栏 3') +
    group('29.08', '已落 2 / 4', sp2(3, '3', '', 'off') + sp2(1, '1', '×1'), '回栏 2') +
    group('36.13', '2 枚', sp2(2, '2') + sp2(2, '2', '×1'), '') +
    group('IL.2', '2 枚', sp2(1, 'tp') + sp2(1, 'tp', '×1'), ''),
  acts: ACTS,
  foot: FOOT2,
  extra:
    onHex('轴-29摩步侦察营.png', 273, 67.5, 1) +
    '\n          ' +
    `<div class="spm" style="left:283px;top:112.5px">SP 2</div>` +
    '\n          ' +
    `<div class="spm" style="left:321px;top:118px">SP 1</div>`,
  pend: '4 项',
  tray: `<div class="tray">
            <div class="unit"><span class="dot"></span><img class="uimg" src="样稿素材/轴-29摩步侦察营.png" alt="" /></div>
          </div>`,
})

/* p94 SP 段落满 */
const p94 = phoneSP('p94', {
  seg: ['战斗单位 <i>0</i>', 'SP 与运输点 <i>0</i>', '飞机 <i>0</i>'],
  body:
    group('27.14', '已落 3 / 3', sp2(2, '2', '', 'off') + sp2(1, '1', '×2', 'off'), '回栏 3') +
    group('29.08', '已落 4 / 4', sp2(3, '3', '', 'off') + sp2(1, '1', '×2', 'off'), '回栏 4') +
    group('36.13', '已落 2 / 2', sp2(2, '2', '', 'off') + sp2(2, '2', '×1', 'off'), '回栏 2') +
    group('IL.2', '已落 2 / 2', sp2(1, 'tp', '', 'off') + sp2(1, 'tp', '×1', 'off'), '回栏 2'),
  acts: '',
  foot: `<div class="bbtn bbtn--p">完成初设</div>`,
  extra: onHex('轴-106步兵师.png', 273, 67.5, 4),
  pend: '0 项',
  tray: `<div class="tray">
            <div class="unit"><span class="dot"></span><img class="uimg" src="样稿素材/轴-106步兵师.png" alt="" /></div>
          </div>`,
})

const css2 = `<style>
  .spm { position: absolute; z-index: 4; display: grid; place-items: center; width: 22px;
    height: 22px; border: 1px solid #c6d0cb; background: #23281f; font-size: 8px;
    letter-spacing: 0.04em; color: #f2f6f3; }
</style>
`

const frames =
  css2 +
  `    <div class="wrap">
      <p class="cap"><b>p91 · SP 与运输点 · 按初设位置分组</b>
        组头写落点格号（<b>27.14</b> / <b>29.08</b> / <b>36.13</b> / <b>IL.2</b>），组内左到右排卡；卡面按面额给不同贴图（1 面细边、2 面亮边、3 面双线粗边、<b>TP</b> 运输点另色）。同一格、同一面额才合并成一张并标 <b>×2</b>；不同格绝不合并。</p>
${p91}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p92 · 点一下落一点</b>
        选中一张卡后点地图高亮格，落一次只落一枚：卡上余量随之减一（<b>SP 1 ×2 → ×1</b>），落满那张整体压暗。地图上落下的 SP 用小方块贴图，与卡面同字。</p>
${p92}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p93 · 回栏怎么加（两级）</b>
        ① <b>点压暗的卡</b>＝回这一组最后一枚，回一枚就亮回一格；② 组头右缘 <b>回栏 2</b>＝整组一次收回。组头只在已落组出现「回栏」，未落组只有张数。</p>
${p93}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p94 · SP 段落满</b>
        各组整组压暗、组头留 <b>回栏 N</b>；<b>自动放置</b> 与 <b>确认</b> 让位，只剩 <b>完成初设</b>。</p>
${p94}
    </div>
`

fs.writeFileSync(DIR + '/mockup-v23.html', src.replace('</body>', css + frames + '</body>'), 'utf8')
console.log('ok')
