import { ipcMain } from 'electron'
import {
  LEGACY_UPGRADE_RAG_NOTICE_COUNT_KEY,
  LEGACY_UPGRADE_RAG_PENDING_KEY
} from '@baishou/core/shared'
import { GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY, resolveWebSearchEnabled } from '@baishou/shared'
import { settingsManager } from './settings.ipc'

let appSettingsWriteQueue: Promise<unknown> = Promise.resolve()

function areSettingValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

/**
 * 串行合并写入 `settings` 键（落 `.baishou/settings/app_preferences.json`）。
 * 仅在任意字段值实际变化时才写库/写盘，避免无效脏盘与同步回环。
 */
export async function patchAppSettingsInMain(patch: Record<string, unknown>): Promise<boolean> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return false
  const entries = Object.entries(patch).filter(([, value]) => value !== undefined)
  if (entries.length === 0) return false

  const run = async (): Promise<boolean> => {
    const current = (await settingsManager.get<Record<string, unknown>>('settings')) || {}
    const next: Record<string, unknown> = { ...current }
    let changed = false
    for (const [key, value] of entries) {
      if (!areSettingValuesEqual(current[key], value)) {
        next[key] = value
        changed = true
      }
    }
    if (!changed) return false
    await settingsManager.set('settings', next)
    return true
  }

  const nextTask = appSettingsWriteQueue.then(run, run)
  appSettingsWriteQueue = nextTask.catch(() => false)
  return nextTask
}

/**
 * 注册与应用全局设置相关的 IPC 通道
 */
export function registerSettingsAppIPC() {
  ipcMain.handle('settings:get-app-settings', async () => {
    return (await settingsManager.get<Record<string, unknown>>('settings')) || null
  })

  ipcMain.handle('settings:patch-app-settings', async (_, patch: Record<string, unknown>) => {
    return patchAppSettingsInMain(patch)
  })

  ipcMain.handle('settings:get-features', async () => {
    return (await settingsManager.get<Record<string, any>>('feature_settings')) || null
  })

  ipcMain.handle('settings:set-features', async (_, config: Record<string, any>) => {
    await settingsManager.set('feature_settings', config)
    return true
  })

  ipcMain.handle('settings:get-agent-behavior-config', async () => {
    return (await settingsManager.get<any>('agent_behavior')) || null
  })

  ipcMain.handle('settings:set-agent-behavior-config', async (_, config: any) => {
    await settingsManager.set('agent_behavior', config)
    return true
  })

  ipcMain.handle('settings:get-rag-config', async () => {
    return (await settingsManager.get<any>('rag_config')) || null
  })

  ipcMain.handle('settings:set-rag-config', async (_, config: any) => {
    await settingsManager.set('rag_config', config)
    return true
  })

  ipcMain.handle('settings:get-web-search-config', async () => {
    return (await settingsManager.get<any>('web_search_config')) || null
  })

  ipcMain.handle('settings:set-web-search-config', async (_, config: any) => {
    await settingsManager.set('web_search_config', config)
    return true
  })

  ipcMain.handle('settings:get-summary-config', async () => {
    return (await settingsManager.get<any>('summary_config')) || null
  })

  ipcMain.handle('settings:set-summary-config', async (_, config: any) => {
    await settingsManager.set('summary_config', config)
    return true
  })

  ipcMain.handle('settings:get-diary-template-config', async () => {
    return (await settingsManager.get<any>('diary_template_config')) || null
  })

  ipcMain.handle('settings:set-diary-template-config', async (_, config: any) => {
    await settingsManager.set('diary_template_config', config)
    return true
  })

  ipcMain.handle('settings:get-tool-management-config', async () => {
    return (await settingsManager.get<any>('tool_management_config')) || null
  })

  ipcMain.handle('settings:set-tool-management-config', async (_, config: any) => {
    await settingsManager.set('tool_management_config', config)
    return true
  })

  ipcMain.handle(
    'settings:get-baishou-agent-gate-config',
    async (_event, _scope?: import('@baishou/shared').AgentGateConfigScope) => {
      const { getScopedAgentGateConfig } = await import('../services/agent-gate.service')
      return getScopedAgentGateConfig({ kind: 'companion' })
    }
  )

  ipcMain.handle(
    'settings:set-baishou-agent-gate-config',
    async (_event, config: any, _scope?: import('@baishou/shared').AgentGateConfigScope) => {
      const { sanitizeBaishouAgentGateConfigPatch } = await import('@baishou/shared')
      const { patchScopedAgentGateConfig } = await import('../services/agent-gate.service')
      const patch = sanitizeBaishouAgentGateConfigPatch(config)
      const saved = await patchScopedAgentGateConfig({ kind: 'companion' }, patch)
      return saved
    }
  )

  ipcMain.handle('settings:get-search-mode-enabled', async () => {
    const stored = await settingsManager.get<boolean>('search_mode_enabled')
    return resolveWebSearchEnabled(undefined, stored)
  })

  ipcMain.handle('settings:set-search-mode-enabled', async (_, enabled: boolean) => {
    await settingsManager.set('search_mode_enabled', enabled)
    return true
  })

  ipcMain.handle('settings:get-graph-self-name-configured', async () => {
    return (await settingsManager.get<boolean>(GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY)) === true
  })

  ipcMain.handle('settings:set-graph-self-name-configured', async (_, configured: boolean) => {
    await settingsManager.set(GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY, configured === true)
    return true
  })

  ipcMain.handle('settings:get-mcp-server-config', async () => {
    const { getDesktopMcpServerConfig } = await import('../services/desktop-mcp-config.store')
    const config = await getDesktopMcpServerConfig()
    if (config.mcpEnabled) {
      const { ensureMcpServerAlive } = await import('../services/mcp-runtime')
      await ensureMcpServerAlive()
    }
    return config
  })

  ipcMain.handle('settings:set-mcp-server-config', async (_, config: any) => {
    const { ensureMcpAuthToken } = await import('@baishou/shared')
    const nextConfig = ensureMcpAuthToken(config)
    const { SettingsRepository } = await import('@baishou/database-desktop')
    const { getAppDb } = await import('../db')
    const { setDesktopMcpServerConfig } = await import('../services/desktop-mcp-config.store')
    const settingsRepo = new SettingsRepository(getAppDb())
    await setDesktopMcpServerConfig(nextConfig, settingsRepo, () => settingsManager.flushToDisk())
    const { applyMcpServerConfig } = await import('../services/mcp-runtime')
    await applyMcpServerConfig(nextConfig)
    const { emitDomainMutation } = await import('@baishou/core-desktop')
    emitDomainMutation({
      domain: 'settings',
      action: 'update',
      meta: { key: 'mcp_server_config' }
    })
    return nextConfig
  })

  ipcMain.handle('settings:refresh-mcp-auth-token', async () => {
    const { refreshDesktopMcpAuthToken, setDesktopMcpServerConfig } =
      await import('../services/desktop-mcp-config.store')
    const { SettingsRepository } = await import('@baishou/database-desktop')
    const { getAppDb } = await import('../db')
    const nextConfig = await refreshDesktopMcpAuthToken()
    const settingsRepo = new SettingsRepository(getAppDb())
    await setDesktopMcpServerConfig(nextConfig, settingsRepo, () => settingsManager.flushToDisk())
    const { applyMcpServerConfig } = await import('../services/mcp-runtime')
    await applyMcpServerConfig(nextConfig)
    const { emitDomainMutation } = await import('@baishou/core-desktop')
    emitDomainMutation({
      domain: 'settings',
      action: 'update',
      meta: { key: 'mcp_server_config' }
    })
    return nextConfig
  })

  ipcMain.handle('settings:get-mcp-lan-ip', async () => {
    const { getDesktopLanIpv4 } = await import('../services/desktop-lan-ip.util')
    return getDesktopLanIpv4()
  })

  ipcMain.handle('settings:get-mcp-tools', async () => {
    const { toolRegistry, buildMcpToolContext } = await import('./agent-helpers')
    const { listBaishouMcpToolsForUi } = await import('@baishou/ai')
    const { logger } = await import('@baishou/shared')
    if (!toolRegistry) return []
    try {
      const context = await buildMcpToolContext()
      return listBaishouMcpToolsForUi(toolRegistry, context)
    } catch (e) {
      logger.warn('[settings:get-mcp-tools] Failed to list MCP tools:', e as Error)
      return []
    }
  })

  ipcMain.handle('settings:get-mcp-client-config', async () => {
    const { getDesktopMcpClientRuntime } = await import('../services/mcp-client-runtime')
    return getDesktopMcpClientRuntime().ensureLoaded()
  })

  ipcMain.handle('settings:set-mcp-client-config', async (_, config: unknown) => {
    const { getDesktopMcpClientRuntime } = await import('../services/mcp-client-runtime')
    return getDesktopMcpClientRuntime().saveConfig(
      config as import('@baishou/shared').McpClientConfig
    )
  })

  ipcMain.handle('settings:get-mcp-client-statuses', async () => {
    const { getDesktopMcpClientRuntime } = await import('../services/mcp-client-runtime')
    return getDesktopMcpClientRuntime().listServerStatuses()
  })

  ipcMain.handle(
    'settings:test-mcp-client',
    async (_, payload: { url?: string; authToken?: string } | undefined) => {
      const { getDesktopMcpClientRuntime } = await import('../services/mcp-client-runtime')
      return getDesktopMcpClientRuntime().testConnection(
        String(payload?.url ?? ''),
        payload?.authToken
      )
    }
  )

  ipcMain.handle('settings:get-hotkey-config', async () => {
    const { getDesktopHotkeyConfig } = await import('../services/desktop-hotkey-config.store')
    return getDesktopHotkeyConfig()
  })

  ipcMain.handle('settings:set-hotkey-config', async (_, config: any) => {
    const { SettingsRepository } = await import('@baishou/database-desktop')
    const { getAppDb } = await import('../db')
    const { setDesktopHotkeyConfig } = await import('../services/desktop-hotkey-config.store')
    const settingsRepo = new SettingsRepository(getAppDb())
    await setDesktopHotkeyConfig(config, settingsRepo, () => settingsManager.flushToDisk())
    const { getHotkeyService } = await import('./settings.ipc')
    const service = getHotkeyService()
    const registered = service ? service.update(config) : null
    return { ok: registered !== false, registered }
  })

  ipcMain.handle('settings:get-cloud-sync-config', async () => {
    return (await settingsManager.get<any>('cloud_sync_config')) || null
  })

  ipcMain.handle('settings:set-cloud-sync-config', async (_, config: any) => {
    await settingsManager.set('cloud_sync_config', config)
    return true
  })

  ipcMain.handle('settings:get-tool-config-value', async (_, key: string) => {
    const toolConfigs = (await settingsManager.get<Record<string, unknown>>('tool_configs')) || {}
    return toolConfigs[key]
  })

  ipcMain.handle('settings:set-tool-config-value', async (_, key: string, value: unknown) => {
    const toolConfigs = (await settingsManager.get<Record<string, unknown>>('tool_configs')) || {}
    toolConfigs[key] = value
    await settingsManager.set('tool_configs', toolConfigs)
    return true
  })

  ipcMain.handle('settings:get-legacy-upgrade-notice-state', async () => {
    const pending = await settingsManager.get<boolean>(LEGACY_UPGRADE_RAG_PENDING_KEY as never)
    const shownCount = await settingsManager.get<number>(
      LEGACY_UPGRADE_RAG_NOTICE_COUNT_KEY as never
    )
    return {
      pending: pending === true,
      shownCount: typeof shownCount === 'number' ? shownCount : 0
    }
  })

  ipcMain.handle('settings:mark-legacy-upgrade-notice-shown', async () => {
    const shownCount =
      (await settingsManager.get<number>(LEGACY_UPGRADE_RAG_NOTICE_COUNT_KEY as never)) ?? 0
    const next = shownCount + 1
    await settingsManager.set(LEGACY_UPGRADE_RAG_NOTICE_COUNT_KEY as never, next as never)
    return next
  })
}
