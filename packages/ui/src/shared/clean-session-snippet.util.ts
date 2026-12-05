/**
 * 清理会话列表摘要中的原始 Markdown 标记噪声（如 `---`、`##`、`**`、代码块围栏、链接语法等），
 * 让会话历史面板中的预览文案干净易读，避免标题与带符号的正文糊成一团。
 */
export function cleanSessionSnippet(raw?: string | null): string {
  if (!raw) return ''
  let text = String(raw)

  // 移除 HTML 注释与围栏代码语言标记（保留围栏内可读文本）
  text = text.replace(/<!--[\s\S]*?-->/g, ' ')
  text = text.replace(/```[a-zA-Z0-9_-]*\s*/g, ' ')
  text = text.replace(/~~~[a-zA-Z0-9_-]*\s*/g, ' ')

  // 按行移除水平分割线、标题井号、引用尖括号与列表前缀
  text = text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim()
      if (/^(?:-{3,}|_{3,}|\*{3,})$/.test(trimmed)) return ''
      return trimmed
        .replace(/^#{1,6}\s+/, '')
        .replace(/^>+\s*/, '')
        .replace(/^(?:[-*+]|\d+\.)\s+\[[ xX]\]\s+/, '')
        .replace(/^(?:[-*+])\s+/, '')
    })
    .join(' ')

  // 行内分隔线（如单行拼接后的 " --- ## "）
  text = text.replace(/(?:^|\s)(?:-{3,}|_{3,})(?=\s|$)/g, ' ')
  text = text.replace(/(?:^|\s)#{1,6}\s+/g, ' ')

  // 图片与链接语法收敛为可读文本
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) =>
    alt?.trim() ? `[${alt.trim()}]` : '[IMG]'
  )
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')

  // 移除粗体、斜体、删除线、行内反引号包裹符号
  text = text.replace(/(\*\*|__|~~)/g, '')
  text = text.replace(/`([^`]+)`/g, '$1')
  text = text.replace(/`+/g, '')
  text = text.replace(/(^|\s)\*([^*\n]+)\*(?=\s|$)/g, '$1$2')

  return text.replace(/\s+/g, ' ').trim()
}
