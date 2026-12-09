import { createContext, useContext } from 'react'
import type { IncrementalSyncResult } from '../services/mobile-incremental-sync.service'
import type { MobileCloudSyncSummary } from '../services/mobile-baishou-cloud-session.store'
import type { MobileSyncErrorInfo } from './sync-error-state.types'
import type { MobileDiarySyncMode } from './mobile-sync-entry-visibility.util'

export type IncrementalSyncActionsValue = {
  isSyncing: boolean
  isAutoSyncing: boolean
  syncProgressPercent: number | null
  lastAutoSyncAt: string | null
  lastSyncSummary: MobileCloudSyncSummary | null
  lastSelfHostedSyncDurationMs: number | null
  lastSyncError: MobileSyncErrorInfo | null
  isPlanning: boolean
  isPlanDialogOpen: boolean
  isBusy: boolean
  isConfigured: boolean | null
  isEnabled: boolean | null
  diarySyncMode: MobileDiarySyncMode
  hasPendingSync: boolean
  justSynced: boolean
  isServerDisconnected: boolean
  refreshConfigured: () => Promise<void>
  runIncrementalSync: () => Promise<IncrementalSyncResult | undefined>
}

export const IncrementalSyncActionsContext = createContext<IncrementalSyncActionsValue>({
  isSyncing: false,
  isAutoSyncing: false,
  syncProgressPercent: null,
  lastAutoSyncAt: null,
  lastSyncSummary: null,
  lastSelfHostedSyncDurationMs: null,
  lastSyncError: null,
  isPlanning: false,
  isPlanDialogOpen: false,
  isBusy: false,
  isConfigured: null,
  isEnabled: null,
  diarySyncMode: null,
  hasPendingSync: false,
  justSynced: false,
  isServerDisconnected: false,
  refreshConfigured: async () => {},
  runIncrementalSync: async () => undefined
})

export const useIncrementalSync = () => useContext(IncrementalSyncActionsContext)
