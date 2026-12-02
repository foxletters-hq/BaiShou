import type { SyncProgressEvent } from '@baishou/shared'

export type MobileIncrementalProgress = Partial<
  Pick<
    SyncProgressEvent,
    'phase' | 'fileName' | 'action' | 'statusText' | 'fileBytesDone' | 'fileBytesTotal'
  >
> & {
  current: number
  total: number
}

export type MobileIncrementalSyncOutcome = {
  uploaded: number
  downloaded: number
  conflicts: number
  skipped: number
  deletedRemote: number
  deletedLocal: number
  failed: number
  failedPaths: string[]
  uploadedPaths: string[]
  downloadedPaths: string[]
  deletedLocalPaths: string[]
  deletedRemotePaths: string[]
  /** 本次同步涉及冲突解决的文件相对路径列表 */
  conflictedPaths?: string[]
  /** 遇到 409 SYNC_REVISION_CONFLICT 并已隔离延后到下一轮合流的文件路径 */
  revisionConflicts?: string[]
}

export type MobileIncrementalExecutionContext = {
  signal?: AbortSignal
}
