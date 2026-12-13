import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { IStoragePathService } from '../../vault/storage-path.types'
import { AttachmentEmojiOps } from '../attachment-manager.emoji'

describe('AttachmentEmojiOps', () => {
  let sandboxDir = ''
  let stickerRoot = ''
  let ops: AttachmentEmojiOps

  beforeEach(async () => {
    sandboxDir = await mkdtemp(path.join(os.tmpdir(), 'baishou-sticker-ops-'))
    stickerRoot = path.join(sandboxDir, 'Attachments', 'emojis')
    await mkdir(stickerRoot, { recursive: true })

    const stubPaths = {
      getEmojisDirectory: async () => stickerRoot
    } as unknown as IStoragePathService

    ops = new AttachmentEmojiOps(stubPaths)
  })

  afterEach(async () => {
    if (sandboxDir) {
      await rm(sandboxDir, { recursive: true, force: true })
    }
  })

  it('archives base64 data URLs and resolves local:// sticker URIs', async () => {
    const payload = Buffer.from('fake-png-sticker').toString('base64')
    const imported = await ops.importEmoji(`data:image/png;base64,${payload}`)

    expect(imported.error).toBeNull()
    expect(imported.originalName).toMatch(/^emoji_\d+$/)
    expect(imported.relativePath).toMatch(/^emojis\/emoji_\d+\.png$/)

    const localUri = await ops.resolveEmojiPath(imported.relativePath)
    expect(localUri.startsWith('local:///')).toBe(true)

    const storedBytes = await readFile(
      path.join(stickerRoot, path.basename(imported.relativePath)),
      'utf8'
    )
    expect(storedBytes).toBe('fake-png-sticker')

    await expect(ops.importEmoji(localUri)).resolves.toEqual({
      relativePath: imported.relativePath,
      originalName: '',
      error: null
    })
  })

  it('copies external sticker files, detects duplicate filenames, lists catalog, and deletes cleanly', async () => {
    const extPath = path.join(sandboxDir, 'wave.webp')
    await writeFile(extPath, 'webp-sticker-bytes', 'utf8')

    const imported = await ops.importEmoji(extPath)
    expect(imported.error).toBeNull()
    expect(imported.originalName).toBe('wave')
    expect(imported.relativePath).toBe('emojis/wave.webp')

    const otherSameNameDir = path.join(sandboxDir, 'dup')
    await mkdir(otherSameNameDir, { recursive: true })
    const dupPath = path.join(otherSameNameDir, 'wave.webp')
    await writeFile(dupPath, 'different-bytes', 'utf8')
    const dupResult = await ops.importEmoji(dupPath)
    expect(dupResult.error).toBeTruthy()

    const flatList = await ops.listEmojis()
    expect(flatList).toEqual(['emojis/wave.webp'])

    const catalog = await ops.listEmojiAttachmentFiles()
    expect(catalog).toHaveLength(1)
    expect(catalog[0]?.relativePath).toBe('emojis/wave.webp')

    await expect(ops.deleteEmoji('emojis/wave.webp')).resolves.toBe(true)
    await expect(ops.listEmojis()).resolves.toEqual([])
  })

  it('rejects missing files and confines path resolution to the emojis directory', async () => {
    const outsideSecret = path.join(sandboxDir, 'outside.png')
    await writeFile(outsideSecret, 'secret', 'utf8')

    const missing = await ops.importEmoji(path.join(sandboxDir, 'missing.gif'))
    expect(missing.error).toBeTruthy()
    expect(missing.relativePath).toBe('')

    await expect(ops.resolveEmojiPath('emojis/non_existent.png')).rejects.toThrow(
      'EMOJI_FILE_NOT_FOUND'
    )
    await expect(ops.resolveEmojiPath('emojis/../../outside.png')).rejects.toThrow(
      'EMOJI_FILE_NOT_FOUND'
    )
    await expect(ops.deleteEmoji('emojis/../../outside.png')).resolves.toBe(false)
    await expect(readFile(outsideSecret, 'utf8')).resolves.toBe('secret')
  })
})
