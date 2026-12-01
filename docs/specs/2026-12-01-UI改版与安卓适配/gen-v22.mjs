import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
let src = fs.readFileSync(DIR + '/mockup-v21.html', 'utf8')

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
for (const id of ['p81', 'p82', 'p83', 'p84', 'p85']) {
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
  /* 算子阵列：与增援同一套排法——40dp 见方、左到右、上到下、超出纵向滚 */
  .setb__arr { flex: 1 1 auto; min-height: 0; overflow: hidden auto; padding: 7px 9px 6px;
    border-top: 1px solid #1c2019; margin-top: 6px; display: grid;
    grid-template-columns: repeat(auto-fill, 40px); gap: 4px; align-content: start; }
  .pk__c { position: relative; width: 40px; height: 40px; border: 2px solid transparent;
    background: #12140f; overflow: hidden; }
  .pk__c img { display: block; width: 100%; height: 100%; object-fit: contain; }
  .pk__c.on { border-color: #f2f6f3; transform: translateY(-1px); }
  .pk__c.off img { filter: grayscale(1) brightness(0.5); opacity: 0.5; }
  .pk__c--sp { display: grid; place-items: center; border-color: #3a413a; font-size: 10px;
    letter-spacing: 0.06em; color: #c6d0cb; }
  .setb__acts { border-top: 1px solid #2a2f2a; }
  .axt { display: flex; align-items: center; gap: 7px; height: 29px; padding: 0 9px;
    border-bottom: 1px solid #1c2019; }
  .axt .nm { font-size: 10px; color: #e7ece7; }
  .axt .ct { margin-left: auto; font-size: 9px; color: #7f8880;
    font-variant-numeric: tabular-nums; }
  .axt .chip { display: flex; align-items: center; height: 19px; padding: 0 6px;
    border: 1px solid #6f776f; font-size: 9px; color: #e7ece7; }
  .axt .chip--p { border-color: #c6d0cb; background: rgba(198, 208, 203, 0.1); color: #f2f6f3; }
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

/* 阵列单元：p=图；off=已落满（压暗）。余数不标在卡上——枚数由段头计数说 */
const c = (img, _n, cls) =>
  `<div class="pk__c ${cls || ''}"><img src="${IMG}${img}" alt=""></div>`
const csp = (tag, _n, cls) => `<div class="pk__c pk__c--sp ${cls || ''}">${tag}</div>`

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
  const { seg, segOn = 0, arr = '', acts = '', foot = '', extra = '', pend = '0 项', tray = '' } = o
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
          <div class="setb__arr">
${arr}          </div>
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

const FOOT2 = `<div class="bbtn bbtn--g">自动放置</div><div class="bbtn bbtn--p">确认</div>`

const COMBAT_ARR =
  c('轴-12军HQ.png', 2, 'on') +
  c('轴-106步兵师.png', 1) +
  c('轴-129步兵师.png', '', 'off') +
  c('轴-184装甲营.png', 1) +
  c('轴-29摩步侦察营.png', 1) +
  c('轴-15步兵师.png', '', 'off') +
  c('轴-SSR-德意志团.png', 1) +
  c('轴-SSR-元首团.png', 1) +
  c('轴-SSR-炮兵团.png', 2) +
  c('轴-SSR-摩托营.png', 1) +
  c('轴-SSR-侦察营.png', 1) +
  c('轴-SSR-11步兵团.png', 1)

const p86 = phone('p86', {
  seg: ['战斗单位 <i>8</i>', 'SP 与运输点 <i>3</i>', '飞机 <i>4</i>'],
  arr: COMBAT_ARR,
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

const p87 = phone('p87', {
  seg: ['战斗单位 <i>6</i>', 'SP 与运输点 <i>3</i>', '飞机 <i>4</i>'],
  segOn: 1,
  arr:
    csp('SP 2', 2, 'on') +
    csp('SP 3', '', 'off') +
    csp('TP', 1) +
    csp('SP 1', 1) +
    csp('SP 2', '', 'off'),
  acts:
    `            <div class="axt"><span class="nm">编内卡车满载</span><span class="ct">3 / 6</span><span class="chip chip--p">点图指定满载</span></div>\n` +
    `            <div class="axt"><span class="nm">3.4b · 27.14（3 SP）</span><span class="chip chip--p">Guderian</span><span class="chip chip--p">Hoth</span></div>\n`,
  foot: FOOT2,
  extra: onHex('轴-29摩步侦察营.png', 273, 67.5, 1),
  pend: '3 项',
  tray: `<div class="tray">
            <div class="unit"><span class="dot"></span><img class="uimg" src="${IMG}轴-29摩步侦察营.png" alt="" /></div>
            <div class="unit"><span class="dot"></span><img class="uimg" src="${IMG}轴-184装甲营.png" alt="" /></div>
          </div>`,
})

const p88 = phone('p88', {
  seg: ['战斗单位 <i>5</i>', 'SP 与运输点 <i>3</i>', '飞机 <i>4</i>'],
  arr:
    c('轴-106步兵师.png', 1, 'on') +
    c('轴-12军HQ.png', '', 'off') +
    c('轴-129步兵师.png', 1) +
    c('轴-184装甲营.png', 1) +
    c('轴-29摩步侦察营.png', 1) +
    c('轴-15步兵师.png', '', 'off') +
    c('轴-SSR-德意志团.png', 1) +
    c('轴-SSR-元首团.png', 1) +
    c('轴-SSR-炮兵团.png', 2) +
    c('轴-SSR-摩托营.png', 1) +
    c('轴-SSR-侦察营.png', 1) +
    c('轴-SSR-11步兵团.png', 1),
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

const p89 = phone('p89', {
  seg: ['战斗单位 <i>8</i>', 'SP 与运输点 <i>3</i>', '飞机 <i>4</i>'],
  arr: COMBAT_ARR,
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

const p90 = phone('p90', {
  seg: ['战斗单位 <i>0</i>', 'SP 与运输点 <i>0</i>', '飞机 <i>0</i>'],
  arr:
    c('轴-12军HQ.png', '', 'off') +
    c('轴-106步兵师.png', '', 'off') +
    c('轴-129步兵师.png', '', 'off') +
    c('轴-184装甲营.png', '', 'off') +
    c('轴-29摩步侦察营.png', '', 'off') +
    c('轴-15步兵师.png', '', 'off') +
    c('轴-SSR-德意志团.png', '', 'off') +
    c('轴-SSR-元首团.png', '', 'off') +
    c('轴-SSR-炮兵团.png', '', 'off') +
    c('轴-SSR-摩托营.png', '', 'off') +
    c('轴-SSR-侦察营.png', '', 'off') +
    c('轴-SSR-11步兵团.png', '', 'off'),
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
      <p class="cap"><b>p86 · 初设 · 战斗单位段（阵列＝左到右、上到下）</b>
        排列方式不改：40dp 见方、间距 4dp、按窗宽排满一行再换行，多过四行就纵向滚——与增援那扇窗同一套。选中贴白框＋上浮 1px，右下角小字是余数，压暗＝这一型已落满。</p>
${p86}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p87 · 初设 · SP 与运输点段</b>
        SP／运输点也进同一张阵列（印值块 40dp），下面两行留给带按钮的条目：<b>编内卡车满载 3 / 6</b> ＋ <b>点图指定满载</b>、3.4b 的 <b>Guderian</b> / <b>Hoth</b>。</p>
${p87}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p88 · 初设 · 压暗的那张＝已落满，点它回栏</b>
        落满一型后那张卡压暗、余数位空着，点它就撤回最后落下的那枚；不做二次确认。</p>
${p88}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p89 · 初设 · 右键初设模式（IV-B）</b>
        右键仍只开这一件事；条目只列此刻可设的，当前项贴亮边写 <b>当前</b>，不可设的整项不出现。</p>
${p89}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p90 · 初设 · 落满（整张阵列压暗，底行只剩完成初设）</b>
        三段计数全 0，阵列里每一张都能点回复；<b>自动放置</b> 与 <b>确认</b> 让位，只留一枚整宽 <b>完成初设</b>。</p>
${p90}
    </div>
`

fs.writeFileSync(DIR + '/mockup-v22.html', src.replace('</body>', frames + '</body>'), 'utf8')
console.log('ok')
