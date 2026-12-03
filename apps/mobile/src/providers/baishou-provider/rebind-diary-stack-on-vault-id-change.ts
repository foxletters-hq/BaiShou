import { logger } from '@baishou/shared'
import type { HybridSearchService } from '@baishou/ai'
import type {
  SqliteHybridSearchRepository,
  createSqlExecutorFromDrizzleDb
} from '@baishou/database'
import type { SettingsManagerService } from '@baishou/core-mobile'
import { agentDbRuntimeRef } from '../../services/mobile-agent-db-runtime-ref'
import { createVaultBoundDiaryStack } from '../../services/mobile-vault-diary-stack.helpers'
import { markBoundStackVaultPath } from '../../services/mobile-vault-runtime-switch'
import { registerVaultBootstrapDeps } from '../../services/mobile-vault-runtime.service'
import { restartVaultWatchers } from '../../services/mobile-vault-watcher.helpers'
import { attachMobileRagVaultScope } from '../../services/mobile-rag-vault-scope'
import { setMobileDiaryEmbeddingDeps } from '../../services/mobile-diary-embedding.service'
import { createMobileRagService } from '../../services/mobile-rag.service'
import { rebindSummaryPipelineForVault } from '../../services/mobile-agent-db-runtime'
import { mobileAgentDbRecovery } from '../../services/mobile-agent-db-recovery.service'
import { emitSyncMutation } from '../../cache/mobile-cache-coordinator'
import type { MobileBaishouInitContext } from './init-context'

export interface RebindDiaryStackFallbackDeps {
  settingsManager: SettingsManagerService
  hsRepo: SqliteHybridSearchRepository
  hybridSearchService: HybridSearchService
  sqlExecutor: ReturnType<typeof createSqlExecutorFromDrizzleDb>
}

/**
 * 增量同步拉下远端 `vault_registry.json` 后，活跃小窝的 `id` 可能从本地派生 ID
 * 变更为云端注册表 ID。若不原地重绑 `diaryStack`，后续 `alignShadowJournalVaultId`
 * 把影子行迁到新 ID 后会导致旧 `shadowRepo` 查不到任何日记（列表突然变空）。
 *
 * 本函数在不改写 `vault_registry.json` 的前提下重建 `diaryStack`，同步对齐
 * Shadow DB、bootstrapper、watcher、RAG 与 summary 管线。
 */
export async function rebindMobileDiaryStackIfVaultIdChanged(
  ctx: Pick<MobileBaishouInitContext, 'refs' | 'isMounted' | 'setValue'>,
  fallback: RebindDiaryStackFallbackDeps
): Promise<boolean> {
  const vaultCtx = ctx.refs.vaultBootstrapCtxRef.current
  const currentStack = ctx.refs.diaryStackRef.current
  if (!vaultCtx || !currentStack) return false

  const activeVault = vaultCtx.vaultService.getActiveVault()
  const nextVaultId = activeVault?.id?.trim()
  const currentVaultId = currentStack.shadowRepo.vaultId?.trim()
  if (!activeVault || !nextVaultId || currentVaultId === nextVaultId) {
    return false
  }

  logger.info(
    `[IncrementalSync] 检测到活跃小窝 ID 变更 (${currentVaultId || 'none'} -> ${nextVaultId})，原地重绑日记栈`
  )

  currentStack.shadowIndexSyncService.setSyncEnabled(false)
  await currentStack.shadowIndexSyncService.waitForScan()

  const activeRuntime = agentDbRuntimeRef.current
  const liveSettingsManager = activeRuntime?.settingsManager ?? fallback.settingsManager

  const nextStack = await createVaultBoundDiaryStack({
    pathService: vaultCtx.pathService,
    vaultService: vaultCtx.vaultService,
    fileSystem: vaultCtx.fileSystem,
    settingsManager: liveSettingsManager
  })
  nextStack.shadowIndexSyncService.setSyncEnabled(true)
  markBoundStackVaultPath(nextStack, activeVault.path)
  ctx.refs.diaryStackRef.current = nextStack

  const nextRagDeps = attachMobileRagVaultScope(
    {
      settingsManager: liveSettingsManager,
      diaryService: nextStack.diaryService,
      hsRepo: activeRuntime?.hsRepo ?? fallback.hsRepo,
      hybridSearchService: activeRuntime?.hybridSearchService ?? fallback.hybridSearchService,
      registry: vaultCtx.registry,
      rawSqlClient: activeRuntime?.sqlExecutor ?? fallback.sqlExecutor
    },
    vaultCtx.pathService,
    vaultCtx.vaultService
  )
  setMobileDiaryEmbeddingDeps(nextRagDeps, {
    agentDb: activeRuntime?.drizzleDb ?? null
  })
  vaultCtx.ragServiceRef.current = createMobileRagService(nextRagDeps)

  let summaryPipeline: Awaited<ReturnType<typeof rebindSummaryPipelineForVault>> | null = null
  if (activeRuntime?.drizzleDb) {
    summaryPipeline = await rebindSummaryPipelineForVault({
      drizzleDb: activeRuntime.drizzleDb,
      pathService: vaultCtx.pathService,
      fileSystem: vaultCtx.fileSystem,
      settingsManager: liveSettingsManager,
      diaryRepoAdapter: nextStack.diaryRepoAdapter,
      activeVaultName: activeVault.name,
      recovery: mobileAgentDbRecovery,
      resolveVaultId: () => vaultCtx.vaultService.getActiveVault()?.id
    })
    activeRuntime.summaryManager = summaryPipeline.summaryManager
    activeRuntime.summaryGenerator = summaryPipeline.summaryGenerator
    activeRuntime.summarySyncService = summaryPipeline.summarySyncService
    activeRuntime.missingSummaryDetector = summaryPipeline.missingSummaryDetector
    vaultCtx.bootstrapDeps.summarySyncService = summaryPipeline.summarySyncService
    vaultCtx.watcherDeps.summarySyncService = summaryPipeline.summarySyncService
  }

  registerVaultBootstrapDeps(nextStack, vaultCtx.bootstrapDeps)
  await restartVaultWatchers(nextStack, vaultCtx.vaultService, vaultCtx.watcherDeps)
  emitSyncMutation('resync-complete', 'vault-id-rebind')

  if (ctx.isMounted()) {
    ctx.setValue((prev) => ({
      ...prev,
      vaultRevision: prev.vaultRevision + 1,
      services: prev.services
        ? {
            ...prev.services,
            ragService: vaultCtx.ragServiceRef.current,
            ...(summaryPipeline
              ? {
                  summaryManager: summaryPipeline.summaryManager,
                  summaryGenerator: summaryPipeline.summaryGenerator,
                  missingSummaryDetector: summaryPipeline.missingSummaryDetector
                }
              : {})
          }
        : prev.services
    }))
  }

  return true
}
