import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
let src = fs.readFileSync(DIR + '/mockup-v27.html', 'utf8')

const baseAt = src.indexOf('<div class="phone" id="p56">')
const barAt = src.indexOf('<div class="bar">', baseAt)
const mapAt = src.indexOf('<div class="map"', barAt)
const barHTML = src.slice(barAt, mapAt).trim()

function phoneAir(id, o) {
  const { seg, body, foot, extra = '', pend } = o
  const segHTML = seg.map((t, i) => `<span class="${i === 2 ? 'on' : ''}">${t}</span>`).join('')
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

const FOOT2 = `<div class="bbtn bbtn--g">自动放置</div><div class="bbtn bbtn--p">确认</div>`
const SEG = (n) => ['战斗单位 <i>0</i>', 'SP 与运输点 <i>0</i>', `飞机 <i>${n}</i>`]

const ac = (img, o = {}) =>
  `<div class="ac ${o.on ? 'on' : ''} ${o.off ? 'off' : ''}"><img src="样稿素材/${img}" alt="" />${o.rd ? '<span class="rd">减</span>' : ''}</div>`

const band = (title, n, cards) =>
  `              <div class="airb"><div class="airb__hd"><span>${title}</span><span class="n">${n}</span></div><div class="airrow">${cards}</div></div>\n`

const pickbar = (kind) =>
  kind === 'idle'
    ? `              <div class="apb"><span class="box">盒 2</span></div>\n`
    : `              <div class="apb apb--sel"><span class="b2 b2--p">入盒</span><span class="b2">取消选格</span><span class="lab">IL.2</span><span class="rest">剩 ${kind.rest}</span><span class="box">盒 2</span></div>\n`

/* p110 四栏全显：同型多枚就是多张同图，一枚一张
   苏方 14 枚真值：IL.2 3 / Su.2 2 / I.16 1 / MiG.3 1 / Yak.4 2 / I.153 1 / SB.2 1 / Pe.2 1 / DB.3 1 / TB.3 1
   分栏：激活·完好 6（IL.2 2 / Su.2 2 / I.16 / MiG.3）、激活·减损 2（Su.2-B / Yak.4-B）、
        未激活·完好 5（I.153 / SB.2 / Pe.2 / DB.3 / TB.3）、未激活·减损 1（IL.2-B） */
const BAND_FULL =
  band(
    '激活 · 完好',
    '6',
    ac('苏-IL2-F.png') +
      ac('苏-IL2-F.png') +
      ac('苏-Su2-F.png') +
      ac('苏-Su2-F.png') +
      ac('苏-I16-F.png') +
      ac('苏-MiG3-F.png'),
  ) +
  band('激活 · 减损', '2', ac('苏-Su2-B.png', { rd: true }) + ac('苏-Yak4-B.png', { rd: true })) +
  band(
    '未激活 · 完好',
    '5',
    ac('苏-I153-F.png') + ac('苏-SB2-F.png') + ac('苏-Pe2-F.png') + ac('苏-DB3-F.png') + ac('苏-TB3-F.png'),
  ) +
  band('未激活 · 减损', '1', ac('苏-IL2-B.png', { rd: true }))

const p110 = phoneAir('p110', { seg: SEG(14), body: pickbar('idle') + BAND_FULL, foot: FOOT2, pend: '14 项' })

/* p111 选中第一枚 IL.2：地图铺基地候选格，同型第二张也亮着 */
const p111 = phoneAir('p111', {
  seg: SEG(14),
  body:
    pickbar({ rest: '3' }) +
    band(
      '激活 · 完好',
      '6',
      ac('苏-IL2-F.png', { on: true }) +
        ac('苏-IL2-F.png') +
        ac('苏-Su2-F.png') +
        ac('苏-Su2-F.png') +
        ac('苏-I16-F.png') +
        ac('苏-MiG3-F.png'),
    ) +
    band('激活 · 减损', '2', ac('苏-Su2-B.png', { rd: true }) + ac('苏-Yak4-B.png', { rd: true })) +
    band(
      '未激活 · 完好',
      '5',
      ac('苏-I153-F.png') + ac('苏-SB2-F.png') + ac('苏-Pe2-F.png') + ac('苏-DB3-F.png') + ac('苏-TB3-F.png'),
    ) +
    band('未激活 · 减损', '1', ac('苏-IL2-B.png', { rd: true })),
  foot: FOOT2,
  extra: [
    '<svg class="hxg" style="left:273px;top:45px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>',
    '<svg class="hxg" style="left:312px;top:90px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>',
  ].join('\n          '),
  pend: '14 项',
})

/* p112 连放中间态：同型两枚已落并压暗，第三枚（另一栏）亮着，杆仍握 IL.2 */
const p112 = phoneAir('p112', {
  seg: SEG(12),
  body:
    pickbar({ rest: '1' }) +
    band(
      '激活 · 完好',
      '4',
      ac('苏-IL2-F.png', { off: true }) +
        ac('苏-IL2-F.png', { off: true }) +
        ac('苏-Su2-F.png') +
        ac('苏-Su2-F.png') +
        ac('苏-I16-F.png') +
        ac('苏-MiG3-F.png'),
    ) +
    band('激活 · 减损', '2', ac('苏-Su2-B.png', { rd: true }) + ac('苏-Yak4-B.png', { rd: true })) +
    band(
      '未激活 · 完好',
      '5',
      ac('苏-I153-F.png') + ac('苏-SB2-F.png') + ac('苏-Pe2-F.png') + ac('苏-DB3-F.png') + ac('苏-TB3-F.png'),
    ) +
    band('未激活 · 减损', '1', ac('苏-IL2-B.png', { rd: true, on: true })),
  foot: FOOT2,
  extra:
    `<div class="stk" style="left:282px;top:73px"><div class="c2"></div><img class="c" src="样稿素材/苏-IL2-F.png" alt="" /></div>` +
    '\n          ' +
    `<div class="stk" style="left:321px;top:95.5px"><div class="c2"></div><img class="c" src="样稿素材/苏-IL2-F.png" alt="" /></div>`,
  pend: '12 项',
})

/* p113 四栏合计高过一窗：区内滚到下方，第 4 栏即在此 */
const p113 = phoneAir('p113', {
  seg: SEG(14),
  body: `<div style="margin-top:-60px">\n${pickbar('idle') + BAND_FULL}            </div>\n`,
  foot: FOOT2,
  pend: '14 项',
})

const frames =
  `    <div class="wrap">
      <p class="cap"><b>p110 · 一枚一张，同型就排几张</b>
        苏方 14 枚在四栏里各占一张图：IL.2 三枚＝三张 IL.2，Su.2 两枚＝两张 Su.2，紧挨着排。栏头计数只是汇总，<b>不再拿计数代替图</b>——数一眼就够，不必心算剩几架。</p>
${p110}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p111 · 点哪张落哪张</b>
        点第一张 IL.2 贴白框，同型第二张仍在原位亮着，一眼能看出「还有一架同型没落」。地图铺本方空军基地格。</p>
${p111}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p112 · 连放：落一张压暗一张，图一直留着</b>
        连落两枚后两张 IL.2 原地压暗、不消失，杆仍握「IL.2 · 剩 1」并自动指向第三张（跨栏时也一样）；段头 14 → 12、栏头 6 → 4 同步。</p>
${p112}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p113 · 十四张图超过一窗，区内滚</b>
        一枚一张以后，四栏总高 262dp 而窗内可滚区只有 216dp——第一栏的 6 张、第二栏 2 张、第三栏 5 张勉强到折线，第四栏 1 枚（IL.2 未激活减损）在下方。滚下去就是这张（上缘那半行是第一栏被滚出去的部分，不是缺图），栏头、段头、底行都不动。</p>
${p113}
    </div>
`

fs.writeFileSync(DIR + '/mockup-v28.html', src.replace('</body>', frames + '</body>'), 'utf8')
console.log('ok')
