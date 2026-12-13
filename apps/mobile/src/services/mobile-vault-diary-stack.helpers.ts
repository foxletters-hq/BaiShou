import i18n from 'i18next'
import {
  DiaryService,
  FileSyncServiceImpl,
  ShadowIndexSyncService,
  VaultIndexServiceImpl,
  VaultService,
  extractAttachmentMediaPathsFromMarkdown,
  mergeDiaryAttachmentMediaPaths,
  saveChatImageToDiaryWithFs,
  type IFileSystem,
  type IStoragePathService,
  type SettingsManagerService
} from '@baishou/core-mobile'
import {
  formatDiaryPreviewText,
  parseDateStr,
  prepareDiarySearcherEdit,
  prepareDiarySearcherWrite
} from '@baishou/shared'
import {
  ShadowIndexRepository,
  alignShadowJournalVaultId,
  shadowConnectionManager
} from '@baishou/database'
import { createShadowDiaryRepoAdapter } from './shadow-diary-adapter'
import { getMobileDiaryEmbeddingCallback } from './mobile-diary-embedding.service'
import { ensureMobileRawDataRuntime } from './mobile-raw-data-source.runtime'
import { wireMobilePendingReextractHook } from './mobile-graph.service'
import type { VaultBoundDiaryStack, VaultDiarySearcher } from './mobile-vault-runtime.types'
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

export async function createVaultBoundDiaryStack(deps: {
  pathService: IStoragePathService
  vaultService: VaultService
  fileSystem: IFileSystem
  settingsManager?: SettingsManagerService
}): Promise<VaultBoundDiaryStack> {
  const activeVault = deps.vaultService.getActiveVault()
  if (!activeVault) {
    throw new Error(
      i18n.t(
        'auto.apps.mobile.src.services.mobile.vault.diary.stack.helpers.L42',
        '[VaultRuntime] 无活跃 Vault，无法创建日记栈'
      )
    )
  }
  await alignShadowJournalVaultId(shadowConnectionManager.getDb(), {
    id: activeVault.id,
    name: activeVault.name
  })
  const shadowRepo = new ShadowIndexRepository(shadowConnectionManager.getDb(), activeVault.id)
  const rawManager = ensureMobileRawDataRuntime({
    pathService: deps.pathService,
    fileSystem: deps.fileSystem
  }).manager
  const fileSyncService = new FileSyncServiceImpl(deps.pathService, deps.fileSystem, rawManager)
  const vaultIndexService = new VaultIndexServiceImpl()
  const shadowIndexSyncService = new ShadowIndexSyncService(
    shadowRepo,
    deps.pathService,
    deps.vaultService,
    deps.fileSystem,
    getMobileDiaryEmbeddingCallback()
  )
  wireMobilePendingReextractHook({
    vaultName: activeVault.name,
    vaultId: activeVault.id,
    shadowRepo,
    pathService: deps.pathService,
    fileSystem: deps.fileSystem,
    shadowSync: shadowIndexSyncService
  })
  const diaryService = new DiaryService(
    shadowRepo,
    fileSyncService,
    shadowIndexSyncService,
    vaultIndexService
  )
  const diaryRepoAdapter = createShadowDiaryRepoAdapter(shadowRepo)
  const diarySearcher: VaultDiarySearcher = {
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
      try {
        const existing = await diaryService.findByDate(parseDateStr(date))
        if (!existing?.id) {
          return {
            ok: false as const,
            message: `Error: Could not find diary entry for ${date} to delete.`
          }
        }
        await captureMobileDiaryBeforeDeleteSnapshot({
          fileSystem: deps.fileSystem,
          pathService: deps.pathService,
          diary: existing
        })
        await diaryService.delete(existing.id)
        return { ok: true as const }
      } catch (e) {
        return {
          ok: false as const,
          message: `Error: Failed to delete diary: ${e instanceof Error ? e.message : String(e)}`
        }
      }
    },
    async saveChatImageToDiary(params) {
      return saveChatImageToDiaryWithFs({
        pathService: deps.pathService,
        fileSystem: deps.fileSystem,
        ...params
      })
    }
  }

  return {
    shadowRepo,
    shadowIndexSyncService,
    diaryService,
    diaryRepoAdapter,
    diarySearcher
  }
}
