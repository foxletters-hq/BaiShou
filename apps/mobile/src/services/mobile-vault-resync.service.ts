import { logger } from '@baishou/shared'
import {
  mobileDataBootstrapper,
  type MobileBootstrapperDeps,
  type MobileBootstrapperRunOptions
} from './mobile-bootstrapper.service'

type ScheduledResyncRequest = {
  deps: MobileBootstrapperDeps
  reason: string
  onComplete?: () => void
  options?: Omit<MobileBootstrapperRunOptions, 'force'>
}

let backgroundResyncInFlight: Promise<void> | null = null
let pendingResyncRequest: ScheduledResyncRequest | null = null
const resyncStateListeners = new Set<(inFlight: boolean) => void>()

function emitResyncInFlight(): void {
  const active = isVaultEcosystemResyncInFlight()
  for (const listener of resyncStateListeners) {
    try {
      listener(active)
    } catch {
      /* ignore */
    }
  }
}

export function isVaultEcosystemResyncInFlight(): boolean {
  return backgroundResyncInFlight !== null || pendingResyncRequest !== null
}

export function subscribeVaultEcosystemResync(listener: (inFlight: boolean) => void): () => void {
  resyncStateListeners.add(listener)
  listener(isVaultEcosystemResyncInFlight())
  return () => {
    resyncStateListeners.delete(listener)
  }
}

export async function waitForVaultEcosystemResync(): Promise<void> {
  while (backgroundResyncInFlight) {
    await backgroundResyncInFlight
  }
}

function launchResyncLoop(initial: ScheduledResyncRequest): Promise<void> {
  const loop = (async () => {
    let current: ScheduledResyncRequest | null = initial
    while (current) {
      const { deps, reason, onComplete, options } = current
      logger.info(`[MobileVaultResync] Scheduling background resync: ${reason}`)
      mobileDataBootstrapper.registerDeps(deps)
      try {
        await mobileDataBootstrapper.runWhenVaultReady(deps, {
          ...options,
          force: true
        })
      } catch (e) {
        logger.error(`[MobileVaultResync] Background resync failed (${reason}):`, e as Error)
      } finally {
        try {
          onComplete?.()
        } catch (e) {
          logger.warn(`[MobileVaultResync] onComplete failed (${reason}):`, e as Error)
        }
      }

      if (pendingResyncRequest) {
        current = pendingResyncRequest
        pendingResyncRequest = null
      } else {
        current = null
      }
    }
  })()

  backgroundResyncInFlight = loop
  emitResyncInFlight()

  void loop.finally(() => {
    if (backgroundResyncInFlight === loop) {
      backgroundResyncInFlight = null
    }
    if (pendingResyncRequest) {
      const next = pendingResyncRequest
      pendingResyncRequest = null
      void launchResyncLoop(next)
      return
    }
    emitResyncInFlight()
  })

  return loop
}

/**
 * 后台全量 resync（对齐 Desktop scheduleVaultEcosystemResync）。
 * 若上一轮扫描尚未结束就收到新请求（例如切换到了新小窝），保留最新请求并在当前轮结束后立刻衔接执行，
 * 杜绝复用到旧小窝任务并丢失新小窝的 onComplete / watcher 重启。
 */
export function scheduleVaultEcosystemResync(
  deps: MobileBootstrapperDeps,
  reason: string,
  onComplete?: () => void,
  options?: Omit<MobileBootstrapperRunOptions, 'force'>
): Promise<void> {
  const request: ScheduledResyncRequest = { deps, reason, onComplete, options }
  if (backgroundResyncInFlight) {
    logger.info(`[MobileVaultResync] Queueing latest resync behind in-flight run (${reason})`)
    pendingResyncRequest = request
    emitResyncInFlight()
    return waitForVaultEcosystemResync()
  }

  return launchResyncLoop(request)
}
