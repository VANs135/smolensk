import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 批 C 切片 2（用户口径 9.16 #18）→ v32 收口：**对局窗只留当前决定，不挂规则查询入口**。
 *
 * 批 C 曾把成段规则收进 `RuleNote`（标题 + 折叠原文）；v32 定稿取消对局窗内的规则查询，
 * 操作面板不再出现纯文本 `RuleNote`。仅两处**带控件**的包装保留（补给来源 / 初设西移），
 * 规则总览窗 `ExclusiveRulesPanel` 与教学引导不受此限。
 *
 * 判据：
 *   ① 组件形态仍可折叠（保留给规则总览）；
 *   ② 六个操作面板里没有超过 140 字的行内 `p.muted`；
 *   ③ 空军 / 战斗 / 增援 / 移动 / 加油面板里 `<RuleNote>` 为 0；
 *   ④ 规则总览仍保留原文关键句，操作面板的原文已撤。
 */

const PANELS = [
  'src/components/air/AirPanel.vue',
  'src/components/supply/SupplyPanel.vue',
  'src/components/combat/CombatPanel.vue',
  'src/components/reinforcement/ReinforcementPanel.vue',
  'src/components/move/MovePanel.vue',
  'src/components/exclusive/ExclusiveRulesPanel.vue',
]

/** 一段的可见字数（去标签、模板插值按 1 字计） */
function visibleLength(block: string): number {
  return block
    .replace(/<[^>]+>/g, '')
    .replace(/\{\{[^}]*\}\}/g, 'X')
    .trim().length
}

/**
 * 列出一个面板里**未被 RuleNote 包裹**的 `p.muted` 段（行内提示），返回 `{ start, chars, preview }`
 *
 * 做法：先把所有 `<RuleNote …>…</RuleNote>` 块整段挖掉（它们是折叠体，不算行内文字），
 * 再在剩下的文本里逐段量长度。
 */
function inlineMutedBlocks(file: string): { start: number; chars: number; preview: string }[] {
  const raw = readFileSync(file, 'utf8')
  const stripped = raw.replace(/<RuleNote[\s\S]*?<\/RuleNote>/g, (match) =>
    '\n'.repeat(match.split('\n').length - 1),
  )
  const lines = stripped.split(/\r?\n/)
  const rows: { start: number; chars: number; preview: string }[] = []
  for (let i = 0; i < lines.length; i++) {
    if (!/<p[^>]*class="muted"/.test(lines[i]!)) continue
    const block = [lines[i]!]
    if (!lines[i]!.includes('</p>')) {
      for (let j = i + 1; j < Math.min(lines.length, i + 40); j++) {
        block.push(lines[j]!)
        if (lines[j]!.includes('</p>')) break
      }
    }
    const joined = block.join(' ')
    rows.push({
      start: i + 1,
      chars: visibleLength(joined),
      preview: joined
        .replace(/<[^>]+>/g, '')
        .trim()
        .slice(0, 40),
    })
    i += block.length - 1
  }
  return rows
}

describe('批 C 切片 2：规则文字收成"标题 + 折叠"（RuleNote）', () => {
  it('① 组件可折叠：`<details>` + `<summary>`，标题与规则号都在标题行上', () => {
    const source = readFileSync('src/components/base/RuleNote.vue', 'utf8')
    expect(source).toContain('<details class="rule-note"')
    expect(source).toContain('<summary class="rule-note__title">')
    // 标题一行 + 规则号标签 + 折叠体插槽
    expect(source).toContain('{{ props.title }}')
    expect(source).toContain('<BaseTag v-if="props.rule !== \'\'" kind="neutral">')
    expect(source).toContain('<slot />')
    // 默认收起（只有显式 open 才展开）
    expect(source).toContain('open: false')
  })

  it('② 六个面板里**没有超过 140 字的行内 muted 段**（成段文字一律进折叠体）', () => {
    const offenders: string[] = []
    for (const file of PANELS) {
      for (const row of inlineMutedBlocks(file)) {
        if (row.chars > 140) {
          offenders.push(`${file}:${row.start}（${row.chars} 字）${row.preview}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('③ 对局操作面板不再挂 RuleNote，规则总览保留', () => {
    for (const file of [
      'src/components/air/AirPanel.vue',
      'src/components/combat/CombatPanel.vue',
      'src/components/reinforcement/ReinforcementPanel.vue',
      'src/components/move/MovePanel.vue',
      'src/components/fuel/FuelPanel.vue',
    ]) {
      expect(readFileSync(file, 'utf8')).not.toContain('<RuleNote')
    }
    const exclusive = readFileSync('src/components/exclusive/ExclusiveRulesPanel.vue', 'utf8')
    expect((exclusive.match(/<RuleNote/g) ?? []).length).toBeGreaterThanOrEqual(5)
  })

  it('④ 规则总览保留原文；操作面板的规则长段已撤', () => {
    const supply = readFileSync('src/components/supply/SupplyPanel.vue', 'utf8')
    expect(supply).not.toContain('开启后按 12.0 章逐步结算')
    const exclusive = readFileSync('src/components/exclusive/ExclusiveRulesPanel.vue', 'utf8')
    expect(exclusive).toContain('Supply Table 到货在均分给两集群后奇数点归 Guderian')
    expect(exclusive).toContain('Shells 在炮击面板的「② 按初始列付补给」使用')
  })
})
