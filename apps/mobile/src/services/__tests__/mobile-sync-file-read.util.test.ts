import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  isHttpUploadAvailable: vi.fn(() => false),
  isReadChunkAvailable: vi.fn(() => false),
  httpUploadFileAsync: vi.fn(),
  cancelHttpUploadFile: vi.fn(),
  readFileChunkBase64: vi.fn(),
  expoReadAsStringAsync: vi.fn()
}))

vi.mock('react-native', () => ({
  Platform: { OS: 'android' }
}))

vi.mock('expo-baishou-server', () => ({
  isHttpFileUploadNativeAvailable: mocks.isHttpUploadAvailable,
  isReadFileChunkNativeAvailable: mocks.isReadChunkAvailable,
  cancelHttpUploadFile: mocks.cancelHttpUploadFile,
  httpUploadFileAsync: mocks.httpUploadFileAsync,
  readFileChunkBase64: mocks.readFileChunkBase64
}))

vi.mock('expo-file-system/legacy', () => ({
  EncodingType: { Base64: 'base64' },
  readAsStringAsync: mocks.expoReadAsStringAsync
}))

const { normalizeSyncFilePath } = await import('../android-external-fs')
const { MAX_SYNC_BASE64_CHUNK_BYTES, base64ToArrayBuffer, readSyncFileChunk } =
  await import('../mobile-sync-file-read.util')

describe('normalizeSyncFilePath', () => {
  it('strips file:// from sandbox paths', () => {
    expect(normalizeSyncFilePath('file:///data/user/0/app/cache/sync.dat')).toBe(
      '/data/user/0/app/cache/sync.dat'
    )
  })

  it('normalizes external storage paths on android', () => {
    expect(normalizeSyncFilePath('file:///storage/emulated/0/BaiShou_Root/Journals/a.md')).toBe(
      '/storage/emulated/0/BaiShou_Root/Journals/a.md'
    )
  })
})

describe('base64ToArrayBuffer', () => {
  it('decodes base64 payload', () => {
    const buf = base64ToArrayBuffer('aGk=')
    expect(new TextDecoder().decode(buf)).toBe('hi')
  })
})

describe('readSyncFileChunk OOM & oversized chunk guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.isReadChunkAvailable.mockReturnValue(true)
  })

  it('rethrows EFBIG / OutOfMemoryError from native readFileChunkBase64 without falling back to ExpoFS.readAsStringAsync', async () => {
    const oomErr = Object.assign(
      new Error(
        'EFBIG: OutOfMemoryError: file too large to read into memory (readFileChunkBase64)'
      ),
      { code: 'EFBIG' }
    )
    mocks.readFileChunkBase64.mockImplementation(() => {
      throw oomErr
    })

    await expect(
      readSyncFileChunk('/storage/emulated/0/BaiShou_Root/VaultA/session.json', 0, 16 * 1024 * 1024)
    ).rejects.toThrow(/EFBIG|OutOfMemoryError/)
    expect(mocks.expoReadAsStringAsync).not.toHaveBeenCalled()
  })

  it('rejects oversized single-shot chunk reads (> 32MB, e.g. 112.43MB) before touching native or Expo Base64 bridge', async () => {
    const huge112Mb = 117_891_072
    expect(huge112Mb).toBeGreaterThan(MAX_SYNC_BASE64_CHUNK_BYTES)

    await expect(
      readSyncFileChunk('/storage/emulated/0/BaiShou_Root/VaultA/session.json', 0, huge112Mb)
    ).rejects.toMatchObject({ code: 'EFBIG' })
    expect(mocks.readFileChunkBase64).not.toHaveBeenCalled()
    expect(mocks.expoReadAsStringAsync).not.toHaveBeenCalled()
  })

  it('still falls back to ExpoFS.readAsStringAsync for small chunks on non-OOM native error', async () => {
    mocks.readFileChunkBase64.mockImplementation(() => {
      throw new Error('Method temporarily unavailable')
    })
    mocks.expoReadAsStringAsync.mockResolvedValue('b2s=')

    const buf = await readSyncFileChunk('/data/user/0/app/files/small.txt', 0, 2)
    expect(new TextDecoder().decode(buf)).toBe('ok')
    expect(mocks.expoReadAsStringAsync).toHaveBeenCalledTimes(1)
  })
})
