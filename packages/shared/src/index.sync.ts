// 公共 API 分组：增量同步计划、清单与冲突保护相关

export * from './types/sync.ipc'
export * from './types/version-control.types'
export * from './types/deepseek-import.types'
export {
  extractCloudUserIdFromStorageId,
  getIncrementalSyncStorageId,
  getLegacyUserlessBaiShouCloudStorageId,
  isCompatibleIncrementalSyncStorageId
} from './utils/incremental-sync-storage.util'
export {
  INCREMENTAL_SYNC_CHUNK_SIZE,
  INCREMENTAL_SYNC_SCOPE_I18N_KEYS,
  FULL_BACKUP_SCOPE_I18N_KEYS,
  SYNC_DIVERGENCE_THRESHOLD_OPTIONS,
  SYNC_MANIFEST_FILENAME,
  SYNC_REMOTE_SNAPSHOT_FILENAME,
  SYNC_REMOTE_VAULTS_FILENAME,
  SYNC_MANIFEST_VERSION,
  SYNC_MANIFEST_CAPABILITIES,
  SYNC_CONFIG_FILENAME,
  DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH,
  SYNC_DEVICE_ID_FILENAME
} from './constants/incremental-sync.constants'
export {
  SyncDivergenceExceededError,
  SyncDivergenceConfirmationRequiredError,
  isSyncDivergenceConfirmationRequiredError,
  assertBidirectionalSyncDivergenceAllowed,
  computeManifestDivergencePercent,
  getEffectiveMaxDivergencePercent,
  isSyncDivergenceAllowed,
  shouldSkipSyncDivergenceCheck,
  type AssertBidirectionalSyncDivergenceOptions
} from './sync/sync-divergence'
export { runIncrementalSyncWithDivergenceConfirmation } from './sync/sync-divergence-run.util'
export {
  SyncDeletePropagationBlockedError,
  SyncDeletePropagationChoiceRequiredError,
  assertBidirectionalDeletePropagationAllowed,
  inspectDeletePropagationBlock,
  omitBlockedDeletePropagationDecisions,
  resolveSyncMergeDecisions,
  SYNC_DELETE_GUARD_MIN_REMOTE_FILES,
  SYNC_DELETE_GUARD_MAX_REMOTE_DELETE_RATIO,
  SYNC_DELETE_GUARD_MAX_DELETE_RATIO,
  SYNC_LOCAL_DATA_LOSS_RATIO,
  SYNC_LOCAL_VS_ANCESTOR_MIN_RATIO,
  type SyncDeletePropagationDirection,
  type SyncDeletePropagationBlockReason,
  type SyncDeletePropagationGuardOptions
} from './sync/sync-delete-guard'
export {
  requiresExplicitDeletePropagationChoice,
  getDeletePropagationChoiceTitleKey,
  getDeletePropagationChoiceDescKey,
  type SyncDeletePropagationChoice
} from './sync/sync-delete-propagation-choice.util'
export {
  SYNC_CONFIRM_DELAY_MS,
  SYNC_CONFIRM_DELAY_SECONDS,
  SyncConfirmNotReadyError,
  computeSyncConfirmSecondsLeft,
  computeSyncConfirmSecondsLeftUntil,
  isSyncConfirmEligible,
  isSyncConfirmReady,
  getSyncConfirmEligibleAt,
  assertSyncConfirmReady,
  assertSyncConfirmAllowed,
  canExecuteIncrementalSyncPlan,
  resolvePlanConfirmEligibleAt
} from './sync/sync-confirm-countdown.util'
export {
  collectIncrementalSyncPlanReconfirmDiff,
  formatIncrementalSyncPlanReconfirmNotice,
  hasIncrementalSyncPlanMaterialChange,
  hasIncrementalSyncPlanReconfirmWorthyChange,
  type IncrementalSyncPlanReconfirmDiff
} from './sync/incremental-sync-plan-compare.util'
export {
  INCREMENTAL_SYNC_PLAN_REUSE_TTL_MS,
  buildIncrementalSyncPlanReuseBaseline,
  buildSyncManifestRemovedFingerprint,
  buildSyncTreeFingerprint,
  evaluateIncrementalSyncPlanDrift,
  hasLocalSyncTreeDrift,
  hasRemoteManifestDrift,
  readVaultRegistryFingerprint,
  shouldReplanIncrementalSyncOnConfirm,
  summarizeScannedSyncFiles,
  summarizeSyncManifestFiles,
  type IncrementalSyncPlanReuseBaseline,
  type IncrementalSyncPlanReuseOptions,
  type LocalSyncTreeSummary,
  type SyncTreeEntrySummary
} from './sync/incremental-sync-plan-reuse.util'
export { buildIncrementalSyncPlanMergeResult } from './sync/incremental-sync-plan-decisions.util'
export {
  resolveIncrementalSyncConfirmReplan,
  shouldRequireIncrementalSyncReconfirmAfterReplan,
  type IncrementalSyncConfirmReplanInput,
  type IncrementalSyncConfirmReplanResult
} from './sync/incremental-sync-confirm-replan.util'
export {
  isIncrementalSyncLocalFileMissingError,
  isIncrementalSyncRemoteFileNotFoundError
} from './sync/sync-download-errors.util'
export {
  INCREMENTAL_SYNC_PROGRESS_THROTTLE_MS,
  advanceMonotonicSyncPercent,
  createThrottledSyncProgressPublisher,
  mapSyncPhaseProgressToPercent,
  type SyncProgressPercentInput
} from './sync/sync-progress-monotonic.util'
export { SYNC_MANIFEST_REMOVED_MAX_ENTRIES } from './constants/incremental-sync.constants'
export {
  applySyncDecisionRemovedSideEffects,
  clearSyncManifestRemoved,
  createEmptySyncManifest,
  finalizeIncrementalSyncManifest,
  getSyncManifestRemovedEntry,
  getSyncManifestRemovedMap,
  isRemoteRemovalRecorded,
  normalizeSyncManifest,
  pruneSyncManifestRemoved,
  reconcileSyncManifestRemovedWithRemoteFiles,
  recordSyncManifestRemoved,
  SYNC_TOMBSTONE_CLOCK_SKEW_MS
} from './sync/sync-manifest-removed.util'
export {
  countUnverifiedAncestorEntries,
  reconcileAncestorWithRemoteTruth
} from './sync/reconcile-ancestor-with-remote.util'
export { upsertManifestPathEntries } from './sync/sync-manifest-path-entries.util'
export {
  INCREMENTAL_SYNC_CHECKPOINT_COMMIT_STEPS,
  type IncrementalSyncCheckpointCommitStep
} from './sync/incremental-sync-checkpoint-commit.util'
export {
  classifyIncrementalSyncPaths,
  isDiaryHistoryEligiblePath
} from './sync/incremental-sync-path-classify.util'
export {
  isIncrementalSyncAssetPath,
  isIncrementalSyncAssetTransferDecision,
  partitionSyncDecisionsByDependencyPhase,
  sortSyncDecisionsBySizeAsc,
  type PartitionedSyncDecisions
} from './sync/incremental-sync-order.util'
export {
  BAISHOU_CLOUD_SYNC_FILES_PAGE_LIMIT,
  MAX_CONSECUTIVE_REVISION_CONFLICT_FOLLOW_UPS,
  applyBaiShouCloudChangesToManifest,
  fetchAllBaiShouCloudChangedFiles,
  hasUsableBaiShouCloudBaseline,
  inspectBaiShouCloudBaselineUsability,
  isBaiShouCloudSubscriptionError,
  isSyncRevisionConflictError,
  isSyncRevisionConflictRemoteAbsentError,
  resolveContiguousBaiShouCloudHeadRevision,
  resolveEffectiveBaiShouCloudSubscriptionStatus,
  resolvePostConflictSnapshotHeadRevision,
  shouldAdvanceNoOpRemoteHeadRevision,
  shouldScheduleRevisionConflictFollowUp,
  type BaiShouCloudBaselineUsabilityReason,
  type BaiShouCloudBaselineUsabilityResult,
  type InspectBaiShouCloudBaselineOptions,
  type BaiShouCloudSyncHeadDto,
  type BaiShouCloudSyncFileItemDto,
  type BaiShouCloudSyncFileListResponseDto,
  type BaiShouCloudFileVersionItemDto,
  type BaiShouCloudPruneVersionsResultDto,
  type BaiShouCloudUpdateHistorySettingsResultDto
} from './sync/baishou-cloud-sync.util'
export type { RemovedManifestEntry } from './types/version-control.types'
export {
  evaluateSessionVaultAccess,
  resolveSessionVaultCandidateIds,
  sessionBelongsToActiveVault,
  sessionBelongsToActiveVaultId,
  resolveSessionFlushTargetVault,
  type ResolveSessionVaultCandidateIdsInput,
  type SessionVaultAccessEvaluation,
  type VaultScopeIdentity
} from './utils/session-vault.util'
export * from './utils/version-control-path.util'
export * from './utils/git-commit-message.util'
export {
  threeWayMerge,
  type MergeDecision,
  type ThreeWayMergeOptions
} from './sync/three-way-merge'
export {
  VAULT_REGISTRY_FILENAME,
  sanitizeVaultRegistryDirName,
  parseVaultRegistryEntries,
  extractVaultDirNamesFromRegistryRaw,
  mergeVaultRegistryEntries,
  mergeVaultRegistryJsonText,
  type VaultRegistryFileEntry
} from './sync/vault-registry-merge.util'
export type {
  IncrementalSyncPlanPreview,
  IncrementalSyncPlanItem,
  IncrementalSyncVaultSummary,
  IncrementalSyncBoundaryIssues,
  IncrementalSyncPlanAction
} from './types/incremental-sync-plan.types'
export {
  buildIncrementalSyncPlanPreview,
  buildIncrementalSyncBoundaryIssues,
  buildIncrementalSyncBoundaryHints,
  resolveIncrementalSyncVaultScope,
  resolveIncrementalSyncTransferBytes,
  formatIncrementalSyncPlanBytes,
  collectManifestVaultScopes,
  isRegistryVaultOnDisk,
  isLegacyRemoteManifest,
  INCREMENTAL_SYNC_GLOBAL_SCOPE
} from './sync/incremental-sync-plan.util'
export {
  ROOT_VAULT_SKIP_DIR_NAMES,
  DEFAULT_PLACEHOLDER_VAULT_NAME,
  extractDownloadedRemoteVaultStats,
  extractDownloadedRemoteVaultNames,
  hasDownloadedBusinessFilesForVault,
  selectAutoSwitchVaultAfterIncrementalSync,
  type DownloadedRemoteVaultStat,
  type SelectAutoSwitchVaultParams
} from './sync/incremental-sync-vault-adopt.util'
export {
  DEFAULT_SYNC_TRAFFIC_PROMPT_ENABLED,
  DEFAULT_SYNC_TRAFFIC_THRESHOLD_MB,
  DEFAULT_SYNC_TRAFFIC_THRESHOLD_BYTES,
  SYNC_TRAFFIC_MB_PER_GB,
  SYNC_TRAFFIC_BYTES_PER_MB,
  SYNC_TRAFFIC_MIN_THRESHOLD_MB,
  SYNC_TRAFFIC_MAX_THRESHOLD_MB,
  SYNC_TRAFFIC_MAX_THRESHOLD_GB,
  isSyncTrafficThresholdUnit,
  normalizeSyncTrafficThresholdMb,
  convertSyncTrafficThresholdToMb,
  sanitizeSyncTrafficThresholdInputText,
  parseSyncTrafficThresholdInput,
  resolveSyncTrafficDisplayValue,
  switchSyncTrafficThresholdUnit,
  shouldWarnCellularSyncTraffic,
  syncTrafficThresholdMbToBytes
} from './sync/sync-traffic-guard.util'
export type { SyncTrafficThresholdUnit } from './sync/sync-traffic-guard.util'
export type {
  IncrementalSyncBoundaryHint,
  IncrementalSyncBoundaryHintKey
} from './sync/incremental-sync-plan.util'
export {
  migrateSyncManifestVaultPrefix,
  rewriteSyncManifestVaultPath,
  isSyncManifestPathUnderVault,
  sumVaultFileBytes,
  countVaultRemovedEntries
} from './sync/migrate-sync-manifest-vault-prefix.util'
export type { MigrateSyncManifestVaultPrefixResult } from './sync/migrate-sync-manifest-vault-prefix.util'
export {
  detectVaultRenameCandidates,
  collectVaultRenameProtectedPaths,
  applyVaultRenamePassManifests,
  simulateVaultRenamePass,
  executeVaultRenamePass,
  rollbackCompletedVaultRenames,
  parseVaultIdToNameMap,
  parseLastRemoteVaultsSnapshot,
  serializeLastRemoteVaultsSnapshot,
  createEmptyLastRemoteVaultsSnapshot,
  listSyncManifestVaultFilePaths
} from './sync/sync-vault-rename-pass.util'
export type {
  LastRemoteVaultsSnapshot,
  VaultRenameCandidate,
  VaultRenamePassResult,
  VaultRenamePassSuccess,
  VaultRenamePassFailure,
  VaultRenameCloudClient,
  CompletedVaultRename
} from './sync/sync-vault-rename-pass.util'
export {
  SYNC_VIRTUAL_PATH_MAX_LENGTH,
  assertSafeSyncRelPath,
  isValidSyncVirtualRelPath,
  UnsafeSyncRelPathError
} from './sync/sync-rel-path.util'
export {
  prepareVaultRenamePassForPlan,
  prepareVaultRenamePassForSync
} from './sync/prepare-vault-rename-pass.util'
export type { PreparedVaultRenamePass } from './sync/prepare-vault-rename-pass.util'
export * from './sync/baishou-cloud-account.types'
export * from './sync/baishou-cloud-addon-grace.util'
export {
  bytesToHex,
  bytesToBase64,
  base64ToBytes,
  sha256HexCrossPlatform,
  sha256HexAsyncCrossPlatform,
  randomBytesCrossPlatform,
  pbkdf2Sha256Pure,
  pbkdf2Sha256CrossPlatform,
  aes256GcmEncryptPure,
  aes256GcmDecryptPure,
  aes256GcmEncryptCrossPlatform,
  aes256GcmDecryptCrossPlatform,
  registerCrossPlatformCryptoProvider,
  type CrossPlatformCryptoProvider
} from './sync/baishou-cloud-aes-gcm.util'
export * from './sync/baishou-cloud-e2ee'
export * from './sync/baishou-cloud-e2ee.util'
export * from './sync/baishou-cloud-account-workspace.util'
export * from './sync/baishou-cloud-head-version.util'
export * from './sync/baishou-cloud-qr-svg.util'
export * from './sync/baishou-cloud-qr-png.util'
export * from './sync/baishou-cloud-legal.constants'
export * from './sync/baishou-cloud-jwt.util'
export * from './sync/baishou-cloud-api.client'
export {
  createBaiShouCloudRequestId,
  createBillingIdempotencyKey,
  redactBaiShouDiagnosticText
} from './sync/baishou-cloud-trace.util'
export {
  BAISHOU_CLOUD_ERROR_DESCRIPTORS,
  extractBaiShouCloudErrorCode,
  resolveBaiShouCloudDownloadTrafficError,
  resolveBaiShouCloudKnownErrorMessage,
  formatBaiShouCloudOperationError,
  formatSyncSizeMb,
  formatSyncOversizedFileEntry,
  formatSyncOversizedFilesSummary,
  isFileTooLargeForPlanError,
  attachFileTooLargeForPlanMetadata,
  extractOversizedFileItem,
  extractOversizedFilesSummaryFromError,
  resolveBaiShouCloudOversizedFilesError,
  SyncOversizedFilesError,
  type BaiShouCloudErrorDescriptor,
  type ResolveDownloadTrafficErrorOptions,
  type SyncOversizedFileItem,
  type FileTooLargeForPlanErrorShape
} from './sync/baishou-cloud-error.util'
export * from './sync/baishou-cloud-version-prune.util'
export {
  buildHistoryMonthCalendarCells,
  buildVaultDiaryHistoryIndex,
  collectAvailableHistoryMonths,
  isRecoverableCloudDiarySyncFile,
  parseCloudDiaryRelPath,
  sanitizeDiaryHistoryVaultSegment,
  type LocalDiaryHistoryScanItem,
  type LocalVaultDescriptorLike,
  type MonthCalendarCell,
  type ParsedCloudDiaryRelPath,
  type VaultDiaryHistoryEntry,
  type VaultDiaryHistoryGroup
} from './sync/baishou-cloud-diary-history-index.util'
export {
  SILENT_AUTO_SYNC_MAX_DELETE_ITEMS,
  INTERRUPTED_SYNC_SESSION_WARNING_KEY,
  isSeamlessAutoSyncAllowedForTarget,
  isAutoLosslessMergeConflictPath,
  collectOverwriteConflictPaths,
  categorizeOverwriteConflictPaths,
  collectPlanOverwriteConflictPaths,
  categorizePlanOverwriteConflicts,
  isPlanSafeForSilentAutoSync,
  resolveSyncPlanPolicyHint,
  formatSyncCompletionDialogContent,
  formatSilentSyncConflictToast,
  type CategorizedOverwriteConflicts,
  type SeamlessAutoSyncTarget,
  type SyncSummaryTranslateFn,
  type SyncCompletionDialogInput,
  type SyncCompletionDialogContent
} from './sync/official-cloud-sync-guard.util'
export {
  SSE_RECONNECT_INTERVAL_MS,
  SSE_MAX_CONNECT_ATTEMPTS,
  SSE_REMOTE_HEAD_DEBOUNCE_MS,
  MAX_CONSECUTIVE_REMOTE_HEAD_FOLLOW_UPS,
  MOBILE_SSE_XHR_ROTATE_MAX_BYTES,
  MOBILE_SSE_XHR_ROTATE_MAX_AGE_MS,
  computeSseReconnectDelayMs,
  evaluateSseConnectFailure,
  shouldTriggerPullForRemoteHead,
  resolvePendingRemoteHeadRevision,
  shouldScheduleRemoteHeadFollowUp,
  shouldRotateSseXhrBuffer,
  createCoalescedSseTrigger,
  createBaiShouCloudSseParser,
  type BaiShouCloudRealtimeConnectionStatus,
  type SseConnectFailureOutcome,
  type BaiShouCloudSseConnectedEvent,
  type BaiShouCloudSseHeadEvent,
  type BaiShouCloudSseMessage
} from './sync/baishou-cloud-sse.util'
