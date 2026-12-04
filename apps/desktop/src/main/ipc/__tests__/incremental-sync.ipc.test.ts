import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { S3SyncConfig } from '@baishou/shared'

const registeredHandlers = vi.hoisted(() => new Map<string, (...args: any[]) => unknown>())
const realtimeStopMock = vi.hoisted(() => vi.fn())
const realtimeNotifyServerReachableMock = vi.hoisted(() => vi.fn())
const updateConfigMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const createSyncServiceMock = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ updateConfig: updateConfigMock })
)

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: any[]) => unknown) => {
      registeredHandlers.set(channel, handler)
    })
  }
}))

vi.mock('../../services/baishou-cloud-realtime.service', () => ({
  baishouCloudRealtimeService: {
    stop: realtimeStopMock,
    notifyServerReachable: realtimeNotifyServerReachableMock
  }
}))

vi.mock('../../services/baishou-cloud-session.store', () => ({
  baishouCloudSessionStore: {
    getSessionState: vi.fn(() => ({
      loggedIn: true,
      apiBaseUrl: 'https://api.example.com'
    })),
    setApiBaseUrl: vi.fn((url: string) => url),
    isSyncReady: vi.fn(() => true),
    createIncrementalSyncClient: vi.fn()
  }
}))

vi.mock('../vault.ipc', () => ({
  pathService: {
    getRootDirectory: vi.fn().mockResolvedValue('/mock-vault-root')
  }
}))

vi.mock('../baishou-cloud.ipc', () => ({
  registerBaiShouCloudIPC: vi.fn()
}))

vi.mock('../incremental-sync-plan.ipc', () => ({
  afterIncrementalSync: vi.fn(),
  flushPendingAgentSessionsBeforeSync: vi.fn(),
  reconcileAgentAvatarsBeforeScan: vi.fn(),
  registerIncrementalSyncPlanIPC: vi.fn()
}))

vi.mock('../incremental-sync-service.factory', () => ({
  createSyncService: createSyncServiceMock,
  ensureSyncServicesInitialized: vi.fn(),
  getDefaultSyncConfig: vi.fn(
    (): S3SyncConfig => ({
      target: 's3',
      enabled: false,
      endpoint: '',
      region: 'auto',
      bucket: '',
      accessKey: '',
      secretKey: '',
      path: '/baishou-sync/'
    })
  ),
  getOrchestrator: vi.fn(),
  getSyncService: vi.fn(),
  peekSyncService: vi.fn(),
  resetSyncService: vi.fn()
}))

import { registerIncrementalSyncIPC } from '../incremental-sync.ipc'

describe('incrementalSync:updateConfig SSE lifecycle hardening', () => {
  beforeEach(() => {
    registeredHandlers.clear()
    vi.clearAllMocks()
    registerIncrementalSyncIPC()
  })

  it('stops official-cloud SSE immediately when switching to self-hosted S3 or WebDAV', async () => {
    const handler = registeredHandlers.get('incrementalSync:updateConfig')
    expect(handler).toBeTypeOf('function')

    await handler!({}, { target: 's3', enabled: true, endpoint: 'https://s3.example.com' })
    expect(updateConfigMock).toHaveBeenCalledTimes(1)
    expect(realtimeStopMock).toHaveBeenCalledTimes(1)

    await handler!({}, { target: 'webdav', enabled: true, webdavUrl: 'https://dav.example.com' })
    expect(updateConfigMock).toHaveBeenCalledTimes(2)
    expect(realtimeStopMock).toHaveBeenCalledTimes(2)
  })

  it('stops official-cloud SSE immediately when disabling baishou-cloud, but keeps it alive when enabling baishou-cloud', async () => {
    const handler = registeredHandlers.get('incrementalSync:updateConfig')
    expect(handler).toBeTypeOf('function')

    await handler!({}, { target: 'baishou-cloud', enabled: false })
    expect(realtimeStopMock).toHaveBeenCalledTimes(1)
    expect(realtimeNotifyServerReachableMock).not.toHaveBeenCalled()

    await handler!({}, { target: 'baishou-cloud', enabled: true })
    expect(realtimeStopMock).toHaveBeenCalledTimes(1)
    expect(realtimeNotifyServerReachableMock).toHaveBeenCalledTimes(1)
  })
})
