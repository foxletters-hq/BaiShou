import {
  clearRagDiaryEmbedFailure,
  EMBEDDING_MIGRATION_STATE_KEY,
  LEGACY_UPGRADE_RAG_NOTICE_COUNT_KEY,
  sanitizeVaultSettingsOverridesMap,
  USER_PROFILE_SETTINGS_KEY,
  VAULT_CHAT_BACKGROUNDS_KEY,
  VAULT_SETTINGS_OVERRIDES_FILENAME,
  VAULT_SETTINGS_OVERRIDES_KEY
} from '@baishou/shared'

/** 不同步到 vault 设置目录的键（仅保留在设备侧 SQLite / 本机私有目录） */
export const SETTINGS_SYNC_EXCLUDED_KEYS = new Set([
  'cloud_sync_config',
  'incremental_sync_config',
  /** 桌面全局快捷键：按安装实例保存在 userData，不随工作区共享 */
  'hotkey_config',
  /** 桌面 MCP 服务（端口/令牌）：按安装实例保存，避免 dev/稳定版互相覆盖 */
  'mcp_server_config',
  /** 本机向量重嵌进度状态机：仅对当前设备 SQLite 向量库有效，禁止跨端同步引发反复上传 */
  EMBEDDING_MIGRATION_STATE_KEY,
  /** 旧版升级一次性提示计数：设备本地 UI 状态 */
  LEGACY_UPGRADE_RAG_NOTICE_COUNT_KEY,
  /** 按小窝隔离的对话背景配置（设备本地偏好，与不参与同步的 `Attachments/backgrounds/` 对齐） */
  VAULT_CHAT_BACKGROUNDS_KEY,
  /** 本机一次性衍生数据迁移/回填完成标记，不随工作区配置跨端同步 */
  '__derived_hydration_state_v1',
  /** 本机会话文件名→内部 session.id 别名缓存，仅用于避免冷启动重复读盘，不跨端同步 */
  '__session_file_aliases_v1',
  /** 本机已同步会话磁盘 mtime/size 水位缓存，避免历史会话重复全量灌库，不跨端同步 */
  '__session_sync_mtime_v1',
  /** 本机 SQLite Agent FTS rowid 触发器对齐迁移版本印记，严禁跨端同步污染其他设备 */
  '__agent_fts_rowid_sync_version',
  /** 本机 SQLite Agent Schema 兼容性迁移版本印记，严禁跨端同步污染其他设备 */
  '__agent_schema_compat_version'
])

/**
 * 判定设置键是否属于设备本地/内部迁移键（严禁写入同步目录或从磁盘反向覆盖）。
 * 除显式白名单外，统一兜底屏蔽所有 `__` 前缀内部键，防止未来新增本机迁移印记意外泄露到云同步。
 */
export function isExcludedSettingsSyncKey(key: string): boolean {
  return SETTINGS_SYNC_EXCLUDED_KEYS.has(key) || key.startsWith('__')
}

const DOMAIN_FILE_BY_KEY: Record<string, string> = {
  ai_providers: 'ai_providers.json',
  global_models: 'global_models.json',
  [VAULT_SETTINGS_OVERRIDES_KEY]: VAULT_SETTINGS_OVERRIDES_FILENAME,
  [USER_PROFILE_SETTINGS_KEY]: 'user_profile.json',
  user_profile: 'user_profile.json',
  prompt_shortcuts_v2: 'prompt_shortcuts.json',
  prompt_shortcuts: 'prompt_shortcuts.json'
}

/** 所有合法的 settings 域文件名（用于写入时清理空域、避免残留键复活） */
export const SETTINGS_DOMAIN_FILE_NAMES = new Set<string>([
  'app_preferences.json',
  ...new Set(Object.values(DOMAIN_FILE_BY_KEY))
])

export const LEGACY_SETTINGS_FILENAME = 'settings.json'
export const LEGACY_SETTINGS_MIGRATED_SUFFIX = '.migrated'

export function getSettingsDomainFileName(key: string): string {
  return DOMAIN_FILE_BY_KEY[key] ?? 'app_preferences.json'
}

function sanitizeSettingValueForSyncDisk(key: string, value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return value
  }
  if (key === VAULT_SETTINGS_OVERRIDES_KEY) {
    return sanitizeVaultSettingsOverridesMap(value)
  }
  if (key === 'rag_config') {
    return clearRagDiaryEmbedFailure(value as never)
  }
  if (key === 'feature_settings' || key === 'settings') {
    const {
      telemetryEnabled: _telemetryEnabled,
      telemetryInstallId: _telemetryInstallId,
      telemetryLastPingDate: _pingDate,
      ...rest
    } = value as Record<string, unknown>
    return rest
  }
  return value
}

export function groupSettingsByDomainFile(
  settingsMap: Record<string, unknown>
): Record<string, Record<string, unknown>> {
  const groups: Record<string, Record<string, unknown>> = {}
  for (const [key, value] of Object.entries(settingsMap)) {
    if (isExcludedSettingsSyncKey(key)) continue
    const sanitized = sanitizeSettingValueForSyncDisk(key, value)
    if (
      key === VAULT_SETTINGS_OVERRIDES_KEY &&
      (!sanitized ||
        typeof sanitized !== 'object' ||
        Object.keys(sanitized as Record<string, unknown>).length === 0)
    ) {
      continue
    }
    const fileName = getSettingsDomainFileName(key)
    if (!groups[fileName]) groups[fileName] = {}
    groups[fileName][key] = sanitized
  }
  return groups
}

export function mergeDomainFileContents(
  files: Record<string, Record<string, unknown>>
): Record<string, unknown> {
  const merged: Record<string, unknown> = {}
  for (const content of Object.values(files)) {
    Object.assign(merged, content)
  }
  return merged
}

/** 磁盘域文件 mtime 不新于 SQLite 写入时，跳过 fullResyncFromDisk 覆盖 */
export function shouldApplyDiskSettingsKey(
  diskFileMtimeMs: number | null | undefined,
  sqliteUpdatedAt: Date | null | undefined
): boolean {
  if (sqliteUpdatedAt == null) return true
  const dbMs = sqliteUpdatedAt.getTime()
  if (!Number.isFinite(dbMs)) return true
  if (diskFileMtimeMs == null || diskFileMtimeMs <= 0) return true
  return diskFileMtimeMs >= dbMs
}
