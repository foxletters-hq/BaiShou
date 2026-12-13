import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockPlatform, mockCheck, mockRequest, mockSaveImageToGalleryAsync } = vi.hoisted(() => ({
  mockPlatform: {
    OS: 'android' as string,
    Version: 35 as number | string
  },
  mockCheck: vi.fn<() => Promise<boolean>>(),
  mockRequest: vi.fn<() => Promise<string>>(),
  mockSaveImageToGalleryAsync: vi.fn<(uri: string) => Promise<string>>()
}))

vi.mock('react-native', () => ({
  Platform: mockPlatform,
  PermissionsAndroid: {
    PERMISSIONS: {
      WRITE_EXTERNAL_STORAGE: 'android.permission.WRITE_EXTERNAL_STORAGE'
    },
    RESULTS: {
      GRANTED: 'granted',
      DENIED: 'denied'
    },
    check: (...args: unknown[]) => mockCheck(...(args as [])),
    request: (...args: unknown[]) => mockRequest(...(args as []))
  }
}))

vi.mock('expo-baishou-server', () => ({
  saveImageToGalleryAsync: (uri: string) => mockSaveImageToGalleryAsync(uri)
}))

import {
  ensureAndroidGalleryWritePermission,
  saveMobileImageToGallery
} from '../mobile-save-image-to-gallery'

describe('mobile-save-image-to-gallery', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPlatform.OS = 'android'
    mockPlatform.Version = 35
    mockCheck.mockResolvedValue(false)
    mockRequest.mockResolvedValue('granted')
    mockSaveImageToGalleryAsync.mockResolvedValue('content://media/external/images/media/42')
  })

  it('saves directly without requesting legacy storage permission on Android 11+ (API >= 30)', async () => {
    await saveMobileImageToGallery('data:image/png;base64,iVBORw0KGgo=')
    expect(mockCheck).not.toHaveBeenCalled()
    expect(mockRequest).not.toHaveBeenCalled()
    expect(mockSaveImageToGalleryAsync).toHaveBeenCalledWith('data:image/png;base64,iVBORw0KGgo=')
  })

  it('requests WRITE_EXTERNAL_STORAGE on Android 9 (API 28) and fails fast when denied', async () => {
    mockPlatform.Version = 28
    mockCheck.mockResolvedValueOnce(false)
    mockRequest.mockResolvedValueOnce('denied')

    await expect(saveMobileImageToGallery('data:image/png;base64,iVBORw0KGgo=')).rejects.toThrow(
      '存储写入权限'
    )
    expect(mockSaveImageToGalleryAsync).not.toHaveBeenCalled()

    mockCheck.mockResolvedValueOnce(false)
    mockRequest.mockResolvedValueOnce('granted')
    await saveMobileImageToGallery('data:image/png;base64,iVBORw0KGgo=')
    expect(mockSaveImageToGalleryAsync).toHaveBeenCalledTimes(1)
  })

  it('requests WRITE_EXTERNAL_STORAGE on Android 10 (API 29) and reports permission error if denied and native fails', async () => {
    mockPlatform.Version = 29
    mockCheck.mockResolvedValueOnce(false)
    mockRequest.mockResolvedValueOnce('denied')
    mockSaveImageToGalleryAsync.mockRejectedValueOnce(new Error('SecurityException'))

    await expect(saveMobileImageToGallery('data:image/png;base64,iVBORw0KGgo=')).rejects.toThrow(
      '存储写入权限'
    )
    expect(mockSaveImageToGalleryAsync).toHaveBeenCalledTimes(1)
  })

  it('returns true on non-Android permission check and rejects unsupported platform on save', async () => {
    mockPlatform.OS = 'ios'
    expect(await ensureAndroidGalleryWritePermission()).toBe(true)
    await expect(saveMobileImageToGallery('data:image/png;base64,iVBORw0KGgo=')).rejects.toThrow(
      'Unsupported mobile platform: ios'
    )
  })

  it('Android MediaStoreGallerySaver uses ExternalStorageFiles.uriToPath and SAF tree fallback', () => {
    const saverSource = readFileSync(
      resolve(
        __dirname,
        '../../../modules/expo-baishou-server/android/src/main/java/expo/modules/baishouserver/MediaStoreGallerySaver.kt'
      ),
      'utf8'
    )
    expect(saverSource).toContain('ExternalStorageFiles.uriToPath(')
    expect(saverSource).toContain('StorageTreeAccess.resolveReadableFile(')
    expect(saverSource).not.toContain('Uri.parse(trimmed).path')
  })
})
