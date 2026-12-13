import { describe, it, expect, vi, beforeEach } from 'vitest'
import { SessionFileService } from '../session-file.service'

describe('SessionFileService', () => {
  let fileSystem: {
    writeFile: ReturnType<typeof vi.fn>
    mkdir: ReturnType<typeof vi.fn>
  }
  let service: SessionFileService

  beforeEach(() => {
    fileSystem = {
      writeFile: vi.fn().mockResolvedValue(undefined),
      mkdir: vi.fn().mockResolvedValue(undefined)
    }
    service = new SessionFileService(
      {
        getSessionsBaseDirectory: vi.fn().mockResolvedValue('/tmp/sessions')
      } as any,
      fileSystem as any
    )
  })

  it('writes compact JSON without pretty formatting', async () => {
    const payload = { session: { id: 's1' }, messages: [{ id: 'm1', parts: [] }] }
    await service.writeSession('s1', payload)

    expect(fileSystem.writeFile).toHaveBeenCalledTimes(1)
    const [, content] = fileSystem.writeFile.mock.calls[0]!
    expect(content).toBe(JSON.stringify(payload))
    expect(content).not.toContain('\n  ')
  })

  it('passes skipVersion: true when writing session main file through RawDataSourceManager', async () => {
    const rawWriteFile = vi.fn().mockResolvedValue({ contentHash: 'mockhash' })
    const svcWithRaw = new SessionFileService(
      {
        getSessionsBaseDirectory: vi.fn().mockResolvedValue('/tmp/sessions')
      } as any,
      {
        ...fileSystem,
        readdir: vi.fn().mockResolvedValue([])
      } as any,
      { writeFile: rawWriteFile } as any
    )

    const payload = { session: { id: 's-raw' }, messages: [{ id: 'm1', parts: [] }] }
    await svcWithRaw.writeSession('s-raw', payload)

    expect(rawWriteFile).toHaveBeenCalledTimes(1)
    expect(rawWriteFile).toHaveBeenCalledWith('session', 's-raw.json', JSON.stringify(payload), {
      skipVersion: true
    })
  })
})
