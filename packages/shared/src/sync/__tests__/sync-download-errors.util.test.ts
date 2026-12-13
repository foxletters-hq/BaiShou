import { describe, expect, it } from 'vitest'
import {
  isIncrementalSyncLocalFileMissingError,
  isIncrementalSyncRemoteFileNotFoundError
} from '../sync-download-errors.util'

describe('isIncrementalSyncRemoteFileNotFoundError', () => {
  it('识别 S3 NotFound code 与白守云 SYNC_FILE_NOT_FOUND', () => {
    expect(isIncrementalSyncRemoteFileNotFoundError({ code: 'NotFound', message: 'x' })).toBe(true)
    expect(
      isIncrementalSyncRemoteFileNotFoundError({ code: 'SYNC_FILE_NOT_FOUND', status: 404 })
    ).toBe(true)
    expect(isIncrementalSyncRemoteFileNotFoundError({ code: 'NoSuchKey' })).toBe(true)
  })

  it('识别 HTTP 404 与嵌套 cause 中的 404', () => {
    expect(isIncrementalSyncRemoteFileNotFoundError({ statusCode: 404 })).toBe(true)
    expect(isIncrementalSyncRemoteFileNotFoundError({ status: 404 })).toBe(true)
    expect(
      isIncrementalSyncRemoteFileNotFoundError(
        new Error('Three-way sync failed', {
          cause: Object.assign(new Error('gone'), { status: 404, code: 'SYNC_FILE_NOT_FOUND' })
        })
      )
    ).toBe(true)
  })

  it('识别消息中的 404 / Not Found / SYNC_FILE_NOT_FOUND', () => {
    expect(isIncrementalSyncRemoteFileNotFoundError(new Error('GET 404 Not Found'))).toBe(true)
    expect(isIncrementalSyncRemoteFileNotFoundError('resource not found')).toBe(true)
    expect(isIncrementalSyncRemoteFileNotFoundError('SYNC_FILE_NOT_FOUND')).toBe(true)
  })

  it('非 404 错误返回 false', () => {
    expect(isIncrementalSyncRemoteFileNotFoundError(new Error('timeout'))).toBe(false)
    expect(isIncrementalSyncRemoteFileNotFoundError({ statusCode: 500 })).toBe(false)
    expect(
      isIncrementalSyncRemoteFileNotFoundError({ status: 409, code: 'SYNC_REVISION_CONFLICT' })
    ).toBe(false)
  })
})

describe('isIncrementalSyncLocalFileMissingError', () => {
  it('识别本地 ENOENT 及嵌套 cause 中的 ENOENT', () => {
    expect(isIncrementalSyncLocalFileMissingError({ code: 'ENOENT' })).toBe(true)
    expect(
      isIncrementalSyncLocalFileMissingError(
        new Error('read failed', { cause: { code: 'ENOENT' } })
      )
    ).toBe(true)
    expect(
      isIncrementalSyncLocalFileMissingError(new Error('ENOENT: no such file or directory'))
    ).toBe(true)
  })

  it('不将远端 404 或其他异常误判为本地 ENOENT', () => {
    expect(
      isIncrementalSyncLocalFileMissingError({ status: 404, code: 'SYNC_FILE_NOT_FOUND' })
    ).toBe(false)
    expect(isIncrementalSyncLocalFileMissingError(new Error('EACCES: permission denied'))).toBe(
      false
    )
  })
})
