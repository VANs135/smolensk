import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 中键拖动地图的接线守卫
 *
 * 仓里没有 `@vue/test-utils`，画布输入一直用源码切片钉关键分支；纯手势状态机由
 * `drag-gesture.test.ts` 覆盖（中键平移 + 永不判单击）。这里只钉「中键走独立手势、
 * 不建算子拖动、不吃浏览器默认动作」这三件接线，防止以后改 pointer 流程时被顺手删掉。
 */
const source = readFileSync('src/components/map/MapCanvas.vue', 'utf8')

function bodyOf(name: string): string {
  const start = source.indexOf(`function ${name}(`)
  expect(start, `${name} 应存在`).toBeGreaterThan(-1)
  const next = source.indexOf('function ', start + 10)
  return source.slice(start, next > 0 ? next : source.length)
}

describe('地图中键拖动', () => {
  it('中键走独立手势：用中键位掩码起拖，且不建立算子拖动源', () => {
    const down = bodyOf('onPointerDown')
    expect(down).toContain('event.button === 1')
    expect(down).toContain('MIDDLE_BUTTON_MASK')
    expect(down).toContain('counterPress = null')
    // 左键仍用左键位掩码，两种手势不能混为一谈
    expect(down).toContain('PRIMARY_BUTTON_MASK')
  })

  it('阻止中键的浏览器默认动作（自动滚动 / 中键粘贴）', () => {
    expect(bodyOf('onMouseDown')).toContain('event.preventDefault()')
    expect(bodyOf('onAuxClick')).toContain('event.preventDefault()')
    expect(source).toContain('@mousedown="onMouseDown"')
    expect(source).toContain('@auxclick="onAuxClick"')
  })

  it('非 fill 地图的图例写明中键平移', () => {
    expect(source).toContain('左键/中键拖动平移')
  })
})
