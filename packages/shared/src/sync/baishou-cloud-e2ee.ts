import type {
  ManifestEntry,
  RemovedManifestEntry,
  SyncManifest
} from '../types/version-control.types'
import { hmacSha256Pure } from '../utils/sha256-pure'
import { bytesToHex, hexToBytes } from './baishou-cloud-aes-gcm.util'
import { parseRecoveryKeyToDekHex } from './baishou-cloud-e2ee.util'

const PLAINTEXT_MD5_HEX_RE = /^[0-9a-f]{32}$/i
const KEYED_CONTENT_HASH_HEX_RE = /^[0-9a-f]{64}$/i

/**
 * 内存级 `SyncManifest -> dekHex` 弱引用绑定表：
 * 使通用三路合并、差异保护、墓碑比对在不污染磁盘 JSON 的前提下自动将遗留 32 位明文 MD5 投影到同一 64 位密钥哈希空间。
 */
const MANIFEST_DEK_BINDINGS = new WeakMap<SyncManifest, string>()

/** 判断字符串是否为 32 位十六进制明文 MD5 */
export function isPlaintextMd5Hex(value: string | null | undefined): boolean {
  return PLAINTEXT_MD5_HEX_RE.test((value ?? '').trim())
}

/** 判断字符串是否为 64 位十六进制 DEK 绑定内容哈希 */
export function isKeyedContentHashHex(value: string | null | undefined): boolean {
  return KEYED_CONTENT_HASH_HEX_RE.test((value ?? '').trim())
}

function asciiHexToBytes(asciiHex: string): Uint8Array {
  const out = new Uint8Array(asciiHex.length)
  for (let i = 0; i < asciiHex.length; i++) {
    out[i] = asciiHex.charCodeAt(i)
  }
  return out
}

/**
 * 计算白守官方云零外部依赖同步 `HMAC-SHA256` 密钥绑定内容指纹：
 * - 密钥：64 位十六进制 DEK 解码后的 32 字节原始密钥（等价于 `Buffer.from(dekHex, 'hex')`）
 * - 消息：32 位小写明文 MD5 的 UTF-8/ASCII 字节序列（等价于 `Buffer.from(md5Lower, 'utf8')`）
 * - 输出：64 位小写十六进制字符串
 */
export function computeBaiShouCloudKeyedContentHash(
  dekHex: string,
  plaintextMd5Hex: string
): string {
  const cleanDekHex = parseRecoveryKeyToDekHex(dekHex)
  const cleanMd5 = (plaintextMd5Hex ?? '').trim().toLowerCase()
  if (!PLAINTEXT_MD5_HEX_RE.test(cleanMd5)) {
    throw new Error(
      'Invalid plaintextMd5Hex for computeBaiShouCloudKeyedContentHash: expected 32-char hex MD5'
    )
  }
  const dekBytes = hexToBytes(cleanDekHex)
  const messageBytes = asciiHexToBytes(cleanMd5)
  return bytesToHex(hmacSha256Pure(dekBytes, messageBytes))
}

/**
 * 将明文 32 位 MD5 或已是 64 位密钥绑定哈希的值统一归一化为 64 位小写密钥哈希。
 */
export function normalizeBaiShouCloudContentHash(dekHex: string, hashOrMd5: string): string {
  const cleanDekHex = parseRecoveryKeyToDekHex(dekHex)
  const cleanHash = (hashOrMd5 ?? '').trim().toLowerCase()
  if (KEYED_CONTENT_HASH_HEX_RE.test(cleanHash)) {
    return cleanHash
  }
  if (PLAINTEXT_MD5_HEX_RE.test(cleanHash)) {
    return computeBaiShouCloudKeyedContentHash(cleanDekHex, cleanHash)
  }
  throw new Error(
    'Invalid content hash for BaiShou Cloud: expected 32-char plaintext MD5 or 64-char keyed hash'
  )
}

/**
 * 在已知 `dekHex` 时安全比对两个同步指纹（兼容 32 位遗留明文 MD5 与 64 位密钥绑定哈希混合比对）。
 */
export function areSyncContentHashesEqual(
  leftHash: string | null | undefined,
  rightHash: string | null | undefined,
  dekHex?: string | null
): boolean {
  const a = (leftHash ?? '').trim().toLowerCase()
  const b = (rightHash ?? '').trim().toLowerCase()
  if (!a || !b) return false
  if (a === b) return true
  if (!dekHex) return false
  try {
    const normA =
      PLAINTEXT_MD5_HEX_RE.test(a) || KEYED_CONTENT_HASH_HEX_RE.test(a)
        ? normalizeBaiShouCloudContentHash(dekHex, a)
        : a
    const normB =
      PLAINTEXT_MD5_HEX_RE.test(b) || KEYED_CONTENT_HASH_HEX_RE.test(b)
        ? normalizeBaiShouCloudContentHash(dekHex, b)
        : b
    return normA === normB
  } catch {
    return false
  }
}

/** 为内存中的 `SyncManifest` 绑定当前官方云会话的 `dekHex`（WeakMap，不落盘） */
export function bindBaiShouCloudManifestDek(
  manifest: SyncManifest,
  dekHex: string | null | undefined
): SyncManifest {
  const raw = (dekHex ?? '').trim()
  if (!raw) return manifest
  try {
    const cleanDekHex = parseRecoveryKeyToDekHex(raw)
    MANIFEST_DEK_BINDINGS.set(manifest, cleanDekHex)
  } catch {
    // 非法 DEK 时保持无绑定
  }
  return manifest
}

/** 从一组参与合并或校验的 `SyncManifest` 中读取已绑定的官方云 `dekHex` */
export function getBoundBaiShouCloudManifestDek(
  ...manifests: Array<SyncManifest | null | undefined>
): string | null {
  for (const manifest of manifests) {
    if (!manifest) continue
    const found = MANIFEST_DEK_BINDINGS.get(manifest)
    if (found) return found
  }
  return null
}

function projectEntryHash(hash: string, cleanDekHex: string): string {
  const trimmed = (hash ?? '').trim()
  if (KEYED_CONTENT_HASH_HEX_RE.test(trimmed)) {
    return trimmed.toLowerCase()
  }
  if (PLAINTEXT_MD5_HEX_RE.test(trimmed)) {
    return computeBaiShouCloudKeyedContentHash(cleanDekHex, trimmed)
  }
  return trimmed
}

/**
 * 将 `SyncManifest`（含 `files` 与 `removed` 墓碑）中的所有 32 位明文 MD5 确定性投影为 64 位 DEK 密钥哈希，
 * 并在内存中记录 `dekHex` 弱引用绑定，确保 `localManifest`、`ancestorSnapshot`、`remoteManifest` 口径完全一致。
 */
export function projectSyncManifestToBaiShouCloudKeyedHashes(
  manifest: SyncManifest,
  dekHex: string | null | undefined
): SyncManifest {
  const rawDek = (dekHex ?? '').trim()
  if (!rawDek) return manifest

  let cleanDekHex: string
  try {
    cleanDekHex = parseRecoveryKeyToDekHex(rawDek)
  } catch {
    return manifest
  }

  let changed = false
  const nextFiles: Record<string, ManifestEntry> = {}
  for (const [filePath, entry] of Object.entries(manifest.files ?? {})) {
    const projectedHash = projectEntryHash(entry.hash, cleanDekHex)
    if (projectedHash !== entry.hash) {
      changed = true
      nextFiles[filePath] = { ...entry, hash: projectedHash }
    } else {
      nextFiles[filePath] = entry
    }
  }

  let nextRemoved: Record<string, RemovedManifestEntry> | undefined = manifest.removed
  if (manifest.removed) {
    const rebuiltRemoved: Record<string, RemovedManifestEntry> = {}
    let removedChanged = false
    for (const [filePath, entry] of Object.entries(manifest.removed)) {
      const projectedHash = projectEntryHash(entry.hash, cleanDekHex)
      if (projectedHash !== entry.hash) {
        removedChanged = true
        rebuiltRemoved[filePath] = { ...entry, hash: projectedHash }
      } else {
        rebuiltRemoved[filePath] = entry
      }
    }
    if (removedChanged) {
      changed = true
      nextRemoved = rebuiltRemoved
    }
  }

  MANIFEST_DEK_BINDINGS.set(manifest, cleanDekHex)
  if (!changed) {
    return manifest
  }

  const projected: SyncManifest = {
    ...manifest,
    files: nextFiles,
    ...(nextRemoved !== undefined ? { removed: nextRemoved } : {})
  }
  MANIFEST_DEK_BINDINGS.set(projected, cleanDekHex)
  return projected
}
