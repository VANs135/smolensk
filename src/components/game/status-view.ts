/** p23：战况菜单的五种子视图；窗头副题与视图一一对应 */
export type StatusView = 'feedback' | 'record' | 'reinforcement' | 'supply' | 'victory'

const STATUS_HEAD: Readonly<Record<StatusView, string>> = {
  feedback: '操作反馈',
  record: '战况｜记录轨与盒',
  reinforcement: '战况｜增援',
  supply: '战况｜补给账本',
  victory: '战况｜胜利条件',
}

export function statusHeadTitleOf(view: StatusView): string {
  return STATUS_HEAD[view]
}
