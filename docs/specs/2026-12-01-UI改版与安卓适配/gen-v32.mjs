import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
let src = fs.readFileSync(DIR + '/mockup-v31.html', 'utf8')

// v32 口径：增援窗一律取 v25 那一版（头「增援阶段｜当日援军」整片阵列），
// 初设窗一律取 v31 那一版（p110–p116）。中间几代只在旧文件里留档，master 里删掉。
const DROP = []
for (let n = 86; n <= 109; n++) DROP.push('p' + n)
DROP.push('p30', 'p125', 'p126')
for (let n = 118; n <= 124; n++) DROP.push('p' + n)
function dropFrame(s, id) {
  const at = s.indexOf('id="' + id + '"')
  if (at < 0) return s
  const st = s.lastIndexOf('<div class="wrap">', at)
  if (st < 0) return s
  const nx = s.indexOf('<div class="wrap">', at)
  const limit = s.indexOf('</body>', at)
  const end = nx < 0 ? (limit < 0 ? s.length : limit) : nx
  // 各代把新样式写在帧块里，删帧时必须把 <style> 留下
  const kept = (s.slice(st, end).match(/<style>[\s\S]*?<\/style>/g) || []).join('\n')
  return s.slice(0, st) + kept + s.slice(end)
}
for (const id of DROP) src = dropFrame(src, id)

const baseAt = src.indexOf('<div class="phone" id="p56">')
const barAt = src.indexOf('<div class="bar">', baseAt)
const mapAt = src.indexOf('<div class="map"', barAt)
const barHTML = src.slice(barAt, mapAt).trim()

const css = `<style>
  /* 右键菜单：任务在菜单里就定死，窗里只读回显 */
  .ctx { position: absolute; width: 186px; background: #151815; border: 1px solid #3a413a;
    box-shadow: 0 8px 18px rgba(0,0,0,.55); z-index: 5; }
  .ctx__h { height: 18px; display: flex; align-items: center; padding: 0 7px; font-size: 9px;
    color: #7f8880; border-bottom: 1px solid #1c2019; letter-spacing: .06em; }
  .ctx__g { padding: 3px 0 4px; border-bottom: 1px solid #1c2019; }
  .ctx__g:last-child { border-bottom: none; }
  .ctx__t { display: flex; align-items: center; height: 13px; padding: 0 7px; font-size: 8.5px;
    color: #7f8880; letter-spacing: .06em; }
  .ctx__i { display: flex; align-items: center; height: 22px; padding: 0 8px; font-size: 10.5px;
    color: #e7ece7; }
  .ctx__i em { margin-left: auto; font: 400 8.5px/1 var(--mono); color: #6f776f; }
  .ctx__i.on { background: #23281f; box-shadow: inset 2px 0 0 #c6d0cb; }
  .ctx__i.off { color: #6f776f; }
  .ctx__i.off em { color: #4d544d; }
  /* 航程读数改成算子底边一条暗胶条：三位数（183 / 106 / 62）也读得清 */
  .ac__d { position: absolute; left: 1px; right: 1px; bottom: 1px; height: 11px;
    display: flex; align-items: center; justify-content: flex-end; padding: 0 2px;
    background: rgba(11,12,11,.82); color: #c6d0cb; font: 400 8px/1 var(--mono);
    letter-spacing: .02em; }
</style>
`

function win(id, o) {
  const {
    head,
    tag,
    step,
    steplabels,
    body,
    foot,
    extra = '',
    acts = '',
    side = '轴心',
    date = '1941.7.19',
    turn = '4/19',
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

const acd = (img, o = {}) =>
  `              <div class="ac ${o.on ? 'on' : ''} ${o.off ? 'off' : ''}"><img src="样稿素材/${img}" alt="" />` +
  (o.d ? `<span class="ac__d">${o.d}</span>` : '') +
  (o.s ? `<span class="ac__s">${o.s}</span>` : '') +
  `</div>`

const row = (cards) =>
  `              <div class="rowac">\n${cards
    .map((c) => `                ${acd(c.img, c)}`)
    .join('\n')}\n              </div>\n`

const grp = (hx, level, warn) =>
  `            <div class="grp"><span class="hx">${hx}</span><span class="tg${warn ? ' tg--w' : ''}">${level}</span></div>\n`

const pick = (label, ok, on, img) =>
  `            <div class="pick"><span class="c${on ? ' on' : ''}"><img src="样稿素材/${img}" alt="" /></span><span class="nm">${label}</span>${
    ok ? `<span class="ok">${ok}</span>` : '<span class="rg"></span>'
  }</div>\n`

const stepRow = (label, n, r) =>
  `            <div class="st"><span class="lb">${label}</span><span class="step"><span class="b m">－</span><span class="n">${n}</span><span class="b p">＋</span></span>${
    r ? `<span class="r">${r}</span>` : ''
  }</div>\n`

const chk = (on, text) =>
  `            <div class="chk"><span class="box${on ? ' on' : ''}"></span><span>${text}</span></div>\n`

const hxg = (left, top) =>
  '<svg class="hxg" style="left:' +
    left +
    'px;top:' +
    top +
    'px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>'

/* ---------- p127 右键菜单：任务类型在菜单里就定了 ---------- */
const menu =
  `          <div class="ctx" style="left:352px;top:96px">
            <div class="ctx__h">19.28 · 苏军空军基地</div>
            <div class="ctx__g">
              <div class="ctx__t">射击</div>
              <div class="ctx__i">炮击<em>10.1</em></div>
              <div class="ctx__i">轰炸<em>10.2</em></div>
              <div class="ctx__i on">低空扫射<em>14.7d</em></div>
            </div>
            <div class="ctx__g">
              <div class="ctx__t">空军任务</div>
              <div class="ctx__i">战机扫荡<em>14.6</em></div>
              <div class="ctx__i">破交<em>14.8c</em></div>
            </div>
          </div>`

const p127 = `      <div class="phone" id="p127">
        ${barHTML}

        <div class="map">
          <div class="grid"></div>
          <div class="stk" style="left:300px;top:104px"><div class="c2"></div><img class="c" src="样稿素材/苏-I16-F.png" alt="" /></div>
          <div class="stk" style="left:347px;top:126px"><div class="c2"></div><img class="c" src="样稿素材/苏-MiG3-F.png" alt="" /></div>
${menu}
        </div>
        <div class="foot">
          <span class="num">1941.7.19</span>
          <span>回合 <b class="num">4/19</b></span>
          <span>正常飞行</span>
          <i class="fd"></i>
          <span>决策方 <b>轴心</b></span>
          <span>空中阶段</span>
          <i class="fd"></i>
          <span class="vp num">控制 轴 9 · 苏 2</span>
        </div>
      </div>`

/* ---------- p128 空军轰炸 14.7b：选机 → 横移 → 掷骰 → 确认（不吃补给） ---------- */
const p128 = win('p128', {
  head: '空军轰炸',
  tag: '14.7b · 1/4',
  step: 0,
  steplabels: ['选机', '横移', '掷骰', '确认'],
  body:
    `            <div class="kv"><b>目标格</b>27.14<span class="r">2 架</span></div>\n` +
    grp('27.14', '出发 · 轴基地') +
    row([
      { img: '轴-Ju88-F.png', on: true, d: '12/106' },
      { img: '轴-Ju88-F.png', on: true, d: '12/106' },
      { img: '轴-He111-F.png', off: true, d: '12/183' },
    ]) +
    `            <div class="kv"><b>初始列</b>3<span class="r">横移 0</span></div>\n` +
    `            <div class="kv"><b>同格防空</b>2<span class="r">14.4</span></div>\n`,
  acts: `            <div class="axt"><span>参战 2 架</span><span class="ct">初始列 3</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">放弃本次轰炸</div><div class="bbtn bbtn--p">确认横移</div>`,
  extra: hxg(273, 90),
})

/* ---------- p129 低空扫射 14.7d：单机、观察员、天气 ---------- */
const p129 = win('p129', {
  head: '低空扫射',
  tag: '14.7d · 1/3',
  step: 0,
  steplabels: ['选机', '结算', '返航'],
  body:
    `            <div class="kv"><b>目标格</b>27.14<span class="r">敌 1 个单位</span></div>\n` +
    grp('27.14', '出发 · 轴基地') +
    row([
      { img: '轴-Ju87b-F.png', on: true, d: '12/49' },
      { img: '轴-Ju88-F.png', off: true, d: '12/106' },
    ]) +
    `            <div class="kv"><b>编成</b>1 架<span class="r">14.7d-B 单机</span></div>\n` +
    chk(true, '观察员在位（10.0b）') +
    chk(true, '天气正常（14.7d / 专规 3.2a）'),
  acts: `            <div class="axt"><span>参战 1 架</span><span class="ct">观察员 有</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">取消本次任务</div><div class="bbtn bbtn--p">发起任务</div>`,
  extra: hxg(273, 90),
})

/* ---------- p130 破交 14.8：铁路格、运输破坏标记 ---------- */
const p130 = win('p130', {
  head: '破交',
  tag: '14.8 · 1/4',
  step: 0,
  steplabels: ['选机', '掷骰', '结算', '返航'],
  body:
    `            <div class="kv"><b>目标格</b>44.17<span class="r">铁路</span></div>\n` +
    grp('27.14', '出发 · 轴基地') +
    row([
      { img: '轴-He111-F.png', on: true, d: '12/183' },
      { img: '轴-Ju88-F.png', off: true, d: '12/106' },
    ]) +
    `            <div class="kv"><b>战果</b>运输破坏标记<span class="r">14.8c</span></div>\n` +
    chk(true, '天气允许飞行（14.1f）') +
    chk(true, '天气正常（14.7d / 专规 3.2a）'),
  acts: `            <div class="axt"><span>参战 1 架</span><span class="ct">航程内 2 架可点</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">取消本次任务</div><div class="bbtn bbtn--p">发起任务</div>`,
  extra: hxg(273, 90),
})

/* ---------- p131 空运 14.9：先选运输机，装货在后一步 ---------- */
const p131 = win('p131', {
  head: '空运',
  tag: '14.9 · 1/5',
  step: 0,
  steplabels: ['选机', '装载', '卸载', '结算', '返航'],
  body:
    `            <div class="kv"><b>目标格</b>36.13<span class="r">运力 1 T</span></div>\n` +
    grp('27.14', '出发 · 轴基地') +
    row([
      { img: '轴-Ju52-F.png', on: true, d: '0/62' },
      { img: '轴-He111-F.png', off: true, d: '12/183' },
    ]) +
    `            <div class="kv"><b>装载格</b>27.14<span class="r">本基地</span></div>\n` +
    `            <div class="kv"><b>货舱</b>1 T<span class="r">14.9a 机型印值</span></div>\n`,
  acts: `            <div class="axt"><span>参战 1 架</span><span class="ct">货物 待装</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">取消本次任务</div><div class="bbtn bbtn--p">发起任务</div>`,
  extra: hxg(273, 90),
})

/* ---------- p132 空投 14.10：计划回合早于执行回合 ---------- */
const p132 = win('p132', {
  head: '空投',
  tag: '14.10 · 1/5',
  step: 0,
  steplabels: ['选机', '装载', '投放', '结算', '返航'],
  body:
    `            <div class="kv"><b>投放格</b>44.17<span class="r">无敌方地面单位</span></div>\n` +
    grp('27.14', '出发 · 轴基地') +
    row([{ img: '轴-Ju52-F.png', on: true, d: '0/62' }]) +
    `            <div class="kv"><b>计划回合</b>5<span class="r">执行 7（14.10b 早 ≥2）</span></div>\n` +
    `            <div class="kv"><b>检定</b>逐件 2 骰<span class="r">14.10</span></div>\n`,
  acts: `            <div class="axt"><span>参战 1 架</span><span class="ct">货舱 1 T</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">取消本次任务</div><div class="bbtn bbtn--p">发起任务</div>`,
  extra: hxg(273, 90),
})

/* ---------- p133 战机扫荡 14.6：只打空战，不炸地面 ---------- */
const p133 = win('p133', {
  head: '战机扫荡',
  tag: '14.6 · 1/4',
  step: 0,
  steplabels: ['选机', '空战', '掷骰', '返航'],
  body:
    `            <div class="kv"><b>目标格</b>19.28<span class="r">敌基地 · 2 架激活</span></div>\n` +
    grp('27.14', '出发 · 轴基地') +
    row([
      { img: '轴-Bf110-F.png', on: true, d: '5/68' },
      { img: '轴-Bf110-F.png', on: true, d: '5/68' },
      { img: '轴-Bf109f-F.png', off: true, d: '1/44' },
    ]) +
    `            <div class="kv"><b>空战</b>修 2 骰 ＋ ACV 差<span class="r">14.3</span></div>\n` +
    `            <div class="kv"><b>对地</b>不掷<span class="r">14.6</span></div>\n`,
  acts: `            <div class="axt"><span>参战 2 架</span><span class="ct">敌激活 2 架</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">取消本次任务</div><div class="bbtn bbtn--p">发起任务</div>`,
  extra: hxg(273, 90),
})

/* ---------- p134 基地转移 14.11：三点一窗，无空战无防空 ---------- */
const p134 = win('p134', {
  head: '基地转移',
  tag: '14.11 · 1/3',
  step: 2,
  steplabels: ['选机', '目标基地', '落位'],
  body:
    `            <div class="kv"><b>出发点</b>27.14<span class="r">3 级</span></div>\n` +
    row([
      { img: '轴-Bf109f-F.png', on: true, d: '1/44' },
      { img: '轴-Bf109f-F.png', on: true, d: '1/44' },
    ]) +
    `            <div class="kv"><b>目标基地</b>31.11<span class="r">2 级</span></div>\n` +
    `            <div class="kv"><b>距离</b>4 / 航程 44<span class="r">14.11</span></div>\n` +
    `            <div class="kv"><b>环节</b>移动<span class="r">转场可在移动环节执行</span></div>\n`,
  acts: `            <div class="axt"><span>转移 2 架</span><span class="ct">落 31.11</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">取消</div><div class="bbtn bbtn--p">转移（14.11）</div>`,
  extra: hxg(273, 90),
})

/* ---------- p135 拦截 14.5：防守方那一扇，先选拦截机 ---------- */
const p135 = win('p135', {
  head: '拦截',
  tag: '14.5 · 1/3',
  step: 0,
  steplabels: ['选机', '空战', '返航'],
  side: '苏',
  body:
    `            <div class="kv"><b>来袭</b>Ju.52 × 1<span class="r">任务格 36.13 空运</span></div>\n` +
    `            <div class="kv"><b>拦截资格</b>巡逻区内<span class="r">14.4c</span></div>\n` +
    row([
      { img: '苏-Yak4-F.png', on: true, d: '0/27' },
      { img: '苏-I16-F.png', off: true, d: '1/25' },
    ]) +
    `            <div class="kv"><b>结算</b>修 2 骰 ＋ ACV 差<span class="r">14.3e-B</span></div>\n` +
    `            <div class="kv"><b>不强制</b>可放弃<span class="r">14.5</span></div>\n`,
  acts: `            <div class="axt"><span>合格 2 架</span><span class="ct">已选 1 架</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">不拦截</div><div class="bbtn bbtn--p">宣布拦截</div>`,
  extra: hxg(273, 90),
})

/* ---------- p136 / p137 当日援军两态：克隆 v25 的 p37（含随机判定行那版定稿），只改压暗与地图堆叠 ---------- */
const v25 = fs.readFileSync(DIR + '/mockup-v25.html', 'utf8')
const p37wrap = (() => {
  const at = v25.indexOf('id="p37"')
  const st = v25.lastIndexOf('<div class="wrap">', at)
  return v25.slice(st, v25.indexOf('<div class="wrap">', at))
})()
function replFrame(id, cap, capText, dimCards, dropUnit, stack) {
  let b = p37wrap.replace('id="p37"', 'id="' + id + '"')
  b = b.replace(/<p class="cap"><b>[\s\S]*?<\/p>/, '<p class="cap"><b>' + cap + '</b>\n        ' + capText + '</p>')
  for (const name of dimCards) {
    b = b.replace(
      '<div class="pk__c"><img src="样稿素材/' + name + '.png" alt="" /></div>',
      '<div class="pk__c off"><img src="样稿素材/' + name + '.png" alt="" /></div>',
    )
  }
  if (dropUnit) {
    const pat = new RegExp('<div class="unit[^"]*"><span class="dot"></span><img class="uimg" src="样稿素材/' + dropUnit + '\\.png" alt="" /></div>')
    b = b.replace(pat, '')
  }
  if (stack) {
    b = b.replace('4 / 4', stack)
    b = b.replace('class="badge">4<', 'class="badge">3<')
  }
  return b
}
const p136 = replFrame(
  'p136',
  'p136 · 当日援军：落下即原地压暗',
  '窗里这些是判定出来等玩家放的：放两枚到地图，那两张<b>不抽走、不重排</b>，原地压暗。',
  ['轴-129步兵师', '轴-15步兵师'],
)
const p137 = replFrame(
  'p137',
  'p137 · 点压暗那张＝该枚回窗',
  '点窗里压暗的那张，该枚<b>收回窗口</b>、亮度复原，地图上对应算子同时撤走（堆叠 4/4 → 3/4）。',
  ['轴-129步兵师'],
  '轴-15步兵师',
  '3 / 4',
)

const frames =
  `    <div class="wrap">
      <p class="cap"><b>p127 · 任务类型在右键菜单里就定死</b>
        右键 19.28 苏军基地 ⇒「射击」炮击 / 轰炸 / 低空扫射，「空军任务」战机扫荡 / 破交。<b>不满足的整项不出现</b>（空运要己方基地格、空投要无敌方地面单位的格，这里就根本没有那两项），点哪一项，开的就是那一项的窗 —— 窗里不再选类型，只读回显。</p>
${p127}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p128 · 空军轰炸（14.7b）：一窗四步，第一步在窗里点机</b>
        步短签：选机 / 横移 / 掷骰 / 确认。第一步就在窗内的机队里点要出动的飞机（不再先回地图点机），压暗的是航程不够或已出动的那几张；轰炸<b>不吃补给</b>，窗里没有付补给一行，初始列与横移只作读数。</p>
${p128}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p129 · 低空扫射（14.7d）：三步，单机</b>
        自己的链是 选机 / 结算 / 返航；机队里点第二架即拒（14.7d-B 单机），观察员 10.0b、天气正常 都是这一窗的输入。</p>
${p129}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p130 · 破交（14.8）：打铁路格，落运输破坏标记</b>
        链是 选机 / 掷骰 / 结算 / 返航；第一步在窗里点机（He.111 打得到、Ju.88 航程不够就压暗）。目标必须是铁路格，战果是运输破坏标记（14.8c），窗里没有对地损伤分配那一段。</p>
${p130}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p131 · 空运（14.9）：先选运输机，装货在后一步</b>
        链是 选机 / 装载 / 卸载 / 结算 / 返航。第一步只点机（运力不够的压暗），货舱容量按机型印值 14.9a 先报出来；装 SP 的步进器、超限卸载 14.9f 都落在「装载」那一步。</p>
${p131}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p132 · 空投（14.10）：计划回合必须早执行回合 ≥2</b>
        链是 选机 / 装载 / 投放 / 结算 / 返航。第一步在窗里点运输机，计划回合与执行回合的差在窗里先亮出 14.10b 的 ≥2 约束；落地逐件 2 骰，放在「投放」那一步。</p>
${p132}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p133 · 战机扫荡（14.6）：只打空战，不掷对地</b>
        链是 选机 / 空战 / 掷骰 / 返航，第一步先点两架 Bf.110；目标就是敌基地，结算只有 14.3 的空战，「对地 不掷」明写，免得玩家等一轮轰炸结果。</p>
${p133}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p134 · 基地转移（14.11）：三点一窗</b>
        选机 / 目标基地 / 落位 三步，没有空战、没有防空；距离与航程并排，转场只在本方的移动环节里能做。</p>
${p134}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p135 · 拦截（14.5）：防守方那一扇，第一步在窗里选拦截机</b>
        这一扇归防守方：看资格（14.4c 巡逻区）、在窗里点一架拦截机（一次一架、不强制），结算走 14.3e-B 的点名空战；放弃就是「不拦截」。</p>
${p135}
    </div>
` +
  p136 +
  p137

fs.writeFileSync(DIR + '/mockup-v32.html', src.replace('</body>', css + frames + '</body>'), 'utf8')
console.log('ok')
