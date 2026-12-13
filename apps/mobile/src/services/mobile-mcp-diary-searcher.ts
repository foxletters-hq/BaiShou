import type { ToolDiarySearcher } from '@baishou/ai'
import { ShadowIndexRepository, shadowConnectionManager } from '@baishou/database'
import {
  DiaryService,
  FileSyncServiceImpl,
  ShadowIndexSyncService,
  VaultIndexServiceImpl,
  extractAttachmentMediaPathsFromMarkdown,
  mergeDiaryAttachmentMediaPaths,
  saveChatImageToDiaryWithFs,
  type IEmbeddingCallback,
  type IFileSystem,
  type IVaultService,
  type VaultInfo,
  type VaultService
} from '@baishou/core-mobile'
import {
  formatDiaryPreviewText,
  parseDateStr,
  prepareDiarySearcherEdit,
  prepareDiarySearcherWrite
} from '@baishou/shared'
import type { MobileStoragePathService } from './path.service'
import { captureMobileDiaryBeforeDeleteSnapshot } from '../screens/DiaryScreen/diary-local-history-manage.util'

function diaryPreviewFromRaw(raw: string | null | undefined): string {
  const cleaned = formatDiaryPreviewText(raw)
  const firstLine = cleaned
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('---'))
  if (!firstLine) return '(empty)'
  return firstLine.length > 80 ? `${firstLine.slice(0, 80)}...` : firstLine
}

export async function createScopedMobileDiarySearcher(params: {
  vaultId: string
  vaultName: string
  scopedPathService: MobileStoragePathService
  fileSystem?: IFileSystem
  vaultService?: VaultService
}): Promise<ToolDiarySearcher | undefined> {
  if (!shadowConnectionManager.isConnected()) return undefined
  const shadowRepo = new ShadowIndexRepository(shadowConnectionManager.getDb(), params.vaultId)
  const fs = params.fileSystem
  const baseVaultService = params.vaultService
  let diaryService: DiaryService | null = null
  if (fs && baseVaultService) {
    const rawRuntime = await import('./mobile-raw-data-source.runtime')
    const rawManager = rawRuntime.getMobileRawDataSourceManagerForVault(
      params.vaultName,
      params.scopedPathService
    )
    const fileSyncService = new FileSyncServiceImpl(
      params.scopedPathService,
      fs,
      rawManager ?? undefined
    )
    const vaultPath = (await params.scopedPathService.getActiveVaultPath()) || ''
    const fixedVaultService: IVaultService = {
      initRegistry: () => baseVaultService.initRegistry(),
      getActiveVault: (): VaultInfo => ({
        id: params.vaultId,
        name: params.vaultName,
        path: vaultPath,
        createdAt: new Date(),
        lastAccessedAt: new Date()
      }),
      resolveActiveVault: () => ({ id: params.vaultId, name: params.vaultName }),
      getAllVaults: () => baseVaultService.getAllVaults(),
      vaultExists: (name) => baseVaultService.vaultExists(name),
      findRegistryNameConflicts: () => baseVaultService.findRegistryNameConflicts(),
      createVault: (name) => baseVaultService.createVault(name),
      switchVault: (name) => baseVaultService.switchVault(name),
      deleteVault: (name) => baseVaultService.deleteVault(name),
      syncRegistryWithDisk: () => baseVaultService.syncRegistryWithDisk(),
      ensureVaultsRegistered: (names) => baseVaultService.ensureVaultsRegistered(names),
      pruneOrphanRegistryVaults: (scopes, names) =>
        baseVaultService.pruneOrphanRegistryVaults(scopes, names),
      renameVault: (oldNameOrId, newName) => baseVaultService.renameVault(oldNameOrId, newName),
      estimateVaultLocalSyncBytes: (nameOrId) =>
        baseVaultService.estimateVaultLocalSyncBytes(nameOrId)
    }
    const { getMobileDiaryEmbeddingCallback } = await import('./mobile-diary-embedding.service')
    const baseEmbeddingCb = getMobileDiaryEmbeddingCallback()
    const scopedEmbeddingCb: IEmbeddingCallback = {
      reEmbedDiary: (p) =>
        baseEmbeddingCb.reEmbedDiary({
          ...p,
          vaultName: p.vaultName ?? params.vaultName
        }),
      enqueueDiaryEmbed: baseEmbeddingCb.enqueueDiaryEmbed
        ? (p) =>
            baseEmbeddingCb.enqueueDiaryEmbed!({
              ...p,
              vaultName: p.vaultName ?? params.vaultId
            })
        : undefined,
      deleteEmbeddingsBySource: (sourceType, sourceId) =>
        baseEmbeddingCb.deleteEmbeddingsBySource(sourceType, sourceId)
    }
    const shadowIndexSyncService = new ShadowIndexSyncService(
      shadowRepo,
      params.scopedPathService,
      fixedVaultService,
      fs,
      scopedEmbeddingCb
    )
    diaryService = new DiaryService(
      shadowRepo,
      fileSyncService,
      shadowIndexSyncService,
      new VaultIndexServiceImpl()
    )
  }

  return {
    async searchFTS(query: string, limit?: number, options?) {
      const results = await shadowRepo.searchFTS(query, limit, 0, options)
      return results.map((r) => {
        const rawDate = r.indexRow?.date || ''
        const dayKey = rawDate.includes('T') ? rawDate.split('T')[0]! : rawDate.slice(0, 10)
        return {
          date: dayKey,
          contentSnippet: r.contentSnippet,
          tags: r.tags,
          rankScore: r.rankScore
        }
      })
    },
    async listInDateRange(startDate: string, endDate: string) {
      const rows = await shadowRepo.findByDateRange(startDate, endDate)
      return rows.map((row) => ({
        date: row.date,
        title: row.title || undefined,
        preview: diaryPreviewFromRaw((row as { rawContent?: string | null }).rawContent)
      }))
    },
    async readByDates(dates: string[]) {
      if (!diaryService) return dates.map((date) => ({ date, content: null }))
      const rows: Array<{ date: string; title?: string; content: string | null }> = []
      for (const date of dates) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          rows.push({ date, content: null })
          continue
        }
        const diary = await diaryService.findByDate(parseDateStr(date))
        rows.push({
          date,
          title: diary?.title || undefined,
          content: diary?.content ?? null
        })
      }
      return rows
    },
    async writeEntry(date: string, content: string, options?: { title?: string }) {
      if (!diaryService) {
        return { ok: false as const, message: 'Error: Diary service not available.' }
      }
      try {
        const prepared = prepareDiarySearcherWrite(content)
        const mediaPaths = extractAttachmentMediaPathsFromMarkdown(prepared.content)
        await diaryService.create({
          date: parseDateStr(date),
          ...prepared,
          ...(options?.title !== undefined ? { title: options.title } : {}),
          ...(mediaPaths.length > 0 ? { mediaPaths } : {})
        })
        return { ok: true as const }
      } catch (e) {
        if (e instanceof Error && e.name === 'DiaryDateConflictError') {
          return {
            ok: false as const,
            message: `Error: A diary entry for ${date} already exists. Use diary_edit to modify it.`
          }
        }
        return {
          ok: false as const,
          message: `Error: Failed to create diary entry: ${e instanceof Error ? e.message : String(e)}`
        }
      }
    },
    async editEntry({ date, content, mode, title }) {
      if (!diaryService) {
        return { ok: false as const, message: 'Error: Diary service not available.' }
      }
      try {
        const existing = await diaryService.findByDate(parseDateStr(date))
        if (!existing?.id) {
          return {
            ok: false as const,
            message: `Error: Diary entry for ${date} does not exist. Use diary_write to create it instead.`
          }
        }
        const prepared = prepareDiarySearcherEdit(existing.content, content, mode)
        const mediaPaths = mergeDiaryAttachmentMediaPaths(existing.mediaPaths, prepared.content)
        await diaryService.update(existing.id, {
          ...prepared,
          ...(title !== undefined ? { title } : {}),
          ...(mediaPaths.length > 0 ? { mediaPaths } : {})
        })
        return { ok: true as const }
      } catch (e) {
        return {
          ok: false as const,
          message: `Error: Failed to edit diary: ${e instanceof Error ? e.message : String(e)}`
        }
      }
    },
    async deleteEntry(date: string) {
      if (!diaryService) {
        return { ok: false as const, message: 'Error: Diary service not available.' }
      }
      try {
        const existing = await diaryService.findByDate(parseDateStr(date))
        if (!existing?.id) {
          return {
            ok: false as const,
            message: `Error: Could not find diary entry for ${date} to delete.`
          }
        }
        if (fs) {
          await captureMobileDiaryBeforeDeleteSnapshot({
            fileSystem: fs,
            pathService: params.scopedPathService,
            diary: existing,
            vaultKeyOverride: params.vaultId
          })
        }
        await diaryService.delete(existing.id)
        return { ok: true as const }
      } catch (e) {
        return {
          ok: false as const,
          message: `Error: Failed to delete diary: ${e instanceof Error ? e.message : String(e)}`
        }
      }
    },
    async saveChatImageToDiary(saveParams) {
      if (!fs) {
        return { ok: false as const, message: 'Error: File system is not available.' }
      }
      return saveChatImageToDiaryWithFs({
        pathService: params.scopedPathService,
        fileSystem: fs,
        ...saveParams
      })
    }
  }
}
