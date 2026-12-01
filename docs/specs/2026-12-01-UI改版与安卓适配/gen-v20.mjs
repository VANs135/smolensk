import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
let src = fs.readFileSync(DIR + '/mockup-v19.html', 'utf8')

/* ── 1. 先摘掉 v19 的 p72–p76（整块 wrap，连切图说明一起） ── */
function cutWrap(html, mark) {
  const capAt = html.indexOf(mark)
  if (capAt < 0) throw new Error('no cap ' + mark)
  const openAt = html.lastIndexOf('<div class="wrap">', capAt)
  let i = openAt
  let depth = 0
  const re = /<\/?div\b/g
  re.lastIndex = 0
  let m
  const sub = html.slice(i)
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
for (const id of ['p72', 'p73', 'p74', 'p75', 'p76']) {
  src = cutWrap(src, `<b>${id} · `)
}

/* ── 2. 取一条顶栏（p56 的）复用，不改图标 ── */
const p56At = src.indexOf('<div class="phone" id="p56">')
const barAt = src.indexOf('<div class="bar">', p56At)
const mapAt = src.indexOf('<div class="map"', barAt)
const barHTML = src.slice(barAt, mapAt).trim()

/* ── 3. 样式 ── */
const css = `<style>
  /* 初设：一扇窗从左到右——右侧 320 面板就是初设栏，地图上只留操纵 */
  .setbox { display: flex; flex-direction: column; }
  .setb__seg { display: flex; gap: 4px; padding: 6px 8px 0; }
  .setb__seg span { flex: 1 1 0; text-align: center; font-size: 9.5px; line-height: 20px;
    color: #b3bab4; border: 1px solid #2a2f2a; white-space: nowrap; }
  .setb__seg span.on { border-color: #c6d0cb; background: #23281f; color: #f2f6f3; }
  .setb__seg span i { font-style: normal; color: #7f8880; margin-left: 3px; }
  .setb__seg span.on i { color: #c6d0cb; }
  .setb__hint { padding: 5px 9px 4px; font-size: 9px; line-height: 1.4; color: #7f8880;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .setb__list { flex: 1 1 auto; overflow: hidden auto; border-top: 1px solid #1c2019; }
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
  .phone.setup .tray { right: 320px; }
  .phone.setup .setbox { z-index: 6; }
  .setb__foot { display: flex; gap: 6px; padding: 6px 9px 7px; border-top: 1px solid #2a2f2a;
    margin-top: auto; }
  .bbtn { display: flex; align-items: center; justify-content: center; height: 30px;
    font-size: 11px; letter-spacing: 0.04em; }
  .bbtn--g { width: 108px; flex: 0 0 auto; border: 1px solid #2a2f2a; color: #b3bab4; }
  .bbtn--p { flex: 1 1 auto; border: 1px solid #c6d0cb; background: rgba(198, 208, 203, 0.1);
    color: #f2f6f3; }
  /* 右键「初设模式」菜单（IV-B）：只列此刻可设的项，不摆灰项 */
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
  .cmenu__nt { padding: 5px 8px; border-top: 1px solid #2a2f2a; font-size: 9px; line-height: 1.4;
    color: #7f8880; }
</style>
`

/* ── 4. 帧 ── */
const IMG = '样稿素材/'

function row(img, nm, ct, cls) {
  return (
    `          <div class="setrow ${cls || ''}"><img src="${IMG}${img}" alt="">` +
    `<span class="nm">${nm}</span><span class="ct">${ct}</span></div>\n`
  )
}
function rowBack(img, nm, ct) {
  return (
    `          <div class="setrow placed"><img src="${IMG}${img}" alt="">` +
    `<span class="nm">${nm}</span><span class="back">回栏</span>` +
    `<span class="ct">${ct}</span></div>\n`
  )
}

function phone(id, opts) {
  const {
    seg = ['战斗单位 8', 'SP 与运输点 3', '飞机 4'],
    segOn = 0,
    hint = '',
    rows = '',
    foot = '',
    extra = '',
    footStage = '初设',
    pend = '0 项',
    tray = '',
  } = opts
  const segHTML =
    `        <div class="setb__seg">` +
    seg
      .map((t, i) => `<span class="${i === segOn ? 'on' : ''}">${t}</span>`)
      .join('') +
    `</div>\n`

  return `      <div class="phone setup" id="${id}">
        ${barHTML}

        <div class="map">
          <div class="grid"></div>
${extra}
${tray}

        </div>

        <div class="setbox">
          <div class="setbox__hd"><span>初设与开局</span><i>IV / 2.2</i></div>
${segHTML}          <div class="setb__hint">${hint}</div>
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
          <span>${footStage}</span>
          <span>待落位 ${pend}</span>
          <i class="fd"></i>
          <span class="vp num">控制 轴 9 · 苏 2</span>
        </div>
      </div>`
}

/* 地图上的六边形候选格：只描虚线，点击即落 */
function hxg(left, top, on) {
  return `<svg class="hxg${on ? ' on' : ''}" style="left:${left}px;top:${top}px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>`
}
const hexRing = [hxg(234, 45), hxg(273, 67.5, true), hxg(312, 90), hxg(273, 112.5)].join('\n          ')

function placedCounter(img, left, top, badge) {
  return `          <div class="stk" style="left:${left}px;top:${top}px">
            <div class="c2"></div>
            <img class="c" src="${IMG}${img}" alt="" />
            <div class="badge">${badge}</div>
          </div>`
}
/* 算子 34×34 落在六边形里：格 left/top + (9, 5.5) */
function onHex(img, hexLeft, hexTop, badge) {
  return placedCounter(img, hexLeft + 9, hexTop + 5.5, badge)
}

/* p77 选中待落 */
const p77 = phone('p77', {
  seg: ['战斗单位 <i>8</i>', 'SP 与运输点 <i>3</i>', '飞机 <i>4</i>'],
  segOn: 0,
  hint: '先在栏里点一枚，地图上虚线格即落点；落下后该行转灰。',
  rows:
    row('轴-12军HQ.png', '12 军 HQ', '剩 2', 'sel') +
    row('轴-106步兵师.png', '106 步兵师', '剩 1') +
    rowBack('轴-129步兵师.png', '129 步兵师', '1 / 1') +
    row('轴-184装甲营.png', '184 装甲营', '剩 1') +
    row('轴-29摩步侦察营.png', '29 摩步侦察营', '剩 1') +
    rowBack('轴-15步兵师.png', '15 步兵师', '1 / 1'),
  foot: `<div class="bbtn bbtn--g">自动放置</div><div class="bbtn bbtn--p">确认</div>`,
  extra: onHex('轴-129步兵师.png', 273, 67.5, 1) + '\n          ' + hexRing,
  pend: '6 项',
  tray: `<div class="tray">
            <div class="unit sel"><span class="dot"></span><img class="uimg" src="${IMG}轴-12军HQ.png" alt="" /></div>
            <div class="unit"><span class="dot"></span><img class="uimg" src="${IMG}轴-106步兵师.png" alt="" /></div>
            <div class="unit gray"><span class="dot"></span><img class="uimg" src="${IMG}轴-129步兵师.png" alt="" /></div>
            <div class="unit red"><span class="dot"></span><img class="uimg" src="${IMG}轴-184装甲营.png" alt="" /></div>
          </div>`,
})

/* p78 落完一枚、行转灰、点灰回栏 */
const p78 = phone('p78', {
  seg: ['战斗单位 <i>5</i>', 'SP 与运输点 <i>3</i>', '飞机 <i>4</i>'],
  segOn: 0,
  hint: '灰行＝这一型已落满，点它把最后落下的那枚收回栏里。',
  rows:
    row('轴-106步兵师.png', '106 步兵师', '剩 1', 'sel') +
    rowBack('轴-12军HQ.png', '12 军 HQ', '2 / 2') +
    row('轴-129步兵师.png', '129 步兵师', '剩 1') +
    row('轴-184装甲营.png', '184 装甲营', '剩 1') +
    row('轴-29摩步侦察营.png', '29 摩步侦察营', '剩 1') +
    rowBack('轴-15步兵师.png', '15 步兵师', '1 / 1'),
  foot: `<div class="bbtn bbtn--g">自动放置</div><div class="bbtn bbtn--p">确认</div>`,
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

/* p79 右键初设模式 */
const p79 = phone('p79', {
  seg: ['战斗单位 <i>8</i>', 'SP 与运输点 <i>3</i>', '飞机 <i>4</i>'],
  segOn: 0,
  hint: '右键只开「初设模式」一件事；可选项由本剧本的 IV-B 约束给。',
  rows:
    row('轴-12军HQ.png', '12 军 HQ', '剩 2', 'sel') +
    row('轴-106步兵师.png', '106 步兵师', '剩 1') +
    row('轴-129步兵师.png', '129 步兵师', '剩 1') +
    row('轴-184装甲营.png', '184 装甲营', '剩 1') +
    row('轴-29摩步侦察营.png', '29 摩步侦察营', '剩 1') +
    rowBack('轴-15步兵师.png', '15 步兵师', '1 / 1'),
  foot: `<div class="bbtn bbtn--g">自动放置</div><div class="bbtn bbtn--p">确认</div>`,
  extra: onHex('轴-106步兵师.png', 273, 67.5, 1) + `
          <div class="cmenu" style="left:300px;top:96px">
            <div class="cmenu__hd"><span>106 步兵师</span><i>IV-B</i></div>
            <div class="cmenu__it on"><span>战斗</span><i>当前</i></div>
            <div class="cmenu__it"><span>移动</span><i>IV-B</i></div>
            <div class="cmenu__it"><span>预备</span><i>IV-B</i></div>
            <div class="cmenu__nt">只列本剧本允许的模式；不可设的整项不出现。</div>
          </div>`,
  pend: '6 项',
  tray: `<div class="tray">
            <div class="unit"><span class="dot"></span><img class="uimg" src="${IMG}轴-106步兵师.png" alt="" /></div>
            <div class="unit"><span class="dot"></span><img class="uimg" src="${IMG}轴-184装甲营.png" alt="" /></div>
          </div>`,
})

/* p80 落满 */
const p80 = phone('p80', {
  seg: ['战斗单位 <i>0</i>', 'SP 与运输点 <i>0</i>', '飞机 <i>0</i>'],
  segOn: 0,
  hint: '四段归零；回栏仍可撤回，点完成初设才锁。',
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
      <p class="cap"><b>p77 · 初设 · 选中待落（左框已去掉，初设栏＝右侧 320）</b>
        左上那扇「初设」卡整扇删掉，报数与单位都并进右侧面板：顶部三段计数、中间一列待落单位、底行两枚动作 <b>自动放置</b>（次）+ <b>确认</b>（主）。栏里点中一枚（左侧贴一道亮边），地图上铺出虚线候选格，点哪格落哪格。</p>
${p77}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p78 · 初设 · 已落转灰、点灰回栏</b>
        某一型落满后，那一行整行转灰（算子去色 + 计数 <b>2 / 2</b>），行尾给一个 <b>回栏</b> 文字链，点它把最后落下的那枚收回待落。**不是**在算子上右键撤，也不是再摆一枚灰按钮。</p>
${p78}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p79 · 初设 · 右键初设模式（IV-B）</b>
        初设期右键只开一件事：<b>初设模式</b>。可选项取剧本的 IV-B 约束，只列此刻真能设的（战斗 / 移动 / 预备 / 战略），不可设的整项不出现；窗里每项右侧带条款小签，当前模式贴左亮边。</p>
${p79}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p80 · 初设 · 落满（底行只剩完成初设）</b>
        三段计数全 0、每行带 <b>回栏</b> 可撤回，底行 <b>自动放置</b> 与 <b>确认</b> 一起让位，只留一枚整宽 <b>完成初设</b>——全程序唯一开局出口，按下即锁。</p>
${p80}
    </div>
`

fs.writeFileSync(DIR + '/mockup-v20.html', src.replace('</body>', frames + '</body>'), 'utf8')
console.log('ok')
