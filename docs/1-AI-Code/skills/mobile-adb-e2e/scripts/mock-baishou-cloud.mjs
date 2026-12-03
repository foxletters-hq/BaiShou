#!/usr/bin/env node
/**
 * Upgraded local in-memory mock BaiShou Official Cloud server for full-feature ADB E2E testing.
 * Supports:
 * - Auth (login-password, refresh, logout), Account Overview, E2EE key envelope
 * - Sync head, files, upload-prepare/complete (with version archiving), download-url, delete, rename
 * - Real SSE (`sync-connected` + `sync-head` broadcast)
 * - Time Machine (`/v1/sync/versions`, `/v1/sync/versions/download-url`)
 * - Debug endpoints (`/__debug/stats`, `/__debug/clear-logs`, `/__debug/push-remote`, `/__debug/decrypt`)
 * Uses strictly fictional test accounts (alice/bob/carol/dave@example.com).
 */
import crypto from 'node:crypto'
import http from 'node:http'

const PORT = Number(process.env.MOCK_CLOUD_PORT || 3199)
const BASE_URL = `http://127.0.0.1:${PORT}`
const SYNC_MASTER_PASSWORD = 'SyncPass123!'
const LOGIN_PASSWORD = 'TestPass123!'
const KDF_ITERATIONS = 10_000

function makeJwt(userId) {
  const b64u = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  return `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({ sub: userId, iat: now, exp: now + 86400 })}.mock_sig_${userId}`
}

function createKeyEnvelope(dekHex, masterPassword) {
  const dekBytes = Buffer.from(dekHex, 'hex')
  const saltBytes = crypto.randomBytes(32)
  const nonceBytes = crypto.randomBytes(12)
  const kekBytes = crypto.pbkdf2Sync(masterPassword, saltBytes, KDF_ITERATIONS, 32, 'sha256')
  const cipher = crypto.createCipheriv('aes-256-gcm', kekBytes, nonceBytes)
  const ct = Buffer.concat([cipher.update(dekBytes), cipher.final(), cipher.getAuthTag()])
  const keyVerifyHash = crypto.createHash('sha256').update(dekBytes).digest('hex')
  return {
    kdfAlgorithm: 'pbkdf2-sha256',
    kdfSaltHex: saltBytes.toString('hex'),
    kdfParams: { iterations: KDF_ITERATIONS },
    encryptedMasterKeyBase64: ct.toString('base64'),
    masterKeyNonceHex: nonceBytes.toString('hex'),
    keyVerifyHash,
    keyVersion: 1,
    updatedAt: new Date().toISOString()
  }
}

function encryptWithDek(plaintextUtf8, dekHex) {
  const plainBuf = Buffer.from(plaintextUtf8, 'utf8')
  const dekBytes = Buffer.from(dekHex, 'hex')
  const ivBytes = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', dekBytes, ivBytes)
  const ctWithTag = Buffer.concat([cipher.update(plainBuf), cipher.final(), cipher.getAuthTag()])
  const sha256Hex = crypto.createHash('sha256').update(ctWithTag).digest('hex')
  const md5Hex = crypto.createHash('md5').update(plainBuf).digest('hex').toLowerCase()
  const clientContentHash = crypto
    .createHmac('sha256', dekBytes)
    .update(Buffer.from(md5Hex, 'utf8'))
    .digest('hex')
    .toLowerCase()
  return {
    ciphertextWithTag: ctWithTag,
    ivHex: ivBytes.toString('hex'),
    sha256Hex,
    clientContentHash,
    plainSize: plainBuf.byteLength
  }
}

function decryptWithDek(ctWithTag, dekHex, ivHex) {
  const dekBytes = Buffer.from(dekHex, 'hex')
  const ivBytes = Buffer.from(ivHex, 'hex')
  const tag = ctWithTag.subarray(ctWithTag.byteLength - 16)
  const ct = ctWithTag.subarray(0, ctWithTag.byteLength - 16)
  const decipher = crypto.createDecipheriv('aes-256-gcm', dekBytes, ivBytes)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
}

function createAccount({
  id,
  email,
  nickname,
  planId,
  vaultId,
  vaultName,
  themeMode,
  seedColor,
  fontSizeLevel,
  providerName,
  gateRule,
  diaryText,
  seedLatte = false
}) {
  const dekHex = crypto.createHash('sha256').update(`mock-dek-${id}`).digest('hex')
  const envelope = createKeyEnvelope(dekHex, SYNC_MASTER_PASSWORD)
  const createdAt = '2026-11-29T00:00:00.000Z'
  const files = new Map()
  const blobs = new Map()
  const versionsByPath = new Map()
  const sseClients = new Set()
  let headRevision = 0

  const putFile = (
    filePath,
    content,
    { mtimeMs = Date.now() - 60_000, device = 'desktop-seed' } = {}
  ) => {
    const prev = files.get(filePath)
    if (prev && !prev.isDeleted) {
      const list = versionsByPath.get(filePath) || []
      list.unshift({
        versionId: `ver_${id}_${prev.revision}_${crypto.randomBytes(4).toString('hex')}`,
        revision: prev.revision,
        sizeBytes: prev.size,
        contentSha256: prev.contentSha256,
        encryptionIvHex: prev.encryptionIvHex,
        clientContentHash: prev.clientContentHash,
        clientMtimeMs: prev.clientMtimeMs,
        modifiedByDevice: prev.modifiedByDevice || device,
        isLatestGuaranteed: false,
        expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
        createdAt: prev.lastModified,
        blobId: prev.blobId
      })
      versionsByPath.set(filePath, list)
    }

    headRevision += 1
    const nextRev = (prev && !prev.isDeleted ? prev.revision : 0) + 1
    const enc = encryptWithDek(content, dekHex)
    const blobId = `${id}_${headRevision}_${crypto.randomBytes(4).toString('hex')}`
    blobs.set(blobId, enc.ciphertextWithTag)
    files.set(filePath, {
      filename: filePath,
      filePath,
      size: enc.ciphertextWithTag.byteLength,
      contentSha256: enc.sha256Hex,
      revision: nextRev,
      changedAtHeadRevision: headRevision,
      encryptionIvHex: enc.ivHex,
      clientContentHash: enc.clientContentHash,
      clientMtimeMs: mtimeMs,
      isDeleted: false,
      hasArchivedVersions: (versionsByPath.get(filePath)?.length || 0) > 0,
      lastModified: new Date(mtimeMs).toISOString(),
      modifiedByDevice: device,
      blobId
    })
  }

  putFile(
    'vault_registry.json',
    JSON.stringify(
      [{ id: vaultId, name: vaultName, path: vaultName, createdAt, lastAccessedAt: createdAt }],
      null,
      2
    )
  )
  putFile(
    `${vaultName}/.baishou/vault.json`,
    JSON.stringify({ id: vaultId, displayName: vaultName, createdAt }, null, 2)
  )
  // Seed 2 revisions of diary so Time Machine immediately has archived history too!
  putFile(
    `${vaultName}/Journals/2026-11-29.md`,
    `---\ntitle: ${vaultName} Cloud Note v1\ndate: 2026-11-29\n---\n\nInitial draft: ${diaryText}\n`,
    { mtimeMs: Date.now() - 120_000 }
  )
  putFile(
    `${vaultName}/Journals/2026-11-29.md`,
    `---\ntitle: ${vaultName} Cloud Note\ndate: 2026-11-29\n---\n\n${diaryText}\n`,
    { mtimeMs: Date.now() - 60_000 }
  )
  putFile(
    '.baishou/settings/app_preferences.json',
    JSON.stringify(
      {
        baishou_agent_gate_config: { allowlist: [gateRule], blocklist: [] },
        feature_settings: { language: 'zh' },
        settings: { fontSizeLevel, language: 'zh', seedColor, themeColor: seedColor, themeMode }
      },
      null,
      2
    )
  )
  putFile(
    '.baishou/settings/user_profile.json',
    JSON.stringify(
      {
        user_profile_data: {
          activePersonaId: '默认身份卡',
          avatarPath: 'default',
          birthday: null,
          chatBackgroundBlur: 0,
          chatBackgroundOverlayOpacity: 0,
          chatBackgroundPath: null,
          customGender: null,
          gender: null,
          nickname,
          personas: { 默认身份卡: { facts: {}, id: '默认身份卡' } },
          shareIdentityWithCompanion: true,
          showIdentityInProfile: true
        }
      },
      null,
      2
    )
  )
  putFile(
    '.baishou/settings/ai_providers.json',
    JSON.stringify(
      {
        ai_providers: [
          {
            id: `prov_${id}`,
            name: providerName,
            provider: 'openai',
            apiKey: `sk-mock-${id}`,
            baseUrl: 'https://api.example.com/v1',
            models: ['mock-model-1'],
            enabled: true
          }
        ]
      },
      null,
      2
    )
  )
  if (seedLatte) {
    putFile(
      `${vaultName}/Assistants/latte.json`,
      JSON.stringify(
        {
          id: 'latte',
          name: `${nickname}-Latte`,
          role: 'companion',
          systemPrompt: `Custom Latte for ${nickname}`
        },
        null,
        2
      ),
      { mtimeMs: Date.now() - 86_400_000 }
    )
  }

  return {
    id,
    email,
    nickname,
    planId,
    dekHex,
    envelope,
    files,
    blobs,
    versionsByPath,
    sseClients,
    putFile,
    get headRevision() {
      return headRevision
    },
    set headRevision(v) {
      headRevision = v
    },
    uploads: [],
    downloads: [],
    deletes: []
  }
}

const accounts = [
  createAccount({
    id: 'usr_dave_004',
    email: 'dave@example.com',
    nickname: 'Dave-Cloud',
    planId: 'serene_yearly',
    vaultId: 'vlt_dave_004',
    vaultName: 'Personal',
    themeMode: 'dark',
    seedColor: '#2563eb',
    fontSizeLevel: 4,
    providerName: 'Dave-DeepSeek',
    gateRule: 'dave-only-rule',
    diaryText: 'Hello from Dave cloud Personal vault.',
    seedLatte: true
  }),
  createAccount({
    id: 'usr_bob_002',
    email: 'bob@example.com',
    nickname: 'Bob-Cloud',
    planId: 'breeze_yearly',
    vaultId: 'vlt_bob_002',
    vaultName: 'Personal',
    themeMode: 'light',
    seedColor: '#059669',
    fontSizeLevel: 2,
    providerName: 'Bob-Claude',
    gateRule: 'bob-only-rule',
    diaryText: 'Hello from Bob cloud Personal vault.',
    seedLatte: true
  }),
  createAccount({
    id: 'usr_carol_003',
    email: 'carol@example.com',
    nickname: 'Carol-Cloud',
    planId: 'amber_yearly',
    vaultId: 'vlt_carol_003',
    vaultName: 'Personal',
    themeMode: 'dark',
    seedColor: '#7c3aed',
    fontSizeLevel: 3,
    providerName: 'Carol-Gemini',
    gateRule: 'carol-only-rule',
    diaryText: 'Hello from Carol cloud Personal vault.',
    seedLatte: true
  })
]

const byEmail = new Map(accounts.map((a) => [a.email, a]))
const byToken = new Map()
const pendingUploads = new Map()
const requestLog = []

function broadcastSseHead(acc, sourceDeviceId = 'desktop-e2e') {
  const payload = `event: sync-head\nid: ${acc.headRevision}\ndata: ${JSON.stringify({ headRevision: acc.headRevision, sourceDeviceId })}\n\n`
  for (const res of acc.sseClients) {
    try {
      res.write(payload)
    } catch {
      acc.sseClients.delete(res)
    }
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function sendJson(res, status, data) {
  const payload = JSON.stringify({ data })
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload)
  })
  res.end(payload)
}

function sendError(res, status, code, message) {
  const payload = JSON.stringify({ error: { code, message } })
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload)
  })
  res.end(payload)
}

function authAccount(req) {
  const h = req.headers.authorization || ''
  const token = h.replace(/^Bearer\s+/i, '').trim()
  return byToken.get(token) || null
}

function buildUserDto(acc) {
  return {
    id: acc.id,
    email: acc.email,
    nickname: acc.nickname,
    avatarUrl: null,
    hasE2eeMasterKey: Boolean(acc.envelope),
    createdAt: '2026-11-29T00:00:00.000Z',
    deletionRequestedAt: null,
    deletionScheduledAt: null
  }
}

function buildSubscriptionDto(acc) {
  let used = 0
  for (const f of acc.files.values()) {
    if (!f.isDeleted) used += f.size
  }
  return {
    planId: acc.planId,
    status: 'active',
    storageQuotaBytes: 5 * 1024 * 1024 * 1024,
    storageUsedBytes: used,
    historyQuotaBytes: 1024 * 1024 * 1024,
    historyUsedBytes: 2048,
    historyRetentionDays: 30,
    historyMaxVersions: 10,
    monthlyDownloadQuotaBytes: 10 * 1024 * 1024 * 1024,
    monthlyDownloadUsedBytes: 0,
    downloadQuotaResetAt: '2026-12-29T00:00:00.000Z',
    maxDevices: 10,
    maxSingleFileSizeBytes: 100 * 1024 * 1024,
    headRevision: acc.headRevision,
    currentPeriodEnd: '2027-11-29T00:00:00.000Z',
    readonlyPeriodEnd: null,
    frozenPeriodEnd: null
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', BASE_URL)
    const pathname = url.pathname
    const method = req.method || 'GET'

    if (pathname === '/health') return sendJson(res, 200, { ok: true })

    if (pathname === '/__debug/stats') {
      return sendJson(res, 200, {
        accounts: accounts.map((a) => ({
          id: a.id,
          email: a.email,
          headRevision: a.headRevision,
          sseClients: a.sseClients.size,
          files: Array.from(a.files.values())
            .filter((f) => !f.isDeleted)
            .map((f) => ({ path: f.filePath, rev: f.revision })),
          uploads: a.uploads,
          downloads: a.downloads,
          deletes: a.deletes
        })),
        recentRequests: requestLog.slice(-60)
      })
    }

    if (pathname === '/__debug/clear-logs' && method === 'POST') {
      requestLog.length = 0
      for (const a of accounts) {
        a.uploads.length = 0
        a.downloads.length = 0
        a.deletes.length = 0
      }
      return sendJson(res, 200, { cleared: true })
    }

    if (pathname === '/__debug/decrypt' && method === 'GET') {
      const email = url.searchParams.get('email') || ''
      const filePath = url.searchParams.get('filePath') || ''
      const acc = byEmail.get(email)
      if (!acc) return sendError(res, 404, 'NOT_FOUND', 'Account not found')
      const item = acc.files.get(filePath)
      if (!item || item.isDeleted) return sendError(res, 404, 'NOT_FOUND', 'File not found')
      const blob = acc.blobs.get(item.blobId)
      const plaintext = decryptWithDek(blob, acc.dekHex, item.encryptionIvHex)
      return sendJson(res, 200, { filePath, revision: item.revision, plaintext })
    }

    if (pathname === '/__debug/push-remote' && method === 'POST') {
      const raw = await readBody(req)
      const body = JSON.parse(raw.toString('utf8'))
      const acc = byEmail.get(
        String(body.email || '')
          .trim()
          .toLowerCase()
      )
      if (!acc) return sendError(res, 404, 'NOT_FOUND', 'Account not found')
      const nowMs = Date.now()
      for (const [fp, content] of Object.entries(body.files || {})) {
        acc.putFile(fp, String(content), { mtimeMs: nowMs, device: 'desktop-e2e' })
      }
      if (body.broadcastSse !== false) {
        broadcastSseHead(acc, 'desktop-e2e')
      }
      return sendJson(res, 200, {
        headRevision: acc.headRevision,
        sseNotified: acc.sseClients.size
      })
    }

    if (pathname.startsWith('/blob/')) {
      const blobId = decodeURIComponent(pathname.slice('/blob/'.length))
      if (method === 'PUT') {
        const raw = await readBody(req)
        const pending = pendingUploads.get(blobId)
        if (!pending)
          return sendError(res, 404, 'UPLOAD_SESSION_NOT_FOUND', 'Upload session not found')
        pending.bytes = raw
        res.writeHead(200)
        res.end()
        return
      }
      if (method === 'GET') {
        for (const a of accounts) {
          const buf = a.blobs.get(blobId)
          if (buf) {
            res.writeHead(200, {
              'Content-Type': 'application/octet-stream',
              'Content-Length': buf.byteLength
            })
            res.end(buf)
            return
          }
        }
        return sendError(res, 404, 'BLOB_NOT_FOUND', 'Blob not found')
      }
    }

    if (pathname === '/v1/sync/events' && method === 'GET') {
      const acc = authAccount(req)
      requestLog.push({ ts: new Date().toISOString(), method, pathname, user: acc?.email || null })
      if (!acc) return sendError(res, 401, 'AUTH_UNAUTHORIZED', 'Unauthorized')
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      })
      acc.sseClients.add(res)
      res.write(
        `event: sync-connected\ndata: ${JSON.stringify({ headRevision: acc.headRevision })}\n\n`
      )
      const iv = setInterval(() => {
        try {
          res.write(': ping\n\n')
        } catch {
          clearInterval(iv)
          acc.sseClients.delete(res)
        }
      }, 15_000)
      req.on('close', () => {
        clearInterval(iv)
        acc.sseClients.delete(res)
      })
      return
    }

    const bodyBuf = method !== 'GET' && method !== 'HEAD' ? await readBody(req) : Buffer.alloc(0)
    const body = bodyBuf.byteLength > 0 ? JSON.parse(bodyBuf.toString('utf8')) : {}
    const acc = authAccount(req)
    requestLog.push({
      ts: new Date().toISOString(),
      method,
      pathname,
      user: acc?.email || body?.email || null
    })

    if (pathname === '/v1/legal/agreement' && method === 'GET') {
      return sendJson(res, 200, {
        version: '2026-12-01',
        updatedAt: '2026-12-01T00:00:00.000Z',
        title: 'Mock Agreement',
        markdown: '# Mock'
      })
    }
    if (pathname === '/v1/billing/plans' && method === 'GET')
      return sendJson(res, 200, { plans: [] })

    if (pathname === '/v1/auth/login-password' && method === 'POST') {
      const email = String(body.email || '')
        .trim()
        .toLowerCase()
      const password = String(body.password || '')
      const found = byEmail.get(email)
      if (!found || password !== LOGIN_PASSWORD) {
        return sendError(res, 401, 'AUTH_INVALID_CREDENTIALS', '邮箱或密码错误')
      }
      const accessToken = makeJwt(found.id)
      const refreshToken = `rt_${found.id}_${crypto.randomBytes(8).toString('hex')}`
      byToken.set(accessToken, found)
      byToken.set(refreshToken, found)
      return sendJson(res, 200, {
        accessToken,
        refreshToken,
        expiresInSeconds: 86400,
        user: buildUserDto(found)
      })
    }

    if (pathname === '/v1/auth/refresh' && method === 'POST') {
      const found = byToken.get(String(body.refreshToken || ''))
      if (!found) return sendError(res, 401, 'AUTH_UNAUTHORIZED', 'Invalid refresh token')
      const accessToken = makeJwt(found.id)
      const refreshToken = `rt_${found.id}_${crypto.randomBytes(8).toString('hex')}`
      byToken.set(accessToken, found)
      byToken.set(refreshToken, found)
      return sendJson(res, 200, { accessToken, refreshToken, expiresInSeconds: 86400 })
    }

    if (pathname === '/v1/auth/logout' && method === 'POST')
      return sendJson(res, 200, { loggedOut: true })

    if (!acc) return sendError(res, 401, 'AUTH_UNAUTHORIZED', 'Unauthorized')

    if (pathname === '/v1/account/me' && method === 'GET') {
      return sendJson(res, 200, {
        user: buildUserDto(acc),
        subscription: buildSubscriptionDto(acc),
        activeDeviceCount: 1
      })
    }
    if (pathname === '/v1/account/devices' && method === 'GET')
      return sendJson(res, 200, { devices: [] })
    if (pathname === '/v1/billing/orders' && method === 'GET')
      return sendJson(res, 200, { orders: [] })
    if (pathname === '/v1/account/e2ee-key' && method === 'GET')
      return sendJson(res, 200, { envelope: acc.envelope })
    if (pathname === '/v1/account/e2ee-key' && method === 'PUT') {
      acc.envelope = {
        ...body,
        keyVersion: (acc.envelope?.keyVersion || 0) + 1,
        updatedAt: new Date().toISOString()
      }
      return sendJson(res, 200, { envelope: acc.envelope })
    }

    if (pathname === '/v1/sync/head' && method === 'GET') {
      const sub = buildSubscriptionDto(acc)
      return sendJson(res, 200, {
        headRevision: acc.headRevision,
        storageUsedBytes: sub.storageUsedBytes,
        storageQuotaBytes: sub.storageQuotaBytes,
        historyUsedBytes: sub.historyUsedBytes,
        historyQuotaBytes: sub.historyQuotaBytes,
        historyMaxVersions: 10,
        subscriptionStatus: 'active'
      })
    }

    if (pathname === '/v1/sync/files' && method === 'GET') {
      const sinceParam = url.searchParams.get('sinceRevision')
      const sinceRev = sinceParam !== null ? Number(sinceParam) : undefined
      const prefix = url.searchParams.get('prefix') || ''
      const list = []
      for (const item of acc.files.values()) {
        if (prefix && !item.filePath.startsWith(prefix)) continue
        if (
          sinceRev !== undefined &&
          Number.isFinite(sinceRev) &&
          item.changedAtHeadRevision <= sinceRev
        )
          continue
        const { blobId: _b, modifiedByDevice: _d, ...dto } = item
        list.push(dto)
      }
      return sendJson(res, 200, {
        headRevision: acc.headRevision,
        files: list,
        hasMore: false,
        nextCursor: null
      })
    }

    if (pathname === '/v1/sync/versions' && method === 'GET') {
      const filePath = String(url.searchParams.get('filePath') || '').replace(/\\/g, '/')
      const archived = (acc.versionsByPath.get(filePath) || []).map(({ blobId: _b, ...dto }) => dto)
      const cur = acc.files.get(filePath)
      const versions = []
      if (cur && !cur.isDeleted) {
        versions.push({
          versionId: `ver_latest_${cur.blobId}`,
          revision: cur.revision,
          sizeBytes: cur.size,
          contentSha256: cur.contentSha256,
          encryptionIvHex: cur.encryptionIvHex,
          clientContentHash: cur.clientContentHash,
          clientMtimeMs: cur.clientMtimeMs,
          modifiedByDevice: cur.modifiedByDevice || 'mobile-dev',
          isLatestGuaranteed: true,
          expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
          createdAt: cur.lastModified
        })
      }
      versions.push(...archived)
      return sendJson(res, 200, { filePath, versions })
    }

    if (pathname === '/v1/sync/versions/download-url' && method === 'POST') {
      const versionId = String(body.versionId || '').trim()
      for (const [fp, list] of acc.versionsByPath.entries()) {
        const hit = list.find((v) => v.versionId === versionId)
        if (hit) {
          return sendJson(res, 200, {
            filePath: fp,
            downloadUrl: `${BASE_URL}/blob/${encodeURIComponent(hit.blobId)}`,
            sizeBytes: hit.sizeBytes,
            contentSha256: hit.contentSha256,
            revision: hit.revision,
            encryptionIvHex: hit.encryptionIvHex,
            expiresAt: new Date(Date.now() + 300_000).toISOString()
          })
        }
      }
      for (const cur of acc.files.values()) {
        if (`ver_latest_${cur.blobId}` === versionId) {
          return sendJson(res, 200, {
            filePath: cur.filePath,
            downloadUrl: `${BASE_URL}/blob/${encodeURIComponent(cur.blobId)}`,
            sizeBytes: cur.size,
            contentSha256: cur.contentSha256,
            revision: cur.revision,
            encryptionIvHex: cur.encryptionIvHex,
            expiresAt: new Date(Date.now() + 300_000).toISOString()
          })
        }
      }
      return sendError(res, 404, 'VERSION_NOT_FOUND', `Version not found: ${versionId}`)
    }

    if (pathname === '/v1/sync/download-url' && method === 'POST') {
      const filePath = String(body.filePath || '').replace(/\\/g, '/')
      const item = acc.files.get(filePath)
      if (!item || item.isDeleted)
        return sendError(res, 404, 'SYNC_FILE_NOT_FOUND', `File not found: ${filePath}`)
      acc.downloads.push({ ts: new Date().toISOString(), filePath })
      return sendJson(res, 200, {
        filePath: item.filePath,
        downloadUrl: `${BASE_URL}/blob/${encodeURIComponent(item.blobId)}`,
        sizeBytes: item.size,
        contentSha256: item.contentSha256,
        revision: item.revision,
        encryptionIvHex: item.encryptionIvHex,
        expiresAt: new Date(Date.now() + 300_000).toISOString()
      })
    }

    if (pathname === '/v1/sync/upload-prepare' && method === 'POST') {
      const filePath = String(body.filePath || '').replace(/\\/g, '/')
      const existing = acc.files.get(filePath)
      const currentRev = existing && !existing.isDeleted ? existing.revision : 0
      if (typeof body.expectedRevision === 'number' && body.expectedRevision !== currentRev) {
        return sendError(res, 409, 'SYNC_REVISION_CONFLICT', `Revision conflict for ${filePath}`)
      }
      const uploadSessionId = `up_${crypto.randomBytes(8).toString('hex')}`
      const blobId = `${acc.id}_${uploadSessionId}`
      pendingUploads.set(blobId, {
        uploadSessionId,
        blobId,
        acc,
        meta: body,
        filePath,
        bytes: null
      })
      return sendJson(res, 200, {
        uploadSessionId,
        uploadUrl: `${BASE_URL}/blob/${encodeURIComponent(blobId)}`,
        requiredHeaders: { 'Content-Type': 'application/octet-stream' }
      })
    }

    if (pathname === '/v1/sync/upload-complete' && method === 'POST') {
      const sessionId = String(body.uploadSessionId || '')
      let found = null
      for (const v of pendingUploads.values()) {
        if (v.uploadSessionId === sessionId) {
          found = v
          break
        }
      }
      if (!found || !found.bytes)
        return sendError(res, 404, 'UPLOAD_SESSION_NOT_FOUND', 'Missing upload')
      pendingUploads.delete(found.blobId)
      const prev = found.acc.files.get(found.filePath)
      if (prev && !prev.isDeleted) {
        const list = found.acc.versionsByPath.get(found.filePath) || []
        list.unshift({
          versionId: `ver_${found.acc.id}_${prev.revision}_${crypto.randomBytes(4).toString('hex')}`,
          revision: prev.revision,
          sizeBytes: prev.size,
          contentSha256: prev.contentSha256,
          encryptionIvHex: prev.encryptionIvHex,
          clientContentHash: prev.clientContentHash,
          clientMtimeMs: prev.clientMtimeMs,
          modifiedByDevice: prev.modifiedByDevice || 'mobile-dev',
          isLatestGuaranteed: false,
          expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
          createdAt: prev.lastModified,
          blobId: prev.blobId
        })
        found.acc.versionsByPath.set(found.filePath, list)
      }
      const nextRev = (prev && !prev.isDeleted ? prev.revision : 0) + 1
      found.acc.headRevision += 1
      found.acc.blobs.set(found.blobId, found.bytes)
      found.acc.files.set(found.filePath, {
        filename: found.filePath,
        filePath: found.filePath,
        size: found.bytes.byteLength,
        contentSha256: found.meta.contentSha256,
        revision: nextRev,
        changedAtHeadRevision: found.acc.headRevision,
        encryptionIvHex: found.meta.encryptionIvHex,
        clientContentHash: found.meta.clientContentHash || null,
        clientMtimeMs: found.meta.clientMtimeMs || Date.now(),
        isDeleted: false,
        hasArchivedVersions: (found.acc.versionsByPath.get(found.filePath)?.length || 0) > 0,
        lastModified: new Date().toISOString(),
        modifiedByDevice: 'mobile-dev',
        blobId: found.blobId
      })
      found.acc.uploads.push({
        ts: new Date().toISOString(),
        filePath: found.filePath,
        revision: nextRev
      })
      return sendJson(res, 200, { revision: nextRev, headRevision: found.acc.headRevision })
    }

    if (pathname === '/v1/sync/delete' && method === 'POST') {
      const filePath = String(body.filePath || '').replace(/\\/g, '/')
      const item = acc.files.get(filePath)
      if (!item || item.isDeleted)
        return sendError(res, 404, 'SYNC_FILE_NOT_FOUND', 'Already absent')
      acc.headRevision += 1
      item.isDeleted = true
      item.changedAtHeadRevision = acc.headRevision
      item.lastModified = new Date().toISOString()
      acc.deletes.push({ ts: new Date().toISOString(), filePath })
      return sendJson(res, 200, { deleted: true, headRevision: acc.headRevision })
    }

    if (pathname === '/v1/sync/rename' && method === 'POST') {
      const oldPath = String(body.oldFilePath || '').replace(/\\/g, '/')
      const newPath = String(body.newFilePath || '').replace(/\\/g, '/')
      const item = acc.files.get(oldPath)
      if (!item || item.isDeleted) return sendError(res, 404, 'SYNC_FILE_NOT_FOUND', 'Not found')
      acc.headRevision += 1
      item.isDeleted = true
      item.changedAtHeadRevision = acc.headRevision
      acc.files.set(newPath, {
        ...item,
        filename: newPath,
        filePath: newPath,
        revision: 1,
        isDeleted: false,
        changedAtHeadRevision: acc.headRevision,
        lastModified: new Date().toISOString()
      })
      return sendJson(res, 200, { revision: 1, headRevision: acc.headRevision })
    }

    return sendError(res, 404, 'NOT_FOUND', `Unhandled mock route: ${method} ${pathname}`)
  } catch (err) {
    console.error('[mock-cloud] error:', err)
    return sendError(res, 500, 'INTERNAL_ERROR', err?.message || String(err))
  }
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[mock-baishou-cloud-v2] listening on ${BASE_URL}`)
})
