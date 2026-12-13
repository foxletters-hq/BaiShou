const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function decodeBase64ToBytes(encoded: string): Uint8Array | null {
  const clean = encoded.replace(/\s+/g, '')
  if (!clean || clean.length % 4 === 1) return null
  if (typeof globalThis.atob === 'function') {
    try {
      const binary = globalThis.atob(clean)
      const out = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) {
        out[i] = binary.charCodeAt(i)
      }
      return out
    } catch {
      return null
    }
  }
  if (typeof Buffer !== 'undefined') {
    try {
      return new Uint8Array(Buffer.from(clean, 'base64'))
    } catch {
      return null
    }
  }
  const padded = clean.padEnd(Math.ceil(clean.length / 4) * 4, '=')
  const bytes: number[] = []
  for (let i = 0; i < padded.length; i += 4) {
    const a = BASE64_CHARS.indexOf(padded[i]!)
    const b = BASE64_CHARS.indexOf(padded[i + 1]!)
    const c = padded[i + 2] === '=' ? 0 : BASE64_CHARS.indexOf(padded[i + 2]!)
    const d = padded[i + 3] === '=' ? 0 : BASE64_CHARS.indexOf(padded[i + 3]!)
    if (a < 0 || b < 0 || c < 0 || d < 0) return null
    const triple = (a << 18) | (b << 12) | (c << 6) | d
    bytes.push((triple >> 16) & 0xff)
    if (padded[i + 2] !== '=') bytes.push((triple >> 8) & 0xff)
    if (padded[i + 3] !== '=') bytes.push(triple & 0xff)
  }
  return new Uint8Array(bytes)
}

function decodeBase64Float32Embedding(raw: string): number[] | null {
  const bytes = decodeBase64ToBytes(raw)
  if (!bytes || bytes.byteLength === 0 || bytes.byteLength % 4 !== 0) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = bytes.byteLength / 4
  const out = new Array<number>(count)
  for (let i = 0; i < count; i++) {
    const val = view.getFloat32(i * 4, true)
    if (!Number.isFinite(val)) return null
    out[i] = val
  }
  return out
}

export function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim())
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function normalizeEmbeddingVectorValue(raw: unknown): number[] | null {
  if (Array.isArray(raw)) {
    if (raw.length === 0) return null
    const out = new Array<number>(raw.length)
    for (let i = 0; i < raw.length; i++) {
      const n = parseFiniteNumber(raw[i])
      if (n === null) return null
      out[i] = n
    }
    return out
  }
  if (typeof raw === 'string' && raw.trim()) {
    return decodeBase64Float32Embedding(raw)
  }
  return null
}

export function extractHttp200ErrorPayloadMessage(parsed: Record<string, unknown>): {
  message: string
  code?: number
} | null {
  const errField = parsed.error
  if (errField && typeof errField === 'object') {
    const rec = errField as Record<string, unknown>
    const msg =
      (typeof rec.message === 'string' && rec.message.trim()) ||
      (typeof rec.msg === 'string' && rec.msg.trim()) ||
      (typeof rec.detail === 'string' && rec.detail.trim()) ||
      (typeof rec.type === 'string' && rec.type.trim())
    const code = parseFiniteNumber(rec.code ?? rec.status) ?? undefined
    if (msg) return { message: msg, code }
    return { message: 'Upstream embedding API returned an error object', code }
  }
  if (typeof errField === 'string' && errField.trim()) {
    return { message: errField.trim() }
  }

  const rawCode = parseFiniteNumber(parsed.code ?? parsed.errcode ?? parsed.status_code)
  const hasExplicitFailureCode = rawCode !== null && rawCode !== 0 && rawCode !== 200
  const hasExplicitFailureFlag =
    parsed.success === false || parsed.status === false || parsed.ok === false

  if (hasExplicitFailureCode || hasExplicitFailureFlag) {
    const msg =
      (typeof parsed.message === 'string' && parsed.message.trim()) ||
      (typeof parsed.msg === 'string' && parsed.msg.trim()) ||
      (typeof parsed.err_msg === 'string' && parsed.err_msg.trim()) ||
      (typeof parsed.detail === 'string' && parsed.detail.trim()) ||
      (rawCode !== null
        ? `Upstream embedding API error (code ${rawCode})`
        : 'Upstream embedding API error')
    return { message: msg, code: rawCode ?? undefined }
  }

  return null
}

export function normalizeUsageObject(raw: unknown): { prompt_tokens: number } | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const rec = raw as Record<string, unknown>
  const tokens =
    parseFiniteNumber(rec.prompt_tokens) ??
    parseFiniteNumber(rec.input_tokens) ??
    parseFiniteNumber(rec.total_tokens)
  if (tokens === null || tokens < 0) return undefined
  return { prompt_tokens: tokens }
}

export function normalizeProviderMetadata(
  raw: unknown
): Record<string, Record<string, unknown>> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const entries = Object.entries(raw as Record<string, unknown>)
  const out: Record<string, Record<string, unknown>> = {}
  for (const [k, v] of entries) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = v as Record<string, unknown>
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export function extractOpenAiEmbeddingDataItems(
  parsed: Record<string, unknown>
): Array<{ index: number; embedding: number[] }> | null {
  let rawList: unknown[] | null = null
  if (Array.isArray(parsed.data)) {
    rawList = parsed.data
  } else if (
    parsed.data &&
    typeof parsed.data === 'object' &&
    Array.isArray((parsed.data as Record<string, unknown>).data)
  ) {
    rawList = (parsed.data as Record<string, unknown>).data as unknown[]
  } else if (
    parsed.result &&
    typeof parsed.result === 'object' &&
    Array.isArray((parsed.result as Record<string, unknown>).data)
  ) {
    rawList = (parsed.result as Record<string, unknown>).data as unknown[]
  }

  if (rawList) {
    const items: Array<{ index: number; order: number; embedding: number[] }> = []
    let hasExplicitIndex = false
    for (let i = 0; i < rawList.length; i++) {
      const entry = rawList[i]
      if (!entry || typeof entry !== 'object') return null
      const rec = entry as Record<string, unknown>
      const vector = normalizeEmbeddingVectorValue(rec.embedding ?? rec.values ?? rec.vector)
      if (!vector) return null
      const idx = parseFiniteNumber(rec.index)
      if (idx !== null) hasExplicitIndex = true
      items.push({ index: idx !== null ? Math.trunc(idx) : i, order: i, embedding: vector })
    }
    if (items.length === 0) return null
    if (hasExplicitIndex && items.length > 1) {
      items.sort((a, b) => (a.index !== b.index ? a.index - b.index : a.order - b.order))
    }
    return items.map((item) => ({ index: item.index, embedding: item.embedding }))
  }

  if (Array.isArray(parsed.embeddings) && parsed.embeddings.length > 0) {
    const items: Array<{ index: number; embedding: number[] }> = []
    for (let i = 0; i < parsed.embeddings.length; i++) {
      const entry = parsed.embeddings[i]
      const rawVec =
        entry && typeof entry === 'object' && !Array.isArray(entry)
          ? ((entry as Record<string, unknown>).values ??
            (entry as Record<string, unknown>).embedding)
          : entry
      const vector = normalizeEmbeddingVectorValue(rawVec)
      if (!vector) return null
      items.push({ index: i, embedding: vector })
    }
    return items
  }

  if (parsed.embedding !== undefined) {
    const vector = normalizeEmbeddingVectorValue(
      parsed.embedding && typeof parsed.embedding === 'object' && !Array.isArray(parsed.embedding)
        ? (parsed.embedding as Record<string, unknown>).values
        : parsed.embedding
    )
    if (vector) {
      return [{ index: 0, embedding: vector }]
    }
  }

  return null
}
