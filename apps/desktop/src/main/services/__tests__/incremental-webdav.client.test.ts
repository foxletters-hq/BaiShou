import { describe, it, expect, vi, beforeEach } from 'vitest'
import { IncrementalWebDavClient } from '../incremental-webdav.client'

function createMockWebDavClient() {
  return {
    getDirectoryContents: vi.fn(),
    putFileContents: vi.fn(),
    createReadStream: vi.fn(),
    deleteFile: vi.fn(),
    moveFile: vi.fn(),
    createDirectory: vi.fn(),
    stat: vi.fn()
  }
}

describe('IncrementalWebDavClient.listFiles', () => {
  let mockClient: ReturnType<typeof createMockWebDavClient>

  beforeEach(() => {
    mockClient = createMockWebDavClient()
  })

  it('uses shallow recursive PROPFIND instead of deep listing', async () => {
    mockClient.getDirectoryContents.mockImplementation(async (dir: string) => {
      if (dir === 'memories_sync') {
        return [
          { type: 'directory', filename: 'memories_sync/Personal' },
          {
            type: 'file',
            filename: 'memories_sync/vault_registry.json',
            basename: 'vault_registry.json',
            size: 10
          }
        ]
      }
      if (dir === 'memories_sync/Personal') {
        return [
          {
            type: 'file',
            filename: 'memories_sync/Personal/Journals/a.md',
            basename: 'a.md',
            size: 5,
            lastmod: '2026-01-01T00:00:00Z'
          }
        ]
      }
      return []
    })

    const client = new IncrementalWebDavClient('https://dav.example.com', 'u', 'p', 'memories_sync')
    ;(client as any).client = mockClient
    client.setVaultPath('/vaults')

    const records = await client.listFiles()

    expect(mockClient.getDirectoryContents).toHaveBeenCalledWith('memories_sync', { deep: false })
    expect(mockClient.getDirectoryContents).toHaveBeenCalledWith('memories_sync/Personal', {
      deep: false
    })
    expect(mockClient.getDirectoryContents).not.toHaveBeenCalledWith(expect.anything(), {
      deep: true
    })
    expect(records.map((r) => r.filename).sort()).toEqual([
      'Personal/Journals/a.md',
      'vault_registry.json'
    ])
  })

  it('throws when root path prefix is missing', async () => {
    mockClient.getDirectoryContents.mockRejectedValue({ status: 404, message: '404' })

    const client = new IncrementalWebDavClient('https://dav.example.com', 'u', 'p', 'memories_sync')
    ;(client as any).client = mockClient

    await expect(client.listFiles()).rejects.toThrow(/404|路径前缀/)
  })

  it('does not create directories while listing', async () => {
    mockClient.getDirectoryContents.mockResolvedValue([])

    const client = new IncrementalWebDavClient('https://dav.example.com', 'u', 'p', 'memories_sync')
    ;(client as any).client = mockClient

    await client.listFiles()
    expect(mockClient.createDirectory).not.toHaveBeenCalled()
  })

  it('recurses into subdirs when server returns absolute paths', async () => {
    mockClient.getDirectoryContents.mockImplementation(async (dir: string) => {
      if (dir === 'memories_sync') {
        return [
          { type: 'directory', filename: '/dav/memories_sync/Personal' },
          {
            type: 'file',
            filename: '/dav/memories_sync/vault_registry.json',
            basename: 'vault_registry.json',
            size: 10
          }
        ]
      }
      if (dir === 'memories_sync/Personal') {
        return [
          {
            type: 'file',
            filename: '/dav/memories_sync/Personal/Journals/a.md',
            basename: 'a.md',
            size: 5,
            lastmod: '2026-01-01T00:00:00Z'
          }
        ]
      }
      return []
    })

    const client = new IncrementalWebDavClient('https://dav.example.com', 'u', 'p', 'memories_sync')
    ;(client as any).client = mockClient

    const records = await client.listFiles()

    expect(mockClient.getDirectoryContents).toHaveBeenCalledWith('memories_sync/Personal', {
      deep: false
    })
    expect(records.map((r) => r.filename).sort()).toEqual([
      'Personal/Journals/a.md',
      'vault_registry.json'
    ])
  })

  it('recurses when server returns full URLs in PROPFIND', async () => {
    mockClient.getDirectoryContents.mockImplementation(async (dir: string) => {
      if (dir === 'memories_sync') {
        return [
          {
            type: 'directory',
            filename: 'https://dav.example.com/dav/memories_sync/Personal'
          }
        ]
      }
      if (dir === 'memories_sync/Personal') {
        return [
          {
            type: 'file',
            filename: 'https://dav.example.com/dav/memories_sync/Personal/a.md',
            size: 1
          }
        ]
      }
      return []
    })

    const client = new IncrementalWebDavClient('https://dav.example.com', 'u', 'p', 'memories_sync')
    ;(client as any).client = mockClient

    const records = await client.listFiles()

    expect(mockClient.getDirectoryContents).toHaveBeenCalledWith('memories_sync/Personal', {
      deep: false
    })
    expect(records.map((r) => r.filename)).toEqual(['Personal/a.md'])
  })

  it('decodes percent-encoded filenames from PROPFIND', async () => {
    mockClient.getDirectoryContents.mockImplementation(async (dir: string) => {
      if (dir === 'memories_sync') {
        return [
          {
            type: 'file',
            filename: '/dav/memories_sync/Personal/%E6%97%A5%E8%AE%B0.md',
            size: 3
          }
        ]
      }
      return []
    })

    const client = new IncrementalWebDavClient('https://dav.example.com', 'u', 'p', 'memories_sync')
    ;(client as any).client = mockClient

    const records = await client.listFiles()
    expect(records.map((r) => r.filename)).toEqual(['Personal/日记.md'])
  })

  it('ignores parent directory entries to avoid listing storms', async () => {
    let personalCalls = 0
    mockClient.getDirectoryContents.mockImplementation(async (dir: string) => {
      if (dir === 'memories_sync' || dir === 'memories_sync/') {
        return [
          { type: 'directory', filename: 'memories_sync' },
          { type: 'directory', filename: 'memories_sync/' },
          { type: 'directory', filename: 'memories_sync/Personal' },
          { type: 'directory', filename: 'memories_sync/Personal81' }
        ]
      }
      if (dir === 'memories_sync/Personal') {
        personalCalls += 1
        return [
          // 恶意/异常响应：把父目录也塞进来
          { type: 'directory', filename: 'memories_sync' },
          { type: 'directory', filename: 'memories_sync/Personal/' },
          {
            type: 'file',
            filename: 'memories_sync/Personal/a.md',
            basename: 'a.md',
            size: 1
          }
        ]
      }
      if (dir === 'memories_sync/Personal81') {
        return []
      }
      return []
    })

    const client = new IncrementalWebDavClient('https://dav.example.com', 'u', 'p', 'memories_sync')
    ;(client as any).client = mockClient

    const records = await client.listFiles()
    expect(personalCalls).toBe(1)
    expect(mockClient.getDirectoryContents).toHaveBeenCalledWith('memories_sync', { deep: false })
    expect(mockClient.getDirectoryContents).toHaveBeenCalledWith('memories_sync/Personal', {
      deep: false
    })
    expect(mockClient.getDirectoryContents).toHaveBeenCalledWith('memories_sync/Personal81', {
      deep: false
    })
    // 不应因父目录回环而反复列举 root
    const rootCalls = mockClient.getDirectoryContents.mock.calls.filter(
      (call) => call[0] === 'memories_sync' || call[0] === 'memories_sync/'
    )
    expect(rootCalls).toHaveLength(1)
    expect(records.map((r) => r.filename)).toEqual(['Personal/a.md'])
  })

  it('creates nested path prefix segments on upload, not on list', async () => {
    mockClient.getDirectoryContents.mockResolvedValue([])
    mockClient.putFileContents.mockResolvedValue(undefined)
    mockClient.stat.mockResolvedValue({ size: 0 })

    const client = new IncrementalWebDavClient(
      'https://dav.example.com',
      'u',
      'p',
      'apps/baishou/sync'
    )
    ;(client as any).client = mockClient
    client.setVaultPath('/vaults')

    await client.listFiles()
    expect(mockClient.createDirectory).not.toHaveBeenCalled()

    // uploadFile will ensureBasePath — use a tiny empty file via mocked fs would be heavy;
    // call ensureBasePath indirectly by invoking private through upload after stubbing fs.
    await (client as any).ensureBasePath()
    expect(mockClient.createDirectory).toHaveBeenCalledWith('apps')
    expect(mockClient.createDirectory).toHaveBeenCalledWith('apps/baishou')
    expect(mockClient.createDirectory).toHaveBeenCalledWith('apps/baishou/sync')
  })

  it('auto-creates missing nested prefix on initial 404 and re-lists successfully', async () => {
    let created = false
    mockClient.createDirectory.mockImplementation(async (dir: string) => {
      if (dir === 'apps/baishou/sync') created = true
    })
    mockClient.getDirectoryContents.mockImplementation(async (dir: string) => {
      if (dir === 'apps/baishou/sync' && !created) {
        throw { status: 404, message: '404 Not Found' }
      }
      return []
    })

    const client = new IncrementalWebDavClient(
      'https://dav.example.com//dav///',
      'u',
      'p',
      '///apps\\\\baishou//sync///'
    )
    ;(client as any).client = mockClient

    const records = await client.listFiles()
    expect(records).toEqual([])
    expect(mockClient.createDirectory).toHaveBeenCalledWith('apps')
    expect(mockClient.createDirectory).toHaveBeenCalledWith('apps/baishou')
    expect(mockClient.createDirectory).toHaveBeenCalledWith('apps/baishou/sync')
    expect(mockClient.getDirectoryContents).toHaveBeenCalledTimes(2)
  })

  it('rethrows auth error when auto-creating missing prefix lacks write permission', async () => {
    mockClient.getDirectoryContents.mockRejectedValue({ status: 404, message: '404' })
    mockClient.createDirectory.mockRejectedValue({ status: 403, message: '403 Forbidden' })

    const client = new IncrementalWebDavClient('https://dav.example.com', 'u', 'p', 'memories_sync')
    ;(client as any).client = mockClient

    await expect(client.listFiles()).rejects.toThrow(/403/)
  })

  it('supports root-slash prefix without calling createDirectory on 404 and strips URL pathname', async () => {
    mockClient.getDirectoryContents.mockImplementation(async (dir: string) => {
      if (dir === '/') {
        return [
          {
            type: 'file',
            filename: '/dav/Personal/Journals/a.md',
            basename: 'a.md',
            size: 7
          }
        ]
      }
      return []
    })

    const client = new IncrementalWebDavClient('https://dav.example.com/dav///', 'u', 'p', '///')
    ;(client as any).client = mockClient

    const records = await client.listFiles()
    expect(mockClient.getDirectoryContents).toHaveBeenCalledWith('/', { deep: false })
    expect(records.map((r) => r.filename)).toEqual(['Personal/Journals/a.md'])

    mockClient.getDirectoryContents.mockRejectedValueOnce({ status: 404, message: '404' })
    await expect(client.listFiles()).rejects.toThrow(/404|路径前缀/)
    expect(mockClient.createDirectory).not.toHaveBeenCalled()
  })
})
