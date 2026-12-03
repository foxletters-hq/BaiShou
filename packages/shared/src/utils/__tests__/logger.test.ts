import { afterEach, describe, expect, it, vi } from 'vitest'
import { logger, registerLoggerSink, type LoggerLevel } from '../logger'

describe('logger sink registration', () => {
  const unsubs: Array<() => void> = []

  afterEach(() => {
    while (unsubs.length > 0) {
      unsubs.pop()?.()
    }
    vi.restoreAllMocks()
  })

  it('notifies registered sinks with log level, message and metadata, and unsubscribes cleanly', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const events: Array<{ level: LoggerLevel; message: string; meta: unknown }> = []

    const unsub = registerLoggerSink((level, message, meta) => {
      events.push({ level, message, meta })
    })
    unsubs.push(unsub)

    const sampleErr = new Error('sync 409 conflict')
    logger.error('增量同步失败', sampleErr)
    logger.warn('计划已刷新', { count: 12 })

    expect(consoleErrorSpy).toHaveBeenCalledTimes(1)
    expect(consoleWarnSpy).toHaveBeenCalledTimes(1)
    expect(events).toEqual([
      { level: 'error', message: '增量同步失败', meta: sampleErr },
      { level: 'warn', message: '计划已刷新', meta: { count: 12 } }
    ])

    unsub()
    logger.error('after unsubscribe')
    expect(events).toHaveLength(2)
  })

  it('does not throw when a sink throws internally', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const unsub = registerLoggerSink(() => {
      throw new Error('disk full')
    })
    unsubs.push(unsub)

    expect(() => logger.error('safe message')).not.toThrow()
  })
})
