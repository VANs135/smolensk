import fs from 'node:fs'
const p = 'gen-v32.mjs'
let t = fs.readFileSync(p, 'utf8')
t = t.split(']) ,,').join(']),')
t = t.split(',\n,').join(',\n')
fs.writeFileSync(p, t, 'utf8')
console.log('commas fixed')
