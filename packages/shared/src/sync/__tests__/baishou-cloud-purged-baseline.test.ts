import { describe, expect, it } from 'vitest'
import {
  createEmptySyncManifest,
  hasUsableBaiShouCloudBaseline,
  inspectBaiShouCloudBaselineUsability,
  isBaiShouCloudSubscriptionError,
  isSyncRevisionConflictRemoteAbsentError,
  resolveEffectiveBaiShouCloudSubscriptionStatus
} from '../../index.sync'

describe('BaiShou-Cloud expired_purged baseline & subscription guard utilities', () => {
  it('marks baseline unusable when remote headRevision is 0 and local baseline has history', () => {
    const withFilesAndHead = createEmptySyncManifest('dev-old')
    withFilesAndHead.headRevision = 150
    withFilesAndHead.files['默认小窝/Journals/2026-10-01.md'] = {
      hash: 'h1',
      size: 256,
      lastModified: 1700000000000,
      revision: 4
    }

    expect(
      inspectBaiShouCloudBaselineUsability(withFilesAndHead, 0, { remoteStorageUsedBytes: 0 })
    ).toEqual({
      usable: false,
      reason: 'head_ahead_of_remote',
      missingRevisionCount: 0
    })

    const withFilesNoHead = createEmptySyncManifest('dev-old')
    withFilesNoHead.files['默认小窝/Journals/2026-10-01.md'] = {
      hash: 'h1',
      size: 256,
      lastModified: 1700000000000,
      revision: 4
    }
    expect(inspectBaiShouCloudBaselineUsability(withFilesNoHead, 0)).toEqual({
      usable: false,
      reason: 'remote_purged',
      missingRevisionCount: 0
    })

    const onlyPositiveHead = createEmptySyncManifest('dev-old')
    onlyPositiveHead.headRevision = 150
    expect(inspectBaiShouCloudBaselineUsability(onlyPositiveHead, 0)).toEqual({
      usable: false,
      reason: 'head_ahead_of_remote',
      missingRevisionCount: 0
    })
  })

  it('marks baseline unusable when remote storageUsedBytes is 0 despite equal headRevision and non-empty baseline files', () => {
    const baseline = createEmptySyncManifest('dev-old')
    baseline.headRevision = 150
    baseline.files['默认小窝/Journals/2026-10-01.md'] = {
      hash: 'h1',
      size: 512,
      lastModified: 1700000000000,
      revision: 3
    }

    expect(
      inspectBaiShouCloudBaselineUsability(baseline, 150, { remoteStorageUsedBytes: 0 })
    ).toEqual({
      usable: false,
      reason: 'remote_storage_empty',
      missingRevisionCount: 0
    })
    expect(
      hasUsableBaiShouCloudBaseline(baseline, { headRevision: 150, storageUsedBytes: 0 })
    ).toBe(false)

    expect(
      inspectBaiShouCloudBaselineUsability(baseline, 150, { remoteStorageUsedBytes: 512 })
    ).toEqual({
      usable: true,
      missingRevisionCount: 0
    })
  })

  it('accurately detects 409 SYNC_REVISION_CONFLICT where remote currentRevision is 0 vs active remote conflict', () => {
    const absentZhErr = Object.assign(
      new Error(
        '[BaiShouCloud] POST /v1/sync/upload-prepare failed (409 SYNC_REVISION_CONFLICT): 文件版本冲突：客户端期望版本 5，云端当前版本 0 [reqId=req_1]'
      ),
      { status: 409, code: 'SYNC_REVISION_CONFLICT' }
    )
    expect(isSyncRevisionConflictRemoteAbsentError(absentZhErr, 5)).toBe(true)
    expect(isSyncRevisionConflictRemoteAbsentError(absentZhErr, 0)).toBe(false)

    const structuredZeroErr = Object.assign(new Error('409 SYNC_REVISION_CONFLICT'), {
      status: 409,
      code: 'SYNC_REVISION_CONFLICT',
      currentRevision: 0
    })
    expect(isSyncRevisionConflictRemoteAbsentError(structuredZeroErr, 2)).toBe(true)

    const realConcurrentErr = Object.assign(
      new Error(
        '[BaiShouCloud] POST /v1/sync/upload-prepare failed (409 SYNC_REVISION_CONFLICT): 文件版本冲突：客户端期望版本 1，云端当前版本 2'
      ),
      { status: 409, code: 'SYNC_REVISION_CONFLICT' }
    )
    expect(isSyncRevisionConflictRemoteAbsentError(realConcurrentErr, 1)).toBe(false)
  })

  it('downgrades stale active subscription to expired_readonly when currentPeriodEnd is in the past and identifies SUBSCRIPTION_* errors', () => {
    const nowMs = Date.parse('2026-11-29T10:00:00.000Z')
    expect(
      resolveEffectiveBaiShouCloudSubscriptionStatus(
        { status: 'active', currentPeriodEnd: '2026-11-29T09:59:59.000Z' },
        nowMs
      )
    ).toBe('expired_readonly')

    expect(
      resolveEffectiveBaiShouCloudSubscriptionStatus(
        { status: 'active', currentPeriodEnd: '2026-12-15T00:00:00.000Z' },
        nowMs
      )
    ).toBe('active')

    expect(
      resolveEffectiveBaiShouCloudSubscriptionStatus(
        { status: 'active', currentPeriodEnd: null },
        nowMs
      )
    ).toBe('active')

    expect(
      isBaiShouCloudSubscriptionError(
        new Error(
          'Error: Three-way sync failed ([BaiShouCloud] POST /v1/sync/upload-prepare failed (403 SUBSCRIPTION_EXPIRED_READONLY): 只读宽限期)'
        )
      )
    ).toBe(true)
    expect(isBaiShouCloudSubscriptionError({ code: 'SUBSCRIPTION_FROZEN' })).toBe(true)
    expect(isBaiShouCloudSubscriptionError(new Error('STORAGE_QUOTA_EXCEEDED'))).toBe(false)
  })
})
