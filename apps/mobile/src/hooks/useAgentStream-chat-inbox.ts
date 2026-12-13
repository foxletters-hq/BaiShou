import { useCallback, useEffect, useRef, type MutableRefObject } from 'react'
import { getSharedSessionInbox, isAgentStreamSessionBusy } from '@baishou/ai'
import {
  acquireAgentStreamKeepAlive,
  releaseAgentStreamKeepAlive
} from '../services/mobile-agent-keep-alive.service'
import { appendDiagnosticBreadcrumb } from '../services/mobile-diagnostic-log.service'

export function useMobileSessionInboxDrain(params: {
  currentSessionId: string | null
  isStreaming: boolean
  userStoppedStreamRef: MutableRefObject<boolean>
  runSessionStreamTurn: (
    sessionId: string,
    text: string,
    userMessageId: string,
    overrides?: {
      providerId?: string
      modelId?: string
      searchMode?: boolean
      attachments?: unknown[]
    }
  ) => Promise<'ok' | 'stopped'>
}) {
  const { currentSessionId, isStreaming, userStoppedStreamRef, runSessionStreamTurn } = params

  const drainingSessionsRef = useRef<Set<string>>(new Set())
  const drainAgainSessionsRef = useRef<Set<string>>(new Set())
  const drainAfterSteerAbortRef = useRef<Set<string>>(new Set())
  const idleDrainWatchersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const drainMobileSessionInboxRef = useRef<(sessionId: string) => Promise<void>>(async () => {})

  const scheduleMobileDrainWhenIdle = useCallback(
    (sessionId: string) => {
      if (!sessionId) return
      const existingTimer = idleDrainWatchersRef.current.get(sessionId)
      if (existingTimer) {
        clearTimeout(existingTimer)
        idleDrainWatchersRef.current.delete(sessionId)
      }

      const deadline = Date.now() + 5000
      const step = () => {
        idleDrainWatchersRef.current.delete(sessionId)
        if (getSharedSessionInbox().listPending(sessionId).length === 0) return
        if (userStoppedStreamRef.current && !drainAfterSteerAbortRef.current.has(sessionId)) {
          appendDiagnosticBreadcrumb(`[SendTrace] drain.skipUserStopped session=${sessionId}`)
          return
        }
        if (!isAgentStreamSessionBusy(sessionId) && !drainingSessionsRef.current.has(sessionId)) {
          void drainMobileSessionInboxRef.current(sessionId)
          return
        }
        if (Date.now() < deadline) {
          idleDrainWatchersRef.current.set(sessionId, setTimeout(step, 25))
        } else {
          appendDiagnosticBreadcrumb(
            `[SendTrace] drain.waitTimeout session=${sessionId} claimBusy=${isAgentStreamSessionBusy(sessionId)} draining=${drainingSessionsRef.current.has(sessionId)}`
          )
        }
      }
      idleDrainWatchersRef.current.set(sessionId, setTimeout(step, 0))
    },
    [userStoppedStreamRef]
  )

  useEffect(() => {
    const watchers = idleDrainWatchersRef.current
    return () => {
      for (const timer of watchers.values()) clearTimeout(timer)
      watchers.clear()
    }
  }, [])

  const drainMobileSessionInbox = useCallback(
    async (sessionId: string) => {
      if (drainingSessionsRef.current.has(sessionId)) {
        drainAgainSessionsRef.current.add(sessionId)
        return
      }
      if (isAgentStreamSessionBusy(sessionId)) {
        drainAgainSessionsRef.current.add(sessionId)
        scheduleMobileDrainWhenIdle(sessionId)
        return
      }
      drainingSessionsRef.current.add(sessionId)
      // Hold an outer keep-alive lease across the entire session inbox drain so queued
      // messages in background stay under the same ForegroundService session on Android 12+.
      acquireAgentStreamKeepAlive(sessionId)

      let stoppedByUser = false
      try {
        for (;;) {
          if (userStoppedStreamRef.current && !drainAfterSteerAbortRef.current.has(sessionId)) {
            stoppedByUser = true
            break
          }
          if (isAgentStreamSessionBusy(sessionId)) {
            drainAgainSessionsRef.current.add(sessionId)
            break
          }
          const inbox = getSharedSessionInbox()
          const promoted = inbox.promoteNext(sessionId)
          if (!promoted) {
            if (
              !stoppedByUser &&
              !isAgentStreamSessionBusy(sessionId) &&
              (drainAgainSessionsRef.current.delete(sessionId) ||
                inbox.listPending(sessionId).length > 0)
            ) {
              continue
            }
            break
          }

          const payload = (promoted.payload ?? {}) as {
            providerId?: string
            modelId?: string
            searchMode?: boolean
            attachments?: unknown[]
          }

          const outcome = await runSessionStreamTurn(
            sessionId,
            promoted.text,
            promoted.userMessageId ?? '',
            payload
          )

          if (outcome === 'stopped') {
            stoppedByUser = true
            break
          }
        }
      } finally {
        drainingSessionsRef.current.delete(sessionId)
        const shouldDrainAgain =
          drainAgainSessionsRef.current.delete(sessionId) ||
          getSharedSessionInbox().listPending(sessionId).length > 0
        if (shouldDrainAgain && !stoppedByUser) {
          if (!isAgentStreamSessionBusy(sessionId)) {
            void drainMobileSessionInbox(sessionId)
          } else {
            scheduleMobileDrainWhenIdle(sessionId)
          }
        }
        releaseAgentStreamKeepAlive(sessionId)
      }
    },
    [runSessionStreamTurn, scheduleMobileDrainWhenIdle, userStoppedStreamRef]
  )
  drainMobileSessionInboxRef.current = drainMobileSessionInbox

  useEffect(() => {
    if (!currentSessionId || isStreaming) return
    if (userStoppedStreamRef.current && !drainAfterSteerAbortRef.current.has(currentSessionId)) {
      return
    }
    if (getSharedSessionInbox().listPending(currentSessionId).length === 0) return
    scheduleMobileDrainWhenIdle(currentSessionId)
  }, [currentSessionId, isStreaming, scheduleMobileDrainWhenIdle, userStoppedStreamRef])

  return {
    drainingSessionsRef,
    drainAgainSessionsRef,
    drainAfterSteerAbortRef,
    scheduleMobileDrainWhenIdle,
    drainMobileSessionInbox
  }
}
