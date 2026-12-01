import fs from 'node:fs'

const DIR = 'D:/OCS/smolensk/docs/specs/2026-12-01-UI改版与安卓适配'
const src = fs.readFileSync(DIR + '/mockup-v16.html', 'utf8')
const OUT = DIR + '/mockup-v17.html'

/* ── 追加样式：首页（启动页）与新建确认模态 ── */
const addStyle = `<style>
  .home { position: absolute; inset: 0; background: #0b0c0b; overflow: hidden; }
  /* 底图与渐层照源码 HomeView 的 .home__art：右起，左向压暗 + 底部压暗 + 底图放大避开扫描件书名块 */
  .home__art { position: absolute; inset: 0 0 0 34%;
    background:
      linear-gradient(90deg, #0b0c0b 0%, rgba(11, 12, 11, 0.58) 30%, rgba(11, 12, 11, 0) 74%),
      linear-gradient(0deg, #0b0c0b 0%, rgba(11, 12, 11, 0) 32%),
      url('../../../public/map/Smolensk-map-011717.png') 74% 58% / 140% auto; }
  .home__art::after { content: ''; position: absolute; inset: 0;
    background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='150' height='150'><filter id='g'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='3' stitchTiles='stitch'/><feColorMatrix type='saturate' values='0'/></filter><rect width='150' height='150' filter='url(%23g)'/></svg>");
    background-size: 150px 150px; mix-blend-mode: soft-light; opacity: 0.4; }
  .home__c { position: relative; height: 100%; width: 430px; display: flex; flex-direction: column;
    justify-content: center; padding: 0 32px; }
  .home__kick { display: flex; align-items: center; gap: 10px; font-size: 11px; letter-spacing: 0.18em;
    color: #c6d0cb; }
  .home__kick i { width: 24px; height: 2px; background: #c6d0cb; }
  .home__t { margin: 10px 0 0; font-size: 46px; line-height: 1.05; font-weight: 600; letter-spacing: 0;
    color: #f2f6f3; }
  .home__sub { margin: 8px 0 22px; font-size: 12px; letter-spacing: 0.04em; color: #7f8880; }
  .home__acts { display: flex; flex-direction: column; gap: 6px; width: 268px; }
  .ha { display: flex; align-items: center; justify-content: space-between; gap: 12px; height: 40px;
    padding: 0 12px; border: 1px solid #2a2f2a; background: rgba(21, 24, 21, 0.92); color: #e7ece7;
    font-size: 13px; font-weight: 600; letter-spacing: 0.02em; }
  .ha .ar { color: #7f8880; font-weight: 400; }
  .ha--p { border-color: #c6d0cb; background: #c6d0cb; color: #12150f; }
  .ha--p .ar { color: #12150f; }
  /* 无存档：读取存档置暗，仍占位（三枚固定，位置不跳动） */
  .ha--off { border-color: #1d221d; background: transparent; color: #5f675f; }
  .ha--off .ar { color: #3f463f; }
  .ha__note { margin: 8px 0 0; font-size: 10px; color: #7f8880; }
  /* 模态：新建确认 */
  .mdl { position: absolute; inset: 0; display: grid; place-items: center; background: rgba(6, 7, 6, 0.62); }
  .mdl__box { width: 360px; border: 1px solid #6f776f; background: #151815;
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.7); }
  .mdl__hd { display: flex; align-items: center; height: 34px; padding: 0 12px;
    border-bottom: 1px solid #2a2f2a; font-size: 13px; color: #f2f6f3; }
  .mdl__hd .x { margin-left: auto; color: #7f8880; }
  .mdl__bd { padding: 14px 12px; font-size: 12px; line-height: 1.7; color: #b3bab4; }
  .mdl__bd b { color: #e7ece7; font-weight: 400; }
  .mdl__ft { display: flex; gap: 6px; padding: 10px 12px 12px; }
</style>
`

function phone(id, inner) {
  return `      <div class="phone" id="${id}">
${inner}
      </div>`
}

/** 首页三枚固定动作：新建对局 / 联机游戏 / 读取存档；主 CTA 随「有没有存档」换位 */
function homePage(id, which, opts) {
  const o = opts || {}
  const acts = [
    { key: 'new', label: '新建对局', ar: '›' },
    { key: 'online', label: o.onlineLabel || '联机游戏', ar: '›' },
    { key: 'load', label: '读取存档', ar: '›' },
  ]
    .map((a) => {
      const cls =
        a.key === which ? 'ha ha--p' : a.key === 'load' && o.noSave === true ? 'ha ha--off' : 'ha'
      return `              <button class="${cls}">${a.label} <span class="ar">${a.ar}</span></button>`
    })
    .join('\n')
  const note =
    o.noSave === true ? `            <p class="ha__note">尚无存档 · 读取存档不可用</p>\n` : ''
  return phone(
    id,
    `        <div class="home">
          <div class="home__art"></div>
          <div class="home__c">
            <div class="home__kick"><i></i>OCS / 17</div>
            <h2 class="home__t">斯摩棱斯克</h2>
            <p class="home__sub">Smolensk: Barbarossa Derailed</p>
            <div class="home__acts">
${acts}
            </div>
${note}          </div>
        </div>`,
  )
}

const modalPage = phone(
  'p66',
  `        <div class="home">
          <div class="home__art"></div>
          <div class="home__c">
            <div class="home__kick"><i></i>OCS / 17</div>
            <h2 class="home__t">斯摩棱斯克</h2>
            <p class="home__sub">Smolensk: Barbarossa Derailed</p>
            <div class="home__acts">
              <button class="ha">新建对局 <span class="ar">›</span></button>
              <button class="ha">联机游戏 <span class="ar">›</span></button>
              <button class="ha ha--p">读取存档 <span class="ar">›</span></button>
            </div>
          </div>
          <div class="mdl">
            <div class="mdl__box">
              <div class="mdl__hd">新建对局<span class="x">×</span></div>
              <div class="mdl__bd">新建会替换当前对局。需要保留进度时请先保存。</div>
              <div class="mdl__ft">
                <div class="dbtn dbtn--g">返回</div>
                <div class="dbtn dbtn--p">确认新建</div>
              </div>
            </div>
          </div>
        </div>`,
)

const frames =
  addStyle +
  `    <div class="wrap">
      <p class="cap"><b>p64 · 首页（有存档：读取存档为主）</b>
        首页固定三枚：<b>新建对局</b>、<b>联机游戏</b>、<b>读取存档</b>。有存档时主 CTA 落在「读取存档」上，另两枚为次级入口；位置、宽度、次序都不随状态变。</p>
${homePage('p64', 'load')}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p65 · 首页（无存档：新建对局为主，读取存档置暗）</b>
        主 CTA 在三枚里换位（有存档 → 读取存档，无存档 → 新建对局）；「读取存档」无档时置暗并保位，不让按钮跳动，底下一行小字说明为什么点不动。</p>
${homePage('p65', 'new', { noSave: true })}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p66 · 首页（联机中：联机那枚换成「继续联机对局」）</b>
        联机进行中时三枚不动，只把中间那枚的文案换成 resumeLabel（对局中「继续联机对局」、初设中「继续联机初设」、房主「继续联机准备」、非房主「联机房间 {码} · 等待房主」），主 CTA 跟着落到它上面。</p>
${homePage('p66', 'online', { onlineLabel: '继续联机对局' })}
    </div>
` +
  `    <div class="wrap">
      <p class="cap"><b>p67 · 新建确认（BaseDialog，盖在首页上）</b>
        有进度时点「新建对局」不直接进剧本页，先弹这一枚：正文按状态分叉——<b>有对局</b>写「新建会替换当前对局。需要保留进度时请先保存。」，<b>只有初设</b>写「新建会替换当前初设。返回后可继续初设。」。底行「返回」次、「确认新建」主。</p>
${modalPage.replace('id="p66"', 'id="p67"')}
    </div>
`

fs.writeFileSync(OUT, src.replace('</body>', frames + '</body>'), 'utf8')
console.log('written ' + OUT)
