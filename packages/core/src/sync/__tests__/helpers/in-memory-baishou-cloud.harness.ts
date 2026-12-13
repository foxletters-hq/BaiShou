import * as crypto from 'crypto'
import type { BaiShouCloudSyncFileItemDto } from '@baishou/shared'

export interface InMemoryCloudObject {
  filePath: string
  ciphertext: Buffer
  size: number
  contentSha256: string
  encryptionIvHex: string
  clientContentHash: string
  clientMtimeMs: number
  revision: number
  changedAtHeadRevision: number
  lastModified: string
}

export function createInMemoryBaiShouCloudHarness(initialHeadRevision = 0) {
  let headRevision = initialHeadRevision
  const objects = new Map<string, InMemoryCloudObject>()
  const pendingSessions = new Map<
    string,
    {
      filePath: string
      sizeBytes: number
      contentSha256: string
      encryptionIvHex: string
      clientContentHash: string
      clientMtimeMs: number
      expectedRevision: number
    }
  >()
  const stagedPayloads = new Map<string, Buffer>()
  let sessionSeq = 0

  const pullQueries: string[] = []
  const prepareCalls: Array<{ filePath: string; expectedRevision: number }> = []
  let conflict409Count = 0

  const computeStorageUsedBytes = (): number => {
    let sum = 0
    for (const obj of objects.values()) sum += obj.size
    return sum
  }

  const fetchImpl: typeof fetch = async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    if (u.endsWith('/v1/sync/head')) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            headRevision,
            storageUsedBytes: computeStorageUsedBytes(),
            storageQuotaBytes: 2 * 1024 * 1024 * 1024,
            historyUsedBytes: 0,
            historyQuotaBytes: 2 * 1024 * 1024 * 1024,
            subscriptionStatus: 'active'
          }
        }),
        { status: 200 }
      )
    }

    if (u.includes('/v1/sync/files')) {
      const parsed = new URL(u)
      pullQueries.push(parsed.search)
      const sinceRaw = parsed.searchParams.get('sinceRevision')
      const since = sinceRaw !== null ? Number(sinceRaw) : undefined
      const files: BaiShouCloudSyncFileItemDto[] = []
      for (const obj of objects.values()) {
        if (since === undefined || obj.changedAtHeadRevision > since) {
          files.push({
            filename: obj.filePath,
            filePath: obj.filePath,
            size: obj.size,
            contentSha256: obj.contentSha256,
            revision: obj.revision,
            changedAtHeadRevision: obj.changedAtHeadRevision,
            encryptionIvHex: obj.encryptionIvHex,
            clientContentHash: obj.clientContentHash,
            clientMtimeMs: obj.clientMtimeMs,
            isDeleted: false,
            lastModified: obj.lastModified
          })
        }
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: { headRevision, hasMore: false, nextCursor: null, files }
        }),
        { status: 200 }
      )
    }

    if (u.endsWith('/v1/sync/upload-prepare')) {
      const body = JSON.parse(String(init?.body)) as {
        filePath: string
        sizeBytes: number
        contentSha256: string
        encryptionIvHex: string
        clientContentHash: string
        clientMtimeMs: number
        expectedRevision: number
      }
      prepareCalls.push({ filePath: body.filePath, expectedRevision: body.expectedRevision })
      const currentRev = objects.get(body.filePath)?.revision ?? 0
      if (body.expectedRevision !== currentRev) {
        conflict409Count += 1
        return new Response(
          JSON.stringify({
            ok: false,
            error: {
              code: 'SYNC_REVISION_CONFLICT',
              message: `文件版本冲突：客户端期望版本 ${body.expectedRevision}，云端当前版本 ${currentRev}`,
              currentRevision: currentRev
            }
          }),
          { status: 409 }
        )
      }
      sessionSeq += 1
      const sid = `00000000-0000-4000-8000-${String(sessionSeq).padStart(12, '0')}`
      pendingSessions.set(sid, body)
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            uploadSessionId: sid,
            uploadUrl: `https://cos.baishou.test/put/${sid}`,
            requiredHeaders: { 'content-type': 'application/octet-stream' },
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            currentRevision: currentRev
          }
        }),
        { status: 200 }
      )
    }

    if (u.startsWith('https://cos.baishou.test/put/')) {
      const sid = u.slice('https://cos.baishou.test/put/'.length)
      stagedPayloads.set(sid, Buffer.from(init?.body as Uint8Array))
      return new Response('', { status: 200 })
    }

    if (u.endsWith('/v1/sync/upload-complete')) {
      const { uploadSessionId } = JSON.parse(String(init?.body)) as { uploadSessionId: string }
      const session = pendingSessions.get(uploadSessionId)
      const payload = stagedPayloads.get(uploadSessionId)
      if (!session || !payload) return new Response('{}', { status: 400 })
      pendingSessions.delete(uploadSessionId)
      stagedPayloads.delete(uploadSessionId)

      const prev = objects.get(session.filePath)
      const nextRev = (prev?.revision ?? 0) + 1
      headRevision += 1
      objects.set(session.filePath, {
        filePath: session.filePath,
        ciphertext: payload,
        size: payload.byteLength,
        contentSha256: crypto.createHash('sha256').update(payload).digest('hex'),
        encryptionIvHex: session.encryptionIvHex,
        clientContentHash: session.clientContentHash,
        clientMtimeMs: session.clientMtimeMs,
        revision: nextRev,
        changedAtHeadRevision: headRevision,
        lastModified: new Date().toISOString()
      })
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            filePath: session.filePath,
            revision: nextRev,
            headRevision,
            storageUsedBytes: computeStorageUsedBytes(),
            historyUsedBytes: 0
          }
        }),
        { status: 200 }
      )
    }

    throw new Error(`Unexpected URL: ${u}`)
  }

  return {
    objects,
    pullQueries,
    prepareCalls,
    getHeadRevision: () => headRevision,
    getConflict409Count: () => conflict409Count,
    simulateExpiredPurgedWipe(): void {
      objects.clear()
      headRevision = 0
      pullQueries.length = 0
      prepareCalls.length = 0
      conflict409Count = 0
    },
    fetchImpl
  }
}
