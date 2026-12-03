import * as os from 'os'
import * as path from 'path'
import * as fs from 'fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const sentMessages: Array<{ channel: string; payload: unknown }> = []
  return {
    sentMessages,
    syncRoot: ''
  }
})

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
    getVersion: () => '1.0.0'
  },
  safeStorage: {
    isEncryptionAvailable: () => false
  },
  BrowserWindow: {
    getAllWindows: () => [
      {
        isDestroyed: () => false,
        webContents: {
          isDestroyed: () => false,
          send: (channel: string, payload: unknown) => {
            mocks.sentMessages.push({ channel, payload })
          }
        }
      }
    ]
  }
}))

vi.mock('../../ipc/vault.ipc', () => ({
  pathService: {
    getRootDirectory: async () => mocks.syncRoot
  }
}))

import { baishouCloudSessionStore } from '../baishou-cloud-session.store'
import {
  DesktopBaiShouCloudRealtimeService,
  readDesktopLocalKnownHeadRevision
} from '../baishou-cloud-realtime.service'

describe('DesktopBaiShouCloudRealtimeService', () => {
  let tmpDir: string

  beforeEach(() => {
    mocks.sentMessages.length = 0
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baishou-realtime-test-'))
    mocks.syncRoot = tmpDir
    fs.mkdirSync(path.join(tmpDir, '.baishou'), { recursive: true })
    fs.writeFileSync(
      path.join(tmpDir, '.baishou', 'last-remote-manifest.json'),
      JSON.stringify({ headRevision: 10 }),
      'utf8'
    )

    baishouCloudSessionStore.setCustomStoreFilePathForTesting(
      path.join(tmpDir, 'cloud-session.json')
    )
    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://api.example.com',
      accessToken: 'desktop-token-1',
      refreshToken: 'desktop-refresh-1',
      user: {
        id: 'user-desktop-1',
        email: 'user@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: true,
        createdAt: '2026-11-01T00:00:00.000Z'
      }
    })
    baishouCloudSessionStore.setDekHex('b'.repeat(64))
    baishouCloudSessionStore.setSubscriptionStatus('active')
  })

  afterEach(() => {
    baishouCloudSessionStore.setCustomStoreFilePathForTesting(null)
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('reads local headRevision and broadcasts SSE sync-head events using Authorization header', async () => {
    expect(await readDesktopLocalKnownHeadRevision()).toBe(10)

    const encoder = new TextEncoder()
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null
    const receivedCalls: Array<{ url: string; headers: HeadersInit | undefined }> = []

    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      receivedCalls.push({ url: String(input), headers: init?.headers })
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller
          controller.enqueue(
            encoder.encode(
              'event: sync-connected\ndata: {"headRevision":10,"subscriptionStatus":"active"}\n\n'
            )
          )
        }
      })
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
      })
    }) as unknown as typeof fetch

    const service = new DesktopBaiShouCloudRealtimeService(fetchImpl)
    service.setForegroundActive(true)

    await vi.waitFor(() => {
      expect(mocks.sentMessages.some((m) => m.channel === 'baishouCloud:realtime-head')).toBe(true)
    })

    expect(receivedCalls[0]?.url).toBe('https://api.example.com/v1/sync/events')
    expect(receivedCalls[0]?.url).not.toContain('token')
    expect((receivedCalls[0]?.headers as Record<string, string>).Authorization).toBe(
      'Bearer desktop-token-1'
    )

    streamController!.enqueue(
      encoder.encode(
        'event: sync-head\ndata: {"headRevision":11,"sourceDeviceId":"dev-mobile"}\n\n'
      )
    )

    await vi.waitFor(() => {
      const realtimeEvents = mocks.sentMessages.filter(
        (m) => m.channel === 'baishouCloud:realtime-head'
      )
      expect(realtimeEvents).toHaveLength(2)
      expect(realtimeEvents[1]?.payload).toMatchObject({
        type: 'head',
        headRevision: 11,
        sourceDeviceId: 'dev-mobile',
        hasRemoteChanges: true
      })
    })

    service.stop()
  })

  it('stops reconnecting cleanly when backend returns 403 or 404', async () => {
    const fetchImpl = vi.fn(
      async () => new Response('not found', { status: 404 })
    ) as unknown as typeof fetch
    const service = new DesktopBaiShouCloudRealtimeService(fetchImpl)
    service.setForegroundActive(true)

    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1))
    service.stop()
  })

  it('silently refreshes access token on 401 AUTH_TOKEN_EXPIRED instead of revoking session', async () => {
    let callCount = 0
    const refreshSpy = vi
      .spyOn(baishouCloudSessionStore, 'refreshAccessTokenViaServer')
      .mockImplementation(async () => {
        baishouCloudSessionStore.updateTokens('refreshed-access-token', 'refreshed-refresh-token')
        return 'refreshed-access-token'
      })

    const fetchImpl = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      callCount += 1
      const headers = (init?.headers ?? {}) as Record<string, string>
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: { code: 'AUTH_TOKEN_EXPIRED', message: '登录令牌已过期或无效，请刷新令牌' }
          }),
          { status: 401, headers: { 'content-type': 'application/json' } }
        )
      }
      expect(headers.Authorization).toBe('Bearer refreshed-access-token')
      const encoder = new TextEncoder()
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'event: sync-connected\ndata: {"headRevision":12,"subscriptionStatus":"active"}\n\n'
            )
          )
        }
      })
      return new Response(stream, { status: 200 })
    }) as unknown as typeof fetch

    const service = new DesktopBaiShouCloudRealtimeService(fetchImpl)
    service.setForegroundActive(true)

    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2))
    expect(refreshSpy).toHaveBeenCalledTimes(1)
    expect(mocks.sentMessages.some((m) => m.channel === 'baishouCloud:auth-revoked')).toBe(false)
    expect(baishouCloudSessionStore.getSessionState().loggedIn).toBe(true)

    service.stop()
    refreshSpy.mockRestore()
  })

  it('revokes session immediately on terminal 401 DEVICE_REVOKED', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: false,
            error: { code: 'DEVICE_REVOKED', message: '设备已解绑' }
          }),
          { status: 401, headers: { 'content-type': 'application/json' } }
        )
    ) as unknown as typeof fetch

    const service = new DesktopBaiShouCloudRealtimeService(fetchImpl)
    service.setForegroundActive(true)

    await vi.waitFor(() =>
      expect(mocks.sentMessages.some((m) => m.channel === 'baishouCloud:auth-revoked')).toBe(true)
    )
    expect(baishouCloudSessionStore.getSessionState().loggedIn).toBe(false)
    service.stop()
  })

  it('retries every 5 seconds up to 3 attempts on unreachable server, marks disconnected, and recovers on forceRetry', async () => {
    vi.useFakeTimers()
    try {
      let serverOnline = false
      const fetchImpl = vi.fn(async () => {
        if (!serverOnline) {
          throw new TypeError('fetch failed')
        }
        const encoder = new TextEncoder()
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                'event: sync-connected\ndata: {"headRevision":10,"subscriptionStatus":"active"}\n\n'
              )
            )
          }
        })
        return new Response(body, { status: 200 })
      }) as unknown as typeof fetch

      const service = new DesktopBaiShouCloudRealtimeService(fetchImpl)
      service.setForegroundActive(true)

      // 第 1 次尝试（t = 0s）失败
      await vi.advanceTimersByTimeAsync(0)
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(service.getConnectionStatus()).toBe('connecting')

      // 4.9s 时尚未发起第 2 次
      await vi.advanceTimersByTimeAsync(4_900)
      expect(fetchImpl).toHaveBeenCalledTimes(1)

      // t = 5s：第 2 次尝试失败
      await vi.advanceTimersByTimeAsync(100)
      expect(fetchImpl).toHaveBeenCalledTimes(2)
      expect(service.getConnectionStatus()).toBe('connecting')

      // t = 10s：第 3 次尝试失败 -> 达到 3 次上限，状态切换为 disconnected 且停止自动重试
      await vi.advanceTimersByTimeAsync(5_000)
      expect(fetchImpl).toHaveBeenCalledTimes(3)
      expect(service.getConnectionStatus()).toBe('disconnected')
      expect(
        mocks.sentMessages.some(
          (m) =>
            m.channel === 'baishouCloud:realtime-status' &&
            (m.payload as { status: string }).status === 'disconnected'
        )
      ).toBe(true)

      // 再过 60 秒或普通窗口 focus（无 forceRetry）均不再盲目发第 4 次请求
      await vi.advanceTimersByTimeAsync(60_000)
      service.setForegroundActive(true)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(fetchImpl).toHaveBeenCalledTimes(3)
      expect(service.getConnectionStatus()).toBe('disconnected')

      // 服务器恢复后，用户点击顶栏红色小云朵触发 forceRetry -> 立即重连成功并恢复 connected
      serverOnline = true
      service.setForegroundActive(true, { forceRetry: true })
      await vi.advanceTimersByTimeAsync(0)
      expect(fetchImpl).toHaveBeenCalledTimes(4)
      expect(service.getConnectionStatus()).toBe('connected')
      expect(
        mocks.sentMessages.some(
          (m) =>
            m.channel === 'baishouCloud:realtime-status' &&
            (m.payload as { status: string }).status === 'connected'
        )
      ).toBe(true)

      service.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('tracks monotonic observed remote headRevision across burst SSE frames and recovers from idle on notifyServerReachable', async () => {
    const encoder = new TextEncoder()
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null
    const fetchImpl = vi.fn(async () => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller
          controller.enqueue(
            encoder.encode(
              'event: sync-connected\ndata: {"headRevision":10,"subscriptionStatus":"active"}\n\n'
            )
          )
        }
      })
      return new Response(body, { status: 200 })
    }) as unknown as typeof fetch

    // 模拟启动时订阅状态尚为 inactive，SSE 停在 idle
    baishouCloudSessionStore.setSubscriptionStatus('inactive')
    const service = new DesktopBaiShouCloudRealtimeService(fetchImpl)
    service.setForegroundActive(true)
    await vi.waitFor(() => expect(service.getConnectionStatus()).toBe('idle'))
    expect(fetchImpl).toHaveBeenCalledTimes(0)

    // 账户概览刷新后订阅转为 active 并通知可达 -> 即使此前处于 idle 也应立即拉起 SSE
    baishouCloudSessionStore.setSubscriptionStatus('active')
    service.notifyServerReachable()
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(service.getConnectionStatus()).toBe('connected'))

    // 模拟移动端连续上传 img1(11) -> img2(12) -> diary.md(13) 的突发性 SSE 帧
    streamController!.enqueue(
      encoder.encode(
        'event: sync-head\ndata: {"headRevision":11,"sourceDeviceId":"dev-mobile"}\n\n' +
          'event: sync-head\ndata: {"headRevision":12,"sourceDeviceId":"dev-mobile"}\n\n' +
          'event: sync-head\ndata: {"headRevision":13,"sourceDeviceId":"dev-mobile"}\n\n'
      )
    )

    await vi.waitFor(() => expect(service.getLatestObservedRemoteHeadRevision()).toBe(13))
    // 若桌面首轮只同步到 head=11，应立即识别远端已推进到 13
    expect(service.getPendingRemoteHeadRevision(11)).toBe(13)
    expect(service.getPendingRemoteHeadRevision(13)).toBeNull()

    await vi.waitFor(() => {
      const headPayloads = mocks.sentMessages
        .filter((m) => m.channel === 'baishouCloud:realtime-head')
        .map((m) => (m.payload as { headRevision: number }).headRevision)
      expect(headPayloads).toEqual([10, 11, 12, 13])
    })

    service.stop()
    expect(service.getLatestObservedRemoteHeadRevision()).toBeNull()
  })
})
