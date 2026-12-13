import {
  extractVaultDirNamesFromRegistryRaw,
  isUserAvatarRelativePath,
  VAULT_REGISTRY_FILENAME
} from '@baishou/shared'
import {
  basename,
  joinPath,
  type IFileSystem,
  type IStoragePathService
} from '@baishou/core-mobile'
import { toFileUri } from './android-external-fs'

export function isUserAvatarPrefix(prefix: string): boolean {
  return prefix === 'user_avatar' || prefix.startsWith('user_avatar')
}

export async function getRootUserAvatarsMirrorDir(
  pathService: IStoragePathService,
  fileSystem: IFileSystem,
  ensureCreated = false
): Promise<string | null> {
  if (typeof pathService.getRootDirectory !== 'function') return null
  try {
    const rootDir = await pathService.getRootDirectory()
    if (!rootDir) return null
    const dir = joinPath(rootDir, '.baishou/user_avatars')
    if (ensureCreated && !(await fileSystem.exists(dir))) {
      await fileSystem.mkdir(dir, { recursive: true })
    }
    return dir
  } catch {
    return null
  }
}

export async function mirrorUserAvatarToRootIfNeeded(
  pathService: IStoragePathService,
  fileSystem: IFileSystem,
  prefix: string,
  sourcePath: string,
  filename: string
): Promise<void> {
  if (!isUserAvatarPrefix(prefix)) return
  const mirrorDir = await getRootUserAvatarsMirrorDir(pathService, fileSystem, true)
  if (!mirrorDir) return
  const dest = joinPath(mirrorDir, filename)
  if (dest === sourcePath) return
  try {
    await fileSystem.copyFile(sourcePath, dest)
  } catch (e) {
    console.warn('[MobileAttachmentManager] Failed to mirror user avatar to root cache:', e)
  }
}

async function listOtherVaultUserAvatarDirs(
  pathService: IStoragePathService,
  fileSystem: IFileSystem,
  excludeDirs: readonly string[]
): Promise<string[]> {
  if (typeof pathService.getRootDirectory !== 'function') return []
  try {
    const rootDir = await pathService.getRootDirectory()
    if (!rootDir || !(await fileSystem.exists(rootDir))) return []
    const seen = new Set(excludeDirs.map((d) => d.replace(/\/+$/, '')))
    const vaultDirNames = new Set<string>()

    const registryPath = joinPath(rootDir, VAULT_REGISTRY_FILENAME)
    if (await fileSystem.exists(registryPath)) {
      try {
        const raw = await fileSystem.readFile(registryPath)
        for (const dirName of extractVaultDirNamesFromRegistryRaw(JSON.parse(raw))) {
          vaultDirNames.add(dirName)
        }
      } catch {
        // fallback below
      }
    }

    if (vaultDirNames.size === 0) {
      try {
        const names = await fileSystem.readdir(rootDir)
        for (const name of names) {
          if (!name || name.startsWith('.')) continue
          const stat = await fileSystem.stat(joinPath(rootDir, name)).catch(() => null)
          if (stat?.isDirectory) vaultDirNames.add(name)
        }
      } catch {
        // ignore
      }
    }

    const dirs: string[] = []
    for (const vaultName of vaultDirNames) {
      const candidates = [
        joinPath(rootDir, `${vaultName}/Attachments/avatars/UserAvatars`),
        joinPath(rootDir, `${vaultName}/Attachments/avatars`)
      ]
      for (const candidate of candidates) {
        const key = candidate.replace(/\/+$/, '')
        if (seen.has(key)) continue
        seen.add(key)
        dirs.push(candidate)
      }
    }
    return dirs
  } catch {
    return []
  }
}

export async function listMobileAvatarCandidateDirs(
  pathService: IStoragePathService,
  fileSystem: IFileSystem,
  relativePath: string
): Promise<string[]> {
  const vaultDir = await pathService.getAvatarsDirectory()
  if (!isUserAvatarRelativePath(relativePath)) {
    return [vaultDir]
  }
  const activeUserDir = await pathService.getUserAvatarsDirectory()
  const primary = [activeUserDir, vaultDir]
  const rootMirror = await getRootUserAvatarsMirrorDir(pathService, fileSystem, false)
  if (rootMirror && rootMirror !== activeUserDir) {
    primary.push(rootMirror)
  }
  const otherVaultDirs = await listOtherVaultUserAvatarDirs(pathService, fileSystem, primary)
  return [...primary, ...otherVaultDirs]
}

export async function resolveMobileAvatarPathWithHeal(
  pathService: IStoragePathService,
  fileSystem: IFileSystem,
  relativePath: string
): Promise<string> {
  if (!relativePath?.startsWith('avatars/')) return relativePath
  const filename = basename(relativePath)
  const candidateDirs = await listMobileAvatarCandidateDirs(pathService, fileSystem, relativePath)
  const isUserAvatar = isUserAvatarRelativePath(relativePath)
  for (let i = 0; i < candidateDirs.length; i++) {
    const dir = candidateDirs[i]!
    const absPath = joinPath(dir, filename)
    if (!(await fileSystem.exists(absPath))) continue
    let resolvedPath = absPath
    if (isUserAvatar && i > 0) {
      try {
        const activeUserDir = candidateDirs[0]!
        if (!(await fileSystem.exists(activeUserDir))) {
          await fileSystem.mkdir(activeUserDir, { recursive: true })
        }
        const activeTarget = joinPath(activeUserDir, filename)
        if (!(await fileSystem.exists(activeTarget))) {
          await fileSystem.copyFile(absPath, activeTarget)
        }
        if (await fileSystem.exists(activeTarget)) {
          resolvedPath = activeTarget
        }
      } catch (e) {
        console.warn('[MobileAttachmentManager] Failed to heal user avatar into active vault:', e)
      }
      await mirrorUserAvatarToRootIfNeeded(
        pathService,
        fileSystem,
        'user_avatar',
        absPath,
        filename
      )
    }
    return toFileUri(resolvedPath)
  }
  throw new Error(`AVATAR_FILE_NOT_FOUND: ${relativePath}`)
}
