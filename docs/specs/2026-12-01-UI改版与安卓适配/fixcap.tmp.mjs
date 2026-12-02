import fs from 'node:fs'
const p = 'gen-v32.mjs'
let t = fs.readFileSync(p, 'utf8')
if (t.includes('（`retreatPlan.side`）')) t = t.split('（`retreatPlan.side`）').join('（retreatPlan.side）')
fs.writeFileSync(p, t, 'utf8')
console.log('backticks removed from cap')
