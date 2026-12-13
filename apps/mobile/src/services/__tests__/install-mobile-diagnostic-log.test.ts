import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  mockGetHistoricalProcessExitReasons,
  mockConsumeLastNativeCrashTrace,
  mockAppendDiagnosticLog
} = vi.hoisted(() => ({
  mockGetHistoricalProcessExitReasons: vi.fn(),
  mockConsumeLastNativeCrashTrace: vi.fn(),
  mockAppendDiagnosticLog: vi.fn()
}))

vi.mock('@baishou/shared', () => ({
  registerLoggerSink: vi.fn()
}))

vi.mock('../../../modules/expo-baishou-server', () => ({
  getHistoricalProcessExitReasons: (...args: unknown[]) =>
    mockGetHistoricalProcessExitReasons(...args),
  consumeLastNativeCrashTrace: (...args: unknown[]) => mockConsumeLastNativeCrashTrace(...args)
}))

vi.mock('../mobile-diagnostic-log.service', () => ({
  appendDiagnosticBreadcrumb: vi.fn(),
  appendDiagnosticLog: (...args: unknown[]) => mockAppendDiagnosticLog(...args),
  bootstrapDiagnosticLogFromDisk: vi.fn(async () => undefined),
  flushDiagnosticLogNow: vi.fn(async () => undefined),
  flushDiagnosticLogSyncBestEffort: vi.fn(),
  installMobileDiagnosticLogCapture: vi.fn()
}))

import { recordHistoricalProcessExitReasons } from '../install-mobile-diagnostic-log'

describe('recordHistoricalProcessExitReasons', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockConsumeLastNativeCrashTrace.mockReturnValue(null)
    mockGetHistoricalProcessExitReasons.mockReturnValue([])
  })

  it('logs persisted native uncaught crash trace and ApplicationExitInfo traceInputStream excerpts', () => {
    mockConsumeLastNativeCrashTrace.mockReturnValue(
      'at=2026-12-07T09:11:36.000Z pid=18824 thread=mqt_native_modules(id=42)\njava.lang.IllegalStateException: boom'
    )
    mockGetHistoricalProcessExitReasons.mockReturnValue([
      {
        timestamp: Date.parse('2026-12-07T09:11:36.872Z'),
        pid: 18824,
        reason: 4,
        reasonName: 'CRASH',
        status: 0,
        importance: 100,
        pssKb: 551936,
        rssKb: 632832,
        description: 'crash',
        trace: 'FATAL EXCEPTION: main\njava.lang.NullPointerException: missing view'
      },
      {
        timestamp: Date.parse('2026-12-07T08:00:00.000Z'),
        pid: 12000,
        reason: 10,
        reasonName: 'USER_REQUESTED',
        status: 0,
        importance: 100,
        pssKb: 102400,
        rssKb: 204800,
        description: 'remove task',
        trace: ''
      }
    ])

    recordHistoricalProcessExitReasons()

    expect(mockAppendDiagnosticLog).toHaveBeenCalledWith(
      'error',
      expect.stringContaining('[NativeUncaughtCrash]')
    )
    expect(mockAppendDiagnosticLog).toHaveBeenCalledWith(
      'error',
      expect.stringContaining('java.lang.IllegalStateException: boom')
    )
    expect(mockAppendDiagnosticLog).toHaveBeenCalledWith(
      'info',
      expect.stringContaining('"hasTrace":true')
    )
    expect(mockAppendDiagnosticLog).toHaveBeenCalledWith(
      'error',
      expect.stringContaining(
        '[ProcessExitTrace] at=2026-12-07T09:11:36.872Z reason=CRASH pid=18824'
      )
    )
    expect(mockAppendDiagnosticLog).toHaveBeenCalledWith(
      'error',
      expect.stringContaining('java.lang.NullPointerException: missing view')
    )
  })

  it('stays quiet when no native crash trace or historical exit reason exists', () => {
    recordHistoricalProcessExitReasons()
    expect(mockAppendDiagnosticLog).not.toHaveBeenCalled()
  })
})
