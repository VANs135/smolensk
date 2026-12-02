import { describe, expect, it } from 'vitest'

import { panelScanCaptionOf } from '@/render/chart-caption'

describe('p21 表抽屉图注', () => {
  it('CRT 用卡面标题里的官方页号，不按屏内序号重排', () => {
    expect(
      panelScanCaptionOf({ title: '官方图表 v4.3 · 第 3 页' }, 'crt', 0),
    ).toBe('官方图表 v4.3 · 第 3 页')
    expect(
      panelScanCaptionOf({ title: '官方图表 v4.3 · 第 4 页（Combat）' }, 'crt', 1),
    ).toBe('官方图表 v4.3 · 第 4 页')
  })

  it('CRT 没有页号时才退回屏内序号', () => {
    expect(panelScanCaptionOf({ title: '无页号卡面' }, 'crt', 1)).toBe(
      '官方图表 v4.3 · 第 2 页',
    )
  })

  it('非 CRT 屏用卡面短名，不冒充官方图表', () => {
    expect(
      panelScanCaptionOf(
        { title: '补给表与补员表（1.6b / 1.6c 特殊补员 / 13.5 重建）' },
        'supply',
        0,
      ),
    ).toBe('补给表与补员表')
    expect(
      panelScanCaptionOf(
        { title: '地形效果表 TEC（6.2d / 9.3b：逐移动模式的 MP 与攻方修正）' },
        'tec',
        0,
      ),
    ).toBe('地形效果表 TEC')
    expect(
      panelScanCaptionOf(
        { title: '变量撤离（3.3c）与随机事件（3.6）· 轴心国' },
        'vars',
        0,
      ),
    ).toBe('变量撤离与随机事件 · 轴心国')
  })
})
