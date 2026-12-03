import { logger } from '@baishou/shared'
import {
  extractHttp200ErrorPayloadMessage,
  extractOpenAiEmbeddingDataItems,
  normalizeProviderMetadata,
  normalizeUsageObject
} from './embedding-response-normalizer.util'

const OPENAI_EMBEDDING_URL_RE = /\/(?:embeddings|api\/embed(?:dings)?)(?:$|\?)/i
const GOOGLE_EMBEDDING_URL_RE = /:(?:embedContent|batchEmbedContents)(?:$|\?)/i

export interface EmbeddingResponseDiagnosticError extends Error {
  statusCode: number
  isRetryable: boolean
  contentType?: string
  urlPath?: string
}

export function isOpenAiEmbeddingRequestUrl(url: RequestInfo | URL): boolean {
  const urlStr = typeof url === 'string' ? url : url.toString()
  return OPENAI_EMBEDDING_URL_RE.test(urlStr)
}

export function isGoogleEmbeddingRequestUrl(url: RequestInfo | URL): boolean {
  const urlStr = typeof url === 'string' ? url : url.toString()
  return GOOGLE_EMBEDDING_URL_RE.test(urlStr)
}

export function isEmbeddingRequestUrl(url: RequestInfo | URL): boolean {
  return isOpenAiEmbeddingRequestUrl(url) || isGoogleEmbeddingRequestUrl(url)
}

/** 仅提取路径（严禁记录 query string、token 或主机内凭据） */
export function extractSafeUrlPath(url: RequestInfo | URL): string | undefined {
  const raw = typeof url === 'string' ? url : url.toString()
  if (!raw) return undefined
  try {
    return new URL(raw).pathname || '/'
  } catch {
    const withoutQuery = raw.split(/[?#]/)[0] || ''
    return withoutQuery.startsWith('/') ? withoutQuery : undefined
  }
}

export function stripUtf8BomAndControlPrefix(raw: string): string {
  return raw
    .replace(/^\uFEFF+/, '')
    .replace(/^\0+/, '')
    .trim()
}

function createDiagnosticError(params: {
  message: string
  statusCode: number
  isRetryable?: boolean
  contentType?: string
  urlPath?: string
  name?: string
}): EmbeddingResponseDiagnosticError {
  const err = new Error(params.message) as EmbeddingResponseDiagnosticError
  err.name = params.name ?? 'EmbeddingResponseError'
  err.statusCode = params.statusCode
  err.isRetryable = params.isRetryable ?? false
  if (params.contentType) err.contentType = params.contentType
  if (params.urlPath) err.urlPath = params.urlPath
  return err
}

/**
 * 将已完整读取的 UTF-8 文本重新包装为支持 `body.getReader()` / `text()` / `json()` / `arrayBuffer()` 的 Response 代理。
 *
 * 关键原因：
 * 1. React Native 的 `globalThis.Response` 构造器不暴露 `body: ReadableStream`，直接 `new Response(text)` 会导致
 *    `@ai-sdk/provider-utils` 的 `readResponseWithSizeLimit` 读到空数组并抛出 `Invalid JSON response`；
 * 2. Android 上 `expo/fetch` 的 `NativeResponse.startStreaming()` 存在并发读写 `ResponseSink.bodyQueue` 与
 *    `didComplete` 早于 `queuedData` 的竞态，大响应（如 2560 维 embedding）走 `response.body.getReader()` 易被截断；
 *    改为先调用原子等待 `BODY_COMPLETED` 的 `await res.text()` 再包装单块 `ReadableStream` 可彻底规避该竞态。
 */
export function createBufferedTextResponse(res: Response, rawText: string): Response {
  const bytes = new TextEncoder().encode(rawText)
  let cachedStream: ReadableStream<Uint8Array> | null = null

  const getStream = (): ReadableStream<Uint8Array> => {
    if (!cachedStream) {
      cachedStream = new ReadableStream<Uint8Array>({
        start(controller) {
          if (bytes.length > 0) {
            controller.enqueue(bytes)
          }
          controller.close()
        }
      })
    }
    return cachedStream
  }

  return new Proxy(res, {
    get(target, prop) {
      if (prop === 'body') return getStream()
      if (prop === 'bodyUsed') return false
      if (prop === 'text') return async () => rawText
      if (prop === 'json') return async () => JSON.parse(rawText)
      if (prop === 'arrayBuffer') return async () => bytes.slice().buffer
      if (prop === 'clone') return () => createBufferedTextResponse(target, rawText)
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
}

function buildNonJsonEmbeddingError(params: {
  cleanedText: string
  statusCode: number
  contentType: string
  urlPath?: string
}): EmbeddingResponseDiagnosticError {
  const { cleanedText, statusCode, contentType, urlPath } = params
  const pathSuffix = urlPath ? `, path: ${urlPath}` : ''
  const ctLabel = contentType || 'unknown'

  if (!cleanedText) {
    return createDiagnosticError({
      message: `Embedding API returned an empty HTTP ${statusCode} response (content-type: ${ctLabel}${pathSuffix})`,
      statusCode,
      isRetryable: true,
      contentType: ctLabel,
      urlPath
    })
  }

  const looksHtml =
    contentType.includes('text/html') ||
    /^(?:<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<title[\s>])/i.test(cleanedText)
  if (looksHtml) {
    return createDiagnosticError({
      message: `Embedding API returned an HTML page with HTTP ${statusCode} (content-type: ${ctLabel}${pathSuffix}); check provider Base URL (usually ends with /v1) or gateway proxy`,
      statusCode,
      isRetryable: false,
      contentType: ctLabel,
      urlPath
    })
  }

  return createDiagnosticError({
    message: `Embedding API returned malformed non-JSON HTTP ${statusCode} response (content-type: ${ctLabel}${pathSuffix})`,
    statusCode,
    isRetryable: true,
    contentType: ctLabel,
    urlPath
  })
}

/**
 * 规范化 OpenAI / OpenAI-Compatible `/embeddings` HTTP 200 响应体：
 * 1. 通过 `await res.text()` 原子读完响应并重包装为缓冲 `Response`，避免 Android `expo/fetch` 流式读取竞态截断；
 * 2. 剥离 UTF-8 BOM，拦截空响应、HTML 200 页面与网关 HTTP 200 错误信封并抛出脱敏可诊断错误；
 * 3. 容错兼容缺失/为 null 的 `usage.prompt_tokens`、`providerMetadata: null`、无序 `index`、base64 向量及 Ollama 形态，
 *    输出严格符合 `@ai-sdk/openai` 与 `@ai-sdk/openai-compatible` Zod 校验的 JSON。
 */
export async function normalizeOpenAiEmbeddingResponse(
  url: RequestInfo | URL,
  res: Response
): Promise<Response> {
  if (!res || !res.ok || typeof res.text !== 'function' || !isOpenAiEmbeddingRequestUrl(url)) {
    return res
  }

  const contentType = (res.headers?.get?.('content-type') || '').toLowerCase().trim()
  const urlPath = extractSafeUrlPath(url)
  const rawText = await res.text()
  const cleaned = stripUtf8BomAndControlPrefix(rawText)

  if (!cleaned) {
    const err = buildNonJsonEmbeddingError({
      cleanedText: cleaned,
      statusCode: res.status,
      contentType,
      urlPath
    })
    logger.warn('[EmbeddingFetchGuard] Empty HTTP 200 embedding response', {
      statusCode: res.status,
      contentType: contentType || 'unknown',
      urlPath
    })
    throw err
  }

  let parsedRaw: unknown
  try {
    parsedRaw = JSON.parse(cleaned)
  } catch {
    const err = buildNonJsonEmbeddingError({
      cleanedText: cleaned,
      statusCode: res.status,
      contentType,
      urlPath
    })
    logger.warn('[EmbeddingFetchGuard] Non-JSON HTTP 200 embedding response', {
      statusCode: res.status,
      contentType: contentType || 'unknown',
      urlPath
    })
    throw err
  }

  if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
    throw createDiagnosticError({
      message: `Embedding API returned unexpected HTTP ${res.status} JSON root (content-type: ${contentType || 'unknown'}${urlPath ? `, path: ${urlPath}` : ''})`,
      statusCode: res.status,
      isRetryable: false,
      contentType: contentType || 'unknown',
      urlPath
    })
  }

  const parsed = parsedRaw as Record<string, unknown>
  const items = extractOpenAiEmbeddingDataItems(parsed)
  if (!items) {
    const envelopeErr = extractHttp200ErrorPayloadMessage(parsed)
    if (envelopeErr) {
      const mappedStatus =
        envelopeErr.code !== undefined && envelopeErr.code >= 400 && envelopeErr.code < 600
          ? Math.trunc(envelopeErr.code)
          : res.status
      logger.warn('[EmbeddingFetchGuard] HTTP 200 JSON error payload from embedding API', {
        statusCode: mappedStatus,
        contentType: contentType || 'unknown',
        urlPath
      })
      throw createDiagnosticError({
        message: envelopeErr.message,
        statusCode: mappedStatus,
        isRetryable: mappedStatus === 429 || mappedStatus >= 500,
        contentType: contentType || 'unknown',
        urlPath
      })
    }

    throw createDiagnosticError({
      message: `Embedding API returned HTTP ${res.status} JSON without valid embedding vectors (content-type: ${contentType || 'unknown'}${urlPath ? `, path: ${urlPath}` : ''})`,
      statusCode: res.status,
      isRetryable: false,
      contentType: contentType || 'unknown',
      urlPath
    })
  }

  const normalizedUsage = normalizeUsageObject(parsed.usage)
  const normalizedMeta = normalizeProviderMetadata(parsed.providerMetadata)
  const normalizedPayload: Record<string, unknown> = {
    object: 'list',
    data: items.map((item) => ({
      object: 'embedding',
      index: item.index,
      embedding: item.embedding
    })),
    ...(typeof parsed.model === 'string' ? { model: parsed.model } : {}),
    ...(normalizedUsage ? { usage: normalizedUsage } : {}),
    ...(normalizedMeta ? { providerMetadata: normalizedMeta } : {})
  }

  return createBufferedTextResponse(res, JSON.stringify(normalizedPayload))
}

/**
 * 守护 Google Gemini `:embedContent` / `:batchEmbedContents` HTTP 200 响应：
 * 原子 `res.text()` 读取、剥离 UTF-8 BOM、拦截 HTML/空响应/HTTP 200 error 信封。
 */
export async function normalizeGoogleEmbeddingResponse(
  url: RequestInfo | URL,
  res: Response
): Promise<Response> {
  if (!res || !res.ok || typeof res.text !== 'function' || !isGoogleEmbeddingRequestUrl(url)) {
    return res
  }

  const contentType = (res.headers?.get?.('content-type') || '').toLowerCase().trim()
  const urlPath = extractSafeUrlPath(url)
  const rawText = await res.text()
  const cleaned = stripUtf8BomAndControlPrefix(rawText)

  if (!cleaned) {
    throw buildNonJsonEmbeddingError({
      cleanedText: cleaned,
      statusCode: res.status,
      contentType,
      urlPath
    })
  }

  let parsedRaw: unknown
  try {
    parsedRaw = JSON.parse(cleaned)
  } catch {
    throw buildNonJsonEmbeddingError({
      cleanedText: cleaned,
      statusCode: res.status,
      contentType,
      urlPath
    })
  }

  if (parsedRaw && typeof parsedRaw === 'object' && !Array.isArray(parsedRaw)) {
    const rec = parsedRaw as Record<string, unknown>
    const hasGoogleVectors = Array.isArray(rec.embeddings) || Boolean(rec.embedding)
    if (!hasGoogleVectors) {
      const envelopeErr = extractHttp200ErrorPayloadMessage(rec)
      if (envelopeErr) {
        const mappedStatus =
          envelopeErr.code !== undefined && envelopeErr.code >= 400 && envelopeErr.code < 600
            ? Math.trunc(envelopeErr.code)
            : res.status
        throw createDiagnosticError({
          message: envelopeErr.message,
          statusCode: mappedStatus,
          isRetryable: mappedStatus === 429 || mappedStatus >= 500,
          contentType: contentType || 'unknown',
          urlPath
        })
      }
    }
  }

  return createBufferedTextResponse(res, cleaned)
}

export function wrapOpenAiEmbeddingResponseFetch(baseFetch: typeof fetch): typeof fetch {
  return async (url, init) => {
    const res = await baseFetch(url, init)
    return normalizeOpenAiEmbeddingResponse(url, res)
  }
}

export function wrapGoogleEmbeddingResponseFetch(baseFetch: typeof fetch): typeof fetch {
  return async (url, init) => {
    const res = await baseFetch(url, init)
    return normalizeGoogleEmbeddingResponse(url, res)
  }
}

/**
 * 移动端 `expo/fetch` 或缺少 `response.body` 的运行时保护层：
 * 对非 SSE 流式响应（`application/json`、embedding 端点或 HTTP 错误体）改用原子 `await res.text()` 读取，
 * 绕开 Android `expo/fetch` `NativeResponse.startStreaming()` 并发丢块/乱序截断竞态。
 */
export async function bufferNonStreamingResponseIfNeeded(
  url: RequestInfo | URL,
  res: Response,
  usingExpoFetch: boolean
): Promise<Response> {
  if (!res || typeof res.text !== 'function') {
    return res
  }
  const needsSafeBuffer = usingExpoFetch || res.body == null
  if (!needsSafeBuffer) {
    return res
  }
  const contentType = (res.headers?.get?.('content-type') || '').toLowerCase()
  if (contentType.includes('text/event-stream')) {
    return res
  }
  if (!isEmbeddingRequestUrl(url) && !contentType.includes('application/json') && res.ok) {
    return res
  }
  const rawText = await res.text()
  return createBufferedTextResponse(res, rawText)
}
