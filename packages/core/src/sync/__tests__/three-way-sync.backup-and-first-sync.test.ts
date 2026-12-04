import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { S3SyncConfig } from '@baishou/shared'
import type { ICloudSyncClient, SyncRecord } from '../../network/cloud-sync.interface'
import type { IStoragePathService } from '../../vault/storage-path.types'
import { createNodeFileSystem } from '../../fs/create-node-file-system'
import { FsVersionManager } from '../version-manager.fs.service'
import { ThreeWaySyncService, type SyncLocalFileBackupReason } from '../three-way-sync.service'

class InMemoryCloudClient implements ICloudSyncClient {
  private readonly store = new Map<string, { content: Buffer; lastModified: Date }>()

  setVaultPath(_vaultPath: string): void {}

  seed(relPath: string, content: string, mtimeMs: number): void {
    this.store.set(relPath.replace(/\\/g, '/'), {
      content: Buffer.from(content, 'utf8'),
      lastModified: new Date(mtimeMs)
    })
  }

  readText(relPath: string): string | null {
    const entry = this.store.get(relPath.replace(/\\/g, '/'))
    return entry ? entry.content.toString('utf8') : null
  }

  async uploadFile(localPath: string, remotePath: string): Promise<void> {
    const buf = await fs.promises.readFile(localPath)
    const stat = await fs.promises.stat(localPath)
    this.store.set(remotePath.replace(/\\/g, '/'), {
      content: buf,
      lastModified: new Date(stat.mtimeMs)
    })
  }

  async downloadFile(remotePath: string, localPath: string): Promise<void> {
    const entry = this.store.get(remotePath.replace(/\\/g, '/'))
    if (!entry) throw new Error(`NotFound: ${remotePath}`)
    await fs.promises.mkdir(path.dirname(localPath), { recursive: true })
    await fs.promises.writeFile(localPath, entry.content)
  }

  async listFiles(): Promise<SyncRecord[]> {
    return Array.from(this.store.entries()).map(([filename, entry]) => ({
      filename,
      sizeInBytes: entry.content.byteLength,
      lastModified: entry.lastModified,
      managed: true
    }))
  }

  async deleteFile(remotePath: string): Promise<void> {
    this.store.delete(remotePath.replace(/\\/g, '/'))
  }

  async renameFile(oldFilename: string, newFilename: string): Promise<void> {
    const oldKey = oldFilename.replace(/\\/g, '/')
    const entry = this.store.get(oldKey)
    if (!entry) return
    this.store.delete(oldKey)
    this.store.set(newFilename.replace(/\\/g, '/'), entry)
  }
}

describe('ThreeWaySyncService first-sync flag and pre-overwrite local history backup', () => {
  let tempRoot = ''
  let activeVaultDir = ''
  let secondVaultDir = ''

  beforeEach(async () => {
    tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'baishou-sync-backup-'))
    activeVaultDir = path.join(tempRoot, 'DemoSpace')
    secondVaultDir = path.join(tempRoot, 'SecondSpace')
    await fs.promises.mkdir(path.join(activeVaultDir, 'Journals', '2026', '11'), {
      recursive: true
    })
    await fs.promises.mkdir(path.join(secondVaultDir, 'Journals', '2026', '11'), {
      recursive: true
    })
    await fs.promises.writeFile(
      path.join(tempRoot, 'vault_registry.json'),
      JSON.stringify([
        { id: 'v-demo', name: 'DemoSpace' },
        { id: 'v-second', name: 'SecondSpace' }
      ]),
      'utf8'
    )
  })

  afterEach(async () => {
    if (tempRoot) {
      await fs.promises.rm(tempRoot, { recursive: true, force: true })
    }
  })

  it('marks first planSync as isFirstSync, backs up local diary before conflict overwrite via hook & FsVersionManager, and clears isFirstSync on subsequent plans', async () => {
    const cloud = new InMemoryCloudClient()
    const activeRel = 'DemoSpace/Journals/2026/11/2026-11-13.md'
    const secondRel = 'SecondSpace/Journals/2026/11/2026-11-14.md'
    const activeFull = path.join(tempRoot, activeRel)
    const secondFull = path.join(tempRoot, secondRel)

    const localOldContent = '---\ndate: 2026-11-13\n---\n\n本地旧版本内容'
    const remoteNewContent = '---\ndate: 2026-11-13\n---\n\n云端最新版本内容'
    const secondOldContent = '---\ndate: 2026-11-14\n---\n\n非活跃小窝本地旧内容'
    const secondNewContent = '---\ndate: 2026-11-14\n---\n\n非活跃小窝云端新内容'

    const oldMs = Date.now() - 60_000
    const newMs = Date.now() - 5_000
    await fs.promises.writeFile(activeFull, localOldContent, 'utf8')
    await fs.promises.utimes(activeFull, oldMs / 1000, oldMs / 1000)
    await fs.promises.writeFile(secondFull, secondOldContent, 'utf8')
    await fs.promises.utimes(secondFull, oldMs / 1000, oldMs / 1000)

    cloud.seed(activeRel, remoteNewContent, newMs)
    cloud.seed(secondRel, secondNewContent, newMs)
    cloud.seed(
      '.baishou/manifest.json',
      JSON.stringify({
        version: 2,
        updatedAt: newMs,
        deviceId: 'other-device',
        files: {
          [activeRel]: {
            hash: 'remote-hash-1',
            size: remoteNewContent.length,
            lastModified: newMs
          },
          [secondRel]: { hash: 'remote-hash-2', size: secondNewContent.length, lastModified: newMs }
        }
      }),
      newMs
    )

    const pathService = {
      getRootDirectory: async () => tempRoot,
      getActiveVaultPath: async () => activeVaultDir
    } as unknown as IStoragePathService

    const versionManager = new FsVersionManager(pathService, createNodeFileSystem())
    const capturedBeforeOverwrite: Array<{
      relPath: string
      reason: SyncLocalFileBackupReason
      contentBeforeOverwrite: string
    }> = []

    const service = new ThreeWaySyncService(
      pathService,
      cloud,
      'desktop-test',
      versionManager,
      undefined,
      async ({ relPath, fullPath, reason }) => {
        const contentBeforeOverwrite = await fs.promises.readFile(fullPath, 'utf8')
        capturedBeforeOverwrite.push({ relPath, reason, contentBeforeOverwrite })
      }
    )

    const config: Partial<S3SyncConfig> = {
      enabled: true,
      target: 's3',
      endpoint: 'https://example.invalid',
      region: 'auto',
      bucket: 'demo',
      path: '',
      accessKey: 'ak',
      secretKey: 'sk',
      maxDivergencePercent: 100
    }
    await service.updateConfig(config)

    const firstPlan = await service.planSync({
      registeredVaults: ['DemoSpace', 'SecondSpace'],
      diskVaultNames: ['DemoSpace', 'SecondSpace'],
      activeVaultName: 'DemoSpace'
    })
    expect(firstPlan.isFirstSync).toBe(true)
    expect(firstPlan.items.some((item) => item.filePath === activeRel)).toBe(true)

    const syncRes = await service.sync()
    expect(syncRes.conflicted).toContain(activeRel)
    expect(syncRes.conflicted).toContain(secondRel)

    // 确认覆盖后磁盘已经是云端最新内容
    expect(await fs.promises.readFile(activeFull, 'utf8')).toBe(remoteNewContent)
    expect(await fs.promises.readFile(secondFull, 'utf8')).toBe(secondNewContent)

    // 确认 onBeforeOverwriteLocalFile 在覆盖前拿到旧本地原文
    const activeHook = capturedBeforeOverwrite.find((entry) => entry.relPath === activeRel)
    expect(activeHook?.reason).toBe('conflict')
    expect(activeHook?.contentBeforeOverwrite).toBe(localOldContent)

    const secondHook = capturedBeforeOverwrite.find((entry) => entry.relPath === secondRel)
    expect(secondHook?.reason).toBe('conflict')
    expect(secondHook?.contentBeforeOverwrite).toBe(secondOldContent)

    // 确认 FsVersionManager 成功在活跃小窝 .versions/ 写下备份（修复了原绝对路径 EEXIST 静默吞错 Bug）
    const versions = await versionManager.getVersions('Journals/2026/11/2026-11-13.md')
    expect(versions.length).toBeGreaterThanOrEqual(1)

    // 确认跨小窝冲突文件也落盘到 .baishou/sync-conflict-backups/
    const crossVaultBackups = await fs.promises.readdir(
      path.join(tempRoot, '.baishou', 'sync-conflict-backups')
    )
    expect(crossVaultBackups.some((f) => f.includes('2026-11-14.md'))).toBe(true)

    // 第二次规划不再视为首次同步
    const secondPlan = await service.planSync({
      registeredVaults: ['DemoSpace', 'SecondSpace'],
      diskVaultNames: ['DemoSpace', 'SecondSpace'],
      activeVaultName: 'DemoSpace'
    })
    expect(secondPlan.isFirstSync).toBeFalsy()
  })
})
