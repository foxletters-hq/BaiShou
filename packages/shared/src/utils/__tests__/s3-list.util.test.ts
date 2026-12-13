import { afterEach, describe, expect, it, vi } from 'vitest'
import * as s3ListModule from '../s3-list.util'

function buildBucketXmlDocument(options: {
  hasMore?: boolean
  continuationXml?: string
  items: Array<{ rawKey: string; byteLength?: number; modifiedIso?: string }>
}): string {
  const parts = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ListBucketResult>',
    `<IsTruncated>${options.hasMore ? 'true' : 'false'}</IsTruncated>`
  ]
  if (options.continuationXml) {
    parts.push(`<NextContinuationToken>${options.continuationXml}</NextContinuationToken>`)
  }
  for (const item of options.items) {
    parts.push('<Contents>')
    parts.push(`<Key>${item.rawKey}</Key>`)
    if (item.modifiedIso) {
      parts.push(`<LastModified>${item.modifiedIso}</LastModified>`)
    }
    if (item.byteLength !== undefined) {
      parts.push(`<Size>${item.byteLength}</Size>`)
    }
    parts.push('</Contents>')
  }
  parts.push('</ListBucketResult>')
  return parts.join('')
}

describe('S3 ListObjectsV2 XML parser and paginator', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('unescapes standard XML entities and valid character references in a single pass', () => {
    const vectors: Array<[string, string]> = [
      ['notes/R&amp;D.md', 'notes/R&D.md'],
      ['notes/reader&apos;s-log.md', "notes/reader's-log.md"],
      ['notes/&quot;draft&quot;.md', 'notes/"draft".md'],
      ['notes/&lt;tag&gt;.md', 'notes/<tag>.md'],
      ['notes/num-&#38;-hex-&#x26;.md', 'notes/num-&-hex-&.md'],
      ['notes/emoji-&#x1F338;.md', 'notes/emoji-🌸.md'],
      ['notes/crlf-&#13;&#10;-tab-&#9;.md', 'notes/crlf-\r\n-tab-\t.md'],
      ['notes/keep-&amp;amp;-literal.md', 'notes/keep-&amp;-literal.md'],
      ['notes/keep-&#38;lt;-literal.md', 'notes/keep-&lt;-literal.md'],
      ['notes/url-%26-raw.md', 'notes/url-%26-raw.md'],
      ['notes/unknown-&foo;-entity.md', 'notes/unknown-&foo;-entity.md'],
      [
        'notes/reject-&#0;-&#xD800;-&#xFFFE;-&#x110000;.md',
        'notes/reject-&#0;-&#xD800;-&#xFFFE;-&#x110000;.md'
      ]
    ]

    const payload = buildBucketXmlDocument({
      items: vectors.map(([rawKey], idx) => ({ rawKey, byteLength: idx + 1 }))
    })
    const parsed = s3ListModule.parseS3ListObjectsXml(payload)
    expect(parsed.objects.map((row) => row.key)).toEqual(vectors.map(([, expected]) => expected))
  })

  it('extracts object metadata, truncation flag, and continuation token from a page', () => {
    const payload = buildBucketXmlDocument({
      hasMore: true,
      continuationXml: 'cursor-next-01',
      items: [
        {
          rawKey: 'vault/diary-2026-01.md',
          modifiedIso: '2026-01-15T08:30:00.000Z',
          byteLength: 512
        },
        {
          rawKey: 'vault/diary-2026-02.md',
          modifiedIso: '2026-02-16T09:45:00.000Z',
          byteLength: 1024
        }
      ]
    })

    const parsed = s3ListModule.parseS3ListObjectsXml(payload)
    expect(parsed.isTruncated).toBe(true)
    expect(parsed.nextContinuationToken).toBe('cursor-next-01')
    expect(parsed.objects).toEqual([
      {
        key: 'vault/diary-2026-01.md',
        lastModified: '2026-01-15T08:30:00.000Z',
        size: 512
      },
      {
        key: 'vault/diary-2026-02.md',
        lastModified: '2026-02-16T09:45:00.000Z',
        size: 1024
      }
    ])
  })

  it('iterates across continuation pages until IsTruncated becomes false', async () => {
    const observedCursors: Array<string | undefined> = []
    const wirePages = [
      buildBucketXmlDocument({
        hasMore: true,
        continuationXml: 'page-two-token',
        items: [{ rawKey: 'obj-1.bin', byteLength: 12 }]
      }),
      buildBucketXmlDocument({
        hasMore: false,
        items: [{ rawKey: 'obj-2.bin', byteLength: 34 }]
      })
    ]

    const aggregated = await s3ListModule.fetchAllS3ListPages(async (cursor) => {
      const idx = observedCursors.length
      observedCursors.push(cursor)
      return wirePages[idx]!
    })

    expect(observedCursors).toEqual([undefined, 'page-two-token'])
    expect(aggregated.map((row) => row.key)).toEqual(['obj-1.bin', 'obj-2.bin'])
  })

  it('handles pages with over 1,000 escaped keys without hitting parser entity quotas', () => {
    const count = 1050
    const payload = buildBucketXmlDocument({
      items: Array.from({ length: count }, (_, idx) => ({
        rawKey: `archive/entry-${idx}&amp;v1.md`,
        byteLength: 64
      }))
    })

    const parsed = s3ListModule.parseS3ListObjectsXml(payload)
    expect(parsed.objects).toHaveLength(count)
    expect(parsed.objects[0]?.key).toBe('archive/entry-0&v1.md')
    expect(parsed.objects[count - 1]?.key).toBe(`archive/entry-${count - 1}&v1.md`)
  })

  it('decodes XML-escaped NextContinuationToken before signing the subsequent S3 request', async () => {
    const requestedUrls: string[] = []
    const xmlPayloads = [
      buildBucketXmlDocument({
        hasMore: true,
        continuationXml: 'tok&amp;seg&#x2B;tail&amp;amp;',
        items: [{ rawKey: 'part&amp;1.txt', byteLength: 8 }]
      }),
      buildBucketXmlDocument({
        hasMore: false,
        items: [{ rawKey: 'part-2.txt', byteLength: 16 }]
      })
    ]

    vi.stubGlobal('fetch', async (target: string | URL | Request): Promise<Response> => {
      const step = requestedUrls.length
      requestedUrls.push(String(target))
      return new Response(xmlPayloads[step] ?? '', { status: 200 })
    })

    const rows = await s3ListModule.listAllS3Objects({
      endpoint: 'https://storage.example.org',
      bucket: 'baishou-sync',
      prefix: 'vault/',
      region: 'auto',
      accessKey: 'ak-demo',
      secretKey: 'sk-demo'
    })

    expect(requestedUrls).toHaveLength(2)
    const pageTwoSearch = new URL(requestedUrls[1]!).searchParams
    expect(pageTwoSearch.get('continuation-token')).toBe('tok&seg+tail&amp;')
    expect(rows.map((row) => row.key)).toEqual(['part&1.txt', 'part-2.txt'])
  })
})
