import { counterImages, allCounterImageUrls } from '@/render/token-images'
import { overlayImageUrls, type MovementOverlay } from '@/render/token-layer'

/**
 * 联机只读：远端移动尾迹的播放时钟（用户 2026-12-05）
 *
 * 状态层只负责「谁从哪走到哪」（`mapView.remoteMoveTrails`），本模块只负责**时间**：
 * 收到一条新尾迹后 1.2s 内由淡到亮、保持 0.6s、再用 1.8s 淡出；期间逐帧回调重绘，
 * 播完自动停 rAF（不常驻动画帧）。
 *
 * 抽成独立模块而不是写在 `MapCanvas.vue` 里：后者已顶到 1605 行上限（组件行数硬闸）。
 */
export interface RemoteMovePlayback {
  /** 绘制用的覆盖层：把尾迹的 `progress` 换成当前播放进度（不改 store 里的对象） */
  overlayForRender: (base: MovementOverlay | null) => MovementOverlay | null
  /** 重新起播（同一份尾迹由调用方按签名去重） */
  play: () => void
  /** 组件卸载：取消 rAF 并静音 */
  dispose: () => void
}

const RISE_MS = 1200
const HOLD_MS = 600
const FALL_MS = 1800

export function createRemoteMovePlayback(onFrame: () => void): RemoteMovePlayback {
  let fade = 0
  let raf = 0
  let start = 0

  return {
    overlayForRender(base) {
      if (base === null) return null
      const moves = base.remoteMoves
      if (moves === undefined || moves === null || moves.length === 0) return base
      if (fade <= 0) return { ...base, remoteMoves: [] }
      return { ...base, remoteMoves: moves.map((move) => ({ ...move, progress: fade })) }
    },

    play() {
      if (raf !== 0) cancelAnimationFrame(raf)
      start = performance.now()
      const total = RISE_MS + HOLD_MS + FALL_MS
      const step = (now: number): void => {
        const t = now - start
        if (t <= RISE_MS) fade = 0.15 + 0.85 * (t / RISE_MS)
        else if (t <= RISE_MS + HOLD_MS) fade = 1
        else if (t <= total) fade = 1 - (t - RISE_MS - HOLD_MS) / FALL_MS
        else fade = 0
        onFrame()
        raf = t < total ? requestAnimationFrame(step) : 0
      }
      raf = requestAnimationFrame(step)
    },

    dispose() {
      if (raf !== 0) cancelAnimationFrame(raf)
      raf = 0
      fade = 0
    },
  }
}

/**
 * 空闲分批预解码全部算子图（用户 2026-12-05「图片加载能不能流畅一点」）
 *
 * 图档已内联为 WebP，首次绘制若未解码会在主线程同步解码 ⇒ 单位多的格一变就掉帧。
 * 这里在首帧之后每批 32 张交空闲回调解码，批间让出一帧；返回清理函数（卸载时停）。
 */
export function startCounterImagePreload(onDone?: () => void): () => void {
  const urls = allCounterImageUrls()
  const batchSize = 32
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null

  const waitIdle = (): Promise<void> =>
    new Promise<void>((resolve) => {
      if (stopped) {
        resolve()
        return
      }
      const idle = (globalThis as unknown as { requestIdleCallback?: (cb: () => void) => number })
        .requestIdleCallback
      if (typeof idle === 'function') idle(() => resolve())
      else timer = setTimeout(resolve, 16)
    })

  const run = async (): Promise<void> => {
    for (let index = 0; index < urls.length && !stopped; index += batchSize) {
      await counterImages.preload(urls.slice(index, index + batchSize))
      await waitIdle()
    }
    if (!stopped) onDone?.()
  }

  timer = setTimeout(() => {
    timer = null
    void run()
  }, 1200)

  return () => {
    stopped = true
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
}

/** 尾迹签名：同一份尾迹不因轮询重复播放 */
function remoteMoveSignature(moves: MovementOverlay['remoteMoves']): string {
  return (moves ?? [])
    .map((move) => `${move.id}:${move.from.col},${move.from.row}>${move.to.col},${move.to.row}`)
    .join('|')
}

/**
 * 棋桌画布要接的联机副作用（一处收口，`MapCanvas.vue` 只剩 2 行接线）
 *
 * `MapCanvas.vue` 已顶到 1605 行上限（只降不升），故这类"非绘制"职责统一放这里：
 * 覆盖层图预载、远端尾迹播放与去重、全部算子图的空闲预解码。
 */
export function createMapOnlineExtras(options: { draw: () => void; schedule: () => void }): {
  /** 绘制用的覆盖层（尾迹 `progress` 换成当前播放进度） */
  overlayForRender: (base: MovementOverlay | null) => MovementOverlay | null
  /** 覆盖层变化：预载本层图 + 只在出现新尾迹时起播 */
  noteOverlay: (overlay: MovementOverlay) => void
  /** 挂载后调用：启动空闲预解码 */
  startPreload: () => void
  /** 卸载：停 rAF 与预解码 */
  dispose: () => void
} {
  const playback = createRemoteMovePlayback(options.draw)
  let lastSignature = ''
  let stopPreload: (() => void) | null = null

  return {
    overlayForRender: playback.overlayForRender,
    noteOverlay(overlay) {
      void counterImages.preload(overlayImageUrls(overlay)).then(options.schedule)
      const signature = remoteMoveSignature(overlay.remoteMoves)
      if (signature === '' || signature === lastSignature) return
      lastSignature = signature
      playback.play()
    },
    startPreload() {
      stopPreload = startCounterImagePreload(options.schedule)
    },
    dispose() {
      playback.dispose()
      stopPreload?.()
      stopPreload = null
    },
  }
}
