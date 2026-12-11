export function resolveChatAttachmentSrc(filePath?: string | null): string {
  if (!filePath) return ''
  if (
    filePath.startsWith('blob:') ||
    filePath.startsWith('local://') ||
    filePath.startsWith('data:') ||
    filePath.startsWith('http:') ||
    filePath.startsWith('https:')
  ) {
    return filePath
  }
  const normalized = filePath.replace(/\\/g, '/')
  const encoded = normalized
    .split('/')
    .map((seg, idx) => (idx === 0 && /^[a-zA-Z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
    .join('/')
  return `local:///${encoded}`
}

export { formatRelativeTime } from '../../shared/chat-bubble/format-relative-time.util'
