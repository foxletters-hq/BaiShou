import type { TFunction } from 'i18next'
import type { Dispatch, SetStateAction } from 'react'
import type { RagEntry, RagStats } from '@baishou/ui/native'
import {
  deriveLegacyVaultId,
  memoryClearVectorKindsOf,
  parseGraphNodeEmbeddingId,
  type MemoryClearKind
} from '@baishou/shared'
import { getAgentDbRuntime } from '../../../../services/mobile-agent-db-runtime-ref'
import type { RagMemorySectionCtx } from './useRagMemorySection.ctx'

export async function confirmMobileRagClearKinds(input: {
  kinds: MemoryClearKind[]
  phrase: string
  expectedPhrase: string
  services: RagMemorySectionCtx['services']
  t: TFunction
  toast: { showError: (message: string) => void; showSuccess: (message: string) => void }
  loadRagData: (
    q?: string,
    mode?: 'semantic' | 'text',
    page?: number,
    size?: number
  ) => Promise<void>
  pageSize: number
  setCurrentPage: (page: number) => void
  onAccepted: () => void
}): Promise<void> {
  const {
    kinds,
    phrase,
    expectedPhrase,
    services,
    t,
    toast,
    loadRagData,
    pageSize,
    setCurrentPage
  } = input
  if (!services?.ragService) return
  if (phrase.trim() !== expectedPhrase) {
    toast.showError(t('settings.rag_clear_all_mismatch'))
    return
  }
  if (kinds.length === 0) return
  input.onAccepted()
  try {
    services.ragService.requestOperationAbort()
    const { mobileGraphExtractQueue } =
      await import('../../../../services/mobile-graph-extract-queue.service')
    if (kinds.includes('life_graph')) {
      await mobileGraphExtractQueue.stopAndDropPersisted()
    }
    const vectorKinds = memoryClearVectorKindsOf(kinds)
    if (vectorKinds.length > 0) {
      await services.ragService.clearKinds(kinds)
    }
    if (kinds.includes('life_graph')) {
      const runtime = getAgentDbRuntime()
      if (
        !runtime?.drizzleDb ||
        !services.vaultService ||
        !services.pathService ||
        !services.fileSystem
      ) {
        throw new Error(t('graph.clear_life_unavailable', '无法清空关系图谱，请稍后重试'))
      }
      const { mobileClearLifeGraph } = await import('../../../../services/mobile-graph-mutate')
      const { ShadowIndexRepository, shadowConnectionManager } = await import('@baishou/database')
      const { readActiveVaultSafely } =
        await import('../../../MemoryCenterScreen/memory-center-data.util')
      const activeVault = readActiveVaultSafely(services.vaultService)
      const vaultName = activeVault?.name || 'Personal'
      const vaultId = activeVault?.id?.trim() || deriveLegacyVaultId(vaultName)
      await mobileClearLifeGraph({
        vaultId,
        vaultName,
        drizzleDb: runtime.drizzleDb,
        shadowRepo: new ShadowIndexRepository(shadowConnectionManager.getDb(), vaultId),
        pathService: services.pathService,
        fileSystem: services.fileSystem,
        stopExtract: () => {
          void mobileGraphExtractQueue.stopAndDropPersisted()
        }
      })
    }
    setCurrentPage(1)
    await loadRagData('', 'text', 1, pageSize)
    toast.showSuccess(t('settings.rag_clear_all'))
  } catch (e: unknown) {
    toast.showError(e instanceof Error ? e.message : t('settings.rag_operation_failed'))
  }
}

export async function confirmMobileRagPromptValue(input: {
  mode: RagMemorySectionCtx['promptMode']
  value: string
  services: RagMemorySectionCtx['services']
  editEntryRef: RagMemorySectionCtx['editEntryRef']
  t: TFunction
  toast: { showError: (message: string) => void; showSuccess: (message: string) => void }
  loadRagData: () => Promise<void>
}): Promise<void> {
  const { mode, value, services, editEntryRef, t, toast, loadRagData } = input
  if (!services?.ragService) return

  if (mode === 'manual') {
    const text = value.trim()
    if (!text) return
    try {
      await services.ragService.addManualMemory(text)
      toast.showSuccess(t('settings.rag_add_manual_success'))
      await loadRagData()
    } catch (e: unknown) {
      toast.showError(e instanceof Error ? e.message : t('settings.rag_add_manual_failed'))
    }
    return
  }

  if (mode === 'edit' && editEntryRef.current) {
    const text = value.trim()
    if (!text) return
    try {
      await services.ragService.editEntry(editEntryRef.current.embeddingId, text)
      toast.showSuccess(t('common.save_success'))
      await loadRagData()
    } catch (e: unknown) {
      toast.showError(e instanceof Error ? e.message : t('settings.rag_operation_failed'))
    }
    editEntryRef.current = null
  }
}

export async function confirmDeleteMobileRagEntry(params: {
  id: string
  t: TFunction
  confirm: (
    message: string,
    options?: { title?: string; confirmText?: string; destructive?: boolean }
  ) => Promise<boolean>
}): Promise<boolean> {
  const isGraphNode = Boolean(parseGraphNodeEmbeddingId(params.id))
  return params.confirm(
    isGraphNode
      ? params.t(
          'settings.rag_clear_node_embed_confirm',
          '只会清除这个节点上的向量，不会删除图谱里的实体。确定继续？'
        )
      : params.t('settings.rag_delete_entry_confirm', '确定删除这条向量片段？'),
    {
      title: params.t('common.delete'),
      confirmText: isGraphNode
        ? params.t('settings.rag_clear_node_embed', '清除节点向量')
        : params.t('common.delete'),
      destructive: true
    }
  )
}

export async function executeDeleteMobileRagEntry(params: {
  id: string
  services: RagMemorySectionCtx['services']
  entries: RagEntry[]
  totalCount: number
  stats: RagStats
  currentPage: number
  pageSize: number
  searchQuery: string
  searchMode: 'semantic' | 'text'
  setEntries: Dispatch<SetStateAction<RagEntry[]>>
  setTotalCount: Dispatch<SetStateAction<number>>
  setStats: Dispatch<SetStateAction<RagStats>>
  setCurrentPage: (page: number) => void
  refreshEntriesOnly: (
    q?: string,
    mode?: 'semantic' | 'text',
    page?: number,
    size?: number
  ) => Promise<void>
  t: TFunction
  confirm: (
    message: string,
    options?: { title?: string; confirmText?: string; destructive?: boolean }
  ) => Promise<boolean>
  toast: { showError: (message: string) => void; showSuccess: (message: string) => void }
}): Promise<void> {
  const {
    id,
    services,
    entries,
    totalCount,
    stats,
    currentPage,
    pageSize,
    searchQuery,
    searchMode,
    setEntries,
    setTotalCount,
    setStats,
    setCurrentPage,
    refreshEntriesOnly,
    t,
    confirm,
    toast
  } = params
  if (!services?.ragService) return
  const confirmed = await confirmDeleteMobileRagEntry({ id, t, confirm })
  if (!confirmed) return

  const snapshotEntries = entries
  const snapshotTotal = totalCount
  const snapshotStats = stats
  const deletedEntry = entries.find((entry) => entry.embeddingId === id)
  const remainingOnPage = entries.filter((entry) => entry.embeddingId !== id)

  setEntries(remainingOnPage)
  setTotalCount((prev) => Math.max(0, prev - 1))
  setStats((prev) => ({
    ...prev,
    totalCount: Math.max(0, prev.totalCount - 1),
    vaultTotalCount:
      prev.vaultTotalCount != null ? Math.max(0, prev.vaultTotalCount - 1) : prev.vaultTotalCount,
    diaryCountForVault:
      prev.diaryCountForVault != null && deletedEntry?.sourceType === 'diary'
        ? Math.max(0, prev.diaryCountForVault - 1)
        : prev.diaryCountForVault
  }))

  try {
    await services.ragService.deleteEntry(id)
    toast.showSuccess(t('common.delete_success'))

    if (remainingOnPage.length === 0 && currentPage > 1) {
      const prevPage = currentPage - 1
      setCurrentPage(prevPage)
      void refreshEntriesOnly(searchQuery, searchMode, prevPage, pageSize)
    }
  } catch (e: unknown) {
    setEntries(snapshotEntries)
    setTotalCount(snapshotTotal)
    setStats(snapshotStats)
    toast.showError(e instanceof Error ? e.message : t('settings.rag_operation_failed'))
  }
}
