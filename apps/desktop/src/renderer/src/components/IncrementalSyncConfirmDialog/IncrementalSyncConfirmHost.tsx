import React from 'react'
import { useSyncStore } from '@baishou/store'
import { IncrementalSyncConfirmDialog } from './IncrementalSyncConfirmDialog'
import { useIncrementalSyncPlanConfirmActions } from '../../hooks/useOrchestratedSync'

export const IncrementalSyncConfirmHost: React.FC = () => {
  const planDialogOpen = useSyncStore((s) => s.planDialogOpen)
  const planPreview = useSyncStore((s) => s.planPreview)
  const planConfirmEligibleAt = useSyncStore((s) => s.planConfirmEligibleAt)
  const planNotice = useSyncStore((s) => s.planNotice)
  const { isConfirmingPlan, confirmSyncPlan, cancelSyncPlan } =
    useIncrementalSyncPlanConfirmActions()

  return (
    <IncrementalSyncConfirmDialog
      open={planDialogOpen}
      preview={planPreview}
      confirmEligibleAtMs={planConfirmEligibleAt}
      isConfirming={isConfirmingPlan}
      notice={planNotice}
      onConfirm={(choice) => void confirmSyncPlan(choice)}
      onCancel={cancelSyncPlan}
    />
  )
}
