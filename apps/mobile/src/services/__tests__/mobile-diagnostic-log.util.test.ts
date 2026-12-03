import { describe, expect, it } from 'vitest'
import {
  DiagnosticLogBuffer,
  formatDiagnosticLogEntry,
  serializeDiagnosticArg,
  serializeDiagnosticArgs,
  trimDiagnosticEntries,
  trimDiagnosticText
} from '../mobile-diagnostic-log.util'

describe('mobile-diagnostic-log.util', () => {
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

  it('trims persisted text by byte length', () => {
    expect(trimDiagnosticText('abcdef', 4)).toBe('cdef')
  })

  it('serializes errors and objects safely', () => {
    expect(serializeDiagnosticArg(new Error('boom'))).toContain('Error: boom')
    expect(serializeDiagnosticArgs(['a', 1])).toBe('a 1')
  })

  it('keeps unflushed entries until markFlushed', () => {
    const logBuffer = new DiagnosticLogBuffer(10)
    logBuffer.append('info', 'first')
    logBuffer.append('error', 'second')
    expect(logBuffer.getUnflushedFormattedLines()).toHaveLength(2)
    expect(logBuffer.peekAllFormattedLines()).toHaveLength(2)
    logBuffer.markFlushed()
    expect(logBuffer.getUnflushedFormattedLines()).toHaveLength(0)
    expect(logBuffer.peekAllFormattedLines()).toHaveLength(2)
    logBuffer.append('warn', 'third')
    expect(logBuffer.getUnflushedFormattedLines()).toHaveLength(1)
  })

  it('redacts sensitive credentials and keeps timestamps, UUIDs and business error codes intact', () => {
    const dekHex = '0123456789abcdef'.repeat(4)
    const logBuffer = new DiagnosticLogBuffer(10)
    logBuffer.append(
      'warn',
      `同步异常 550e8400-e29b-41d4-a716-446655440000 409 SYNC_REVISION_CONFLICT Authorization: Bearer mob-jwt-123 https://sync.foxletters.com/cb?access_token=at123&code=112233 masterKey=${dekHex}`,
      { refreshToken: 'mob-rt-123', verificationCode: '654321' }
    )

    const line = logBuffer.peekAllFormattedLines()[0]!
    expect(line).toContain('550e8400-e29b-41d4-a716-446655440000')
    expect(line).toContain('409 SYNC_REVISION_CONFLICT')
    expect(line).toContain('同步异常')
    expect(line).toContain('Bearer ***')
    expect(line).toContain('access_token=***&code=***')
    expect(line).not.toContain('mob-jwt-123')
    expect(line).not.toContain('at123')
    expect(line).not.toContain('112233')
    expect(line).not.toContain(dekHex)
    expect(line).not.toContain('mob-rt-123')
    expect(line).not.toContain('654321')

    const formatted = formatDiagnosticLogEntry({
      ts: Date.UTC(2026, 10, 18, 23, 0, 0),
      level: 'info',
      message: 'Cookie: sid=mob-cookie-secret {"redeemCode":"BS-ABCD-EFGH-IJKL"}'
    })
    expect(formatted).toContain('2026-11-18T23:00:00.000Z [INFO]')
    expect(formatted).not.toContain('mob-cookie-secret')
    expect(formatted).not.toContain('BS-ABCD-EFGH-IJKL')
  })

  it('should preserve entries appended during an in-flight flush when marking flushed by sequence', () => {
    const logBuffer = new DiagnosticLogBuffer(10)
    logBuffer.append('info', 'first')
    const snapshot = logBuffer.getUnflushedSnapshot()
    expect(snapshot.lines).toHaveLength(1)

    // 模拟异步写盘进行中又产生两条新日志
    logBuffer.append('warn', 'during-flush')
    logBuffer.append('error', 'after-flush-start')

    logBuffer.markFlushedUpTo(snapshot.endSeq)

    const remaining = logBuffer.getUnflushedSnapshot()
    expect(remaining.lines).toHaveLength(2)
    expect(remaining.lines[0]).toContain('during-flush')
    expect(remaining.lines[1]).toContain('after-flush-start')
    expect(logBuffer.unflushedSize()).toBe(2)
  })

  it('should redact raw float embedding arrays and oversized embedding responseBody payloads', () => {
    const rawVector = Array.from({ length: 4096 }, (_, i) => i * 0.0001)
    expect(serializeDiagnosticArg(rawVector)).toBe('[number[4096]]')

    const apiErrorLike = {
      name: 'AI_TypeValidationError',
      message: 'Type validation failed',
      responseBody: JSON.stringify({
        data: [{ embedding: rawVector, index: 0, object: 'embedding' }],
        model: 'Qwen/Qwen3-Embedding-8B'
      }),
      isRetryable: false
    }
    const serialized = serializeDiagnosticArg({ error: apiErrorLike })
    expect(serialized).toContain('[redacted embedding payload')
    expect(serialized).not.toContain('0.0001,0.0002')
  })

  it('completely masks short and long AI requestBodyValues / responseBody / rawBody without leaking first 512 chars while keeping status & domain', () => {
    const diarySecret = '今天和 Alice 聊了非常私密的日记内容，绝对不能出现在诊断日志里'
    const apiCallError = Object.assign(new Error('Too Many Requests'), {
      name: 'AI_APICallError',
      statusCode: 429,
      url: 'https://api.example.com/v1/chat/completions?key=query-secret-999',
      requestBodyValues: {
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: diarySecret }]
      },
      responseBody: `{"error":{"message":"rate limit","echo":"${diarySecret}"}}`
    })

    const buf = new DiagnosticLogBuffer(10)
    buf.append('error', '[AgentChat] stream failed', apiCallError)
    const logged = buf.peekAllFormattedLines()[0]!

    expect(logged).toContain('429')
    expect(logged).toContain('https://api.example.com/v1/chat/completions')
    expect(logged).not.toContain('query-secret-999')
    expect(logged).not.toContain(diarySecret)
    expect(logged).toContain('[redacted body, len=')

    // Plain object wrapper with short string requestBodyValues (< 512 chars) is also fully masked
    const wrapped = serializeDiagnosticArg({
      statusCode: 500,
      url: 'https://api.example.com/v1/embeddings',
      requestBodyValues: diarySecret,
      rawBody: diarySecret
    })
    expect(wrapped).toContain('500')
    expect(wrapped).toContain('https://api.example.com/v1/embeddings')
    expect(wrapped).not.toContain(diarySecret)
    expect(wrapped).toContain(`[redacted body, len=${diarySecret.length}]`)
  })
})
