export interface SessionMeta {
  id?: string
  vaultName?: string
  vaultId?: string
}

export interface HeadSessionMetaResult extends SessionMeta {
  /** 是否在无需全文读取的前提下已完整确定元数据 */
  complete: boolean
}

function skipWs(src: string, pos: number): number {
  let i = pos
  while (i < src.length) {
    const c = src.charCodeAt(i)
    if (c === 32 || c === 9 || c === 10 || c === 13) i++
    else break
  }
  return i
}

/** 扫描 JSON 字符串字面量，返回闭合引号后一位下标与解码值；截断时返回 null */
function scanJsonString(src: string, start: number): { end: number; value: string } | null {
  if (src.charCodeAt(start) !== 34) return null
  let i = start + 1
  while (i < src.length) {
    const c = src.charCodeAt(i)
    if (c === 92) {
      i += 2
      continue
    }
    if (c === 34) {
      const rawToken = src.slice(start, i + 1)
      try {
        return { end: i + 1, value: JSON.parse(rawToken) as string }
      } catch {
        return null
      }
    }
    i++
  }
  return null
}

/** 扫描并跳过任意 JSON 值，返回该值结束后的下标；截断时返回 -1 */
function skipJsonValue(src: string, start: number): number {
  const i = skipWs(src, start)
  if (i >= src.length) return -1
  const first = src.charCodeAt(i)
  if (first === 34) {
    let p = i + 1
    while (p < src.length) {
      const c = src.charCodeAt(p)
      if (c === 92) {
        p += 2
        continue
      }
      if (c === 34) return p + 1
      p++
    }
    return -1
  }
  if (first === 123 || first === 91) {
    let depth = 0
    let inStr = false
    let p = i
    while (p < src.length) {
      const c = src.charCodeAt(p)
      if (inStr) {
        if (c === 92) {
          p += 2
          continue
        }
        if (c === 34) inStr = false
        p++
        continue
      }
      if (c === 34) {
        inStr = true
      } else if (c === 123 || c === 91) {
        depth++
      } else if (c === 125 || c === 93) {
        depth--
        if (depth === 0) return p + 1
      }
      p++
    }
    return -1
  }
  let p = i
  while (p < src.length) {
    const c = src.charCodeAt(p)
    if (c === 44 || c === 125 || c === 93 || c === 32 || c === 9 || c === 10 || c === 13) {
      break
    }
    p++
  }
  return p > i ? p : -1
}

function scanObjectMetaFields(
  src: string,
  objStart: number
): { meta: SessionMeta; end: number; closed: boolean } {
  const meta: SessionMeta = {}
  if (src.charCodeAt(objStart) !== 123) {
    return { meta, end: -1, closed: false }
  }
  let p = skipWs(src, objStart + 1)
  if (p < src.length && src.charCodeAt(p) === 125) {
    return { meta, end: p + 1, closed: true }
  }

  while (p < src.length) {
    p = skipWs(src, p)
    if (p >= src.length) break
    if (src.charCodeAt(p) === 125) {
      return { meta, end: p + 1, closed: true }
    }
    const keyTok = scanJsonString(src, p)
    if (!keyTok) break
    p = skipWs(src, keyTok.end)
    if (p >= src.length || src.charCodeAt(p) !== 58) break
    p = skipWs(src, p + 1)
    if (p >= src.length) break

    const key = keyTok.value
    if ((key === 'id' || key === 'vaultName' || key === 'vaultId') && src.charCodeAt(p) === 34) {
      const valTok = scanJsonString(src, p)
      if (!valTok) break
      meta[key] = valTok.value
      p = valTok.end
    } else {
      const next = skipJsonValue(src, p)
      if (next < 0) break
      p = next
    }

    p = skipWs(src, p)
    if (p >= src.length) break
    const sep = src.charCodeAt(p)
    if (sep === 44) {
      p++
      continue
    }
    if (sep === 125) {
      return { meta, end: p + 1, closed: true }
    }
    break
  }

  return { meta, end: -1, closed: false }
}

/**
 * 从会话 JSON 头部（如前 32KB）按词法层级安全提取顶层与 `"session": { ... }` 块内的元数据，
 * 严禁穿透进入 `messages` 数组正文，杜绝正则误匹配与整文件 JSON.parse 峰值。
 */
export function parseSessionMetaFromHead(head: string): HeadSessionMetaResult {
  const topMeta: SessionMeta = {}
  let nestedMeta: SessionMeta | null = null
  let nestedClosed = false
  let rootClosed = false

  let p = skipWs(head, 0)
  if (p >= head.length || head.charCodeAt(p) !== 123) {
    return { complete: false }
  }
  p = skipWs(head, p + 1)
  if (p < head.length && head.charCodeAt(p) === 125) {
    return { complete: true }
  }

  while (p < head.length) {
    p = skipWs(head, p)
    if (p >= head.length) break
    if (head.charCodeAt(p) === 125) {
      rootClosed = true
      break
    }
    const keyTok = scanJsonString(head, p)
    if (!keyTok) break
    p = skipWs(head, keyTok.end)
    if (p >= head.length || head.charCodeAt(p) !== 58) break
    p = skipWs(head, p + 1)
    if (p >= head.length) break

    const key = keyTok.value
    if (key === 'session' && head.charCodeAt(p) === 123) {
      const scanned = scanObjectMetaFields(head, p)
      nestedMeta = scanned.meta
      nestedClosed = scanned.closed
      if (!scanned.closed) break
      p = scanned.end
    } else if (
      (key === 'id' || key === 'vaultName' || key === 'vaultId') &&
      head.charCodeAt(p) === 34
    ) {
      const valTok = scanJsonString(head, p)
      if (!valTok) break
      topMeta[key] = valTok.value
      p = valTok.end
    } else {
      const next = skipJsonValue(head, p)
      if (next < 0) break
      p = next
    }

    p = skipWs(head, p)
    if (p >= head.length) break
    const sep = head.charCodeAt(p)
    if (sep === 44) {
      p++
      continue
    }
    if (sep === 125) {
      rootClosed = true
      break
    }
    break
  }

  const id = nestedMeta?.id ?? topMeta.id
  const vaultName = nestedMeta?.vaultName ?? topMeta.vaultName
  const vaultId = nestedMeta?.vaultId ?? topMeta.vaultId
  const complete =
    nestedClosed ||
    rootClosed ||
    (vaultId !== undefined && vaultName !== undefined) ||
    (nestedMeta !== null && (vaultId !== undefined || vaultName !== undefined))

  return { id, vaultName, vaultId, complete }
}

interface TextReplacement {
  start: number
  end: number
  text: string
}

/**
 * 针对超大 JSON（如 >8MB）的零全量 AST 局部头部替换：
 * 仅对 `session` 小对象做 `JSON.parse` 与原地切片替换，并更新/补齐顶层 `vaultName`/`vaultId`/`assistantId`，
 * 跳过 `messages` 大数组不构造任何 JS 对象树，避免生成多份 pretty-printed 大字符串副本。
 */
export function patchLargeSessionJsonHeader(
  rawContent: string,
  targetVaultName: string,
  targetVaultId: string
): string | null {
  let p = skipWs(rawContent, 0)
  if (p >= rawContent.length || rawContent.charCodeAt(p) !== 123) return null
  p = skipWs(rawContent, p + 1)

  const replacements: TextReplacement[] = []
  let hasAnyTopKey = false
  let hasTopVaultName = false
  let hasTopVaultId = false
  let hasTopAssistantId = false
  let closingBracePos = -1

  if (p < rawContent.length && rawContent.charCodeAt(p) === 125) {
    closingBracePos = p
  } else {
    while (p < rawContent.length) {
      p = skipWs(rawContent, p)
      if (p >= rawContent.length) return null
      if (rawContent.charCodeAt(p) === 125) {
        closingBracePos = p
        break
      }
      const keyTok = scanJsonString(rawContent, p)
      if (!keyTok) return null
      hasAnyTopKey = true
      p = skipWs(rawContent, keyTok.end)
      if (p >= rawContent.length || rawContent.charCodeAt(p) !== 58) return null
      const valStart = skipWs(rawContent, p + 1)
      if (valStart >= rawContent.length) return null
      const valEnd = skipJsonValue(rawContent, valStart)
      if (valEnd < 0) return null

      const key = keyTok.value
      if (key === 'session' && rawContent.charCodeAt(valStart) === 123) {
        try {
          const sessionObj = JSON.parse(rawContent.slice(valStart, valEnd)) as Record<
            string,
            unknown
          >
          sessionObj.vaultName = targetVaultName
          sessionObj.vaultId = targetVaultId
          if (!sessionObj.assistantId || sessionObj.assistantId === 'default') {
            sessionObj.assistantId = 'latte'
          }
          replacements.push({
            start: valStart,
            end: valEnd,
            text: JSON.stringify(sessionObj)
          })
        } catch {
          return null
        }
      } else if (key === 'vaultName') {
        hasTopVaultName = true
        replacements.push({ start: valStart, end: valEnd, text: JSON.stringify(targetVaultName) })
      } else if (key === 'vaultId') {
        hasTopVaultId = true
        replacements.push({ start: valStart, end: valEnd, text: JSON.stringify(targetVaultId) })
      } else if (key === 'assistantId') {
        hasTopAssistantId = true
        let existingVal: unknown
        try {
          existingVal = JSON.parse(rawContent.slice(valStart, valEnd))
        } catch {
          existingVal = null
        }
        if (!existingVal || existingVal === 'default') {
          replacements.push({ start: valStart, end: valEnd, text: '"latte"' })
        }
      }

      p = skipWs(rawContent, valEnd)
      if (p >= rawContent.length) return null
      const sep = rawContent.charCodeAt(p)
      if (sep === 44) {
        p++
        continue
      }
      if (sep === 125) {
        closingBracePos = p
        break
      }
      return null
    }
  }

  if (closingBracePos < 0) return null

  const trailingFields: string[] = []
  if (!hasTopVaultName) trailingFields.push(`"vaultName":${JSON.stringify(targetVaultName)}`)
  if (!hasTopVaultId) trailingFields.push(`"vaultId":${JSON.stringify(targetVaultId)}`)
  if (!hasTopAssistantId) trailingFields.push(`"assistantId":"latte"`)

  if (trailingFields.length > 0) {
    const prefix = hasAnyTopKey ? ',' : ''
    replacements.push({
      start: closingBracePos,
      end: closingBracePos,
      text: `${prefix}${trailingFields.join(',')}`
    })
  }

  if (replacements.length === 0) return rawContent
  replacements.sort((a, b) => a.start - b.start)

  const parts: string[] = []
  let cursor = 0
  for (const rep of replacements) {
    if (rep.start < cursor) return null
    parts.push(rawContent.slice(cursor, rep.start), rep.text)
    cursor = rep.end
  }
  parts.push(rawContent.slice(cursor))
  return parts.join('')
}
