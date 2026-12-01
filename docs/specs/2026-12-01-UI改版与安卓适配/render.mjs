/**
 * 把 mockup.html 的四个样式框逐个截成 PNG（2 倍像素，Android 390×844 基准）。
 *
 *   node docs/specs/2026-12-01-UI改版与安卓适配/render.mjs
 *
 * 输出：同目录 shots/{现状,A,B,C}.png
 */
import pw from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const outDir = join(here, 'shots')
mkdirSync(outDir, { recursive: true })

const browser = await pw.chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage({
  viewport: { width: 1800, height: 1000 },
  deviceScaleFactor: 2,
})
await page.goto(pathToFileURL(join(here, 'mockup.html')).href)
await page.waitForTimeout(300)

const targets = [
  ['s0', '0-现状'],
  ['sA', 'A-战术仪表盘'],
  ['sB', 'B-档案纸卡'],
  ['sC', 'C-M3原生'],
]
for (const [id, name] of targets) {
  await page.locator(`#${id}`).screenshot({ path: join(outDir, `${name}.png`) })
  console.log('shot:', join(outDir, `${name}.png`))
}
await browser.close()
