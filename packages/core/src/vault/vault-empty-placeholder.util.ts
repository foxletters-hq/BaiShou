import type { IFileSystem } from '../fs/file-system.types'
import * as path from '../fs/path.util'
import { isSessionColdShardFileName } from '../session/session-cold-shard.helper'

const MAX_DIR_SCAN_DEPTH = 16
/** 单会话主 JSON 超过 1MB 必然包含历史内容，直接判非空，避免移动端外部存储大文件读取阻塞 */
const MAX_EMPTY_SESSION_JSON_BYTES = 1024 * 1024

export interface VaultEmptyPlaceholderCheckOptions {
  /** 可选外部日记挂载目录 */
  externalJournalsDir?: string | null
  /** 可选外部周期总结挂载目录 */
  externalSummariesDir?: string | null
}

async function directoryHasAnyMarkdownFile(
  fileSystem: IFileSystem,
  dirPath: string,
  depth = 0
): Promise<boolean> {
  if (depth > MAX_DIR_SCAN_DEPTH) {
    // 嵌套层级异常深，保守视为非空
    return true
  }
  let exists = false
  try {
    exists = await fileSystem.exists(dirPath)
  } catch {
    return true
  }
  if (!exists) return false

  let entries: string[]
  try {
    entries = await fileSystem.readdir(dirPath)
  } catch {
    return true
  }

  for (const name of entries) {
    if (!name || name.startsWith('.')) continue
    const fullPath = path.join(dirPath, name)
    let stat: { isFile: boolean; isDirectory: boolean; size?: number }
    try {
      stat = await fileSystem.stat(fullPath)
    } catch {
      return true
    }
    if (stat.isFile) {
      if (name.toLowerCase().endsWith('.md')) {
        return true
      }
      continue
    }
    if (stat.isDirectory) {
      if (await directoryHasAnyMarkdownFile(fileSystem, fullPath, depth + 1)) {
        return true
      }
    }
  }

  return false
}

async function sessionsDirHasUserMessages(
  fileSystem: IFileSystem,
  sessionsDir: string
): Promise<boolean> {
  let exists = false
  try {
    exists = await fileSystem.exists(sessionsDir)
  } catch {
    return true
  }
  if (!exists) return false

  let entries: string[]
  try {
    entries = await fileSystem.readdir(sessionsDir)
  } catch {
    return true
  }

  for (const name of entries) {
    if (!name || name.startsWith('.')) continue
    if (!name.toLowerCase().endsWith('.json')) continue

    // 存在任意冷分片说明已有历史对话消息
    if (isSessionColdShardFileName(name)) {
      return true
    }

    const fullPath = path.join(sessionsDir, name)
    let stat: { isFile: boolean; isDirectory: boolean; size?: number }
    try {
      stat = await fileSystem.stat(fullPath)
    } catch {
      return true
    }
    if (!stat.isFile) continue
    if (typeof stat.size === 'number' && stat.size > MAX_EMPTY_SESSION_JSON_BYTES) {
      return true
    }

    let parsed: unknown
    try {
      const raw = await fileSystem.readFile(fullPath, 'utf8')
      parsed = JSON.parse(raw)
    } catch {
      // 会话文件不可读或解析失败时保守判非空
      return true
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return true
    }
    const sessionObj = parsed as { messages?: unknown; coldShards?: unknown }
    if (Array.isArray(sessionObj.coldShards) && sessionObj.coldShards.length > 0) {
      return true
    }
    if (
      Array.isArray(sessionObj.messages) &&
      sessionObj.messages.some(
        (msg) =>
          Boolean(msg) && typeof msg === 'object' && (msg as { role?: unknown }).role === 'user'
      )
    ) {
      return true
    }
  }

  return false
}

/**
 * 审慎判断本地小窝目录是否处于「全新空白占位状态」：
 * - 磁盘上无任何日记 `.md`（含 `Journals`、`Diary` 及可选外部日记挂载目录）；
 * - 磁盘上无任何周期总结 `.md`（含 `Archives`、`Summaries` 及可选外部总结挂载目录）；
 * - `Sessions/` 下无包含用户消息（`role === 'user'`）或冷分片的会话文件（允许空目录或 0 用户消息默认壳）。
 *
 * 任意目录读取或会话解析异常一律保守返回 `false`（宁可不自动切换，绝不误切走用户已有内容）。
 */
export async function isVaultEmptyPlaceholderOnDisk(
  fileSystem: IFileSystem,
  vaultPath: string,
  options?: VaultEmptyPlaceholderCheckOptions
): Promise<boolean> {
  const plainVaultPath = vaultPath.replace(/^file:\/\//, '').trim()
  if (!plainVaultPath) return false

  const markdownDirs = new Set<string>([
    path.join(plainVaultPath, 'Journals'),
    path.join(plainVaultPath, 'Diary'),
    path.join(plainVaultPath, 'Archives'),
    path.join(plainVaultPath, 'Summaries')
  ])

  const extJournals = options?.externalJournalsDir?.replace(/^file:\/\//, '').trim()
  if (extJournals) markdownDirs.add(extJournals)
  const extSummaries = options?.externalSummariesDir?.replace(/^file:\/\//, '').trim()
  if (extSummaries) markdownDirs.add(extSummaries)

  for (const dir of markdownDirs) {
    if (await directoryHasAnyMarkdownFile(fileSystem, dir)) {
      return false
    }
  }

  const sessionsDir = path.join(plainVaultPath, 'Sessions')
  if (await sessionsDirHasUserMessages(fileSystem, sessionsDir)) {
    return false
  }

  return true
}
