import { describe, expect, it } from 'vitest'
import {
  DIAGNOSTIC_MAX_FILE_BYTES,
  DIAGNOSTIC_MAX_MEMORY_ENTRIES,
  DIAGNOSTIC_MAX_ROTATED_FILES,
  DIAGNOSTIC_RETENTION_MAX_AGE_MS,
  DiagnosticLogBuffer,
  assembleDiagnosticExportChunks,
  buildDiagnosticExportFileName,
  formatDiagnosticLogEntry,
  getRotatedDiagnosticLogFileName,
  isDiagnosticLogExpired,
  parseRotatedDiagnosticLogIndex,
  serializeDiagnosticArg,
  serializeDiagnosticArgs,
  shouldRotateDiagnosticLog,
  trimDiagnosticEntries,
  trimDiagnosticText
} from '../desktop-diagnostic-log.util'

describe('desktop-diagnostic-log.util', () => {
  it('exposes expanded retention policy constants', () => {
    expect(DIAGNOSTIC_MAX_MEMORY_ENTRIES).toBe(5000)
    expect(DIAGNOSTIC_MAX_FILE_BYTES).toBe(5 * 1024 * 1024)
    expect(DIAGNOSTIC_MAX_ROTATED_FILES).toBe(10)
    expect(DIAGNOSTIC_RETENTION_MAX_AGE_MS).toBe(30 * 24 * 60 * 60 * 1000)
  })

  it('formats entries with ISO timestamp and level', () => {
    const line = formatDiagnosticLogEntry({
      ts: Date.UTC(2026, 5, 28, 2, 30, 0),
      level: 'warn',
      message: 'hello'
    })
    expect(line).toContain('[WARN] hello')
    expect(line).toContain('2026-06-28T02:30:00.000Z')
  })

  it('trims memory entries to max size', () => {
    const items = Array.from({ length: 5 }, (_, index) => ({
      ts: index,
      level: 'info' as const,
      message: String(index)
    }))
    expect(trimDiagnosticEntries(items, 3).map((item) => item.message)).toEqual(['2', '3', '4'])
  })

  it('trims persisted text by length', () => {
    expect(trimDiagnosticText('abcdef', 4)).toBe('cdef')
  })

  it('serializes errors and objects safely', () => {
    expect(serializeDiagnosticArg(new Error('boom'))).toContain('Error: boom')
    expect(serializeDiagnosticArgs(['a', 1])).toBe('a 1')
  })

  it('keeps unflushed entries until markFlushed', () => {
    const buffer = new DiagnosticLogBuffer(10)
    buffer.append('info', 'one')
    expect(buffer.getUnflushedFormattedLines()).toHaveLength(1)
    buffer.markFlushed()
    expect(buffer.getUnflushedFormattedLines()).toHaveLength(0)
    expect(buffer.peekAllFormattedLines()).toHaveLength(1)
  })

  it('computes rotated log filenames and parses indices', () => {
    expect(getRotatedDiagnosticLogFileName(1)).toBe('baishou_diagnostic.1.log')
    expect(getRotatedDiagnosticLogFileName(10)).toBe('baishou_diagnostic.10.log')
    expect(parseRotatedDiagnosticLogIndex('baishou_diagnostic.3.log')).toBe(3)
    expect(parseRotatedDiagnosticLogIndex('baishou_diagnostic.log')).toBeNull()
    expect(parseRotatedDiagnosticLogIndex('other.1.log')).toBeNull()
  })

  it('checks log expiration and rotation thresholds', () => {
    const now = Date.UTC(2026, 10, 11, 0, 0, 0)
    const twentyDaysAgo = now - 20 * 24 * 60 * 60 * 1000
    const thirtyOneDaysAgo = now - 31 * 24 * 60 * 60 * 1000

    expect(isDiagnosticLogExpired(twentyDaysAgo, now)).toBe(false)
    expect(isDiagnosticLogExpired(thirtyOneDaysAgo, now)).toBe(true)

    expect(shouldRotateDiagnosticLog(0, 100, 1000)).toBe(false)
    expect(shouldRotateDiagnosticLog(950, 100, 1000)).toBe(true)
    expect(shouldRotateDiagnosticLog(800, 100, 1000)).toBe(false)
  })

  it('assembles multi-file export chunks oldest to newest and caps total length', () => {
    const combined = assembleDiagnosticExportChunks([
      { label: 'baishou_diagnostic.2.log', body: 'older line' },
      { label: 'baishou_diagnostic.1.log', body: 'newer line' },
      { label: 'baishou_diagnostic.log (active)', body: 'active line' }
    ])
    expect(combined.indexOf('older line')).toBeLessThan(combined.indexOf('newer line'))
    expect(combined.indexOf('newer line')).toBeLessThan(combined.indexOf('active line'))

    const capped = assembleDiagnosticExportChunks(
      [
        { label: 'old', body: '1234567890' },
        { label: 'active', body: 'abcdefghij' }
      ],
      15
    )
    expect(capped.length).toBe(15)
    expect(capped).toContain('abcdefghij')
  })

  it('redacts Bearer tokens, headers, query secrets, JSON credentials and contextual 64-hex keys in buffer and formatter', () => {
    const dekHex = 'abcdef0123456789'.repeat(4)
    const buffer = new DiagnosticLogBuffer(10)
    buffer.append(
      'warn',
      `Sync failed 409 SYNC_REVISION_CONFLICT Authorization: Bearer secret-jwt-token https://sync.foxletters.com/cb?token=qtok123&code=999888 dek=${dekHex}`,
      {
        accessToken: 'at-extra-secret',
        refreshToken: 'rt-extra-secret',
        dekHex,
        reqId: 'req_m2abc_112233445566'
      }
    )

    const lines = buffer.peekAllFormattedLines()
    expect(lines).toHaveLength(1)
    const line = lines[0]!
    expect(line).toContain('409 SYNC_REVISION_CONFLICT')
    expect(line).toContain('req_m2abc_112233445566')
    expect(line).toContain('Bearer ***')
    expect(line).toContain('token=***&code=***')
    expect(line).not.toContain('secret-jwt-token')
    expect(line).not.toContain('qtok123')
    expect(line).not.toContain('999888')
    expect(line).not.toContain('at-extra-secret')
    expect(line).not.toContain('rt-extra-secret')
    expect(line).not.toContain(dekHex)

    const directFormatted = formatDiagnosticLogEntry({
      ts: Date.UTC(2026, 10, 18, 23, 0, 0),
      level: 'error',
      message: 'X-Admin-Key: adm-key-secret {"password":"pw-secret"}'
    })
    expect(directFormatted).toContain('2026-11-18T23:00:00.000Z [ERROR]')
    expect(directFormatted).not.toContain('adm-key-secret')
    expect(directFormatted).not.toContain('pw-secret')
  })
})

describe('buildDiagnosticExportFileName', () => {
  it('builds a stable desktop export filename', () => {
    expect(buildDiagnosticExportFileName(new Date('2026-07-16T12:00:00.000Z'))).toBe(
      'baishou_diagnostic_2026-07-16T12-00-00-000Z.txt'
    )
  })
})
