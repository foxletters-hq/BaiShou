import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const externalGetInfoAsync = vi.fn()
const externalMakeDirectoryAsync = vi.fn()
const externalWriteStringAsync = vi.fn()
const externalAppendStringAsync = vi.fn()
const externalWriteBase64Async = vi.fn()
const externalReadStringAsync = vi.fn()
const externalReadHeadStringAsync = vi.fn()
const externalReadBase64Async = vi.fn()
const externalDeleteAsync = vi.fn()
const externalReadDirectoryAsync = vi.fn()
const externalMoveAsync = vi.fn()
const externalCopyAsync = vi.fn()
const externalCopyFileAsync = vi.fn()
const localGetInfoAsync = vi.fn()
const localReadDirectoryAsync = vi.fn()
const localAppendStringAsync = vi.fn()
const localReadHeadStringAsync = vi.fn()
const openSessionJsonStreamAsync = vi.fn()
const readSessionJsonStreamBatchAsync = vi.fn()
const closeSessionJsonStreamAsync = vi.fn()
const rewriteSessionJsonMetaAsync = vi.fn()

const localMd5Hex = vi.fn()
const externalMd5Hex = vi.fn()

vi.mock('react-native', () => ({
  Platform: { OS: 'android' }
}))

vi.mock('expo-baishou-server', () => ({
  isExternalStorageNativeAvailable: () => true,
  isLocalFsNativeAvailable: () => true,
  isNativeHeadReadAvailable: () => true,
  isNativeSessionJsonStreamAvailable: () => true,
  isNativeSessionMetaRewriteAvailable: () => true,
  isReadFileChunkNativeAvailable: () => true,
  readFileChunkBase64: vi.fn(),
  externalGetInfo: vi.fn(),
  externalGetInfoAsync,
  externalMakeDirectory: vi.fn(),
  externalMakeDirectoryAsync,
  externalWriteString: vi.fn(),
  externalWriteStringAsync,
  externalAppendString: vi.fn(),
  externalAppendStringAsync,
  externalWriteBase64: vi.fn(),
  externalWriteBase64Async,
  externalReadString: vi.fn(),
  externalReadStringAsync,
  externalReadHeadStringAsync,
  externalReadBase64: vi.fn(),
  externalReadBase64Async,
  externalDelete: vi.fn(),
  externalDeleteAsync,
  externalReadDirectory: vi.fn(),
  externalReadDirectoryAsync,
  externalMove: vi.fn(),
  externalMoveAsync,
  externalCopy: vi.fn(),
  externalCopyAsync,
  externalCopyFileAsync,
  localGetInfo: vi.fn(),
  localGetInfoAsync,
  localReadDirectory: vi.fn(),
  localReadDirectoryAsync,
  localAppendString: vi.fn(),
  localAppendStringAsync,
  localReadHeadStringAsync,
  openSessionJsonStreamAsync,
  readSessionJsonStreamBatchAsync,
  closeSessionJsonStreamAsync,
  rewriteSessionJsonMetaAsync,
  localMd5Hex,
  externalMd5Hex
}))

vi.mock('../mobile-sandbox-fs', () => ({
  EncodingType: { Base64: 'base64' },
  getInfoAsync: vi.fn(),
  makeDirectoryAsync: vi.fn(),
  readAsStringAsync: vi.fn(),
  writeAsStringAsync: vi.fn(),
  deleteAsync: vi.fn(),
  copyAsync: vi.fn(),
  readDirectoryAsync: vi.fn(),
  moveAsync: vi.fn()
}))

const { MobileFileSystem } = await import('../mobile-file-system')

describe('MobileFileSystem async native bridge', () => {
  const fs = new MobileFileSystem()

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('uses async native methods for Android external storage reads, writes, stats and listings', async () => {
    externalGetInfoAsync.mockResolvedValue({
      exists: true,
      isDirectory: false,
      modificationTime: 1_700_000_000_000,
      size: 64
    })
    externalReadStringAsync.mockResolvedValue('hello')
    externalWriteStringAsync.mockResolvedValue(undefined)
    externalAppendStringAsync.mockResolvedValue(undefined)
    externalDeleteAsync.mockResolvedValue(undefined)
    externalMoveAsync.mockResolvedValue(undefined)
    externalCopyAsync.mockResolvedValue(undefined)

    expect(await fs.exists('/storage/emulated/124/0312/a.json')).toBe(true)
    expect(await fs.readFile('/storage/emulated/124/0312/a.json')).toBe('hello')
    await fs.writeFile('/storage/emulated/124/0312/b.json', 'world')
    await fs.appendFile('/storage/emulated/124/0312/a.json', '!')
    await fs.rename('/storage/emulated/124/0312/a.json', '/storage/emulated/124/0312/c.json')
    await fs.copyFile('/storage/emulated/124/0312/b.json', '/storage/emulated/124/0312/d.json')
    await fs.unlink('/storage/emulated/124/0312/c.json')

    expect(externalReadStringAsync).toHaveBeenCalledWith('file:///storage/emulated/124/0312/a.json')
    expect(externalWriteStringAsync).toHaveBeenCalledWith(
      'file:///storage/emulated/124/0312/b.json',
      'world'
    )
    expect(externalAppendStringAsync).toHaveBeenCalledWith(
      'file:///storage/emulated/124/0312/a.json',
      '!'
    )
    expect(externalMoveAsync).toHaveBeenCalledWith(
      'file:///storage/emulated/124/0312/a.json',
      'file:///storage/emulated/124/0312/c.json'
    )
    expect(externalCopyAsync).toHaveBeenCalledWith(
      'file:///storage/emulated/124/0312/b.json',
      'file:///storage/emulated/124/0312/d.json'
    )
    expect(externalDeleteAsync).toHaveBeenCalledWith(
      'file:///storage/emulated/124/0312/c.json',
      true
    )
  })

  it('throws ENOENT when reading a missing external file via async bridge', async () => {
    externalGetInfoAsync.mockResolvedValue({
      exists: false,
      isDirectory: false,
      modificationTime: 0,
      size: 0
    })

    await expect(fs.readFile('/storage/emulated/124/0312/missing.json')).rejects.toMatchObject({
      code: 'ENOENT'
    })
  })

  it('appends atomically via native append without TOCTOU exists-then-write check', async () => {
    externalAppendStringAsync.mockResolvedValue(undefined)

    await fs.appendFile('/storage/emulated/124/0312/log.jsonl', '{"a":1}\n')

    expect(externalGetInfoAsync).not.toHaveBeenCalled()
    expect(externalWriteStringAsync).not.toHaveBeenCalled()
    expect(externalAppendStringAsync).toHaveBeenCalledWith(
      'file:///storage/emulated/124/0312/log.jsonl',
      '{"a":1}\n'
    )
  })

  it('normalizes native FileNotFoundException during read/readdir into ENOENT', async () => {
    externalGetInfoAsync.mockResolvedValue({
      exists: true,
      isDirectory: false,
      modificationTime: 1_700_000_000_000,
      size: 16
    })
    externalReadStringAsync.mockRejectedValue(
      new Error('externalReadStringAsync failed: java.io.FileNotFoundException: vanished')
    )
    await expect(fs.readFile('/storage/emulated/124/0312/vanished.json')).rejects.toMatchObject({
      code: 'ENOENT'
    })

    externalReadDirectoryAsync.mockRejectedValue(
      new Error('externalReadDirectoryAsync failed: java.io.FileNotFoundException: gone')
    )
    await expect(fs.readdir('/storage/emulated/124/0312/gone')).rejects.toMatchObject({
      code: 'ENOENT'
    })
    expect(externalGetInfoAsync).toHaveBeenCalledTimes(1)
  })

  it('lists directories directly without redundant preceding stat/exists JNI round-trips', async () => {
    externalReadDirectoryAsync.mockResolvedValue(['2026', 'vault_registry.json'])
    localReadDirectoryAsync.mockResolvedValue(['cache.json'])

    await expect(fs.readdir('/storage/emulated/0/BaiShou_Root')).resolves.toEqual([
      '2026',
      'vault_registry.json'
    ])
    expect(externalGetInfoAsync).not.toHaveBeenCalled()
    expect(externalReadDirectoryAsync).toHaveBeenCalledWith(
      'file:///storage/emulated/0/BaiShou_Root'
    )

    await expect(fs.readdir('/data/user/0/com.example.app/files/cache')).resolves.toEqual([
      'cache.json'
    ])
    expect(localGetInfoAsync).not.toHaveBeenCalled()
    expect(localReadDirectoryAsync).toHaveBeenCalledWith('/data/user/0/com.example.app/files/cache')

    const enoentErr = Object.assign(new Error('missing dir'), { code: 'ENOENT' })
    localReadDirectoryAsync.mockRejectedValueOnce(enoentErr)
    await expect(fs.readdir('/data/user/0/com.example.app/files/missing')).rejects.toMatchObject({
      code: 'ENOENT'
    })
  })

  it('awaits async native externalMd5Hex and localMd5Hex without blocking JS thread', async () => {
    externalMd5Hex.mockResolvedValue('0123456789abcdef0123456789abcdef')
    localMd5Hex.mockResolvedValue('fedcba9876543210fedcba9876543210')

    await expect(fs.md5Hex('/storage/emulated/0/BaiShou_Root/note.md')).resolves.toBe(
      '0123456789abcdef0123456789abcdef'
    )
    expect(externalMd5Hex).toHaveBeenCalledWith('file:///storage/emulated/0/BaiShou_Root/note.md')

    await expect(fs.md5Hex('/data/user/0/com.example.app/files/note.md')).resolves.toBe(
      'fedcba9876543210fedcba9876543210'
    )
    expect(localMd5Hex).toHaveBeenCalledWith('/data/user/0/com.example.app/files/note.md')
  })

  it('uses single-thread dual-priority executor and async low-priority scan/MD5 in native Android module', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const moduleKtPath = join(
      here,
      '../../../modules/expo-baishou-server/android/src/main/java/expo/modules/baishouserver/ExpoBaishouServerModule.kt'
    )
    const storageDefsKtPath = join(
      here,
      '../../../modules/expo-baishou-server/android/src/main/java/expo/modules/baishouserver/ExpoBaishouServerStorageDefinitions.kt'
    )
    const moduleSrc = readFileSync(moduleKtPath, 'utf8')
    const storageDefsSrc = readFileSync(storageDefsKtPath, 'utf8')

    expect(moduleSrc).toContain('ThreadPoolExecutor(')
    expect(moduleSrc).toContain('PriorityBlockingQueue<Runnable>()')
    expect(moduleSrc).toContain('enum class FsIoPriority')
    expect(moduleSrc).toContain('PrioritizedFsTask')
    expect(moduleSrc).toContain('AtomicLong')
    expect(moduleSrc).not.toContain('Executors.newFixedThreadPool')

    for (const asyncFnName of [
      'externalScanIncrementalSyncFiles',
      'externalScanIncrementalSyncFilesScoped',
      'localScanIncrementalSyncFiles',
      'localScanIncrementalSyncFilesScoped',
      'localMd5Hex',
      'externalMd5Hex'
    ]) {
      expect(storageDefsSrc).toContain(`AsyncFunction("${asyncFnName}")`)
      expect(storageDefsSrc).not.toMatch(new RegExp(`\\bFunction\\("${asyncFnName}"\\)`))
      const blockMatch = storageDefsSrc.match(
        new RegExp(`AsyncFunction\\("${asyncFnName}"\\)[\\s\\S]*?\\n    \\}`)
      )
      expect(blockMatch?.[0]).toContain('FsIoPriority.LOW')
    }

    // 通用目录列举会被附件/图片/历史等前台路径调用，必须保持默认 HIGH 优先级避免被后台扫盘/MD5 队头阻塞
    for (const highDirFnName of ['externalReadDirectoryAsync', 'localReadDirectoryAsync']) {
      const blockMatch = storageDefsSrc.match(
        new RegExp(`AsyncFunction\\("${highDirFnName}"\\)[\\s\\S]*?\\n    \\}`)
      )
      expect(blockMatch?.[0]).toBeTruthy()
      expect(blockMatch?.[0]).not.toContain('FsIoPriority.LOW')
    }
  })

  it('guards OutOfMemoryError in native Kotlin async executor, background Threads, and exposes streaming session APIs', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const nativeDir = join(
      here,
      '../../../modules/expo-baishou-server/android/src/main/java/expo/modules/baishouserver'
    )
    const moduleSrc = readFileSync(join(nativeDir, 'ExpoBaishouServerModule.kt'), 'utf8')
    const storageDefsSrc = readFileSync(
      join(nativeDir, 'ExpoBaishouServerStorageDefinitions.kt'),
      'utf8'
    )
    const externalFilesSrc = readFileSync(join(nativeDir, 'ExternalStorageFiles.kt'), 'utf8')
    const streamingSrc = readFileSync(join(nativeDir, 'StreamingSessionJsonReader.kt'), 'utf8')

    // runFsAsync 必须显式捕获 OutOfMemoryError 并以 EFBIG 拒绝 Promise
    expect(moduleSrc).toContain('catch (oom: OutOfMemoryError)')
    expect(moduleSrc).toContain('promise.reject(\n                        "EFBIG"')

    // 所有独立 Thread 异步块均须有 OutOfMemoryError 兜底
    const threadBlockCount = (storageDefsSrc.match(/Thread\s*\{/g) ?? []).length
    const threadOomCatchCount = (storageDefsSrc.match(/catch \(oom: OutOfMemoryError\)/g) ?? [])
      .length
    expect(threadBlockCount).toBeGreaterThanOrEqual(7)
    expect(threadOomCatchCount).toBeGreaterThanOrEqual(threadBlockCount)

    // 新增前缀 UTF-8 读取与流式会话读写原生方法
    expect(externalFilesSrc).toContain('fun readHeadUtf8(')
    expect(externalFilesSrc).toContain('internal fun readStreamHeadUtf8(')
    expect(streamingSrc).toContain('android.util.JsonReader')
    expect(streamingSrc).toContain('android.util.JsonWriter')
    for (const fnName of [
      'externalReadHeadStringAsync',
      'localReadHeadStringAsync',
      'openSessionJsonStreamAsync',
      'readSessionJsonStreamBatchAsync',
      'closeSessionJsonStreamAsync',
      'rewriteSessionJsonMetaAsync'
    ]) {
      expect(storageDefsSrc).toContain(`AsyncFunction("${fnName}")`)
    }
  })

  it('delegates readFileHead, session JSON streaming, and native meta rewrite to async native bridge', async () => {
    externalReadHeadStringAsync.mockResolvedValue('{"session":{"id":"s1"}}')
    localReadHeadStringAsync.mockResolvedValue('{"id":"s2"}')
    openSessionJsonStreamAsync.mockResolvedValue({
      handleId: 'h-1',
      sessionJson: '{"id":"s-big"}',
      topMetaJson: null,
      snapshotsJson: null,
      coldShardsJson: null,
      messageCount: 10
    })
    readSessionJsonStreamBatchAsync.mockResolvedValue({
      messagesJson: '[{"id":"m1"}]',
      count: 1,
      done: true
    })
    closeSessionJsonStreamAsync.mockResolvedValue(undefined)
    rewriteSessionJsonMetaAsync.mockResolvedValue(true)

    expect(
      await fs.readFileHead('/storage/emulated/0/BaiShou_Root/Personal/Sessions/s1.json', 32768)
    ).toBe('{"session":{"id":"s1"}}')
    expect(externalReadHeadStringAsync).toHaveBeenCalledWith(
      'file:///storage/emulated/0/BaiShou_Root/Personal/Sessions/s1.json',
      32768
    )

    expect(await fs.readFileHead('/data/user/0/com.example.app/files/s2.json', 4096)).toBe(
      '{"id":"s2"}'
    )
    expect(localReadHeadStringAsync).toHaveBeenCalledWith(
      '/data/user/0/com.example.app/files/s2.json',
      4096
    )

    expect(fs.canStreamSessionJson()).toBe(true)
    const header = await fs.openSessionJsonStream(
      '/storage/emulated/0/BaiShou_Root/Personal/Sessions/s-big.json'
    )
    expect(header?.handleId).toBe('h-1')
    const batch = await fs.readSessionJsonStreamBatch('h-1', 100, 3_000_000)
    expect(batch.count).toBe(1)
    expect(batch.done).toBe(true)
    await fs.closeSessionJsonStream('h-1')
    expect(closeSessionJsonStreamAsync).toHaveBeenCalledWith('h-1')

    expect(
      await fs.rewriteSessionJsonMeta(
        '/storage/emulated/0/BaiShou_Root/Personal/Sessions/s-big.json',
        'Personal',
        'vlt_pers'
      )
    ).toBe(true)
    expect(rewriteSessionJsonMetaAsync).toHaveBeenCalledWith(
      'file:///storage/emulated/0/BaiShou_Root/Personal/Sessions/s-big.json',
      'Personal',
      'vlt_pers'
    )
  })
})
