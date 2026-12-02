import fs from 'node:fs'
const p = 'gen-v32.mjs'
let t = fs.readFileSync(p, 'utf8')
const R = (a, b) => {
  if (!t.includes(a)) throw new Error('missing: ' + a.slice(0, 40))
  t = t.split(a).join(b)
}

// p160：把「已分」并进「需承受」行，只留两行文本，给单位网格腾高度
R(
  "    `            <div class=\"kv\"><b>需承受</b>2 点<span class=\"r\">攻方</span></div>\\n` +",
  "    `            <div class=\"kv\"><b>需承受</b>2 点<span class=\"r\">攻方 · 已分 0</span></div>\\n` +",
)
R("    `            <div class=\"kv\"><b>已分</b>0 点</div>\\n` +\n    ug([\n      { img: '轴-15步兵师.png'", "    ug([\n      { img: '轴-15步兵师.png'")

// p161：同样把进度并进承受行
R(
  "    `            <div class=\"kv\"><b>攻方已结算</b>损失 3 点<span class=\"r\">只读</span></div>\\n` +\n    `            <div class=\"kv\"><b>需承受</b>2 点<span class=\"r\">守方</span></div>\\n` +",
  "    `            <div class=\"kv\"><b>攻方已结算</b>损失 3 点<span class=\"r\">只读</span></div>\\n` +\n    `            <div class=\"kv\"><b>需承受</b>2 点<span class=\"r\">守方 · 已分 0</span></div>\\n` +",
)

fs.writeFileSync(p, t, 'utf8')
console.log('more room')
