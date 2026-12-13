import { Platform } from 'react-native'
import { parseJournalMarkdown, sanitizeVaultDirectoryName } from '@baishou/core-mobile'
import {
  assertSafeSyncRelPath,
  composeDiaryEditorContent,
  countDiaryNetWords,
  createBaiShouCloudRequestId,
  decryptPayloadWithDekHex,
  normalizeBaiShouCloudApiBaseUrl,
  parseCloudHeadVersionId,
  sha256HexAsyncCrossPlatform
} from '@baishou/shared'
import { APP_VERSION_NUMBER } from '../../app-version'
import type { BaishouContextValue } from '../../providers/BaishouProvider'
import { mobileBaiShouCloudSessionStore } from '../../services/mobile-baishou-cloud-session.store'

type MobileServices = NonNullable<BaishouContextValue['services']>

interface CloudDownloadUrlDto {
  filePath: string
  downloadUrl: string
  sizeBytes: number
  contentSha256: string
  revision: number
  encryptionIvHex: string | null
}

export function parseCloudCompositeVersionId(compositeId: string): {
  relPath: string
  versionId: string
} | null {
  if (!compositeId.startsWith('cloud:')) return null
  const body = compositeId.slice('cloud:'.length)
  const sep = body.indexOf('::')
  if (sep <= 0) return null
  const relPath = decodeURIComponent(body.slice(0, sep))
  const versionId = body.slice(sep + 2).trim()
  if (!relPath || !versionId) return null
  return { relPath, versionId }
}

export async function resolveVaultHistoryContext(services: MobileServices): Promise<{
  baseDir: string
  vaultKey: string
  vaultDirName: string
  syncRoot: string | null
}> {
  const [baseDir, localId, vaultName, syncRoot] = await Promise.all([
    services.pathService.getGlobalRegistryDirectory(),
    services.pathService.getLocalActiveVaultId().catch(() => null),
    services.pathService.getActiveVaultNameForContext().catch(() => 'Personal'),
    services.pathService.getRootDirectory().catch(() => null)
  ])
  const vaultDirName = sanitizeVaultDirectoryName(vaultName || 'Personal')
  return {
    baseDir,
    vaultKey: localId || vaultDirName || 'Personal',
    vaultDirName,
    syncRoot
  }
}

async function downloadAndDecryptMobileCloudRawMarkdown(params: {
  baseUrl: string
  accessToken: string
  dekHex: string
  relPath: string
  versionId: string
}): Promise<string> {
  const safeRelPath = assertSafeSyncRelPath(params.relPath.trim().replace(/\\/g, '/'))
  const headTarget = parseCloudHeadVersionId(params.versionId)
  const endpoint = headTarget ? '/v1/sync/download-url' : '/v1/sync/versions/download-url'
  const reqBody = headTarget ? { filePath: safeRelPath } : { versionId: params.versionId }

  const requestId = createBaiShouCloudRequestId()
  const metaRes = await fetch(`${params.baseUrl}${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
      'X-Request-Id': requestId,
      'X-Client-Platform': Platform.OS,
      'X-Client-Version': APP_VERSION_NUMBER
    },
    body: JSON.stringify(reqBody)
  })
  const responseRequestId = metaRes.headers?.get?.('x-request-id')?.trim() || requestId
  if (!metaRes.ok) {
    throw new Error(`Cloud snapshot metadata HTTP ${metaRes.status} [reqId=${responseRequestId}]`)
  }

  const metaRaw = (await metaRes.json()) as { data?: CloudDownloadUrlDto } & CloudDownloadUrlDto
  const dlInfo: CloudDownloadUrlDto = metaRaw.data ?? metaRaw

  const cosRes = await fetch(dlInfo.downloadUrl, { method: 'GET' })
  if (!cosRes.ok) {
    throw new Error(`Cloud snapshot download HTTP ${cosRes.status}`)
  }
  const cipherBytes = new Uint8Array(await cosRes.arrayBuffer())
  if (
    (await sha256HexAsyncCrossPlatform(cipherBytes)).toLowerCase() !==
    dlInfo.contentSha256.toLowerCase()
  ) {
    throw new Error('Cloud snapshot SHA-256 verification failed')
  }
  if (!dlInfo.encryptionIvHex) {
    throw new Error('Cloud snapshot missing encryptionIvHex')
  }

  const plainBytes = await decryptPayloadWithDekHex(
    cipherBytes,
    params.dekHex,
    dlInfo.encryptionIvHex
  )
  return new TextDecoder('utf-8').decode(plainBytes)
}

export async function previewCloudSnapshotReadOnly(params: {
  relPath: string
  versionId: string
  dateKey: string
}): Promise<{
  editorContent: string
  charCount: number
  weather?: string
  mood?: string
  isFavorite?: boolean
  rawMarkdown?: string
  createdAt?: string
}> {
  await mobileBaiShouCloudSessionStore.ensureLoaded()
  const session = mobileBaiShouCloudSessionStore.peekCached()
  const accessToken = session.accessToken.trim()
  const dekHex = session.dekHex
  if (!accessToken || dekHex.length !== 64) {
    throw new Error('BaiShou Cloud session is locked')
  }

  const baseUrl = normalizeBaiShouCloudApiBaseUrl(session.apiBaseUrl)
  const rawMarkdown = await downloadAndDecryptMobileCloudRawMarkdown({
    baseUrl,
    accessToken,
    dekHex,
    relPath: params.relPath,
    versionId: params.versionId
  })
  const parsed = parseJournalMarkdown(rawMarkdown, params.dateKey)
  const body = parsed ? parsed.content : rawMarkdown
  const tags = parsed ? parsed.tags : []
  const editorContent = composeDiaryEditorContent(body, tags)
  const createdAt =
    parsed?.updatedAt instanceof Date && !Number.isNaN(parsed.updatedAt.getTime())
      ? parsed.updatedAt.toISOString()
      : undefined

  return {
    editorContent,
    charCount: countDiaryNetWords(editorContent),
    weather: parsed?.weather,
    mood: parsed?.mood,
    isFavorite: parsed?.isFavorite,
    rawMarkdown,
    createdAt
  }
}

export async function downloadMobileCloudVersionsForLocalCache(
  items: ReadonlyArray<{
    relPath: string
    versionId: string
    createdAt: string
    clientMtimeMs?: number | null
    plainHash?: string | null
  }>
): Promise<
  Array<{
    rawMarkdown: string
    createdAt: string
    clientMtimeMs?: number | null
    cloudPlainHash?: string | null
  }>
> {
  if (items.length === 0) return []
  await mobileBaiShouCloudSessionStore.ensureLoaded()
  const session = mobileBaiShouCloudSessionStore.peekCached()
  const accessToken = session.accessToken.trim()
  const dekHex = session.dekHex
  if (!accessToken || dekHex.length !== 64) return []

  const baseUrl = normalizeBaiShouCloudApiBaseUrl(session.apiBaseUrl)
  const out: Array<{
    rawMarkdown: string
    createdAt: string
    clientMtimeMs?: number | null
    cloudPlainHash?: string | null
  }> = []

  const CONCURRENCY = 3
  for (let i = 0; i < items.length; i += CONCURRENCY) {
    const batch = items.slice(i, i + CONCURRENCY)
    const settled = await Promise.all(
      batch.map(async (item) => {
        try {
          const rawMarkdown = await downloadAndDecryptMobileCloudRawMarkdown({
            baseUrl,
            accessToken,
            dekHex,
            relPath: item.relPath,
            versionId: item.versionId
          })
          if (!/\S/.test(rawMarkdown)) return null
          return {
            rawMarkdown,
            createdAt: item.createdAt,
            clientMtimeMs: item.clientMtimeMs ?? null,
            cloudPlainHash: item.plainHash ?? null
          }
        } catch {
          return null
        }
      })
    )
    for (const row of settled) {
      if (row) out.push(row)
    }
  }
  return out
}
