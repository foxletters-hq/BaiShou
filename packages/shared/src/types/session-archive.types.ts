/**
 * 冷热分片会话归档（Sealed Cold Shards + Hot Tail JSON）共享类型与文件名工具。
 *
 * 主文件：`Sessions/<sessionId>.json`
 * 冷分片：`Sessions/<sessionId>.part-0001.json`、`Sessions/<sessionId>.part-0002.json` ...
 */

export interface SessionColdShardMeta {
  /** 1-based 分片序号（对应 .part-0001.json） */
  part: number
  /** 位于 Sessions/ 目录下的文件名，例如 "<sessionId>.part-0001.json" */
  fileName: string
  /** 分片内最小 orderIndex（含） */
  minOrderIndex: number
  /** 分片内最大 orderIndex（含） */
  maxOrderIndex: number
  /** 分片内消息条数 */
  messageCount: number
  /** 分片序列化 JSON 文本的 32 位十六进制 MD5 */
  md5: string
  /** 可选边界校验锚点：分片首条消息 ID */
  firstMessageId?: string
  /** 可选边界校验锚点：分片末条消息 ID */
  lastMessageId?: string
}

export interface SessionColdShardFilePayload<TMessage = unknown> {
  formatVersion: 1
  sessionId: string
  part: number
  minOrderIndex: number
  maxOrderIndex: number
  messageCount: number
  messages: TMessage[]
}

const COLD_SHARD_FILE_RE = /^(.+)\.part-(\d{4,})\.json$/i

function basenameOfPath(filePathOrName: string): string {
  const normalized = String(filePathOrName ?? '')
    .replace(/\\/g, '/')
    .trim()
  if (!normalized) return ''
  const idx = normalized.lastIndexOf('/')
  return idx >= 0 ? normalized.slice(idx + 1) : normalized
}

/**
 * 解析会话冷分片文件名（支持传入纯文件名或完整路径）。
 * 匹配 `<sessionId>.part-0001.json` 格式，不匹配隐藏文件或非法序号。
 */
export function parseSessionColdShardFileName(
  fileNameOrPath: string
): { sessionId: string; part: number; fileName: string } | null {
  const base = basenameOfPath(fileNameOrPath)
  if (!base || base.startsWith('.')) return null
  const match = base.match(COLD_SHARD_FILE_RE)
  if (!match) return null
  const sessionId = match[1]?.trim() ?? ''
  const part = Number.parseInt(match[2] ?? '', 10)
  if (!sessionId || sessionId.startsWith('.') || !Number.isFinite(part) || part < 1) {
    return null
  }
  return { sessionId, part, fileName: base }
}

/**
 * 判断文件名（或路径）是否为会话冷分片文件（`*.part-0001.json`）。
 * 所有扫描 `Sessions/` 目录列举独立会话的入口都应使用此函数过滤，避免将分片误判为新会话。
 */
export function isSessionColdShardFileName(fileNameOrPath: string): boolean {
  return parseSessionColdShardFileName(fileNameOrPath) !== null
}

/**
 * 生成标准冷分片文件名：`<sessionId>.part-0001.json`
 */
export function formatSessionColdShardFileName(sessionId: string, part: number): string {
  const normalizedPart = Math.max(1, Math.floor(part))
  return `${sessionId}.part-${String(normalizedPart).padStart(4, '0')}.json`
}

/**
 * 从 `Sessions/` 目录下的 `.json` 文件名（或路径）提取归属的主 `sessionId`：
 * - `<sessionId>.part-0001.json` -> `<sessionId>`
 * - `<sessionId>.json` -> `<sessionId>`
 * - 非 `.json` 或隐藏文件 -> `null`
 */
export function extractSessionIdFromSessionJsonFileName(fileNameOrPath: string): string | null {
  const base = basenameOfPath(fileNameOrPath)
  if (!base || base.startsWith('.') || !/\.json$/i.test(base)) {
    return null
  }
  const shard = parseSessionColdShardFileName(base)
  if (shard) {
    return shard.sessionId
  }
  const id = base.slice(0, -5).trim()
  return id && !id.startsWith('.') ? id : null
}

/**
 * 归一化并按 `part` 升序排列会话归档中的 `coldShards` 元数据（兼容顶层或 `session.coldShards`）。
 */
export function normalizeSessionColdShards(raw: unknown): SessionColdShardMeta[] {
  if (!raw || typeof raw !== 'object') {
    if (!Array.isArray(raw)) return []
  }
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as Record<string, unknown>).coldShards)
      ? ((raw as Record<string, unknown>).coldShards as unknown[])
      : Array.isArray(
            ((raw as Record<string, unknown>).session as Record<string, unknown> | undefined)
              ?.coldShards
          )
        ? (((raw as Record<string, unknown>).session as Record<string, unknown>)
            .coldShards as unknown[])
        : []

  const normalized: SessionColdShardMeta[] = []
  const seenParts = new Set<number>()
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const part = Number(rec.part)
    const fileName = typeof rec.fileName === 'string' ? rec.fileName.trim() : ''
    const minOrderIndex = Number(rec.minOrderIndex)
    const maxOrderIndex = Number(rec.maxOrderIndex)
    const messageCount = Number(rec.messageCount)
    const md5 = typeof rec.md5 === 'string' ? rec.md5.trim() : ''
    if (
      !Number.isInteger(part) ||
      part < 1 ||
      seenParts.has(part) ||
      !fileName ||
      !Number.isFinite(minOrderIndex) ||
      !Number.isFinite(maxOrderIndex) ||
      !Number.isFinite(messageCount) ||
      messageCount < 0
    ) {
      continue
    }
    seenParts.add(part)
    normalized.push({
      part,
      fileName,
      minOrderIndex,
      maxOrderIndex,
      messageCount,
      md5,
      ...(typeof rec.firstMessageId === 'string' && rec.firstMessageId.trim()
        ? { firstMessageId: rec.firstMessageId.trim() }
        : {}),
      ...(typeof rec.lastMessageId === 'string' && rec.lastMessageId.trim()
        ? { lastMessageId: rec.lastMessageId.trim() }
        : {})
    })
  }
  normalized.sort((a, b) => a.part - b.part)
  return normalized
}
