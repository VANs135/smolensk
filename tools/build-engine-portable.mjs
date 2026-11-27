#!/usr/bin/env node
/**
 * 打包"便携引擎"给 Godot 客户端用（不联网、不装 node 也能跑）
 *
 * 和引擎仓库自带的 `scripts/build-training-bundle.mjs` 的区别只有一点：
 * 那个 bundle 走 Vite SSR build，默认把 pinia / vue / zod **externalize**，
 * 只有在 `D:\OCS\smolensk`（有 node_modules）里 import 才解析得到。便携包里没有
 * node_modules，所以这里用 `ssr.noExternal: true` 把三个依赖全部内联进单文件。
 *
 * 用法（在引擎仓库目录跑，才能解析到 node_modules）：
 *   cd D:\OCS\smolensk
 *   node E:\godot\Smolensk\tools\build-engine-portable.mjs
 *
 * 可选参数：
 *   --root=D:/OCS/smolensk        引擎仓库根（默认就是这个）
 *   --out=E:/godot/Smolensk/engine
 */
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

function arg(name, fallback) {
  const hit = process.argv.slice(2).find((raw) => raw.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const ROOT = resolve(arg('root', 'D:/OCS/smolensk'))
const OUT = resolve(arg('out', 'E:/godot/Smolensk/engine'))
const BUNDLE_FILE = 'training-runner.mjs'

const viteEntry = join(ROOT, 'node_modules/vite/dist/node/index.js')
if (!existsSync(viteEntry)) {
  console.error(`找不到 vite：${viteEntry}（先在引擎仓库 npm install）`)
  process.exit(1)
}

const { build } = await import(pathToFileURL(viteEntry).href)

mkdirSync(OUT, { recursive: true })
await build({
  root: ROOT,
  configFile: join(ROOT, 'vite.config.ts'),
  logLevel: 'warn',
  build: {
    ssr: join(ROOT, 'src/ai/training/entry.ts'),
    outDir: OUT,
    emptyOutDir: false, // 别把同目录的 train-stdio.mjs / lib 清掉
    copyPublicDir: false,
    target: 'node20',
    minify: false,
    sourcemap: false,
    rollupOptions: {
      output: { entryFileNames: BUNDLE_FILE, format: 'es' },
    },
  },
  // 关键：三个运行依赖全部内联，便携包不依赖 node_modules
  ssr: { noExternal: true },
})

const bundlePath = join(OUT, BUNDLE_FILE)
if (!existsSync(bundlePath)) {
  console.error(`bundle 未生成：${bundlePath}`)
  process.exit(1)
}
console.log(
  `便携训练 bundle 已生成：${bundlePath}（${(statSync(bundlePath).size / 1024 / 1024).toFixed(2)} MB）`,
)
console.log(`它在 ${dirname(bundlePath)}，配合 bin/node.exe + train-stdio.mjs 即可脱离 D:\\OCS 运行。`)
