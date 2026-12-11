import { buildS3ListUrl } from './s3-url'
import { signS3Request, s3FetchHeaders } from './aws-v4-sign'

export type S3ListedObject = {
  key: string
  lastModified?: string
  size: number
}

export type ParsedS3ListResponse = {
  objects: S3ListedObject[]
  isTruncated: boolean
  nextContinuationToken?: string
}

function isLegalXmlCodePoint(codePoint: number): boolean {
  if (codePoint === 0x09 || codePoint === 0x0a || codePoint === 0x0d) {
    return true
  }
  if (codePoint >= 0x20 && codePoint <= 0xd7ff) {
    return true
  }
  if (codePoint >= 0xe000 && codePoint <= 0xfffd) {
    return true
  }
  return codePoint >= 0x10000 && codePoint <= 0x10ffff
}

function parseNumericXmlReference(digits: string, radix: 10 | 16): number | null {
  if (digits.length === 0) {
    return null
  }
  let value = 0
  for (let index = 0; index < digits.length; index++) {
    const ch = digits.charCodeAt(index)
    let nibble = -1
    if (ch >= 0x30 && ch <= 0x39) {
      nibble = ch - 0x30
    } else if (radix === 16 && ch >= 0x41 && ch <= 0x46) {
      nibble = ch - 0x41 + 10
    } else if (radix === 16 && ch >= 0x61 && ch <= 0x66) {
      nibble = ch - 0x61 + 10
    }
    if (nibble < 0) {
      return null
    }
    value = value * radix + nibble
    if (value > 0x10ffff) {
      return null
    }
  }
  return isLegalXmlCodePoint(value) ? value : null
}

function resolveXmlEntityToken(token: string): string | null {
  switch (token) {
    case 'amp':
      return '&'
    case 'lt':
      return '<'
    case 'gt':
      return '>'
    case 'quot':
      return '"'
    case 'apos':
      return "'"
    default:
      break
  }
  if (!token.startsWith('#')) {
    return null
  }
  const codePoint = token.startsWith('#x')
    ? parseNumericXmlReference(token.slice(2), 16)
    : parseNumericXmlReference(token.slice(1), 10)
  return codePoint === null ? null : String.fromCodePoint(codePoint)
}

/**
 * 单遍还原 S3 XML 节点文本中的标准实体与合法字符引用，不二次修改键名里的字面量转义序列。
 */
function unescapeS3XmlScalar(raw: string): string {
  let ampIndex = raw.indexOf('&')
  if (ampIndex === -1) {
    return raw
  }

  let output = ''
  let cursor = 0
  while (ampIndex !== -1) {
    output += raw.slice(cursor, ampIndex)
    const semiIndex = raw.indexOf(';', ampIndex + 1)
    if (semiIndex === -1) {
      output += raw.slice(ampIndex)
      return output
    }
    const nestedAmpIndex = raw.indexOf('&', ampIndex + 1)
    if (nestedAmpIndex !== -1 && nestedAmpIndex < semiIndex) {
      output += '&'
      cursor = ampIndex + 1
      ampIndex = nestedAmpIndex
      continue
    }

    const token = raw.slice(ampIndex + 1, semiIndex)
    const decoded = resolveXmlEntityToken(token)
    output += decoded ?? raw.slice(ampIndex, semiIndex + 1)
    cursor = semiIndex + 1
    ampIndex = raw.indexOf('&', cursor)
  }

  if (cursor < raw.length) {
    output += raw.slice(cursor)
  }
  return output
}

function extractXmlLeafValue(source: string, tagName: string): string | undefined {
  const openMarker = `<${tagName}>`
  const closeMarker = `</${tagName}>`
  const startPos = source.indexOf(openMarker)
  if (startPos === -1) {
    return undefined
  }
  const valueStart = startPos + openMarker.length
  const endPos = source.indexOf(closeMarker, valueStart)
  if (endPos === -1) {
    return undefined
  }
  const inner = source.slice(valueStart, endPos)
  return inner.includes('<') ? undefined : inner
}

/** 解析 ListObjectsV2 XML 单页响应 */
export function parseS3ListObjectsXml(xml: string): ParsedS3ListResponse {
  const objects: S3ListedObject[] = []
  const contentsRegex = /<Contents>([\s\S]*?)<\/Contents>/g
  let blockMatch: RegExpExecArray | null
  while ((blockMatch = contentsRegex.exec(xml))) {
    const block = blockMatch[1]!
    const rawKey = extractXmlLeafValue(block, 'Key')
    if (!rawKey) continue
    const rawLastModified = extractXmlLeafValue(block, 'LastModified')
    const rawSize = extractXmlLeafValue(block, 'Size')
    const parsedSize = rawSize && /^\d+$/.test(rawSize) ? Number.parseInt(rawSize, 10) : 0
    objects.push({
      key: unescapeS3XmlScalar(rawKey),
      lastModified: rawLastModified || undefined,
      size: parsedSize
    })
  }

  const rawTruncated = extractXmlLeafValue(xml, 'IsTruncated')
  const rawNextToken = extractXmlLeafValue(xml, 'NextContinuationToken')

  return {
    objects,
    isTruncated: rawTruncated === 'true',
    nextContinuationToken: rawNextToken ? unescapeS3XmlScalar(rawNextToken) : undefined
  }
}

/** 循环拉取所有分页，直到无 continuation token */
export async function fetchAllS3ListPages(
  fetchXml: (continuationToken?: string) => Promise<string>
): Promise<S3ListedObject[]> {
  const all: S3ListedObject[] = []
  let continuationToken: string | undefined
  do {
    const xml = await fetchXml(continuationToken)
    const page = parseS3ListObjectsXml(xml)
    all.push(...page.objects)
    continuationToken = page.isTruncated ? page.nextContinuationToken : undefined
  } while (continuationToken)
  return all
}

/** 使用 SigV4 分页列出桶内对象（轻量解析 XML，规避通用解析器实体展开阈值） */
export async function listAllS3Objects(options: {
  endpoint: string
  bucket: string
  prefix: string
  region: string
  accessKey: string
  secretKey: string
  maxKeysPerPage?: number
}): Promise<S3ListedObject[]> {
  return fetchAllS3ListPages(async (continuationToken) => {
    const listUrl = buildS3ListUrl({
      endpoint: options.endpoint,
      bucket: options.bucket,
      prefix: options.prefix,
      continuationToken,
      maxKeys: options.maxKeysPerPage
    })
    const signed = await signS3Request(
      'GET',
      listUrl,
      options.region || 'us-east-1',
      options.accessKey,
      options.secretKey,
      null
    )
    const res = await fetch(listUrl, { method: 'GET', headers: s3FetchHeaders(signed) })
    if (!res.ok) {
      const body = await res.text().catch((): string => '')
      throw new Error(`S3 list failed: ${res.status}${body ? ` ${body.slice(0, 200)}` : ''}`)
    }
    return res.text()
  })
}
