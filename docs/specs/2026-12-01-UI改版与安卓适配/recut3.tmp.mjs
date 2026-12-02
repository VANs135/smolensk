import fs from 'node:fs'
const p = 'gen-v32.mjs'
let t = fs.readFileSync(p, 'utf8')

// ---- 生成语法安全的 body ----
const kv = (k, v, r) => [
  '    `            <div class="kv"><b>' + k + '</b>' + v + (r ? '<span class="r">' + r + '</span>' : '') + '</div>\\n`',
]
const seg = (names, on) =>
  ['    sseg([' + names.map((s, i) => "{ t: '" + s + "', st: '" + (i < on ? 'dn' : i === on ? 'on' : '') + "' }").join(', ') + ']) +']
const acg = (s) => ["    acg('" + s + "') +"]

const map5 = (withDef) => [
  '    hxg(273, 90) +',
  "    spm(186, 140, '26.13', true, '轴-15步兵师.png') +",
  "    spm(222, 152, '+2', false, '轴-106步兵师.png')" + (withDef ? ' +' : ''),
  ...(withDef
    ? [
        "    spm(282, 96, '27.14', false, '苏-109步兵师.png') +",
        "    spm(318, 108, '+1', false, '苏-20军HQ.png')",
      ]
    : []),
]

const mkFrame = (id, head, tag, bodyLines, acts, foot, extraLines) => {
  const body = bodyLines.slice(0, -1).map((l) => (l.endsWith(',') ? l : l + ' +')).join('\n') + '\n' + bodyLines[bodyLines.length - 1].replace(/ \+$/, '') + ',\n'
  return (
    "const " + id + " = win('" + id + "', {\n" +
    "  head: '" + head + "',\n  tag: '" + tag + "',\n  step: 2,\n  steplabels: COMBAT_STEPS,\n  body:\n" +
    body +
    '  acts: `            <div class="axt">' + acts + '</div>\\n`,\n' +
    '  foot: `<div class="bbtn ' + foot[0] + '">' + foot[1] + '</div>`,\n  extra:\n' +
    extraLines.join('\n') + '\n})\n\n'
  )
}

const SEG4 = ['强制战果', '可选战果', '撤退', '推进']
const uAxis = [
  "    ug([\n      { img: '轴-15步兵师.png', st: 'on', b: '−1' },\n      { img: '轴-106步兵师.png', b: '−1' },\n      { img: '轴-129步兵师.png', b: '0' },\n    ]) ,",
]
const uSov = [
  "    ug([\n      { img: '苏-109步兵师.png', st: 'on', b: '−1' },\n      { img: '苏-20军HQ.png', b: '0' },\n    ]) ,",
]

let frames =
  '/* ---------- p159 战斗 · 宣布（9.6）：攻方点名 AR 单位 ---------- */\n' +
  "const COMBAT_STEPS = ['补给', '宣布', '结算']\n" +
  "const p159 = win('p159', {\n  head: '战斗',\n  tag: '9.6 · 2/3',\n  step: 1,\n  steplabels: COMBAT_STEPS,\n  body:\n" +
  "    sseg([{ t: '攻方 AR', st: 'on' }, { t: '守方 AR', st: '' }, { t: '地形', st: '' }]) +\n" +
  '    `            <div class="kv"><b>攻方参战</b>3 单位<span class="r">26.13</span></div>\\n` +\n' +
  "    acg('<b>点名一枚</b> 每方只能选一个参战单位担任行动值（9.6）') +\n" +
  "    ug([\n      { img: '轴-15步兵师.png', st: 'on', b: '3 RE' },\n      { img: '轴-106步兵师.png', b: '2 RE' },\n      { img: '轴-129步兵师.png', b: '2 RE' },\n    ]) ,\n" +
  '  acts: `            <div class="axt"><span>攻方 点名中</span><span class="ct">守方 待宣布</span></div>\\n`,\n' +
  '  foot: `<div class="bbtn bbtn--p">攻方宣布</div>`,\n  extra:\n' + map5(true).join('\n') + '\n})\n\n'

frames +=
  '/* ---------- p160 战斗结算 · 强制战果（9.11）：攻方视角，窗内点自己的单位 ---------- */\n' +
  mkFrame(
    'p160',
    '战斗结算',
    '9.11 · 3/3',
    [
      ...seg(SEG4, 0),
      ...kv('需承受', '2 点', '攻方'),
      ...acg('<b>点一枚本方单位</b> 一下扣 1 点，点满为止（9.11a）'),
      ...kv('首点', '已自动', 'AR −1'),
      ...kv('已分', '0 点', ''),
      ...uAxis,
    ],
    '<span>攻方 分配中</span><span class="ct">守方 待分配</span>',
    ['bbtn--p', '确认强制战果'],
    map5(true),
  )

frames +=
  '/* ---------- p161 战斗结算 · 强制战果（9.11）：守方视角，攻方只留一行 ---------- */\n' +
  mkFrame(
    'p161',
    '战斗结算',
    '9.11 · 3/3',
    [
      ...seg(SEG4, 0),
      ...kv('攻方已结算', '损失 3 点', '只读'),
      ...kv('需承受', '2 点', '守方'),
      ...acg('<b>点一枚本方单位</b> 一下扣 1 点，点满为止（9.11a）'),
      ...kv('已分', '0 点', ''),
      ...uSov,
    ],
    '<span>守方 分配中</span><span class="ct">攻方 已结算</span>',
    ['bbtn--p', '确认强制战果'],
    map5(true),
  )

frames +=
  '/* ---------- p162 战斗结算 · 可选战果（9.10）：攻方，先选怎么承受 ---------- */\n' +
  mkFrame(
    'p162',
    '战斗结算',
    '9.10 · 3/3',
    [
      ...seg(SEG4, 1),
      ...kv('剩余', '1 点', '攻方'),
      ...acg('<b>先选承受方式</b> 军力记在单位上，撤退记整方各 1 格（9.10a）'),
      '    `            <div class="dest dest--row">\\n              <div class="dest__b on">军力损失</div>\\n              <div class="dest__b">撤退格数</div>\\n            </div>\\n` +',
      ...kv('撤退', '0 格', ''),
      ...kv('将被消灭', '无', ''),
      ...uAxis,
    ],
    '<span>攻方 选承受</span><span class="ct">记军力</span>',
    ['bbtn--p', '提交可选战果'],
    map5(true),
  )

frames +=
  '/* ---------- p163 战斗结算 · 可选战果（9.10）：守方，改记撤退 ---------- */\n' +
  mkFrame(
    'p163',
    '战斗结算',
    '9.10 · 3/3',
    [
      ...seg(SEG4, 1),
      ...kv('剩余', '1 点', '守方'),
      ...acg('<b>先选承受方式</b> 军力记在单位上，撤退记整方各 1 格（9.10a）'),
      '    `            <div class="dest dest--row">\\n              <div class="dest__b">军力损失</div>\\n              <div class="dest__b on">撤退格数</div>\\n            </div>\\n` +',
      ...kv('撤退', '1 格', ''),
      ...kv('将被消灭', '无', ''),
    ],
    '<span>守方 选承受</span><span class="ct">记撤退</span>',
    ['bbtn--p', '提交可选战果'],
    map5(true),
  )

frames +=
  '/* ---------- p164 战斗结算 · 撤退（9.12）：只有撤退的那一方有这页 ---------- */\n' +
  mkFrame(
    'p164',
    '战斗结算',
    '9.12 · 3/3',
    [
      ...seg(SEG4, 2),
      ...kv('撤退', '2 格', '守方'),
      ...acg('<b>点一格落点</b> 不选即沿用默认方向'),
      "    dest([{ t: '26.14' }, { t: '27.13', on: true }, { t: '28.13' }], true),\n",
    ],
    '<span>已选 27.13</span><span class="ct">点灰可重选</span>',
    ['bbtn--p', '确认撤退'],
    map5(true),
  )

frames +=
  '/* ---------- p165 战斗结算 · 推进（9.13）：只有攻方有这页 ---------- */\n' +
  mkFrame(
    'p165',
    '战斗结算',
    '9.13 · 3/3',
    [
      ...seg(SEG4, 3),
      ...kv('推进至', '27.14', ''),
      ...acg('<b>点一枚参战单位</b> 推进后本场结束（9.12g-A / 9.13）'),
      ...kv('突袭', '本次必须推进', ''),
    ],
    '<span>守方 已撤 2 格</span><span class="ct">目标格 已空</span>',
    ['bbtn--p', '推进并结束'],
    map5(false),
  )

const a = t.indexOf('/* ---------- p159')
const b = t.indexOf('/* ---------- p145')
if (a < 0 || b < 0) throw new Error('frame anchors missing')
t = t.slice(0, a) + frames + t.slice(b)

// ---- caps ----
const ci = t.indexOf('<p class="cap"><b>p159')
if (ci < 0) throw new Error('cap p159 missing')
const tailStart = t.lastIndexOf('` +', ci)
const fileEnd = t.indexOf('fs.writeFileSync', ci)
const caps = [
  ['p159 · 战斗（9.6）· 宣布：攻方点名 AR 单位',
   '战斗三窗——<b>补给 / 宣布 / 战斗结算</b>。宣布窗三段：攻方 AR、守方 AR、地形；每方点一枚参战单位担任行动值（9.6），点中的贴白框，其余留在原位不摆灰。'],
  ['p160 · 战斗结算（9.11）· 强制战果：攻方视角',
   '强制战果<b>把该方参战单位放进窗里</b>，点一枚扣 1 点——不再回地图去找算子。首点已自动落在 AR 单位（9.11b），窗里只报「需承受 2 点、已分 0 点」；单位底边标的是它已经受过几点。'],
  ['p161 · 战斗结算（9.11）· 强制战果：守方视角',
   '守方轮到时同一扇窗换成守方单位，攻方那一半只留一行「攻方已结算 损失 3 点」只读；2v2 下由该方参战单位更多的玩家统一分配，不拆席。'],
  ['p162 · 战斗结算（9.10）· 可选战果：攻方先选怎么承受',
   '强制战果分完，剩下的点才进可选战果：<b>先选承受方式</b>（军力损失 / 撤退格数），再在单位上落账。记军力就点单位扣点；记撤退则整方各 1 格，窗里只报格数与「将被消灭」（9.12）。'],
  ['p163 · 战斗结算（9.10）· 可选战果：守方改记撤退',
   '同一页换个承受方式：守方把剩余点记成撤退格数，下面的单位行随之只做参考；「提交可选战果」按当时这套账结算。两种方式都是先选再生效，不做二次确认。'],
  ['p164 · 战斗结算（9.12）· 撤退：只有撤退方有这页',
   '谁被判撤退谁才出现这一页（`retreatPlan.side`），另一方看到的是「对方正在撤退」。落点三枚横排、点灰可重选，和返航 p144 同一手势；无合法落点的单位写明「确认后该单位被消灭」（9.12b）。'],
  ['p165 · 战斗结算（9.13）· 推进：只有攻方有这页',
   '推进只属于攻方（9.12g-A）：防御格已空、且付过战斗补给的单位才能进。突袭（9.13）是强制推进，按钮写「推进并结束」、窗里没有跳过键；守方在这一步是只读的「对方正在处理战后推进」。'],
]
let txt = '` +\n'
for (const [title, body] of caps) {
  txt +=
    '  `    <div class="wrap">\n      <p class="cap"><b>' + title + '</b>\n        ' + body + '</p>\n${' + title.slice(0, 4) + '}\n    </div>\n` +\n'
}
txt = txt.slice(0, -3) + '\n'
t = t.slice(0, tailStart) + txt + t.slice(fileEnd)

fs.writeFileSync(p, t, 'utf8')
console.log('combat settlement recut')
