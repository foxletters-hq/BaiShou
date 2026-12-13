import { create } from 'zustand'
import {
  advanceMonotonicSyncPercent,
  type IncrementalSyncPlanPreview,
  type SyncProgressEvent
} from '@baishou/shared'

export type SyncStatus = 'idle' | 'connecting' | 'planning' | 'syncing' | 'success' | 'error'

export interface SyncState {
  status: SyncStatus
  message: string
  syncResult: any | null
  progress: SyncProgressEvent | null
  progressPercent: number | null
  planPreview: IncrementalSyncPlanPreview | null
  planDialogOpen: boolean
  planConfirmEligibleAt: number | null
  planNotice: string | null

  setStatus: (status: SyncStatus) => void
  setMessage: (message: string) => void
  setSyncResult: (result: any | null) => void
  setProgress: (progress: SyncProgressEvent | null) => void
  setPlanPreview: (preview: IncrementalSyncPlanPreview | null) => void
  setPlanDialogOpen: (open: boolean) => void
  setPlanConfirmEligibleAt: (eligibleAt: number | null) => void
  setPlanNotice: (notice: string | null) => void
  showPlanConfirmDialog: (preview: IncrementalSyncPlanPreview, eligibleAt: number) => void
  clearPlanPreview: () => void
  reset: () => void
}

export const useSyncStore = create<SyncState>((set) => ({
  status: 'idle',
  message: '',
  syncResult: null,
  progress: null,
  progressPercent: null,
  planPreview: null,
  planDialogOpen: false,
  planConfirmEligibleAt: null,
  planNotice: null,

  setStatus: (status) =>
    set({
      status,
      ...(status !== 'syncing' && status !== 'planning'
        ? { progress: null, progressPercent: null }
        : {})
    }),
  setMessage: (message) => set({ message }),
  setSyncResult: (syncResult) => set({ syncResult }),
  setProgress: (progress) =>
    set((state) => ({
      progress,
      progressPercent: advanceMonotonicSyncPercent(state.progressPercent, progress)
    })),
  setPlanPreview: (planPreview) => set({ planPreview }),
  setPlanDialogOpen: (planDialogOpen) => set({ planDialogOpen }),
  setPlanConfirmEligibleAt: (planConfirmEligibleAt) => set({ planConfirmEligibleAt }),
  setPlanNotice: (planNotice) => set({ planNotice }),
  showPlanConfirmDialog: (planPreview, planConfirmEligibleAt) =>
    set({ planPreview, planDialogOpen: true, planConfirmEligibleAt, planNotice: null }),
  clearPlanPreview: () =>
    set({
      planPreview: null,
      planDialogOpen: false,
      planConfirmEligibleAt: null,
      planNotice: null
    }),
  reset: () =>
    set({
      status: 'idle',
      message: '',
      syncResult: null,
      progress: null,
      progressPercent: null,
      planPreview: null,
      planDialogOpen: false,
      planConfirmEligibleAt: null,
      planNotice: null
    })
}))
