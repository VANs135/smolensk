/**
 * 把 mockup-v4.html 的三个框截成 PNG（2 倍像素）。
 *
 *   node docs/specs/2026-12-01-UI改版与安卓适配/render-v4.mjs
 *
 * 输出：同目录 shots/{堆叠条-单位主体,一级菜单,二级菜单}.png + v4-总览.png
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
  viewport: { width: 1300, height: 940 },
  deviceScaleFactor: 2,
})
await page.goto(pathToFileURL(join(here, 'mockup-v4.html')).href)
await page.waitForTimeout(300)

const targets = [
  ['p10', '堆叠条-单位主体'],
  ['p11', '一级菜单'],
  ['p12', '二级菜单'],
]
for (const [id, name] of targets) {
  await page.locator(`#${id}`).screenshot({ path: join(outDir, `${name}.png`) })
  console.log('shot:', join(outDir, `${name}.png`))
}
await page.screenshot({ path: join(outDir, 'v4-总览.png'), fullPage: true })
console.log('shot:', join(outDir, 'v4-总览.png'))
await browser.close()
