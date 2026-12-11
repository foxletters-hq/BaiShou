import type { BaiShouCloudPlanId, BaiShouCloudPlanTier } from '@baishou/shared'

export interface MobileCloudCelebrationItem {
  id: string
  planId: BaiShouCloudPlanId
  planName: string
  tier: BaiShouCloudPlanTier
  expiresAt: string | null
  readonlyDeadline?: string | null
  isRenewal: boolean
  source: 'payment' | 'redeem'
}

type CelebrationListener = () => void

const celebrationListeners = new Set<CelebrationListener>()
let celebrationQueue: MobileCloudCelebrationItem[] = []
let activeCelebration: MobileCloudCelebrationItem | null = null
let localCelebrationVisible = false
let globalHostMountCount = 0

function notifyCelebrationListeners(): void {
  for (const listener of celebrationListeners) {
    try {
      listener()
    } catch {
      // ignore listener errors
    }
  }
}

function promoteNextCelebrationIfIdle(): void {
  if (activeCelebration || localCelebrationVisible || celebrationQueue.length === 0) {
    return
  }
  activeCelebration = celebrationQueue.shift() ?? null
  notifyCelebrationListeners()
}

export function enqueueMobileCloudCelebration(item: MobileCloudCelebrationItem): void {
  if (
    activeCelebration?.id === item.id ||
    celebrationQueue.some((queued) => queued.id === item.id)
  ) {
    return
  }
  celebrationQueue.push(item)
  promoteNextCelebrationIfIdle()
}

export function getActiveMobileCloudCelebration(): MobileCloudCelebrationItem | null {
  return localCelebrationVisible ? null : activeCelebration
}

export function dismissActiveMobileCloudCelebration(): void {
  if (!activeCelebration) return
  activeCelebration = null
  notifyCelebrationListeners()
  promoteNextCelebrationIfIdle()
}

export function setMobileCloudLocalCelebrationVisible(visible: boolean): void {
  if (localCelebrationVisible === visible) return
  localCelebrationVisible = visible
  notifyCelebrationListeners()
  if (!visible) {
    promoteNextCelebrationIfIdle()
  }
}

export function subscribeMobileCloudCelebration(listener: CelebrationListener): () => void {
  celebrationListeners.add(listener)
  return () => {
    celebrationListeners.delete(listener)
  }
}

export function markGlobalMobileCelebrationHostMounted(): () => void {
  globalHostMountCount += 1
  return () => {
    globalHostMountCount = Math.max(0, globalHostMountCount - 1)
  }
}

export function isGlobalMobileCelebrationHostMounted(): boolean {
  return globalHostMountCount > 0
}

export function resetMobileCloudCelebrationStoreForTesting(): void {
  celebrationQueue = []
  activeCelebration = null
  localCelebrationVisible = false
  globalHostMountCount = 0
}
