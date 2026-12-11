import { useEffect, useState } from 'react'
import {
  peekChatBackgroundDisplayCache,
  resolveChatBackgroundForMobileUi
} from '../lib/chat-background-display.util'
import { useBaishou } from '../providers/BaishouProvider'

interface ResolvedWallpaperSlot {
  cacheKey: string
  displayUri: string | null
}

/**
 * Resolves a persisted `chatBackgroundPath` into a displayable React Native Image URI,
 * returning synchronous cache hits immediately when available.
 */
export function useResolvedChatBackground(backgroundPath?: string | null): string | null {
  const { services, dbReady, vaultRevision } = useBaishou()
  const attachmentManager = services?.attachmentManager ?? null
  const normalizedPath = backgroundPath?.trim() || null
  const targetCacheKey = normalizedPath ? `${vaultRevision}:${normalizedPath}` : ''
  const instantCachedUri = normalizedPath ? peekChatBackgroundDisplayCache(normalizedPath) : null

  const [resolvedSlot, setResolvedSlot] = useState<ResolvedWallpaperSlot>(() => ({
    cacheKey: targetCacheKey,
    displayUri: instantCachedUri ?? null
  }))

  useEffect(() => {
    if (!normalizedPath || !dbReady || !attachmentManager) {
      return
    }
    if (peekChatBackgroundDisplayCache(normalizedPath)) {
      return
    }

    let disposed = false
    void resolveChatBackgroundForMobileUi(normalizedPath, attachmentManager).then((uri) => {
      if (!disposed) {
        setResolvedSlot({ cacheKey: targetCacheKey, displayUri: uri })
      }
    })

    return () => {
      disposed = true
    }
  }, [attachmentManager, dbReady, normalizedPath, targetCacheKey])

  if (!normalizedPath) {
    return null
  }
  if (instantCachedUri) {
    return instantCachedUri
  }
  return resolvedSlot.cacheKey === targetCacheKey ? resolvedSlot.displayUri : null
}
