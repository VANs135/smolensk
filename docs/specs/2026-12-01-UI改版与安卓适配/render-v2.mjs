/**
 * 把 mockup-v2.html 的四个样式框逐个截成 PNG（2 倍像素，Android 390×844 基准）。
 *
 *   node docs/specs/2026-12-01-UI改版与安卓适配/render-v2.mjs
 *
 * 输出：同目录 shots/{补给-改前,补给-改后,战斗-改后,选格-改后}.png + v2-总览.png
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
  viewport: { width: 1780, height: 1000 },
  deviceScaleFactor: 2,
})
await page.goto(pathToFileURL(join(here, 'mockup-v2.html')).href)
await page.waitForTimeout(300)

const targets = [
  ['p1', '补给-改前'],
  ['p2', '补给-改后'],
  ['p3', '战斗-改后'],
  ['p4', '选格-改后'],
  ['p5', '专规-改后'],
]
for (const [id, name] of targets) {
  await page.locator(`#${id}`).screenshot({ path: join(outDir, `${name}.png`) })
  console.log('shot:', join(outDir, `${name}.png`))
}
await page.screenshot({ path: join(outDir, 'v2-总览.png'), fullPage: true })
console.log('shot:', join(outDir, 'v2-总览.png'))
await browser.close()
