/**
 * 文本导出（对局记录 / 快照）—— 走一次性的 `<a download>`，不依赖 Tauri 文件对话框。
 *
 * 任何异常都吞掉：导出失败绝不能影响对局本身。
 */
export function downloadTextFile(
  file: { filename: string; text: string },
  mime = 'application/jsonl;charset=utf-8',
): void {
  try {
    const blob = new Blob([file.text], { type: mime })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = file.filename
    anchor.rel = 'noopener'
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  } catch {
    // 导出失败不得影响对局
  }
}
