/* eslint-disable no-unused-vars -- 样稿生成脚本：保留的草稿片段不参与门禁 */
import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
let src = fs.readFileSync(DIR + '/mockup-v23.html', 'utf8')

const baseAt = src.indexOf('<div class="phone" id="p56">')
const barAt = src.indexOf('<div class="bar">', baseAt)
const mapAt = src.indexOf('<div class="map"', barAt)
const barHTML = src.slice(barAt, mapAt).trim()

const css = `<style>
  /* 飞机段：四栏（激活/未激活 × 完好/减损），40dp 卡，左到右换行 */
  .apb { display: flex; align-items: center; gap: 5px; height: 22px; padding: 0 9px;
    font-size: 10px; color: #e7ece7; }
  .apb--sel, .apb--rule { height: 30px; border-bottom: 1px solid #2a2f2a; }
  .apb .lab { margin-left: 4px; font-size: 9.5px; color: #b3bab4; }
  .apb .rest { font-size: 9px; color: #7f8880; font-variant-numeric: tabular-nums; }
  .apb .box { margin-left: auto; font-size: 9px; color: #b3bab4; font-variant-numeric: tabular-nums; }
  .apb .rule { font-size: 9px; color: #e0897c; }
  .apb .b2 { display: flex; align-items: center; height: 19px; padding: 0 6px;
    border: 1px solid #6f776f; font-size: 9px; color: #b3bab4; }
  .apb .b2--p { border-color: #c6d0cb; background: rgba(198, 208, 203, 0.1); color: #f2f6f3; }
  .airb { border-bottom: 1px solid #1c2019; }
  .airb__hd { display: flex; align-items: center; gap: 6px; height: 18px; padding: 0 9px;
    font-size: 8.5px; color: #7f8880; letter-spacing: 0.02em; }
  .airb__hd .n { margin-left: auto; font-variant-numeric: tabular-nums; }
  .airrow { display: flex; flex-wrap: wrap; gap: 4px; padding: 0 9px 5px; }
  .ac { position: relative; width: 40px; height: 40px; display: grid; place-items: center;
    border: 2px solid transparent; background: #12140f; }
  .ac img { width: 100%; height: 100%; object-fit: contain; }
  .ac.on { border-color: #f2f6f3; transform: translateY(-1px); }
  .ac .rd { position: absolute; right: 0; bottom: 0; padding: 1px 2px; font-size: 7.5px;
    line-height: 1; color: #f2f6f3; background: rgba(11, 12, 11, 0.85); }
  .ac .cnt { position: absolute; left: 1px; bottom: 1px; font-size: 7.5px; line-height: 1;
    padding: 1px 2px; color: #f2f6f3; background: rgba(11, 12, 11, 0.85); }
</style>
`

function hxgAir(left, top, on) {
  return `<svg class="hxg${on ? ' on' : ''}" style="left:${left}px;top:${top}px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>`
}

const ac = (img, o = {}) =>
  `<div class="ac ${o.on ? 'on' : ''}"><img src="样稿素材/${img}" alt="" />` +
  (o.rd ? `<span class="rd">减</span>` : '') +
  (o.cnt ? `<span class="cnt">${o.cnt}</span>` : '') +
  `</div>`

const band = (label, n, chips) =>
  `              <div class="airb">
                <div class="airb__hd"><span>${label}</span><span class="n">${n}</span></div>
                <div class="airrow">${chips}</div>
              </div>\n`

function pickbar(o) {
  if (o.kind === 'idle') {
    return `              <div class="apb"><span class="box">盒 ${o.box}</span></div>\n`
  }
  if (o.kind === 'rule') {
    return (
      `              <div class="apb apb--rule"><span class="b2 b2--p">入盒</span><span class="b2">取消选格</span>` +
      `<span class="rule">无基地格 14.1a</span><span class="box">盒 ${o.box}</span></div>\n`
    )
  }
  return (
    `              <div class="apb apb--sel"><span class="b2 b2--p">入盒</span><span class="b2">取消选格</span>` +
    `<span class="lab">${o.label}</span><span class="rest">剩 ${o.rest}</span><span class="box">盒 ${o.box}</span></div>\n`
  )
}

function phoneAir(id, o) {
  const { seg, segOn = 2, body, foot, extra = '', pend, box } = o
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

const SEG3 = ['战斗单位 <i>0</i>', 'SP 与运输点 <i>0</i>', '飞机 <i>14</i>']
const SEG0 = ['战斗单位 <i>0</i>', 'SP 与运输点 <i>0</i>', '飞机 <i>0</i>']
const FOOT2 = `<div class="bbtn bbtn--g">自动放置</div><div class="bbtn bbtn--p">确认</div>`
const FOOT1 = `<div class="bbtn bbtn--p">完成初设</div>`

const TRAY = `<div class="tray">
            <div class="unit"><span class="dot"></span><img class="uimg" src="样稿素材/苏-IL2-F.png" alt="" /></div>
          </div>`

/* 四栏：14 枚苏方飞机（真值：IL.2 3 / Su.2 2 / I.16 1 / MiG.3 1 / Yak.4 2 / I.153 1 / SB.2 1 / Pe.2 1 / DB.3 1 / TB.3 1） */
const bandsAll = () =>
  band(
    '激活 · 完好',
    '6',
    ac('苏-IL2-F.png') +
      ac('苏-Su2-F.png') +
      ac('苏-I16-F.png') +
      ac('苏-MiG3-F.png') +
      ac('苏-Yak4-F.png'),
  ) +
  band('激活 · 减损', '2', ac('苏-Su2-B.png', { rd: true }) + ac('苏-Yak4-B.png', { rd: true })) +
  band(
    '未激活 · 完好',
    '5',
    ac('苏-I153-F.png') +
      ac('苏-SB2-F.png') +
      ac('苏-Pe2-F.png') +
      ac('苏-DB3-F.png') +
      ac('苏-TB3-F.png'),
  ) +
  band('未激活 · 减损', '1', ac('苏-IL2-B.png', { rd: true }))

/* p95 段总览：未选中，杆上只留盒数 */
const p95 = phoneAir('p95', {
  seg: SEG3,
  body: pickbar({ kind: 'idle', box: '2' }) + bandsAll(),
  foot: FOOT2,
  extra: '',
  pend: '14 项',
})

/* p96 选中一枚 IL.2（激活·完好）→ 地图铺基地候选格 */
const p96 = phoneAir('p96', {
  seg: SEG3,
  body:
    pickbar({ kind: 'sel', label: 'IL.2', rest: '3', box: '2' }) +
    band(
      '激活 · 完好',
      '6',
      ac('苏-IL2-F.png', { on: true }) +
        ac('苏-IL2-F.png') +
        ac('苏-Su2-F.png') +
        ac('苏-I16-F.png') +
        ac('苏-MiG3-F.png') +
        ac('苏-Yak4-F.png'),
    ) +
    band('激活 · 减损', '2', ac('苏-Su2-B.png', { rd: true }) + ac('苏-Yak4-B.png', { rd: true })) +
    band(
      '未激活 · 完好',
      '5',
      ac('苏-I153-F.png') +
        ac('苏-SB2-F.png') +
        ac('苏-Pe2-F.png') +
        ac('苏-DB3-F.png') +
        ac('苏-TB3-F.png'),
    ) +
    band('未激活 · 减损', '1', ac('苏-IL2-B.png', { rd: true })),
  foot: FOOT2,
  extra: [hxgAir(234, 45), hxgAir(273, 67.5), hxgAir(312, 90)].join('\n          '),
  pend: '14 项',
})

/* p97 落一枚到基地格：剩 2，地图上有 IL.2，盒仍 2 */
const p97 = phoneAir('p97', {
  seg: ['战斗单位 <i>0</i>', 'SP 与运输点 <i>0</i>', '飞机 <i>13</i>'],
  body:
    pickbar({ kind: 'sel', label: 'IL.2', rest: '2', box: '2' }) +
    band(
      '激活 · 完好',
      '5',
      ac('苏-IL2-F.png') +
        ac('苏-Su2-F.png') +
        ac('苏-I16-F.png') +
        ac('苏-MiG3-F.png') +
        ac('苏-Yak4-F.png'),
    ) +
    band('激活 · 减损', '2', ac('苏-Su2-B.png', { rd: true }) + ac('苏-Yak4-B.png', { rd: true })) +
    band(
      '未激活 · 完好',
      '5',
      ac('苏-I153-F.png') +
        ac('苏-SB2-F.png') +
        ac('苏-Pe2-F.png') +
        ac('苏-DB3-F.png') +
        ac('苏-TB3-F.png'),
    ) +
    band('未激活 · 减损', '1', ac('苏-IL2-B.png', { rd: true })),
  foot: FOOT2,
  extra: `<div class="stk" style="left:282px;top:73px"><div class="c2"></div><img class="c" src="样稿素材/苏-IL2-F.png" alt="" /></div>`,
  pend: '13 项',
})

/* p98 无基地格：入盒是唯一入口 */
const p98 = phoneAir('p98', {
  seg: SEG3,
  body:
    pickbar({ kind: 'rule', box: '2' }) +
    band(
      '激活 · 完好',
      '6',
      ac('苏-IL2-F.png', { on: true }) +
        ac('苏-IL2-F.png') +
        ac('苏-Su2-F.png') +
        ac('苏-I16-F.png') +
        ac('苏-MiG3-F.png') +
        ac('苏-Yak4-F.png'),
    ) +
    band('激活 · 减损', '2', ac('苏-Su2-B.png', { rd: true }) + ac('苏-Yak4-B.png', { rd: true })) +
    band(
      '未激活 · 完好',
      '5',
      ac('苏-I153-F.png') +
        ac('苏-SB2-F.png') +
        ac('苏-Pe2-F.png') +
        ac('苏-DB3-F.png') +
        ac('苏-TB3-F.png'),
    ) +
    band('未激活 · 减损', '1', ac('苏-IL2-B.png', { rd: true })),
  foot: FOOT2,
  extra: '',
  pend: '14 项',
})

/* p99 飞机段落满 */
const p99 = phoneAir('p99', {
  seg: SEG0,
  body: `              <div class="airb"><div class="airb__hd"><span>全部入位</span><span class="n">盒 12 · 基地 2</span></div></div>\n`,
  foot: FOOT1,
  extra:
    `<div class="stk" style="left:282px;top:73px"><div class="c2"></div><img class="c" src="样稿素材/苏-IL2-F.png" alt="" /></div>` +
    `\n          <div class="stk" style="left:321px;top:95.5px"><div class="c2"></div><img class="c" src="样稿素材/苏-Su2-F.png" alt="" /></div>`,
  pend: '0 项',
  box: '12',
})

const frames =
  css +
  `    <div class="wrap">
      <p class="cap"><b>p95 · 飞机段四栏</b>
        这一段的读向仍是左到右、上到下，但按源码分成四栏：<b>激活 · 完好</b> / <b>激活 · 减损</b> / <b>未激活 · 完好</b> / <b>未激活 · 减损</b>；每枚「面」是一张 40dp 卡，减损面用背面图并挂 <b>减</b>；空栏不出标题。栏头上限按剩枚计。</p>
${p95}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p96 · 选中一枚，地图给基地格</b>
        点某一枚 ⇒ 白框 + 上浮；杆上出现 <b>入盒</b>（主）与 <b>取消选格</b>，右写机型和 <b>剩 3</b>；地图只铺</b>本方空军基地格</b>虚线环，点环即落。未选中时杆只有 <b>盒 2</b>，不摆做不了事的钮。</p>
${p96}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p97 · 落一枚</b>
        IL.2 从 3 变 2：栏头计数与段头同步减，卡上角标只留剩余枚；地图上多一枚 34dp 飞机，<b>盒 2</b> 不动。落位与入盒同一撤回栈，回栏照旧可用。</p>
${p97}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p98 · 无基地格（14.1a）</b>
        基地还一项没落时候选为空：杆上不出「点格子」这条路，只留 <b>入盒</b> 主钮 + <b>取消选格</b>，右挂一行 <b>无基地格 14.1a</b> 的事实标签（不是说明句）。</p>
${p98}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p99 · 飞机段落满</b>
        三段全 0、连 <b>自动放置</b> 也一起让位，只剩整宽 <b>完成初设</b>；页面上留一行落点去向：<b>盒 12 · 基地 2</b>。</p>
${p99}
    </div>
`

fs.writeFileSync(DIR + '/mockup-v24.html', src.replace('</body>', frames + '</body>'), 'utf8')
console.log('ok')
