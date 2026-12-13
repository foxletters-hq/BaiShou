import { readFileSync } from 'fs'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  Platform: { OS: 'android' }
}))

vi.mock('@react-native-async-storage/async-storage', () => {
  const mem = new Map<string, string>()
  return {
    default: {
      getItem: vi.fn(async (k: string) => mem.get(k) ?? null),
      setItem: vi.fn(async (k: string, v: string) => {
        mem.set(k, v)
      }),
      removeItem: vi.fn(async (k: string) => {
        mem.delete(k)
      })
    }
  }
})

import {
  MobileBaiShouCloudRealtimeClient,
  checkMobileOfficialCloudRemoteHead,
  type MobileRealtimeHeadEvent,
  type MobileSseXhrLike
} from '../mobile-baishou-cloud-realtime.service'
import { mobileBaiShouCloudSessionStore } from '../mobile-baishou-cloud-session.store'

class FakeSseXhr implements MobileSseXhrLike {
  readyState = 0
  status = 0
  responseText = ''
  onprogress: (() => void) | null = null
  onreadystatechange: (() => void) | null = null
  onerror: (() => void) | null = null
  onload: (() => void) | null = null
  openedMethod = ''
  openedUrl = ''
  headers: Record<string, string> = {}
  aborted = false
  sent = false

  open(method: string, url: string): void {
    this.openedMethod = method
    this.openedUrl = url
    this.readyState = 1
  }

  setRequestHeader(name: string, value: string): void {
    this.headers[name] = value
  }

  send(): void {
    this.sent = true
  }

  abort(): void {
    this.aborted = true
  }

  emitChunk(chunk: string, status = 200): void {
    this.status = status
    this.readyState = 3
    this.responseText += chunk
    this.onprogress?.()
  }

  emitDone(status: number, body = ''): void {
    this.status = status
    this.responseText = body
    this.readyState = 4
    this.onreadystatechange?.()
  }

  emitNetworkError(): void {
    // 模拟 React Native Android XMLHttpRequest 连接失败：同时触发 readyState=4(status=0) 与 onerror
    this.status = 0
    this.readyState = 4
    this.onreadystatechange?.()
    this.onerror?.()
  }
}

describe('MobileBaiShouCloudRealtimeClient & remote head preflight', () => {
  const createdXhrs: FakeSseXhr[] = []

  beforeEach(async () => {
    createdXhrs.length = 0
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://api.example.com',
      accessToken: 'token-initial',
      refreshToken: 'refresh-initial',
      user: {
        id: 'user-mobile-1',
        email: 'user@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: true,
        createdAt: '2026-11-01T00:00:00.000Z'
      }
    })
    await mobileBaiShouCloudSessionStore.setDekHex('a'.repeat(64))
    await mobileBaiShouCloudSessionStore.setSubscriptionStatus('active')
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('streams sync-connected and sync-head via Bearer header and aborts immediately on background', async () => {
    const client = new MobileBaiShouCloudRealtimeClient(() => {
      const xhr = new FakeSseXhr()
      createdXhrs.push(xhr)
      return xhr
    })
    const events: MobileRealtimeHeadEvent[] = []
    const unsub = client.subscribe((ev) => events.push(ev))

    client.setForegroundActive(true)
    await vi.waitFor(() => {
      expect(createdXhrs).toHaveLength(1)
    })

    const xhr = createdXhrs[0]!
    expect(xhr.openedMethod).toBe('GET')
    expect(xhr.openedUrl).toBe('https://api.example.com/v1/sync/events')
    expect(xhr.openedUrl).not.toContain('token')
    expect(xhr.headers.Authorization).toBe('Bearer token-initial')
    expect(xhr.headers['X-Device-Id']).toBeTruthy()

    xhr.emitChunk(
      'event: sync-connected\ndata: {"headRevision":18,"subscriptionStatus":"active"}\n\n'
    )
    xhr.emitChunk('event: sync-head\ndata: {"headRevision":19,"sourceDeviceId":"dev-desktop"}\n\n')

    expect(events).toEqual([
      { type: 'connected', headRevision: 18, subscriptionStatus: 'active' },
      { type: 'head', headRevision: 19, sourceDeviceId: 'dev-desktop' }
    ])

    client.setForegroundActive(false)
    expect(xhr.aborted).toBe(true)
    unsub()
  })

  it('stops reconnecting cleanly on 403/404 and checks remote headRevision without full scan', async () => {
    const client = new MobileBaiShouCloudRealtimeClient(() => {
      const xhr = new FakeSseXhr()
      createdXhrs.push(xhr)
      return xhr
    })

    client.setForegroundActive(true)
    await vi.waitFor(() => expect(createdXhrs).toHaveLength(1))
    createdXhrs[0]!.emitDone(404)
    expect(createdXhrs).toHaveLength(1)
    client.stop()

    const mockApiClient = {
      getSyncHead: vi.fn().mockResolvedValue({
        headRevision: 25,
        storageUsedBytes: 100,
        storageQuotaBytes: 1000,
        historyUsedBytes: 0,
        historyQuotaBytes: 1000,
        subscriptionStatus: 'active'
      })
    }
    vi.spyOn(mobileBaiShouCloudSessionStore, 'createApiClient').mockReturnValue(
      mockApiClient as never
    )

    const result = await checkMobileOfficialCloudRemoteHead({
      pathService: { getRootDirectory: async () => '/sandbox/root' } as never,
      fileSystem: {
        exists: async () => true,
        readFile: async () => JSON.stringify({ headRevision: 24 })
      } as never
    })
    expect(result).toEqual({
      headRevision: 25,
      localHeadRevision: 24,
      hasRemoteChanges: true,
      subscriptionStatus: 'active'
    })

    const diaryScreenSrc = readFileSync(
      join(__dirname, '../../screens/DiaryScreen/DiaryScreen.tsx'),
      'utf8'
    )
    expect(diaryScreenSrc).toContain('isSyncing={isSyncing || isPlanning || isAutoSyncing}')
  })

  it('silently refreshes token on 401 AUTH_TOKEN_EXPIRED and rotates XHR when responseText exceeds threshold', async () => {
    const refreshSpy = vi
      .spyOn(mobileBaiShouCloudSessionStore, 'refreshAccessTokenViaServer')
      .mockImplementation(async () => {
        await mobileBaiShouCloudSessionStore.saveAuthSession({
          apiBaseUrl: 'https://api.example.com',
          accessToken: 'token-refreshed',
          refreshToken: 'refresh-2',
          user: {
            id: 'user-mobile-1',
            email: 'user@example.com',
            nickname: 'Alice',
            avatarUrl: null,
            hasE2eeMasterKey: true,
            createdAt: '2026-11-01T00:00:00.000Z'
          }
        })
        return 'token-refreshed'
      })

    const client = new MobileBaiShouCloudRealtimeClient(() => {
      const xhr = new FakeSseXhr()
      createdXhrs.push(xhr)
      return xhr
    })

    client.setForegroundActive(true)
    await vi.waitFor(() => expect(createdXhrs[0]?.sent).toBe(true))

    createdXhrs[0]!.emitDone(
      401,
      JSON.stringify({
        ok: false,
        error: { code: 'AUTH_TOKEN_EXPIRED', message: '登录令牌已过期或无效，请刷新令牌' }
      })
    )

    await vi.waitFor(() => expect(createdXhrs[1]?.sent).toBe(true))
    expect(refreshSpy).toHaveBeenCalledTimes(1)
    expect(createdXhrs[1]!.headers.Authorization).toBe('Bearer token-refreshed')
    expect((await mobileBaiShouCloudSessionStore.getSessionState()).loggedIn).toBe(true)

    // 模拟长期前台连接累积超过 256KB keepalive 文本：主动无感轮换到新 XHR 释放旧缓冲
    const largeKeepalive = `: ${'k'.repeat(260 * 1024)}\n\n`
    createdXhrs[1]!.emitChunk(largeKeepalive, 200)
    await vi.waitFor(() => expect(createdXhrs[2]?.sent).toBe(true))
    expect(createdXhrs[1]!.aborted).toBe(true)

    client.stop()
    refreshSpy.mockRestore()
  })

  it('retries every 5 seconds up to 3 attempts on SSE stream error, stops reconnecting and marks disconnected, then recovers on retryConnection', async () => {
    vi.useFakeTimers()
    try {
      const statuses: string[] = []
      const client = new MobileBaiShouCloudRealtimeClient(() => {
        const xhr = new FakeSseXhr()
        createdXhrs.push(xhr)
        return xhr
      })
      const unsubStatus = client.subscribeStatus((st) => statuses.push(st))

      client.setForegroundActive(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(createdXhrs).toHaveLength(1)
      expect(client.getConnectionStatus()).toBe('connecting')

      // 第 1 次失败（模拟 RN 同时触发 readyState=4 + onerror，仅计 1 次失败）
      createdXhrs[0]!.emitNetworkError()
      expect(client.getConnectionStatus()).toBe('connecting')

      // 4.9s 内不发起第 2 次
      await vi.advanceTimersByTimeAsync(4_900)
      expect(createdXhrs).toHaveLength(1)

      // t = 5s：发起第 2 次并失败
      await vi.advanceTimersByTimeAsync(100)
      expect(createdXhrs).toHaveLength(2)
      createdXhrs[1]!.emitNetworkError()
      expect(client.getConnectionStatus()).toBe('connecting')

      // t = 10s：发起第 3 次并失败 -> 停止自动重试，标记 disconnected（顶栏小云朵变红）
      await vi.advanceTimersByTimeAsync(5_000)
      expect(createdXhrs).toHaveLength(3)
      createdXhrs[2]!.emitNetworkError()
      expect(client.getConnectionStatus()).toBe('disconnected')
      expect(statuses).toContain('disconnected')

      // 前进 60s 以及重复调用无凭据变化的 setForegroundActive(true) 均不再刷第 4 次请求
      await vi.advanceTimersByTimeAsync(60_000)
      client.setForegroundActive(true)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(createdXhrs).toHaveLength(3)

      // 用户点击小云朵触发 retryConnection -> 连上服务器后立即恢复 connected（绿色）
      client.retryConnection()
      await vi.advanceTimersByTimeAsync(0)
      expect(createdXhrs).toHaveLength(4)
      expect(client.getConnectionStatus()).toBe('disconnected')
      createdXhrs[3]!.emitChunk(
        'event: sync-connected\ndata: {"headRevision":20,"subscriptionStatus":"active"}\n\n'
      )
      expect(client.getConnectionStatus()).toBe('connected')

      unsubStatus()
      client.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('tracks observed remote headRevision and recovers from idle when notifyServerReachable fires', async () => {
    const createdXhrs: FakeSseXhr[] = []
    const client = new MobileBaiShouCloudRealtimeClient(() => {
      const xhr = new FakeSseXhr()
      createdXhrs.push(xhr)
      return xhr
    })

    // 先以 inactive 激活，SSE 停在 idle
    await mobileBaiShouCloudSessionStore.setSubscriptionStatus('inactive')
    client.setForegroundActive(true)
    await vi.waitFor(() => expect(client.getConnectionStatus()).toBe('idle'))
    expect(createdXhrs).toHaveLength(0)

    // 订阅刷新为 active 并触发可达通知 -> 从 idle 自动重建 SSE
    await mobileBaiShouCloudSessionStore.setSubscriptionStatus('active')
    client.notifyServerReachable()
    await vi.waitFor(() => expect(createdXhrs).toHaveLength(1))

    createdXhrs[0]!.emitChunk(
      'event: sync-connected\ndata: {"headRevision":20,"subscriptionStatus":"active"}\n\n'
    )
    createdXhrs[0]!.emitChunk(
      'event: sync-head\ndata: {"headRevision":22,"sourceDeviceId":"dev-desktop"}\n\n'
    )
    expect(client.getLatestObservedRemoteHeadRevision()).toBe(22)
    expect(client.getPendingRemoteHeadRevision(20)).toBe(22)
    expect(client.getPendingRemoteHeadRevision(22)).toBeNull()

    client.stop()
    expect(client.getLatestObservedRemoteHeadRevision()).toBeNull()
  })
})
