import type { Dispatch, SetStateAction } from 'react'
import type { TFunction } from 'i18next'
import {
  GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY,
  deriveLegacyVaultId,
  getUserProfileFromSettings,
  logger,
  normalizeGraphAwakenNickname,
  saveUserProfileToSettings,
  setReasoningEffortForSlot,
  type EmbeddingMigrationRollbackConfig,
  type GlobalModelsConfig,
  type RagConfig,
  type ReasoningEffortSetting,
  type UserProfile
} from '@baishou/shared'
import { getDefaultGlobalModels } from '@baishou/store'
import type {
  IFileSystem,
  IStoragePathService,
  SettingsManagerService,
  VaultService
} from '@baishou/core-mobile'
import type { MobileRagService } from '@/src/services/mobile-rag.service'
import { getAgentDbRuntime } from '@/src/services/mobile-agent-db-runtime-ref'
import { syncMobileSelfPersonNodeOnRename } from '@/src/services/mobile-graph.service'
import { notifyUserProfileRefresh } from '@/src/lib/user-profile-refresh-signal'
import { readActiveVaultSafely } from './memory-center-data.util'
import type { SettingsProfileSavePayload } from '../SettingsScreen/components/SettingsProfileModal'
import { notifyAgentProfileRefresh } from '../SettingsScreen/components/settings-account-profile.util'
import { triggerBackgroundEmbeddingMigration } from '../SettingsScreen/components/ai-models-embedding-migration.util'

export type MemoryCenterModelPickerKind = 'embedding' | 'extract'

export type MemoryCenterIdentityModalProfile = {
  nickname: string
  birthday?: string | null
  gender?: UserProfile['gender']
  customGender?: string | null
  showIdentityInProfile?: boolean
  shareIdentityWithCompanion?: boolean
}

export async function saveMemoryCenterIdentityModal(params: {
  saved: SettingsProfileSavePayload
  services: {
    settingsManager: SettingsManagerService
    vaultService: VaultService
    pathService: IStoragePathService
    fileSystem: IFileSystem
  }
  t: TFunction
  toast: {
    showSuccess: (msg: string) => void
    showError: (msg: string) => void
  }
  setIdentityModalProfile: Dispatch<SetStateAction<MemoryCenterIdentityModalProfile>>
  setIdentityModalVisible: Dispatch<SetStateAction<boolean>>
  onResumeOrganize: () => void
}): Promise<void> {
  const {
    saved,
    services,
    t,
    toast,
    setIdentityModalProfile,
    setIdentityModalVisible,
    onResumeOrganize
  } = params
  try {
    const current = await getUserProfileFromSettings(services.settingsManager)
    const next: UserProfile = {
      ...current,
      nickname: saved.nickname,
      birthday: saved.birthday !== undefined ? saved.birthday : (current.birthday ?? null),
      gender: saved.gender !== undefined ? saved.gender : (current.gender ?? null),
      customGender:
        saved.customGender !== undefined ? saved.customGender : (current.customGender ?? null),
      showIdentityInProfile:
        saved.showIdentityInProfile !== undefined
          ? saved.showIdentityInProfile
          : (current.showIdentityInProfile ?? true),
      shareIdentityWithCompanion:
        saved.shareIdentityWithCompanion !== undefined
          ? saved.shareIdentityWithCompanion
          : (current.shareIdentityWithCompanion ?? true)
    }
    await saveUserProfileToSettings(services.settingsManager, next)
    if (normalizeGraphAwakenNickname(next.nickname)) {
      await services.settingsManager.set(GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY, true)
    }
    const runtime = getAgentDbRuntime()
    if (runtime?.drizzleDb) {
      const activeVault = readActiveVaultSafely(services.vaultService)
      const vaultName = activeVault?.name || 'Personal'
      const vaultId = activeVault?.id?.trim() || deriveLegacyVaultId(vaultName)
      await syncMobileSelfPersonNodeOnRename({
        drizzleDb: runtime.drizzleDb,
        pathService: services.pathService,
        fileSystem: services.fileSystem,
        vaultId,
        vaultDisplayName: vaultName,
        oldName: current.nickname,
        newName: next.nickname
      })
    }
    setIdentityModalProfile({
      nickname: next.nickname,
      birthday: next.birthday,
      gender: next.gender,
      customGender: next.customGender,
      showIdentityInProfile: next.showIdentityInProfile,
      shareIdentityWithCompanion: next.shareIdentityWithCompanion
    })
    toast.showSuccess(t('common.save_success', '保存成功'))
    notifyUserProfileRefresh()
    notifyAgentProfileRefresh()
    setIdentityModalVisible(false)
    setTimeout(() => {
      onResumeOrganize()
    }, 150)
  } catch (e) {
    logger.error(
      '[MemoryCenter] save identity modal failed',
      e instanceof Error ? e : { error: String(e) }
    )
    toast.showError(t('common.errors.save_failed', '保存失败，请重试'))
  }
}

export async function selectMemoryCenterPickedModel(params: {
  providerId: string
  modelId: string
  effort?: ReasoningEffortSetting
  modelPicker: MemoryCenterModelPickerKind
  services: {
    settingsManager: SettingsManagerService
    ragService: MobileRagService
  }
  dialog: {
    confirm: (message: string, opts?: { title?: string }) => Promise<boolean>
  }
  t: TFunction
  toast: {
    showInfo: (msg: string) => void
    showSuccess: (msg: string) => void
    showError: (msg: string) => void
  }
  setModelPicker: Dispatch<SetStateAction<MemoryCenterModelPickerKind | null>>
  setGlobalModels: Dispatch<SetStateAction<GlobalModelsConfig | null>>
  refresh: () => Promise<unknown>
}): Promise<void> {
  const {
    providerId,
    modelId,
    effort,
    modelPicker,
    services,
    dialog,
    t,
    toast,
    setModelPicker,
    setGlobalModels,
    refresh
  } = params
  const current =
    (await services.settingsManager.get<GlobalModelsConfig>('global_models')) ||
    getDefaultGlobalModels()

  if (modelPicker === 'embedding') {
    const isSwitching = Boolean(
      current.globalEmbeddingProviderId &&
      current.globalEmbeddingModelId &&
      (current.globalEmbeddingProviderId !== providerId ||
        current.globalEmbeddingModelId !== modelId)
    )
    const rollbackConfig: EmbeddingMigrationRollbackConfig | undefined = isSwitching
      ? {
          globalEmbeddingProviderId: current.globalEmbeddingProviderId,
          globalEmbeddingModelId: current.globalEmbeddingModelId,
          globalEmbeddingDimension: current.globalEmbeddingDimension ?? 0
        }
      : undefined
    if (isSwitching) {
      const confirmed = await dialog.confirm(t('agent.rag.migration_switch_warning_content'), {
        title: t('agent.rag.migration_switch_warning_title')
      })
      if (!confirmed) return
    }
    const nextModels: GlobalModelsConfig = {
      ...current,
      globalEmbeddingProviderId: providerId,
      globalEmbeddingModelId: modelId,
      ...(isSwitching ? { globalEmbeddingDimension: 0 } : {})
    }
    await services.settingsManager.patchGlobalModels({
      globalEmbeddingProviderId: providerId,
      globalEmbeddingModelId: modelId,
      ...(isSwitching ? { globalEmbeddingDimension: 0 } : {})
    })
    const effectiveAfterEmbedding =
      (await services.settingsManager.get<GlobalModelsConfig>('global_models')) ?? nextModels
    setGlobalModels(effectiveAfterEmbedding)
    const rag =
      (await services.settingsManager.get<RagConfig>('rag_config')) || ({} as Partial<RagConfig>)
    if (rag.ragEnabled === false) {
      await services.settingsManager.set('rag_config', { ...rag, ragEnabled: true })
    }
    setModelPicker(null)
    if (isSwitching && rollbackConfig) {
      triggerBackgroundEmbeddingMigration({
        ragService: services.ragService,
        settingsManager: services.settingsManager,
        rollbackConfig,
        t,
        toast,
        onRollbackApplied: (restored) => setGlobalModels(restored),
        onComplete: () => {
          void refresh()
        }
      })
      await refresh()
      return
    }
    try {
      await services.ragService.detectDimension()
    } catch (error) {
      toast.showError(
        error instanceof Error
          ? error.message
          : t('settings.rag.detect_failed', '检测失败，请检查模型配置')
      )
    }
  } else {
    const globalBase =
      (await services.settingsManager.getGlobal<GlobalModelsConfig>('global_models')) ?? current
    const reasoningEffortBySlot = effort
      ? setReasoningEffortForSlot(globalBase.reasoningEffortBySlot, 'graph', effort)
      : globalBase.reasoningEffortBySlot
    const nextModels: GlobalModelsConfig = {
      ...current,
      globalGraphProviderId: providerId,
      globalGraphModelId: modelId,
      reasoningEffortBySlot
    }
    await services.settingsManager.patchGlobalModels({
      globalGraphProviderId: providerId,
      globalGraphModelId: modelId,
      reasoningEffortBySlot
    })
    const effectiveAfterGraph =
      (await services.settingsManager.get<GlobalModelsConfig>('global_models')) ?? nextModels
    setGlobalModels(effectiveAfterGraph)
    setModelPicker(null)
  }
  await refresh()
}
