const BRACKET_TIME_PREFIX = /^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}\]\s*/
const BRACKET_TIME_GLOBAL = /\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}\]\s*/g
/** 闭合或未闭合：模型常只吐出 <message-time>YYYY-MM-DD HH:mm 后直接接正文 */
const TAG_TIME = /<message-time>\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?:<\/(?:message-time|time)>)?\s*/gi
const TAG_CONTENT_BLOCK = /<message-content>\s*([\s\S]*?)\s*<\/message-content>/gi
const ORPHAN_MESSAGE_CONTENT_TAG = /<\/?message-content>/gi
const ORPHAN_MESSAGE_TIME_TAG = /<\/?message-time>/gi
const ORPHAN_TIME_CLOSE_TAG = /<\/time>/gi
const ORPHAN_THINKING_TAG = /<\/?thinking>/gi
const ORPHAN_REDACTED_THINKING_TAG = /<\/?redacted_thinking>/gi
const ORPHAN_THINK_TAG = /<\/?think>/gi
const TAG_CONVERSATION_TIME_BLOCK = /<conversation_time>\s*[\s\S]*?<\/conversation_time>\s*/gi
const ORPHAN_CONVERSATION_TIME_TAG = /<\/?conversation_time>/gi
const CLOSED_FUNCTION_CALLS_BLOCK = /<function_calls>[\s\S]*?<\/function_calls>/gi
const CLOSED_INVOKE_BLOCK = /<invoke\s+name=["'][^"']+["'][^>]*>[\s\S]*?<\/invoke>/gi
const CLOSED_DSML_FUNCTION_CALLS_BLOCK =
  /<[｜|]DSML[｜|]function_calls\b[^>]*>[\s\S]*?(?:<\/[｜|]DSML[｜|]function_calls>|<[｜|]\/DSML[｜|]function_calls>)/gi
const CLOSED_DSML_INVOKE_BLOCK =
  /<[｜|]DSML[｜|]invoke\b[^>]*>[\s\S]*?(?:<\/[｜|]DSML[｜|]invoke>|<[｜|]\/DSML[｜|]invoke>)/gi
const CLOSED_TOOL_CALL_BLOCK = /<tool_call\b[^>]*>[\s\S]*?<\/tool_call>/gi
const UNCLOSED_TOOL_MARKUP =
  /<function_calls>|<invoke\s+name=|<[｜|]DSML[｜|](?:function_calls|invoke)\b|<tool_call\b[^>]*>(?:\s*\{|\s*$)/i

function stripOrphanMetadataTags(text: string): string {
  return text
    .replace(TAG_TIME, '')
    .replace(TAG_CONVERSATION_TIME_BLOCK, '')
    .replace(BRACKET_TIME_GLOBAL, '')
    .replace(ORPHAN_MESSAGE_CONTENT_TAG, '')
    .replace(ORPHAN_MESSAGE_TIME_TAG, '')
    .replace(ORPHAN_CONVERSATION_TIME_TAG, '')
    .replace(ORPHAN_TIME_CLOSE_TAG, '')
    .replace(ORPHAN_THINKING_TAG, '')
    .replace(ORPHAN_REDACTED_THINKING_TAG, '')
    .replace(ORPHAN_THINK_TAG, '')
}

interface MaskedMarkdownCode {
  masked: string
  placeholders: Array<{ token: string; original: string }>
}

function findFencedBlockEnd(
  text: string,
  contentStart: number,
  fenceChar: string,
  fenceLen: number
): number {
  let cursor = contentStart
  while (cursor < text.length) {
    const lineEnd = text.indexOf('\n', cursor)
    const sliceEnd = lineEnd >= 0 ? lineEnd : text.length
    const line = text.slice(cursor, sliceEnd)
    let pos = 0
    while (pos < line.length && (line[pos] === ' ' || line[pos] === '\t')) pos++
    let count = 0
    while (pos + count < line.length && line[pos + count] === fenceChar) count++
    if (count >= fenceLen) {
      let restPos = pos + count
      while (
        restPos < line.length &&
        (line[restPos] === ' ' || line[restPos] === '\t' || line[restPos] === '\r')
      ) {
        restPos++
      }
      if (restPos === line.length) {
        return sliceEnd
      }
    }
    if (lineEnd < 0) break
    cursor = lineEnd + 1
  }
  return text.length
}

/** 保护 Markdown 围栏代码块与行内代码，避免剥离泄露工具标签时误伤正常代码示例。 */
function maskMarkdownCodeRegions(text: string): MaskedMarkdownCode | null {
  if (!text.includes('`') && !text.includes('~')) return null

  let tokenPrefix = '__BS_CODE_SPAN_'
  while (text.includes(tokenPrefix)) {
    tokenPrefix += '_'
  }

  const placeholders: Array<{ token: string; original: string }> = []
  let out = ''
  let i = 0

  while (i < text.length) {
    const atLineStart = i === 0 || text[i - 1] === '\n'
    if (atLineStart) {
      let indentEnd = i
      while (indentEnd < text.length && (text[indentEnd] === ' ' || text[indentEnd] === '\t')) {
        indentEnd++
      }
      const ch = text[indentEnd]
      if (ch === '`' || ch === '~') {
        let fenceEnd = indentEnd
        while (fenceEnd < text.length && text[fenceEnd] === ch) fenceEnd++
        const fenceLen = fenceEnd - indentEnd
        if (fenceLen >= 3) {
          const lineBreak = text.indexOf('\n', fenceEnd)
          const infoString = lineBreak >= 0 ? text.slice(fenceEnd, lineBreak) : text.slice(fenceEnd)
          if (ch !== '`' || !infoString.includes('`')) {
            const blockEnd =
              lineBreak >= 0 ? findFencedBlockEnd(text, lineBreak + 1, ch, fenceLen) : text.length
            const token = `${tokenPrefix}${placeholders.length}__`
            placeholders.push({ token, original: text.slice(i, blockEnd) })
            out += token
            i = blockEnd
            continue
          }
        }
      }
    }

    if (text[i] === '`') {
      let tickEnd = i
      while (tickEnd < text.length && text[tickEnd] === '`') tickEnd++
      const tickLen = tickEnd - i
      let search = tickEnd
      let closedAt = -1
      while (search < text.length) {
        if (text[search] === '\n' && text[search + 1] === '\n') {
          break
        }
        if (text[search] === '`') {
          let closeEnd = search
          while (closeEnd < text.length && text[closeEnd] === '`') closeEnd++
          if (closeEnd - search === tickLen) {
            closedAt = closeEnd
            break
          }
          search = closeEnd
          continue
        }
        search++
      }
      if (closedAt >= 0) {
        const token = `${tokenPrefix}${placeholders.length}__`
        placeholders.push({ token, original: text.slice(i, closedAt) })
        out += token
        i = closedAt
        continue
      }
      out += text.slice(i, tickEnd)
      i = tickEnd
      continue
    }

    out += text[i]
    i++
  }

  if (placeholders.length === 0) return null
  return { masked: out, placeholders }
}

function restoreMarkdownCodeRegions(
  text: string,
  placeholders: ReadonlyArray<{ token: string; original: string }>
): string {
  let restored = text
  for (const { token, original } of placeholders) {
    restored = restored.replace(token, () => original)
  }
  return restored
}

function stripLeakedToolCallMarkupRaw(text: string): string {
  let rest = text
    .replace(CLOSED_FUNCTION_CALLS_BLOCK, '')
    .replace(CLOSED_INVOKE_BLOCK, '')
    .replace(CLOSED_DSML_FUNCTION_CALLS_BLOCK, '')
    .replace(CLOSED_DSML_INVOKE_BLOCK, '')
    .replace(CLOSED_TOOL_CALL_BLOCK, '')
  const unclosed = rest.search(UNCLOSED_TOOL_MARKUP)
  if (unclosed >= 0) rest = rest.slice(0, unclosed)
  return rest.replace(/\n{3,}/g, '\n\n')
}

/** 模型把工具调用写成 XML/DSML/<tool_call> 正文时，展示和落盘都要拿掉，避免半截标签卡在气泡里。 */
function stripLeakedToolCallMarkup(text: string): string {
  const masked = maskMarkdownCodeRegions(text)
  if (!masked) {
    return stripLeakedToolCallMarkupRaw(text)
  }
  const stripped = stripLeakedToolCallMarkupRaw(masked.masked)
  return restoreMarkdownCodeRegions(stripped, masked.placeholders)
}

function unwrapMessageContentBlocks(text: string): string {
  let rest = text
  let prev = ''
  while (rest !== prev) {
    prev = rest
    rest = rest.replace(TAG_CONTENT_BLOCK, (_, inner: string) => inner ?? '')
  }

  const openTag = '<message-content>'
  const openIdx = rest.lastIndexOf(openTag)
  if (openIdx >= 0) {
    const afterOpen = rest.indexOf('</message-content>', openIdx)
    if (afterOpen < 0) {
      rest = rest.slice(openIdx + openTag.length).trimStart()
    }
  }

  return rest
}

/**
 * 剥离 assistant 生成文本中误输出的元数据（落库 / 流式展示前调用）。
 * 与 formatter 对称：formatter 在「读入上下文」时加壳，sanitizer 在「写出回复」时脱壳。
 */
export function sanitizeAssistantGeneratedText(text: string): string {
  let rest = unwrapMessageContentBlocks(text ?? '')
  rest = stripLeakedToolCallMarkup(rest)
  rest = stripOrphanMetadataTags(rest)

  let changed = true
  while (changed) {
    changed = false
    const trimmed = rest.trimStart()
    if (trimmed !== rest) {
      rest = trimmed
      changed = true
    }
    if (BRACKET_TIME_PREFIX.test(rest)) {
      rest = rest.replace(BRACKET_TIME_PREFIX, '')
      changed = true
      continue
    }
    if (TAG_TIME.test(rest)) {
      TAG_TIME.lastIndex = 0
      rest = rest.replace(TAG_TIME, '')
      changed = true
      continue
    }
    if (rest.startsWith('<message-time>')) {
      rest = rest.replace(/^<message-time>\s*/, '')
      changed = true
      continue
    }
    if (rest.startsWith('</message-time>') || rest.startsWith('</time>')) {
      rest = rest.replace(/^<\/(?:message-time|time)>\s*/, '')
      changed = true
      continue
    }
    if (rest.startsWith('<conversation_time>')) {
      rest = rest.replace(/^<conversation_time>\s*/, '')
      changed = true
      continue
    }
    if (rest.startsWith('</conversation_time>')) {
      rest = rest.replace(/^<\/conversation_time>\s*/, '')
      changed = true
      continue
    }
    if (rest.startsWith('<message-content>')) {
      rest = rest.replace(/^<message-content>\s*/, '')
      changed = true
      continue
    }
    if (rest.startsWith('</message-content>')) {
      rest = rest.replace(/^<\/message-content>\s*/, '')
      changed = true
    }
  }

  return stripOrphanMetadataTags(rest).trim()
}

/** 聊天 UI 展示用：若正文误含 message 元数据标签则脱壳（不落库逻辑） */
export function unwrapMessageMetadataForDisplay(text: string): string {
  const raw = text ?? ''
  if (
    !raw.includes('<message-content>') &&
    !raw.includes('<message-time>') &&
    !raw.includes('<conversation_time>')
  ) {
    return raw
  }
  return sanitizeAssistantGeneratedText(raw)
}

const CLOSED_THINK_PATTERNS = [
  /<redacted_thinking>([\s\S]*?)<\/redacted_thinking>/gi,
  /<thinking>([\s\S]*?)<\/thinking>/gi,
  /<think>([\s\S]*?)<\/think>/gi
]

/**
 * 从 assistant 生成文本中提取闭合的思考块（<think> / <thinking> / <redacted_thinking>），
 * 并分别返回思考内容和清洗后的正文。
 */
export function splitThinkingFromAssistantText(text: string): {
  cleanText: string
  reasoningText?: string
} {
  let rest = unwrapMessageContentBlocks(text ?? '')
  rest = stripLeakedToolCallMarkup(rest)

  const thinkings: string[] = []
  for (const pattern of CLOSED_THINK_PATTERNS) {
    pattern.lastIndex = 0
    rest = rest.replace(pattern, (_, inner: string) => {
      const trimmed = inner?.trim()
      if (trimmed) thinkings.push(trimmed)
      return ''
    })
  }

  const reasoningText = thinkings.length > 0 ? thinkings.join('\n\n') : undefined
  const cleanText = sanitizeAssistantGeneratedText(rest)

  return { cleanText, reasoningText }
}

/** @deprecated 使用 sanitizeAssistantGeneratedText */
export const stripLeakedMessageTimeFromAssistantText = sanitizeAssistantGeneratedText
