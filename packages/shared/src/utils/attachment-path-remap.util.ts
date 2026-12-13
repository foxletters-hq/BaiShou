import { resolveAttachmentAbsolutePath } from './message-attachment.util'

/**
 * 从任意平台绝对路径 / URI 中提取 `{VaultName}/Attachments/{rest}` 或 `{VaultName}/Journals/{rest}`。
 * 用于跨端同步后把 Android / Windows 路径映射到当前存储根（含日记内 `Journals/YYYY/MM/attachment/...` 图片）。
 */
export function extractVaultAttachmentsRelativePath(rawPath: string): string | null {
  if (!rawPath?.trim()) return null
  const abs = resolveAttachmentAbsolutePath(rawPath.trim()).replace(/\\/g, '/')
  const attMatch = abs.match(/([^/]+)\/Attachments\/(.+)$/i)
  if (attMatch?.[1] && attMatch[2] != null) {
    return `${attMatch[1]}/Attachments/${attMatch[2]}`
  }
  const journalMatch = abs.match(/([^/]+)\/Journals\/(.+)$/i)
  if (journalMatch?.[1] && journalMatch[2] != null) {
    return `${journalMatch[1]}/Journals/${journalMatch[2]}`
  }
  return null
}

/**
 * 将外端绝对路径（如 `/storage/emulated/0/...` 或 `D:/OtherRoot/...`）
 * 重写到当前 `storageRoot/{VaultName}/(Attachments|Journals)/...`。
 * 已在本机 root 下、或非受管 Vault 资源路径则原样返回（去协议后的绝对路径）。
 */
export function remapAttachmentPathToStorageRoot(rawPath: string, storageRoot: string): string {
  if (!rawPath?.trim()) return ''
  const trimmed = rawPath.trim()
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('content://') ||
    trimmed.startsWith('blob:')
  ) {
    return trimmed
  }

  const root = storageRoot.replace(/\\/g, '/').replace(/\/+$/, '')
  const abs = resolveAttachmentAbsolutePath(trimmed).replace(/\\/g, '/')
  if (!root) return abs

  if (abs === root || abs.startsWith(`${root}/`)) {
    return abs
  }

  const relative = extractVaultAttachmentsRelativePath(trimmed)
  if (relative) {
    const slashIdx = relative.indexOf('/')
    const vaultSegment = slashIdx > 0 ? relative.slice(0, slashIdx) : ''
    const restAfterVault = slashIdx > 0 ? relative.slice(slashIdx + 1) : relative
    if (
      vaultSegment &&
      (root === vaultSegment || root.toLowerCase().endsWith(`/${vaultSegment.toLowerCase()}`))
    ) {
      return `${root}/${restAfterVault}`
    }
    return `${root}/${relative}`
  }

  return abs
}
