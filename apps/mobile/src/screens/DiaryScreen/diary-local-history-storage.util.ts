import type { IFileSystem } from '@baishou/core-mobile'

export const CURRENT_SAVED_STATE_SNAPSHOT_ID = 'local:current'

export type MobileLocalSnapshotReason =
  | 'before-edit'
  | 'save'
  | 'before-restore'
  | 'before-delete'
  | 'cloud-sync'
  | 'sync-conflict'

export interface MobileLocalDiarySnapshotRecord {
  id: string
  date: string
  createdAt: string
  reason: MobileLocalSnapshotReason
  content: string
  tags: string[]
  weather?: string
  mood?: string
  isFavorite?: boolean
  sizeBytes: number
  charCount: number
  contentHash: string
  plainHashes?: string[]
  diskPlainHash?: string
  fileMtimeMs?: number
}

export interface MobileDiaryLocalHistoryListItem {
  id: string
  source: 'local'
  createdAt: string
  sizeBytes: number
  charCount: number
  summaryLabel: string
  contentHash: string
  reason?: MobileLocalSnapshotReason
  plainHashes?: string[]
  diskPlainHash?: string
  isCurrentDisk?: boolean
  timestampMs?: number
}

export interface MobileDiaryLocalHistoryPreview {
  id: string
  source: 'local'
  createdAt: string
  editorContent: string
  bodyContent: string
  tags: string[]
  charCount: number
  weather?: string
  mood?: string
  isFavorite?: boolean
}

function sanitizePathSegment(raw: string): string {
  const cleaned = (raw || 'default').trim().replace(/[^a-zA-Z0-9._-\u4e00-\u9fa5]/g, '_')
  return cleaned || 'default'
}

export function joinDiaryHistoryPosixPath(base: string, ...parts: string[]): string {
  const cleanBase = base.replace(/\/+$/, '')
  const cleanParts = parts.map((p) => p.replace(/^\/+|\/+$/g, '')).filter(Boolean)
  return [cleanBase, ...cleanParts].join('/')
}

export function getSnapshotVaultDirPath(baseDir: string, vaultKey: string): string {
  const safeVault = sanitizePathSegment(vaultKey)
  return joinDiaryHistoryPosixPath(baseDir, 'diary_history', safeVault)
}

export function getSnapshotFilePath(baseDir: string, vaultKey: string, dateStr: string): string {
  const safeDate = dateStr.split('T')[0]!.replace(/[^0-9-]/g, '')
  return joinDiaryHistoryPosixPath(getSnapshotVaultDirPath(baseDir, vaultKey), `${safeDate}.json`)
}

export async function readSnapshotRecords(
  fileSystem: IFileSystem,
  baseDir: string,
  vaultKey: string,
  dateStr: string
): Promise<MobileLocalDiarySnapshotRecord[]> {
  const filePath = getSnapshotFilePath(baseDir, vaultKey, dateStr)
  try {
    if (!(await fileSystem.exists(filePath))) return []
    const raw = await fileSystem.readFile(filePath)
    const parsed: unknown = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed as MobileLocalDiarySnapshotRecord[]
    if (
      parsed &&
      typeof parsed === 'object' &&
      'snapshots' in parsed &&
      Array.isArray((parsed as { snapshots: unknown }).snapshots)
    ) {
      return (parsed as { snapshots: MobileLocalDiarySnapshotRecord[] }).snapshots
    }
    return []
  } catch {
    return []
  }
}

export async function writeSnapshotRecords(
  fileSystem: IFileSystem,
  baseDir: string,
  vaultKey: string,
  dateStr: string,
  records: MobileLocalDiarySnapshotRecord[]
): Promise<void> {
  const filePath = getSnapshotFilePath(baseDir, vaultKey, dateStr)
  if (records.length === 0) {
    if (await fileSystem.exists(filePath)) {
      await fileSystem.unlink(filePath)
    }
    return
  }
  const lastSlash = filePath.lastIndexOf('/')
  if (lastSlash > 0) {
    const dir = filePath.slice(0, lastSlash)
    if (!(await fileSystem.exists(dir))) {
      await fileSystem.mkdir(dir, { recursive: true })
    }
  }
  await fileSystem.writeFile(filePath, JSON.stringify({ version: 1, snapshots: records }, null, 2))
}
