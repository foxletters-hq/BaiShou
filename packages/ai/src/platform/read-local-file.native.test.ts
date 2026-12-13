import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearLocalFileReader, registerLocalFileReader } from './local-file-reader.registry'
import { readLocalTextFile } from './read-local-file.native'

describe('read-local-file.native readLocalTextFile', () => {
  afterEach(() => {
    clearLocalFileReader()
  })

  it('prefers native readText when provided by mobile reader, bypassing base64 decode', async () => {
    const readBase64 = vi.fn(async () => 'should-not-be-called')
    const readText = vi.fn(async (_path: string, _maxBytes?: number) => '原生直读的中文内容 🚀')
    registerLocalFileReader({ readBase64, readText })

    const result = await readLocalTextFile('/vault/Attachments/s1/notes.txt', 1024)
    expect(result).toBe('原生直读的中文内容 🚀')
    expect(readText).toHaveBeenCalledWith('/vault/Attachments/s1/notes.txt', 1024)
    expect(readBase64).not.toHaveBeenCalled()
  })

  it('falls back to fast chunked UTF-8 decoder when readText is absent or throws', async () => {
    const sample = 'Hello 世界! 测试长文本与 Emoji 😊🎉\n'.repeat(200)
    const base64 = Buffer.from(sample, 'utf8').toString('base64')
    const readText = vi.fn(async () => {
      throw new Error('native readText unavailable')
    })
    const readBase64 = vi.fn(async () => base64)
    registerLocalFileReader({ readBase64, readText })

    const decoded = await readLocalTextFile('/vault/Attachments/s1/fallback.txt')
    expect(decoded).toBe(sample)
    expect(readBase64).toHaveBeenCalledTimes(1)
  })
})
