import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { IStoragePathService } from '../../vault/storage-path.types'
import { AttachmentBackgroundOps } from '../attachment-manager.background'

describe('AttachmentBackgroundOps', () => {
  let sandboxDir = ''
  let poolDir = ''
  let ops: AttachmentBackgroundOps

  beforeEach(async () => {
    sandboxDir = await mkdtemp(path.join(os.tmpdir(), 'baishou-wallpaper-ops-'))
    poolDir = path.join(sandboxDir, 'Attachments', 'backgrounds')
    const { mkdir } = await import('node:fs/promises')
    await mkdir(poolDir, { recursive: true })

    const stubPaths = {
      getChatBackgroundsDirectory: async () => poolDir
    } as unknown as IStoragePathService

    ops = new AttachmentBackgroundOps(stubPaths)
  })

  afterEach(async () => {
    if (sandboxDir) {
      await rm(sandboxDir, { recursive: true, force: true })
    }
  })

  it('keeps existing relative wallpaper keys untouched', async () => {
    await expect(ops.importBackground('backgrounds/bg_sample.webp')).resolves.toBe(
      'backgrounds/bg_sample.webp'
    )
    await expect(ops.importBackground('')).resolves.toBe('')
  })

  it('archives base64 data URLs and resolves local:// preview URIs', async () => {
    const payload = Buffer.from('fake-jpeg-binary').toString('base64')
    const storedKey = await ops.importBackground(`data:image/jpeg;base64,${payload}`)

    expect(storedKey).toMatch(/^backgrounds\/bg_\d+\.jpg$/)
    const resolvedUri = await ops.resolveBackgroundPath(storedKey)
    expect(resolvedUri.startsWith('local:///')).toBe(true)

    const savedBytes = await readFile(path.join(poolDir, path.basename(storedKey)), 'utf8')
    expect(savedBytes).toBe('fake-jpeg-binary')

    await expect(ops.importBackground(resolvedUri)).resolves.toBe(storedKey)
  })

  it('copies external image files and returns empty string when file is missing', async () => {
    const externalFile = path.join(sandboxDir, 'forest.png')
    await writeFile(externalFile, 'png-bytes', 'utf8')

    const imported = await ops.importBackground(externalFile)
    expect(imported).toMatch(/^backgrounds\/bg_\d+\.png$/)

    const missing = await ops.importBackground(path.join(sandboxDir, 'ghost.png'))
    expect(missing).toBe('')
  })

  it('throws BACKGROUND_FILE_NOT_FOUND when resolving missing relative key', async () => {
    await expect(ops.resolveBackgroundPath('backgrounds/not_here.jpg')).rejects.toThrow(
      'BACKGROUND_FILE_NOT_FOUND'
    )
  })
})
