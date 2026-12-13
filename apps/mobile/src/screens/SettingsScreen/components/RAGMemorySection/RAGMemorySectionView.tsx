import React, { useCallback } from 'react'
import { ActivityIndicator, Platform, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { deriveLegacyVaultId } from '@baishou/shared'
import {
  RagMemoryView,
  ModelSwitcher,
  SettingsCardDivider,
  SettingsGroupCard,
  useNativeTheme,
  useNativeToast
} from '@baishou/ui/native'
import { useBaishou } from '@/src/providers/BaishouProvider'
import { getAgentDbRuntime } from '@/src/services/mobile-agent-db-runtime-ref'
import { mobileGetNode } from '@/src/services/mobile-graph.service'
import { MemoryClearKindsModal } from './MemoryClearKindsModal'
import { useMobileSuspectCount } from '@/src/hooks/useMobileSuspectCount'
import { requestGraphPendingFocus } from '../../../GraphScreen/graph-pending-focus'
import { useRagMemorySection } from './useRagMemorySection'

export function RAGMemorySectionView({
  hideStats = false,
  compactChrome = false,
  cardLead,
  settingsLead
}: {
  hideStats?: boolean
  compactChrome?: boolean
  cardLead?: React.ReactNode
  settingsLead?: React.ReactNode
}) {
  const { t } = useTranslation()
  const { tokens } = useNativeTheme()
  const toast = useNativeToast()
  const router = useRouter()
  const { services } = useBaishou()
  const vm = useRagMemorySection()
  const { suspectCount } = useMobileSuspectCount()

  const handleCopyEntry = useCallback(
    async (text: string) => {
      await Clipboard.setStringAsync(text)
      toast.showSuccess(t('settings.rag_copy_entry_done', '已复制'))
    },
    [t, toast]
  )

  const handleGetGraphNode = useCallback(
    async (nodeId: string) => {
      const runtime = getAgentDbRuntime()
      if (!runtime?.drizzleDb) return null
      const activeVault = services?.vaultService?.getActiveVault?.()
      const vaultName = activeVault?.name || 'Personal'
      const vaultId = activeVault?.id?.trim() || deriveLegacyVaultId(vaultName)
      return mobileGetNode(runtime.drizzleDb, vaultId, nodeId)
    },
    [services]
  )
  const {
    config,
    stats,
    ragState,
    hasMismatchModel,
    embeddingModelId,
    entries,
    totalCount,
    currentPage,
    pageSize,
    searchQuery,
    searchMode,
    sourceKind,
    isSearching,
    semanticAvailable,
    handleSemanticUnavailable,
    saveConfig,
    handleDetectDimension,
    handleBatchEmbed,
    handlePauseBatchEmbed,
    handleResumeBatchEmbed,
    handleTriggerMigration,
    handleCancelRagOperation,
    ragCancelBusy,
    handleAddManualMemory,
    handleClearAll,
    confirmClearKinds,
    handleSearch,
    handleSourceKindChange,
    handleDeleteEntry,
    handleEditEntry,
    openModelSwitcher,
    handlePageChange,
    androidRenderStage,
    storageIndexing,
    showModelSwitcher,
    setShowModelSwitcher,
    embeddingProviders,
    embeddingProviderId,
    handleSelectEmbeddingModel,
    promptMode,
    setPromptMode
  } = vm

  return (
    <>
      {Platform.OS === 'android' && (androidRenderStage < 1 || storageIndexing) ? (
        cardLead && !compactChrome ? (
          <SettingsGroupCard>
            {cardLead}
            <SettingsCardDivider />
            <View style={{ paddingVertical: tokens.spacing.lg, alignItems: 'center' }}>
              <ActivityIndicator size="small" />
            </View>
          </SettingsGroupCard>
        ) : (
          <View style={{ paddingVertical: tokens.spacing.lg, alignItems: 'center' }}>
            <ActivityIndicator size="small" />
          </View>
        )
      ) : (
        <RagMemoryView
          hideStats={hideStats}
          compactChrome={compactChrome}
          cardLead={cardLead}
          settingsLead={settingsLead}
          config={config}
          stats={stats}
          ragState={ragState}
          hasMismatchModel={hasMismatchModel}
          embeddingModelId={embeddingModelId}
          entries={entries}
          totalCount={totalCount}
          currentPage={currentPage}
          pageSize={pageSize}
          searchQuery={searchQuery}
          searchMode={searchMode}
          sourceKind={sourceKind}
          isSearching={isSearching}
          onSourceKindChange={handleSourceKindChange}
          semanticAvailable={semanticAvailable}
          onSemanticUnavailable={() => void handleSemanticUnavailable()}
          onChange={saveConfig}
          onDetectDimension={handleDetectDimension}
          onBatchEmbed={handleBatchEmbed}
          onPauseBatchEmbed={handlePauseBatchEmbed}
          onResumeBatchEmbed={handleResumeBatchEmbed}
          onCancelBatchEmbed={handleCancelRagOperation}
          onTriggerMigration={handleTriggerMigration}
          onCancelMigration={handleCancelRagOperation}
          migrationCancelBusy={ragCancelBusy}
          onAddManualMemory={handleAddManualMemory}
          onClearAll={handleClearAll}
          onSearch={androidRenderStage >= 2 ? handleSearch : undefined}
          onDeleteEntry={handleDeleteEntry}
          onEditEntry={handleEditEntry}
          onCopyEntry={handleCopyEntry}
          onGetGraphNode={handleGetGraphNode}
          onConfigureModel={openModelSwitcher}
          onPageChange={handlePageChange}
          suspectCount={suspectCount}
          onReviewSuspects={() => {
            requestGraphPendingFocus()
            router.push('/graph')
          }}
        />
      )}

      <ModelSwitcher
        isOpen={showModelSwitcher}
        onClose={() => setShowModelSwitcher(false)}
        providers={embeddingProviders}
        currentProviderId={embeddingProviderId}
        currentModelId={embeddingModelId}
        onSelect={handleSelectEmbeddingModel}
        onManageProviders={() => router.push('/settings/ai-services')}
      />

      <MemoryClearKindsModal
        visible={promptMode === 'clear'}
        onCancel={() => setPromptMode(null)}
        onConfirm={(kinds, phrase) => {
          void confirmClearKinds(kinds, phrase)
        }}
      />
    </>
  )
}
