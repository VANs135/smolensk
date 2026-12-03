import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * v32（2026-12-02）：**对局窗不留说明段，程序内不做规则查询入口**。
 *
 * 批 R2 时代把规则长段收进 `RuleNote`（标题 + 折叠原文）；v32 定稿进一步取消对局窗内的
 * 规则查询入口，操作面板只留当前决定。本守卫钉住两个最容易回潮的地方：
 * 补给窗的 12.0 流程说明、移动窗的结束 / 撤销 / 放弃说明。
 */
const supply = readFileSync(
  new URL('../../src/components/supply/SupplyPanel.vue', import.meta.url),
  'utf8',
)

describe('v32：对局窗不挂规则说明段', () => {
  it('补给窗不再铺 12.0 流程说明，也没有裸文案回潮', () => {
    expect(supply).not.toMatch(
      /<p v-if="!workbench\.supplyActive && props\.only === null" class="muted">/,
    )
    expect(supply).not.toContain('开启后按 12.0 章逐步结算')
  })

  it('移动窗的结束 / 撤销 / 放弃说明不再以 RuleNote 出现', () => {
    const move = readFileSync(
      new URL('../../src/components/move/MovePanel.vue', import.meta.url),
      'utf8',
    )
    expect(move).not.toContain('<RuleNote')
    expect(move).not.toContain('结束 / 撤销 / 放弃本次移动')
  })
})
