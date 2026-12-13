import { app } from 'electron'
import * as path from 'path'
import * as fs from 'fs/promises'

export interface DesktopAvatarSyncDeps {
  getAvatarsDirectory: () => Promise<string>
  getRootDirectory: () => Promise<string>
}

export async function resolveGlobalAgentAvatarsDir(): Promise<string> {
  const dir = path.join(app.getPath('userData'), 'AgentAvatars')
  await fs.mkdir(dir, { recursive: true })
  return dir
}

export async function collectAgentAvatarSearchDirs(deps: DesktopAvatarSyncDeps): Promise<string[]> {
  const dirs: string[] = []
  const seen = new Set<string>()
  const push = (dir: string) => {
    const normalized = path.normalize(dir)
    if (seen.has(normalized)) return
    seen.add(normalized)
    dirs.push(normalized)
  }

  push(await deps.getAvatarsDirectory())
  push(await resolveGlobalAgentAvatarsDir())

  const root = await deps.getRootDirectory()
  try {
    const entries = await fs.readdir(root, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      push(path.join(root, entry.name, 'Attachments', 'avatars'))
    }
  } catch {
    // ignore unreadable workspace root
  }

  return dirs
}

export async function syncVaultAgentAvatarsToGlobal(deps: DesktopAvatarSyncDeps): Promise<void> {
  const globalDir = await resolveGlobalAgentAvatarsDir()
  const searchDirs = await collectAgentAvatarSearchDirs(deps)

  for (const dir of searchDirs) {
    if (path.normalize(dir) === path.normalize(globalDir)) continue
    let names: string[] = []
    try {
      names = await fs.readdir(dir)
    } catch {
      continue
    }
    for (const name of names) {
      if (!name.startsWith('agent_avatar') && !name.startsWith('agent_')) continue
      const src = path.join(dir, name)
      const dest = path.join(globalDir, name)
      try {
        await fs.access(dest)
      } catch {
        await fs.copyFile(src, dest).catch(() => {})
      }
    }
  }
}

export async function syncGlobalAgentAvatarsToActiveVault(
  deps: DesktopAvatarSyncDeps,
  options?: { excludeBasenames?: Iterable<string> }
): Promise<void> {
  const exclude = new Set(
    [...(options?.excludeBasenames ?? [])].map((name) => name.trim()).filter(Boolean)
  )
  const globalDir = await resolveGlobalAgentAvatarsDir()
  let names: string[] = []
  try {
    names = await fs.readdir(globalDir)
  } catch {
    return
  }
  const agentFiles = names.filter(
    (name) => (name.startsWith('agent_avatar') || name.startsWith('agent_')) && !exclude.has(name)
  )
  if (agentFiles.length === 0) return

  const vaultDir = path.normalize(await deps.getAvatarsDirectory())
  try {
    await fs.mkdir(vaultDir, { recursive: true })
  } catch {
    return
  }

  for (const name of agentFiles) {
    const src = path.join(globalDir, name)
    const dest = path.join(vaultDir, name)
    try {
      await fs.access(dest)
    } catch {
      await fs.copyFile(src, dest).catch(() => {})
    }
  }
}

export async function removeAgentAvatarFilesAcrossDirs(
  deps: DesktopAvatarSyncDeps,
  basenames: Iterable<string>
): Promise<void> {
  const names = [...new Set([...basenames].map((n) => n.trim()).filter(Boolean))]
  if (names.length === 0) return

  const dirs = new Set<string>([path.normalize(await resolveGlobalAgentAvatarsDir())])
  for (const dir of await collectAgentAvatarSearchDirs(deps)) {
    dirs.add(path.normalize(dir))
  }

  for (const dir of dirs) {
    for (const name of names) {
      await fs.unlink(path.join(dir, name)).catch(() => {})
    }
  }
}

export async function migrateLegacyUserAvatarsIfPresent(targetDir: string): Promise<void> {
  const legacyDir = path.join(app.getPath('userData'), 'UserAvatars')
  try {
    const legacyStat = await fs.stat(legacyDir).catch(() => null)
    if (!legacyStat?.isDirectory()) return
    const names = await fs.readdir(legacyDir)
    for (const name of names) {
      const src = path.join(legacyDir, name)
      const dest = path.join(targetDir, name)
      const st = await fs.stat(src).catch(() => null)
      if (!st?.isFile()) continue
      try {
        await fs.access(dest)
      } catch {
        await fs.copyFile(src, dest)
      }
    }
  } catch (e) {
    console.warn('[PathService] Legacy UserAvatars migration skipped:', e)
  }
}
