import { SettingsRepository } from '@baishou/database'
import {
  logger,
  SHORTCUT_TRACE_CHAIN,
  traceCall,
  migrateUserProfileSettingsKey,
  migrateSummaryConfigLegacyTemplates,
  stripLegacyDefaultSummaryTemplates,
  GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY,
  USER_PROFILE_SETTINGS_KEY,
  getVaultGraphSelfNameConfigured,
  setVaultGraphSelfNameConfigured,
  shouldPreferDiskUserProfileOverSqlite,
  normalizePersistedAvatarPath,
  BAISHOU_AGENT_GATE_CONFIG_KEY,
  VAULT_CHAT_BACKGROUNDS_KEY,
  VAULT_SETTINGS_OVERRIDES_KEY,
  applyVaultChatBackgroundToProfile,
  clearVaultAllModelOverrides,
  clearVaultModelSlotOverride,
  deleteVaultOverridesEntry,
  isVaultOverridableSettingsKey,
  pruneDeletedVaultOverrides,
  pruneInvalidVaultModelOverrides,
  resolveEffectiveScopedSetting,
  sanitizeVaultChatBackgroundConfig,
  sanitizeVaultChatBackgroundsMap,
  sanitizeVaultSettingsOverridesMap,
  setVaultModelSlotOverride,
  setVaultModelSlotReasoningEffort,
  setVaultScopedSettingOverride,
  type AIProviderConfig,
  type GlobalModelsConfig,
  type ModelReasoningSlot,
  type ReasoningEffortSetting,
  type UserProfile,
  type SummaryConfig,
  type BaishouAgentGateConfig,
  type VaultChatBackgroundConfig,
  type VaultChatBackgroundsMap,
  type VaultOverridableModelSlot,
  type VaultOverridableSettingsKey,
  type VaultSettingsOverrideEntry,
  type VaultSettingsOverridesMap
} from '@baishou/shared'
import { SettingsFileService } from './settings-file.service'
import {
  getSettingsDomainFileName,
  isExcludedSettingsSyncKey,
  shouldApplyDiskSettingsKey
} from './settings-domain.util'
import { emitDomainMutation } from '../events'

export interface SettingsGetOptions {
  /**
   * `effective`（默认）：对支持按小窝覆写的键自动叠加当前小窝覆写（Embedding 永不覆写）；
   * `global`：仅读取全局基线原值（供全局设置编辑器与全局局部更新使用，防止小窝覆写回灌全局）。
   */
  scope?: 'effective' | 'global'
  /** 显式指定目标小窝 ID；省略时使用注入的活跃小窝解析回调 */
  vaultId?: string | null
}

const PROMPT_SHORTCUTS_KEY = 'prompt_shortcuts_v2'

function shouldTraceSettingsKey(key: string): boolean {
  return key === PROMPT_SHORTCUTS_KEY || key === 'prompt_shortcuts'
}

/**
 * 掌管全局状态的大设置管理器管线。
 * 将纯单机 SQLite KV转化为多设备系统隐蔽同步字典。
 */
export class SettingsManagerService {
  private flushToDiskTimer: ReturnType<typeof setTimeout> | null = null
  private flushToDiskPromise: Promise<void> | null = null
  private disposed = false
  /** 仅追踪未落盘的内存/SQLite 变更版本，切后台时据此跳过无效全量写盘 */
  private pendingDiskMutationSeq = 0
  private flushedDiskMutationSeq = 0

  constructor(
    private readonly repo: SettingsRepository,
    private readonly fileService: SettingsFileService,
    private readonly resolveActiveVaultId?: () => string | null | undefined,
    private readonly resolveLegacyVaultId?: () => string | null | undefined,
    private readonly resolveAllVaultIds?: () => readonly string[] | undefined
  ) {}

  getActiveVaultId(): string | undefined {
    const id = this.resolveActiveVaultId?.()
    return typeof id === 'string' && id.trim() ? id.trim() : undefined
  }

  getActiveLegacyVaultId(): string | undefined {
    const id = this.resolveLegacyVaultId?.()
    return typeof id === 'string' && id.trim() ? id.trim() : undefined
  }

  getAllVaultIds(): readonly string[] | undefined {
    return this.resolveAllVaultIds?.()
  }

  private resolveTargetVaultId(explicitVaultId?: string | null): string | null {
    const raw = explicitVaultId !== undefined ? explicitVaultId : this.resolveActiveVaultId?.()
    return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : null
  }

  private async persistVaultOverridesMap(nextMap: VaultSettingsOverridesMap): Promise<void> {
    const sanitized = sanitizeVaultSettingsOverridesMap(nextMap)
    if (Object.keys(sanitized).length === 0) {
      await this.repo.delete(VAULT_SETTINGS_OVERRIDES_KEY)
    } else {
      await this.repo.set(VAULT_SETTINGS_OVERRIDES_KEY, sanitized)
    }
    this.pendingDiskMutationSeq += 1
    await this.flushToDisk()
    emitDomainMutation({
      domain: 'settings',
      action: 'update',
      meta: { key: VAULT_SETTINGS_OVERRIDES_KEY }
    })
  }

  async get<T>(key: string, options?: SettingsGetOptions): Promise<T | null> {
    const read = async (): Promise<T | null> => {
      if (options?.scope !== 'global' && key === GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY) {
        const targetVaultId = this.resolveTargetVaultId(options?.vaultId)
        if (targetVaultId) {
          const legacyFlag = await this.repo.get<boolean>(GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY)
          const configured = await getVaultGraphSelfNameConfigured(this, {
            vaultId: targetVaultId,
            legacyGraphConfiguredFlag: legacyFlag
          })
          return configured as unknown as T
        }
      }
      let value: T | null = (await this.repo.get<T>(key)) as T | null
      if (key === 'summary_config' && value && typeof value === 'object') {
        value = stripLegacyDefaultSummaryTemplates(value as SummaryConfig).config as T
      }
      if (options?.scope !== 'global' && isVaultOverridableSettingsKey(key)) {
        const vaultId = this.resolveTargetVaultId(options?.vaultId)
        if (vaultId) {
          const overrides = await this.getVaultOverridesMap()
          const vaultEntry = overrides[vaultId]
          if (vaultEntry) {
            value = resolveEffectiveScopedSetting<T>(key, value, vaultEntry)
            if (key === 'summary_config' && value && typeof value === 'object') {
              value = stripLegacyDefaultSummaryTemplates(value as SummaryConfig).config as T
            }
          }
        }
      }
      if (
        options?.scope !== 'global' &&
        (key === USER_PROFILE_SETTINGS_KEY || key === 'user_profile') &&
        value &&
        typeof value === 'object'
      ) {
        const vaultBg = await this.getVaultChatBackground(options?.vaultId)
        if (vaultBg) {
          value = applyVaultChatBackgroundToProfile(
            value as Record<string, unknown>,
            vaultBg
          ) as unknown as T
        }
      }
      return value
    }
    if (!shouldTraceSettingsKey(key)) {
      return read()
    }
    return traceCall(SHORTCUT_TRACE_CHAIN, 'SettingsManager.get', () => read(), {
      key,
      payload: key
    })
  }

  /** 仅读取全局基线原值（不叠加任何小窝覆写） */
  async getGlobal<T>(key: string): Promise<T | null> {
    return this.get<T>(key, { scope: 'global' })
  }

  /** 对全局 `global_models` 执行安全局部补丁（只基于全局基线合并，杜绝把当前小窝覆写回灌全局） */
  async patchGlobalModels(patch: Partial<GlobalModelsConfig>): Promise<GlobalModelsConfig> {
    const base = ((await this.getGlobal<GlobalModelsConfig>('global_models')) ??
      {}) as GlobalModelsConfig
    const next = { ...base, ...patch } as GlobalModelsConfig
    await this.set('global_models', next)
    return next
  }

  /** 读取全量小窝覆写映射（对应 `.baishou/settings/vault_overrides.json`） */
  async getVaultOverridesMap(): Promise<VaultSettingsOverridesMap> {
    const raw = await this.repo.get<unknown>(VAULT_SETTINGS_OVERRIDES_KEY)
    return sanitizeVaultSettingsOverridesMap(raw)
  }

  /** 读取指定或当前活跃小窝的覆写条目 */
  async getVaultOverride(vaultId?: string | null): Promise<VaultSettingsOverrideEntry | null> {
    const targetId = this.resolveTargetVaultId(vaultId)
    if (!targetId) return null
    const map = await this.getVaultOverridesMap()
    return map[targetId] ?? null
  }

  /** 为指定或当前活跃小窝设置某个非 Embedding 模型槽位覆写 */
  async setVaultModelSlotOverride(
    slot: VaultOverridableModelSlot,
    providerId: string,
    modelId: string,
    options?: { reasoningEffort?: ReasoningEffortSetting; vaultId?: string | null }
  ): Promise<VaultSettingsOverrideEntry | null> {
    const targetId = this.resolveTargetVaultId(options?.vaultId)
    if (!targetId) return null
    const current = await this.getVaultOverridesMap()
    const next = setVaultModelSlotOverride(
      current,
      targetId,
      slot,
      providerId,
      modelId,
      options?.reasoningEffort
    )
    await this.persistVaultOverridesMap(next)
    return next[targetId] ?? null
  }

  /** 为指定或当前活跃小窝设置某个模型槽位的思考强度覆写 */
  async setVaultModelSlotReasoningEffort(
    slot: ModelReasoningSlot,
    effort: ReasoningEffortSetting,
    vaultId?: string | null
  ): Promise<VaultSettingsOverrideEntry | null> {
    const targetId = this.resolveTargetVaultId(vaultId)
    if (!targetId) return null
    const current = await this.getVaultOverridesMap()
    const next = setVaultModelSlotReasoningEffort(current, targetId, slot, effort)
    await this.persistVaultOverridesMap(next)
    return next[targetId] ?? null
  }

  /** 清除指定或当前活跃小窝某个模型槽位的覆写，恢复跟随全局默认 */
  async clearVaultModelSlotOverride(
    slot: VaultOverridableModelSlot,
    vaultId?: string | null
  ): Promise<VaultSettingsOverrideEntry | null> {
    const targetId = this.resolveTargetVaultId(vaultId)
    if (!targetId) return null
    const current = await this.getVaultOverridesMap()
    const next = clearVaultModelSlotOverride(current, targetId, slot)
    await this.persistVaultOverridesMap(next)
    return next[targetId] ?? null
  }

  /** 清除指定或当前活跃小窝的全部模型覆写，全部恢复跟随全局默认 */
  async clearVaultAllModelOverrides(vaultId?: string | null): Promise<void> {
    const targetId = this.resolveTargetVaultId(vaultId)
    if (!targetId) return
    const current = await this.getVaultOverridesMap()
    const next = clearVaultAllModelOverrides(current, targetId)
    await this.persistVaultOverridesMap(next)
  }

  /** 设置或清除指定小窝某个可覆写系统设置键（如 summary_config / diary_template_config 等） */
  async setVaultScopedOverride<K extends VaultOverridableSettingsKey>(
    key: K,
    patch: VaultSettingsOverrideEntry[K] | null | undefined,
    vaultId?: string | null
  ): Promise<VaultSettingsOverrideEntry | null> {
    const targetId = this.resolveTargetVaultId(vaultId)
    if (!targetId) return null
    const current = await this.getVaultOverridesMap()
    const next = setVaultScopedSettingOverride(current, targetId, key, patch)
    await this.persistVaultOverridesMap(next)
    return next[targetId] ?? null
  }

  /** 读取所有小窝的本机对话背景映射 */
  async getVaultChatBackgroundsMap(): Promise<VaultChatBackgroundsMap> {
    const raw = await this.repo.get<unknown>(VAULT_CHAT_BACKGROUNDS_KEY)
    return sanitizeVaultChatBackgroundsMap(raw)
  }

  /** 读取指定或当前活跃小窝的独立对话背景配置 */
  async getVaultChatBackground(vaultId?: string | null): Promise<VaultChatBackgroundConfig | null> {
    const targetId = this.resolveTargetVaultId(vaultId)
    if (!targetId) return null
    const map = await this.getVaultChatBackgroundsMap()
    return map[targetId] ?? null
  }

  /** 设置指定或当前活跃小窝的独立对话背景配置（仅写本机 SQLite，不影响其他小窝与云同步） */
  async setVaultChatBackground(
    patch: Partial<VaultChatBackgroundConfig>,
    vaultId?: string | null
  ): Promise<VaultChatBackgroundConfig | null> {
    const targetId = this.resolveTargetVaultId(vaultId)
    if (!targetId) return null
    const currentMap = await this.getVaultChatBackgroundsMap()
    const existing = currentMap[targetId] ?? { chatBackgroundPath: null }
    const nextConfig = sanitizeVaultChatBackgroundConfig({
      ...existing,
      ...patch
    })
    if (!nextConfig) return null
    const nextMap: VaultChatBackgroundsMap = {
      ...currentMap,
      [targetId]: nextConfig
    }
    await this.repo.set(VAULT_CHAT_BACKGROUNDS_KEY, nextMap)
    emitDomainMutation({
      domain: 'settings',
      action: 'update',
      meta: { key: VAULT_CHAT_BACKGROUNDS_KEY, vaultId: targetId }
    })
    return nextConfig
  }

  /** 删除指定小窝的本机对话背景配置 */
  async deleteVaultChatBackground(vaultId: string): Promise<void> {
    const targetId = vaultId.trim()
    if (!targetId) return
    const currentMap = await this.getVaultChatBackgroundsMap()
    if (!(targetId in currentMap)) return
    const { [targetId]: _removed, ...rest } = currentMap
    if (Object.keys(rest).length === 0) {
      await this.repo.delete(VAULT_CHAT_BACKGROUNDS_KEY)
    } else {
      await this.repo.set(VAULT_CHAT_BACKGROUNDS_KEY, rest)
    }
  }

  /** 删除小窝时同步清理其覆写条目与本机独立对话背景 */
  async deleteVaultOverrides(vaultId: string): Promise<void> {
    const targetId = vaultId.trim()
    if (!targetId) return
    await this.deleteVaultChatBackground(targetId)
    const current = await this.getVaultOverridesMap()
    if (!(targetId in current)) return
    const next = deleteVaultOverridesEntry(current, targetId)
    await this.persistVaultOverridesMap(next)
  }

  /** 裁剪已不存在的小窝覆写条目 */
  async pruneDeletedVaultOverrides(
    validVaultIds: ReadonlySet<string> | readonly string[]
  ): Promise<void> {
    const current = await this.getVaultOverridesMap()
    const next = pruneDeletedVaultOverrides(current, validVaultIds)
    if (Object.keys(next).length === Object.keys(current).length) return
    await this.persistVaultOverridesMap(next)
  }

  /** 供应商停用/模型移除时同步裁剪所有小窝中失效的模型覆写 */
  async pruneInvalidVaultModelOverrides(
    providers: readonly Pick<AIProviderConfig, 'id' | 'isEnabled' | 'enabledModels'>[]
  ): Promise<boolean> {
    const current = await this.getVaultOverridesMap()
    const { map, changed } = pruneInvalidVaultModelOverrides(current, providers)
    if (!changed) return false
    await this.persistVaultOverridesMap(map)
    return true
  }

  async set<T>(key: string, value: T): Promise<void> {
    if (
      key === GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY &&
      Boolean(this.getActiveVaultId()?.trim())
    ) {
      const legacyFlag = await this.repo.get<boolean>(GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY)
      await setVaultGraphSelfNameConfigured(this, Boolean(value), {
        legacyGraphConfiguredFlag: legacyFlag
      })
      emitDomainMutation({ domain: 'settings', action: 'update', meta: { key } })
      return
    }
    if (!shouldTraceSettingsKey(key)) {
      await this.repo.set(key, value)
      this.pendingDiskMutationSeq += 1
      await this.flushToDisk()
      emitDomainMutation({ domain: 'settings', action: 'update', meta: { key } })
      return
    }
    await traceCall(
      SHORTCUT_TRACE_CHAIN,
      'SettingsManager.set',
      async () => {
        await this.repo.set(key, value)
        this.pendingDiskMutationSeq += 1
        await this.flushToDisk()
        emitDomainMutation({ domain: 'settings', action: 'update', meta: { key } })
      },
      { key, payload: value }
    )
  }

  /** 仅写 SQLite，不立刻导出全量 settings.json（配合 scheduleFlushToDisk 用于高频轻量更新） */
  async setWithoutFlush<T>(key: string, value: T): Promise<void> {
    await this.repo.set(key, value)
    this.pendingDiskMutationSeq += 1
  }

  /** 是否存在尚未落盘的设置变更（或排队中的定时写盘） */
  hasPendingDiskFlush(): boolean {
    return (
      this.pendingDiskMutationSeq > this.flushedDiskMutationSeq ||
      this.flushToDiskTimer !== null ||
      this.flushToDiskPromise !== null
    )
  }

  /** 仅在存在未落盘设置变更时刷盘，避免 App 切后台无变更时争抢 SQLite 锁与外部存储 I/O */
  async flushIfDirty(): Promise<void> {
    if (!this.hasPendingDiskFlush()) return
    await this.flushToDisk()
  }

  /** 切库或重建实例前取消未触发的防抖落盘定时器，杜绝访问已关闭数据库连接 */
  dispose(): void {
    this.disposed = true
    if (this.flushToDiskTimer) {
      clearTimeout(this.flushToDiskTimer)
      this.flushToDiskTimer = null
    }
  }

  /** 防抖将 SQLite 全量快照写入磁盘，避免拖拽排序等操作阻塞 UI */
  scheduleFlushToDisk(delayMs = 400): void {
    if (this.disposed) return
    if (this.flushToDiskTimer) clearTimeout(this.flushToDiskTimer)
    this.flushToDiskTimer = setTimeout(() => {
      this.flushToDiskTimer = null
      if (this.disposed) return
      void this.flushToDisk().catch((error: unknown) => {
        if (this.disposed) return
        logger.warn(
          '[SettingsManager] debounced flushToDisk failed:',
          error instanceof Error ? error.message : String(error)
        )
      })
    }, delayMs)
  }

  async flushToDisk(): Promise<void> {
    if (this.disposed) return
    if (this.flushToDiskTimer) {
      clearTimeout(this.flushToDiskTimer)
      this.flushToDiskTimer = null
    }
    if (this.flushToDiskPromise) {
      await this.flushToDiskPromise
      if (this.pendingDiskMutationSeq <= this.flushedDiskMutationSeq) {
        return
      }
    }
    this.flushToDiskPromise = this.flushToDiskUnlocked().finally(() => {
      this.flushToDiskPromise = null
    })
    await this.flushToDiskPromise
  }

  async delete(key: string): Promise<void> {
    await this.repo.delete(key)
    this.pendingDiskMutationSeq += 1
    await this.flushToDisk()
  }

  async getBaishouAgentGateConfig(): Promise<BaishouAgentGateConfig> {
    return this.repo.getBaishouAgentGateConfig()
  }

  async setBaishouAgentGateConfig(config: BaishouAgentGateConfig): Promise<void> {
    await this.set(BAISHOU_AGENT_GATE_CONFIG_KEY, config)
  }

  private async flushToDiskUnlocked(): Promise<void> {
    const targetSeq = this.pendingDiskMutationSeq
    const settingsMap = await this.repo.getAll()
    const shortcutPayload = settingsMap[PROMPT_SHORTCUTS_KEY]
    if (shortcutPayload !== undefined) {
      await traceCall(
        SHORTCUT_TRACE_CHAIN,
        'SettingsManager.flushToDisk',
        () => this.fileService.writeAllSettings(settingsMap),
        { key: PROMPT_SHORTCUTS_KEY, payload: shortcutPayload }
      )
      this.flushedDiskMutationSeq = Math.max(this.flushedDiskMutationSeq, targetSeq)
      return
    }
    await this.fileService.writeAllSettings(settingsMap)
    this.flushedDiskMutationSeq = Math.max(this.flushedDiskMutationSeq, targetSeq)
  }

  /**
   * Vault 或同步下载后从磁盘灌入 SQLite。
   * `diskAuthoritative: true`：强制磁盘→库，禁止库反写盘（避免同步后改 hash 再次 upload）。
   */
  async fullResyncFromDisk(options?: { diskAuthoritative?: boolean }): Promise<void> {
    const diskAuthoritative = Boolean(options?.diskAuthoritative)
    const { settings: settingsMap, domainFileMtimeMs } =
      await this.fileService.readAllSettingsForResync()
    const sqliteMeta = await this.repo.getAllEntriesMeta()
    let sqliteNewerThanDisk = false

    for (const key of Object.keys(settingsMap)) {
      if (isExcludedSettingsSyncKey(key)) continue

      const fileName = getSettingsDomainFileName(key)
      const diskMtime = domainFileMtimeMs[fileName] ?? 0
      const sqliteEntry = sqliteMeta[key]
      const diskShouldOverrideDefaultProfile =
        key === USER_PROFILE_SETTINGS_KEY &&
        shouldPreferDiskUserProfileOverSqlite(settingsMap[key], sqliteEntry?.value)
      if (
        !diskAuthoritative &&
        !diskShouldOverrideDefaultProfile &&
        !shouldApplyDiskSettingsKey(diskMtime, sqliteEntry?.updatedAt ?? null)
      ) {
        sqliteNewerThanDisk = true
        continue
      }

      let value = settingsMap[key]
      if (key === USER_PROFILE_SETTINGS_KEY && value && typeof value === 'object') {
        const profile = value as UserProfile
        if (profile.avatarPath) {
          const normalized = normalizePersistedAvatarPath(profile.avatarPath)
          if (normalized && normalized !== profile.avatarPath) {
            value = { ...profile, avatarPath: normalized }
          }
        }
      }
      await this.repo.set(key, value)
    }
    if (
      diskAuthoritative &&
      !(VAULT_SETTINGS_OVERRIDES_KEY in settingsMap) &&
      sqliteMeta[VAULT_SETTINGS_OVERRIDES_KEY]
    ) {
      await this.repo.delete(VAULT_SETTINGS_OVERRIDES_KEY)
    }
    const migratedProfile = await migrateUserProfileSettingsKey(this.repo)
    const migratedSummary = await migrateSummaryConfigLegacyTemplates(this.repo)
    if (!diskAuthoritative && (sqliteNewerThanDisk || migratedProfile || migratedSummary)) {
      await this.flushToDiskUnlocked()
    }
  }
}
