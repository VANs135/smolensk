import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const src = fs.readFileSync(DIR + '/mockup-v14.html', 'utf8')
const OUT = DIR + '/mockup-v15.html'

/* ── 追加样式：初设页与初设队列卡 ── */
const addStyle = `<style>
  .spbar { display: flex; align-items: center; gap: 10px; height: 44px; padding: 0 10px;
    border-bottom: 1px solid #2a2f2a; background: #12150f; }
  .spbar .back { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px;
    border: 1px solid transparent; color: #b3bab4; }
  .spbar h1 { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: 0.04em; color: #f2f6f3; }
  .spbar .hint { font-size: 10px; color: #7f8880; }
  .spbar .go { margin-left: auto; padding: 0 16px; height: 30px; display: flex; align-items: center;
    border: 1px solid #c6d0cb; background: #c6d0cb; color: #12150f; font-size: 12px; font-weight: 700;
    letter-spacing: 0.04em; }
  .spbody { display: grid; grid-template-columns: 452px 1fr; gap: 12px; padding: 10px; height: 346px; }
  .col { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
  .grp { display: flex; align-items: baseline; gap: 8px; font-size: 10px; letter-spacing: 0.06em;
    color: #7f8880; padding: 2px 2px 0; }
  .grp b { color: #b3bab4; font-weight: 400; }
  .list { flex: 1 1 auto; display: flex; flex-direction: column; gap: 4px; overflow: hidden; }
  .sc { display: flex; align-items: center; gap: 8px; height: 25px; padding: 0 8px;
    border: 1px solid #2a2f2a; background: #151815; }
  .sc.on { border-color: #c6d0cb; background: #23281f; }
  .sc .id { width: 20px; font-size: 10px; color: #7f8880; font-variant-numeric: tabular-nums; }
  .sc.on .id { color: #f2f6f3; }
  .sc .nm { font-size: 11px; color: #e7ece7; }
  .sc.on .nm { color: #f2f6f3; }
  .sc .tt { font-size: 9px; color: #7f8880; }
  .sc .turns { margin-left: auto; font-size: 10px; color: #b3bab4; font-variant-numeric: tabular-nums; }
  .sc .mk { width: 10px; text-align: right; font-size: 10px; color: #a8d1a4; }
  .sheet--side { border: 1px solid #2a2f2a; background: #151815; display: flex; flex-direction: column; }
  .sheet--side .hd { display: flex; align-items: center; gap: 8px; padding: 0 10px; height: 28px;
    border-bottom: 1px solid #2a2f2a; }
  .sheet--side .hd span { font-size: 11px; color: #f2f6f3; letter-spacing: 0.03em; }
  .sheet--side .hd i { margin-left: auto; font-size: 10px; color: #7f8880; font-style: normal; }
  .sheet--side .bd { display: flex; flex-direction: column; gap: 1px; padding: 6px 10px; }
  .sheet--side .bd .r { display: flex; justify-content: space-between; font-size: 11px;
    line-height: 20px; color: #b3bab4; }
  .sheet--side .bd .r b { color: #f2f6f3; font-weight: 400; }
  .sheet--side .mini { border: 1px solid #6f776f; padding: 0 7px; font-size: 10px; line-height: 17px;
    color: #e7ece7; }
  .sheet--side .mini.on { border-color: #c6d0cb; background: #23281f; color: #f2f6f3; }
  .dq { position: absolute; left: 12px; top: 10px; width: 214px; border: 1px solid #2a2f2a;
    background: rgba(21, 24, 21, 0.96); display: flex; flex-direction: column; }
  .dq__hd { display: flex; align-items: center; gap: 6px; height: 24px; padding: 0 8px;
    border-bottom: 1px solid #2a2f2a; }
  .dq__hd span { font-size: 11px; color: #f2f6f3; letter-spacing: 0.03em; }
  .dq__hd i { margin-left: auto; font-style: normal; font-size: 9px; color: #7f8880; }
  .dq__r { display: flex; align-items: center; gap: 6px; height: 22px; padding: 0 8px;
    font-size: 11px; color: #b3bab4; }
  .dq__r b { margin-left: auto; font-weight: 400; color: #f2f6f3; font-variant-numeric: tabular-nums; }
  .dq__f { padding: 7px 8px; border-top: 1px solid #2a2f2a; }
  .dq__f .go { height: 26px; display: flex; align-items: center; justify-content: center;
    border: 1px solid #c6d0cb; background: #c6d0cb; color: #12150f; font-size: 11px; font-weight: 700; }
  .setbox { position: absolute; right: 0; top: 44px; bottom: 22px; width: 320px;
    border: 1px solid #2a2f2a; background: #151815; display: flex; flex-direction: column; }
  .setbox__hd { display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 10px;
    border-bottom: 1px solid #2a2f2a; }
  .setbox__hd span { font-size: 11px; color: #f2f6f3; }
  .setbox__hd i { font-style: normal; font-size: 9px; color: #7f8880; }
  .seg { display: flex; gap: 4px; padding: 6px 10px; }
  .seg span { flex: 1 1 0; text-align: center; font-size: 10px; line-height: 19px; color: #b3bab4;
    border: 1px solid #2a2f2a; }
  .seg span.on { border-color: #c6d0cb; color: #f2f6f3; background: #23281f; }
  .setbox__bd { flex: 1 1 auto; overflow: hidden; padding: 0 10px; }
  .setbox .dln { font-size: 11px; line-height: 17px; color: #b3bab4; }
  .setbox .dln b { color: #f2f6f3; font-weight: 400; }
  .setbox .dsec { font-size: 9px; letter-spacing: 0.08em; color: #7f8880; padding: 6px 0 2px; }
  .pkbox { display: flex; flex-wrap: wrap; gap: 6px; padding-top: 2px; }
  .pkbox img { width: 34px; height: 34px; display: block; border: 1px solid #6f776f; }
</style>
`

function frameById(id) {
  const lines = src.split('\n')
  const startLine = lines.findIndex((l) => l.includes(`class="phone" id="${id}"`))
  if (startLine < 0) throw new Error('frame not found: ' + id)
  let depth = 0
  for (let i = startLine; i < lines.length; i++) {
    depth += (lines[i].match(/<div\b/g) || []).length - (lines[i].match(/<\/div>/g) || []).length
    if (depth === 0) return lines.slice(startLine, i + 1)
  }
  throw new Error('unclosed frame: ' + id)
}

const base = frameById('p15').join('\n')

/* ── p55：战役部署（全屏） ── */
const setupPage = `    <div class="wrap">
      <div class="phone sp" id="p55">
        <div class="spbar">
          <div class="back">
            <svg class="i" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#b3bab4" stroke-width="1.6"><path d="M14 5 7 12l7 7"/></svg>
          </div>
          <h1>战役部署</h1>
          <span class="hint">选剧本 · 定方式 · 达成共识，再进初设布设</span>
          <div class="go">进入初设</div>
        </div>
        <div class="spbody">
          <div class="col">
            <div class="grp"><b>教学模式</b><span>1 个剧本</span><span>·</span><span>逐步引导</span></div>
            <div class="sc"><span class="id num">IN</span><span class="nm">Vitebsk</span><span class="tt">单回合 · 逐步引导</span><span class="turns">1 回合</span><span class="mk"></span></div>
            <div class="grp" style="padding-top: 8px"><b>常规剧本</b><span>7 个剧本</span></div>
            <div class="list">
              <div class="sc on"><span class="id num">01</span><span class="nm">Smolensk Campaign</span><span class="turns">19 回合</span><span class="mk">✓</span></div>
              <div class="sc"><span class="id num">02</span><span class="nm">Short Campaign</span><span class="tt">共用 1</span><span class="turns">8 回合</span></div>
              <div class="sc"><span class="id num">03</span><span class="nm">Late July Start</span><span class="turns">15 回合</span></div>
              <div class="sc"><span class="id num">04</span><span class="nm">1st Counteroffensive</span><span class="tt">共用 3</span><span class="turns">4 回合</span></div>
              <div class="sc"><span class="id num">05</span><span class="nm">Early August Start</span><span class="turns">10 回合</span></div>
              <div class="sc"><span class="id num">06</span><span class="nm">2nd Counteroffensive</span><span class="turns">5 回合</span></div>
              <div class="sc"><span class="id num">07</span><span class="nm">3rd Counteroffensive</span><span class="turns">5 回合</span></div>
            </div>
          </div>
          <div class="col">
            <div class="sheet--side">
              <div class="hd"><span>对局设置</span><i>剧本 01</i></div>
              <div class="bd">
                <div class="r"><span>先手</span><b>轴心国</b></div>
                <div class="r"><span>初设</span><b>独立</b></div>
                <div class="r"><span>回合</span><b class="num">19 回合</b></div>
                <div class="r"><span>天气</span><b>正常飞行</b></div>
              </div>
            </div>
            <div class="sheet--side">
              <div class="hd"><span>对局模式</span><i>开局后锁定</i></div>
              <div class="bd" style="gap: 4px">
                <div style="display: flex; gap: 4px"><span class="mini">SOLO</span><span class="mini">PVP</span><span class="mini on">PVE</span></div>
                <div class="r"><span>AI 打</span><b>苏联</b></div>
              </div>
            </div>
            <div class="sheet--side">
              <div class="hd"><span>开局共识</span><i>7 项</i></div>
              <div class="bd"><div class="r"><span>换手 · 信息纪律 · 撤销 · 计时</span><b class="num">4.0</b></div></div>
            </div>
          </div>
        </div>
      </div>
    </div>
`

/* ── p56：初设棋桌（队列卡 + 右挂初设箱） ── */
const setTable = (() => {
  let out = base
  // 头号：轴方初设
  out = out
    .split('苏-145步兵师')
    .join('轴-106步兵师')
    .split('苏-210步兵师')
    .join('轴-129步兵师')
    .split('苏-26坦克步兵师')
    .join('轴-184装甲营')
    .split('苏-38坦克步兵师')
    .join('轴-SSR-德意志团')
    .split('控制 轴 2 · 苏 9')
    .join('控制 轴 9 · 苏 2')
  // 格盒换成初设队列卡（按 div 深度定位整块，不靠空白缩进）
  const queue = `          <div class="dq">
            <div class="dq__hd"><span>初设</span><i>IV · 专规</i></div>
            <div class="dq__r"><span>固定项 · 自动</span><b>41 枚</b></div>
            <div class="dq__r"><span>地面单位与基地</span><b>0</b></div>
            <div class="dq__r"><span>SP 与运输点</span><b>0</b></div>
            <div class="dq__r"><span>飞机</span><b>0</b></div>
            <div class="dq__f"><div class="go">完成初设</div></div>
          </div>`
  const boxStart = out.indexOf('<div class="hexbox">')
  if (boxStart < 0) throw new Error('hexbox start not found')
  let depth2 = 0
  let boxEnd = boxStart
  for (let i = boxStart; i < out.length; i++) {
    const at = out.indexOf('<div', i)
    const ct = out.indexOf('</div>', i)
    if (ct < 0) throw new Error('hexbox close not found')
    if (at >= 0 && at < ct) {
      depth2++
      i = at + 3
    } else {
      depth2--
      i = ct + 5
      if (depth2 === 0) {
        boxEnd = i
        break
      }
    }
  }
  out = out.slice(0, boxStart) + queue.trimStart() + out.slice(boxEnd)
  // 右挂初设箱（插在 .map 之后，与 .dq 同层需要绝对定位 → 放到 .phone 内、map 之外）
  const panel = `        <div class="setbox">
          <div class="setbox__hd"><span>初设与开局</span><i>IV / 2.2</i></div>
          <div class="seg"><span class="on">地面与基地 0</span><span>SP 与运输点 0</span><span>飞机 0</span></div>
          <div class="setbox__bd">
            <div class="dln">待落位 <b>0</b> 项 · 卡车在编内单入口</div>
            <div class="dsec">固定项已落（选剧本即自动）</div>
            <div class="pkbox">
              <img src="./样稿素材/轴-106步兵师.png" alt="">
              <img src="./样稿素材/轴-129步兵师.png" alt="">
              <img src="./样稿素材/轴-184装甲营.png" alt="">
              <img src="./样稿素材/轴-12军HQ.png" alt="">
              <img src="./样稿素材/轴-SSR-德意志团.png" alt="">
              <img src="./样稿素材/轴-29摩步侦察营.png" alt="">
            </div>
            <div class="dsec">自动处置</div>
            <div class="dln">军力减损已扣 · SP 按面额拆算子 · † 整堆落原文格</div>
            <div class="dln">编队抽签（ch10 / ch11）在完成初设时自动抽取</div>
          </div>
        </div>`
  const mapEnd = '        <div class="foot">'
  if (!out.includes(mapEnd)) throw new Error('foot not found')
  out = out.replace(mapEnd, panel + '\n' + mapEnd)
  // 底行：初设阶段（无增援段 / 无移动段）
  out = out
    .split('1941.7.12')
    .join('1941.7.8')
    .split('回合 <b class="num">3/8</b>')
    .join('回合 <b class="num">1/19</b>')
    .split('受限飞行')
    .join('正常飞行')
    .split('决策方 <b>苏军</b>')
    .join('决策方 <b>轴心</b>')
    .split('<span>增援阶段</span>\n          <span>当日援军</span>')
    .join('<span>初设</span>\n          <span>待落位 0 项</span>')
    .split('<span>移动阶段</span>\n          <span>模式与移动环节</span>')
    .join('<span>初设</span>\n          <span>待落位 0 项</span>')
    .replace('id="p15"', 'id="p56"')
  return out
})()

const frames =
  addStyle +
  `    <div class="wrap">
      <p class="cap"><b>p55 · 战役部署（全屏 844）</b>
        进对局前只有这一页：左列剧本（教学与常规两组，同一剧本两边都能选，卡片左侧勾记「现在选的是哪一种开局」），右列三张 sheet——对局设置（先手 / 初设 / 回合 / 天气）、对局模式（SOLO · PVP · PVE）、开局共识（4.0，折叠成一行）。顶栏只有「返回」、页名与唯一主按钮「进入初设」，不再第二组按钮。</p>
${setupPage}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p56 · 初设棋桌（844，队列卡 + 右挂初设箱）</b>
        初设收在一个地方：地图左上「初设」卡按 固定项 / 地面与基地 / SP 与运输点 / 飞机 四行报剩余，落满就地给「完成初设」——**全程序只有这一枚开局按钮**。右挂 320 箱只做待落位阵列与自动处置的回执（选剧本即自动落固定项、扣减损、拆 SP、† 整堆落原文格），窗里不再放「开始游戏」。</p>
${setTable}
    </div>
`

fs.writeFileSync(OUT, src.replace('</body>', frames + '</body>'), 'utf8')
console.log('written ' + OUT)
