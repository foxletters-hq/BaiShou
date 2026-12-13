import { describe, expect, it } from 'vitest'
import {
  isIncrementalSyncReady,
  normalizeIncrementalSyncConfigFields,
  normalizeIncrementalSyncPathPrefix,
  normalizeIncrementalSyncRemoteUrl
} from '../incremental-sync-config.util'
import { formatBaiShouCloudDeviceIdShort } from '../../sync/baishou-cloud-account.types'
import type { S3SyncConfig } from '../../types/version-control.types'

describe('isIncrementalSyncReady', () => {
  const base: S3SyncConfig = {
    enabled: true,
    endpoint: 'https://s3.example.com',
    region: 'us-east-1',
    bucket: 'bucket',
    path: 'memories_sync',
    accessKey: 'ak',
    secretKey: 'sk',
    target: 's3'
  }

  it('returns false when disabled', () => {
    expect(isIncrementalSyncReady({ ...base, enabled: false })).toBe(false)
  })

  it('returns true for complete s3 config', () => {
    expect(isIncrementalSyncReady(base)).toBe(true)
  })

  it('returns true for complete webdav config', () => {
    expect(
      isIncrementalSyncReady({
        ...base,
        target: 'webdav',
        webdavUrl: 'https://dav.example.com',
        secretKey: ''
      })
    ).toBe(true)
  })
})

describe('incremental sync path and url normalization', () => {
  it('normalizes slashes, backslashes, whitespace and root-slash in path prefix', () => {
    expect(normalizeIncrementalSyncPathPrefix('/memories_sync/')).toBe('memories_sync')
    expect(normalizeIncrementalSyncPathPrefix('  ///apps\\\\baishou//sync///  ')).toBe(
      'apps/baishou/sync'
    )
    expect(normalizeIncrementalSyncPathPrefix('')).toBe('memories_sync')
    expect(normalizeIncrementalSyncPathPrefix('   ')).toBe('memories_sync')
    expect(normalizeIncrementalSyncPathPrefix('/')).toBe('/')
    expect(normalizeIncrementalSyncPathPrefix('///')).toBe('/')
    expect(normalizeIncrementalSyncPathPrefix('\\')).toBe('/')
  })

  it('normalizes remote URLs while keeping empty strings empty', () => {
    expect(normalizeIncrementalSyncRemoteUrl('')).toBe('')
    expect(normalizeIncrementalSyncRemoteUrl('   ')).toBe('')
    expect(normalizeIncrementalSyncRemoteUrl(' https://dav.example.com//remote.php//dav/// ')).toBe(
      'https://dav.example.com/remote.php/dav'
    )
    expect(normalizeIncrementalSyncRemoteUrl('http://192.0.2.10:5005\\baishou\\')).toBe(
      'http://192.0.2.10:5005/baishou'
    )
    expect(normalizeIncrementalSyncRemoteUrl('dav.example.com/dav///')).toBe('dav.example.com/dav')
  })

  it('normalizes full config fields consistently', () => {
    const normalized = normalizeIncrementalSyncConfigFields({
      target: 'webdav',
      endpoint: 'https://s3.example.com///',
      webdavUrl: 'https://dav.example.com//dav///',
      bucket: ' my-bucket ',
      region: ' ap-shanghai ',
      s3Path: '/s3//dir\\',
      webdavPath: '\\memories_sync//sub/',
      path: '///memories_sync//'
    })
    expect(normalized.endpoint).toBe('https://s3.example.com')
    expect(normalized.webdavUrl).toBe('https://dav.example.com/dav')
    expect(normalized.bucket).toBe('my-bucket')
    expect(normalized.region).toBe('ap-shanghai')
    expect(normalized.s3Path).toBe('s3/dir')
    expect(normalized.webdavPath).toBe('memories_sync/sub')
    expect(normalized.path).toBe('memories_sync')
  })

  it('formats short cloud device IDs consistently', () => {
    expect(formatBaiShouCloudDeviceIdShort('mobile-android-a1b2c3d4e5f60708')).toBe('e5f60708')
    expect(formatBaiShouCloudDeviceIdShort('desktop-550e8400-e29b-41d4-a716-446655440000')).toBe(
      '55440000'
    )
    expect(formatBaiShouCloudDeviceIdShort('dev01')).toBe('dev01')
    expect(formatBaiShouCloudDeviceIdShort('')).toBe('')
  })
})
