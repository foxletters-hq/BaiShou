import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getRootIncrementalSyncConfigPath, type S3SyncConfig } from '@baishou/shared'

const { rootState } = vi.hoisted(() => ({
  rootState: { activeRoot: '' }
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => os.tmpdir(),
    getVersion: () => '2.0.0'
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(s, 'utf8'),
    decryptString: (b: Buffer) => b.toString('utf8')
  },
  BrowserWindow: {
    getAllWindows: () => []
  }
}))

vi.mock('../desktop-diagnostic-log.service', () => ({
  appendDiagnosticLog: vi.fn()
}))

vi.mock('../../ipc/vault.ipc', () => ({
  pathService: {
    getRootDirectory: async () => rootState.activeRoot
  }
}))

vi.mock('../desktop-storage-directory.service', () => ({
  changeStorageRootDirectory: vi.fn(async (targetPath: string) => {
    rootState.activeRoot = targetPath
  }),
  pickStorageDirectory: vi.fn(async () => null)
}))

vi.mock('../../ipc/incremental-sync.ipc', () => ({
  resetSyncService: vi.fn()
}))

vi.mock('../../ipc/incremental-sync-service.factory', () => ({
  refreshActiveBaiShouCloudSyncServiceIfNeeded: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../baishou-cloud-realtime.service', () => ({
  baishouCloudRealtimeService: {
    refreshConnection: vi.fn(),
    stop: vi.fn(),
    notifyServerReachable: vi.fn()
  }
}))

import { pickStorageDirectory } from '../desktop-storage-directory.service'
import { baishouCloudSessionStore } from '../baishou-cloud-session.store'
import {
  handleDesktopCloudLogin,
  handleDesktopCloudRegister,
  handleDesktopCloudResetPassword,
  inspectDesktopCloudWorkspaceBinding,
  resolveDesktopCloudWorkspaceSwitch
} from '../../ipc/baishou-cloud-account.helper'

describe('Desktop Official Cloud multi-account switch resilience', () => {
  let tmpDir: string

  beforeEach(async () => {
    vi.clearAllMocks()
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'desktop-cloud-resilience-'))
    baishouCloudSessionStore.setCustomStoreFilePathForTesting(
      path.join(tmpDir, 'baishou-cloud-session.enc.json')
    )
  })

  afterEach(async () => {
    baishouCloudSessionStore.setCustomStoreFilePathForTesting(null)
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  })

  it('clears stale workspacesByUserId pointer on ownership takeover (A->B keep->C->A) and prevents sibling name snowballing (A->B->C->D)', async () => {
    const parentDir = path.join(tmpDir, 'SnowballParent')
    const rootA = path.join(parentDir, 'BaiShouData')
    rootState.activeRoot = rootA
    await fs.promises.mkdir(path.join(rootA, '.baishou'), { recursive: true })

    const userA = {
      id: 'usr_a',
      email: 'alice@example.com',
      nickname: 'Alice',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }
    const userB = {
      id: 'usr_b',
      email: 'bob@example.com',
      nickname: 'Bob',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }
    const userC = {
      id: 'usr_c',
      email: 'charlie@example.com',
      nickname: 'Charlie',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }
    const userD = {
      id: 'usr_d',
      email: 'dave@example.com',
      nickname: 'Dave',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }

    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'tok_a',
      refreshToken: 'ref_a',
      user: userA
    })
    expect(await inspectDesktopCloudWorkspaceBinding()).toBeNull()
    expect(baishouCloudSessionStore.getData().workspacesByUserId[userA.id]?.rootPath).toBe(rootA)

    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'tok_b',
      refreshToken: 'ref_b',
      user: userB
    })
    await resolveDesktopCloudWorkspaceSwitch({ mode: 'keep-and-reset-baseline' })
    expect(baishouCloudSessionStore.getData().workspacesByUserId[userA.id]).toBeUndefined()
    expect(baishouCloudSessionStore.getData().workspacesByUserId[userB.id]?.rootPath).toBe(rootA)

    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'tok_c',
      refreshToken: 'ref_c',
      user: userC
    })
    const promptC = await inspectDesktopCloudWorkspaceBinding()
    expect(promptC?.targetMode).toBe('create-sibling')
    expect(promptC?.suggestedRootPath).toBe(path.join(parentDir, 'BaiShouData-charlie'))
    await resolveDesktopCloudWorkspaceSwitch({ mode: 'switch-directory' })
    expect(rootState.activeRoot).toBe(path.join(parentDir, 'BaiShouData-charlie'))

    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'tok_d',
      refreshToken: 'ref_d',
      user: userD
    })
    const promptD = await inspectDesktopCloudWorkspaceBinding()
    expect(promptD?.targetMode).toBe('create-sibling')
    expect(promptD?.suggestedRootPath).toBe(path.join(parentDir, 'BaiShouData-dave'))
    await resolveDesktopCloudWorkspaceSwitch({ mode: 'switch-directory' })
    expect(rootState.activeRoot).toBe(path.join(parentDir, 'BaiShouData-dave'))

    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'tok_a2',
      refreshToken: 'ref_a2',
      user: userA
    })
    const promptA = await inspectDesktopCloudWorkspaceBinding()
    expect(promptA?.required).toBe(true)
    expect(promptA?.targetMode).toBe('create-sibling')
    expect(promptA?.suggestedRootPath).toBe(path.join(parentDir, 'BaiShouData-alice'))
  })

  it('inspects workspace binding on login/register/reset-password and pauses old directory auto-sync on cross-account login', async () => {
    const parentDir = path.join(tmpDir, 'AuthGuardParent')
    const rootDir = path.join(parentDir, 'BaiShouData')
    rootState.activeRoot = rootDir
    await fs.promises.mkdir(path.join(rootDir, '.baishou'), { recursive: true })
    await fs.promises.writeFile(
      getRootIncrementalSyncConfigPath(rootDir),
      JSON.stringify(
        {
          enabled: true,
          target: 'baishou-cloud',
          cloudApiBaseUrl: 'https://sync.foxletters.com',
          path: ''
        } satisfies Partial<S3SyncConfig>,
        null,
        2
      ),
      'utf8'
    )

    const userA = {
      id: 'usr_auth_a',
      email: 'user@example.com',
      nickname: 'Alice',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }
    const userB = {
      id: 'usr_auth_b',
      email: 'bob@example.com',
      nickname: 'Bob',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }
    const userC = {
      id: 'usr_auth_c',
      email: 'charlie@example.com',
      nickname: 'Charlie',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }

    const clientSpy = vi.spyOn(baishouCloudSessionStore, 'createApiClient')
    clientSpy.mockReturnValue({
      loginWithCode: vi.fn().mockResolvedValue({
        accessToken: 'tok_reg_a',
        refreshToken: 'ref_reg_a',
        expiresInSeconds: 3600,
        user: userA
      }),
      loginWithPassword: vi.fn().mockResolvedValue({
        accessToken: 'tok_login_b',
        refreshToken: 'ref_login_b',
        expiresInSeconds: 3600,
        user: userB
      }),
      resetPassword: vi.fn().mockResolvedValue({ ok: true }),
      getKeyEnvelope: vi.fn().mockResolvedValue({ envelope: null })
    } as unknown as ReturnType<typeof baishouCloudSessionStore.createApiClient>)

    await handleDesktopCloudRegister({ email: 'user@example.com', code: '123456' })
    expect(baishouCloudSessionStore.getData().workspacesByUserId[userA.id]?.rootPath).toBe(rootDir)
    const cfgAfterA = JSON.parse(
      await fs.promises.readFile(getRootIncrementalSyncConfigPath(rootDir), 'utf8')
    ) as S3SyncConfig
    expect(cfgAfterA.enabled).toBe(true)
    expect(cfgAfterA.cloudUserId).toBe(userA.id)

    await handleDesktopCloudLogin({
      mode: 'password',
      email: 'bob@example.com',
      password: 'Password!2026'
    })
    const cfgAfterB = JSON.parse(
      await fs.promises.readFile(getRootIncrementalSyncConfigPath(rootDir), 'utf8')
    ) as S3SyncConfig
    expect(cfgAfterB.enabled).toBe(false)

    await fs.promises.writeFile(
      getRootIncrementalSyncConfigPath(rootDir),
      JSON.stringify({ ...cfgAfterA, enabled: true }, null, 2),
      'utf8'
    )
    clientSpy.mockReturnValue({
      resetPassword: vi.fn().mockResolvedValue({ ok: true }),
      loginWithPassword: vi.fn().mockResolvedValue({
        accessToken: 'tok_reset_c',
        refreshToken: 'ref_reset_c',
        expiresInSeconds: 3600,
        user: userC
      }),
      getKeyEnvelope: vi.fn().mockResolvedValue({ envelope: null })
    } as unknown as ReturnType<typeof baishouCloudSessionStore.createApiClient>)

    await handleDesktopCloudResetPassword({
      email: 'charlie@example.com',
      code: '654321',
      newPassword: 'NewPassword!2026'
    })
    const cfgAfterC = JSON.parse(
      await fs.promises.readFile(getRootIncrementalSyncConfigPath(rootDir), 'utf8')
    ) as S3SyncConfig
    expect(cfgAfterC.enabled).toBe(false)

    clientSpy.mockRestore()
  })

  it('falls back to pickStorageDirectory when creating sibling folder fails with EACCES', async () => {
    const parentDir = path.join(tmpDir, 'ProtectedParent')
    const rootA = path.join(parentDir, 'BaiShouData')
    const fallbackPickedRoot = path.join(tmpDir, 'UserPickedDir')
    rootState.activeRoot = rootA
    await fs.promises.mkdir(path.join(rootA, '.baishou'), { recursive: true })
    await fs.promises.mkdir(fallbackPickedRoot, { recursive: true })

    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'tok_a',
      refreshToken: 'ref_a',
      user: {
        id: 'usr_a',
        email: 'alice@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: true
      }
    })
    expect(await inspectDesktopCloudWorkspaceBinding()).toBeNull()

    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'tok_b',
      refreshToken: 'ref_b',
      user: {
        id: 'usr_b',
        email: 'bob@example.com',
        nickname: 'Bob',
        avatarUrl: null,
        hasE2eeMasterKey: true
      }
    })

    const mkdirSpy = vi
      .spyOn(fs.promises, 'mkdir')
      .mockRejectedValueOnce(
        Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
      )
    const pickMock = vi.mocked(pickStorageDirectory)
    pickMock.mockResolvedValueOnce(fallbackPickedRoot)

    const switched = await resolveDesktopCloudWorkspaceSwitch({ mode: 'switch-directory' })
    expect(pickMock).toHaveBeenCalledTimes(1)
    expect(switched).toEqual({ switched: true, rootPath: fallbackPickedRoot })
    expect(rootState.activeRoot).toBe(fallbackPickedRoot)

    rootState.activeRoot = rootA
    mkdirSpy.mockRejectedValueOnce(
      Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
    )
    pickMock.mockResolvedValueOnce(null)
    await expect(resolveDesktopCloudWorkspaceSwitch({ mode: 'switch-directory' })).rejects.toThrow(
      'WORKSPACE_SWITCH_CANCELLED'
    )

    mkdirSpy.mockRestore()
  })
})
