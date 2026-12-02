/**
 * **表抽屉的图注**（p21）
 *
 * CRT 四张是官方图表卡，图注必须写官方页号；其余屏是补给 / TEC / 变量等
 * 各自的原卡，图注用卡面标题，不能一律冒充“官方图表 v4.3”。
 * 页号从卡面标题里取（`第 3 页`），取不到才退回屏内序号。
 */
const OFFICIAL_PAGE = /第\s*(\d+)\s*页/

/** 去掉标题里的括号注释（规则号、说明），只留卡面短名 */
function shortTitleOf(title: string): string {
  if (title === '') return ''
  return title
    .replace(/（[^）]*）/g, '')
    .replace(/\s*·\s*/g, ' · ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * @param scan 一张印卡扫描图（只要有 `title`）
 * @param screen 当前屏（`crt` 才走官方图表图注）
 * @param index 该屏内的序号（0 起，标题里没有页号时兜底）
 */
export function panelScanCaptionOf(
  scan: { title: string },
  screen: string,
  index: number,
): string {
  if (screen === 'crt') {
    const page = scan.title.match(OFFICIAL_PAGE)?.[1] ?? String(index + 1)
    return `官方图表 v4.3 · 第 ${page} 页`
  }
  return shortTitleOf(scan.title)
}
