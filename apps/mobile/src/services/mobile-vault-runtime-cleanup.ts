import { VaultService, type IFileSystem } from '@baishou/core-mobile'
import { shadowConnectionManager, ShadowIndexRepository } from '@baishou/database'
import { deriveLegacyVaultId, logger } from '@baishou/shared'
import { normalizeStoragePath } from './android-external-fs'

/** 删除工作空间前清理其在全局 Shadow DB 中的索引 */
export async function deleteVaultWithShadowCleanup(
  vaultName: string,
  deps: {
    vaultService: VaultService
    /** Agent DB SQL 执行器；传入时先清派生数据再删目录 */
    agentDb?: import('@baishou/shared').ISqlExecutor | null
    pathService?: { getRootDirectory(): Promise<string> } | null
    fileSystem?: Pick<IFileSystem, 'exists'> | null
  }
): Promise<void> {
  await deps.vaultService.initRegistry()
  const vaultId =
    deps.vaultService.getAllVaults().find((v) => v.name === vaultName)?.id ??
    deriveLegacyVaultId(vaultName)
  if (deps.agentDb) {
    const { purgeLegacyKnowledgeVaultRows, purgeVaultDerivedData } =
      await import('@baishou/database')
    const counts = await purgeVaultDerivedData(deps.agentDb, vaultId)
    await purgeLegacyKnowledgeVaultRows(deps.agentDb, vaultId)
    logger.info('[VaultRuntime] purged agent.db derived data', { vaultName, vaultId, ...counts })
  }
  try {
    const { KNOWLEDGE_DB_FILENAME, purgeLegacyKnowledgeVaultRows } =
      await import('@baishou/database/expo')
    const resolvedPathService =
      deps.pathService ??
      (await import('./mobile-agent-db-runtime-ref')).agentDbRuntimeRef.current?.pathService ??
      null
    if (resolvedPathService) {
      const resolvedFs =
        deps.fileSystem ?? (await import('./create-mobile-file-system')).createMobileFileSystem()
      const rootDir = normalizeStoragePath(await resolvedPathService.getRootDirectory())
      const knowledgeDbPath = `${rootDir}/${KNOWLEDGE_DB_FILENAME}`
      if (await resolvedFs.exists(knowledgeDbPath)) {
        const SQLite = await import('expo-sqlite')
        const db = await SQLite.openDatabaseAsync(
          KNOWLEDGE_DB_FILENAME,
          { useNewConnection: true },
          rootDir
        )
        try {
          await purgeLegacyKnowledgeVaultRows(db, vaultId)
          logger.info('[VaultRuntime] purged legacy knowledge.db rows', { vaultName, vaultId })
        } finally {
          await db.closeAsync().catch(() => undefined)
        }
      }
    }
  } catch (e) {
    logger.warn('[VaultRuntime] purge legacy knowledge.db rows failed:', e as Error)
  }
  if (shadowConnectionManager.isConnected()) {
    const shadowRepo = new ShadowIndexRepository(shadowConnectionManager.getDb(), vaultId)
    await shadowRepo.deleteAllForVault(vaultId)
  }
  await deps.vaultService.deleteVault(vaultName)
}

/** 全量归档恢复前清空 Shadow 索引，避免旧索引与全新磁盘内容不一致 */
export async function clearAllVaultShadowIndexes(_vaultService?: VaultService): Promise<void> {
  if (!shadowConnectionManager.isConnected()) return
  const db = shadowConnectionManager.getDb()
  const shadowRepo = new ShadowIndexRepository(db, '__all__')
  await shadowRepo.deleteAllRecords()
  logger.info('[VaultRuntime] Cleared shadow index for all vaults before archive restore resync')
}
