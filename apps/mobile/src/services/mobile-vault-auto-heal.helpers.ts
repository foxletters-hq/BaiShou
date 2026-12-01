import { path, type IFileSystem } from '@baishou/core-mobile'
import { type ISqlExecutor } from '@baishou/shared'

export type SqlParam = string | number | ArrayBuffer | Uint8Array | null

export type AutoHealSqlRunner =
  | ISqlExecutor
  | ((sql: string, params?: SqlParam[]) => Promise<{ rows: unknown[] }>)

export interface RegistryEntry {
  id?: string
  name?: string
  [key: string]: unknown
}

export interface SessionMeta {
  id?: string
  vaultName?: string
  vaultId?: string
}

/** 仅识别系统默认小窝 Personal 后面追加 2 位以上数字的目录 */
export const DERIVATIVE_DIR_PATTERN = /^Personal(\d{2,})$/

export async function runSql(
  executor: AutoHealSqlRunner,
  sql: string,
  params?: SqlParam[]
): Promise<void> {
  if ('execute' in executor && typeof executor.execute === 'function') {
    await executor.execute({ sql, args: params })
  } else if (typeof executor === 'function') {
    await executor(sql, params)
  }
}

export function parseSessionMeta(raw: string): SessionMeta {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null
    if (!parsed || typeof parsed !== 'object') return {}
    const nested =
      parsed.session && typeof parsed.session === 'object'
        ? (parsed.session as Record<string, unknown>)
        : null
    const id = nested?.id ?? parsed.id
    return {
      id: typeof id === 'string' ? id : undefined,
      vaultName:
        typeof nested?.vaultName === 'string'
          ? nested.vaultName
          : typeof parsed.vaultName === 'string'
            ? parsed.vaultName
            : undefined,
      vaultId:
        typeof nested?.vaultId === 'string'
          ? nested.vaultId
          : typeof parsed.vaultId === 'string'
            ? parsed.vaultId
            : undefined
    }
  } catch {
    return {}
  }
}

/**
 * 规范化会话主文件 JSON 文本：
 * 兼容标准嵌套格式 `{ session: { vaultId, vaultName, assistantId }, messages: [...] }`
 * 以及遗留扁平格式 `{ vaultId, vaultName, assistantId }`，确保两层均对齐至目标仓库与系统助手 latte。
 */
export function sanitizeSessionJsonContent(
  rawContent: string,
  targetVaultName: string,
  targetVaultId: string
): string {
  try {
    const parsed = JSON.parse(rawContent) as Record<string, unknown> | null
    if (!parsed || typeof parsed !== 'object') return rawContent

    if (parsed.session && typeof parsed.session === 'object') {
      const sessionObj = parsed.session as Record<string, unknown>
      sessionObj.vaultName = targetVaultName
      sessionObj.vaultId = targetVaultId
      if (!sessionObj.assistantId || sessionObj.assistantId === 'default') {
        sessionObj.assistantId = 'latte'
      }
    }

    parsed.vaultName = targetVaultName
    parsed.vaultId = targetVaultId
    if (!parsed.assistantId || parsed.assistantId === 'default') {
      parsed.assistantId = 'latte'
    }

    return JSON.stringify(parsed, null, 2)
  } catch {
    return rawContent
  }
}

export async function readRegistryEntries(
  fileSystem: IFileSystem,
  storageRoot: string
): Promise<RegistryEntry[]> {
  const registryPath = path.join(storageRoot, 'vault_registry.json')
  try {
    if (!(await fileSystem.exists(registryPath))) return []
    const raw = await fileSystem.readFile(registryPath, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter((item: unknown): item is RegistryEntry => {
          return Boolean(
            item && typeof item === 'object' && typeof (item as RegistryEntry).name === 'string'
          )
        })
      : []
  } catch {
    return []
  }
}

export async function writeRegistryEntries(
  fileSystem: IFileSystem,
  storageRoot: string,
  entries: RegistryEntry[]
): Promise<void> {
  const registryPath = path.join(storageRoot, 'vault_registry.json')
  await fileSystem.writeFile(registryPath, JSON.stringify(entries, null, 2), 'utf8')
}
