import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mergeDesktopJsonlConflict } from '../three-way-sync.jsonl'
import type { ICloudSyncClient } from '../../network/cloud-sync.interface'

describe('mergeDesktopJsonlConflict', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'baishou-jsonl-merge-'))
  })

  afterEach(async () => {
    await fs.promises.rm(tmpDir, { recursive: true, force: true })
  })

  it('writes merged shard to fullPath vault directory and omits non-UTF8 localEntry hash on upload', async () => {
    const relPath = 'WorkVault/Memory/2026-07.jsonl'
    const fullPath = path.join(tmpDir, relPath)
    await fs.promises.mkdir(path.dirname(fullPath), { recursive: true })
    await fs.promises.writeFile(
      fullPath,
      `${JSON.stringify({ id: 'm1', updatedAt: 10, content: '本地中文记忆' })}\n`,
      'utf8'
    )

    const replaceMonthlyJsonlShard = vi.fn(async () => true)
    const uploadFile = vi.fn(async () => undefined)
    const backupFile = vi.fn(async () => undefined)
    const cloudClient = {
      downloadFile: vi.fn(async (_rel: string, dest: string) => {
        await fs.promises.writeFile(
          dest,
          `${JSON.stringify({ id: 'm2', updatedAt: 20, content: '远端中文记忆' })}\n`,
          'utf8'
        )
      })
    } as unknown as ICloudSyncClient

    const ok = await mergeDesktopJsonlConflict({
      relPath,
      remoteRevision: 7,
      resolveSyncFullPath: async () => fullPath,
      cloudClient,
      uploadFile,
      backupFile,
      getRawDataSourceManager: () =>
        ({
          replaceMonthlyJsonlShard
        }) as never
    })

    expect(ok).toBe(true)
    expect(replaceMonthlyJsonlShard).not.toHaveBeenCalled()
    const mergedDisk = await fs.promises.readFile(fullPath, 'utf8')
    expect(mergedDisk).toContain('本地中文记忆')
    expect(mergedDisk).toContain('远端中文记忆')
    expect(uploadFile).toHaveBeenCalledTimes(1)
    expect(uploadFile).toHaveBeenCalledWith(relPath, {
      remoteEntry: { hash: '', size: 0, lastModified: 0, revision: 7 }
    })
  })
})
