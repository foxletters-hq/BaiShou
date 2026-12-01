import type { IFileSystem } from '../fs/file-system.types'
import * as path from '../fs/path.util'
import { NEXT_REGISTRY_FILENAME } from '../migration/legacy-migration.shared'

/** 存储根下不作为工作区目录的文件夹名 */
export const ROOT_VAULT_SKIP_DIR_NAMES = new Set([
  'AI',
  'node_modules',
  'snapshots',
  'temp',
  '.snapshots',
  'config',
  'assistant_avatars',
  'database',
  'user-data',
  'Journals',
  'Archives',
  'Summaries',
  'Assistants',
  'Attachments',
  'Sessions',
  'Memory',
  'Graph',
  'Notebooks',
  'Backups',
  'Emojis',
  'avatars',
  '.trash',
  '.git',
  '.obsidian'
])

const LIST_VAULT_STAT_CONCURRENCY = 6

/** 列出存储根下可作为工作区的子目录名（与增量同步扫描范围一致） */
export async function listDiskVaultFolderNames(
  fileSystem: IFileSystem,
  rootDir: string
): Promise<string[]> {
  try {
    const names = await fileSystem.readdir(rootDir)
    const candidates: string[] = []
    for (const name of names) {
      if (name.startsWith('.')) continue
      if (ROOT_VAULT_SKIP_DIR_NAMES.has(name)) continue
      if (name === NEXT_REGISTRY_FILENAME) continue
      candidates.push(name)
    }
    if (candidates.length === 0) return []

    const isDirFlags = new Array<boolean>(candidates.length).fill(false)
    let cursor = 0
    const workerCount = Math.min(LIST_VAULT_STAT_CONCURRENCY, candidates.length)
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < candidates.length) {
          const idx = cursor++
          const full = path.join(rootDir, candidates[idx]!)
          const stat = await fileSystem.stat(full).catch(() => null)
          isDirFlags[idx] = Boolean(stat?.isDirectory)
        }
      })
    )

    const folders: string[] = []
    for (let i = 0; i < candidates.length; i++) {
      if (isDirFlags[i]) folders.push(candidates[i]!)
    }
    return folders
  } catch {
    // ignore unreadable root
    return []
  }
}
