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
  .dest--row { flex-direction: row; }
  .dest--row .dest__b { flex: 1 1 0; justify-content: center; padding: 0 4px; }
  /* 补给站：就是图上的 SP 算子，选站靠点地图；点中贴白框、底边标格号 */
  .map .spm { position: absolute; z-index: 3; width: 34px; height: 34px; }
  .map .spm img { width: 34px; height: 34px; display: block; }
  .map .spm em { position: absolute; left: -4px; right: -4px; top: 34px; text-align: center;
    font: 400 7.5px/9px var(--mono); font-style: normal; color: #c6d0cb;
    background: rgba(11,12,11,.7); }
  .map .spm.on { outline: 2px solid #f2f6f3; outline-offset: 1px; }
  /* 补给阶段：单位网格（从左到右、从上到下），点一个即进入它自己的付补给 */
  .ug { display: flex; flex-wrap: wrap; gap: 4px; margin: 2px 0 4px; width: 238px; }
  .ug__c { position: relative; width: 34px; height: 34px; border: 2px solid transparent; margin-bottom: 11px; }
  .ug__c img { width: 34px; height: 34px; display: block; }
  .ug__c.on { border-color: #f2f6f3; }
  .ug__c.dn { filter: grayscale(1) brightness(.45); opacity: .6; }
  .ug__c em { position: absolute; left: -2px; right: -2px; bottom: -9px; text-align: center;
    font: 400 7.5px/9px var(--mono); font-style: normal; color: #c6d0cb; }
  /* 补给缓存：一枚一个小方块，点一枚＝花掉、再点取消 */
  .ch { display: flex; gap: 4px; align-items: center; margin: 2px 0 5px; }
  .ch__m { width: 18px; height: 18px; border: 1px solid #6f776f; background: #2a2118;
    color: #c6d0cb; font: 400 8px/16px var(--mono); text-align: center; letter-spacing: .04em; }
  .ch__m.on { border: 2px solid #f2f6f3; background: #3a2c1c; color: #f2f6f3; }
  .ch__m.off { opacity: .35; border-style: dashed; }
  .dest__b { height: 26px; display: flex; align-items: center; padding: 0 8px; gap: 6px;
    border: 1px solid #3a413a; background: #12140f; font-size: 10.5px; color: #e7ece7; }
  .dest__b em { margin-left: auto; font: 400 8.5px/1 var(--mono); color: #7f8880; }
  .dest__b.on { border-color: #c6d0cb; background: #20241d; box-shadow: inset 0 0 0 1px #c6d0cb; }
  /* 任务结算内部的分段：拦截 / 防空 / 战果……细一条，不是步骤清单 */
  .sseg { display: flex; gap: 4px; margin: 0 0 6px; }
  .sseg > span { flex: 1; height: 16px; display: flex; align-items: center; justify-content: center;
    border-bottom: 1px solid #2a2f2a; font-size: 8.5px; letter-spacing: .08em; color: #7f8880; }
  .sseg > span.on { color: #f2f6f3; border-bottom-color: #c6d0cb; box-shadow: 0 1px 0 #c6d0cb; }
  .sseg > span.dn { color: #8fa892; border-bottom-color: #3d5442; }
  .sseg > span.dn::before { content: "✓ "; }
  .sseg > span.sk { color: #6f776f; border-bottom-color: #23281b; text-decoration: line-through; }
  /* 阵列小标：空战里分辨「我方 / 拦截机」两排 */
  .acg { margin: 1px 0 4px; font-size: 8.5px; letter-spacing: .06em; color: #9aa39b; }
  .acg b { color: #b3bab4; font-weight: 600; }
  .rowac .vsp { width: 1px; height: 34px; margin: 3px 3px; background: #3a413a; }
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
    .map((c) => (c.sep ? '                <span class="vsp"></span>' : `                ${acd(c.img, c)}`))
    .join('\n')}\n              </div>\n`

const grp = (hx, level, warn) =>
  `            <div class="grp"><span class="hx">${hx}</span><span class="tg${warn ? ' tg--w' : ''}">${level}</span></div>\n`

const spm = (left, top, hex, on, img) =>
  `      <div class="spm${on ? ' on' : ''}" style="left:${left}px;top:${top}px"><img src="样稿素材/${img}" alt="" /><em>${hex}</em></div>
`
/* 单位网格：从左到右、从上到下；on＝当前选中的那个，dn＝已付过 */
const ug = (items) =>
  `            <div class="ug">` +
  items
    .map(
      (c) =>
        `<div class="ug__c${c.st ? ' ' + c.st : ''}"><img src="样稿素材/${c.img}" alt="" />${c.b ? `<em>${c.b}</em>` : ''}</div>`,
    )
    .join('') +
  `</div>
`
/* 补给缓存：每枚一方块，on＝本次要花，off＝已花 */
const chips = (items) =>
  `            <div class="ch">` +
  items
    .map((c) => `<div class="ch__m${c.st ? ' ' + c.st : ''}">${c.t ?? 'S'}</div>`)
    .join('') +
  `</div>
`

const pick = (label, ok, on, img) =>
  `            <div class="pick"><span class="c${on ? ' on' : ''}"><img src="样稿素材/${img}.png" alt="" /></span><span class="nm">${label}</span>${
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

const dest = (items, row) =>
  `            <div class="dest${row ? ' dest--row' : ''}">\n` +
  items
    .map((d) => `              <div class="dest__b${d.on ? ' on' : ''}">${d.t}${d.s ? '<em>' + d.s + '</em>' : ''}</div>\n`)
    .join('') +
  `            </div>\n`

/* 任务结算里的分段条：内容上方细一条，不是步骤清单 */
const sseg = (items) =>
  `            <div class="sseg">` +
  items.map((s) => `<span class="${s.st}">${s.t}</span>`).join('') +
  `</div>\n`

/* 阵列上方的一行小标：空战里分清哪一排是我方、哪一排是拦截机 */
const acg = (t) => `            <div class="acg">${t}</div>\n`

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
    `            <div class="kv"><b>编队</b>按所在格分栏</div>\n` +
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
    `            <div class="kv"><b>目标格</b>27.14<span class="r">敌 2 单位</span></div>\n`,
  acts: `            <div class="axt"><span>已选 2 架</span><span class="ct">可点 3 架</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">取消本次任务</div><div class="bbtn bbtn--p">编队完成</div>`,
  extra: hxg(273, 90),
})

/* ---------- p129 轰炸 · 任务结算 ①拦截应答（只有这一种交互态） ---------- */
const p129 = win('p129', {
  head: '空军轰炸',
  tag: '14.7b · 2/3',
  step: 1,
  steplabels: STEPS,
  body:
    sseg([{ t: '拦截', st: 'on' }, { t: '防空', st: '' }, { t: '战果', st: '' }]) +
    `            <div class="kv"><b>目标格</b>27.14 城镇<span class="r">敌 2 单位</span></div>\n` +
    `            <div class="kv"><b>任务机</b>Ju.88 × 2<span class="r">12/106</span></div>\n` +
    `            <div class="kv"><b>拦截资格</b>巡逻区内 IL.2 × 1</div>\n` +
    `            <div class="kv"><b>拦截应答</b>等待 苏军</div>\n`,
  acts: `            <div class="axt"><span>等待应答</span><span class="ct">拦截方 苏军</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">按未拦截继续</div>`,
  extra: hxg(273, 90),
})

/* ---------- p130 轰炸 · 任务结算 ②拦截空战（双方飞机都列出来） ---------- */
const p130 = win('p130', {
  head: '空军轰炸',
  tag: '14.7b · 2/3',
  step: 1,
  steplabels: STEPS,
  body:
    sseg([{ t: '拦截', st: 'on' }, { t: '防空', st: '' }, { t: '战果', st: '' }]) +
    `            <div class="kv"><b>拦截</b>已宣布 IL.2 × 1</div>\n` +
    acg('<b>我方</b> Bf.110 × 2 · ACV 3 · 3　<b>拦截机</b> IL.2 × 1 · ACV 2') +
    row([
      { img: '轴-Bf110-F.png', on: true, d: '5/68' },
      { img: '轴-Bf110-F.png', on: true, d: '5/68' },
      { sep: true },
      { img: '苏-IL2-F.png', d: '24/0' },
    ]) +
    `            <div class="kv"><b>迎战</b>Bf.110 点名</div>\n` +
    `            <div class="kv"><b>交手</b>修 2 ＋ 3 − 2 ＝ 9<span class="r">击落 · 我损 0</span></div>\n`,
  acts: `            <div class="axt"><span>结果 击落</span><span class="ct">拦截机离场</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">结算空战 → 防空</div>`,
  extra: hxg(273, 90),
})

/* ---------- p131 轰炸 · 任务结算 ③防空（只在出损失时出现） ---------- */
const p131 = win('p131', {
  head: '空军轰炸',
  tag: '14.7b · 2/3',
  step: 1,
  steplabels: STEPS,
  body:
    sseg([
      { t: '拦截', st: 'sk' },
      { t: '防空', st: 'on' },
      { t: '战果', st: '' },
    ]) +
    `            <div class="kv"><b>目标格</b>27.14 城镇<span class="r">敌 2 单位</span></div>\n` +
    `            <div class="kv"><b>防空</b>2 骰 4 ＋ 修 2 ＝ 6<span class="r">命中</span></div>\n` +
    `            <div class="kv"><b>防空战果</b>损失 1 步<span class="r">已应用</span></div>\n`,
  acts: `            <div class="axt"><span>防空 已结算</span><span class="ct">守方 苏军</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">进入战果</div>`,
  extra: hxg(273, 90),
})

/* ---------- p132 轰炸 · 任务结算 ④战果只 DG：没有交互，只剩确认 ---------- */
const p132 = win('p132', {
  head: '空军轰炸',
  tag: '14.7b · 2/3',
  step: 1,
  steplabels: STEPS,
  body:
    sseg([
      { t: '拦截', st: 'sk' },
      { t: '防空', st: 'sk' },
      { t: '战果', st: 'on' },
    ]) +
    `            <div class="kv"><b>对地</b>列 3 · 掷 5</div>\n` +
    `            <div class="kv"><b>结果</b>DG<span class="r">目标 2 单位全部 DG</span></div>\n` +
    `            <div class="kv"><b>兵力</b>0 步</div>\n`,
  acts: `            <div class="axt"><span>结果 DG</span><span class="ct">无需分配</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">确认任务结算</div>`,
  extra: hxg(273, 90),
})

/* ---------- p133 轰炸 · 任务结算 ⑤战果带步数：点单位图扣兵力 ---------- */
const p133 = win('p133', {
  head: '空军轰炸',
  tag: '14.7b · 2/3',
  step: 1,
  steplabels: STEPS,
  body:
    sseg([
      { t: '拦截', st: 'sk' },
      { t: '防空', st: 'sk' },
      { t: '战果', st: 'on' },
    ]) +
    `            <div class="kv"><b>对地</b>列 3 · 掷 6</div>\n` +
    `            <div class="kv"><b>结果</b>损失 2 步 并 DG</div>\n` +
    acg('<b>点单位图</b> 点一下扣 1 点，点够为止') +
    pick('苏-109步兵师', '已扣 1 · 4 → 3', true, '苏-109步兵师') +
    pick('苏-103摩托化师', '再点 1 点', false, '苏-103摩托化师'),
  acts: `            <div class="axt"><span>待扣 1 步</span><span class="ct">已扣 1 步</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">由引擎代分</div><div class="bbtn bbtn--p">确认结算</div>`,
  extra: hxg(273, 90),
})

/* ---------- p134 空军轰炸 · 返航（先列当次任务飞机，默认回出发地） ---------- */
const p134 = win('p134', {
  head: '空军轰炸',
  tag: '14.7b · 3/3',
  step: 2,
  steplabels: STEPS,
  body:
    acg('<b>当次任务</b> 2 架 · 点机选中，再点落点') +
    row([
      { img: '轴-Ju88-F.png', off: true, d: '12/106' },
      { img: '轴-Ju88-F.png', on: true, d: '12/106' },
    ]) +
    dest([{ t: '返回基地' }, { t: '地图外盒' }, { t: '转场' }], true) +
    `            <div class="kv"><b>落点</b>31.11 × 1 · 待定 1 架</div>\n`,
  acts: `            <div class="axt"><span>已定 1 架</span><span class="ct">待定 1 架</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">确认目的地</div>`,
  extra: hxg(273, 90) + apt(96, 78, true, '27.14') + apt(300, 150, false, '31.11'),
})

/* ---------- p144 返航 · 点压暗的飞机＝重选落点 ---------- */
const p144 = win('p144', {
  head: '空军轰炸',
  tag: '14.7b · 3/3',
  step: 2,
  steplabels: STEPS,
  body:
    acg('<b>当次任务</b> 2 架 · 点灰机可重选') +
    row([
      { img: '轴-Ju88-F.png', on: true, d: '12/106' },
      { img: '轴-Ju88-F.png', off: true, d: '12/106' },
    ]) +
    dest([{ t: '返回基地' }, { t: '地图外盒' }, { t: '转场' }], true) +
    `            <div class="kv"><b>落点</b>31.11 待重选 · 27.14 × 1</div>\n`,
  acts: `            <div class="axt"><span>重选 1 架</span><span class="ct">已定 1 架</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">确认目的地</div>`,
  extra: hxg(273, 90) + apt(96, 78, true, '27.14') + apt(300, 150, false, '31.11'),
})

/* ---------- p151 炮击 · 发起炮击（目标格与参炸单位） ---------- */
const p151 = win('p151', {
  head: '炮击',
  tag: '10.1a · 1/3',
  step: 0,
  steplabels: ['发起炮击', '付补给', '战果结算'],
  body:
    `            <div class="kv"><b>目标格</b>27.14<span class="r">苏 3 单位</span></div>\n` +
    `            <div class="kv"><b>整体目标</b>战斗单位<span class="r">10.0a</span></div>\n` +
    acg('<b>点一枚加入炮击</b> 10.0e-B 不拆分、不低于印值') +
    pick('轴-SSR-炮兵团', '轰炸值 6', true, '轴-SSR-炮兵团'),
  acts: `            <div class="axt"><span>参炸 1 枚</span><span class="ct">可再加 · 同类型 10.0e-F</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">发起炮击</div>`,
  extra:
    hxg(273, 90) +
    spm(240, 140, '27.14', false, '苏-109步兵师.png') +
    spm(276, 152, '+2', false, '苏-103摩托化师.png'),
})

/* ---------- p153 炮击 · 战果结算（横移与掷骰自动，只余承受方点选） ---------- */
const p153 = win('p153', {
  head: '炮击',
  tag: '10.0a · 3/3',
  step: 2,
  steplabels: ['发起炮击', '付补给', '战果结算'],
  body:
    `            <div class="kv"><b>横移</b>列 3 → 2<span class="r">地形取利守</span></div>\n` +
    `            <div class="kv"><b>掷骰</b>2 骰 · 7</div>\n` +
    `            <div class="kv"><b>结果</b>损 1 点 · 全格 DG</div>\n` +
    acg('<b>目标格单位更多的玩家点选</b> 合计须等于 1 点') +
    pick('苏-109步兵师', '已扣 1 · 4 → 3', true, '苏-109步兵师') +
    pick('苏-103摩托化师', '未扣', false, '苏-103摩托化师'),
  acts: `            <div class="axt"><span>已扣满 1 点</span><span class="ct">苏方选 · 平局归主位</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">确认战果</div>`,
  extra:
    hxg(273, 90) +
    spm(240, 140, '27.14', false, '苏-109步兵师.png') +
    spm(276, 152, '+2', false, '苏-103摩托化师.png'),
})

/* ---------- p154 补给阶段 · 选单位（单位网格，逐个进入付补给） ---------- */
const p154 = win('p154', {
  head: '补给阶段',
  tag: '12.6c · 1/2',
  step: 0,
  steplabels: ['选单位', '付补给'],
  body:
    `            <div class="kv"><b>可付</b>12 T<span class="r">可达站 4 处</span></div>\n` +
    `            <div class="kv"><b>待喂食</b>7 单位<span class="r">合计 12 RE</span></div>\n` +
    acg('<b>点一个单位</b> 已付的压暗；吃不吃是自愿（12.6c）') +
    ug([
      { img: '轴-15步兵师.png', st: 'on', b: '3 RE' },
      { img: '轴-106步兵师.png', b: '2 RE' },
      { img: '轴-129步兵师.png', b: '2 RE' },
      { img: '轴-184装甲营.png', b: '1 RE' },
      { img: '轴-29摩步侦察营.png', b: '1 RE' },
      { img: '轴-SSR-摩托营.png', b: '1 RE' },
      { img: '轴-SSR-炮兵团.png', b: '2 RE' },
    ]),
  acts: `            <div class="axt"><span>已付 0 单位</span><span class="ct">按 RE 升序 · 12.6c</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">结束补给阶段</div>`,
  extra:
    hxg(273, 90) +
    spm(120, 96, '36.13', false, '点-SP5.png') +
    spm(240, 140, '27.14', false, '轴-15步兵师.png') +
    spm(370, 96, '31.11', false, '点-SP2.png') +
    spm(390, 200, '44.17', false, '点-SP4.png'),
})

/* ---------- p155 补给阶段 · 该单位付补给（站或编内卡车） ---------- */
const p155 = win('p155', {
  head: '补给阶段',
  tag: '12.6c · 2/2',
  step: 1,
  steplabels: ['选单位', '付补给'],
  body:
    `            <div class="kv"><b>单位</b>轴-15步兵师<span class="r">27.14 · 3 RE</span></div>\n` +
    `            <div class="kv"><b>需付</b>2 T</div>\n` +
    acg('<b>点站，或点本编队的编内卡车</b> 只算本单位可达') +
    `            <div class="kv"><b>来源</b>36.13<span class="r">20 T</span></div>\n` +
    `            <div class="kv"><b>付后</b>18 T</div>\n`,
  acts: `            <div class="axt"><span>本阶段 已付 4 T</span><span class="ct">还 6 单位</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">支付完成</div>`,
  extra:
    hxg(273, 90) +
    spm(120, 96, '36.13', true, '点-SP5.png') +
    spm(240, 140, '27.14', false, '轴-15步兵师.png') +
    spm(370, 96, '31.11', false, '点-SP2.png') +
    spm(390, 200, '44.17', false, '点-SP4.png'),
})

/* ---------- p156 炮击 · 付补给：用补给缓存抵付（21.10 Shells） ---------- */
const p156 = win('p156', {
  head: '炮击',
  tag: '10.1b · 2/3',
  step: 1,
  steplabels: ['发起炮击', '付补给', '战果结算'],
  body:
    `            <div class="kv"><b>需付</b>2 T<span class="r">8-11 列</span></div>\n` +
    acg('<b>点一枚缓存＝先用它</b> 21.10：一枚抵 2 T，够不够看付后行') +
    chips([{ st: 'on', t: 'S' }, { t: 'S' }]) +
    `            <div class="kv"><b>来源</b>缓存 1 枚<span class="r">不补 SP</span></div>\n` +
    `            <div class="kv"><b>付后</b>足额 8-11<span class="r">缓存 2 → 1</span></div>\n`,
  acts: `            <div class="axt"><span>缓存抵 2 T</span><span class="ct">溢出 0 T · 不退</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">支付完成</div>`,
  extra:
    hxg(273, 90) +
    spm(120, 96, '36.13', false, '点-SP5.png') +
    spm(240, 140, '27.14', false, '点-SP2.png') +
    spm(370, 96, '31.11', false, '点-SP2.png') +
    spm(390, 200, '44.17', false, '点-SP4.png'),
})

/* ---------- p157 炮击 · 缓存抵 2 T 后点站续 1 T：单一「支付完成」 ---------- */
const p157 = win('p157', {
  head: '炮击',
  tag: '10.1b · 2/3',
  step: 1,
  steplabels: ['发起炮击', '付补给', '战果结算'],
  body:
    `            <div class="kv"><b>需付</b>3 T<span class="r">列 12-16 · 3 枚合计</span></div>\n` +
    acg('<b>点缓存＝先用它</b> 不够再点地图上的 SP 续上，够不够自己看付后行') +
    `            <div class="kv"><b>缓存</b>1 枚<span class="r">抵 2 T</span></div>\n` +
    chips([{ st: 'on', t: 'S' }, { t: 'S' }]) +
    `            <div class="kv"><b>来源</b>缓存 1 ＋ 36.13<span class="r">补 1 T</span></div>\n` +
    `            <div class="kv"><b>付后</b>足额 12-16<span class="r">不补 8-11</span></div>\n`,
  acts: `            <div class="axt"><span>缓存 2 → 1</span><span class="ct">站 5 SP → 4 SP</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">支付完成</div>`,
  extra:
    hxg(273, 90) +
    spm(120, 96, '36.13', true, '点-SP5.png') +
    spm(240, 140, '27.14', false, '点-SP2.png') +
    spm(370, 96, '31.11', false, '点-SP2.png') +
    spm(390, 200, '44.17', false, '点-SP4.png'),
})

/* ---------- p158 炮击 · 成本只 1 T 却花缓存：溢出 1 T 作废 ---------- */
const p158 = win('p158', {
  head: '炮击',
  tag: '10.1b · 2/3',
  step: 1,
  steplabels: ['发起炮击', '付补给', '战果结算'],
  body:
    `            <div class="kv"><b>需付</b>1 T<span class="r">列 ≤2</span></div>\n` +
    acg('<b>一枚缓存也只能抵 2 T</b> 抵不满的部分不退、不找零（21.10）') +
    `            <div class="kv"><b>缓存</b>1 枚<span class="r">溢出 1 T</span></div>\n` +
    chips([{ st: 'on', t: 'S' }, { t: 'S' }]) +
    `            <div class="kv"><b>付后</b>SP 0 T<span class="r">白花 1 T</span></div>\n`,
  acts: `            <div class="axt"><span>站不动</span><span class="ct">省不下这 1 T · 只是换个钱包</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">支付完成</div>`,
  extra:
    hxg(273, 90) +
    spm(120, 96, '36.13', false, '点-SP5.png') +
    spm(240, 140, '27.14', false, '点-SP2.png') +
    spm(370, 96, '31.11', false, '点-SP2.png') +
    spm(390, 200, '44.17', false, '点-SP4.png'),
})

/* ---------- p159 战斗 · 宣布（9.6）：攻方点名 AR ---------- */
const COMBAT_STEPS = ['补给', '宣布', '结算']
const p159 = win('p159', {
  head: '战斗',
  tag: '9.6 · 2/3',
  step: 1,
  steplabels: COMBAT_STEPS,
  body:
    sseg([{ t: '攻方 AR', st: 'on' }, { t: '守方 AR', st: '' }, { t: '地形', st: '' }]) +
    `            <div class="kv"><b>攻方参战</b>3 单位<span class="r">26.13</span></div>\n` +
    acg('<b>点名一枚</b> 每方只能选一个参战单位担任行动值（9.6）') +
    ug([
      { img: '轴-15步兵师.png', st: 'on', b: '3 RE' },
      { img: '轴-106步兵师.png', b: '2 RE' },
      { img: '轴-129步兵师.png', b: '2 RE' },
    ]),
  acts: `            <div class="axt"><span>攻方 点名中</span><span class="ct">守方 待宣布</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">攻方宣布</div>`,
  extra:
    hxg(273, 90) +
    spm(186, 140, '26.13', true, '轴-15步兵师.png') +
    spm(222, 152, '+2', false, '轴-106步兵师.png') +
    spm(274, 90, '', false, '苏-109步兵师.png') +
    spm(318, 108, '+1', false, '苏-20军HQ.png')
})

/* ---------- p160 战斗结算 · 强制战果（9.11）：战果 AL2，只有攻方挨打 ---------- */
const p160 = win('p160', {
  head: '战斗结算',
  tag: '9.11 · 3/3',
  step: 2,
  steplabels: COMBAT_STEPS,
  body:
    sseg([{ t: '强制战果', st: 'on' }, { t: '推进', st: '' }]) +
    `            <div class="kv"><b>需承受</b>2 点<span class="r">攻方 · 已分 1</span></div>\n` +
    acg('<b>战果 AL2</b> 首点已自动落 AR 单位，剩 1 点点自己的单位（9.11b）') +
    `            <div class="kv"><b>守方</b>0 点<span class="r">无战果段</span></div>\n` +
    ug([
      { img: '轴-15步兵师.png', st: 'on', b: '−1' },
      { img: '轴-106步兵师.png', b: '0' },
      { img: '轴-129步兵师.png', b: '0' },
    ]),
  acts: `            <div class="axt"><span>攻方 分配中</span><span class="ct">守方 无战果</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">确认强制战果</div>`,
  extra:
    hxg(273, 90) +
    spm(186, 140, '26.13', true, '轴-15步兵师.png') +
    spm(222, 152, '+2', false, '轴-106步兵师.png') +
    spm(274, 90, '', false, '苏-109步兵师.png') +
    spm(318, 108, '+1', false, '苏-20军HQ.png')
})

/* ---------- p161 战斗结算 · 强制战果（9.11）：战果 Ae2 DL2o3DG，只有守方挨打 ---------- */
const p161 = win('p161', {
  head: '战斗结算',
  tag: '9.11 · 3/3',
  step: 2,
  steplabels: COMBAT_STEPS,
  body:
    sseg([{ t: '强制战果', st: 'on' }, { t: '可选战果', st: '' }, { t: '推进', st: '' }]) +
    `            <div class="kv"><b>攻方</b>无损失<span class="r">e2 只读</span></div>\n` +
    `            <div class="kv"><b>需承受</b>2 点<span class="r">守方 · 已分 1</span></div>\n` +
    acg('<b>战果 DL2o3DG</b> 首点自动落 AR 单位，DG 对全格生效') +
    ug([
      { img: '苏-109步兵师.png', st: 'on', b: '−1' },
      { img: '苏-20军HQ.png', b: '0' },
    ]),
  acts: `            <div class="axt"><span>守方 分配中</span><span class="ct">攻方 已结</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">确认强制战果</div>`,
  extra:
    hxg(273, 90) +
    spm(186, 140, '26.13', true, '轴-15步兵师.png') +
    spm(222, 152, '+2', false, '轴-106步兵师.png') +
    spm(274, 90, '', false, '苏-109步兵师.png') +
    spm(318, 108, '+1', false, '苏-20军HQ.png')
})

/* ---------- p162 战斗结算 · 可选战果（9.10）：战果 AL1o1 Do1，攻方 1 选项 ---------- */
const p162 = win('p162', {
  head: '战斗结算',
  tag: '9.10 · 3/3',
  step: 2,
  steplabels: COMBAT_STEPS,
  body:
    sseg([{ t: '强制战果', st: 'dn' }, { t: '可选战果', st: 'on' }, { t: '推进', st: '' }]) +
    `            <div class="kv"><b>剩余</b>1 点<span class="r">攻方 o1</span></div>\n` +
    acg('<b>先选承受方式</b> 军力记在单位上，撤退记整方各 1 格（9.10a）') +
    `            <div class="dest dest--row">\n              <div class="dest__b on">军力损失</div>\n              <div class="dest__b">撤退格数</div>\n            </div>\n` +
    `            <div class="kv"><b>撤退</b>0 格<span class="r">无消灭</span></div>\n` +
    ug([
      { img: '轴-15步兵师.png', st: 'on', b: '−1' },
      { img: '轴-106步兵师.png', b: '0' },
      { img: '轴-129步兵师.png', b: '0' },
    ]),
  acts: `            <div class="axt"><span>攻方 选承受</span><span class="ct">记军力</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">提交可选战果</div>`,
  extra:
    hxg(273, 90) +
    spm(186, 140, '26.13', true, '轴-15步兵师.png') +
    spm(222, 152, '+2', false, '轴-106步兵师.png') +
    spm(274, 90, '', false, '苏-109步兵师.png') +
    spm(318, 108, '+1', false, '苏-20军HQ.png')
})

/* ---------- p163 战斗结算 · 可选战果（9.10）：战果 Ao1 DL1o2，守方 2 选项记撤退 ---------- */
const p163 = win('p163', {
  head: '战斗结算',
  tag: '9.10 · 3/3',
  step: 2,
  steplabels: COMBAT_STEPS,
  body:
    sseg([{ t: '强制战果', st: 'dn' }, { t: '可选战果', st: 'on' }, { t: '撤退', st: '' }, { t: '推进', st: '' }]) +
    `            <div class="kv"><b>剩余</b>2 点<span class="r">守方 o2</span></div>\n` +
    acg('<b>先选承受方式</b> 军力记在单位上，撤退记整方各 1 格（9.10a）') +
    `            <div class="dest dest--row">\n              <div class="dest__b">军力损失</div>\n              <div class="dest__b on">撤退格数</div>\n            </div>\n` +
    `            <div class="kv"><b>撤退</b>2 格 · 自 27.14<span class="r">无消灭</span></div>\n`,
  acts: `            <div class="axt"><span>守方 选承受</span><span class="ct">记撤退</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">提交可选战果</div>`,
  extra:
    hxg(273, 90) +
    spm(186, 140, '26.13', true, '轴-15步兵师.png') +
    spm(222, 152, '+2', false, '轴-106步兵师.png') +
    spm(274, 90, '', false, '苏-109步兵师.png') +
    spm(318, 108, '+1', false, '苏-20军HQ.png')
})

/* ---------- p164 战斗结算 · 撤退（9.12）：窗内多选单位成组，地图点亮共同合法格，点格同落 ---------- */
const p164 = win('p164', {
  head: '战斗结算',
  tag: '9.12 · 3/3',
  step: 2,
  steplabels: COMBAT_STEPS,
  body:
    sseg([{ t: '强制战果', st: 'dn' }, { t: '可选战果', st: 'dn' }, { t: '撤退', st: 'on' }, { t: '推进', st: '' }]) +
    `            <div class="kv"><b>撤退</b>2 格 · 自 27.14<span class="r">守方 3 单位</span></div>` +
    acg('<b>勾几枚成一组</b> 同组须都满足撤退条件，点亮它们的共同格，点一格整组同落；剩下可另选一格') +
    `            <div class="kv"><b>已选</b>2 枚<span class="r">同落 28.15</span></div>` +
    ug([
      { img: '苏-109步兵师.png', st: 'on', b: '2 格' },
      { img: '苏-145步兵师.png', st: 'on', b: '2 格' },
      { img: '苏-26坦克步兵师.png', b: '待选' },
    ]),
  acts: `            <div class="axt"><span>已选 2 枚 · 同落</span><span class="ct">剩 1 枚 待选格</span></div>` ,
  foot: `<div class="bbtn bbtn--p">确认撤退</div>`,
  extra:
    hxg(348, 140) +
    hxg(372, 96) +
    `<svg class="hxg on" style="left:348px;top:60px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>` +
    spm(274, 90, '', false, '苏-109步兵师.png') +
    spm(292, 106, '＋2', false, '苏-145步兵师.png') +
    spm(236, 126, '＋1', false, '苏-26坦克步兵师.png')
})

/* ---------- p165 战斗结算 · 推进（9.13）：窗内勾单位，点空出的防守格推进 ---------- */
const p165 = win('p165', {
  head: '战斗结算',
  tag: '9.13 · 3/3',
  step: 2,
  steplabels: COMBAT_STEPS,
  body:
    sseg([{ t: '强制战果', st: 'dn' }, { t: '可选战果', st: 'dn' }, { t: '撤退', st: 'dn' }, { t: '推进', st: 'on' }]) +
    `            <div class="kv"><b>推进至</b>27.14<span class="r">点该格</span></div>` +
    acg('<b>先勾单位再点格</b> 窗内勾出要进的枚数，点地图上守方空出的格即全部进入') +
    ug([
      { img: '轴-15步兵师.png', st: 'on', b: '进 27.14' },
      { img: '轴-106步兵师.png', st: 'on', b: '进 27.14' },
      { img: '轴-129步兵师.png', b: '留 26.13' },
    ]),
  acts: `            <div class="axt"><span>已勾 2 枚</span><span class="ct">目标格 已空</span></div>` ,
  foot: `<div class="bbtn bbtn--p">推进并结束</div>`,
  extra:
    `<svg class="hxg on" style="left:273px;top:90px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>` +
    spm(186, 140, '26.13', true, '轴-15步兵师.png') +
    spm(222, 152, '+2', false, '轴-106步兵师.png')
})

/* ---------- p166 战斗结算 · 强制战果整段不出（战果 Ao1 Do1，双方损失都是 0） ---------- */
const p166 = win('p166', {
  head: '战斗结算',
  tag: '9.10 · 3/3',
  step: 2,
  steplabels: COMBAT_STEPS,
  body:
    sseg([{ t: '可选战果', st: 'on' }, { t: '推进', st: '' }]) +
    `            <div class="kv"><b>损失</b>0 / 0<span class="r">Ao1 Do1</span></div>\n` +
    acg('<b>强制战果整段不出</b> 战果只给选项、没给损失，双方直接进可选（9.9）') +
    `            <div class="kv"><b>选项</b>1 点<span class="r">攻方</span></div>\n` +
    `            <div class="kv"><b>损失承受</b>先选方式<span class="r">军力 / 撤退</span></div>\n`,
  acts: `            <div class="axt"><span>攻方 选承受</span><span class="ct">守方 待选</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">提交可选战果</div>`,
  extra:
    hxg(273, 90) +
    spm(186, 140, '26.13', true, '轴-15步兵师.png') +
    spm(222, 152, '+2', false, '轴-106步兵师.png') +
    spm(274, 90, '', false, '苏-109步兵师.png') +
    spm(318, 108, '+1', false, '苏-20军HQ.png')
})

/* ---------- p169 战斗结算 · 守方在强制战果里打光，只剩推进 ---------- */
const p169 = win('p169', {
  head: '战斗结算',
  tag: '9.13 · 3/3',
  step: 2,
  steplabels: COMBAT_STEPS,
  body:
    sseg([{ t: '强制战果', st: 'dn' }, { t: '推进', st: 'on' }]) +
    `            <div class="kv"><b>守方</b>已消灭<span class="r">27.14 空</span></div>\n` +
    acg('<b>强制战果已结完</b> 守方打光、无人可撤，也没有剩余选项（9.11）') +
    `            <div class="kv"><b>推进至</b>27.14</div>\n` +
    `            <div class="kv"><b>突袭</b>本次必须推进</div>\n`,
  acts: `            <div class="axt"><span>守方 无单位</span><span class="ct">目标格 已空</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">推进并结束</div>`,
  extra:
    hxg(273, 90) +
    spm(186, 140, '26.13', true, '轴-15步兵师.png') +
    spm(222, 152, '+2', false, '轴-106步兵师.png')
})

/* ---------- p170 战斗结算 · 攻方被判撤退：撤退页由攻方出，推进整段不出（9.12g-B） ---------- */
const p170 = win('p170', {
  head: '战斗结算',
  tag: '9.12 · 3/3',
  step: 2,
  steplabels: COMBAT_STEPS,
  body:
    sseg([{ t: '强制战果', st: 'dn' }, { t: '可选战果', st: 'dn' }, { t: '撤退', st: 'on' }]) +
    `            <div class="kv"><b>撤退</b>2 格 · 自 26.13<span class="r">攻方 3 单位</span></div>` +
    acg('<b>勾几枚成一组</b> 同组须都满足撤退条件，点亮它们的共同格，点一格整组同落；剩下可另选一格') +
    `            <div class="kv"><b>已选</b>2 枚<span class="r">同落 24.15</span></div>` +
    ug([
      { img: '轴-15步兵师.png', st: 'on', b: '2 格' },
      { img: '轴-106步兵师.png', st: 'on', b: '2 格' },
      { img: '轴-129步兵师.png', b: '待选' },
    ]),
  acts: `            <div class="axt"><span>已选 2 枚 · 同落</span><span class="ct">剩 1 枚 待选格</span></div>` ,
  foot: `<div class="bbtn bbtn--p">确认撤退</div>`,
  extra:
    hxg(120, 236) +
    hxg(68, 148) +
    `<svg class="hxg on" style="left:94px;top:190px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>` +
    spm(162, 166, '＋1', false, '轴-129步兵师.png') +
    spm(210, 152, '＋2', false, '轴-106步兵师.png') +
    spm(186, 132, '', true, '轴-15步兵师.png')
})

/* ---------- p171 战斗结算 · 撤退收尾：落点已齐，9.12e 额外损失与 9.12d 跟随 ---------- */
const p171 = win('p171', {
  head: '战斗结算',
  tag: '9.12e · 3/3',
  step: 2,
  steplabels: COMBAT_STEPS,
  body:
    sseg([{ t: '强制战果', st: 'dn' }, { t: '可选战果', st: 'dn' }, { t: '撤退', st: 'on' }]) +
    `            <div class="kv"><b>落点</b>已齐 · 2 格<span class="r">攻方 3 单位</span></div>` +
    acg('<b>堆叠有 DG</b> 额外损失 1 点，点一枚承受；跟随者随宿主同撤') +
    `            <div class="kv"><b>额外损失</b>1 点<span class="r">点一枚承受</span></div>` +
    ug([
      { img: '轴-15步兵师.png', st: 'on', b: '−1 点' },
      { img: '轴-184装甲营.png', b: '随 15 师' },
      { img: '轴-106步兵师.png', b: '24.15' },
    ]),
  acts: `            <div class="axt"><span>承受 轴-15 师</span><span class="ct">跟随 1 枚</span></div>` ,
  foot: `<div class="bbtn bbtn--p">确认撤退</div>`,
  extra:
    `<svg class="hxg on" style="left:94px;top:190px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>` +
    spm(210, 152, '＋2', false, '轴-106步兵师.png') +
    spm(158, 168, '随', false, '轴-184装甲营.png') +
    spm(186, 132, '', true, '轴-15步兵师.png')
})

/* ---------- p172 战斗结算 · 推进例外：防御格未空 ⇒ 本场不推进（9.12g） ---------- */
const p172 = win('p172', {
  head: '战斗结算',
  tag: '9.12g · 3/3',
  step: 2,
  steplabels: COMBAT_STEPS,
  body:
    sseg([{ t: '强制战果', st: 'dn' }, { t: '可选战果', st: 'dn' }, { t: '撤退', st: 'dn' }, { t: '推进', st: 'on' }]) +
    `            <div class="kv"><b>防御格</b>未空<span class="r">27.14 仍有守方</span></div>` +
    acg('<b>本场不推进</b> 防守格没空出来，这一步只做收束') +
    `            <div class="kv"><b>推进</b>0 枚<span class="r">无可进</span></div>`,
  acts: `            <div class="axt"><span>攻方 · 收束</span><span class="ct">守方 待复核</span></div>` ,
  foot: `<div class="bbtn bbtn--p">结束战斗（不推进）</div>`,
  extra:
    spm(186, 140, '26.13', true, '轴-15步兵师.png') +
    spm(204, 156, '＋2', false, '轴-106步兵师.png') +
    spm(274, 90, '27.14', false, '苏-109步兵师.png') +
    spm(318, 108, '＋1', false, '苏-20军HQ.png')
})

/* ---------- p173 战斗结算 · 推进例外：防御格已空但没有可推进的单位（9.12g-A / 9.12b） ---------- */
const p173 = win('p173', {
  head: '战斗结算',
  tag: '9.12g-A · 3/3',
  step: 2,
  steplabels: COMBAT_STEPS,
  body:
    sseg([{ t: '强制战果', st: 'dn' }, { t: '可选战果', st: 'dn' }, { t: '撤退', st: 'dn' }, { t: '推进', st: 'on' }]) +
    `            <div class="kv"><b>防御格</b>已空<span class="r">27.14 空</span></div>` +
    acg('<b>没有可推进的单位</b> 未付战斗补给、不可移动的都不进（9.12g-A / 9.12b）') +
    `            <div class="kv"><b>可推进</b>0 枚<span class="r">另有 2 枚不可推进</span></div>`,
  acts: `            <div class="axt"><span>攻方 · 无候选</span><span class="ct">收束</span></div>` ,
  foot: `<div class="bbtn bbtn--p">结束战斗（不推进）</div>`,
  extra:
    `<svg class="hxg on" style="left:273px;top:90px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>` +
    spm(186, 140, '26.13', true, '轴-15步兵师.png') +
    spm(204, 156, '＋2', false, '轴-106步兵师.png') +
    spm(168, 164, '＋1', false, '轴-129步兵师.png')
})

/* ---------- p174 战斗结算 · 推进例外：常规战一枚不进，按钮改为结束战斗 ---------- */
const p174 = win('p174', {
  head: '战斗结算',
  tag: '9.12g-D · 3/3',
  step: 2,
  steplabels: COMBAT_STEPS,
  body:
    sseg([{ t: '强制战果', st: 'dn' }, { t: '可选战果', st: 'dn' }, { t: '撤退', st: 'dn' }, { t: '推进', st: 'on' }]) +
    `            <div class="kv"><b>推进至</b>27.14<span class="r">点该格</span></div>` +
    acg('<b>不勾＝不推进</b> 常规战可以一枚不进，突袭才强制') +
    `            <div class="kv"><b>已勾</b>0 枚<span class="r">可推进 3 枚</span></div>` +
    ug([
      { img: '轴-15步兵师.png', b: '不进' },
      { img: '轴-106步兵师.png', b: '不进' },
      { img: '轴-129步兵师.png', b: '不进' },
    ]),
  acts: `            <div class="axt"><span>已勾 0 枚</span><span class="ct">按结束收束</span></div>` ,
  foot: `<div class="bbtn bbtn--p">结束战斗（不推进）</div>`,
  extra:
    `<svg class="hxg on" style="left:273px;top:90px" viewBox="0 0 52 45"><polygon points="13,1 39,1 51,22.5 39,44 13,44 1,22.5"/></svg>` +
    spm(186, 140, '26.13', true, '轴-15步兵师.png') +
    spm(204, 156, '＋2', false, '轴-106步兵师.png') +
    spm(168, 164, '＋1', false, '轴-129步兵师.png')
})

/* ---------- p145 炮击 · 付补给（吃图上补给的第一处） ---------- */
const p145 = win('p145', {
  head: '炮击',
  tag: '10.1b · 2/3',
  step: 1,
  steplabels: ['发起炮击', '付补给', '战果结算'],
  body:
    `            <div class="kv"><b>需付</b>2 T<span class="r">8-11 列</span></div>\n` +
    acg('<b>在地图上点补给站</b> 点一枚声明，再点同一枚取消') +
    `            <div class="kv"><b>来源</b>27.14<span class="r">9 T</span></div>\n` +
    `            <div class="kv"><b>Shells</b>0 枚<span class="r">0 T</span></div>\n` +
    `            <div class="kv"><b>付后</b>7 T</div>\n`,
  acts: `            <div class="axt"><span>来源 已声明</span><span class="ct">可付 4 站</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">支付完成</div>`,
  extra:
    hxg(273, 90) +
    spm(120, 96, '36.13', false, '点-SP5.png') +
    spm(240, 140, '27.14', true, '点-SP2.png') +
    spm(370, 96, '31.11', false, '点-SP2.png') +
    spm(390, 200, '44.17', false, '点-SP4.png'),
})

/* ---------- p146 战斗 · 付补给（攻方全付，守方可只半值） ---------- */
const p146 = win('p146', {
  head: '战斗',
  tag: '9.5 · 1/3',
  step: 0,
  steplabels: ['补给', '宣布', '结算'],
  body:
    `            <div class="kv"><b>需付</b>3 T<span class="r">3 step</span></div>\n` +
    acg('<b>在地图上点补给站</b> 12.4 · 攻方须全额') +
    `            <div class="kv"><b>来源</b>36.13<span class="r">22 T</span></div>\n` +
    `            <div class="kv"><b>付后</b>19 T</div>\n`,
  acts: `            <div class="axt"><span>攻方 全付</span><span class="ct">守方 未付 · 半值</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">用储备</div><div class="bbtn bbtn--p">支付完成</div>`,
  extra:
    hxg(273, 90) +
    spm(120, 96, '36.13', true, '点-SP5.png') +
    spm(240, 140, '27.14', false, '点-SP2.png') +
    spm(370, 96, '31.11', false, '点-SP2.png') +
    spm(390, 200, '44.17', false, '点-SP4.png'),
})

/* ---------- p148 炮击 · 付补给：改选编内卡车上的 SP ---------- */
const p148 = win('p148', {
  head: '炮击',
  tag: '10.1b · 2/3',
  step: 1,
  steplabels: ['发起炮击', '付补给', '战果结算'],
  body:
    `            <div class="kv"><b>需付</b>2 T<span class="r">8-11 列</span></div>\n` +
    acg('<b>点站，或点本编队的编内卡车</b> 卡上的 SP 不卸载（13.2g-A）') +
    `            <div class="kv"><b>来源</b>编内卡车 27.14<span class="r">4 T</span></div>\n` +
    `            <div class="kv"><b>付后</b>2 T</div>\n`,
  acts: `            <div class="axt"><span>站 3 站可付</span><span class="ct">卡车 本编队独用 · 13.2g-B</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">支付完成</div>`,
  extra:
    hxg(273, 90) +
    spm(120, 96, '36.13', false, '点-SP5.png') +
    spm(240, 140, '1 SP', true, '点-Truck2.png') +
    spm(370, 96, '31.11', false, '点-SP2.png') +
    spm(390, 200, '44.17', false, '点-SP4.png'),
})

/* ---------- p149 修建 · 付补给：简易机场 1 SP/级 ---------- */
const p149 = win('p149', {
  head: '修建',
  tag: '15.2 · 付补给',
  step: 1,
  steplabels: ['目标格', '付补给'],
  body:
    `            <div class="kv"><b>需付</b>1 SP<span class="r">1 级</span></div>\n` +
    acg('<b>在地图上点补给站</b> 须施工者可达') +
    `            <div class="kv"><b>来源</b>44.17<span class="r">16 T</span></div>\n` +
    `            <div class="kv"><b>付后</b>12 T</div>\n`,
  acts: `            <div class="axt"><span>来源 已声明</span><span class="ct">可付 4 站</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">支付完成</div>`,
  extra:
    hxg(273, 90) +
    spm(120, 96, '36.13', false, '点-SP5.png') +
    spm(240, 140, '27.14', false, '点-SP2.png') +
    spm(370, 96, '31.11', false, '点-SP2.png') +
    spm(390, 200, '44.17', true, '点-SP4.png'),
})

/* ---------- p150 整备 · 付补给：每基地 1 T ---------- */
const p150 = win('p150', {
  head: '整备',
  tag: '15.1 · 付补给',
  step: 1,
  steplabels: ['选基地', '付补给'],
  body:
    `            <div class="kv"><b>需付</b>1 T</div>\n` +
    acg('<b>在地图上点补给站</b> 盒内整备 0 T，不在此步') +
    `            <div class="kv"><b>来源</b>36.13<span class="r">20 T</span></div>\n` +
    `            <div class="kv"><b>付后</b>19 T</div>\n`,
  acts: `            <div class="axt"><span>来源 已声明</span><span class="ct">本回合 已整备 2 架</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">支付完成</div>`,
  extra:
    hxg(273, 90) +
    spm(120, 96, '36.13', true, '点-SP5.png') +
    spm(240, 140, '27.14', false, '点-SP2.png') +
    spm(370, 96, '31.11', false, '点-SP2.png') +
    spm(390, 200, '44.17', false, '点-SP4.png'),
})
const p147 = win('p147', {
  head: '工事',
  tag: '16.0b · 付补给',
  step: 1,
  steplabels: ['目标格', '付补给'],
  body:
    `            <div class="kv"><b>需付</b>2 SP<span class="r">1 级</span></div>\n` +
    acg('<b>在地图上点补给站</b> 装载中的 SP 也算站') +
    `            <div class="kv"><b>来源</b>31.11<span class="r">8 T</span></div>\n` +
    `            <div class="kv"><b>付后</b>0 T</div>\n`,
  acts: `            <div class="axt"><span>来源 已声明</span><span class="ct">本站 刚好够</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">支付完成</div>`,
  extra:
    hxg(273, 90) +
    spm(120, 96, '36.13', false, '点-SP5.png') +
    spm(240, 140, '27.14', false, '点-SP2.png') +
    spm(370, 96, '31.11', true, '点-SP2.png') +
    spm(390, 200, '44.17', false, '点-SP4.png'),
})

/* ---------- p135 低空扫射 · 任务结算 ---------- */
const p135 = win('p135', {
  head: '低空扫射',
  tag: '14.7d · 2/3',
  step: 1,
  steplabels: STEPS,
  body:
    sseg([
      { t: '拦截', st: 'sk' },
      { t: '防空', st: 'sk' },
      { t: '战果', st: 'on' },
    ]) +
    `            <div class="kv"><b>目标格</b>27.14<span class="r">敌 1 单位</span></div>\n` +
    `            <div class="kv"><b>编成</b>Ju.87b × 1<span class="r">单机</span></div>\n` +
    `            <div class="kv"><b>观察员</b>在位</div>\n` +
    `            <div class="kv"><b>掷骰</b>5<span class="r">命中 1 步</span></div>\n` +
    `            <div class="kv"><b>不兼破交</b>本次未兼</div>\n`,
  acts: `            <div class="axt"><span>结果 命中 1 步</span><span class="ct">敌 1 单位</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">确认结算</div>`,
  extra: hxg(273, 90),
})

/* ---------- p136 破交 · 任务结算 ---------- */
const p136 = win('p136', {
  head: '破交',
  tag: '14.8 · 2/3',
  step: 1,
  steplabels: STEPS,
  body:
    sseg([
      { t: '拦截', st: 'sk' },
      { t: '防空', st: 'sk' },
      { t: '破交', st: 'on' },
    ]) +
    `            <div class="kv"><b>目标格</b>44.17<span class="r">铁路</span></div>\n` +
    `            <div class="kv"><b>编成</b>He.111 × 1<span class="r">12/183</span></div>\n` +
    `            <div class="kv"><b>同格防空</b>0</div>\n` +
    `            <div class="kv"><b>掷骰</b>4<span class="r">成 1</span></div>\n` +
    `            <div class="kv"><b>战果</b>运输破坏标记</div>\n`,
  acts: `            <div class="axt"><span>结果 落标记 1</span><span class="ct">44.17</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">确认结算</div>`,
  extra: hxg(273, 90),
})

/* ---------- p137 空运 · 任务结算 ---------- */
const p137 = win('p137', {
  head: '空运',
  tag: '14.9 · 2/3',
  step: 1,
  steplabels: STEPS,
  body:
    sseg([{ t: '拦截', st: 'sk' }, { t: '卸货', st: 'on' }]) +
    `            <div class="kv"><b>卸载格</b>36.13<span class="r">简易机场</span></div>\n` +
    `            <div class="kv"><b>货物</b>1 T SP ＋ 1 单位<span class="r">货舱 1 T</span></div>\n` +
    stepRow('装载 SP（T）', 1, '') +
    `            <div class="kv"><b>超限</b>未超</div>\n` +
    chk(false, '超限时运输机全部留在目的地并转非激活'),
  acts: `            <div class="axt"><span>卸 36.13</span><span class="ct">载 1 T ＋ 1 单位</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">确认卸载</div>`,
})

/* ---------- p138 空投 · 任务结算 ---------- */
const p138 = win('p138', {
  head: '空投',
  tag: '14.10 · 2/3',
  step: 1,
  steplabels: STEPS,
  body:
    sseg([{ t: '拦截', st: 'sk' }, { t: '投放', st: 'on' }]) +
    `            <div class="kv"><b>投放格</b>44.17<span class="r">无敌方地面单位</span></div>\n` +
    `            <div class="kv"><b>计划 / 执行</b>5 → 7<span class="r">早 ≥2</span></div>\n` +
    `            <div class="kv"><b>逐件检定</b>2 骰<span class="r">已掷 2 件</span></div>\n` +
    `            <div class="kv"><b>落点</b>44.17<span class="r">散落 0</span></div>\n` +
    `            <div class="kv"><b>损失</b>0 件</div>\n`,
  acts: `            <div class="axt"><span>投成 2 件</span><span class="ct">散落 0</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">确认投放</div>`,
  extra: hxg(273, 90),
})

/* ---------- p139 战机扫荡 · 任务结算（主动上门空战：只有拦截与空战两段） ---------- */
const p139 = win('p139', {
  head: '战机扫荡',
  tag: '14.6 · 2/3',
  step: 1,
  steplabels: STEPS,
  body:
    sseg([{ t: '拦截', st: 'dn' }, { t: '空战', st: 'on' }]) +
    `            <div class="kv"><b>拦截</b>无 · 敌机即迎战</div>\n` +
    `            <div class="kv"><b>目标格</b>19.28<span class="r">敌 2 架激活</span></div>\n` +
    `            <div class="kv"><b>我方</b>Bf.110 × 2<span class="r">ACV 3 · 3</span></div>\n` +
    `            <div class="kv"><b>迎战</b>IL.2 × 1</div>\n` +
    `            <div class="kv"><b>交手</b>修 2 ＋ 3 − 2 ＝ 7</div>\n` +
    `            <div class="kv"><b>战果</b>击落 1 架<span class="r">我损 0</span></div>\n`,
  acts: `            <div class="axt"><span>击落 1</span><span class="ct">我损 0</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">确认空战</div>`,
  extra: hxg(273, 90),
})

/* ---------- p140 基地转移 · 选择编队（转场任务的双倍航程） ---------- */
const p140 = win('p140', {
  head: '基地转移',
  tag: '14.11 · 1/3',
  step: 0,
  steplabels: STEPS,
  body:
    `            <div class="kv"><b>航程上限</b>88<span class="r">44 × 2</span></div>\n` +
    grp('27.14', '3 级') +
    row([
      { img: '轴-Bf109f-F.png', on: true, d: '1/44' },
      { img: '轴-Bf109f-F.png', on: true, d: '1/44' },
    ]) +
    grp('31.11', '2 级') +
    row([{ img: '轴-Ju88-F.png', d: '12/106' }]),
  acts: `            <div class="axt"><span>转移 2 架</span><span class="ct">上限 88</span></div>\n`,
  foot: `<div class="bbtn bbtn--g">取消本次任务</div><div class="bbtn bbtn--p">选目标基地</div>`,
  extra: hxg(273, 90) + apt(300, 120, true, '31.11') + apt(96, 78, false, '27.14'),
})

/* ---------- p141 拦截 · 任务结算（防守方：应答之后只结算空战） ---------- */
const p141 = win('p141', {
  head: '拦截',
  tag: '14.5 · 2/3',
  step: 1,
  steplabels: STEPS,
  side: '苏',
  body:
    sseg([{ t: '应答', st: 'dn' }, { t: '空战', st: 'on' }]) +
    `            <div class="kv"><b>来袭</b>Ju.52 × 1<span class="r">任务格 36.13</span></div>\n` +
    `            <div class="kv"><b>拦截机</b>Yak 4 × 1</div>\n` +
    row([
      { img: '苏-Yak4-F.png', on: true, d: '27/0' },
      { img: '轴-Ju52-F.png', off: true, d: '0/62' },
    ]) +
    `            <div class="kv"><b>交手</b>修 2 ＋ 1 − 0 ＝ 8</div>\n` +
    `            <div class="kv"><b>结果</b>击落<span class="r">我损 0</span></div>\n`,
  acts: `            <div class="axt"><span>击落 1</span><span class="ct">来袭货未卸</span></div>\n`,
  foot: `<div class="bbtn bbtn--p">确认空战</div>`,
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
const p142 = replFrame(
  'p142',
  'p142 · 当日援军：落下即原地压暗',
  '窗里这些是判定出来等玩家放的：放两枚到地图，那两张<b>不抽走、不重排</b>，原地压暗。',
  ['轴-129步兵师', '轴-15步兵师'],
)
const p143 = replFrame(
  'p143',
  'p143 · 点压暗那张＝该枚回窗',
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
      <p class="cap"><b>p129 · 任务结算（2/3）①拦截应答：先等对手开口</b>
        第二步不让人回头改选项，但里面是<b>分段的</b>：内容上方那一条细分段条就是进度（拦截 → 防空 → 战果），点亮＝正在这一段，打勾＝已过，划掉＝本任务不适用。第一段只问一件事——拦截方答不答；资格由引擎按 14.4c 巡逻区判（这里巡逻区内有 IL.2 × 1），一次一架，14.5 不强制。</p>
${p129}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p130 · 任务结算 ②拦截空战：双方飞机都列出来</b>
        对手一应答，这一段就地换成空战：<b>我方任务机与拦截机各一排</b>，迎战机由任务方点名一架（14.3e-B，任意一架，通常点 ACV 最高的）；读数只有一行「修 2 ＋ 我方 ACV − 对方 ACV」。赢＝拦截机被击落、任务继续；不赢＝本次任务就此收，直接转返航。</p>
${p130}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p131 · 任务结算 ③防空：战果自动应用，不另开窗</b>
        没有应答就把第一段划掉，直接到防空：14.4 两骰加修正，命中就按规则把损失落到守方单位上（守方选哪一枚由引擎记录），这一段玩家只读。<b>防空有战果也留在同一扇窗里</b>，不弹第二层。</p>
${p131}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p132 · 任务结算 ④战果只是 DG：全窗只剩一枚确认</b>
        10.0a 的结果如果是 <b>DG</b>（或没有可分的兵力损失），这一段<b>没有任何交互</b>——目标格全部战斗单位进 DG、标记自动落，底部就一枚「确认任务结算」。不摆步进器、不摆次级按钮，点一下就结束。</p>
${p132}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p133 · 任务结算 ⑤战果带兵力损失：扣兵力也在这扇窗里</b>
        结果带步数（这里「损失 2 步 并 DG」）才长出交互：<b>由守方点承受单位</b>，每点一枚就按军力递减（4 → 3、3 → 2），步数对不上就不给确认；底部次按钮留一条「由引擎代分」，不想点也能过。</p>
${p133}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p134 · 返航（3/3）：三个目的地横排，点完即压暗</b>
        第三步只做一件事——<b>指定落点</b>，三枚按钮<b>左右并排</b>：「返回基地」回出发地、「地图外盒」航程够就能入盒、「转场」降落别的机场。点哪一枚，当前选中那架就<b>压暗＝落点已定</b>（卡的左上角标出落点格号），还没定的仍亮着；全部定完才点确认。</p>
${p134}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p144 · 返航：点压暗的飞机＝重选落点</b>
        压暗不是锁死——<b>再点一下压暗的飞机，它就恢复白框＝重新待选</b>，三枚落点按钮回到无高亮，换一枚重新指定；另一架已定的仍压暗。<b>只有点「确认目的地」之后，飞机才真正进入目的地，窗口同时结束</b>；在此之前落点变动都只停在窗口里。</p>
${p144}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p135 · 低空扫射（14.7d）· 任务结算：同一套分段</b>
        低空扫射也先过拦截、再防空，只是它单机（14.7d-B）、要观察员（10.0b），最后一段报命中步数并回显「本次不兼破交 14.7d-D」。</p>
${p135}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p136 · 破交（14.8）· 任务结算：最后一段换成破交战果</b>
        战果不是伤亡而是<b>运输破坏标记</b>（14.8c），目标必须是铁路格；同格防空为 0 时那一段直接划掉、14.4 不掷。</p>
${p136}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p137 · 空运（14.9）· 任务结算：只剩拦截与卸货两段</b>
        运输机落自家基地，防空那一段不存在；结算段报卸载格、货物 n T ＋ m 单位、装载 SP 步进器（14.9a 机型印值），以及超限那一条例外 14.9f。</p>
${p137}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p138 · 空投（14.10）· 任务结算：拦截与投放两段</b>
        计划 / 执行回合的差先亮 14.10b 的 ≥2；落地<b>逐件 2 骰</b>，这一段只报投成几件、散落几件、损失几件。</p>
${p138}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p139 · 战机扫荡（14.6）· 任务结算：只有空战一段</b>
        扫荡不打对地，结算段就是一场空战：我方 ACV、迎战机取 ACV 最高、修 2 骰 ＋ ACV 差；「对地 不掷」明写，免得玩家等一轮轰炸结果。</p>
${p139}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p140 · 基地转移（14.11）· 选择编队：这里才翻倍</b>
        转场任务与返航里的「转场」不是一回事：转场任务按 14.11 走<b>双倍航程</b>（44 × 2 ＝ 88），返航里的普通降落只到航程本身（44）。第一步仍是按所在格分栏选机。</p>
${p140}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p141 · 拦截（14.5）· 任务结算：应答已过，只剩空战</b>
        归防守方：应答段打勾在前，这一段只结算 14.3e-B 的点名空战——拦截机 Yak 4 对来袭货机 Ju.52，击落即止；放弃就是「不拦截」。</p>
${p141}
    </div>
` +
  p142 +
  p143 +
  `    <div class="wrap">
      <p class="cap"><b>p145 · 炮击（10.1b）· 付补给：地图点站，窗里三行数</b>
        吃图上补给的地方都长成这一条：<b>需付 → 在地图上点补给站 → 来源持仓 → 付后余额</b>，主按钮只写实际数字。炮兵按<b>初始列</b>付（8-11 列 2 T），Shells 先抵（21.10）；站就是图上的 SP 算子，点一枚声明、再点同一枚取消。</p>
${p145}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p146 · 战斗（9.5 / 12.4）· 付补给：同一支付条，攻方须全额</b>
        攻方每 step 1 T（3 单位付 3 T），<b>来源不足就不能攻</b>，所以主按钮是「付 3 T」、次按钮只有「用储备」（12.10）；守方那一侧同一位置换成「不付 · 半值防御」，不另做一扇窗。</p>
${p146}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p147 · 工事（16.0b）· 付补给：按 SP 计价也是同一支付条</b>
        工事（Hedgehog）每级 2 SP，仍是在<b>地图上点补给站</b>声明来源，窗里只报数：来源行与付后行照旧折算成 T（1 SP ＝ 4 T）；付光则<b>站空、标记移除</b>（12.1c）。修建机场、改装飞机、补给阶段的恢复与喂食都套这一条，只是需付那一行换成自己的计价单位。</p>
${p147}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p148 · 炮击 · 付补给：改选编内卡车上的 SP</b>
        同一条支付条，来源不止补给站：<b>编内卡车上的 SP 也是图上具象的补给</b>（12.1b「任何含 SP 的位置」，装载中的 SP 不必先卸载），点那辆带载的卡车即可声明。可用范围比站窄——<b>只有同一多单位编队的单位能吃</b>（13.2g-B），且编内卡车永远不能在地图上卸载（13.2g-A），所以只能在付款这一步直接扣。</p>
${p148}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p149 · 修建（15.2）· 付补给：简易机场每级 1 SP</b>
        修建、工事、整备三处只是「需付」的计价不同（1 SP/级、2 SP/级、1 T/基地），点站、报数、付后三行完全同一套；这一帧选 44.17，付 1 SP 后本站仍剩 3 SP，不触发站空。</p>
${p149}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p150 · 整备（15.1）· 付补给：每基地 1 T</b>
        整备的「选基地」在图上点，付款仍回这一条：需付 1 T、来源报站与持仓、付后报余额。盒内整备（容量无限、0 T）不进这一步，所以提示行写明「盒内整备不在此步」，避免玩家在盒里找站。</p>
${p150}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p151 · 炮击（10.1a）· 发起炮击：只定目标格与参炸单位</b>
        炮击只有三窗：<b>发起炮击 → 付补给 → 战果结算</b>，中间不设「横移」「掷骰」两步手动确认——点完「付 2 T」之后地形按对防守方最有利自动取、观察员与短程合并横移、2 骰一并掷掉，玩家直接看结果。参炸单位仍按 10.0e-B 点一枚加入、不拆分、不低于印值。</p>
${p151}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p153 · 炮击（10.0a）· 战果结算：谁的点数谁点选</b>
        这一窗只报三行：横移后的列、骰面、结果。<b>承受损失的单位由「目标格内单位更多的玩家」点选</b>（平局归主位），不是发起炮击的一方——被炮击方自己的单位自己挑哪个挨打，点一下图扣 1 点，扣满结果点数为止；DG 对全格自动生效，不点。</p>
${p153}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p154 · 补给阶段（12.6c）· 选单位：单位从左到右、从上到下</b>
        先把本阶段要喂的战斗单位铺成一张网格（左到右、上行到下行的阅读顺序，一行七个），点一个就进入它自己的付补给，付过的压暗；动作带报「已付几个」，底边写「按 RE 升序」——12.6c 是按剩余 T 自前向后分配，先喂 RE 小的才不浪费。吃不吃永远是自愿（12.6c 游戏说明「永不强迫」）。</p>
${p154}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p155 · 补给阶段（12.6c）· 付补给：只算这个单位够得着的站</b>
        同一张支付条，但可达是**逐单位**算（12.3a 直拖 5 MP ∪ 12.3b HQ 投递，supply-phase.ts:161），所以同一扇窗换个单位，来源行就会换站；卡车上的 SP 仍是本编队独用（13.2g-B）。需付按累计 RE 折：每 2 RE 1 T、上取整（trace-supply.ts:1567）。</p>
${p155}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p156 · 炮击（10.1b / 21.10）· 付补给：用补给缓存抵付</b>
        补给缓存（专规 1.7 ← 通规 21.10）两种用法之一：**Shells**，一枚抵 2 T 的炮兵轰炸成本，降不到 0 不找零、溢出作废，且 HQ 不在追溯补给里也能用。点一枚缓存方块即花（默认花，再点取消），不够的部分再点地图上的 SP 续差；主按钮永远是同一枚「支付完成」，不随支出改写，也不出「付 X T」分叉。另一种用法 **Forage** 只在补给阶段、且只在该 HQ 被切断补给的第一个回合可用，所以不进这扇窗。</p>
${p156}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p157 · 炮击（10.1b / 21.10）· 缓存抵 2 T：补 1 T 打足额，或只打降列</b>
        三枚炮兵合计 3 T（12-16 列）；一枚缓存只抵 2 T。补 1 T 就把足额打满；不补就按 2 T 能付的最高列打——21.10 的「部分火力」，右读数写「不补 8-11」。两种都只在图上动手：点缓存、点 36.13 续差，主按钮同一枚「支付完成」。</p>
${p157}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p158 · 炮击 · 成本只 1 T 却用缓存：溢出 1 T 作废</b>
        21.10 一枚缓存抵 2 T、不找零。这笔只需 1 T（列 ≤2），花一枚缓存也只抵 1 T，另 1 T 白扔——不是省钱，只是换了个钱包。主按钮仍是同一枚「支付完成」，靠「付后」行写「白花 1 T」把账说清，玩家自己决定动不动这枚缓存。</p>
${p158}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p159 · 战斗（9.6）· 宣布：攻方点名 AR 单位</b>
        战斗三窗——补给 / 宣布 / 战斗结算。宣布窗三段：攻方 AR、守方 AR、地形；每方点一枚参战单位担任行动值（9.6），点中的贴白框，其余留在原位不摆灰。</p>
${p159}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p160 · 结算（9.11）· 强制战果：战果 AL2，只有攻方挨打</b>
        战果码 AL2 只给攻方 2 点、守方空——所以这扇窗里只有攻方有强制战果段，守方一行「0 点 · 无战果段」就够。首点自动落 AR 单位（9.11b），窗里报到「已分 1」，剩 1 点点自己单位。</p>
${p160}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p161 · 结算（9.11）· 强制战果：战果 Ae2 DL2o3DG，只有守方挨打</b>
        反过来 Ae2 DL2o3DG：攻方只拿 e2 剥削标记、没有损失，守方 2 点 + 3 选项 + DG。守方这一页同样把单位摆进窗里点选，DG 由全格自动承担、不用点。</p>
${p161}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p162 · 结算（9.10）· 可选战果：战果 AL1o1 Do1，攻方 1 选项</b>
        强制战果那 1 点已自动落在 AR 单位上，所以它打完勾就直接进可选：攻方剩 1 个 o，先选承受方式（军力 / 撤退），再落到单位上；守方的 o1 排在自己那一轮。</p>
${p162}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p163 · 结算（9.10）· 可选战果：战果 Ao1 DL1o2，守方 2 选项全记撤退</b>
        守方这一轮剩 2 个 o，选「撤退格数」后整方各退 1 格 × 2＝2 格；窗里报格数与「无消灭」，提交后进撤退段选落点。</p>
${p163}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p164 · 结算（9.12）· 撤退：窗内多选成组，点亮共同格，点格同落</b>
        同格的撤退单位都必须满足撤退条件，但可以拆组：窗里勾两枚＝一组，地图只点亮这两枚共同合法的落点（虚线），点其中一格这组一起落进去（实线环）；剩下一枚再勾一次、换另一个格落。格数＝该方剩余选项数，落点须背离参战敌军（9.12c），无合法落点写明「确认后该单位被消灭」（9.12b）。</p>
${p164}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p165 · 结算（9.13）· 推进：窗内勾单位，点空出的防守格</b>
        推进只属于攻方（9.12g-A）：窗里勾出要进的枚数，地图上守方空出的格加实线环，点它＝勾中的单位全部进入，无需额外 MP。常规战可以一枚不进，突袭才强制推进。守方在这一步是只读的「对方正在处理战后推进」。</p>
${p165}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p166 · 结算：战果 Ao1 Do1，强制战果整段不出</b>
        战果表也会给出「只给选项、不给损失」的格（Ao1 Do1）：双方损失都是 0，强制战果整段不出现，段条直接从可选战果开始，窗里只报「损失 0 / 0、选项 1 点」。</p>
${p166}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p169 · 结算：守方在强制战果里打光，只剩推进</b>
        守方单位在强制战果阶段就被打到 0，没有剩余选项、也没有人可撤 ⇒ 可选与撤退两段都不出现，段条只剩推进；突袭仍是强制推进，按钮不给跳过键。</p>
${p169}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p170 · 结算（9.12）· 攻方被判撤退：这页出给攻方，推进整段不出</b>
        撤退页不属于固定一方：被判撤退的是谁，就由谁在窗里选单位成组、点格落位，另一方只读「对方正在选择撤退落点」。攻方选了撤退（9.12g-B）之后就无法推进，所以段条只剩三段；突袭的撤退同样先落位再收束。</p>
${p170}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p171 · 结算（9.12e / 9.12d）· 撤退收尾：落点已齐后还有两件事</b>
        落点全选齐后窗里不换页：堆叠里撤退前已是 DG 的单位要额外吃 1 点损失（9.12e），谁承受由拥有者在窗内点；同格未参战的战斗单位或编内卡车勾上即随宿主同撤（9.12d），其余非战斗单位一律留原格。两件都处理完才出「确认撤退」。</p>
${p171}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p172 · 结算（9.12g）· 推进例外一：防御格未空</b>
        防御格里还有守方单位（没打光、也没撤走）⇒ 这一场根本没有可进的格，推进段只做收束：窗里报「防御格 未空」与「0 枚可进」，按钮从「推进并结束」改成「结束战斗（不推进）」，不摆任何目标环。</p>
${p172}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p173 · 结算（9.12g-A / 9.12b）· 推进例外二：格空了但没人能进</b>
        防御格已空，攻方却一枚都进不去：未付战斗补给的（9.12g-A，含战斗值为零者）与任何模式下都不可移动的（9.12b）都不在候选里。窗里只报「可推进 0 枚 / 另有 2 枚不可推进」，不摆灰算子；按钮同样落到「结束战斗（不推进）」。</p>
${p173}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p174 · 结算（9.12g-D）· 推进例外三：常规战一枚不进</b>
        常规战斗的推进是「如果有的话」——拥有者可以不进任何一枚。窗里勾选全空时按钮文案随之变成「结束战斗（不推进）」；突袭不适用这条，必须推进（p169 的突袭口径）。</p>
${p174}
    </div>
`
fs.writeFileSync(DIR + '/mockup-v32.html', src.replace('</body>', css + frames + '</body>'), 'utf8')
console.log('ok')
