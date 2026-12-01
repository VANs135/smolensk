import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
let src = fs.readFileSync(DIR + '/mockup-v20.html', 'utf8')

function cutWrap(html, mark) {
  const capAt = html.indexOf(mark)
  if (capAt < 0) throw new Error('no cap ' + mark)
  const openAt = html.lastIndexOf('<div class="wrap">', capAt)
  let i = openAt
  let depth = 0
  const re = /<\/?div\b/g
  const sub = html.slice(i)
  let m
  while ((m = re.exec(sub)) !== null) {
    if (m[0] === '<div') depth++
    else depth--
    if (depth === 0) {
      const end = i + m.index + '</div>'.length
      return html.slice(0, openAt) + html.slice(end)
    }
  }
  throw new Error('unclosed wrap')
}
for (const id of ['p77', 'p78', 'p79', 'p80']) {
  src = cutWrap(src, `<b>${id} · `)
}

const baseAt = src.indexOf('<div class="phone" id="p56">')
const barAt = src.indexOf('<div class="bar">', baseAt)
const mapAt = src.indexOf('<div class="map"', barAt)
const barHTML = src.slice(barAt, mapAt).trim()

const css = `<style>
  .setbox { display: flex; flex-direction: column; }
  .setb__seg { display: flex; gap: 4px; padding: 6px 8px 0; }
  .setb__seg span { flex: 1 1 0; text-align: center; font-size: 9.5px; line-height: 20px;
    color: #b3bab4; border: 1px solid #2a2f2a; white-space: nowrap; }
  .setb__seg span.on { border-color: #c6d0cb; background: #23281f; color: #f2f6f3; }
  .setb__seg span i { font-style: normal; color: #7f8880; margin-left: 3px; }
  .setb__seg span.on i { color: #c6d0cb; }
  .setb__list { flex: 1 1 auto; overflow: hidden auto; border-top: 1px solid #1c2019;
    margin-top: 6px; }
  .setrow { display: flex; align-items: center; gap: 7px; height: 29px; padding: 0 9px;
    border-bottom: 1px solid #1c2019; }
  .setrow img { width: 25px; height: 25px; display: block; border: 1px solid #2b2415;
    background: #0b0c0b; }
  .setrow .nm { font-size: 10px; color: #e7ece7; letter-spacing: 0.02em; }
  .setrow .ct { margin-left: auto; font-size: 9px; color: #7f8880;
    font-variant-numeric: tabular-nums; }
  .setrow.sel { background: rgba(198, 208, 203, 0.08); box-shadow: inset 2px 0 0 #c6d0cb; }
  .setrow.sel .ct { color: #c6d0cb; }
  .setrow.placed img { filter: grayscale(1) brightness(0.5); opacity: 0.55; }
  .setrow.placed .nm { color: #7f8880; }
  .setrow.placed .ct { color: #6b746c; }
  .setrow.placed .back { font-size: 9px; color: #7f8880; text-decoration: underline; }
  .setrow .spc { display: grid; place-items: center; width: 25px; height: 25px;
    border: 1px solid #3a413a; background: #1b1f19; font-size: 8.5px; letter-spacing: 0.06em;
    color: #c6d0cb; }
  .setrow .chip { margin-left: 6px; display: flex; align-items: center; height: 19px;
    padding: 0 6px; border: 1px solid #6f776f; font-size: 9px; color: #e7ece7; }
  .setrow .chip--p { border-color: #c6d0cb; background: rgba(198, 208, 203, 0.1);
    color: #f2f6f3; }
  .setrow .chip--g { border-color: #2a2f2a; color: #7f8880; text-decoration: underline; }
  .setb__foot { display: flex; gap: 6px; padding: 6px 9px 7px; border-top: 1px solid #2a2f2a;
    margin-top: auto; }
  .bbtn { display: flex; align-items: center; justify-content: center; height: 30px;
    font-size: 11px; letter-spacing: 0.04em; }
  .bbtn--g { width: 108px; flex: 0 0 auto; border: 1px solid #2a2f2a; color: #b3bab4; }
  .bbtn--p { flex: 1 1 auto; border: 1px solid #c6d0cb; background: rgba(198, 208, 203, 0.1);
    color: #f2f6f3; }
  .phone.setup .tray { right: 320px; }
  .phone.setup .setbox { z-index: 6; }
  .cmenu { position: absolute; z-index: 12; width: 168px; border: 1px solid #3a413a;
    background: #151815; box-shadow: 0 8px 20px rgba(0, 0, 0, 0.5); }
  .cmenu__hd { display: flex; align-items: baseline; gap: 6px; height: 24px; padding: 0 8px;
    border-bottom: 1px solid #2a2f2a; font-size: 10px; color: #f2f6f3; }
  .cmenu__hd i { margin-left: auto; font-style: normal; font-size: 9px; color: #7f8880; }
  .cmenu__it { display: flex; align-items: center; gap: 6px; height: 26px; padding: 0 8px;
    font-size: 10.5px; color: #e7ece7; border-bottom: 1px solid #1c2019; }
  .cmenu__it:last-child { border-bottom: 0; }
  .cmenu__it i { margin-left: auto; font-style: normal; font-size: 9px; color: #7f8880; }
  .cmenu__it.on { background: rgba(198, 208, 203, 0.1); box-shadow: inset 2px 0 0 #c6d0cb; }
</style>
`

const IMG = '样稿素材/'

const row = (img, nm, ct) =>
  `          <div class="setrow"><img src="${IMG}${img}" alt=""><span class="nm">${nm}</span><span class="ct">${ct}</span></div>\n`
const rowSel = (img, nm, ct) =>
  `          <div class="setrow sel"><img src="${IMG}${img}" alt=""><span class="nm">${nm}</span><span class="ct">${ct}</span></div>\n`
const rowBack = (img, nm, ct) =>
  `          <div class="setrow placed"><img src="${IMG}${img}" alt=""><span class="nm">${nm}</span><span class="back">回栏</span><span class="ct">${ct}</span></div>\n`
const rowSp = (tag, nm, ct, cls) =>
  `          <div class="setrow ${cls || ''}"><span class="spc">${tag}</span><span class="nm">${nm}</span><span class="ct">${ct}</span></div>\n`
const rowSpBack = (tag, nm, ct) =>
  `          <div class="setrow placed"><span class="spc">${tag}</span><span class="nm">${nm}</span><span class="back">回栏</span><span class="ct">${ct}</span></div>\n`
const rowAct = (nm, ct, chip, kind) =>
  `          <div class="setrow"><span class="nm">${nm}</span><span class="ct">${ct}</span><span class="chip chip--${kind || 'p'}">${chip}</span></div>\n`

function hxg(left, top, on) {
  return `<svg class="hxg${on ? ' on' : ''}" style="left:${left}px;top:${top}px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>`
}
const ring = [hxg(234, 45), hxg(273, 67.5, true), hxg(312, 90), hxg(273, 112.5)].join('\n          ')

const onHex = (img, hl, ht, badge) =>
  `          <div class="stk" style="left:${hl + 9}px;top:${ht + 5.5}px">
            <div class="c2"></div>
            <img class="c" src="${IMG}${img}" alt="" />
            <div class="badge">${badge}</div>
          </div>`

function phone(id, o) {
  const { seg, segOn = 0, rows = '', foot = '', extra = '', pend = '0 项', tray = '' } = o
  const segHTML = seg
    .map((t, i) => `<span class="${i === segOn ? 'on' : ''}">${t}</span>`)
    .join('')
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
          <div class="setb__list">
${rows}          </div>
          <div class="setb__foot">${foot}</div>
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

const FOOT2 = `<div class="bbtn bbtn--g">自动放置</div><div class="bbtn bbtn--p">确认</div>`

const p81 = phone('p81', {
  seg: ['战斗单位 <i>8</i>', 'SP 与运输点 <i>3</i>', '飞机 <i>4</i>'],
  rows:
    rowSel('轴-12军HQ.png', '12 军 HQ', '剩 2') +
    row('轴-106步兵师.png', '106 步兵师', '剩 1') +
    rowBack('轴-129步兵师.png', '129 步兵师', '1 / 1') +
    row('轴-184装甲营.png', '184 装甲营', '剩 1') +
    row('轴-29摩步侦察营.png', '29 摩步侦察营', '剩 1') +
    rowBack('轴-15步兵师.png', '15 步兵师', '1 / 1'),
  foot: FOOT2,
  extra: onHex('轴-129步兵师.png', 273, 67.5, 1) + '\n          ' + ring,
  pend: '6 项',
  tray: `<div class="tray">
            <div class="unit sel"><span class="dot"></span><img class="uimg" src="${IMG}轴-12军HQ.png" alt="" /></div>
            <div class="unit"><span class="dot"></span><img class="uimg" src="${IMG}轴-106步兵师.png" alt="" /></div>
            <div class="unit gray"><span class="dot"></span><img class="uimg" src="${IMG}轴-129步兵师.png" alt="" /></div>
            <div class="unit red"><span class="dot"></span><img class="uimg" src="${IMG}轴-184装甲营.png" alt="" /></div>
          </div>`,
})

const p82 = phone('p82', {
  seg: ['战斗单位 <i>6</i>', 'SP 与运输点 <i>3</i>', '飞机 <i>4</i>'],
  segOn: 1,
  rows:
    rowSp('SP', '27.14', '剩 2') +
    rowSpBack('SP', '29.08', '3 / 3') +
    rowSp('TP', '运输点', '剩 1') +
    rowAct('编内卡车满载', '3 / 6', '点图指定满载', 'p') +
    `          <div class="setrow"><span class="nm">27.14（3 SP）</span><span class="ct">3.4b</span><span class="chip chip--p">Guderian</span><span class="chip chip--p">Hoth</span></div>\n`,
  foot: FOOT2,
  extra: onHex('轴-29摩步侦察营.png', 273, 67.5, 1),
  pend: '3 项',
  tray: `<div class="tray">
            <div class="unit"><span class="dot"></span><img class="uimg" src="${IMG}轴-29摩步侦察营.png" alt="" /></div>
            <div class="unit"><span class="dot"></span><img class="uimg" src="${IMG}轴-184装甲营.png" alt="" /></div>
          </div>`,
})

const p83 = phone('p83', {
  seg: ['战斗单位 <i>5</i>', 'SP 与运输点 <i>3</i>', '飞机 <i>4</i>'],
  rows:
    rowSel('轴-106步兵师.png', '106 步兵师', '剩 1') +
    rowBack('轴-12军HQ.png', '12 军 HQ', '2 / 2') +
    row('轴-129步兵师.png', '129 步兵师', '剩 1') +
    row('轴-184装甲营.png', '184 装甲营', '剩 1') +
    row('轴-29摩步侦察营.png', '29 摩步侦察营', '剩 1') +
    rowBack('轴-15步兵师.png', '15 步兵师', '1 / 1'),
  foot: FOOT2,
  extra:
    onHex('轴-12军HQ.png', 273, 67.5, 2) +
    '\n          ' +
    hxg(273, 67.5, true) +
    '\n          ' +
    onHex('轴-15步兵师.png', 312, 90, 1),
  pend: '5 项',
  tray: `<div class="tray">
            <div class="unit"><span class="dot"></span><img class="uimg" src="${IMG}轴-12军HQ.png" alt="" /></div>
            <div class="unit sel"><span class="dot"></span><img class="uimg" src="${IMG}轴-106步兵师.png" alt="" /></div>
          </div>`,
})

const p84 = phone('p84', {
  seg: ['战斗单位 <i>8</i>', 'SP 与运输点 <i>3</i>', '飞机 <i>4</i>'],
  rows:
    rowSel('轴-12军HQ.png', '12 军 HQ', '剩 2') +
    row('轴-106步兵师.png', '106 步兵师', '剩 1') +
    row('轴-129步兵师.png', '129 步兵师', '剩 1') +
    row('轴-184装甲营.png', '184 装甲营', '剩 1') +
    row('轴-29摩步侦察营.png', '29 摩步侦察营', '剩 1') +
    rowBack('轴-15步兵师.png', '15 步兵师', '1 / 1'),
  foot: FOOT2,
  extra: onHex('轴-106步兵师.png', 273, 67.5, 1) + '\n          ' + `<div class="cmenu" style="left:300px;top:96px">
            <div class="cmenu__hd"><span>106 步兵师</span><i>IV-B</i></div>
            <div class="cmenu__it on"><span>战斗</span><i>当前</i></div>
            <div class="cmenu__it"><span>移动</span><i>IV-B</i></div>
            <div class="cmenu__it"><span>预备</span><i>IV-B</i></div>
          </div>`,
  pend: '6 项',
  tray: `<div class="tray">
            <div class="unit"><span class="dot"></span><img class="uimg" src="${IMG}轴-106步兵师.png" alt="" /></div>
            <div class="unit"><span class="dot"></span><img class="uimg" src="${IMG}轴-184装甲营.png" alt="" /></div>
          </div>`,
})

const p85 = phone('p85', {
  seg: ['战斗单位 <i>0</i>', 'SP 与运输点 <i>0</i>', '飞机 <i>0</i>'],
  rows:
    rowBack('轴-12军HQ.png', '12 军 HQ', '2 / 2') +
    rowBack('轴-106步兵师.png', '106 步兵师', '1 / 1') +
    rowBack('轴-129步兵师.png', '129 步兵师', '1 / 1') +
    rowBack('轴-184装甲营.png', '184 装甲营', '1 / 1') +
    rowBack('轴-29摩步侦察营.png', '29 摩步侦察营', '1 / 1') +
    rowBack('轴-15步兵师.png', '15 步兵师', '1 / 1'),
  foot: `<div class="bbtn bbtn--p">完成初设</div>`,
  extra: onHex('轴-106步兵师.png', 273, 67.5, 4),
  pend: '0 项',
  tray: `<div class="tray">
            <div class="unit"><span class="dot"></span><img class="uimg" src="${IMG}轴-106步兵师.png" alt="" /></div>
            <div class="unit"><span class="dot"></span><img class="uimg" src="${IMG}轴-129步兵师.png" alt="" /></div>
            <div class="unit red"><span class="dot"></span><img class="uimg" src="${IMG}轴-184装甲营.png" alt="" /></div>
          </div>`,
})

const frames =
  css +
  `    <div class="wrap">
      <p class="cap"><b>p81 · 初设 · 战斗单位段（选中待落）</b>
        框里不再有说明句：窗头 → 三段计数（可点切换）→ 该段单位列 → 底行两枚。栏里点一行即铺虚线候选格，点格落位。</p>
${p81}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p82 · 初设 · SP 与运输点段（含编内卡车满载）</b>
        切到第二段才展开这一类：SP 卡、运输点、<b>编内卡车满载</b>（<b>3 / 6</b> ＋ <b>点图指定满载</b>）、3.4b 的二选一。卡车不再单列说明，它就是这一段里的一行。</p>
${p82}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p83 · 初设 · 已落转灰、点灰回栏</b>
        落满一型后整行去色、计数 <b>2 / 2</b>，行尾 <b>回栏</b>：点它把最后落下的那枚收回待落。</p>
${p83}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p84 · 初设 · 右键初设模式（IV-B）</b>
        初设期右键只开这一件事；条目只列此刻可设的，当前项贴亮边写 <b>当前</b>，不可设的整项不出现。</p>
${p84}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p85 · 初设 · 落满（底行只剩完成初设）</b>
        三段计数全 0、每行带 <b>回栏</b> 可撤回；<b>自动放置</b> 与 <b>确认</b> 一起让位，只留一枚整宽 <b>完成初设</b>，按下即锁。</p>
${p85}
    </div>
`

fs.writeFileSync(DIR + '/mockup-v21.html', src.replace('</body>', frames + '</body>'), 'utf8')
console.log('ok')
