import type { SessionCompressionConfig } from './context-compression.types'

const OVERFLOW_PATTERNS: readonly RegExp[] = [
  /context_length_exceeded/i,
  /maximum context length/i,
  /prompt is too long/i,
  /input is too long/i,
  /exceeds the (?:model's )?(?:maximum )?(?:context(?:\s+(?:length|limit|window))?|number of tokens)/i,
  /context window.*exceed/i,
  /context limit/i,
  /reduce the length of the (?:messages|prompt)/i,
  /shorten the (?:input|prompt|messages)/i,
  /request_too_large/i,
  /payload too large|request entity too large/i,
  /token count.*exceeds/i,
  /too many tokens/i
]

const RATE_LIMIT_EXCLUSION_RE = /\b(?:tokens per min|tpm|rpm|rate[_\s-]?limit)\b/i

function extractErrorSearchText(err: unknown): string {
  if (!err) return ''
  const parts: string[] = []
  if (err instanceof Error) {
    parts.push(err.message)
    const anyErr = err as {
      code?: unknown
      responseBody?: unknown
      data?: unknown
      cause?: unknown
    }
    if (typeof anyErr.code === 'string') parts.push(anyErr.code)
    if (typeof anyErr.responseBody === 'string') parts.push(anyErr.responseBody)
    if (anyErr.data) {
      try {
        parts.push(JSON.stringify(anyErr.data))
      } catch {
        // ignore
      }
    }
    if (anyErr.cause) {
      parts.push(extractErrorSearchText(anyErr.cause))
    }
  } else if (typeof err === 'string') {
    parts.push(err)
  } else if (typeof err === 'object') {
    try {
      parts.push(JSON.stringify(err))
    } catch {
      parts.push(String(err))
    }
  }
  return parts.join(' | ')
}

/**
 * 识别模型供应商返回的上下文窗口溢出错误（对齐 opencode overflow 自愈检测）。
 * 自动排除 TPM / 速率限制类报错，防止将限流误判为上下文超长。
 */
export function isContextOverflowError(err: unknown): boolean {
  const haystack = extractErrorSearchText(err)
  if (!haystack) return false
  if (RATE_LIMIT_EXCLUSION_RE.test(haystack)) return false
  return OVERFLOW_PATTERNS.some((re) => re.test(haystack))
}

/** 构建溢出恢复专用的单次强制压缩配置 */
export function buildOverflowRecoveryCompressionConfig(
  base: SessionCompressionConfig
): SessionCompressionConfig {
  return {
    ...base,
    force: true
  }
}
