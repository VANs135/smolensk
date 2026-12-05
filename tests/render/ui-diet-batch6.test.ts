/**
 * 批 6：字号、数字、图标、设置分组、空态（源码守卫）
 *
 * 用户口径（2026-11-15）：
 *   ① RE / SP / T / MP / 回合 / 掷骰 / 格号走等宽数字，表格数值列右对齐；
 *   ② 清掉 9px / 11px 硬编码字号，落到既定档位；
 *   ③ 图标统一用同一套线性图标（BaseIcon），不再混 ▸ × + − ↗；
 *   ④ 设置抽屉按「视图 / 对局控制 / 记录器」分组，记录器说明进 `?`；
 *   ⑤ 空态能不给字就不给字（「—」或计数 0）。
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const root = 'src'
const read = (path: string): string => readFileSync(path, 'utf8')

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (path.endsWith('.vue') || path.endsWith('.css')) out.push(path)
  }
  return out
}

describe('批 6：字号 / 数字 / 图标 / 设置分组 / 空态', () => {
  it('不再有 9px / 11px 硬编码字号', () => {
    const offenders: string[] = []
    for (const file of walk(root)) {
      const text = read(file)
      text.split('\n').forEach((line, index) => {
        if (/font-size:\s*(9|11)px/.test(line)) offenders.push(`${file}:${index + 1}`)
      })
    }
    expect(offenders).toEqual([])
  })

  it('数字列统一等宽并右对齐（表格 td/th）', () => {
    const css = read('src/styles/base.css')
    expect(css).toContain('td.num')
    expect(css).toContain('text-align: right')
  })

  it('图标统一到 BaseIcon，不再用散装字形', () => {
    expect(read('src/components/base/index.ts')).toContain(
      "default as BaseIcon } from './BaseIcon.vue'",
    )
    const icon = read('src/components/base/BaseIcon.vue')
    for (const name of ['chevron-right', 'chevron-down', 'close', 'plus', 'minus', 'external']) {
      expect(icon).toContain(name)
    }
    // 关闭 / 折叠 / 缩放 / 外链 都走图标（2026-11-26：左栏图标改手绘 svg，托盘已删）
    expect(read('src/components/map/MapDock.vue')).toContain('<BaseIcon name="close"')
    expect(read('src/views/GameTableView.vue')).toContain('<svg viewBox="0 0 24 24"')
    expect(read('src/components/game/BoxCard.vue')).toContain('<BaseIcon')
    // 2026-12-05 v32：初设窗底行只剩「自动放置 + 主键」，纸飞机图标随空军槽一并删 ⇒ 该文件已无图标
    expect(read('src/components/game/DecisionQueue.vue')).not.toContain('<BaseIcon')
    expect(read('src/components/game/MapActionPopover.vue')).toContain('<BaseIcon')
    expect(read('src/components/map/MapCanvas.vue')).toContain('<BaseIcon name="minus"')
    // 2026-11-25：开始台的「读取存档」入口随存档两入口收敛一并删掉，
    // 全仓已无外链入口 ⇒ 改为钉「不得再出现散装 ↗ 字形」。
    for (const file of [
      'src/views/HomeView.vue',
      'src/views/GameTableView.vue',
      'src/components/game/ChartTableDrawer.vue',
    ]) {
      expect(read(file), `${file} 仍有散装外链字形`).not.toContain('↗')
    }
  })

  it('设置抽屉分「视图 / 对局控制 / 联机 / 记录器」四组，记录器置顶且只留两行与两枚下载', () => {
    const view = read('src/views/GameTableView.vue')
    expect(view).toContain('<h2>视图</h2>')
    expect(view).toContain('<h2>对局控制</h2>')
    expect(view).toContain('<h2>联机</h2>')
    expect(view).toContain('<h2>记录器</h2>')
    expect(view).not.toContain('gt__recorder-hint')
    // 2026-12-04：记录器收成「当前 / 上一份」两行，各一枚「下载」；说明与旧文件名行不进正排
    expect(view).toContain('class="gt__rec-row"')
    expect(view).toContain('data-testid="recorder-download"')
    expect(view).toContain('data-testid="recorder-download-previous"')
    expect(view).not.toContain('gt__logfile')
    expect(view).not.toContain("'停止并保存'")
    expect(view).not.toContain('<RuleTip rule="记录器">')
    // 置顶：记录器在抽屉第一段（视图之前），首屏不用滚就能拿到下载
    expect(view.indexOf('<h2>记录器</h2>')).toBeLessThan(view.indexOf('<h2>视图</h2>'))
    // 战报窗头也挂一枚「下载记录」：看完战报顺手存 JSONL，不必再开设置
    expect(view).toContain('data-testid="log-recorder-download"')
    expect(view).toContain('@click="downloadRecording"')
    expect(view).toContain('下载记录')
  })

  it('空态不铺解释句，用「—」', () => {
    // 2026-11-26：底部托盘已删，不再列入清单
    for (const file of [
      'src/components/breakout/BreakoutPanel.vue',
      'src/components/game/CounterPicker.vue',
      'src/components/ops/OpsLossPicker.vue',
      'src/components/session/SettlementLogPanel.vue',
    ]) {
      const text = read(file)
      expect(text, `${file} 仍有解释性空态`).not.toMatch(/暂无|无可|没有可选|没有可承受/)
      expect(text, `${file} 空态未用破折号`).toContain('—')
    }
  })

  it('p142 / p143 已落位卡留在阵列压暗，点一下收回', () => {
    const panel = read('src/components/reinforcement/ReinforcementPanel.vue')
    const css = read('src/components/reinforcement/ReinforcementPanel.css')
    expect(panel).toContain('class="repl-pk__c repl-pk__c--placed"')
    expect(panel).toContain('@click="card.withdraw?.()"')
    expect(panel).toContain('data-testid="roll-hand-placed"')
    expect(css).toContain('.repl-pk__c--placed')
    expect(css).toContain('opacity: 0.55')
  })

  it('p47 / p48 的动作窗口径：死亡堆仍是独立窗，移动收成一条收束条', () => {
    const dead = read('src/components/containers/DeadPileActionDock.vue')
    expect(dead).toContain('盒内动作')
    expect(dead).toContain('永久移除')
    expect(dead).toContain('重建')

    /*
     * 2026-12-05（用户）：「移动窗只留一个小窗口、两个按钮，现在的窗口挡屏幕太严重」——
     * p48 的 430 结算抽屉（`MoveSettlementDock`）已删，移动只剩一条收束条。
     * 同日晚：**「结束移动」键也撤了**——点堆叠栏/地图上那一枚即停，收束条不再摆这个键。
     */
    const move = read('src/components/move/MovePanel.vue')
    const template = move.slice(move.indexOf('<template'), move.indexOf('<style'))
    expect(template).toContain('撤销一步')
    expect(template).not.toContain('结束移动')

    const view = read('src/views/GameTableView.vue')
    expect(view).toContain('<DeadPileActionDock v-else-if="deadPileDock"')
    expect(view).toContain('<MovePanel v-else />')
    expect(view).not.toContain('MoveSettlementDock')
    expect(read('src/stores/map-view.ts')).toContain("'盒内动作：死亡堆'")
  })

  it('p21 表：CRT 默认屏、302 宽原卡与 19 高图注', () => {
    const charts = read('src/components/game/ChartTableDrawer.vue')
    expect(charts).toContain("ref<ScreenKey | null>('crt')")
    expect(charts).toContain('captionOf(scan, i)')
    expect(charts).toContain('panelScanCaptionOf')
    expect(charts).not.toContain('第 {{ i + 1 }} 页')
    expect(charts).toContain('charts__cap')
    expect(charts).toContain('width: 302px')

    const view = read('src/views/GameTableView.vue')
    expect(view).toContain('gt__drawer--charts')
    expect(view).toContain('.gt__drawer--charts')
    expect(view).toContain('gt__drawer-body--charts')
    expect(view).toContain('min(320px, 94%)')
  })

  it('p22 战报：只留三数与一行一条，检索 / 重放 / 规则索引不再进面板', () => {
    const log = read('src/components/session/SettlementLogPanel.vue')
    expect(log).toContain('log__stats')
    expect(log).toContain('共 <b>')
    expect(log).toContain('成功 <b>')
    expect(log).toContain('被拒 <b>')
    expect(log).toContain('rowsNewest')
    expect(log).toContain('settlementActionShortOf(entry.action, entry.phase)')
    expect(log).not.toContain('PHASE_SHORT')
    expect(log).not.toContain('重放复算')
    expect(log).not.toContain('按规则号筛选')
    expect(log).not.toContain('只看被拒')
    expect(log).toContain('log__rows')
    expect(read('src/views/GameTableView.vue')).toContain('gt__drawer--log')
    expect(read('src/views/GameTableView.vue')).toContain('gt__drawer-body--log')
  })

  it('p46 记录轨与盒按当前方过滤，苏方多一栏图边盒', () => {
    const panel = read('src/components/game/StatusRecordPanel.vue')
    expect(panel).toContain('hotseat.decisionSide')
    expect(panel).toContain('box.side === sideNow.value')
    expect(panel).toContain('盒 · 名册 · ${side}')
    expect(panel).toContain('空军盒 · ${side}')
    expect(panel).toContain('图边盒 · ${side}')
    expect(panel).toContain("sideNow.value === 'soviet'")
    expect(panel).toContain('containers.breakdownLedger[sideNow.value]')
    const view = read('src/views/GameTableView.vue')
    expect(view).toContain('height: auto;')
    expect(view).toContain('padding-bottom: 11px;')
  })

  it('2026-12-05 顶栏只留三枚盒：死人堆 / 地图外空军盒 / 地图外盒', () => {
    const rail = read('src/components/game/box-rail.ts')
    expect(rail).toContain('export function useTopBoxRail')
    expect(rail).toContain('hotseat.decisionSide')
    expect(rail).toContain('online.active ? hotseat.viewerSide : hotseat.decisionSide')
    // 三枚盒都是 aux 卡（点开＝setPopupCard），不再有损毁池 / 特殊补员 / 剧本抽取 / 图边盒
    expect(rail).toContain("cardKind: 'dead_pile'")
    expect(rail).toContain("cardKind: 'air_box'")
    expect(rail).toContain("cardKind: 'offboard'")
    expect(rail).not.toContain('scenarioDrawBox')
    expect(rail).not.toContain('edge-northeast')
    expect(rail).not.toContain('edge-southeast')
    expect(rail).not.toContain('breakdownBox')

    const view = read('src/views/GameTableView.vue')
    expect(view).toContain('v-for="item in topBoxButtons"')
    expect(view).not.toContain('v-for="(group, gi) in boxRailGroups"')
    expect(view).toContain("item.id !== 'charts'")
    expect(view).toContain('gt__band-sep--gap')

    const panel = read('src/components/containers/ContainersPanel.vue')
    expect(panel).toContain('containers.boxes.filter((box) => box.id === props.boxId)')
    expect(panel).toContain('hotseat.viewerLockedTo === null')

    const menu = read('src/components/game/GearMenu.vue')
    expect(menu).toContain("emit('charts')")
    expect(menu).toContain('>表</button>')
  })

  it('2026-12-05 堆叠内容只落下条堆叠栏：窗内不再列算子、不再有右侧 sheet', () => {
    const popover = read('src/components/game/MapActionPopover.vue')
    // 列算子的阵列已删（否则就是与 StackTray 重复的第二份）
    expect(popover).not.toContain('class="chips chips--stack"')
    expect(popover).not.toContain(':sheet="stackSheet"')
    expect(popover).not.toContain('苏军炮兵合并齐射须全部同堆叠')
    // 没有动作就不开窗（纯看堆叠不弹窗）
    expect(popover).toContain('const hasBody = computed<boolean>')
    expect(popover).toContain(':open="open && hasBody"')
    // 抬头仍按内容说话
    expect(popover).toContain("'攻方单位'")
    expect(popover).toContain("'飞机堆叠'")

    const tray = read('src/components/game/StackTray.vue')
    // 2026-12-05（用户）：非任务态只留下方这一条 —— 该格算子全列、未选压暗、点一枚即勾选
    expect(tray).toContain('mapView.stackTrayTokens')
    expect(tray).toContain('mapView.selectStackChip(token.id)')
    expect(tray).toContain('tray__chip--off')
    // 移动面板不再自己列一排待开拔单位（与这条重复）
    expect(read('src/components/move/MovePanel.vue')).not.toContain('title="待开拔单位')

    const shell = read('src/components/map/MapPopover.vue')
    expect(shell).toContain('sheet?: boolean')
  })

  it('2026-12-05 工程组：建造标记置灰也列出（不让临时状态把整组吞掉）', () => {
    const popover = read('src/components/game/MapActionPopover.vue')
    // 组入口与叶子都按 alwaysListed 放行，禁用项标原因
    expect(popover).toContain('item.alwaysListed === true')
    expect(popover).toContain(':title="item.disabledReason ?? item.rule"')
    expect(popover).toContain('context-action__why')
    const store = read('src/stores/map-view.ts')
    expect(store).toContain('alwaysListed: true')
    expect(store).toContain("const markerBlocked = moving ? '先结束移动' : null")
    // 店层滤网也要放行：否则 `alwaysListed` 到不了渲染层（用户实测"入口没了"的正因）
    expect(store).toContain('action.disabledReason === null || action.alwaysListed === true')
  })

  it('p66 首页联机中：中间 CTA 换「继续联机对局」', () => {
    const home = read('src/views/HomeView.vue')
    expect(home).toContain("if (online.active) return 'online'")
    expect(home).toContain("if (online.stage === 'game') return '继续联机对局'")
    expect(home).toContain("if (online.stage === 'setup') return '继续联机初设'")
  })

  it('模板正文不再出现 Markdown 双星号', () => {
    const offenders: string[] = []
    for (const file of walk(root).filter((path) => path.endsWith('.vue'))) {
      const lines = read(file).split('\n')
      let inComment = false
      let inScript = false
      let inStyle = false
      lines.forEach((line, index) => {
        if (/<script/.test(line)) inScript = true
        if (/<\/script>/.test(line)) {
          inScript = false
          return
        }
        if (inScript) return
        if (/<style/.test(line)) inStyle = true
        if (/<\/style>/.test(line)) {
          inStyle = false
          return
        }
        if (inStyle) return
        if (/<!--/.test(line)) inComment = true
        if (inComment) {
          if (/-->/.test(line)) inComment = false
          return
        }
        if (/^\s*(\*[^*]|\/\*|\/\/)/.test(line)) return
        if (line.includes('**')) offenders.push(`${file}:${index + 1}`)
      })
    }
    expect(offenders).toEqual([])
  })
})
