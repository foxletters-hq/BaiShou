import { ipcMain, dialog, BrowserWindow } from 'electron'
import { generateDiaryTitle } from '@baishou/ai'
import {
  DiaryService,
  DiaryExportServiceImpl,
  FileSyncServiceImpl,
  VaultIndexServiceImpl
} from '@baishou/core-desktop'
import {
  type AIProviderConfig,
  type GlobalModelsConfig,
  formatLocalDate,
  parseDateStr,
  normalizeDiaryPreviewMarkdown,
  resolveDiaryTagsFromSources,
  resolveProviderModelSlot,
  resolveReasoningEffortForSlot
} from '@baishou/shared'
import * as fs from 'fs/promises'

import {
  fileSystem,
  pathService,
  getActiveVaultShadowRepo,
  resolveActiveVaultId
} from './vault.ipc'
import { CreateDiaryInput, UpdateDiaryInput, DiaryListFilter } from '@baishou/shared'
import { getSharedShadowSync } from '../services/shadow-sync.registry'
import { getRawDataSourceManager } from '../services/raw-data-source.runtime'
import { diaryLocalHistoryService } from '../services/diary-local-history.service'
import { registerDiaryHistoryIPC } from './diary-history.ipc'

/**
 * 日记管理服务工厂
 *
 * 重要架构变更（双库分离）：
 * - 日记影子索引现在从 shadowConnectionManager.getDb() 获取（shadow_index.db）
 * - 不再使用主 Agent DB（connectionManager.getDb()）
 * - 每次 IPC 调用时都从 shadowConnectionManager 取最新连接，保证 Vault 切换后的自动跟随
 */
export function getDiaryManager() {
  const shadowRepo = getActiveVaultShadowRepo()
  const fileSync = new FileSyncServiceImpl(pathService, fileSystem, getRawDataSourceManager())
  const shadowSync = getSharedShadowSync()
  const vaultIndex = new VaultIndexServiceImpl()

  return new DiaryService(shadowRepo, fileSync, shadowSync, vaultIndex)
}

export function getShadowSync() {
  return getSharedShadowSync()
}

/**
 * 统一的日期字符串解析工具
 *
 * IPC 层收到的 date 可能是：
 *   - YYYY-MM-DD（推荐，直接由前端 formatLocalDate 生成）
 *   - YYYY-MM-DDTHH:mm:ss.sssZ（历史兼容，取 T 前的日期部分再 parseDateStr）
 *   - 已是 Date 对象（无需转换）
 *
 * 统一用 parseDateStr 确保本地时区解析，杜绝 new Date('YYYY-MM-DD') 的 UTC 陷阱。
 */
function parseInputDate(raw: string | Date | undefined): Date | undefined {
  if (!raw) return undefined
  if (raw instanceof Date) return raw
  // 截取 YYYY-MM-DD 部分（兼容带时间戳的历史格式）
  const datePart = String(raw).split('T')[0]!
  return parseDateStr(datePart)
}

async function captureDiaryEntrySnapshotSafe(
  entry: {
    date?: Date | string
    content?: string | null
    tags?: unknown
    weather?: string | null
    mood?: string | null
    isFavorite?: boolean | null
  } | null,
  reason: 'before-edit' | 'save' | 'before-delete'
): Promise<void> {
  if (!entry?.date || !entry.content) return
  try {
    const dateStr =
      entry.date instanceof Date ? formatLocalDate(entry.date) : String(entry.date).split('T')[0]!
    await diaryLocalHistoryService.captureSnapshot({
      vaultId: resolveActiveVaultId(),
      dateStr,
      content: entry.content,
      tags: entry.tags,
      weather: entry.weather,
      mood: entry.mood,
      isFavorite: entry.isFavorite,
      reason
    })
  } catch {
    // 历史快照记录异常绝不阻断主保存流程
  }
}

export function registerDiaryIPC() {
  registerDiaryHistoryIPC()

  ipcMain.handle('diary:create', async (_, input: CreateDiaryInput) => {
    if (input.date) input.date = parseInputDate(String(input.date)) as Date
    const manager = getDiaryManager()
    if (input.date) {
      const existing = await manager.findByDate(input.date).catch(() => null)
      await captureDiaryEntrySnapshotSafe(existing, 'before-edit')
    }
    const created = await manager.create(input)
    await captureDiaryEntrySnapshotSafe(created, 'save')
    return created
  })

  ipcMain.handle('diary:update', async (_, id: number, input: UpdateDiaryInput) => {
    if (input.date) input.date = parseInputDate(String(input.date))
    const manager = getDiaryManager()
    const existing = await manager.findById(id).catch(() => null)
    await captureDiaryEntrySnapshotSafe(existing, 'before-edit')
    const updated = await manager.update(id, input)
    await captureDiaryEntrySnapshotSafe(updated, 'save')
    return updated
  })

  ipcMain.handle(
    'diary:save',
    async (event, id: number | null, input: CreateDiaryInput & { id?: number }) => {
      if (input.date) input.date = parseInputDate(String(input.date)) as Date
      const manager = getDiaryManager()
      const existing = id
        ? await manager.findById(id).catch(() => null)
        : input.date
          ? await manager.findByDate(input.date).catch(() => null)
          : null
      await captureDiaryEntrySnapshotSafe(existing, 'before-edit')
      const saved = await manager.save(id, input)
      await captureDiaryEntrySnapshotSafe(saved, 'save')
      const win = BrowserWindow.fromWebContents(event.sender)
      if (win && saved) {
        win.webContents.send('diary:sync-event', {
          type: 'saved',
          entry: {
            id: saved.id,
            date: saved.date,
            title: saved.title ?? undefined,
            preview: normalizeDiaryPreviewMarkdown(saved.content?.substring(0, 500) ?? ''),
            tags: resolveDiaryTagsFromSources(saved.tags, saved.content ?? ''),
            weather: saved.weather ?? undefined,
            mood: saved.mood ?? undefined,
            location: saved.location ?? undefined,
            isFavorite: saved.isFavorite ?? false,
            hasMedia: (saved.mediaPaths?.length ?? 0) > 0,
            updatedAt: saved.updatedAt
          }
        })
      }
      return saved
    }
  )

  ipcMain.handle('diary:delete', async (_, id: number) => {
    const manager = getDiaryManager()
    const existing = await manager.findById(id).catch(() => null)
    await captureDiaryEntrySnapshotSafe(existing, 'before-delete')
    return await manager.delete(id)
  })

  ipcMain.handle('diary:findById', async (_, id: number) => {
    return await getDiaryManager().findById(id)
  })

  ipcMain.handle('diary:findByDate', async (_, dateStr: string) => {
    // dateStr 应为 YYYY-MM-DD 格式
    return await getDiaryManager().findByDate(parseDateStr(dateStr.split('T')[0]!))
  })

  ipcMain.handle('diary:listAll', async (_, options?: { limit?: number; offset?: number }) => {
    return await getDiaryManager().listAll(options)
  })

  ipcMain.handle('diary:listFiltered', async (_, filter?: DiaryListFilter) => {
    return await getDiaryManager().listFiltered(filter)
  })

  ipcMain.handle(
    'diary:countFiltered',
    async (_, filter?: Omit<DiaryListFilter, 'limit' | 'offset'>) => {
      return await getDiaryManager().countFiltered(filter)
    }
  )

  ipcMain.handle('diary:list', async (_, options?: { limit?: number; offset?: number }) => {
    return await getDiaryManager().listAll(options)
  })

  ipcMain.handle(
    'diary:search',
    async (_, query: string, options?: DiaryListFilter & { limit?: number; offset?: number }) => {
      return await getDiaryManager().search(query, options)
    }
  )

  ipcMain.handle('diary:count', async () => {
    return await getDiaryManager().count()
  })

  ipcMain.handle('diary:activityData', async (_, year?: number | null) => {
    const shadowRepo = getActiveVaultShadowRepo()
    return await shadowRepo.getActivityData(year ?? undefined)
  })

  ipcMain.handle('diary:generateTitle', async (_, args: { content: string; dateStr?: string }) => {
    const content = typeof args?.content === 'string' ? args.content : ''
    if (!content.trim()) {
      return { ok: false, code: 'EMPTY_CONTENT' as const }
    }
    try {
      const [{ settingsManager }, { getActiveProvider }] = await Promise.all([
        import('./settings.ipc'),
        import('./agent-stream-config')
      ])
      const globalModels = await settingsManager.get<GlobalModelsConfig>('global_models')
      const providers = (await settingsManager.get<AIProviderConfig[]>('ai_providers')) || []
      const namingHit = resolveProviderModelSlot(providers, [
        {
          providerId: globalModels?.globalNamingProviderId,
          modelId: globalModels?.globalNamingModelId
        }
      ])
      if (!namingHit) {
        return { ok: false, code: 'NO_MODEL' as const }
      }
      const provider = await getActiveProvider(namingHit.providerId)
      const reasoningEffort = resolveReasoningEffortForSlot(
        globalModels?.reasoningEffortBySlot,
        'naming'
      )
      const title = await generateDiaryTitle({
        provider,
        modelId: namingHit.modelId,
        content,
        dateStr: args?.dateStr,
        reasoningEffort
      })
      if (!title) {
        return { ok: false, code: 'EMPTY_RESULT' as const }
      }
      return { ok: true, title }
    } catch (e: unknown) {
      return {
        ok: false,
        code: 'ERROR' as const,
        error: e instanceof Error ? e.message : String(e)
      }
    }
  })

  ipcMain.handle(
    'diary:export',
    async (
      _,
      format: 'txt' | 'json' | 'md',
      dateRange?: { start: string; end: string },
      dialogTitle?: string
    ) => {
      const win = BrowserWindow.getFocusedWindow()
      if (!win) return { success: false, error: 'No focused window' }

      const result = await dialog.showSaveDialog(win, {
        title: dialogTitle || 'Export Diary',
        defaultPath: `baishou-diary-export.${format}`,
        filters: [
          { name: format.toUpperCase(), extensions: [format] },
          { name: 'All Files', extensions: ['*'] }
        ]
      })

      if (result.canceled || !result.filePath) {
        return { success: false, error: 'Cancelled' }
      }

      try {
        const manager = getDiaryManager()
        const diaries = await manager.listAll()

        // 按日期范围过滤
        const filtered = dateRange
          ? diaries.filter((d) => {
              const date = d.date
              return date >= new Date(dateRange.start) && date <= new Date(dateRange.end)
            })
          : diaries

        const fullDiaries: any[] = []
        for (const meta of filtered) {
          const full = await manager.findById(meta.id)
          if (full) fullDiaries.push(full)
        }

        const exporter = new DiaryExportServiceImpl()
        const buffer = await exporter.export(fullDiaries, { format })
        await fs.writeFile(result.filePath, buffer)

        return { success: true, filePath: result.filePath }
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e)
        console.error('[DiaryExport] error:', msg)
        return { success: false, error: msg }
      }
    }
  )
}
