import type { TFunction } from 'i18next'
import type { EmbeddingMigrationRollbackConfig, GlobalModelsConfig } from '@baishou/shared'
import { getDefaultGlobalModels } from '@baishou/store'
import type { SettingsManagerService } from '@baishou/core-mobile'
import { MobileRagAbortError, type MobileRagService } from '../../../services/mobile-rag.service'
import { setCachedMobileRagState } from '../../../services/mobile-rag-runtime-cache'

export function triggerBackgroundEmbeddingMigration(params: {
  ragService: MobileRagService
  settingsManager: SettingsManagerService
  rollbackConfig: EmbeddingMigrationRollbackConfig
  t: TFunction
  toast: {
    showInfo: (msg: string) => void
    showSuccess: (msg: string) => void
    showError: (msg: string) => void
  }
  onRollbackApplied?: (restored: GlobalModelsConfig) => void
  onComplete?: () => void
}): void {
  const { ragService, settingsManager, rollbackConfig, t, toast, onRollbackApplied, onComplete } =
    params
  toast.showInfo(t('settings.rag_migrating_desc', '正在根据新模型重新生成知识库向量...'))
  setCachedMobileRagState({
    isRunning: true,
    type: 'reembed',
    progress: 0,
    total: 1,
    statusText: t('settings.rag_migration_detecting_dimension', '正在检测新模型维度...')
  })

  void ragService
    .reembedAll(undefined, { rollbackConfig })
    .then(() => {
      setCachedMobileRagState({
        isRunning: false,
        type: 'idle',
        progress: 0,
        total: 0,
        statusText: ''
      })
      toast.showSuccess(
        t('settings.rag_migration_complete', '向量库迁移已完成，日记记忆已用新模型重新嵌入。')
      )
      onComplete?.()
    })
    .catch(async (error: unknown) => {
      const refreshed =
        (await settingsManager.get<GlobalModelsConfig>('global_models')) || getDefaultGlobalModels()
      onRollbackApplied?.(refreshed)
      if (error instanceof MobileRagAbortError) {
        setCachedMobileRagState({
          isRunning: false,
          type: 'idle',
          progress: 0,
          total: 0,
          statusText: ''
        })
        toast.showInfo(
          t('settings.rag_migration_cancelled', '迁移已取消，已恢复原有向量数据与嵌入模型。')
        )
        onComplete?.()
        return
      }
      const msg =
        error instanceof Error
          ? error.message
          : t('settings.rag.detect_failed', '检测失败，请检查模型配置')
      setCachedMobileRagState({
        isRunning: false,
        type: 'idle',
        progress: 0,
        total: 0,
        statusText: '',
        error: msg
      })
      toast.showError(t('settings.rag_migration_failed', { message: msg }))
      onComplete?.()
    })
}
