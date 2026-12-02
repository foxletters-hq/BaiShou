import { normalizeStoragePath, stripFileScheme } from './android-external-fs'
import { joinStoragePath } from './mobile-storage-path.util'
import { normalizeImportSourceUri } from './mobile-uri-import'
import {
  ARCHIVE_SKIP_TOP_LEVEL,
  assertSafeSnapshotFilename,
  collectSnapshotPreserveKeys,
  isValidArchiveManifestContent,
  LARGE_ARCHIVE_IMPORT_BYTES,
  resolveSnapshotCreatedAt,
  SNAPSHOT_STORAGE_DIR_NAMES,
  validateArchiveExtractPayload
} from './archive-guards.util'
import {
  ARCHIVE_USER_AVATARS_ZIP_PREFIX,
  MOBILE_ARCHIVE_DB_ZIP_NAME
} from './mobile-archive-db.bridge'
import type { ArchiveImportContext } from './archive-import.helpers'

export async function storageRootHasData(
  ctx: ArchiveImportContext,
  rootDir: string
): Promise<boolean> {
  try {
    if (!(await ctx.fileSystem.exists(rootDir))) return false
    const entries = await ctx.fileSystem.readdir(rootDir)
    return entries.some((name) => name && name !== '.' && name !== '..')
  } catch {
    return false
  }
}

export async function resolveZipByteSize(
  ctx: ArchiveImportContext,
  zipFilePath: string
): Promise<number | null> {
  const candidates = [
    normalizeImportSourceUri(zipFilePath),
    zipFilePath,
    stripFileScheme(normalizeImportSourceUri(zipFilePath))
  ]

  for (const candidate of candidates) {
    try {
      if (!(await ctx.fileSystem.exists(candidate))) continue
      const stat = await ctx.fileSystem.stat(candidate)
      if (stat.isFile && typeof stat.size === 'number' && stat.size > 0) {
        return stat.size
      }
    } catch {
      // try next candidate
    }
  }

  return null
}

export async function shouldSkipPreImportSnapshot(
  ctx: ArchiveImportContext,
  zipFilePath: string
): Promise<boolean> {
  const size = await resolveZipByteSize(ctx, zipFilePath)
  return size != null && size >= LARGE_ARCHIVE_IMPORT_BYTES
}

export async function resolveHasValidManifest(
  ctx: ArchiveImportContext,
  payloadDir: string
): Promise<boolean> {
  const manifestPath = joinStoragePath(payloadDir, 'manifest.json')
  if (!(await ctx.fileSystem.exists(manifestPath))) return false
  try {
    const raw = await ctx.fileSystem.readFile(manifestPath)
    return isValidArchiveManifestContent(raw)
  } catch {
    return false
  }
}

export async function validateExtractedArchive(
  ctx: ArchiveImportContext,
  extractDir: string,
  isFlutterLegacyZip: boolean
): Promise<void> {
  const entries = await ctx.fileSystem.readdir(extractDir)
  const meaningful = entries.filter((name) => name && name !== '.' && name !== '..')

  const manifestPath = joinStoragePath(extractDir, 'manifest.json')
  let hasValidManifest = false
  if (await ctx.fileSystem.exists(manifestPath)) {
    try {
      const raw = await ctx.fileSystem.readFile(manifestPath)
      hasValidManifest = isValidArchiveManifestContent(raw)
    } catch {
      hasValidManifest = false
    }
  }

  const hasDatabase = await ctx.fileSystem.exists(
    joinStoragePath(extractDir, MOBILE_ARCHIVE_DB_ZIP_NAME)
  )
  const hasVaultRegistry = await ctx.fileSystem.exists(
    joinStoragePath(extractDir, 'vault_registry.json')
  )

  let hasVaultDirectory = false
  for (const name of meaningful) {
    if (ARCHIVE_SKIP_TOP_LEVEL.has(name)) continue
    const entryPath = joinStoragePath(extractDir, name)
    try {
      const stat = await ctx.fileSystem.stat(entryPath)
      if (stat.isDirectory) {
        hasVaultDirectory = true
        break
      }
    } catch {
      // skip unreadable entries
    }
  }

  validateArchiveExtractPayload({
    isFlutterLegacyZip,
    isEmpty: meaningful.length === 0,
    hasValidManifest,
    hasDatabase,
    hasVaultRegistry,
    hasVaultDirectory
  })
}

export async function restoreUserAvatarsFromExtract(
  ctx: ArchiveImportContext,
  extractDir: string
): Promise<void> {
  const avatarsSrc = joinStoragePath(extractDir, ARCHIVE_USER_AVATARS_ZIP_PREFIX)
  if (!(await ctx.fileSystem.exists(avatarsSrc))) return

  const avatarsDest = await ctx.pathService.getUserAvatarsDirectory()
  await ctx.fileSystem.rm(avatarsDest, { recursive: true, force: true }).catch(() => {})
  await ctx.fileSystem.mkdir(avatarsDest, { recursive: true })

  const copyDir = async (src: string, dest: string) => {
    const entries = await ctx.fileSystem.readdir(src)
    for (const name of entries) {
      const srcPath = joinStoragePath(src, name)
      const destPath = joinStoragePath(dest, name)
      const stat = await ctx.fileSystem.stat(srcPath)
      if (stat.isDirectory) {
        await ctx.fileSystem.mkdir(destPath, { recursive: true })
        await copyDir(srcPath, destPath)
      } else {
        await ctx.fileSystem.copyFile(srcPath, destPath)
      }
    }
  }

  await copyDir(avatarsSrc, avatarsDest)
}

export async function sweepStaleArchiveImportCache(
  ctx: ArchiveImportContext,
  cacheDir: string,
  normalizedInputZip: string
): Promise<void> {
  try {
    const cacheEntries = await ctx.fileSystem.readdir(cacheDir)
    for (const entryName of cacheEntries) {
      if (
        entryName.startsWith('baishou_archive_extract_') ||
        entryName.startsWith('baishou_import_') ||
        entryName.startsWith('lan_sync_payload_')
      ) {
        const candidatePath = joinStoragePath(cacheDir, entryName)
        if (candidatePath === normalizedInputZip) continue
        await ctx.fileSystem.rm(candidatePath, { recursive: true, force: true }).catch(() => {})
      }
    }
  } catch {
    // ignore cache sweep failures
  }
}

export async function wipeStorageRootPreservingSnapshots(
  ctx: ArchiveImportContext,
  rootDir: string
): Promise<void> {
  const entries = await ctx.fileSystem.readdir(rootDir).catch(() => [] as string[])
  for (const itemName of entries) {
    if (!itemName || itemName === '.' || itemName === '..') continue
    if (SNAPSHOT_STORAGE_DIR_NAMES.has(itemName)) continue
    await ctx.fileSystem
      .rm(joinStoragePath(rootDir, itemName), { recursive: true, force: true })
      .catch((e) => {
        console.warn('[MobileArchive] Failed to wipe storage entry', itemName, e)
      })
  }
}

export async function selectiveCopyArchiveTree(
  ctx: ArchiveImportContext,
  sourceDirPath: string,
  targetDirPath: string
): Promise<void> {
  const dirContent = await ctx.fileSystem.readdir(sourceDirPath)

  for (const itemName of dirContent) {
    if (!itemName || itemName === '.' || itemName === '..') continue
    if (SNAPSHOT_STORAGE_DIR_NAMES.has(itemName)) continue
    if (itemName.endsWith('-wal') || itemName.endsWith('-shm') || itemName.endsWith('-journal'))
      continue
    if (
      itemName === 'external_paths.json' &&
      sourceDirPath.replace(/\\/g, '/').endsWith('/.baishou')
    )
      continue

    const fullSourcePath = joinStoragePath(sourceDirPath, itemName)
    const fullTargetPath = joinStoragePath(targetDirPath, itemName)

    const stat = await ctx.fileSystem.stat(fullSourcePath)
    if (stat.isDirectory) {
      await ctx.fileSystem.mkdir(fullTargetPath, { recursive: true })
      await selectiveCopyArchiveTree(ctx, fullSourcePath, fullTargetPath)
    } else {
      await ctx.fileSystem.copyFile(fullSourcePath, fullTargetPath)
    }
  }
}

export async function getArchiveSnapshotDir(
  ctx: Pick<ArchiveImportContext, 'pathService'>
): Promise<string> {
  return ctx.pathService.getSnapshotsDirectory()
}

export async function finalizeArchiveSnapshotFromExport(
  ctx: ArchiveImportContext,
  zipPath: string,
  maxCount: number,
  preservePaths: string[] = []
): Promise<string | null> {
  const snapshotDir = await getArchiveSnapshotDir(ctx)
  await ctx.fileSystem.mkdir(snapshotDir, { recursive: true })

  const dt = new Date()
  const ts = [
    dt.getFullYear(),
    (dt.getMonth() + 1).toString().padStart(2, '0'),
    dt.getDate().toString().padStart(2, '0'),
    '_',
    dt.getHours().toString().padStart(2, '0'),
    dt.getMinutes().toString().padStart(2, '0'),
    dt.getSeconds().toString().padStart(2, '0'),
    dt.getMilliseconds().toString().padStart(3, '0')
  ].join('')
  const finalSnapPath = joinStoragePath(snapshotDir, `snapshot_${ts}.zip`)

  try {
    await ctx.fileSystem.rename(zipPath, finalSnapPath)
  } catch {
    await ctx.fileSystem.copyFile(zipPath, finalSnapPath)
    await ctx.fileSystem.unlink(zipPath).catch(() => {})
  }

  const preserve = [
    normalizeStoragePath(finalSnapPath),
    ...preservePaths.map((p) => normalizeStoragePath(p))
  ]
  await pruneArchiveSnapshots(ctx, maxCount, preserve)
  return finalSnapPath
}

export async function listArchiveSnapshots(
  ctx: ArchiveImportContext
): Promise<import('@baishou/core-mobile').SnapshotMeta[]> {
  const snapshotDir = await getArchiveSnapshotDir(ctx)
  if (!(await ctx.fileSystem.exists(snapshotDir))) return []

  const files = await ctx.fileSystem.readdir(snapshotDir)
  const results: import('@baishou/core-mobile').SnapshotMeta[] = []
  for (const filename of files) {
    if (!filename.endsWith('.zip') || !filename.startsWith('snapshot_')) continue
    const fullPath = `${snapshotDir}/${filename}`
    try {
      const stat = await ctx.fileSystem.stat(fullPath)
      if (!stat.isFile) continue
      results.push({
        filename,
        createdAt: resolveSnapshotCreatedAt(filename, stat.mtimeMs),
        size: stat.size ?? 0
      })
    } catch {
      // skip
    }
  }
  return results.sort((a, b) => b.createdAt - a.createdAt)
}

export async function deleteArchiveSnapshot(
  ctx: ArchiveImportContext,
  filename: string
): Promise<void> {
  assertSafeSnapshotFilename(filename)
  const snapshotDir = await getArchiveSnapshotDir(ctx)
  const fullPath = joinStoragePath(snapshotDir, filename)
  await ctx.fileSystem.unlink(fullPath)
}

export async function pruneArchiveSnapshots(
  ctx: ArchiveImportContext,
  maxCount: number,
  preservePaths: string[] = []
): Promise<void> {
  if (maxCount < 0) return

  const preserve = collectSnapshotPreserveKeys(preservePaths)
  const snapshotDir = normalizeStoragePath(await getArchiveSnapshotDir(ctx))
  let list = await listArchiveSnapshots(ctx)

  while (list.length > maxCount) {
    const oldestFirst = [...list].reverse()
    let deleted = false

    for (const item of oldestFirst) {
      const fullPath = normalizeStoragePath(`${snapshotDir}/${item.filename}`)
      if (preserve.absolutes.has(fullPath) || preserve.filenames.has(item.filename)) continue
      await deleteArchiveSnapshot(ctx, item.filename).catch(() => {})
      deleted = true
      break
    }

    if (!deleted) break
    list = await listArchiveSnapshots(ctx)
  }
}
