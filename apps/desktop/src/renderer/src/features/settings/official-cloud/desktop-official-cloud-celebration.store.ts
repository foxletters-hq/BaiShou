import {
  DEFAULT_BAISHOU_CLOUD_API_URL,
  type BaiShouCloudAccountOverviewDto,
  type S3SyncConfig
} from '@baishou/shared'
import type { CelebrationPayload } from './OfficialCloudCelebrationModal'
import { buildOfficialCloudSyncConfigPayload } from './official-cloud-format.util'

export interface DesktopCloudCelebrationItem {
  id: string
  payload: CelebrationPayload
  isKeyUnlocked: boolean
  source: 'payment' | 'redeem'
}

type CelebrationListener = () => void

const celebrationListeners = new Set<CelebrationListener>()

let celebrationQueue: DesktopCloudCelebrationItem[] = []
let activeCelebration: DesktopCloudCelebrationItem | null = null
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

export function enqueueDesktopCloudCelebration(item: DesktopCloudCelebrationItem): void {
  if (
    activeCelebration?.id === item.id ||
    celebrationQueue.some((queued) => queued.id === item.id)
  ) {
    return
  }
  celebrationQueue.push(item)
  promoteNextCelebrationIfIdle()
}

export function getActiveDesktopCloudCelebration(): DesktopCloudCelebrationItem | null {
  return localCelebrationVisible ? null : activeCelebration
}

export function dismissActiveDesktopCloudCelebration(): void {
  if (!activeCelebration) return
  activeCelebration = null
  notifyCelebrationListeners()
  promoteNextCelebrationIfIdle()
}

export function setDesktopCloudLocalCelebrationVisible(visible: boolean): void {
  if (localCelebrationVisible === visible) return
  localCelebrationVisible = visible
  notifyCelebrationListeners()
  if (!visible) {
    promoteNextCelebrationIfIdle()
  }
}

export function subscribeDesktopCloudCelebration(listener: CelebrationListener): () => void {
  celebrationListeners.add(listener)
  return () => {
    celebrationListeners.delete(listener)
  }
}

export function markGlobalDesktopCelebrationHostMounted(): () => void {
  globalHostMountCount += 1
  return () => {
    globalHostMountCount = Math.max(0, globalHostMountCount - 1)
  }
}

export function isGlobalDesktopCelebrationHostMounted(): boolean {
  return globalHostMountCount > 0
}

export async function tryAutoEnableDesktopSyncAfterPaid(
  overview: BaiShouCloudAccountOverviewDto | null,
  unlocked: boolean
): Promise<void> {
  try {
    const cloudApi = window.api?.baishouCloud
    const syncApi = window.api?.incrementalSync
    if (!cloudApi?.getSessionState || !syncApi?.getConfig || !syncApi?.updateConfig) return

    const session = await cloudApi.getSessionState()
    if (!session?.loggedIn) return
    const unlockedNow = Boolean(unlocked || session.unlocked)
    const activeSubNow = (overview?.subscription?.status ?? session.subscriptionStatus) === 'active'
    if (!activeSubNow || !unlockedNow || session.userExplicitlyDisabledSync) return

    const cfg = (await syncApi.getConfig()) as S3SyncConfig | null
    const selfHostedActivelyOn = Boolean(
      cfg?.enabled && (cfg.target === 's3' || cfg.target === 'webdav')
    )
    if (selfHostedActivelyOn || (cfg?.target === 'baishou-cloud' && cfg?.enabled)) {
      return
    }

    const autoPayload = buildOfficialCloudSyncConfigPayload(
      cfg,
      true,
      session.apiBaseUrl || DEFAULT_BAISHOU_CLOUD_API_URL
    )
    await syncApi.updateConfig(autoPayload)
  } catch {
    // ignore auto-enable non-critical errors
  }
}

export function resetDesktopCloudCelebrationStoreForTesting(): void {
  celebrationQueue = []
  activeCelebration = null
  localCelebrationVisible = false
  globalHostMountCount = 0
}
