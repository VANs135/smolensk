import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 初设队列改版（用户 2026-11-19）
 *
 * 口径：
 *   ① 待落位单位排成 box 网格（左右上下排列），不再一单位一行；
 *   ② 算子放大到便于辨认，整批尽量不靠上下滚动才能看完；
 *   ③ 飞机单独一块分区，与地面 / 非战斗分开；
 *   ④ 既有信息保留：地面番号、飞机受损面、激活 / 未激活分栏。
 *
 * 本仓库不挂组件渲染测试 ⇒ 钉源码形态；像素与滚动仍由实际窗口自查。
 */
const queue = readFileSync('src/components/game/DecisionQueue.vue', 'utf8')
const store = readFileSync('src/stores/setup.ts', 'utf8')

describe('初设队列：box 网格布局', () => {
  it('★ 待落位单位排成网格（flex-wrap），不再一单位一行', () => {
    expect(queue).toContain('queue__grid')
    expect(queue).toMatch(/\.queue__grid\s*\{[^}]*flex-wrap:\s*wrap/)
    // 旧的一单位一行卡列表（`queue__cards`）只应保留给「可自主放弃项」的只读清单
    expect(queue).not.toContain('<ul v-if="openKey === stack.key && stack.items.length > 0"')
  })

  it('★ 算子 40px、右侧 sheet 320（v32 定稿；36/38、680 与旧 460/440 口径已作废）', () => {
    expect(queue).toMatch(/--queue-counter:\s*40px/)
    expect(queue).toMatch(/--queue-air-counter:\s*40px/)
    expect(queue).toMatch(/\.queue__counter-img\s*\{[^}]*width:\s*100%/)
    expect(queue).toMatch(/\.queue__air-chip img\s*\{[^}]*width:\s*100%/)
    // v32：整高右侧 320 sheet，不再是浮动 440 卡
    expect(queue).toMatch(/width:\s*320px/)
    expect(queue).toMatch(/right:\s*0/)
    expect(queue).not.toContain('width: min(440px')
    expect(queue).not.toContain('width: min(300px, 65%)')
    expect(queue).not.toContain('width: min(680px')
  })

  it('★ 段条三段 chip（战斗单位 / SP 与运输点 / 飞机）+ 只有当前段铺开手牌', () => {
    expect(queue).toContain(':data-stack="stack.key"')
    expect(queue).toContain('segmentRows')
    expect(queue).toContain('activeRow.key')
    // v32 定稿：编内卡车并回「战斗单位」，不再占第四个 chip
    expect(queue).toContain("label: '战斗单位'")
    expect(queue).toContain("label: 'SP 与运输点'")
    expect(queue).not.toContain("label: '卡车'")
    expect(queue).toContain('queue__air')
    expect(queue).toContain('airFaceSections')
    expect(queue).toContain('queue__air-col-head')
    // 2026-11-19：激活/未激活 × 完好/减损 = 四栏
    expect(queue).toContain("label: '激活 · 完好'")
    expect(queue).toContain("label: '激活 · 减损'")
    expect(queue).toContain("label: '未激活 · 完好'")
    expect(queue).toContain("label: '未激活 · 减损'")
    // 点中的那一枚上方出「入盒」，不再用下拉选图外盒
    expect(queue).toContain('isAirChipPicked(chip)')
    expect(queue).toContain('sendAirToBox(airPickedChip)')
    // v32 / §3.2：飞机段的「盒 N」是唯一盒数出口（图中外盒清单不再单开）
    expect(queue).toContain('queue__air-box')
    expect(queue).toContain('盒 {{ setupBoxAircraft.length }}')
  })

  it('★ 受损面：减损飞机用背面图档，并在算子上标「减」', () => {
    expect(store).toContain('imageUrlBack')
    expect(store).toContain('pendingAirFaces')
    // 逐枚面的图档由 store 按 reduced 取背面；组件只画 face.imageUrl
    expect(queue).toContain('pendingAirFaces')
    expect(queue).toContain('chip.imageUrl')
    expect(queue).toContain('queue__air-flag')
    expect(queue).toContain('减')
  })

  it('★ 地面番号保留', () => {
    expect(queue).toContain('v-if="item.formation"')
    expect(queue).toContain('queue__formation')
  })
})

describe('初设队列：2026-11-20 手感与正确性', () => {
  const setupPanel = readFileSync('src/components/setup/SetupPanel.vue', 'utf8')
  const table = readFileSync('src/views/GameTableView.vue', 'utf8')

  it('★ 飞机「入盒」在阵列上方的合并行：入盒 · 取消选格 · 机型 · 剩 N · 说明（2026-12-05 v32）', () => {
    // 合并行留在飞机阵列上方，恒占位（"突变影响操作"）
    expect(queue).toContain('queue__air-pickbar')
    expect(queue).not.toContain('queue__air-pickbar--empty')
    expect(queue).toContain("placing !== null && placing.kind !== 'air'")
    // 两枚按钮固定在最左侧：入盒 → 取消选格 → 文案
    const bar = queue.slice(queue.indexOf('queue__air-pickbar'))
    const boxIndex = bar.indexOf('sendAirToBox(airPickedChip)')
    const cancelIndex = bar.indexOf('setup.cancelPlacement()')
    const labelIndex = bar.indexOf('queue__label')
    expect(boxIndex).toBeGreaterThan(-1)
    expect(cancelIndex).toBeGreaterThan(boxIndex)
    expect(labelIndex).toBeGreaterThan(cancelIndex)
    // v32 / §3.2：未选中时杆收成 22dp、只留右缘「盒 N」；不摆灰钮、不摆 disabled
    expect(queue).toContain('queue__air-pickbar--idle')
    const pickbar = queue.slice(
      queue.indexOf('class="queue__air-pickbar"'),
      queue.indexOf('queue__air-col'),
    )
    expect(pickbar).not.toContain(':disabled=')
  })

  it('★ 未激活飞机压灰：桌面与安卓同一份（仍可点着落位/入盒）', () => {
    expect(queue).toMatch(/\.queue__air-col\[data-face='inactive-full'\] \.queue__air-chip/)
    expect(queue).toContain('grayscale(1) opacity(0.55)')
    // 右栏初设阵列也压灰，不靠“未激活”字样
    expect(setupPanel).toContain("dimmed: row.face.status === 'inactive'")
  })

  it('★ 底行只剩「自动放置」与唯一主键（v32 / §3.2 / 样稿 p114）', () => {
    expect(queue).toMatch(
      /v-else-if="[\s\S]*?setup\.currentSideSetupBlocker === null[\s\S]*?currentSidePlaced[\s\S]*?"/,
    )
    // 底行不再报「待落位数」、不再挂空军槽与名册
    expect(queue).not.toContain('待落位')
    expect(queue).not.toContain('queue__slot')
    expect(queue).not.toContain('queue__roster')
    expect(queue).toContain('自动放置')
    expect(queue).toContain('runPresetSetup()')
    expect(queue).toContain('setupPrimary')
    // 确认动作仍只走 store 的分方收束，不在 UI 里绕过待落位
    expect(queue).toContain('setup.confirmSideSetup()')
    /*
     * ★ 2026-12-04：`allPlaced` 不能复用 `initialPlacementsComplete` —— 后者含
     *   `setupSideCursor === null`，游标停在本方时恒为 false ⇒ 落满后「确认」永不出现。
     */
    expect(queue).toContain('const allPlaced = computed(() => setup.placementsComplete)')
    expect(queue).not.toContain('setup.initialPlacementsComplete')
  })

  it('★ 房主的「开始游戏」常驻置灰、双方确认才亮，且不遮蔽「确认」交棒（2026-12-08）', () => {
    const gate = readFileSync('src/components/game/use-online-start-gate.ts', 'utf8')
    /*
     * 房主本方落齐时必须还能点「确认」交棒：开局按钮若还用 v-if/v-else 抢同一条链，
     * 房主端就永远见不到换手入口（2026-12-08 实测）。这里钉成两枚独立的 v-if。
     */
    const confirmIdx = queue.indexOf('setup.confirmSideSetup()')
    const startIdx = queue.indexOf('onlineStartPanel !== null')
    expect(confirmIdx).toBeGreaterThan(-1)
    expect(startIdx).toBeGreaterThan(confirmIdx)
    expect(queue).toContain('v-if="onlineStartPanel !== null"')
    expect(queue).not.toContain('v-else-if="onlineStartPanel')
    // 未到 ready 一律压暗（aria-disabled，仓库口径不摆 :disabled）；ready 才挂琥珀亮起态
    expect(queue).toContain(
      ":aria-disabled=\"onlineStartPanel.kind !== 'ready' ? 'true' : undefined\"",
    )
    expect(queue).toContain("'queue__foot-btn--online-dim': onlineStartPanel.kind !== 'ready'")
    expect(queue).toMatch(/\.queue__foot-btn--online-dim\s*\{/)
    // 压暗时点击仍走 onOnlineStartClick 给原因，不静默
    expect(queue).toContain('@click="onOnlineStartClick()"')
    // 联机初设期不再让 setupPrimary 另出一枚同名「开始游戏」
    expect(queue).toContain("if (online.active && online.stage === 'setup') return null")
    // 按钮文案统一为「开始游戏」，不再按 waiting 换成「等待对方布设…」
    expect(gate).toContain("label: '开始游戏'")
    expect(gate).not.toContain("label: '等待对方布设…'")
    /*
     * ★ 对方先确认、游标回到本方时，本方还没点「确认」不能提前亮灯
     *   （2026-12-08 实测：剧本 1 苏联先确认 ⇒ 房主轴心落齐未确认时 ready）。
     */
    expect(gate).toContain('const myConfirmed')
    expect(gate).toContain('if (!myConfirmed)')
    /*
     * ★ 2v2 空席未补时不能亮灯（正文写着「四席全部落座」，按钮却 ready 的旧坑）。
     */
    expect(gate).toContain('online.teamRosterFull')
  })

  it('★ 撤回图标常显：无可撤操作只压暗待命（aria-disabled），整枚不消失', () => {
    expect(queue).not.toContain('撤回上一步')
    // 2026-12-02（v8 重排）：撤回进顶栏图标带、常显；存读档收进设置菜单（退出必须最后）
    const band = table.slice(table.indexOf('<header class="gt__band"'))
    expect(band).toContain('gt__band-undo')
    expect(band.indexOf('gt__band-undo')).toBeLessThan(band.indexOf('gt__band-gear'))
    const gear = readFileSync('src/components/game/GearMenu.vue', 'utf8')
    expect(gear.indexOf('存读档')).toBeLessThan(gear.indexOf('退出对局'))
    // 主列不再混入设置；设置只走齿轮菜单组件
    expect(band).toContain('<GearMenu')
    expect(table).toContain('workbench.undoLastOperationNow()')
    // 常显 + 压暗待命：用共用入口自己的 canUndoOperation，不按条件整枚隐藏，也不摆 disabled
    expect(table).toContain(':aria-disabled="!workbench.canUndoOperation"')
    expect(table).toContain("'is-idle': !workbench.canUndoOperation")
    expect(table).not.toContain('setup.undoLastPlacementNow()')
    expect(table).not.toContain(':disabled=')
  })
})
