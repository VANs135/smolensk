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
  /* 返航：三个指定目的地，竖排三枚整宽 */
  .dest { display: flex; flex-direction: column; gap: 4px; }
  .dest__b { height: 26px; display: flex; align-items: center; padding: 0 8px; gap: 6px;
    border: 1px solid #3a413a; background: #12140f; font-size: 10.5px; color: #e7ece7; }
  .dest__b em { margin-left: auto; font: 400 8.5px/1 var(--mono); color: #7f8880; }
  .dest__b.on { border-color: #c6d0cb; background: #20241d; box-shadow: inset 0 0 0 1px #c6d0cb; }
  /* 地图上「航程内可降落」的机场：虚线框＋小字 */
  .map .apt { position: absolute; z-index: 3; pointer-events: none; }
  .map .apt svg { position: absolute; inset: 0; width: 52px; height: 45px; }
  .map .apt svg polygon { fill: none; stroke: #c6d0cb; stroke-opacity: .5; stroke-width: 1.4;
    stroke-dasharray: 4 3; }
  .map .apt.on svg polygon { stroke-opacity: 1; stroke-dasharray: none; }
  .map .apt span { position: absolute; left: 0; right: 0; top: 46px; text-align: center;
    font: 400 8.5px/1 var(--mono); color: #c6d0cb; letter-spacing: .04em; }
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

/* ---------- 空军任务统一三步：选择编队 / 任务结算 / 返航 ---------- */
const STEPS = ['选择编队', '任务结算', '返航']

const dest = (items) =>
  `            <div class="dest">\n` +
  items
    .map((d) => `              <div class="dest__b${d.on ? ' on' : ''}">${d.t}<em>${d.s}</em></div>\n`)
    .join('') +
  `            </div>\n`

const apt = (left, top, on, label) =>
  `          <div class="apt${on ? ' on' : ''}" style="left:${left}px;top:${top}px">` +
  `<svg viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>` +
  (label ? `<span>${label}</span>` : '') +
  `</div>`

/* ---------- p128 空军轰炸 · 选择编队（按飞机所在位置分栏） ---------- */
const p128 = win('p128', {
  head: '空军轰炸',
  tag: '14.7b · 1/3',
  step: 0,
  steplabels: STEPS,
  body:
    `            <div class="kv"><b>编队</b>按所在格分栏<span class="r">点选的贴白框</span></div>\n` +
    grp('27.14', '3 级') +
    row([
      { img: '轴-Ju88-F.png', on: true, d: '12/106' },
      { img: '轴-Ju88-F.png', on: true, d: '12/106' },
      { img: '轴-He111-F.png', d: '12/183' },
    ]) +
    grp('31.11', '2 级') +
    row([
      { img: '轴-Do17z-F.png', d: '8/72' },
      { img: '轴-Bf110-F.png', off: true, d: '5/68' },
    ]) +
    `            <div class="kv"><b>目标格</b>27.14<span class="r">同格防空 2</span></div>\n`,
  acts: `            <div class="axt"><span>已选 2 架</span><span class="ct">航程内 3 架可点</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">取消本次任务</div><div class="bbtn bbtn--p">编队完成</div>`,
  extra: hxg(273, 90),
})

/* ---------- p129 空军轰炸 · 任务结算（防空 / 拦截 / 敌损失都在这） ---------- */
const p129 = win('p129', {
  head: '空军轰炸',
  tag: '14.7b · 2/3',
  step: 1,
  steplabels: STEPS,
  body:
    `            <div class="kv"><b>目标格</b>27.14 城镇<span class="r">敌 2 单位</span></div>\n` +
    `            <div class="kv"><b>防空</b>2<span class="r">14.4 已掷</span></div>\n` +
    `            <div class="kv"><b>拦截</b>IL.2 × 1<span class="r">14.3 空战 · 我损 0</span></div>\n` +
    `            <div class="kv"><b>掷骰</b>6<span class="r">列 3 · 命中 3 步</span></div>\n` +
    `            <div class="kv"><b>自损</b>0<span class="r">返航后结算</span></div>\n` +
    stepRow('敌损失分配', 3, '10.2 由攻方分'),
  acts: `            <div class="axt"><span>结果 命中 3 步</span><span class="ct">待分 3 步</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">放弃本次任务</div><div class="bbtn bbtn--p">确认结算</div>`,
  extra: hxg(273, 90),
})

/* ---------- p130 空军轰炸 · 返航（三个目的地） ---------- */
const p130 = win('p130', {
  head: '空军轰炸',
  tag: '14.7b · 3/3',
  step: 2,
  steplabels: STEPS,
  body:
    `            <div class="kv"><b>剩余航程</b>62<span class="r">14.11 按航程</span></div>\n` +
    dest([
      { t: '返回基地', s: '27.14 · 出发地', on: true },
      { t: '地图外盒', s: '航程够即可入盒' },
      { t: '转场', s: '降落别的机场' },
    ]) +
    `            <div class="kv"><b>可降机场</b>31.11<span class="r">地图上高亮</span></div>\n`,
  acts: `            <div class="axt"><span>返航 2 架</span><span class="ct">转场只到航程内</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">取消返航</div><div class="bbtn bbtn--p">确认目的地</div>`,
  extra: hxg(273, 90) + apt(96, 78, true, '27.14') + apt(300, 150, false, '31.11'),
})

/* ---------- p131 低空扫射 · 任务结算（观通、防空、对地损失） ---------- */
const p131 = win('p131', {
  head: '低空扫射',
  tag: '14.7d · 2/3',
  step: 1,
  steplabels: STEPS,
  body:
    `            <div class="kv"><b>目标格</b>27.14<span class="r">敌 1 单位</span></div>\n` +
    `            <div class="kv"><b>编成</b>Ju.87b × 1<span class="r">14.7d-B 单机</span></div>\n` +
    `            <div class="kv"><b>观察员</b>在位<span class="r">10.0b</span></div>\n` +
    `            <div class="kv"><b>防空</b>1<span class="r">14.4 已掷</span></div>\n` +
    `            <div class="kv"><b>掷骰</b>5<span class="r">命中 1 步</span></div>\n` +
    `            <div class="kv"><b>不兼破交</b>本次未兼<span class="r">14.7d-D</span></div>\n`,
  acts: `            <div class="axt"><span>结果 命中 1 步</span><span class="ct">防空 已结算</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">放弃本次任务</div><div class="bbtn bbtn--p">确认结算</div>`,
  extra: hxg(273, 90),
})

/* ---------- p132 破交 · 任务结算（战果是运输破坏标记） ---------- */
const p132 = win('p132', {
  head: '破交',
  tag: '14.8 · 2/3',
  step: 1,
  steplabels: STEPS,
  body:
    `            <div class="kv"><b>目标格</b>44.17<span class="r">铁路</span></div>\n` +
    `            <div class="kv"><b>编成</b>He.111 × 1<span class="r">12/183</span></div>\n` +
    `            <div class="kv"><b>掷骰</b>4<span class="r">成 1</span></div>\n` +
    `            <div class="kv"><b>战果</b>运输破坏标记<span class="r">14.8c</span></div>\n` +
    `            <div class="kv"><b>同格防空</b>0<span class="r">14.4 不掷</span></div>\n`,
  acts: `            <div class="axt"><span>结果 落标记 1</span><span class="ct">44.17</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">放弃本次任务</div><div class="bbtn bbtn--p">确认结算</div>`,
  extra: hxg(273, 90),
})

/* ---------- p133 空运 · 任务结算（卸货、超限例外） ---------- */
const p133 = win('p133', {
  head: '空运',
  tag: '14.9 · 2/3',
  step: 1,
  steplabels: STEPS,
  body:
    `            <div class="kv"><b>卸载格</b>36.13<span class="r">简易机场</span></div>\n` +
    `            <div class="kv"><b>货物</b>1 T SP ＋ 1 单位<span class="r">货舱 1 T</span></div>\n` +
    stepRow('装载 SP（T）', 1, '14.9a') +
    `            <div class="kv"><b>超限</b>未超<span class="r">14.9f</span></div>\n` +
    chk(true, '超限时本次运输机全部留在目的地并转非激活（14.9f）'),
  acts: `            <div class="axt"><span>卸 36.13</span><span class="ct">载 1 T ＋ 1 单位</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">取消本次任务</div><div class="bbtn bbtn--p">确认卸载</div>`,
})

/* ---------- p134 空投 · 任务结算（逐件 2 骰） ---------- */
const p134 = win('p134', {
  head: '空投',
  tag: '14.10 · 2/3',
  step: 1,
  steplabels: STEPS,
  body:
    `            <div class="kv"><b>投放格</b>44.17<span class="r">无敌方地面单位</span></div>\n` +
    `            <div class="kv"><b>计划 / 执行</b>5 → 7<span class="r">14.10b 早 ≥2</span></div>\n` +
    `            <div class="kv"><b>逐件检定</b>2 骰<span class="r">已掷 2 件</span></div>\n` +
    `            <div class="kv"><b>落点</b>44.17<span class="r">散落 0</span></div>\n` +
    `            <div class="kv"><b>损失</b>0 件<span class="r">14.10</span></div>\n`,
  acts: `            <div class="axt"><span>投成 2 件</span><span class="ct">散落 0</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">放弃本次任务</div><div class="bbtn bbtn--p">确认投放</div>`,
  extra: hxg(273, 90),
})

/* ---------- p135 战机扫荡 · 任务结算（只空战，不掷对地） ---------- */
const p135 = win('p135', {
  head: '战机扫荡',
  tag: '14.6 · 2/3',
  step: 1,
  steplabels: STEPS,
  body:
    `            <div class="kv"><b>目标格</b>19.28<span class="r">敌基地 · 2 架激活</span></div>\n` +
    `            <div class="kv"><b>我方</b>Bf.110 × 2<span class="r">ACV 3 / 3</span></div>\n` +
    `            <div class="kv"><b>迎战</b>IL.2 × 1<span class="r">取 ACV 最高</span></div>\n` +
    `            <div class="kv"><b>掷骰</b>7<span class="r">修 2 ＋ ACV 差 3</span></div>\n` +
    `            <div class="kv"><b>战果</b>击落 1 架<span class="r">14.3</span></div>\n` +
    `            <div class="kv"><b>对地</b>不掷<span class="r">14.6</span></div>\n`,
  acts: `            <div class="axt"><span>击落 1</span><span class="ct">我损 0</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">放弃本次任务</div><div class="bbtn bbtn--p">确认空战</div>`,
  extra: hxg(273, 90),
})

/* ---------- p136 基地转移 · 选择编队（转场任务的双倍航程） ---------- */
const p136 = win('p136', {
  head: '基地转移',
  tag: '14.11 · 1/3',
  step: 0,
  steplabels: STEPS,
  body:
    `            <div class="kv"><b>航程上限</b>88<span class="r">44 × 2（14.11）</span></div>\n` +
    grp('27.14', '3 级') +
    row([
      { img: '轴-Bf109f-F.png', on: true, d: '1/44' },
      { img: '轴-Bf109f-F.png', on: true, d: '1/44' },
    ]) +
    grp('31.11', '2 级') +
    row([{ img: '轴-Ju88-F.png', d: '12/106' }]) +
    `            <div class="kv"><b>与返航转场不同</b>这里才翻倍<span class="r">普通降落只到 44</span></div>\n`,
  acts: `            <div class="axt"><span>转移 2 架</span><span class="ct">上限 88</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">取消</div><div class="bbtn bbtn--p">选目标基地</div>`,
  extra: hxg(273, 90) + apt(300, 120, true, '31.11') + apt(96, 78, false, '27.14'),
})

/* ---------- p137 拦截 · 任务结算（防守方那一扇） ---------- */
const p137 = win('p137', {
  head: '拦截',
  tag: '14.5 · 2/3',
  step: 1,
  steplabels: STEPS,
  side: '苏',
  body:
    `            <div class="kv"><b>来袭</b>Ju.52 × 1<span class="r">任务格 36.13 空运</span></div>\n` +
    `            <div class="kv"><b>拦截机</b>Yak 4 × 1<span class="r">14.5 一次一架</span></div>\n` +
    `            <div class="kv"><b>掷骰</b>8<span class="r">修 2 ＋ ACV 差 1</span></div>\n` +
    `            <div class="kv"><b>结果</b>击落<span class="r">14.3e-B</span></div>\n` +
    `            <div class="kv"><b>我损</b>0<span class="r">返航</span></div>\n` +
    `            <div class="kv"><b>不强制</b>可放弃<span class="r">14.5</span></div>\n`,
  acts: `            <div class="axt"><span>击落 1</span><span class="ct">来袭货未卸</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">不拦截</div><div class="bbtn bbtn--p">确认空战</div>`,
  extra: hxg(273, 90),
})
/* ---------- p138 / p139 当日援军两态：克隆 v25 的 p37（含随机判定行那版定稿），只改压暗与地图堆叠 ---------- */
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
const p138 = replFrame(
  'p138',
  'p138 · 当日援军：落下即原地压暗',
  '窗里这些是判定出来等玩家放的：放两枚到地图，那两张<b>不抽走、不重排</b>，原地压暗。',
  ['轴-129步兵师', '轴-15步兵师'],
)
const p139 = replFrame(
  'p139',
  'p139 · 点压暗那张＝该枚回窗',
  '点窗里压暗的那张，该枚<b>收回窗口</b>、亮度复原，地图上对应算子同时撤走（堆叠 4/4 → 3/4）。',
  ['轴-129步兵师'],
  '轴-15步兵师',
  '3 / 4',
)

const frames =
  `    <div class="wrap">
      <p class="cap"><b>p127 · 任务类型在右键菜单里就定死</b>
        右键 19.28 苏军基地 ⇒「射击」炮击 / 轰炸 / 低空扫射，「空军任务」战机扫荡 / 破交。<b>不满足的整项不出现</b>（空运要己方基地格、空投要无敌方地面单位的格，这里就根本没有那两项），点哪一项，开的就是那一项的窗 —— 窗里不再选类型。</p>
${p127}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p128 · 选择编队（1/3）：按飞机所在格分栏</b>
        空军任务一律三步：<b>选择编队 → 任务结算 → 返航</b>。第一步把这一方在航程内的飞机按<b>所在格分栏</b>列出（栏头＝格号＋基地级别，3 级 / 2 级 / 简易机场 走暖 tag），玩家在栏里点机；点中的贴白框，压暗的是航程不够或本阶段已出动。</p>
${p128}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p129 · 任务结算（2/3）：拦截、防空、敌损失都在这</b>
        第二步不让人再点选项，只把结果摆出来，留下的交互只有「分配」这一处：同格防空 14.4、来袭拦截机的空战 14.3、掷骰与命中步数、自损，最后一行是<b>敌损失分配的步进器</b>（10.2 由攻方分）。</p>
${p129}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p130 · 返航（3/3）：三个目的地，转场要看地图</b>
        第三步只做一件事——<b>指定目的地</b>，竖排三枚整宽按钮：「返回基地」回出发地、「地图外盒」航程够就能入盒、「转场」降落别的机场。选「转场」后地图上按航程高亮可降落的机场（实线那格＝已选，虚线＝候选）；这是<b>普通降落</b>，只算航程本身，不翻倍。</p>
${p130}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p131 · 低空扫射（14.7d）· 任务结算</b>
        同一套三步，第二步换成这条任务的结果：单机 14.7d-B、观察员 10.0b、防空 14.4、命中步数，外加「本次不兼破交 14.7d-D」那一行回显。</p>
${p131}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p132 · 破交（14.8）· 任务结算</b>
        战果不是伤亡而是<b>运输破坏标记</b>（14.8c），目标必须是铁路格；同格防空为 0 时不掷 14.4。</p>
${p132}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p133 · 空运（14.9）· 任务结算</b>
        结算这一步报卸货：卸载格、货物 n T ＋ m 单位、装载 SP 步进器（14.9a 机型印值），以及超限那一条例外 14.9f（勾上＝本次运输机全部留在目的地并转非激活）。</p>
${p133}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p134 · 空投（14.10）· 任务结算</b>
        计划回合与执行回合的差先亮 14.10b 的 ≥2；落地<b>逐件 2 骰</b>，这一窗只报投成几件、散落几件、损失几件。</p>
${p134}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p135 · 战机扫荡（14.6）· 任务结算</b>
        只打空战：我方 ACV、迎战机取 ACV 最高、修 2 骰 ＋ ACV 差；「对地 不掷」明写，免得玩家等一轮轰炸结果。</p>
${p135}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p136 · 基地转移（14.11）· 选择编队：这里才翻倍</b>
        转场任务与返航里的「转场」不是一回事：转场任务按 14.11 走<b>双倍航程</b>（44 × 2 ＝ 88），返航里的普通降落只到航程本身（44）。第一步仍是按所在格分栏选机。</p>
${p136}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p137 · 拦截（14.5）· 任务结算：防守方那一扇</b>
        归防守方：来袭机型与任务格、拦截机（一次一架）、14.3e-B 的点名空战掷骰与击落结果；放弃就是「不拦截」。</p>
${p137}
    </div>
` +
  p138 +
  p139
fs.writeFileSync(DIR + '/mockup-v32.html', src.replace('</body>', css + frames + '</body>'), 'utf8')
console.log('ok')
