import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  computeBaiShouCloudKeyedContentHash,
  createEmptySyncManifest,
  getLegacyUserlessBaiShouCloudStorageId,
  isKeyedContentHashHex,
  isPlaintextMd5Hex
} from '@baishou/shared'
import { IncrementalBaiShouCloudClient } from '../incremental-baishou-cloud.client'
import { ThreeWaySyncService } from '../three-way-sync.service'

interface StoredCloudObject {
  filePath: string
  ciphertext: Buffer
  ivHex: string
  contentSha256: string
  clientContentHash: string
  clientMtimeMs: number
  revision: number
  changedAtHeadRevision: number
  isDeleted: boolean
}

function createInMemoryOfficialCloudServer() {
  let headRevision = 0
  let sessionSeq = 0
  const objects = new Map<string, StoredCloudObject>()
  const pendingSessions = new Map<
    string,
    {
      filePath: string
      ivHex: string
      contentSha256: string
      clientContentHash: string
      clientMtimeMs: number
      ciphertext?: Buffer
    }
  >()
  const prepareHashesByPath: Array<{ filePath: string; clientContentHash: string }> = []

  const fetchImpl: typeof fetch = async (input, init) => {
    const u = String(input)
    if (u.endsWith('/v1/sync/head')) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            headRevision,
            storageUsedBytes: 1024,
            storageQuotaBytes: 1073741824,
            historyUsedBytes: 0,
            historyQuotaBytes: 1073741824,
            subscriptionStatus: 'active'
          }
        }),
        { status: 200 }
      )
    }
    if (u.includes('/v1/sync/files')) {
      const parsed = new URL(u)
      const sinceRevRaw = parsed.searchParams.get('sinceRevision')
      const sinceRev = sinceRevRaw !== null ? Number(sinceRevRaw) : null
      const files = [...objects.values()]
        .filter((item) =>
          sinceRev !== null ? item.changedAtHeadRevision > sinceRev : !item.isDeleted
        )
        .map((item) => ({
          filename: item.filePath,
          filePath: item.filePath,
          size: item.ciphertext.byteLength,
          contentSha256: item.contentSha256,
          revision: item.revision,
          changedAtHeadRevision: item.changedAtHeadRevision,
          encryptionIvHex: item.ivHex,
          clientContentHash: item.clientContentHash,
          clientMtimeMs: item.clientMtimeMs,
          isDeleted: item.isDeleted,
          lastModified: new Date(item.clientMtimeMs).toISOString()
        }))
      return new Response(
        JSON.stringify({
          ok: true,
          data: { headRevision, hasMore: false, nextCursor: null, files }
        }),
        { status: 200 }
      )
    }
    if (u.endsWith('/v1/sync/upload-prepare')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        filePath: string
        encryptionIvHex: string
        contentSha256: string
        clientContentHash: string
        clientMtimeMs?: number
      }
      prepareHashesByPath.push({
        filePath: body.filePath,
        clientContentHash: body.clientContentHash
      })
      const sid = `sess_${++sessionSeq}`
      pendingSessions.set(sid, {
        filePath: body.filePath,
        ivHex: body.encryptionIvHex,
        contentSha256: body.contentSha256,
        clientContentHash: body.clientContentHash,
        clientMtimeMs: body.clientMtimeMs ?? Date.now()
      })
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            uploadSessionId: sid,
            uploadUrl: `https://cos.example.test/put/${sid}`,
            requiredHeaders: {},
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            currentRevision: objects.get(body.filePath)?.revision ?? 0
          }
        }),
        { status: 200 }
      )
    }
    if (u.startsWith('https://cos.example.test/put/')) {
      const sid = u.slice('https://cos.example.test/put/'.length)
      const sess = pendingSessions.get(sid)!
      sess.ciphertext = Buffer.from(init?.body as Uint8Array)
      return new Response('', { status: 200 })
    }
    if (u.endsWith('/v1/sync/upload-complete')) {
      const { uploadSessionId } = JSON.parse(String(init?.body ?? '{}')) as {
        uploadSessionId: string
      }
      const sess = pendingSessions.get(uploadSessionId)!
      pendingSessions.delete(uploadSessionId)
      const prev = objects.get(sess.filePath)
      const nextRev = (prev?.revision ?? 0) + 1
      headRevision += 1
      objects.set(sess.filePath, {
        filePath: sess.filePath,
        ciphertext: sess.ciphertext!,
        ivHex: sess.ivHex,
        contentSha256: sess.contentSha256,
        clientContentHash: sess.clientContentHash,
        clientMtimeMs: sess.clientMtimeMs,
        revision: nextRev,
        changedAtHeadRevision: headRevision,
        isDeleted: false
      })
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            filePath: sess.filePath,
            revision: nextRev,
            headRevision,
            storageUsedBytes: 1024,
            historyUsedBytes: 0
          }
        }),
        { status: 200 }
      )
    }
    if (u.endsWith('/v1/sync/download-url')) {
      const { filePath } = JSON.parse(String(init?.body ?? '{}')) as { filePath: string }
      const obj = objects.get(filePath)!
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            filePath,
            downloadUrl: `https://cos.example.test/get/${encodeURIComponent(filePath)}`,
            sizeBytes: obj.ciphertext.byteLength,
            contentSha256: obj.contentSha256,
            revision: obj.revision,
            encryptionIvHex: obj.ivHex,
            expiresAt: new Date(Date.now() + 600_000).toISOString()
          }
        }),
        { status: 200 }
      )
    }
    if (u.startsWith('https://cos.example.test/get/')) {
      const filePath = decodeURIComponent(u.slice('https://cos.example.test/get/'.length))
      const obj = objects.get(filePath)!
      return new Response(new Uint8Array(obj.ciphertext), { status: 200 })
    }
    throw new Error(`Unexpected URL: ${u}`)
  }

  return {
    fetchImpl,
    objects,
    prepareHashesByPath,
    seedLegacyMd5Object(filePath: string, plaintext: string, dekHex: string) {
      const plainBuf = Buffer.from(plaintext, 'utf8')
      const enc = IncrementalBaiShouCloudClient.encryptBuffer(plainBuf, Buffer.from(dekHex, 'hex'))
      const legacyMd5 = crypto.createHash('md5').update(plainBuf).digest('hex')
      headRevision += 1
      objects.set(filePath, {
        filePath,
        ciphertext: enc.ciphertextWithTag,
        ivHex: enc.ivHex,
        contentSha256: enc.sha256Hex,
        clientContentHash: legacyMd5, // 32-char legacy MD5 stored on cloud before upgrade
        clientMtimeMs: 1_700_000_000_000,
        revision: 1,
        changedAtHeadRevision: headRevision,
        isDeleted: false
      })
      return legacyMd5
    }
  }
}

describe('BaiShou Cloud Multi-Round DEK-Keyed Sync & Legacy 32-char MD5 Smooth Upgrade', () => {
  const dekA = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  const dekB = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789'
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'baishou-keyed-sync-'))
  })

  afterEach(async () => {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  })

  it('sends 64-char DEK-keyed hashes on upload, performs zero redundant transfers on Round 2, and downloads cleanly to Device B', async () => {
    const server = createInMemoryOfficialCloudServer()
    const rootA = path.join(tmpDir, 'device-a')
    const rootB = path.join(tmpDir, 'device-b')
    await fs.promises.mkdir(path.join(rootA, 'AliceVault', 'Journals'), { recursive: true })
    await fs.promises.mkdir(path.join(rootB, 'AliceVault', 'Journals'), { recursive: true })

    const noteContent = '# Alice Journal 2026-11-28\nZero plaintext MD5 leaked to cloud.'
    const notePathA = path.join(rootA, 'AliceVault', 'Journals', '2026-11-28.md')
    await fs.promises.writeFile(notePathA, noteContent, 'utf8')
    const rawMd5 = crypto.createHash('md5').update(noteContent, 'utf8').digest('hex')
    const expectedKeyed = computeBaiShouCloudKeyedContentHash(dekA, rawMd5)

    const clientA = new IncrementalBaiShouCloudClient(
      'https://sync.foxletters.com',
      'tok_alice',
      dekA,
      '',
      server.fetchImpl
    )
    clientA.setVaultPath(rootA)
    const serviceA = new ThreeWaySyncService(
      {
        getRootDirectory: async () => rootA,
        getActiveVaultPath: async () => path.join(rootA, 'AliceVault')
      } as never,
      clientA,
      'dev-a'
    )
    await serviceA.updateConfig({
      enabled: true,
      target: 'baishou-cloud',
      cloudApiBaseUrl: 'https://sync.foxletters.com',
      cloudUserId: 'usr_alice',
      cloudAccessToken: 'tok_alice',
      cloudDekHex: dekA
    })

    // Round 1: initial upload from Device A
    const r1 = await serviceA.sync()
    expect(r1.uploaded).toEqual(['AliceVault/Journals/2026-11-28.md'])
    expect(r1.downloaded).toEqual([])
    expect(r1.conflicted).toEqual([])
    expect(server.prepareHashesByPath).toEqual([
      {
        filePath: 'AliceVault/Journals/2026-11-28.md',
        clientContentHash: expectedKeyed
      }
    ])
    expect(isKeyedContentHashHex(server.prepareHashesByPath[0]!.clientContentHash)).toBe(true)
    expect(isPlaintextMd5Hex(server.prepareHashesByPath[0]!.clientContentHash)).toBe(false)

    // Round 2 on Device A: zero redundant uploads/downloads
    const r2 = await serviceA.sync()
    expect(r2.uploaded).toEqual([])
    expect(r2.downloaded).toEqual([])
    expect(r2.conflicted).toEqual([])
    expect(server.prepareHashesByPath).toHaveLength(1)

    // Device B pulls and then runs a second sync: zero redundant transfers
    const clientB = new IncrementalBaiShouCloudClient(
      'https://sync.foxletters.com',
      'tok_alice',
      dekA,
      '',
      server.fetchImpl
    )
    clientB.setVaultPath(rootB)
    const serviceB = new ThreeWaySyncService(
      {
        getRootDirectory: async () => rootB,
        getActiveVaultPath: async () => path.join(rootB, 'AliceVault')
      } as never,
      clientB,
      'dev-b'
    )
    await serviceB.updateConfig({
      enabled: true,
      target: 'baishou-cloud',
      cloudApiBaseUrl: 'https://sync.foxletters.com',
      cloudUserId: 'usr_alice',
      cloudAccessToken: 'tok_alice',
      cloudDekHex: dekA
    })

    const pullB = await serviceB.sync()
    expect(pullB.downloaded).toEqual(['AliceVault/Journals/2026-11-28.md'])
    expect(pullB.uploaded).toEqual([])
    expect(pullB.conflicted).toEqual([])

    const repeatB = await serviceB.sync()
    expect(repeatB.uploaded).toEqual([])
    expect(repeatB.downloaded).toEqual([])
    expect(repeatB.conflicted).toEqual([])
  })

  it('upgrades legacy 32-char MD5 remote & ancestor entries + legacy userless storageId with zero false conflicts, and produces distinct fingerprints across DEKs', async () => {
    const serverA = createInMemoryOfficialCloudServer()
    const serverB = createInMemoryOfficialCloudServer()
    const plainText = '# Legacy Entry from v1.5\nSame plaintext across accounts.'
    const relPath = 'AliceVault/Journals/legacy.md'
    const legacyMd5 = serverA.seedLegacyMd5Object(relPath, plainText, dekA)

    const rootUpgrade = path.join(tmpDir, 'legacy-upgrade')
    await fs.promises.mkdir(path.join(rootUpgrade, 'AliceVault', 'Journals'), { recursive: true })
    await fs.promises.mkdir(path.join(rootUpgrade, '.baishou'), { recursive: true })
    await fs.promises.writeFile(path.join(rootUpgrade, relPath), plainText, 'utf8')

    // Write legacy v1.5 ancestor snapshot (with 32-char MD5) & legacy userless storageId
    const legacySnap = createEmptySyncManifest('dev-legacy')
    legacySnap.headRevision = 1
    legacySnap.files[relPath] = {
      hash: legacyMd5,
      size: Buffer.byteLength(plainText),
      lastModified: 1_700_000_000_000,
      revision: 1
    }
    const legacyStorageId = getLegacyUserlessBaiShouCloudStorageId({
      enabled: true,
      target: 'baishou-cloud',
      endpoint: '',
      cloudApiBaseUrl: 'https://sync.foxletters.com',
      cloudUserId: 'usr_alice',
      bucket: '',
      region: 'auto',
      accessKey: '',
      secretKey: '',
      path: ''
    })!
    await fs.promises.writeFile(
      path.join(rootUpgrade, '.baishou', 'last-remote-manifest.json'),
      JSON.stringify(legacySnap, null, 2),
      'utf8'
    )
    await fs.promises.writeFile(
      path.join(rootUpgrade, '.baishou', 'sync-storage-id.txt'),
      legacyStorageId,
      'utf8'
    )

    const clientUpgrade = new IncrementalBaiShouCloudClient(
      'https://sync.foxletters.com',
      'tok_alice',
      dekA,
      '',
      serverA.fetchImpl
    )
    clientUpgrade.setVaultPath(rootUpgrade)
    const serviceUpgrade = new ThreeWaySyncService(
      {
        getRootDirectory: async () => rootUpgrade,
        getActiveVaultPath: async () => path.join(rootUpgrade, 'AliceVault')
      } as never,
      clientUpgrade,
      'dev-legacy'
    )
    await serviceUpgrade.updateConfig({
      enabled: true,
      target: 'baishou-cloud',
      cloudApiBaseUrl: 'https://sync.foxletters.com',
      cloudUserId: 'usr_alice',
      cloudAccessToken: 'tok_alice',
      cloudDekHex: dekA
    })

    const upgradeRes = await serviceUpgrade.sync()
    expect(upgradeRes.conflicted).toEqual([])
    expect(upgradeRes.uploaded).toEqual([])
    expect(upgradeRes.downloaded).toEqual([])

    const upgradedStorageId = (
      await fs.promises.readFile(path.join(rootUpgrade, '.baishou', 'sync-storage-id.txt'), 'utf8')
    ).trim()
    expect(upgradedStorageId).toBe(
      'baishou-cloud:https://sync.foxletters.com:usr_alice:backup_sync/'
    )

    // Identical plaintext uploaded under dekB produces a completely distinct 64-char clientContentHash
    const rootOtherAccount = path.join(tmpDir, 'account-b')
    await fs.promises.mkdir(path.join(rootOtherAccount, 'AliceVault', 'Journals'), {
      recursive: true
    })
    await fs.promises.writeFile(path.join(rootOtherAccount, relPath), plainText, 'utf8')

    const clientOther = new IncrementalBaiShouCloudClient(
      'https://sync.foxletters.com',
      'tok_other',
      dekB,
      '',
      serverB.fetchImpl
    )
    clientOther.setVaultPath(rootOtherAccount)
    const serviceOther = new ThreeWaySyncService(
      {
        getRootDirectory: async () => rootOtherAccount,
        getActiveVaultPath: async () => path.join(rootOtherAccount, 'AliceVault')
      } as never,
      clientOther,
      'dev-other'
    )
    await serviceOther.updateConfig({
      enabled: true,
      target: 'baishou-cloud',
      cloudApiBaseUrl: 'https://sync.foxletters.com',
      cloudUserId: 'usr_other',
      cloudAccessToken: 'tok_other',
      cloudDekHex: dekB
    })
    await serviceOther.sync()

    const hashUnderDekA = computeBaiShouCloudKeyedContentHash(dekA, legacyMd5)
    const hashUnderDekB = serverB.prepareHashesByPath[0]!.clientContentHash
    expect(hashUnderDekB).toBe(computeBaiShouCloudKeyedContentHash(dekB, legacyMd5))
    expect(hashUnderDekB).not.toBe(hashUnderDekA)
  })
})
