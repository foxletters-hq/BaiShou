import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { BrowserWindow, app, ipcMain } from 'electron'
import {
  getModelContextWindowRuntimeOverlay,
  getVisionModelsRuntimeOverlay,
  logger,
  type AIProviderConfig
} from '@baishou/shared'
import {
  ModelPricingService,
  hasConfiguredOnlineAiProvider,
  type ModelsDevSlimSnapshot
} from '@baishou/ai'
import { broadcastReasoningCatalog, registerReasoningCatalogIPC } from './reasoning-catalog.ipc'
import { settingsManager } from './settings.ipc'

const DESKTOP_PRICING_CACHE_FILE = 'models-dev-pricing-cache.json'

function getDesktopPricingCachePath(): string {
  return path.join(app.getPath('userData'), DESKTOP_PRICING_CACHE_FILE)
}

function broadcastPricingUpdated(pricingService: ModelPricingService): void {
  const payload = {
    lastUpdated: pricingService.lastFetchTime?.toISOString() || null,
    hasPrices: pricingService.hasCachedPrices,
    pricingSource: pricingService.pricingSource,
    contextWindows: getModelContextWindowRuntimeOverlay()
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue
    win.webContents.send('pricing:updated', payload)
  }
}

export function registerPricingIPC() {
  registerReasoningCatalogIPC()

  const pricingService = ModelPricingService.getInstance()
  pricingService.configureCacheStorage({
    read: async () => {
      try {
        const raw = await fsp.readFile(getDesktopPricingCachePath(), 'utf8')
        return JSON.parse(raw) as ModelsDevSlimSnapshot
      } catch {
        return null
      }
    },
    write: async (snapshot) => {
      const targetPath = getDesktopPricingCachePath()
      await fsp.mkdir(path.dirname(targetPath), { recursive: true })
      await fsp.writeFile(targetPath, JSON.stringify(snapshot), 'utf8')
    }
  })

  pricingService.configureRemoteRefreshGate(async () => {
    try {
      const providers = await settingsManager.get<AIProviderConfig[]>('ai_providers')
      return hasConfiguredOnlineAiProvider(providers)
    } catch {
      return false
    }
  })

  pricingService.subscribe(() => {
    broadcastReasoningCatalog()
    broadcastPricingUpdated(pricingService)
  })

  // ==========================================
  // API: 获取价格表最后更新时间
  // ==========================================
  ipcMain.handle('pricing:get-last-updated', async () => {
    return pricingService.lastFetchTime?.toISOString() || null
  })

  // ==========================================
  // API: 获取价格表加载状态（含内置离线快照保底与本地缓存）
  // ==========================================
  ipcMain.handle('pricing:get-status', async () => {
    try {
      await pricingService.ensureLoaded()
    } catch (err: any) {
      logger.warn('[ModelPricingService] ensureLoaded failed in pricing:get-status:', err)
    }

    broadcastReasoningCatalog()
    return {
      lastUpdated: pricingService.lastFetchTime?.toISOString() || null,
      hasPrices: pricingService.hasCachedPrices,
      loadFailed: pricingService.lastFetchFailed,
      pricingSource: pricingService.pricingSource,
      visionModelIds: getVisionModelsRuntimeOverlay(),
      contextWindows: getModelContextWindowRuntimeOverlay()
    }
  })

  ipcMain.handle('vision:get-overlay', async () => {
    try {
      await pricingService.ensureLoaded()
    } catch (err: unknown) {
      logger.warn('[ModelPricingService] ensureLoaded failed in vision:get-overlay:', err as Error)
    }
    return getVisionModelsRuntimeOverlay()
  })

  ipcMain.handle('context-window:get-overlay', async () => {
    try {
      await pricingService.ensureLoaded()
    } catch (err: unknown) {
      logger.warn(
        '[ModelPricingService] ensureLoaded failed in context-window:get-overlay:',
        err as Error
      )
    }
    return getModelContextWindowRuntimeOverlay()
  })

  // ==========================================
  // API: 强制刷新计费价格表（仅计费面板手动点击刷新时调用）
  // ==========================================
  ipcMain.handle('pricing:refresh', async () => {
    try {
      await pricingService.forceRefresh()
      broadcastReasoningCatalog()
      return {
        success: !pricingService.lastFetchFailed,
        lastUpdated: pricingService.lastFetchTime?.toISOString() || null,
        loadFailed: pricingService.lastFetchFailed,
        hasPrices: pricingService.hasCachedPrices,
        pricingSource: pricingService.pricingSource,
        contextWindows: getModelContextWindowRuntimeOverlay()
      }
    } catch (e: any) {
      logger.error('Failed to refresh pricing:', e)
      return {
        success: false,
        error: e?.message,
        lastUpdated: pricingService.lastFetchTime?.toISOString() || null,
        loadFailed: true,
        hasPrices: pricingService.hasCachedPrices,
        pricingSource: pricingService.pricingSource
      }
    }
  })

  // 软件启动时静默水合本地缓存并后台检查增量更新，失败仅打日志不打扰用户
  pricingService
    .ensureLoaded()
    .then(() => broadcastReasoningCatalog())
    .catch((err) => {
      logger.warn('[ModelPricingService] Failed to auto-load pricing on boot:', err)
    })
}
