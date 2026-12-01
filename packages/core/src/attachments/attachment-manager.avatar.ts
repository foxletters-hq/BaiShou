import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { extractVaultDirNamesFromRegistryRaw, VAULT_REGISTRY_FILENAME } from '@baishou/shared'
import type { IStoragePathService } from '../vault/storage-path.types'

type AvatarPathProvider = IStoragePathService & {
  getGlobalAgentAvatarsDirectory?: () => Promise<string>
  listAgentAvatarSearchDirectories?: () => Promise<string[]>
}

function isUserAvatarRelativePath(relativePath: string): boolean {
  const filename = relativePath.split(/[/\\]/).pop() || relativePath
  if (filename.startsWith('user_avatar')) return true
  if (/^avatar_\d+/.test(filename)) return true
  if (filename.startsWith('avatar_imported_')) return true
  return false
}

function isPartnerAvatarImportPrefix(prefix: string): boolean {
  return prefix === 'agent' || prefix.startsWith('agent_')
}

export class AttachmentAvatarOps {
  constructor(private readonly pathProvider: AvatarPathProvider) {}

  private extendedProvider(): AvatarPathProvider {
    return this.pathProvider
  }

  private isUserAvatarPrefix(prefix: string): boolean {
    return prefix === 'user_avatar' || prefix.startsWith('user_avatar')
  }

  private async getAvatarsDirectoriesForImport(prefix: string): Promise<string> {
    if (this.isUserAvatarPrefix(prefix)) {
      return await this.pathProvider.getUserAvatarsDirectory()
    }
    // 伙伴头像必须落在 vault 内 Attachments/avatars，才能被增量同步扫描上传
    return await this.pathProvider.getAvatarsDirectory()
  }

  /** 桌面端额外镜像到全局目录，便于跨 vault 本地解析；同步仍以 vault 副本为准 */
  private async mirrorPartnerAvatarToGlobalIfNeeded(
    prefix: string,
    absoluteAvatarPath: string,
    fileName: string
  ): Promise<void> {
    if (!isPartnerAvatarImportPrefix(prefix)) return
    const extended = this.extendedProvider()
    if (!extended.getGlobalAgentAvatarsDirectory) return
    try {
      const globalDir = await extended.getGlobalAgentAvatarsDirectory()
      const dest = path.join(globalDir, fileName)
      if (path.normalize(dest) === path.normalize(absoluteAvatarPath)) return
      let shouldCopy = !existsSync(dest)
      if (!shouldCopy) {
        try {
          const [srcStat, destStat] = await Promise.all([
            fs.stat(absoluteAvatarPath),
            fs.stat(dest)
          ])
          // 源更新更晚时覆盖全局陈旧副本，避免多 vault 解析一直命中旧头像
          shouldCopy = srcStat.mtimeMs > destStat.mtimeMs
        } catch {
          shouldCopy = true
        }
      }
      if (shouldCopy) {
        await fs.copyFile(absoluteAvatarPath, dest)
      }
    } catch (e) {
      console.warn('[AttachmentManager] Failed to mirror partner avatar to global dir:', e)
    }
  }

  /** 存储根 `.baishou/user_avatars` 本地跨窝共享镜像，防止切换或删除来源小窝后用户头像丢失 */
  private async getRootUserAvatarsMirrorDir(ensureCreated = false): Promise<string | null> {
    if (typeof this.pathProvider.getRootDirectory !== 'function') return null
    try {
      const rootDir = await this.pathProvider.getRootDirectory()
      if (!rootDir) return null
      const dir = path.join(rootDir, '.baishou', 'user_avatars')
      if (ensureCreated) {
        await fs.mkdir(dir, { recursive: true })
      }
      return dir
    } catch {
      return null
    }
  }

  private async mirrorUserAvatarToRootIfNeeded(
    prefix: string,
    absoluteAvatarPath: string,
    fileName: string
  ): Promise<void> {
    if (!this.isUserAvatarPrefix(prefix)) return
    const mirrorDir = await this.getRootUserAvatarsMirrorDir(true)
    if (!mirrorDir) return
    try {
      const dest = path.join(mirrorDir, fileName)
      if (path.normalize(dest) === path.normalize(absoluteAvatarPath)) return
      await fs.copyFile(absoluteAvatarPath, dest)
    } catch (e) {
      console.warn('[AttachmentManager] Failed to mirror user avatar to root cache:', e)
    }
  }

  private async listOtherVaultUserAvatarDirs(excludeDirs: readonly string[]): Promise<string[]> {
    if (typeof this.pathProvider.getRootDirectory !== 'function') return []
    try {
      const rootDir = await this.pathProvider.getRootDirectory()
      if (!rootDir || !existsSync(rootDir)) return []
      const seen = new Set(excludeDirs.map((d) => path.normalize(d)))
      const vaultDirNames = new Set<string>()

      const registryPath = path.join(rootDir, VAULT_REGISTRY_FILENAME)
      if (existsSync(registryPath)) {
        try {
          const raw = await fs.readFile(registryPath, 'utf8')
          for (const dirName of extractVaultDirNamesFromRegistryRaw(JSON.parse(raw))) {
            vaultDirNames.add(dirName)
          }
        } catch {
          // fallback to scanning rootDir below
        }
      }

      if (vaultDirNames.size === 0) {
        try {
          const entries = await fs.readdir(rootDir, { withFileTypes: true })
          for (const entry of entries) {
            if (entry.isDirectory() && !entry.name.startsWith('.')) {
              vaultDirNames.add(entry.name)
            }
          }
        } catch {
          // ignore
        }
      }

      const dirs: string[] = []
      for (const vaultName of vaultDirNames) {
        const candidates = [
          path.join(rootDir, vaultName, 'Attachments', 'avatars', 'UserAvatars'),
          path.join(rootDir, vaultName, 'Attachments', 'avatars')
        ]
        for (const candidate of candidates) {
          const norm = path.normalize(candidate)
          if (seen.has(norm)) continue
          seen.add(norm)
          dirs.push(candidate)
        }
      }
      return dirs
    } catch {
      return []
    }
  }

  private async getAvatarsDirectoriesForResolve(relativePath: string): Promise<string[]> {
    if (!relativePath.startsWith('avatars/')) {
      return []
    }
    if (isUserAvatarRelativePath(relativePath)) {
      const userDir = await this.pathProvider.getUserAvatarsDirectory()
      const vaultDir = await this.pathProvider.getAvatarsDirectory()
      const primaryDirs = [userDir, vaultDir]
      const rootMirrorDir = await this.getRootUserAvatarsMirrorDir(false)
      if (rootMirrorDir && path.normalize(rootMirrorDir) !== path.normalize(userDir)) {
        primaryDirs.push(rootMirrorDir)
      }
      const otherVaultDirs = await this.listOtherVaultUserAvatarDirs(primaryDirs)
      return [...primaryDirs, ...otherVaultDirs]
    }
    const extended = this.extendedProvider()
    if (extended.listAgentAvatarSearchDirectories) {
      return extended.listAgentAvatarSearchDirectories()
    }
    return [await this.pathProvider.getAvatarsDirectory()]
  }

  async importAvatar(
    absoluteSourcePath: string,
    prefix: string = 'avatar',
    _sourceByteSize?: number
  ): Promise<string> {
    if (!absoluteSourcePath || absoluteSourcePath.trim() === '') {
      return absoluteSourcePath
    }
    if (absoluteSourcePath.startsWith('avatars/')) {
      return absoluteSourcePath
    }

    if (absoluteSourcePath.startsWith('local://')) {
      const match = absoluteSourcePath.match(/avatars[/\\]([^/\\]+)$/)
      if (match) {
        return `avatars/${match[1]}`
      }
      try {
        const fileUrlNode = absoluteSourcePath.replace(/^local:/i, 'file:')
        absoluteSourcePath = fileURLToPath(fileUrlNode)
      } catch {
        console.warn('[AttachmentManager] fallback parsing local URI')
        absoluteSourcePath = decodeURIComponent(absoluteSourcePath.slice('local://'.length))
      }
    }

    try {
      const avatarsDir = await this.getAvatarsDirectoriesForImport(prefix)

      if (absoluteSourcePath.startsWith('data:image/')) {
        const matches = absoluteSourcePath.match(/^data:image\/([^;]+);base64,(.+)$/)
        if (matches && matches.length === 3) {
          const extension =
            matches[1] === 'jpeg' ? '.jpg' : `.${matches[1]!.replace(/[^a-zA-Z0-9]/g, '')}`
          const newFileName = `${prefix}_${Date.now()}${extension}`
          const newPath = path.join(avatarsDir, newFileName)

          await fs.writeFile(newPath, Buffer.from(matches[2]!, 'base64'))
          await this.mirrorPartnerAvatarToGlobalIfNeeded(prefix, newPath, newFileName)
          await this.mirrorUserAvatarToRootIfNeeded(prefix, newPath, newFileName)
          return `avatars/${newFileName}`
        }
      }

      if (/^https?:\/\//i.test(absoluteSourcePath)) {
        const res = await fetch(absoluteSourcePath)
        if (!res.ok) {
          throw new Error(`HTTP_${res.status}`)
        }
        const contentType = (res.headers.get('content-type') || '').toLowerCase()
        let extension = path.extname(new URL(absoluteSourcePath).pathname).toLowerCase()
        if (!/^\.(jpg|jpeg|png|webp|gif)$/.test(extension)) {
          if (contentType.includes('webp')) extension = '.webp'
          else if (contentType.includes('png')) extension = '.png'
          else if (contentType.includes('gif')) extension = '.gif'
          else extension = '.jpg'
        } else if (extension === '.jpeg') {
          extension = '.jpg'
        }
        const newFileName = `${prefix}_${Date.now()}${extension}`
        const newPath = path.join(avatarsDir, newFileName)

        await fs.writeFile(newPath, Buffer.from(await res.arrayBuffer()))
        await this.mirrorPartnerAvatarToGlobalIfNeeded(prefix, newPath, newFileName)
        await this.mirrorUserAvatarToRootIfNeeded(prefix, newPath, newFileName)
        return `avatars/${newFileName}`
      }

      if (!existsSync(absoluteSourcePath)) {
        console.warn(`[AttachmentManager] Source file not found: ${absoluteSourcePath}`)
        return ''
      }

      const ext = path.extname(absoluteSourcePath).toLowerCase()
      const newFileName = `${prefix}_${Date.now()}${ext}`
      const newPath = path.join(avatarsDir, newFileName)

      await fs.copyFile(absoluteSourcePath, newPath)
      await this.mirrorPartnerAvatarToGlobalIfNeeded(prefix, newPath, newFileName)
      await this.mirrorUserAvatarToRootIfNeeded(prefix, newPath, newFileName)
      return `avatars/${newFileName}`
    } catch (e) {
      console.error('[AttachmentManager] Failed to copy/decode avatar:', e)
      return absoluteSourcePath
    }
  }

  async resolveAvatarPath(relativePath: string): Promise<string> {
    if (!relativePath || !relativePath.startsWith('avatars/')) {
      return relativePath
    }

    const filename = relativePath.split(/[/\\]/).pop() || relativePath
    const directories = await this.getAvatarsDirectoriesForResolve(relativePath)

    for (let i = 0; i < directories.length; i++) {
      const avatarsDir = directories[i]!
      const absPath = path.join(avatarsDir, filename)
      if (!existsSync(absPath)) {
        continue
      }

      // 跨小窝或历史目录命中用户头像时，自动自愈补齐到当前小窝 UserAvatars 与根镜像目录，
      // 确保 local:// 协议白名单校验通过，且后续删除来源小窝时当前小窝仍保有头像。
      let resolvedAbsPath = absPath
      if (isUserAvatarRelativePath(relativePath) && i > 0) {
        try {
          const activeUserDir = directories[0]!
          await fs.mkdir(activeUserDir, { recursive: true })
          const activeTargetPath = path.join(activeUserDir, filename)
          if (!existsSync(activeTargetPath)) {
            await fs.copyFile(absPath, activeTargetPath)
          }
          if (existsSync(activeTargetPath)) {
            resolvedAbsPath = activeTargetPath
          }
        } catch (e) {
          console.warn('[AttachmentManager] Failed to heal user avatar into active vault:', e)
        }
        await this.mirrorUserAvatarToRootIfNeeded('user_avatar', absPath, filename)
      }

      return pathToFileURL(resolvedAbsPath)
        .toString()
        .replace(/^file:/i, 'local:')
    }

    console.warn(`[AttachmentManager] Avatar file not found: ${relativePath}`)
    throw new Error('AVATAR_FILE_NOT_FOUND')
  }

  /**
   * 删除自定义头像：vault Attachments/avatars 下的文件，以及桌面全局 AgentAvatars 镜像。
   */
  async deleteAvatar(relativePath: string): Promise<boolean> {
    const key = normalizePersistedAvatarKey(relativePath)
    if (!key?.startsWith('avatars/')) return false

    const filename = key.split(/[/\\]/).pop() || ''
    if (!filename || filename.includes('..')) return false

    const dirs = await this.getAvatarsDirectoriesForResolve(key)
    // 再补全局目录（伙伴镜像）；listAgentAvatarSearchDirectories 通常已包含，这里兜底
    const extended = this.extendedProvider()
    if (extended.getGlobalAgentAvatarsDirectory && isPartnerAvatarFileName(filename)) {
      try {
        dirs.push(await extended.getGlobalAgentAvatarsDirectory())
      } catch {
        // ignore
      }
    }

    const uniqueDirs = [...new Set(dirs.map((d) => path.normalize(d)))]
    let removed = false
    for (const dir of uniqueDirs) {
      const absPath = path.join(dir, filename)
      try {
        if (!existsSync(absPath)) continue
        await fs.unlink(absPath)
        removed = true
      } catch (e) {
        console.warn(`[AttachmentManager] Failed to delete avatar: ${absPath}`, e)
      }
    }
    return removed
  }
}

function isPartnerAvatarFileName(filename: string): boolean {
  return filename.startsWith('agent_')
}

/** 规范为 avatars/… 相对键；非头像路径返回 null */
function normalizePersistedAvatarKey(relativePath: string): string | null {
  const trimmed = (relativePath || '').trim().replace(/\\/g, '/')
  if (!trimmed) return null
  if (trimmed.startsWith('avatars/')) return trimmed
  const idx = trimmed.toLowerCase().lastIndexOf('avatars/')
  if (idx < 0) return null
  return trimmed.slice(idx)
}
