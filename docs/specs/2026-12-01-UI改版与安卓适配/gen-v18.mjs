import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const src = fs.readFileSync(DIR + '/mockup-v17.html', 'utf8')
const OUT = DIR + '/mockup-v18.html'

const addStyle = `<style>
  .scn { position: absolute; inset: 0; display: flex; flex-direction: column; background: #0b0c0b; }
  .scn__bar { flex: 0 0 44px; display: flex; align-items: center; gap: 10px; padding: 0 10px;
    border-bottom: 1px solid #2a2f2a; background: #12150f; }
  .scn__bar .back { display: flex; align-items: center; height: 28px; padding: 0 8px 0 4px;
    font-size: 11px; color: #b3bab4; }
  .scn__bar h1 { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: 0.04em;
    color: #f2f6f3; }
  .scn__bar .cnt { margin-left: auto; font-size: 9.5px; color: #7f8880; letter-spacing: 0.04em; }
  .scn__body { flex: 1 1 auto; display: grid; grid-template-columns: 484px 320px; gap: 10px;
    padding: 10px; min-height: 0; }
  .scn__left { display: flex; flex-direction: column; gap: 3px; min-width: 0; min-height: 0; }
  .sgrp { display: flex; align-items: baseline; gap: 8px; padding: 3px 2px 1px; }
  .sgrp b { font-size: 11px; font-weight: 600; color: #e7ece7; letter-spacing: 0.03em; }
  .sgrp i { font-style: normal; font-size: 9px; color: #7f8880; }
  .scard { display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 9px;
    border: 1px solid #2a2f2a; background: #151815; }
  .scard--on { border-color: #c6d0cb; background: #23281f; }
  .scard__id { flex: 0 0 auto; min-width: 26px; font-size: 10px; color: #7f8880; }
  .scard--on .scard__id { color: #f2f6f3; }
  .scard__nm { flex: 1 1 auto; min-width: 0; font-size: 11.5px; color: #e7ece7;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .scard--on .scard__nm { color: #f2f6f3; font-weight: 600; }
  .scard__dt { flex: 0 0 auto; font-size: 9.5px; color: #7f8880; }
  .scard__tn { flex: 0 0 50px; text-align: right; font-size: 9.5px; color: #b3bab4; }
  .scard__tag { flex: 0 0 auto; font-size: 9px; line-height: 15px; padding: 0 4px;
    border: 1px solid #4a5240; color: #c6d0cb; }
  .scard__ck { flex: 0 0 12px; text-align: right; font-size: 10px; color: #a8d1a4; }
  .scn__right { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .ssheet { flex: 1 1 auto; border: 1px solid #2a2f2a; background: #151815;
    display: flex; flex-direction: column; min-height: 0; }
  .ssheet__h { flex: 0 0 28px; display: flex; align-items: center; padding: 0 9px;
    border-bottom: 1px solid #2a2f2a; }
  .ssheet__h span { font-size: 11px; color: #f2f6f3; letter-spacing: 0.03em; }
  .ssheet__h i { margin-left: auto; font-style: normal; font-size: 9px; color: #7f8880; }
  .sfacts { padding: 3px 9px 5px; }
  .sfact { display: flex; align-items: baseline; justify-content: space-between; gap: 8px;
    font-size: 10px; line-height: 24px; border-bottom: 1px solid #1c2019; }
  .sfact:last-child { border-bottom: 0; }
  .sfact--blk { display: block; padding: 3px 0; line-height: 1.45; }
  .sfact--blk span { display: block; font-size: 9px; color: #7f8880; }
  .sfact--blk b { display: block; text-align: left; }
  .sfact span { flex: 0 0 auto; color: #7f8880; }
  .sfact b { color: #e7ece7; font-weight: 400; font-variant-numeric: tabular-nums;
    text-align: right; }
  .shead { flex: 0 0 auto; display: flex; align-items: baseline; padding: 5px 9px 3px; font-size: 9px; letter-spacing: 0.08em;
    color: #7f8880; border-top: 1px solid #22261f; }
  .shead i { margin-left: auto; font-style: normal; letter-spacing: 0; color: #4f574d; }
  .mseg { display: flex; gap: 4px; padding: 0 9px 2px; }
  .mini { flex: 1 1 0; text-align: center; font-size: 10.5px; line-height: 26px;
    border: 1px solid #2a2f2a; color: #b3bab4; }
  .mini.on { border-color: #c6d0cb; background: #23281f; color: #f2f6f3; }
  .snote { padding: 2px 9px 6px; font-size: 9px; line-height: 1.5; color: #7f8880; }
  .srow { display: flex; align-items: center; gap: 8px; height: 24px; padding: 0 9px;
    font-size: 10px; color: #b3bab4; }
  .srow b { margin-left: auto; font-weight: 400; color: #e7ece7; }
  .srow i { font-style: normal; color: #7f8880; }
  .slock { padding: 4px 9px 6px; font-size: 10px; line-height: 1.55; color: #e8dfc4; }
  .scall { flex: 0 0 auto; padding: 8px 9px 9px; margin-top: auto; border-top: 1px solid #22261f; }
  .scall div { display: grid; place-items: center; height: 32px; font-size: 12px;
    font-weight: 700; letter-spacing: 0.04em; border: 1px solid #c6d0cb;
    background: #c6d0cb; color: #12150f; }
  /* 任务目标 / 胜利条件（BaseDialog 440） */
  .mdl__box--w { width: 470px; }
  .brief { display: flex; flex-direction: column; gap: 5px; padding: 8px 12px 0; }
  .brief h4 { margin: 0 0 2px; font-size: 9px; font-weight: 400; letter-spacing: 0.06em;
    color: #7f8880; }
  .brief__i { display: flex; align-items: baseline; gap: 8px; font-size: 10.5px; line-height: 1.42;
    color: #b3bab4; }
  .brief__i span { flex: 1 1 auto; }
  .brief__i em { flex: 0 0 auto; font-style: normal; font-size: 9px; padding: 0 3px;
    border: 1px solid #2a2f2a; color: #a8d1a4; }
  .mdl__ft--r { justify-content: flex-end; }
  .mdl__ft--r .dbtn { flex: 0 0 92px; }
</style>
`

function phone(id, inner) {
  return `      <div class="phone" id="${id}">
${inner}
      </div>`
}

function card(id, name, dt, turns, on, tag) {
  const tg = tag === undefined ? '' : `<span class="scard__tag">${tag}</span>`
  return (
    `            <div class="scard${on ? ' scard--on' : ''}">` +
    `<span class="scard__id num">${id}</span>` +
    `<span class="scard__nm">${name}</span>` +
    `<span class="scard__dt num">${dt}</span>` +
    `<span class="scard__tn num">${turns} 回合</span>` +
    tg +
    `<span class="scard__ck">${on ? '✓' : ''}</span></div>`
  )
}

const NORMALS = [
  ['01', 'Smolensk Campaign', '8 Jul 41 – 8 Sep 41', 19],
  ['02', 'Short Campaign', '8 Jul 41 – 1 Aug 41', 8],
  ['03', 'Late July Start', '22 Jul 41 – 8 Sep 41', 15],
  ['04', '1st Counteroffensive', '22 Jul 41 – 1 Aug 41', 4],
  ['05', 'Early August Start', '8 Aug 41 – 8 Sep 41', 10],
  ['06', '2nd Counteroffensive', '8 Aug 41 – 22 Aug 41', 5],
  ['07', '3rd Counteroffensive', '26 Aug 41 – 8 Sep 41', 5],
]

const SHARED = { '02': '共用 01', '04': '共用 03', '06': '共用 05' }

function normalCards(onId) {
  return NORMALS.map((r) => card(r[0], r[1], r[2], r[3], onId === r[0], SHARED[r[0]]))
    .join('\n')
}

const TEACH_CARD = card('Intro', 'Vitebsk', '8 Jul 41 – 8 Jul 41', 1, false, '教学 · 单回合')

function scenarioPage(id, opts) {
  const o = opts || {}
  const left = `        <div class="scn__left">
          <div class="sgrp"><b>教学模式</b><i>逐步引导 · 苏军由脚本代演（下面常规组的同一剧本可正常 PvE 打）</i></div>
${o.teachCard}
          <div class="sgrp"><b>常规剧本</b><i>7 个 · 全部可正常 PvE 打</i></div>
${o.cards}
        </div>`

  const right = `        <div class="scn__right">
          <div class="ssheet">
            <div class="ssheet__h"><span>对局设置</span><i>剧本 ${o.scenarioId}</i></div>
            <div class="sfacts">
${o.facts.join('\n')}
            </div>
            <div class="shead">对局模式</div>
${o.modeHtml}
            <div class="shead">开局共识<i>4.0</i></div>
            <div class="srow"><span>已采用</span><b>0 项</b><i>›</i></div>
            <div class="scall"><div>进入初设 →</div></div>
          </div>
        </div>`

  return phone(
    id,
    `        <div class="scn">
          <div class="scn__bar">
            <span class="back">← 开始台</span>
            <h1>战役部署</h1>
            <span class="cnt">8 个剧本</span>
          </div>
          <div class="scn__body">
${left}
${right}
          </div>
        </div>`,
  )
}

const fact = (k, v, blk) =>
  `              <div class="sfact${blk ? ' sfact--blk' : ''}"><span>${k}</span><b>${v}</b></div>`

/* ── p68：常规剧本 01 · SOLO ── */
const p68 = scenarioPage('p68', {
  teachCard: TEACH_CARD,
  cards: normalCards('01'),
  scenarioId: '01',
  facts: [
    fact('先手', '轴心国'),
    fact('初设', '独立'),
    fact('回合', '19 回合'),
    fact('天气', '正常飞行'),
  ],
  modeHtml: `            <div class="mseg"><span class="mini on">SOLO</span><span class="mini">PVP</span><span class="mini">PVE</span></div>`,
})

/* ── p69：教学模式（Intro 教学卡） ── */
const p69 = scenarioPage('p69', {
  teachCard: card('Intro', 'Vitebsk', '8 Jul 41 – 8 Jul 41', 1, true, '教学 · 单回合'),
  cards: normalCards(''),
  scenarioId: 'Intro',
  facts: [
    fact('先手', '轴心国'),
    fact('初设', '独立'),
    fact('回合', '1 回合'),
    fact('天气', '正常飞行（教学固定）'),
    fact('教学', '玩家执轴心 · 苏军由脚本代演 · 逐步引导'),
  ],
  modeHtml: `            <p class="slock">人机（苏军 AI · 教学固定）</p>`,
})

/* ── p70：纯 PVE（Intro 走常规组） ── */
const p70 = scenarioPage('p70', {
  teachCard: TEACH_CARD,
  cards: normalCards('') + '\n' + card('Intro', 'Vitebsk', '8 Jul 41 – 8 Jul 41', 1, true),
  scenarioId: 'Intro',
  facts: [
    fact('先手', '轴心国'),
    fact('初设', '独立'),
    fact('回合', '1 回合'),
    fact('天气', '受限飞行'),
    fact('对局', '纯 PVE：玩家执轴心国，苏联没有玩家回合（只在战斗时由 AI 作答 / 选撤退落点）', true),
  ],
  modeHtml: `            <p class="slock">人机（玩家执轴心国 · 苏联由 AI 代演 · 剧本固定）</p>`,
})

/* ── p71：任务目标 / 胜利条件（唯一出口「确定」） ── */
const p71 = phone(
  'p71',
  `        <div class="scn">
          <div class="scn__bar">
            <span class="back">← 开始台</span>
            <h1>战役部署</h1>
            <span class="cnt">8 个剧本</span>
          </div>
          <div class="scn__body">
            <div class="scn__left">
              <div class="sgrp"><b>教学模式</b><i>逐步引导 · 苏军由脚本代演（下面常规组的同一剧本可正常 PvE 打）</i></div>
${TEACH_CARD}
              <div class="sgrp"><b>常规剧本</b><i>7 个 · 全部可正常 PvE 打</i></div>
${normalCards('01')}
            </div>
            <div class="scn__right"></div>
          </div>
          <div class="mdl">
            <div class="mdl__box mdl__box--w">
              <div class="mdl__hd">任务目标 / 胜利条件 · Smolensk Campaign<span class="x">×</span></div>
              <div class="brief">
                <div>
                  <h4>任务目标</h4>
                  <div class="brief__i"><span>轴方：夺取并保持斯摩棱斯克、维捷布斯克、奥尔沙、莫吉廖夫、博布鲁伊斯克的控制</span><em>5.0a</em></div>
                  <div class="brief__i"><span>苏方：守住维亚济马与勒热夫，并控制 11 个目标格中的多数</span><em>5.0a · 5.0c</em></div>
                </div>
                <div>
                  <h4>胜利条件</h4>
                  <div class="brief__i"><span>终局（第 19 回合末，8 Sep 41）：苏方控制维亚济马、勒热夫且至少 7 个目标格 ⇒ 苏方胜</span><em>5.0a</em></div>
                  <div class="brief__i"><span>轴方控制五座城市的全部格且至少 6 个目标格 ⇒ 轴方胜；两者都不满足为平局</span><em>5.0a</em></div>
                  <div class="brief__i"><span>8 月 19 日或以后任一回合开始时：苏方至少 9 个目标格 / 轴方至少 8 个目标格 ⇒ 决定性胜利</span><em>5.0b</em></div>
                  <div class="brief__i"><span>目标格 11 处：36.13、37.24、38.05、40.31、41.21、43.14、46.17、46.20、46.29、48.25、52.09；控制＝格内有可攻击单位（空格取最后拥有者）</span><em>5.0c</em></div>
                </div>
                <div>
                  <h4>限制</h4>
                  <div class="brief__i"><span>苏方首回合所有地面单位以 1/2 MA 移动（DG 等模式效果可再下调）</span><em>剧本 1 / 1.5</em></div>
                  <div class="brief__i"><span>轴方编内卡车全部满载初设</span><em>剧本 1</em></div>
                  <div class="brief__i"><span>12 个德军装甲 / 摩托化师抽签：4 个沿道路西移 3 格，4 个以摩托化团换死亡堆中的侦察营</span><em>ch10 / 剧本 1</em></div>
                </div>
              </div>
              <div class="mdl__ft mdl__ft--r">
                <div class="dbtn dbtn--p">确定</div>
              </div>
            </div>
          </div>
        </div>`,
)

const frames =
  addStyle +
  `    <div class="wrap">
      <p class="cap"><b>p68 · 战役部署（常规 · 01 Smolensk Campaign · SOLO）</b>
        剧本卡一行给足四件事：编号 / 名 / 起止日 / 回合数；没有独立初设的 02、04、06 挂「共用 0X」小签（来源 sharedSetupWith），不再让人猜。右栏是一整条决策列：对局设置四行事实 → 对局模式三枚 → 开局共识一行 → 底部「进入初设 →」主按钮（原在顶栏，现挪到这条列的末端）。</p>
${p68}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p69 · 教学模式（Intro Vitebsk 教学卡）</b>
        点教学卡整页只变三处：卡打勾、天气改「正常飞行（教学固定）」、多一行「教学」（玩家执轴心 · 苏军由脚本代演 · 逐步引导）；模式三枚不摆，只留一行锁定「人机（苏军 AI · 教学固定）」——不可选就不给可选的形状。</p>
${p69}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p70 · 纯 PVE（同一张 Intro 走常规组）</b>
        剧本 id 相同、开局方式不同：常规组里选 Intro 就是纯 PVE——多一行「对局」（玩家执轴心国，苏联没有玩家回合…），模式锁「人机（玩家执轴心国 · 苏联由 AI 代演 · 剧本固定）」。教学不是给剧本加勾，而是另一条入口。</p>
${p70}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p71 · 任务目标 / 胜利条件（进初设前的唯一一道门）</b>
        点「进入初设 →」不直接进棋桌：先出这枚 440 宽窗（ScenarioBriefingDialog），三段「任务目标 / 胜利条件 / 限制」，条目逐字取自 scenarios.json 的 briefing，条款号只进右侧小签；底行只有「确定」一枚——确认即 requestEnterSetup → 棋桌。</p>
${p71}
    </div>
`

fs.writeFileSync(OUT, src.replace('</body>', frames + '</body>'), 'utf8')
console.log('written ' + OUT)
