import { path, type IFileSystem } from '@baishou/core-mobile'
import { logger, type ISqlExecutor } from '@baishou/shared'
import {
  MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES,
  isOversizedReadFailure
} from './mobile-file-read-limits'
import {
  parseSessionMetaFromHead,
  patchLargeSessionJsonHeader,
  type HeadSessionMetaResult,
  type SessionMeta
} from './mobile-session-head-json.util'

export { parseSessionMetaFromHead, patchLargeSessionJsonHeader }
export type { HeadSessionMetaResult, SessionMeta }

export type SqlParam = string | number | ArrayBuffer | Uint8Array | null

export type AutoHealSqlRunner =
  | ISqlExecutor
  | ((sql: string, params?: SqlParam[]) => Promise<{ rows: unknown[] }>)

export interface RegistryEntry {
  id?: string
  name?: string
  [key: string]: unknown
}

/** 仅识别系统默认小窝 Personal 后面追加 2 位以上数字的目录 */
export const DERIVATIVE_DIR_PATTERN = /^Personal(\d{2,})$/

/** 元数据头部嗅探字节数（32KB），覆盖全部常规嵌套/扁平会话头 */
export const SESSION_META_HEAD_READ_BYTES = 32 * 1024

/** 仅当头部 32KB 未命中且文件体积 <= 2MB 时才允许回退整文件读入嗅探 */
export const SESSION_META_FULL_READ_FALLBACK_MAX_BYTES = 2 * 1024 * 1024

/** 超过 2MB 的大文件优先使用 Kotlin 原生 64KB 流式重写，避免进入 JS 堆 */
export const LARGE_SESSION_NATIVE_REWRITE_MIN_BYTES = 2 * 1024 * 1024

/** 超过 8MB 的单文件若无原生流式重写通道，优先走零完整 JSON.parse 切片替换或跳过 JS 重写 */
export const LARGE_SESSION_PATCH_THRESHOLD_CHARS = 8 * 1024 * 1024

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

export function yieldAutoHealEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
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
 * 轻量读取单个会话文件的元数据与体积：
 * 优先调用 `fileSystem.readFileHead(filePath, 32KB)` 嗅探，不把大文件装进堆内存；
 * 仅在头部未命中且文件 <= 2MB 时回退全文解析，并立即丢弃全文字符串。
 */
export async function readSessionMetaLightweight(
  fileSystem: IFileSystem,
  filePath: string
): Promise<{ meta: SessionMeta; size?: number }> {
  let size: number | undefined
  try {
    const st = await fileSystem.stat(filePath)
    if (typeof st.size === 'number' && Number.isFinite(st.size)) {
      size = st.size
    }
  } catch {
    // ignore stat failures; read attempt below will handle ENOENT
  }

  if (typeof fileSystem.readFileHead === 'function') {
    const head = await fileSystem.readFileHead(filePath, SESSION_META_HEAD_READ_BYTES)
    const parsedHead = parseSessionMetaFromHead(head)
    if (parsedHead.complete) {
      return {
        meta: {
          id: parsedHead.id,
          vaultName: parsedHead.vaultName,
          vaultId: parsedHead.vaultId
        },
        size
      }
    }
    if (size != null && size > SESSION_META_FULL_READ_FALLBACK_MAX_BYTES) {
      return {
        meta: {
          id: parsedHead.id,
          vaultName: parsedHead.vaultName,
          vaultId: parsedHead.vaultId
        },
        size
      }
    }
  }

  if (size != null && size > MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES) {
    logger.warn('[AutoHeal] 跳过超大文件全文嗅探:', { filePath, size })
    return { meta: {}, size }
  }

  const raw = await fileSystem.readFile(filePath, 'utf8')
  const headFirst = parseSessionMetaFromHead(raw.slice(0, SESSION_META_HEAD_READ_BYTES))
  if (headFirst.complete) {
    return {
      meta: {
        id: headFirst.id,
        vaultName: headFirst.vaultName,
        vaultId: headFirst.vaultId
      },
      size: size ?? raw.length
    }
  }
  return { meta: parseSessionMeta(raw), size: size ?? raw.length }
}

/**
 * 规范化会话主文件 JSON 文本：
 * 兼容标准嵌套格式 `{ session: { vaultId, vaultName, assistantId }, messages: [...] }`
 * 以及遗留扁平格式 `{ vaultId, vaultName, assistantId }`，确保两层均对齐至目标仓库与系统助手 latte。
 * 对超过 8MB 的大文件自动优先走零完整 AST 的局部头部切片替换，避免多份 pretty-printed 副本触发 OOM。
 */
export function sanitizeSessionJsonContent(
  rawContent: string,
  targetVaultName: string,
  targetVaultId: string,
  options?: { preferInPlacePatch?: boolean }
): string {
  if (options?.preferInPlacePatch || rawContent.length > LARGE_SESSION_PATCH_THRESHOLD_CHARS) {
    const patched = patchLargeSessionJsonHeader(rawContent, targetVaultName, targetVaultId)
    if (patched !== null) return patched
    if (rawContent.length > LARGE_SESSION_PATCH_THRESHOLD_CHARS) {
      return rawContent
    }
  }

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

export async function repairSinglePersonalSessionFile(params: {
  fileSystem: IFileSystem
  filePath: string
  fileName: string
  size?: number
  targetVaultId: string
}): Promise<'updated' | 'unchanged' | 'skipped-oversized'> {
  const { fileSystem, filePath, fileName, size, targetVaultId } = params

  if (
    size != null &&
    size >= LARGE_SESSION_NATIVE_REWRITE_MIN_BYTES &&
    typeof fileSystem.rewriteSessionJsonMeta === 'function'
  ) {
    const rewritten = await fileSystem.rewriteSessionJsonMeta(filePath, 'Personal', targetVaultId)
    if (rewritten) return 'updated'
  }

  if (size != null && size > LARGE_SESSION_PATCH_THRESHOLD_CHARS) {
    logger.warn('[AutoHeal] 跳过超大单文件 JS 堆原地重写（交由流式入库对齐归属）:', {
      fileName,
      size
    })
    return 'skipped-oversized'
  }

  try {
    let raw: string | null = await fileSystem.readFile(filePath, 'utf8')
    let sanitized: string | null = sanitizeSessionJsonContent(raw, 'Personal', targetVaultId)
    const changed = sanitized !== raw
    raw = null
    if (changed) {
      await fileSystem.writeFile(filePath, sanitized, 'utf8')
      sanitized = null
      return 'updated'
    }
    sanitized = null
    return 'unchanged'
  } catch (err) {
    if (isOversizedReadFailure(err)) {
      logger.warn('[AutoHeal] 读取大文件触发保护阈值，跳过原地重写:', { fileName })
      return 'skipped-oversized'
    }
    throw err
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
