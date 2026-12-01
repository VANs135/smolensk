/**
 * 把 mockup-v3.html 的四个框逐个截成 PNG（2 倍像素）。
 *
 *   node docs/specs/2026-12-01-UI改版与安卓适配/render-v3.mjs
 *
 * 输出：同目录 shots/{堆叠条-改后,动作卡-改后,菜单-改前,菜单-改后}.png + v3-总览.png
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
  viewport: { width: 1900, height: 1000 },
  deviceScaleFactor: 2,
})
await page.goto(pathToFileURL(join(here, 'mockup-v3.html')).href)
await page.waitForTimeout(300)

const targets = [
  ['p6', '堆叠条-改后'],
  ['p7', '动作卡-改后'],
  ['p8', '菜单-改前'],
  ['p9', '菜单-改后'],
]
for (const [id, name] of targets) {
  await page.locator(`#${id}`).screenshot({ path: join(outDir, `${name}.png`) })
  console.log('shot:', join(outDir, `${name}.png`))
}
await page.screenshot({ path: join(outDir, 'v3-总览.png'), fullPage: true })
console.log('shot:', join(outDir, 'v3-总览.png'))
await browser.close()
