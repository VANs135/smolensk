import fs from 'node:fs'
const p = 'gen-v32.mjs'
let t = fs.readFileSync(p, 'utf8')
const R = (a, b) => {
  if (!t.includes(a)) throw new Error('missing: ' + a.slice(0, 40))
  t = t.split(a).join(b)
}

// p160 去掉「首点」行，提示行合并
R(
  "    acg('<b>点一枚本方单位</b> 一下扣 1 点，点满为止（9.11a）') +\n    `            <div class=\"kv\"><b>首点</b>已自动<span class=\"r\">AR −1</span></div>\\n` +\n",
  "    acg('<b>首点已自动</b> AR 单位 −1；点一枚本单位扣 1 点，点满为止（9.11b）') +\n",
)

// p161 去掉「已分」
R("    `            <div class=\"kv\"><b>已分</b>0 点</div>\\n` +\n    ug([\n      { img: '苏-109步兵师.png'", "    ug([\n      { img: '苏-109步兵师.png'")

// p162 去掉「将被消灭」空行
R(
  "    `            <div class=\"kv\"><b>撤退</b>0 格</div>\\n` +\n    `            <div class=\"kv\"><b>将被消灭</b>无</div>\\n` +\n",
  "    `            <div class=\"kv\"><b>撤退</b>0 格<span class=\"r\">无消灭</span></div>\\n` +\n",
)

fs.writeFileSync(p, t, 'utf8')
console.log('trimmed')
