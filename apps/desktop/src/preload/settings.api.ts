import { ipcRenderer } from 'electron'
import type { TtsSynthesizeFromSettingsResult, TtsVoiceOption } from '@baishou/shared'

export const settingsApi = {
  settings: {
    getProviders: () => ipcRenderer.invoke('settings:get-providers'),
    setProviders: (providers: any[]) => ipcRenderer.invoke('settings:set-providers', providers),
    patchProvider: (providerId: string, updates: Record<string, unknown>) =>
      ipcRenderer.invoke('settings:patch-provider', providerId, updates),
    getGlobalModels: () => ipcRenderer.invoke('settings:get-global-models'),
    getGlobalModelsBase: () => ipcRenderer.invoke('settings:get-global-models-base'),
    setGlobalModels: (config: any) => ipcRenderer.invoke('settings:set-global-models', config),
    patchGlobalModels: (patch: any) => ipcRenderer.invoke('settings:patch-global-models', patch),
    getVaultModelOverride: (vaultId?: string | null) =>
      ipcRenderer.invoke('settings:get-vault-model-override', vaultId),
    setVaultModelSlotOverride: (payload: {
      slot: string
      providerId: string
      modelId: string
      reasoningEffort?: string
      vaultId?: string | null
    }) => ipcRenderer.invoke('settings:set-vault-model-slot-override', payload),
    setVaultModelReasoningEffort: (payload: {
      slot: string
      effort: string
      vaultId?: string | null
    }) => ipcRenderer.invoke('settings:set-vault-model-reasoning-effort', payload),
    clearVaultModelSlotOverride: (payload: { slot: string; vaultId?: string | null }) =>
      ipcRenderer.invoke('settings:clear-vault-model-slot-override', payload),
    clearVaultAllModelOverrides: (vaultId?: string | null) =>
      ipcRenderer.invoke('settings:clear-vault-all-model-overrides', vaultId),
    getAppSettings: () => ipcRenderer.invoke('settings:get-app-settings'),
    patchAppSettings: (patch: Record<string, unknown>) =>
      ipcRenderer.invoke('settings:patch-app-settings', patch),
    getFeatures: () => ipcRenderer.invoke('settings:get-features'),
    setFeatures: (config: any) => ipcRenderer.invoke('settings:set-features', config),

    getAgentBehaviorConfig: () => ipcRenderer.invoke('settings:get-agent-behavior-config'),
    setAgentBehaviorConfig: (config: any) =>
      ipcRenderer.invoke('settings:set-agent-behavior-config', config),

    getRagConfig: () => ipcRenderer.invoke('settings:get-rag-config'),
    setRagConfig: (config: any) => ipcRenderer.invoke('settings:set-rag-config', config),

    getWebSearchConfig: () => ipcRenderer.invoke('settings:get-web-search-config'),
    setWebSearchConfig: (config: any) =>
      ipcRenderer.invoke('settings:set-web-search-config', config),

    getSummaryConfig: () => ipcRenderer.invoke('settings:get-summary-config'),
    setSummaryConfig: (config: any) => ipcRenderer.invoke('settings:set-summary-config', config),

    getDiaryTemplateConfig: () => ipcRenderer.invoke('settings:get-diary-template-config'),
    setDiaryTemplateConfig: (config: any) =>
      ipcRenderer.invoke('settings:set-diary-template-config', config),

    getToolManagementConfig: () => ipcRenderer.invoke('settings:get-tool-management-config'),
    setToolManagementConfig: (config: any) =>
      ipcRenderer.invoke('settings:set-tool-management-config', config),

    getBaishouAgentGateConfig: (scope?: import('@baishou/shared').AgentGateConfigScope) =>
      ipcRenderer.invoke('settings:get-baishou-agent-gate-config', scope),
    setBaishouAgentGateConfig: (
      config: any,
      scope?: import('@baishou/shared').AgentGateConfigScope
    ) => ipcRenderer.invoke('settings:set-baishou-agent-gate-config', config, scope),

    getSearchModeEnabled: () => ipcRenderer.invoke('settings:get-search-mode-enabled'),
    setSearchModeEnabled: (enabled: boolean) =>
      ipcRenderer.invoke('settings:set-search-mode-enabled', enabled),

    getGraphSelfNameConfigured: () => ipcRenderer.invoke('settings:get-graph-self-name-configured'),
    setGraphSelfNameConfigured: (configured: boolean) =>
      ipcRenderer.invoke('settings:set-graph-self-name-configured', configured),

    getMcpServerConfig: () => ipcRenderer.invoke('settings:get-mcp-server-config'),
    getMcpLanIp: (): Promise<string | null> => ipcRenderer.invoke('settings:get-mcp-lan-ip'),
    setMcpServerConfig: (config: any) =>
      ipcRenderer.invoke('settings:set-mcp-server-config', config),
    refreshMcpAuthToken: () => ipcRenderer.invoke('settings:refresh-mcp-auth-token'),
    getMcpTools: () => ipcRenderer.invoke('settings:get-mcp-tools'),
    getMcpClientConfig: () => ipcRenderer.invoke('settings:get-mcp-client-config'),
    setMcpClientConfig: (config: unknown) =>
      ipcRenderer.invoke('settings:set-mcp-client-config', config),
    getMcpClientStatuses: () => ipcRenderer.invoke('settings:get-mcp-client-statuses'),
    testMcpClient: (payload: { url: string; authToken?: string }) =>
      ipcRenderer.invoke('settings:test-mcp-client', payload),

    getHotkeyConfig: () => ipcRenderer.invoke('settings:get-hotkey-config'),
    setHotkeyConfig: (config: any) => ipcRenderer.invoke('settings:set-hotkey-config', config),

    getCloudSyncConfig: () => ipcRenderer.invoke('settings:get-cloud-sync-config'),
    setCloudSyncConfig: (config: any) =>
      ipcRenderer.invoke('settings:set-cloud-sync-config', config),
    getConfigSnapshot: (keys?: string[]) =>
      ipcRenderer.invoke('settings:get-config-snapshot', keys),

    getLegacyUpgradeNoticeState: () =>
      ipcRenderer.invoke('settings:get-legacy-upgrade-notice-state'),
    markLegacyUpgradeNoticeShown: () =>
      ipcRenderer.invoke('settings:mark-legacy-upgrade-notice-shown'),

    reorderProviders: (orderedIds: string[]) =>
      ipcRenderer.invoke('settings:reorder-providers', orderedIds),
    testProviderConnection: (
      providerId: string,
      tempKey?: string,
      tempUrl?: string,
      testModelId?: string
    ) => ipcRenderer.invoke('settings:test-connection', providerId, tempKey, tempUrl, testModelId),
    fetchProviderModels: (providerId: string, tempKey?: string, tempUrl?: string) =>
      ipcRenderer.invoke('settings:fetch-models', providerId, tempKey, tempUrl),
    fetchTtsVoices: (
      providerId: string,
      tempKey?: string,
      tempUrl?: string
    ): Promise<TtsVoiceOption[]> =>
      ipcRenderer.invoke('settings:fetch-tts-voices', providerId, tempKey, tempUrl),
    testTts: (config: unknown, text: string): Promise<TtsSynthesizeFromSettingsResult> =>
      ipcRenderer.invoke('settings:tts-test', config, text),
    pickTtsRefAudio: (): Promise<string | null> => ipcRenderer.invoke('settings:pick-tts-ref-audio')
  },

  vault: {
    list: () => ipcRenderer.invoke('vault:getAll'),
    getActive: () => ipcRenderer.invoke('vault:getActive'),
    switchActive: (vaultName: string) => ipcRenderer.invoke('vault:switch', vaultName),
    waitForResync: () => ipcRenderer.invoke('vault:wait-for-resync'),
    getIndexingStatus: () => ipcRenderer.invoke('vault:getIndexingStatus'),
    releaseColdStartResync: (trigger?: string) =>
      ipcRenderer.invoke('vault:releaseColdStartResync', trigger),
    preload: (vaultName: string) => ipcRenderer.invoke('vault:preload', vaultName),
    delete: (vaultName: string) => ipcRenderer.invoke('vault:delete', vaultName),
    discoverUnregistered: () => ipcRenderer.invoke('vault:discoverUnregistered'),
    importFolders: (folderNames: string[]) =>
      ipcRenderer.invoke('vault:importFolders', folderNames),
    createDialog: (name?: string) => ipcRenderer.invoke('vault:createDialog', name),
    rename: (oldNameOrId: string, newName: string) =>
      ipcRenderer.invoke('vault:rename', oldNameOrId, newName),
    estimateRenameBytes: (vaultNameOrId: string) =>
      ipcRenderer.invoke('vault:estimateRenameBytes', vaultNameOrId),
    pickCustomRootPath: () => ipcRenderer.invoke('vault:pickCustomRootPath'),
    getCustomRootPath: () => ipcRenderer.invoke('vault:getCustomRootPath'),
    onRegistryUpdated: (callback: () => void) => {
      const handler = () => callback()
      ipcRenderer.on('vault:registryUpdated', handler)
      return () => ipcRenderer.removeListener('vault:registryUpdated', handler)
    }
  },

  profile: {
    getProfile: () => ipcRenderer.invoke('profile:get-all'),
    saveProfile: (nextProfile: unknown) => ipcRenderer.invoke('profile:save', nextProfile),
    pickAndSaveAvatar: (): Promise<string | null> => ipcRenderer.invoke('profile:pick-avatar'),
    pickAndSaveBackground: (): Promise<string | null> =>
      ipcRenderer.invoke('profile:pick-background')
  },

  emoji: {
    pickAndImport: () => ipcRenderer.invoke('emoji:pick-and-import'),
    list: (): Promise<string[]> => ipcRenderer.invoke('emoji:list'),
    resolvePath: (storedKey: string): Promise<string> =>
      ipcRenderer.invoke('emoji:resolve-path', storedKey),
    resolvePaths: (storedKeys: string[]): Promise<Record<string, string>> =>
      ipcRenderer.invoke('emoji:resolve-paths', storedKeys),
    delete: (storedKey: string): Promise<boolean> => ipcRenderer.invoke('emoji:delete', storedKey)
  },

  storage: {
    getStats: () => ipcRenderer.invoke('storage:getStats'),
    pickDirectory: () => ipcRenderer.invoke('storage:pickDirectory'),
    validateTargetDirectory: (targetPath: string) =>
      ipcRenderer.invoke('storage:validateTargetDirectory', targetPath),
    changeDirectory: (targetPath: string) =>
      ipcRenderer.invoke('storage:changeDirectory', targetPath),
    migrateDirectory: (targetPath: string) =>
      ipcRenderer.invoke('storage:migrateDirectory', targetPath),
    clearCache: () => ipcRenderer.invoke('storage:clearCache'),
    vacuumDb: () => ipcRenderer.invoke('storage:vacuumDb'),
    onMigrationProgress: (callback: (payload: { name: string }) => void) => {
      const listener = (_: unknown, payload: { name: string }) => callback(payload)
      ipcRenderer.on('storage:migration-progress', listener)
      return () => ipcRenderer.removeListener('storage:migration-progress', listener)
    },
    onRootChanged: (callback: () => void) => {
      const listener = () => callback()
      ipcRenderer.on('storage:root-changed', listener)
      return () => ipcRenderer.removeListener('storage:root-changed', listener)
    },
    getExternalJournalsInfo: (options?: { includeFileCounts?: boolean }) =>
      ipcRenderer.invoke('storage:getExternalJournalsInfo', options),
    pickExternalJournalsDirectory: () =>
      ipcRenderer.invoke('storage:pickExternalJournalsDirectory'),
    setExternalJournalsDirectory: (targetPath: string) =>
      ipcRenderer.invoke('storage:setExternalJournalsDirectory', targetPath),
    clearExternalJournalsDirectory: () =>
      ipcRenderer.invoke('storage:clearExternalJournalsDirectory'),
    onJournalsPathChanged: (callback: () => void) => {
      const listener = () => callback()
      ipcRenderer.on('storage:journals-path-changed', listener)
      return () => ipcRenderer.removeListener('storage:journals-path-changed', listener)
    },
    getExternalSummariesInfo: (options?: { includeFileCounts?: boolean }) =>
      ipcRenderer.invoke('storage:getExternalSummariesInfo', options),
    pickExternalSummariesDirectory: () =>
      ipcRenderer.invoke('storage:pickExternalSummariesDirectory'),
    setExternalSummariesDirectory: (targetPath: string) =>
      ipcRenderer.invoke('storage:setExternalSummariesDirectory', targetPath),
    clearExternalSummariesDirectory: () =>
      ipcRenderer.invoke('storage:clearExternalSummariesDirectory'),
    onSummariesPathChanged: (callback: () => void) => {
      const listener = () => callback()
      ipcRenderer.on('storage:summaries-path-changed', listener)
      return () => ipcRenderer.removeListener('storage:summaries-path-changed', listener)
    }
  }
}
