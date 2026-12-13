import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IFileSystem } from '@baishou/core-mobile'

const memStorage = new Map<string, string>()

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: <T>(s: T) => s },
  Text: 'Text',
  View: 'View',
  useWindowDimensions: () => ({ width: 390, height: 844 })
}))

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 })
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (k: string) => memStorage.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      memStorage.set(k, v)
    }),
    removeItem: vi.fn(async (k: string) => {
      memStorage.delete(k)
    })
  }
}))

vi.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///data/user/0/app.baishou/files/'
}))

vi.mock('../pick-directory.service', () => ({
  pickUserDirectory: vi.fn(async () => ({ status: 'unavailable' as const }))
}))

vi.mock('@baishou/ui/native', () => ({
  launchAvatarImageLibraryAsync: vi.fn(),
  requestAvatarLibraryPermission: vi.fn()
}))

import { resetWrapKeyCacheForTesting } from '../mobile-baishou-cloud-session.cipher'
import { mobileBaiShouCloudSessionStore } from '../mobile-baishou-cloud-session.store'
import {
  inspectMobileCloudWorkspaceBinding,
  resolveMobileCloudWorkspaceSwitch
} from '../mobile-baishou-cloud-workspace.service'
import { formatMobileWorkspaceSwitchErrorMessage } from '../../screens/OfficialCloudSyncScreen/OfficialCloudMobileWorkspaceSwitchModal'
import { subscribeThemeRefresh } from '../../lib/theme-events'
import { subscribeUserProfileRefresh } from '../../lib/user-profile-refresh-signal'

const here = dirname(fileURLToPath(import.meta.url))
const screenDir = join(here, '../../screens/OfficialCloudSyncScreen')

describe('Mobile Official Cloud multi-account switch resilience, rollback & anti-snowballing', () => {
  beforeEach(() => {
    memStorage.clear()
    resetWrapKeyCacheForTesting()
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
  })

  it('flushes old account data before switching, rolls back root directory when retryStorageSetup returns false, and notifies theme/profile refresh on success', async () => {
    const initialRoot = '/storage/emulated/0/BaiShou'
    const dirs = new Set<string>([initialRoot, `${initialRoot}/.baishou`])
    const files = new Map<string, string>()
    let currentRoot = initialRoot
    const callOrder: string[] = []

    const fileSystem = {
      exists: vi.fn(async (p: string) => dirs.has(p) || files.has(p)),
      mkdir: vi.fn(async (p: string) => {
        dirs.add(p)
      }),
      unlink: vi.fn(async (p: string) => {
        files.delete(p)
      }),
      writeFile: vi.fn(async (p: string, content: string) => {
        files.set(p, content)
      }),
      readFile: vi.fn(async (p: string) => {
        const val = files.get(p)
        if (val === undefined) throw new Error('ENOENT')
        return val
      })
    } as unknown as IFileSystem

    const pathService = {
      getRootDirectory: vi.fn(async () => currentRoot),
      updateRootDirectory: vi.fn(async (next: string) => {
        callOrder.push(`updateRoot:${next}`)
        currentRoot = next
      })
    }
    const settingsManager = {
      flushToDisk: vi.fn(async () => {
        callOrder.push(`flushSettings:${currentRoot}`)
      })
    }
    const sessionManager = {
      flushPendingDiskWrites: vi.fn(async () => {
        callOrder.push(`flushSessions:${currentRoot}`)
      })
    }

    const userA = {
      id: 'usr_rollback_a',
      email: 'alice@example.com',
      nickname: 'Alice',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }
    const userB = {
      id: 'usr_rollback_b',
      email: 'bob@example.com',
      nickname: 'Bob',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }

    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'at_rb_a',
      refreshToken: 'rt_rb_a',
      user: userA
    })
    await inspectMobileCloudWorkspaceBinding({ pathService, fileSystem })

    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'at_rb_b',
      refreshToken: 'rt_rb_b',
      user: userB
    })

    // 1) retryStorageSetup returns false -> MUST rollback root to initialRoot and NOT record binding for failed target!
    const failingRetry = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    await expect(
      resolveMobileCloudWorkspaceSwitch(
        {
          pathService,
          fileSystem,
          settingsManager,
          sessionManager,
          retryStorageSetup: failingRetry
        },
        'switch-directory'
      )
    ).rejects.toThrow('WORKSPACE_SWITCH_SETUP_FAILED')

    expect(callOrder).toEqual([
      `flushSettings:${initialRoot}`,
      `flushSessions:${initialRoot}`,
      'updateRoot:/storage/emulated/0/BaiShou-bob',
      `updateRoot:${initialRoot}`
    ])
    expect(failingRetry).toHaveBeenNthCalledWith(1, { resetAgentDatabase: true })
    expect(failingRetry).toHaveBeenNthCalledWith(2)
    expect(currentRoot).toBe(initialRoot)
    const afterFailedSession = await mobileBaiShouCloudSessionStore.ensureLoaded()
    expect(afterFailedSession.workspacesByUserId?.usr_rollback_b).toBeUndefined()
    expect(afterFailedSession.rootOwnersByPath?.['/storage/emulated/0/BaiShou-bob']).toBeUndefined()

    // 2) retryStorageSetup succeeds -> records binding and fires notifyThemeRefresh + notifyUserProfileRefresh
    let themeRefreshed = 0
    let profileRefreshed = 0
    const unsubTheme = subscribeThemeRefresh(() => {
      themeRefreshed += 1
    })
    const unsubProfile = subscribeUserProfileRefresh(() => {
      profileRefreshed += 1
    })
    try {
      const okRetry = vi.fn().mockResolvedValue(true)
      const res = await resolveMobileCloudWorkspaceSwitch(
        {
          pathService,
          fileSystem,
          settingsManager,
          sessionManager,
          retryStorageSetup: okRetry
        },
        'switch-directory'
      )
      expect(res).toEqual({ switched: true, rootPath: '/storage/emulated/0/BaiShou-bob' })
      expect(okRetry).toHaveBeenCalledWith({ resetAgentDatabase: true })
      expect(themeRefreshed).toBe(1)
      expect(profileRefreshed).toBe(1)
    } finally {
      unsubTheme()
      unsubProfile()
    }
  })

  it('maps mobile workspace switch error codes via shared resolveWorkspaceSwitchErrorI18nKey and wires early inspect + auto-sync trigger', () => {
    const mockT = ((_k: string, fallback?: string) => fallback ?? _k) as never
    expect(
      formatMobileWorkspaceSwitchErrorMessage(new Error('WORKSPACE_SWITCH_CANCELLED'), mockT)
    ).toBeNull()
    expect(
      formatMobileWorkspaceSwitchErrorMessage(new Error('WORKSPACE_SWITCH_SETUP_FAILED'), mockT)
    ).toContain('已自动恢复原目录')
    expect(
      formatMobileWorkspaceSwitchErrorMessage(new Error('WORKSPACE_SWITCH_UNAVAILABLE'), mockT)
    ).toContain('手动选择可用文件夹')
    expect(formatMobileWorkspaceSwitchErrorMessage(new Error('SAME_PATH'), mockT)).toContain(
      '与当前数据目录相同'
    )
    expect(formatMobileWorkspaceSwitchErrorMessage(new Error('INSIDE_SOURCE'), mockT)).toContain(
      '子文件夹'
    )
    expect(formatMobileWorkspaceSwitchErrorMessage(new Error('NOT_WRITABLE'), mockT)).toContain(
      '无写入权限'
    )
    expect(
      formatMobileWorkspaceSwitchErrorMessage(new Error('STORAGE_SERVICE_NOT_READY'), mockT)
    ).toContain('存储服务尚未就绪')

    const screenSrc = readFileSync(join(screenDir, 'OfficialCloudSyncScreen.tsx'), 'utf8')
    const actionsSrc = readFileSync(join(screenDir, 'useOfficialCloudScreenActions.ts'), 'utf8')
    expect(screenSrc).toContain('actions.inspectWorkspaceBinding(next)')
    expect(screenSrc).toContain('actions.workspaceCheckPending')
    expect(actionsSrc).toContain("emitMobileCloudAutoSyncTrigger('cloud-sync-enabled')")
    expect(actionsSrc).toContain('if (!pathService || !fileSystem || !retryStorageSetup)')
    expect(actionsSrc).not.toContain('retryStorageSetup ?? (async () => true)')
  })

  it('clears stale workspacesByUserId pointers on directory takeover and prevents sibling folder snowballing across A->B->C->D on mobile', async () => {
    const baseRoot = '/storage/emulated/0/BaiShou'
    const dirs = new Set<string>([baseRoot, `${baseRoot}/.baishou`])
    const files = new Map<string, string>()
    let currentRoot = baseRoot

    const fileSystem = {
      exists: vi.fn(async (p: string) => dirs.has(p) || files.has(p)),
      mkdir: vi.fn(async (p: string) => {
        dirs.add(p)
      }),
      unlink: vi.fn(async (p: string) => {
        files.delete(p)
      }),
      writeFile: vi.fn(async (p: string, content: string) => {
        files.set(p, content)
      }),
      readFile: vi.fn(async (p: string) => {
        const val = files.get(p)
        if (val === undefined) throw new Error('ENOENT')
        return val
      })
    } as unknown as IFileSystem
    const pathService = {
      getRootDirectory: vi.fn(async () => currentRoot),
      updateRootDirectory: vi.fn(async (next: string) => {
        currentRoot = next
      })
    }
    const retryStorageSetup = vi.fn().mockResolvedValue(true)

    const userA = {
      id: 'usr_chain_a',
      email: 'alice@example.com',
      nickname: 'Alice',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }
    const userB = {
      id: 'usr_chain_b',
      email: 'bob@example.com',
      nickname: 'Bob',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }
    const userC = {
      id: 'usr_chain_c',
      email: 'charlie@example.com',
      nickname: 'Charlie',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }
    const userD = {
      id: 'usr_chain_d',
      email: 'dave@example.com',
      nickname: 'Dave',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }

    // 1) A binds baseRoot
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'at_c_a',
      refreshToken: 'rt_c_a',
      user: userA
    })
    await inspectMobileCloudWorkspaceBinding({ pathService, fileSystem })

    // 2) B takes over baseRoot via keep-and-reset-baseline -> A's stale pointer MUST be cleared!
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'at_c_b',
      refreshToken: 'rt_c_b',
      user: userB
    })
    await resolveMobileCloudWorkspaceSwitch(
      { pathService, fileSystem, retryStorageSetup },
      'keep-and-reset-baseline'
    )
    const afterTakeover = await mobileBaiShouCloudSessionStore.ensureLoaded()
    expect(afterTakeover.workspacesByUserId?.usr_chain_a).toBeUndefined()
    expect(afterTakeover.rootOwnersByPath?.[baseRoot]?.userId).toBe('usr_chain_b')

    // 3) C switches to sibling -> /storage/emulated/0/BaiShou-charlie
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'at_c_c',
      refreshToken: 'rt_c_c',
      user: userC
    })
    const resC = await resolveMobileCloudWorkspaceSwitch(
      { pathService, fileSystem, retryStorageSetup },
      'switch-directory'
    )
    expect(resC.rootPath).toBe('/storage/emulated/0/BaiShou-charlie')

    // 4) D switches from C's sibling -> MUST strip -charlie and become /storage/emulated/0/BaiShou-dave (no snowballing!)
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'at_c_d',
      refreshToken: 'rt_c_d',
      user: userD
    })
    const resD = await resolveMobileCloudWorkspaceSwitch(
      { pathService, fileSystem, retryStorageSetup },
      'switch-directory'
    )
    expect(resD.rootPath).toBe('/storage/emulated/0/BaiShou-dave')

    // 5) Returning to A MUST NOT jump into baseRoot (now owned by B); creates clean /storage/emulated/0/BaiShou-alice
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'at_c_a2',
      refreshToken: 'rt_c_a2',
      user: userA
    })
    const promptBackA = await inspectMobileCloudWorkspaceBinding({ pathService, fileSystem })
    expect(promptBackA?.targetMode).toBe('create-sibling')
    expect(promptBackA?.suggestedRootPath).toBe('/storage/emulated/0/BaiShou-alice')
  })

  it('prefers flushIfDirty over unconditional flushToDisk before switching workspace directories', async () => {
    let currentRoot = '/storage/emulated/0/BaiShou_Root'
    const dirs = new Set<string>([currentRoot])
    const files = new Map<string, string>()

    const fileSystem = {
      exists: vi.fn(async (p: string) => dirs.has(p) || files.has(p)),
      mkdir: vi.fn(async (p: string) => {
        dirs.add(p)
      }),
      writeFile: vi.fn(async (p: string, content: string) => {
        files.set(p, content)
      }),
      readFile: vi.fn(async (p: string) => {
        const val = files.get(p)
        if (val === undefined) throw new Error('ENOENT')
        return val
      })
    } as unknown as IFileSystem

    const pathService = {
      getRootDirectory: vi.fn(async () => currentRoot),
      updateRootDirectory: vi.fn(async (next: string) => {
        currentRoot = next
      })
    }
    const flushIfDirty = vi.fn(async () => {})
    const flushToDisk = vi.fn(async () => {})
    const retryStorageSetup = vi.fn(async () => true)

    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'at_dirty_a',
      refreshToken: 'rt_dirty_a',
      user: {
        id: 'usr_dirty_a',
        email: 'alice@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: true
      }
    })
    await inspectMobileCloudWorkspaceBinding({ pathService, fileSystem })

    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'at_dirty_b',
      refreshToken: 'rt_dirty_b',
      user: {
        id: 'usr_dirty_b',
        email: 'bob@example.com',
        nickname: 'Bob',
        avatarUrl: null,
        hasE2eeMasterKey: true
      }
    })

    const res = await resolveMobileCloudWorkspaceSwitch(
      {
        pathService,
        fileSystem,
        settingsManager: { flushIfDirty, flushToDisk },
        retryStorageSetup
      },
      'switch-directory'
    )

    expect(res.switched).toBe(true)
    expect(flushIfDirty).toHaveBeenCalledTimes(1)
    expect(flushToDisk).not.toHaveBeenCalled()
  })
})
