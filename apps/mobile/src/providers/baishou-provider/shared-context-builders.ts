import {
  buildSharedContextText,
  computeLookbackCutoffDate,
  computeSharedMemoryCopyPreview,
  formatLookbackCutoffIso
} from '@baishou/core-mobile'
import type { SummaryConfig, SharedMemoryCopyPreview } from '@baishou/shared'
import type { SummaryManagerService, SettingsManagerService } from '@baishou/core-mobile'
import { agentDbRuntimeRef } from '../../services/mobile-agent-db-runtime-ref'
import type { VaultBoundDiaryStack } from '../../services/mobile-vault-runtime.service'

export function createSharedContextBuilders(deps: {
  diaryStackRef: { current: VaultBoundDiaryStack | null }
  summaryManager: SummaryManagerService
  settingsManager: SettingsManagerService
}) {
  const { diaryStackRef, summaryManager, settingsManager } = deps
  const getLiveSummaryManager = () => agentDbRuntimeRef.current?.summaryManager ?? summaryManager
  const getLiveSettingsManager = () => agentDbRuntimeRef.current?.settingsManager ?? settingsManager

  const buildSharedContext = async (
    lookbackMonths: number,
    locale?: string,
    userCopyPrefix?: string,
    window?: { referenceDate?: Date; untilExclusive?: Date }
  ) => {
    const stack = diaryStackRef.current
    if (!stack) return ''
    const referenceDate = window?.referenceDate ?? new Date()
    const cutoff = computeLookbackCutoffDate(lookbackMonths, referenceDate)
    const allSummaries = await getLiveSummaryManager().listForGallery({ endAfter: cutoff })
    const diaries = await stack.shadowRepo.listContentSinceDate(
      formatLookbackCutoffIso(lookbackMonths, referenceDate)
    )
    const prefix =
      userCopyPrefix ??
      (await getLiveSettingsManager().get<SummaryConfig>('summary_config'))?.sharedMemoryCopyPrefix
    return buildSharedContextText(allSummaries, lookbackMonths, locale, {
      diaries,
      userCopyPrefix: prefix,
      referenceDate: window?.referenceDate,
      untilExclusive: window?.untilExclusive
    })
  }

  const buildSharedContextPreview = async (
    lookbackMonths: number,
    options?: { userCopyPrefix?: string; locale?: string }
  ) => {
    const stack = diaryStackRef.current
    const empty: SharedMemoryCopyPreview = {
      lookbackMonths,
      yearly: 0,
      quarterly: 0,
      monthly: 0,
      weekly: 0,
      diary: 0,
      total: 0,
      estimatedChars: 0,
      estimatedTokens: 0
    }
    if (!stack) return empty
    const cutoff = computeLookbackCutoffDate(lookbackMonths)
    const allSummaries = await getLiveSummaryManager().listForGallery({ endAfter: cutoff })
    const diaries = await stack.shadowRepo.listContentSinceDate(
      formatLookbackCutoffIso(lookbackMonths)
    )
    const summaryConfig =
      (await getLiveSettingsManager().get<SummaryConfig>('summary_config')) || {}
    const userCopyPrefix = options?.userCopyPrefix ?? summaryConfig.sharedMemoryCopyPrefix
    return computeSharedMemoryCopyPreview(allSummaries, diaries, lookbackMonths, {
      userCopyPrefix,
      locale: options?.locale
    })
  }
  return { buildSharedContext, buildSharedContextPreview }
}
