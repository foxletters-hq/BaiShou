import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileStat, IFileSystem } from '@baishou/core-mobile'
import { AUTO_HEAL_PERSONAL_SESSIONS_DONE_ROOTS_KEY } from '../../constants/storage'

const { mockStorageMap, mockGetItem, mockSetItem, mockRemoveItem } = vi.hoisted(() => {
  const storageMap = new Map<string, string>()
  return {
    mockStorageMap: storageMap,
    mockGetItem: vi.fn(async (key: string) => storageMap.get(key) ?? null),
    mockSetItem: vi.fn(async (key: string, value: string) => {
      storageMap.set(key, value)
    }),
    mockRemoveItem: vi.fn(async (key: string) => {
      storageMap.delete(key)
    })
  }
})

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (...args: [string]) => mockGetItem(...args),
    setItem: (...args: [string, string]) => mockSetItem(...args),
    removeItem: (...args: [string]) => mockRemoveItem(...args)
  }
}))

import {
  autoHealMobileDerivativeVaults,
  invalidateAutoHealRootCache,
  resetAutoHealMemoryStateForTest
} from '../mobile-vault-auto-heal.service'

class InMemoryTestFileSystem implements IFileSystem {
  private files = new Map<string, string>()
  private dirs = new Set<string>(['/root'])

  async exists(path: string): Promise<boolean> {
    const norm = path.replace(/\/+$/, '')
    return this.files.has(norm) || this.dirs.has(norm)
  }

  async mkdir(path: string): Promise<void> {
    const parts = path.split('/').filter(Boolean)
    let cur = ''
    for (const part of parts) {
      cur += `/${part}`
      this.dirs.add(cur)
    }
  }

  async readFile(path: string): Promise<string> {
    const content = this.files.get(path.replace(/\/+$/, ''))
    if (content === undefined) throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' })
    return content
  }

  async writeFile(path: string, data: string): Promise<void> {
    const norm = path.replace(/\/+$/, '')
    this.files.set(norm, data)
    const parent = norm.slice(0, norm.lastIndexOf('/'))
    if (parent) await this.mkdir(parent)
  }

  async appendFile(path: string, data: string): Promise<void> {
    const current = (await this.exists(path)) ? await this.readFile(path) : ''
    await this.writeFile(path, current + data)
  }

  async copyFile(src: string, dest: string): Promise<void> {
    await this.writeFile(dest, await this.readFile(src))
  }

  async unlink(path: string): Promise<void> {
    this.files.delete(path.replace(/\/+$/, ''))
  }

  async readdir(path: string): Promise<string[]> {
    const dir = path.replace(/\/+$/, '')
    const prefix = dir === '' ? '/' : `${dir}/`
    const entries = new Set<string>()
    for (const f of this.files.keys()) {
      if (f.startsWith(prefix)) {
        const seg = f.slice(prefix.length).split('/')[0]
        if (seg) entries.add(seg)
      }
    }
    for (const d of this.dirs) {
      if (d !== dir && d.startsWith(prefix)) {
        const seg = d.slice(prefix.length).split('/')[0]
        if (seg) entries.add(seg)
      }
    }
    return Array.from(entries)
  }

  async stat(path: string): Promise<FileStat> {
    const norm = path.replace(/\/+$/, '')
    if (this.files.has(norm)) {
      return {
        isFile: true,
        isDirectory: false,
        size: this.files.get(norm)!.length,
        mtimeMs: 1000
      }
    }
    if (this.dirs.has(norm)) {
      return { isFile: false, isDirectory: true }
    }
    throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' })
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    await this.writeFile(newPath, await this.readFile(oldPath))
    await this.unlink(oldPath)
  }

  async rm(path: string): Promise<void> {
    const norm = path.replace(/\/+$/, '')
    const prefix = `${norm}/`
    for (const f of Array.from(this.files.keys())) {
      if (f === norm || f.startsWith(prefix)) this.files.delete(f)
    }
    for (const d of Array.from(this.dirs)) {
      if (d === norm || d.startsWith(prefix)) this.dirs.delete(d)
    }
  }
}

describe('mobile-vault-auto-heal.service cache invalidation', () => {
  beforeEach(() => {
    resetAutoHealMemoryStateForTest()
    mockStorageMap.clear()
    mockGetItem.mockReset()
    mockSetItem.mockReset()
    mockRemoveItem.mockReset()
    mockGetItem.mockImplementation(async (key: string) => mockStorageMap.get(key) ?? null)
    mockSetItem.mockImplementation(async (key: string, value: string) => {
      mockStorageMap.set(key, value)
    })
    mockRemoveItem.mockImplementation(async (key: string) => {
      mockStorageMap.delete(key)
    })
  })

  it('re-runs full auto-heal scan after invalidateAutoHealRootCache instead of hitting stale clean-root cache', async () => {
    const fs = new InMemoryTestFileSystem()
    await fs.mkdir('/root/Personal/Sessions')
    await fs.writeFile(
      '/root/vault_registry.json',
      JSON.stringify([{ id: 'vlt_pers', name: 'Personal', path: '/root/Personal' }])
    )

    const readdirSpy = vi.spyOn(fs, 'readdir')

    // 1. 首次干净扫描完成，标记该存储根为干净缓存
    const first = await autoHealMobileDerivativeVaults({
      fileSystem: fs,
      storageRoot: '/root',
      activeVaultName: 'Personal'
    })
    expect(first.healed).toBe(false)

    // 2. 再次调用命中 cleanAutoHealRootsMemory 快路径，零目录扫描
    readdirSpy.mockClear()
    const second = await autoHealMobileDerivativeVaults({
      fileSystem: fs,
      storageRoot: '/root',
      activeVaultName: 'Personal'
    })
    expect(second.healed).toBe(false)
    expect(readdirSpy).not.toHaveBeenCalled()

    // 3. 模拟归档导入/切存储根：写入空壳衍生小窝与归属错位会话，并调用 invalidateAutoHealRootCache
    await fs.mkdir('/root/Personal77/Sessions')
    await fs.writeFile(
      '/root/Personal/Sessions/imported_stale.json',
      JSON.stringify({
        session: {
          id: 'imported_stale',
          title: '导入会话',
          vaultName: 'Personal77',
          assistantId: 'default'
        },
        messages: []
      })
    )
    invalidateAutoHealRootCache('/root')

    // 4. 下一次自愈不再命中旧干净缓存，成功删除空壳目录并清洗导入会话归属
    const third = await autoHealMobileDerivativeVaults({
      fileSystem: fs,
      storageRoot: '/root',
      activeVaultName: 'Personal'
    })
    expect(third.healed).toBe(true)
    expect(third.removedVaults).toEqual(['Personal77'])
    expect(await fs.exists('/root/Personal77')).toBe(false)
    const repaired = JSON.parse(await fs.readFile('/root/Personal/Sessions/imported_stale.json'))
    expect(repaired.session.vaultName).toBe('Personal')
    expect(repaired.session.vaultId).toBe('vlt_pers')
    expect(repaired.session.assistantId).toBe('latte')
  })

  it('does not let an in-flight pre-invalidation auto-heal poison clean-root cache after invalidateAutoHealRootCache', async () => {
    const fs = new InMemoryTestFileSystem()
    await fs.mkdir('/root/Personal')
    await fs.writeFile(
      '/root/vault_registry.json',
      JSON.stringify([{ id: 'vlt_pers', name: 'Personal', path: '/root/Personal' }])
    )

    let releaseReaddir!: (entries: string[]) => void
    const origReaddir = fs.readdir.bind(fs)
    const readdirSpy = vi.spyOn(fs, 'readdir').mockImplementationOnce(
      () =>
        new Promise<string[]>((resolve) => {
          releaseReaddir = resolve
        })
    )

    const inFlight = autoHealMobileDerivativeVaults({
      fileSystem: fs,
      storageRoot: '/root',
      activeVaultName: 'Personal'
    })

    // 扫描进行中触发归档导入/切根失效，随后磁盘出现空壳目录
    invalidateAutoHealRootCache('/root')
    await fs.mkdir('/root/Personal88/Sessions')
    releaseReaddir(['Personal', 'vault_registry.json'])
    await inFlight

    readdirSpy.mockImplementation(origReaddir)
    const afterInvalidation = await autoHealMobileDerivativeVaults({
      fileSystem: fs,
      storageRoot: '/root',
      activeVaultName: 'Personal'
    })
    expect(afterInvalidation.healed).toBe(true)
    expect(afterInvalidation.removedVaults).toEqual(['Personal88'])
  })

  it('serializes slow AsyncStorage clear ahead of subsequent auto-heal so newly persisted completion is never overwritten', async () => {
    const fs = new InMemoryTestFileSystem()
    await fs.mkdir('/rootA/Personal/Sessions')
    await fs.writeFile(
      '/rootA/vault_registry.json',
      JSON.stringify([{ id: 'vlt_pers', name: 'Personal', path: '/rootA/Personal' }])
    )
    await fs.writeFile(
      '/rootA/Personal/Sessions/s1.json',
      JSON.stringify({ session: { id: 's1', vaultName: 'Personal', vaultId: 'vlt_pers' } })
    )
    mockStorageMap.set(AUTO_HEAL_PERSONAL_SESSIONS_DONE_ROOTS_KEY, JSON.stringify(['/rootA']))

    let releaseSlowRemove!: () => void
    mockRemoveItem.mockImplementationOnce(
      (key: string) =>
        new Promise<void>((resolve) => {
          releaseSlowRemove = () => {
            mockStorageMap.delete(key)
            resolve()
          }
        })
    )

    const readFileSpy = vi.spyOn(fs, 'readFile')
    // 无参失效触发慢速异步 removeItem，紧接着立刻执行新一轮 auto-heal
    invalidateAutoHealRootCache()
    const healPromise = autoHealMobileDerivativeVaults({
      fileSystem: fs,
      storageRoot: '/rootA',
      activeVaultName: 'Personal'
    })

    // 等待微任务让慢速 removeItem 挂起，再放行
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(releaseSlowRemove).toBeTypeOf('function')
    releaseSlowRemove()

    await healPromise

    // 确认本轮确实重扫了 Personal/Sessions，且新写入的完成印记未被旧 removeItem 擦除
    expect(readFileSpy).toHaveBeenCalledWith('/rootA/Personal/Sessions/s1.json', 'utf8')
    const persistedRaw = mockStorageMap.get(AUTO_HEAL_PERSONAL_SESSIONS_DONE_ROOTS_KEY)
    expect(persistedRaw).toBeDefined()
    expect(JSON.parse(persistedRaw!)).toContain('/rootA')
  })

  it('resets forceRescanAllPersonalRoots after no-arg invalidation completes so other persisted clean roots are not permanently bypassed or wiped', async () => {
    const fs = new InMemoryTestFileSystem()
    await fs.mkdir('/rootA/Personal/Sessions')
    await fs.mkdir('/rootB/Personal/Sessions')
    await fs.writeFile(
      '/rootA/vault_registry.json',
      JSON.stringify([{ id: 'vlt_a', name: 'Personal', path: '/rootA/Personal' }])
    )
    await fs.writeFile(
      '/rootB/vault_registry.json',
      JSON.stringify([{ id: 'vlt_b', name: 'Personal', path: '/rootB/Personal' }])
    )
    await fs.writeFile(
      '/rootB/Personal/Sessions/sb1.json',
      JSON.stringify({ session: { id: 'sb1', vaultName: 'Personal', vaultId: 'vlt_b' } })
    )

    // 1. 无参失效清空旧记录后，对 rootA 完成一次自愈
    invalidateAutoHealRootCache()
    await autoHealMobileDerivativeVaults({
      fileSystem: fs,
      storageRoot: '/rootA',
      activeVaultName: 'Personal'
    })

    // 2. 模拟持久化存储中已有干净根 rootB（且未再次失效）；切到 rootB 时应正常命中持久化记录，不再被锁死在 forceRescanAllPersonalRoots
    mockStorageMap.set(
      AUTO_HEAL_PERSONAL_SESSIONS_DONE_ROOTS_KEY,
      JSON.stringify(['/rootA', '/rootB'])
    )
    const readFileSpy = vi.spyOn(fs, 'readFile')
    await autoHealMobileDerivativeVaults({
      fileSystem: fs,
      storageRoot: '/rootB',
      activeVaultName: 'Personal'
    })
    const rootBSessionReads = readFileSpy.mock.calls.filter(([p]) =>
      String(p).includes('/rootB/Personal/Sessions/')
    )
    expect(rootBSessionReads).toHaveLength(0)

    // 3. 再对第三个根 rootC 执行自愈完成写入时，应保留已持久化的 rootA / rootB 记录而非覆盖抹除
    await fs.mkdir('/rootC/Personal/Sessions')
    await fs.writeFile(
      '/rootC/vault_registry.json',
      JSON.stringify([{ id: 'vlt_c', name: 'Personal', path: '/rootC/Personal' }])
    )
    await autoHealMobileDerivativeVaults({
      fileSystem: fs,
      storageRoot: '/rootC',
      activeVaultName: 'Personal'
    })
    const persisted = JSON.parse(
      mockStorageMap.get(AUTO_HEAL_PERSONAL_SESSIONS_DONE_ROOTS_KEY) ?? '[]'
    ) as string[]
    expect(persisted).toEqual(expect.arrayContaining(['/rootA', '/rootB', '/rootC']))
  })
})
