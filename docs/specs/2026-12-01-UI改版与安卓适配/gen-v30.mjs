import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
let src = fs.readFileSync(DIR + '/mockup-v29.html', 'utf8')

const baseAt = src.indexOf('<div class="phone" id="p56">')
const barAt = src.indexOf('<div class="bar">', baseAt)
const mapAt = src.indexOf('<div class="map"', barAt)
const barHTML = src.slice(barAt, mapAt).trim()

const css = `<style>
  /* 空军任务窗：320 窄壳，窗头下一条步短签 */
  .astep { display: flex; height: 22px; border-bottom: 1px solid #1c2019; flex: 0 0 auto; }
  .astep span { flex: 1 1 0; display: grid; place-items: center; font-size: 8.5px;
    letter-spacing: .04em; color: #7f8880; border-right: 1px solid #1c2019; }
  .astep span:last-child { border-right: none; }
  .astep span.on { color: #f2f6f3; background: #23281f; box-shadow: inset 0 -2px 0 #c6d0cb; }
  .astep--5 span { font-size: 9px; }

  .win__b { padding: 7px 9px 8px; display: flex; flex-direction: column; gap: 7px;
    overflow: hidden auto; flex: 1 1 auto; }
  .kv { display: flex; align-items: center; gap: 6px; font-size: 10px; color: #b3bab4;
    min-height: 15px; }
  .kv b { color: #e7ece7; font-weight: 600; }
  .kv .r { margin-left: auto; font: 600 10px/1 var(--mono); color: #c6d0cb; }
  .grp { display: flex; align-items: center; gap: 5px; height: 15px; }
  .grp .hx { font: 600 10px/1 var(--mono); color: #e7ece7; }
  .grp .tg { font-size: 8.5px; color: #9dc0e2; border: 1px solid #2a3a46;
    background: rgba(157, 192, 226, .12); padding: 0 4px; line-height: 13px; }
  .grp .tg--w { color: #e0c59a; border-color: #4a3f2a; background: rgba(224, 197, 154, .12); }
  .rowac { display: flex; flex-wrap: wrap; gap: 4px; }
  .rowac .ac { position: relative; }
  .ac__d { position: absolute; right: 1px; bottom: 1px; padding: 1px 2px;
    background: rgba(11, 12, 11, .78); color: #e7ece7; font: 700 8px/1 var(--mono); }
  .ac__s { position: absolute; left: 1px; top: 1px; padding: 0 2px; line-height: 10px;
    font: 700 7.5px/1 var(--mono); color: #a8d1a4; }

  .st { display: flex; align-items: center; gap: 6px; min-height: 22px; font-size: 10px;
    color: #b3bab4; }
  .st .lb { flex: 1 1 auto; }
  .st .step { display: flex; align-items: center; border: 1px solid #3a413a; }
  .st .step span { width: 22px; height: 18px; display: grid; place-items: center;
    font: 700 10px/1 var(--mono); color: #e7ece7; background: #12140f; }
  .st .step .b { width: 18px; color: #7f8880; }
  .st .step .b.p { border-left: 1px solid #3a413a; }
  .st .step .b.m { border-right: 1px solid #3a413a; }
  .chk { display: flex; align-items: flex-start; gap: 6px; font-size: 9.5px; color: #b3bab4;
    line-height: 1.4; }
  .chk .box { flex: 0 0 auto; width: 11px; height: 11px; margin-top: 1px;
    border: 1px solid #6f776f; background: #12140f; }
  .chk .box.on { border-color: #c6d0cb; background: #23281f; }
  .chk .box.on::after { content: ''; display: block; width: 5px; height: 5px;
    margin: 2px auto 0; background: #f2f6f3; }

  .pick { display: flex; align-items: center; gap: 7px; min-height: 36px; }
  .pick .c { position: relative; width: 34px; height: 34px; border: 2px solid transparent;
    flex: 0 0 auto; }
  .pick .c img { width: 100%; height: 100%; object-fit: contain; }
  .pick .c.on { border-color: #f2f6f3; }
  .pick .nm { font-size: 10px; color: #e7ece7; }
  .pick .ok { margin-left: auto; font-size: 8.5px; color: #a8d1a4; border: 1px solid #33422f;
    background: rgba(168, 209, 164, .12); padding: 0 4px; line-height: 13px; }
  .pick--off img { filter: grayscale(1) brightness(.5); opacity: .55; }
  .pick--off .nm { color: #7f8880; }
  .pick .rg { margin-left: auto; width: 11px; height: 11px; border: 1px solid #6f776f;
    background: #12140f; }

  .foot__ro { display: flex; align-items: center; height: 46px; padding: 0 9px;
    font-size: 10px; color: #7f8880; }
</style>
`

function win(id, o) {
  const {
    head,
    tag,
    step,
    steplabels = ['宣布', '移动', '空战', '拦截', '防空', '结算', '返航'],
    body,
    foot,
    extra = '',
    acts = '',
    side = '苏联',
    date = '1941.7.12',
    turn = '3/19',
    phase = '空中阶段',
  } = o
  const rail =
    `          <div class="astep${steplabels.length === 5 ? ' astep--5' : ''}">` +
    steplabels.map((t, i) => `<span class="${i === step ? 'on' : ''}">${t}</span>`).join('') +
    `</div>\n`
  return `      <div class="phone" id="${id}">
        ${barHTML}

        <div class="map">
          <div class="grid"></div>
${extra}

        </div>

        <div class="setbox">
          <div class="setbox__hd"><span>${head}</span><i>${tag}</i></div>
${rail}          <div class="win__b">
${body}          </div>
${acts ? `          <div class="setb__acts">\n${acts}          </div>\n` : ''}${foot ? `          <div class="setb__foot">${foot}</div>\n` : ''}        </div>
        <div class="foot">
          <span class="num">${date}</span>
          <span>回合 <b class="num">${turn}</b></span>
          <span>正常飞行</span>
          <i class="fd"></i>
          <span>决策方 <b>${side}</b></span>
          <span>${phase}</span>
          <i class="fd"></i>
          <span class="vp num">控制 轴 9 · 苏 2</span>
        </div>
      </div>`
}

const grp = (hx, level, warn) =>
  `            <div class="grp"><span class="hx">${hx}</span><span class="tg${warn ? ' tg--w' : ''}">${level}</span></div>\n`

const acd = (img, o = {}) =>
  `              <div class="ac ${o.on ? 'on' : ''} ${o.off ? 'off' : ''}"><img src="样稿素材/${img}" alt="" />` +
  (o.d ? `<span class="ac__d">${o.d}</span>` : '') +
  (o.s ? `<span class="ac__s">${o.s}</span>` : '') +
  `</div>`

const row = (cards) =>
  `              <div class="rowac">\n${cards
    .map((c) => `                ${acd(c.img, c)}`)
    .join('\n')}\n              </div>\n`

const pick = (label, ok, on, img) =>
  `            <div class="pick"><span class="c${on ? ' on' : ''}"><img src="样稿素材/${img}" alt="" /></span><span class="nm">${label}</span>${
    ok ? `<span class="ok">${ok}</span>` : '<span class="rg"></span>'
  }</div>\n`

const stepRow = (label, n) =>
  `            <div class="st"><span class="lb">${label}</span><span class="step"><span class="b m">－</span><span class="n">${n}</span><span class="b p">＋</span></span></div>\n`

/* ---------- p118 宣布（空军轰炸 14.7b）：按基地分组选参战机 ---------- */
const p118 = win('p118', {
  head: '空军任务',
  tag: '14.7b · 1/7',
  step: 0,
  body:
    `            <div class="kv"><b>任务</b>空军轰炸（14.7b）<span class="r">参战 2 / 4</span></div>\n` +
    grp('27.14', '3 级') +
    row([
      { img: '苏-IL2-F.png', on: true, d: '2/8' },
      { img: '苏-IL2-F.png', on: true, d: '2/8' },
      { img: '苏-Su2-F.png', off: true, d: '6/10' },
      { img: '苏-Pe2-F.png', off: true, d: '9/14' },
    ]) +
    grp('36.13', '简易机场', true) +
    row([
      { img: '苏-I16-F.png', d: '4/7', s: '≤10' },
      { img: '苏-MiG3-F.png', d: '5/9', s: '≤10' },
    ]),
  acts: `            <div class="axt"><span>参战 2 架</span><span class="ct">航程内 4 架可点</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">取消本次任务</div><div class="bbtn bbtn--p">发起任务</div>`,
  extra:
    '<svg class="hxg" style="left:273px;top:90px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>',
})

/* ---------- p119 附带轰炸 14.7b：五步链 ---------- */
const p119 = win('p119', {
  head: '附带轰炸',
  tag: '14.7b · 2/5',
  step: 1,
  steplabels: ['宣布', '付货', '横移', '掷骰', '确认'],
  body:
    `            <div class="kv"><b>轰炸格</b>27.14<span class="r">2 架</span></div>\n` +
    `            <div class="kv"><b>初始列</b>3<span class="r">横移 0</span></div>\n` +
    `            <div class="kv"><b>按初始列付补给</b>1 SP / 列<span class="r">补给 6 → 3</span></div>\n` +
    `            <div class="kv"><b>同格防空</b>2<span class="r">14.4</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">放弃本次轰炸</div><div class="bbtn bbtn--p">按初始列付补给</div>`,
  extra:
    '<svg class="hxg" style="left:273px;top:90px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>',
})

/* ---------- p120 空运 14.9：装载 SP、超限卸载、单位货物 ---------- */
const p120 = win('p120', {
  head: '空军任务',
  tag: '14.9 · 1/7',
  step: 0,
  body:
    `            <div class="kv"><b>任务</b>空运（14.9）<span class="r">运力 3 T</span></div>\n` +
    stepRow('装载 SP（T）', 3) +
    `            <div class="chk"><span class="box on"></span><span>超限卸载时，本次运输机全部留在目的地并转非激活（14.9f）</span></div>\n` +
    `            <div class="kv"><b>单位货物</b>2 件<span class="r">装载格 27.14</span></div>\n` +
    pick('109 步兵师', '已选', true, '苏-109步兵师.png') +
    pick('20 军 HQ', '已选', true, '苏-20军HQ.png') +
    `<div class="pick pick--off"><span class="c"><img src="样稿素材/苏-26坦克步兵师.png" alt="" /></span><span class="nm">26 坦克步兵师</span><span class="rg"></span></div>\n`,
  acts:
    `            <div class="axt"><span>本次货物</span><span>3 T SP ＋ 2 单位</span><span class="ct">卸 36.13</span></div>\n` +
    `            <div class="axt"><span class="chip">恢复自动卸载</span><span class="chip">本次全部退运</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">取消本次任务</div><div class="bbtn bbtn--p">发起任务</div>`,
})

/* ---------- p121 空投 14.10：计划 / 执行回合步进 ---------- */
const p121 = win('p121', {
  head: '空军任务',
  tag: '14.10 · 1/7',
  step: 0,
  body:
    `            <div class="kv"><b>任务</b>空投（14.10）<span class="r">运力 3 T</span></div>\n` +
    stepRow('装载 SP（T）', 2) +
    stepRow('计划回合', 5) +
    stepRow('执行回合', 7) +
    `            <div class="kv"><b>14.10b</b>计划回合须比执行回合早 ≥2<span class="r">5 / 7</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">取消本次任务</div><div class="bbtn bbtn--p">发起任务</div>`,
})

/* ---------- p122 拦截 14.5：非拦截方只读 ---------- */
const p122 = win('p122', {
  head: '拦截',
  tag: '14.5 · 4/7',
  step: 3,
  body:
    `            <div class="kv"><b>应答方</b>苏军<span class="r">由对手操作</span></div>\n` +
    `            <div class="kv"><b>迎战机</b>由苏军点名<span class="r">第 1 轮</span></div>\n` +
    `            <div class="kv"><b>本次任务</b>空军轰炸（14.7b）<span class="r">2 架</span></div>\n`,
  foot: `<div class="foot__ro">等待苏军应答（14.5）</div>`,
})

/* ---------- p123 拦截 14.5：拦截方点名迎战机 ---------- */
const p123 = win('p123', {
  head: '拦截',
  tag: '14.5 · 4/7',
  step: 3,
  body:
    `            <div class="kv"><b>迎战机由你点名</b>第 1 轮<span class="r">3 架在场</span></div>\n` +
    row([
      { img: '苏-I16-F.png', on: true, d: '4/7' },
      { img: '苏-MiG3-F.png', d: '5/9' },
      { img: '苏-Yak4-F.png', d: '6/11' },
    ]) +
    `            <div class="kv"><b>对面</b>IL.2 × 2<span class="r">空战 14.5</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">记录拦截应答并继续</div><div class="bbtn bbtn--p">结算拦截空战</div>`,
  extra:
    '<svg class="hxg" style="left:273px;top:90px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>',
})

/* ---------- p124 返航 14.1c：三选一 ---------- */
const p124 = win('p124', {
  head: '返航',
  tag: '14.1c · 7/7',
  step: 6,
  body:
    `            <div class="kv"><b>返航</b>回距离内的本方空军基地<span class="r">2 架</span></div>\n` +
    pick('返回出发基地 27.14', '已选', true, '苏-IL2-B.png') +
    pick('移入图外空军基地', '', false, '苏-IL2-B.png') +
    pick('其他基地 36.13', '', false, '苏-IL2-B.png') +
    `            <div class="kv"><b>返航后</b>常规任务一律转非激活<span class="r">14.1c</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">返航</div>`,
})

const frames =
  css +
  `    <div class="wrap">
      <p class="cap"><b>p118 · 宣布（空军轰炸 14.7b，1/7）</b>
        任务类型不在窗里选（由目标右键定），窗内只读一行；下面是<b>按基地分组</b>的参战机——组头写格号与级别（「简易机场」用暖色 tag），飞机卡右下角写「到任务格 / 航程」，≤10 格的挂「≤10」。超航程的卡压暗、点不动。</p>
${p118}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p119 · 附带轰炸（14.7b）五步链</b>
        这里换成五段短签：宣布 / 付货 / 横移 / 掷骰 / 确认。第 2 步要真金白银地付补给，所以窗内先报「初始列」「1 SP / 列」「补给 6 → 3」，按下主按钮才扣；退路单独一枚「放弃本次轰炸」。</p>
${p119}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p120 · 空运（14.9，1/7）</b>
        「装载 SP（T）」用步进器不手输；「超限卸载」是一个勾；单位货物按名单点选，选中的贴白框＋「已选」。动作带只报货：「3 T SP ＋ 2 单位」，右缘写卸在哪格。</p>
${p120}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p121 · 空投（14.10，1/7）</b>
        比空运多两个回合步进器：「计划回合 5」/「执行回合 7」，下面一行只读「14.10b 计划须比执行早 ≥2」，不摆勾也不摆解释句；越界由引擎拒并走底行报错位。</p>
${p121}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p122 · 拦截（14.5，4/7）· 非拦截方</b>
        自己不拦截时不摆勾、不摆按钮：三行只读（应答方苏军、迎战机由苏军点名、本次任务 2 架），底行一行「等待苏军应答」。PvE 下这一幕就是等 AI。</p>
${p122}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p123 · 拦截（14.5，4/7）· 拦截方</b>
        拦截方点名迎战机：一行「迎战机由你点名」＋三张 34dp 卡，选中的贴白框；底行「记录拦截应答并继续」（次）与「结算拦截空战」（主）。</p>
${p123}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p124 · 返航（14.1c，7/7）</b>
        三选一先点选、出「已选」，选完底行才出「返航」一枚；回出发基地摆第一位，图外空军基地与其他基地次之。</p>
${p124}
    </div>
`

fs.writeFileSync(DIR + '/mockup-v30.html', src.replace('</body>', frames + '</body>'), 'utf8')
console.log('ok')
