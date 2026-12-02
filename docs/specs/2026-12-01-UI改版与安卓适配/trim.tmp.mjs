import fs from 'node:fs'
const p = 'gen-v32.mjs'
let t = fs.readFileSync(p, 'utf8')

// p160：把「首点」并进提示行，去掉一行 kv 以腾出网格高度
const a1 = "    acg('<b>点一枚本方单位</b> 一下扣 1 点，点满为止（9.11a）') +\n    `            <div class=\"kv\"><b>首点</b>已自动<span class=\"r\">AR −1</span></div>\\n` +\n"
if (!t.includes(a1)) throw new Error('p160 anchor missing')
t = t.replace(a1, "    acg('<b>首点已自动</b> AR 单位 −1；点一枚本方单位扣 1 点，点满为止（9.11b）') +\n")

// p161：去掉「已分」，保留两行
const a2 = "    `            <div class=\"kv\"><b>已分</b>0 点</div>\\n` +\n    ug([\n      { img: '苏-109步兵师.png', st: 'on', b: '−1' },\n      { img: '苏-20军HQ.png', b: '0' },\n    ]) ,,\n"
if (!t.includes(a2)) throw new Error('p161 anchor missing')
t = t.replace(a2, "    ug([\n      { img: '苏-109步兵师.png', st: 'on', b: '−1' },\n      { img: '苏-20军HQ.png', b: '0' },\n    ]),\n")

// p162：去掉「将被消灭」空行
const a3 = "    `            <div class=\"kv\"><b>撤退</b>0 格</div>\\n` +\n    `            <div class=\"kv\"><b>将被消灭</b>无</div>\\n` +,\n"
if (!t.includes(a3)) throw new Error('p162 anchor missing')
t = t.replace(a3, "    `            <div class=\"kv\"><b>撤退</b>0 格</div>\\n` +\n")

// p163：把「将被消灭」并进撤退行
const a4 = "    `            <div class=\"kv\"><b>撤退</b>1 格</div>\\n` +\n    `            <div class=\"kv\"><b>将被消灭</b>无</div>\\n` +,\n"
if (t.includes(a4)) t = t.replace(a4, "    `            <div class=\"kv\"><b>撤退</b>1 格<span class=\"r\">无消灭</span></div>\\n` +\n")

fs.writeFileSync(p, t, 'utf8')
console.log('height trimmed')
