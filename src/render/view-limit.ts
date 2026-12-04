/**
 * 教学视野（2026-12-04 用户第 3 条）
 *
 * 教学模式只用得到剧本实际经过的那片地块（重建点 + 作战区），整幅地图其余部分在这个剧本里
 * 没有事件。这里把「视口收在该矩形内」与「矩形外压暗」收成一组纯几何 / 纯绘制函数：
 * 地图画布只调，不各写一份。
 */

import { hexCanvasPoint, hexRangeCanvasRect, type HexRange } from './map-layout'
import {
  centerViewportOn,
  clampViewportToRect,
  worldToScreen,
  type Rect,
  type Size,
  type ViewportTransform,
} from './viewport'

/** 格号范围 → 可视区矩形（无范围 ⇒ null，整幅地图照旧） */
export function viewLimitRectOf(range: HexRange | null | undefined): Rect | null {
  return range === null || range === undefined ? null : hexRangeCanvasRect(range)
}

/** 把视口夹在可视区里（比整幅地图的 `clampViewport` 更紧） */
export function constrainViewportToLimit(
  next: ViewportTransform,
  limit: Rect,
  viewSize: Size,
): ViewportTransform {
  return clampViewportToRect(next, limit, viewSize)
}

/**
 * 把某格带进画面后的视口（已在画面内 ⇒ null，调用方据此不动）
 *
 * 留 `margin` 屏幕像素：环半径约 31px，贴边看不清，且底部还有流程条遮着。
 */
export function viewportShowingHex(
  viewport: ViewportTransform,
  hex: { col: number; row: number },
  viewSize: Size,
  margin = 96,
): ViewportTransform | null {
  const point = worldToScreen(hexCanvasPoint(hex), viewport)
  if (
    point.x >= margin &&
    point.x <= viewSize.width - margin &&
    point.y >= margin &&
    point.y <= viewSize.height - margin
  ) {
    return null
  }
  return centerViewportOn(hexCanvasPoint(hex), viewport.scale, viewSize)
}

/**
 * 可视区之外的压暗层（画在地图之上、DOM 之下）
 *
 * 世界坐标四块铺满，天然跟随平移/缩放；只压暗，不改地图数据，也不影响命中。
 */
export function drawViewLimitShade(
  context: CanvasRenderingContext2D,
  limit: Rect,
  viewport: ViewportTransform,
  pixelRatio: number,
): void {
  const { x, y, width, height } = limit
  const pad = 40_000
  context.save()
  context.setTransform(
    pixelRatio * viewport.scale,
    0,
    0,
    pixelRatio * viewport.scale,
    pixelRatio * viewport.offsetX,
    pixelRatio * viewport.offsetY,
  )
  context.fillStyle = 'rgba(16, 15, 12, 0.55)'
  context.fillRect(x - pad, y - pad, width + pad * 2, pad)
  context.fillRect(x - pad, y + height, width + pad * 2, pad)
  context.fillRect(x - pad, y, pad, height)
  context.fillRect(x + width, y, pad, height)
  context.strokeStyle = 'rgba(214, 178, 92, 0.5)'
  context.lineWidth = 2 / viewport.scale
  context.strokeRect(x, y, width, height)
  context.restore()
}
