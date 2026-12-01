import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const src = fs.readFileSync(DIR + '/mockup-v17.html', 'utf8')

/* 取 p56（初设棋桌）整帧作模板 */
function blockOf(html, id) {
  const start = html.indexOf(`<div class="phone" id="${id}">`)
  if (start < 0) throw new Error('missing ' + id)
  let i = start
  let depth = 0
  const re = /<\/?div\b/g
  let m
  while ((m = re.exec(html.slice(i))) !== null) {
    const tag = m[0]
    if (tag === '<div') depth++
    else depth--
    if (depth === 0) {
      const end = i + m.index + '</div>'.length
      return { start, end, text: html.slice(start, end) }
    }
  }
  throw new Error('unclosed ' + id)
}

const p56 = blockOf(src, 'p56')

const css = `<style>
  .dq { width: 240px; }
  .dq__act { display: flex; align-items: center; gap: 6px; padding: 6px 8px;
    border-top: 1px solid #2a2f2a; }
  .dq__pend { margin-right: auto; font-size: 9px; color: #7f8880;
    font-variant-numeric: tabular-nums; }
  .dq__bpri { display: flex; align-items: center; height: 21px; padding: 0 8px; font-size: 10px;
    border: 1px solid #c6d0cb; background: rgba(198, 208, 203, 0.10); color: #f2f6f3; }
  .dq__bsec { display: flex; align-items: center; height: 21px; padding: 0 7px; font-size: 10px;
    border: 1px solid #2a2f2a; color: #b3bab4; }
  .dq__ghost { font-size: 9.5px; color: #7f8880; text-decoration: underline; }
  .dq__sel { display: flex; align-items: center; gap: 6px; height: 22px; padding: 0 8px;
    border-top: 1px solid #1c2019; font-size: 9.5px; }
  .dq__sel b { font-weight: 400; color: #e7ece7; }
  .dq__sel i { font-style: normal; color: #7f8880; font-variant-numeric: tabular-nums; }
  .dq__rowact { display: flex; align-items: center; gap: 6px; padding: 5px 8px;
    border-top: 1px solid #1c2019; }
  .dq__hint { margin-right: auto; font-size: 9px; color: #7f8880;
    font-variant-numeric: tabular-nums; }
  .dq__bseg { display: flex; align-items: center; height: 20px; padding: 0 8px; font-size: 10px;
    border: 1px solid #6f776f; color: #e7ece7; }
  .dq__grp { display: flex; align-items: baseline; gap: 6px; height: 22px; padding: 0 8px;
    border-top: 1px solid #2a2f2a; font-size: 9px; color: #7f8880; }
  .dq__omit { display: flex; align-items: center; gap: 5px; padding: 4px 8px; font-size: 9.5px;
    color: #b3bab4; }
  .dq__box { display: grid; place-items: center; width: 13px; height: 13px;
    border: 1px solid #c6d0cb; font-size: 12px; line-height: 1; color: #a8d1a4; }
  .dq__chip { width: 26px; height: 26px; display: block; }
</style>
`

function rows(fixed, ground, sp, air) {
  const mark = fixed === '✓' ? '✓' : `${fixed} 枚`
  return (
    `          <div class="dq__r"><span>固定项 · 自动</span><b>${mark}</b></div>\n` +
    `          <div class="dq__r"><span>地面单位与基地</span><b>${ground}</b></div>\n` +
    `          <div class="dq__r"><span>SP 与运输点</span><b>${sp}</b></div>\n` +
    `          <div class="dq__r"><span>飞机</span><b>${air}</b></div>\n`
  )
}

const hd =
  `          <div class="dq__hd"><span>初设</span><i>IV · 专规</i></div>\n`

const dqOpen = '          <div class="dq">\n'
const dqClose = '          </div>\n\n'

/* ── 帧内容 ── */
const bodies = {
  p72:
    hd +
    rows(41, 8, 3, 4) +
    `          <div class="dq__act"><span class="dq__pend">6 待处理</span>` +
    `<span class="dq__bsec">自动放置</span><span class="dq__bpri">确认</span></div>\n` +
    `          <div class="dq__sel"><b>12 军 HQ</b><i>剩 2</i>` +
    `<span class="dq__ghost">取消选格</span></div>\n`,

  p73:
    hd +
    rows(41, 5, 0, 4) +
    `          <div class="dq__rowact"><span class="dq__hint">27.14（3 SP）</span>` +
    `<span class="dq__bseg">Guderian</span><span class="dq__bseg">Hoth</span></div>\n` +
    `          <div class="dq__act"><span class="dq__pend">4 待处理</span>` +
    `<span class="dq__bsec">自动放置</span><span class="dq__bpri">确认</span></div>\n`,

  p74:
    hd +
    rows(41, 0, 1, 3) +
    `          <div class="dq__rowact"><span class="dq__hint">飞机段</span>` +
    `<span class="dq__bpri">入盒</span><span class="dq__ghost">取消选格</span></div>\n` +
    `          <div class="dq__sel"><img class="dq__chip" src="样稿素材/苏-IL2.png" alt="">` +
    `<b>IL.2</b><i>剩 2</i></div>\n` +
    `          <div class="dq__act"><span class="dq__pend">3 待处理</span>` +
    `<span class="dq__bsec">自动放置</span></div>\n`,

  p75:
    hd +
    rows(41, 2, 0, 0) +
    `          <div class="dq__grp"><span>可自主放弃项</span><b>2</b></div>\n` +
    `          <div class="dq__omit"><span class="dq__box">✓</span>放弃以上未布设单位</div>\n` +
    `          <div class="dq__f"><div class="go">确认放弃并开局</div></div>\n`,

  p76:
    hd +
    rows('✓', 0, 0, 0) +
    `          <div class="dq__f"><div class="go">完成初设</div></div>\n`,
}

function frame(id, body, opts) {
  const o = opts || {}
  let text = p56.text.replace('id="p56"', `id="${id}"`)
  text = text.replace('id="p56"', `id="${id}"`)
  // 换掉 dq 卡
  const dqStart = text.indexOf('<div class="dq">')
  const trayAt = text.indexOf('<div class="tray">')
  text = text.slice(0, dqStart) + dqOpen + body + dqClose + text.slice(trayAt)
  // 右栏计数
  text = text.replace('地面与基地 0', '地面与基地 ' + o.ground)
  text = text.replace('SP 与运输点 0', 'SP 与运输点 ' + o.sp)
  text = text.replace('飞机 0', '飞机 ' + o.air)
  text = text.replace('待落位 <b>0</b> 项', '待落位 <b>' + o.pend + '</b> 项')
  // 地图上那一堆：换成当前被选中的那枚
  if (o.stack) {
    text = text.replace(
      '<img class="c" src="样稿素材/轴-106步兵师.png"',
      `<img class="c" src="样稿素材/${o.stack}.png"`,
    )
    text = text.replace('<div class="badge">4</div>', `<div class="badge">${o.badge}</div>`)
  }
  // 底行
  text = text.replace('<span>初设</span>', '<span>初设</span>')
  text = text.replace('待落位 0 项', '待落位 ' + o.pend + ' 项')
  if (o.soviet) {
    text = text.replace('决策方 <b>轴心</b>', '决策方 <b>苏联</b>')
    text = text.replace(/样稿素材\/轴-106步兵师\.png/g, '样稿素材/苏-103摩托化师.png')
    text = text.replace(/样稿素材\/轴-129步兵师\.png/g, '样稿素材/苏-109步兵师.png')
    text = text.replace(/样稿素材\/轴-184装甲营\.png/g, '样稿素材/苏-26坦克步兵师.png')
    text = text.replace(/样稿素材\/轴-12军HQ\.png/g, '样稿素材/苏-20军HQ.png')
    text = text.replace(/样稿素材\/轴-SSR-德意志团\.png/g, '样稿素材/苏-145步兵师.png')
    text = text.replace(/样稿素材\/轴-29摩步侦察营\.png/g, '样稿素材/苏-炮兵旅.png')
  }
  return text
}

const f72 = frame('p72', bodies.p72, {
  ground: 8, sp: 3, air: 4, pend: 6, stack: '轴-12军HQ', badge: 2,
})
const f73 = frame('p73', bodies.p73, {
  ground: 5, sp: 0, air: 4, pend: 4, stack: '轴-12军HQ', badge: 2,
})
const f74 = frame('p74', bodies.p74, {
  ground: 0, sp: 1, air: 2, pend: 3, soviet: true, stack: '苏-20军HQ', badge: 2,
})
const f75 = frame('p75', bodies.p75, {
  ground: 2, sp: 0, air: 0, pend: 2, stack: '轴-129步兵师', badge: 3,
})
const f76 = frame('p76', bodies.p76, {
  ground: 0, sp: 0, air: 0, pend: 0, stack: '轴-106步兵师', badge: 4,
})

const frames =
  css +
  `    <div class="wrap">
      <p class="cap"><b>p72 · 初设 · 地面段进行中</b>
        队列卡四行报数，动作行只有 <b>确认</b>（分方换手，主）+ <b>自动放置</b>（次）+ 一行只读 <b>6 待处理</b>；下面一行是被选中的那一枚（<b>12 军 HQ · 剩 2</b>）与文字链 <b>取消选格</b>。<b>完成初设</b>这一枚此刻整项不出现——落满才给。</p>
${f72}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p73 · 初设 · 3.4b SP 归属</b>
        刚落下的德军 SP 进一行二选一：<b>27.14（3 SP）</b> + <b>Guderian</b> / <b>Hoth</b>，两枚同权重、互斥；没选完之前分方 <b>确认</b> 不出现（` + '`currentSideSetupBlocker`' + ` 未清）。</p>
${f73}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p74 · 初设 · 飞机落位（苏方）</b>
        飞机段只有两枚：<b>入盒</b>（主）+ <b>取消选格</b>（文字链），落位本身在地图上点基地格；选中那枚算子写在下面一行（<b>IL.2 · 剩 2</b>）。修基地、转移这类动作不在这张卡上。</p>
${f74}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p75 · 初设 · 落不完（两段式）</b>
        可自主放弃项收成一行计数 + 一个勾 <b>放弃以上未布设单位</b>；勾上之后才出主按钮 <b>确认放弃并开局</b>。没勾时按钮不存在，不做灰态。</p>
${f75}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p76 · 初设 · 落满（唯一开局入口）</b>
        四行全 0，固定项打勾，卡底只留一枚 <b>完成初设</b>——全程序唯一开局出口；右栏「初设与开局」仍是零按钮，只报数。</p>
${f76}
    </div>
`

const out = src.slice(0, p56.start) + src.slice(p56.start) // no-op guard
fs.writeFileSync(DIR + '/mockup-v19.html', src.replace('</body>', frames + '</body>'), 'utf8')
console.log('written', out.length)
