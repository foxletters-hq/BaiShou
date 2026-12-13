import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import type { IAttachmentManager, IFileSystem } from '@baishou/core-mobile'
import { shouldPromptPostLoginCloudAvatarChoice } from '@baishou/shared'

const memoryAsyncStorage = new Map<string, string>()

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (k: string) => memoryAsyncStorage.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      memoryAsyncStorage.set(k, v)
    })
  }
}))

vi.mock('@baishou/ui/native', () => ({
  guessImageMimeType: () => 'image/webp'
}))

vi.mock('../../../services/android-external-fs', () => ({
  externalCopyFileAsyncSafe: vi.fn(),
  externalReadB64Safe: vi.fn(),
  isExternalStoragePath: () => false,
  normalizeExternalStoragePath: (p: string) => p,
  stripFileScheme: (p: string) => p.replace(/^file:\/\//, ''),
  toFileUri: (p: string) => (p.startsWith('file://') ? p : `file://${p}`)
}))

vi.mock('../../../services/mobile-sandbox-fs', () => ({
  EncodingType: { Base64: 'base64' },
  readAsStringAsync: vi.fn()
}))

import {
  applyCloudAvatarToMobileProfile,
  readMobileLastSyncedCloudAvatarSig
} from '../../../lib/cloud-avatar-sync.util'
import { isPendingLocalAvatar } from '../../SettingsScreen/components/settings-account-avatar.util'
import { tryImportInlineOrRemoteAvatarUri } from '../../../services/mobile-uri-import'

const here = dirname(fileURLToPath(import.meta.url))
const mobileSrcRoot = join(here, '../../..')

describe('Official Cloud <-> Local Avatar Mobile Workflow', () => {
  it('recognizes data:image/* and https:// URIs as pending avatars to import locally', () => {
    expect(isPendingLocalAvatar('data:image/webp;base64,AAAA')).toBe(true)
    expect(isPendingLocalAvatar('https://cloud.baishou.ai/avatar.webp')).toBe(true)
    expect(isPendingLocalAvatar('file:///data/user/0/avatar.jpg')).toBe(true)
    expect(isPendingLocalAvatar('content://media/external/images/1')).toBe(true)
    expect(isPendingLocalAvatar('avatars/user_avatar_1.webp')).toBe(false)
    expect(isPendingLocalAvatar('builtin-user:user-preset-6')).toBe(false)
  })

  it('imports data:image/* base64 cloud avatars directly into local avatars directory', async () => {
    const written: Array<{ path: string; data: string; encoding?: string }> = []
    const mockFs = {
      writeFile: vi.fn(async (dest: string, data: string, encoding?: string) => {
        written.push({ path: dest, data, encoding })
      })
    } as unknown as IFileSystem

    const rel = await tryImportInlineOrRemoteAvatarUri(
      'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
      '/sandbox/user_avatars',
      'user_avatar',
      mockFs
    )

    expect(rel).toMatch(/^avatars\/user_avatar_\d+\.webp$/)
    expect(written).toHaveLength(1)
    expect(written[0]?.encoding).toBe('base64')
    expect(written[0]?.path).toMatch(/^\/sandbox\/user_avatars\/user_avatar_\d+\.webp$/)
  })

  it('persists cloud avatar into mobile userProfile settings and records sync signature', async () => {
    memoryAsyncStorage.clear()
    const storedSettings: Record<string, unknown> = {}

    const mockSettingsManager = {
      get: vi.fn(async (key: string) => storedSettings[key]),
      set: vi.fn(async (key: string, val: unknown) => {
        storedSettings[key] = val
      })
    } as unknown as Parameters<
      typeof applyCloudAvatarToMobileProfile
    >[0]['services']['settingsManager']

    const mockAttachmentManager = {
      importAvatar: vi.fn(async () => 'avatars/user_avatar_888.webp'),
      resolveAvatarPath: vi.fn(async () => 'file:///sandbox/user_avatars/user_avatar_888.webp')
    } as unknown as IAttachmentManager

    const mockFileSystem = {
      readFile: vi.fn(async () => 'AAAA')
    } as unknown as IFileSystem

    const cloudUrl = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='

    const imported = await applyCloudAvatarToMobileProfile({
      userId: 'mobile-u-1',
      cloudAvatarUrl: cloudUrl,
      services: {
        settingsManager: mockSettingsManager,
        attachmentManager: mockAttachmentManager,
        fileSystem: mockFileSystem
      }
    })

    expect(imported).toBe('avatars/user_avatar_888.webp')
    expect(mockAttachmentManager.importAvatar).toHaveBeenCalledWith(cloudUrl, 'user_avatar')

    const sig = await readMobileLastSyncedCloudAvatarSig()
    expect(
      shouldPromptPostLoginCloudAvatarChoice({
        userId: 'mobile-u-1',
        cloudAvatarUrl: cloudUrl,
        localAvatarPath: imported,
        lastSyncedSignature: sig
      })
    ).toBe(false)
  })

  it('keeps all touched Mobile SettingsScreen & OfficialCloudSyncScreen files under 500 lines', () => {
    const filesToCheck = [
      'screens/OfficialCloudSyncScreen/OfficialCloudSyncScreen.tsx',
      'screens/OfficialCloudSyncScreen/OfficialCloudMobileAvatarChoiceModal.tsx',
      'screens/SettingsScreen/components/SettingsProfileHeader.tsx',
      'screens/SettingsScreen/components/SettingsAccountPanel.tsx',
      'screens/SettingsScreen/components/useSettingsAccount.ts',
      'screens/SettingsScreen/components/useSettingsChatBackground.ts',
      'screens/SettingsScreen/components/useSettingsCloudAvatar.ts',
      'services/mobile-attachment-manager.service.ts',
      'services/mobile-uri-import.ts',
      'lib/cloud-avatar-sync.util.ts'
    ]

    for (const rel of filesToCheck) {
      const content = readFileSync(join(mobileSrcRoot, rel), 'utf8')
      const lineCount = content.split(/\r?\n/).length
      expect(lineCount, `${rel} exceeded 500 lines (${lineCount})`).toBeLessThan(500)
    }
  })
})
