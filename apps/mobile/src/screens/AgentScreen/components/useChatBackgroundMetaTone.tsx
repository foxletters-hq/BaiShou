import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { InputBar } from '@baishou/ui/native'
import {
  collectAgentGatePartDataForSurface,
  collectUnresolvedAgentGateRequestsForSurface,
  visibleAgentGateParts,
  type ReasoningEffortSetting
} from '@baishou/shared'
import { selectResolvedLiveForSession, useAgentGateInboxStore } from '@baishou/store'
import { listPendingMobileAgentGate } from '../../../services/mobile-agent-gate.service'
import {
  loadChatBackgroundLuminance,
  peekChatBackgroundLuminance,
  resolveChatBackgroundMetaTone
} from '../../../lib/chat-background-luminance.util'
import { INPUT_DOCK_HEIGHT } from '../agent-screen.constants'
import { MobileComposerQueueTopSlot } from './MobileComposerRuntimeQueueBar'
import type { AgentChatListProps } from './agent-chat-list.types'

const EMPTY_GATE_PARTS: ReturnType<typeof visibleAgentGateParts> = []

export function useAgentChatLiveGateParts(
  messages: AgentChatListProps['messages'],
  currentSessionId?: string | null
) {
  const resolvedLive = useAgentGateInboxStore((state) =>
    selectResolvedLiveForSession(state, currentSessionId, 'companion')
  )
  useEffect(() => {
    const liveIds = new Set(
      listPendingMobileAgentGate(currentSessionId ?? undefined).map((item) => item.id)
    )
    for (const msg of messages ?? []) {
      for (const request of collectUnresolvedAgentGateRequestsForSurface(msg.parts, 'companion')) {
        if (!liveIds.has(request.id)) continue
        useAgentGateInboxStore.getState().upsertAsked(request, { respectTombstone: true })
      }
    }
  }, [messages, currentSessionId])

  return useMemo(() => {
    const visible = visibleAgentGateParts(resolvedLive)
    if (visible.length === 0) return EMPTY_GATE_PARTS
    const persisted = new Set<string>()
    for (const msg of messages ?? []) {
      for (const data of collectAgentGatePartDataForSurface(msg.parts, 'companion')) {
        persisted.add(data.request.id)
      }
    }
    const filtered = visible.filter((item) => !persisted.has(item.request.id))
    return filtered.length === 0 ? EMPTY_GATE_PARTS : filtered
  }, [messages, resolvedLive])
}

export function useCombinedInputDockHeight(params: {
  inlineGateNode?: React.ReactNode
  hideComposerForGateInput?: boolean
  onInputDockHeightChange: (height: number) => void
}) {
  const { inlineGateNode, hideComposerForGateInput, onInputDockHeightChange } = params
  const dockHeightDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const currentDockHeightRef = useRef(INPUT_DOCK_HEIGHT)
  const gateSlotHeightRef = useRef(0)
  const baseComposerHeightRef = useRef(INPUT_DOCK_HEIGHT)
  const hideComposerRef = useRef(Boolean(hideComposerForGateInput))

  useEffect(() => {
    return () => {
      if (dockHeightDebounceRef.current) clearTimeout(dockHeightDebounceRef.current)
    }
  }, [])

  const applyCombinedDockHeight = useCallback(
    (next: number) => {
      if (next <= 0 || Math.abs(next - currentDockHeightRef.current) < 2) return
      if (
        currentDockHeightRef.current === INPUT_DOCK_HEIGHT ||
        next > currentDockHeightRef.current
      ) {
        if (dockHeightDebounceRef.current) {
          clearTimeout(dockHeightDebounceRef.current)
          dockHeightDebounceRef.current = null
        }
        currentDockHeightRef.current = next
        onInputDockHeightChange(next)
        return
      }
      if (dockHeightDebounceRef.current) clearTimeout(dockHeightDebounceRef.current)
      dockHeightDebounceRef.current = setTimeout(() => {
        if (Math.abs(next - currentDockHeightRef.current) >= 2) {
          currentDockHeightRef.current = next
          onInputDockHeightChange(next)
        }
      }, 60)
    },
    [onInputDockHeightChange]
  )

  const syncCombinedDockHeight = useCallback(() => {
    const composerPart = hideComposerRef.current ? 0 : baseComposerHeightRef.current
    const combined = gateSlotHeightRef.current + composerPart
    if (combined > 0) {
      applyCombinedDockHeight(combined)
    }
  }, [applyCombinedDockHeight])

  const handleGateSlotLayout = useCallback(
    (event: { nativeEvent: { layout: { height: number } } }) => {
      const next = Math.max(0, Math.ceil(event.nativeEvent.layout.height))
      if (next === gateSlotHeightRef.current) return
      gateSlotHeightRef.current = next
      syncCombinedDockHeight()
    },
    [syncCombinedDockHeight]
  )

  const handleBaseDockHeightChange = useCallback(
    (next: number) => {
      if (next <= 0 || next === baseComposerHeightRef.current) return
      baseComposerHeightRef.current = next
      syncCombinedDockHeight()
    },
    [syncCombinedDockHeight]
  )

  useEffect(() => {
    hideComposerRef.current = Boolean(hideComposerForGateInput)
    if (!inlineGateNode && gateSlotHeightRef.current !== 0) {
      gateSlotHeightRef.current = 0
    }
    syncCombinedDockHeight()
  }, [hideComposerForGateInput, inlineGateNode, syncCombinedDockHeight])

  return { handleGateSlotLayout, handleBaseDockHeightChange }
}

export function useChatBackgroundMetaTone(params: {
  resolvedChatBackgroundUri: string | null | undefined
  hasChatBackground: boolean
  chatBackgroundOverlay: number
  isDark: boolean
}) {
  const { resolvedChatBackgroundUri, hasChatBackground, chatBackgroundOverlay, isDark } = params
  const [bgLuminance, setBgLuminance] = useState<number | null>(() =>
    peekChatBackgroundLuminance(resolvedChatBackgroundUri)
  )

  useEffect(() => {
    if (!resolvedChatBackgroundUri) {
      setBgLuminance(null)
      return
    }
    const cached = peekChatBackgroundLuminance(resolvedChatBackgroundUri)
    if (cached !== null) {
      setBgLuminance(cached)
      return
    }
    let cancelled = false
    void loadChatBackgroundLuminance(resolvedChatBackgroundUri).then((lum) => {
      if (!cancelled) setBgLuminance(lum)
    })
    return () => {
      cancelled = true
    }
  }, [resolvedChatBackgroundUri])

  return useMemo(() => {
    if (!hasChatBackground) return false as const
    return resolveChatBackgroundMetaTone({
      luminance: bgLuminance,
      overlayOpacity: chatBackgroundOverlay,
      isDarkTheme: isDark
    })
  }, [hasChatBackground, bgLuminance, chatBackgroundOverlay, isDark])
}

export function useAgentChatListComposer(
  p: AgentChatListProps,
  reasoningEffort:
    | {
        value: ReasoningEffortSetting
        options: ReasoningEffortSetting[]
        onChange: (value: ReasoningEffortSetting) => void
      }
    | undefined
) {
  const { router } = p
  const handleManageProviders = useCallback(
    () => router.push({ pathname: '/settings/[section]', params: { section: 'ai-services' } }),
    [router]
  )

  const composerSendRef = useRef({
    pendingQueueCtl: p.pendingQueueCtl,
    inputBarRef: p.inputBarRef,
    handleSendWithScroll: p.handleSendWithScroll
  })
  composerSendRef.current = {
    pendingQueueCtl: p.pendingQueueCtl,
    inputBarRef: p.inputBarRef,
    handleSendWithScroll: p.handleSendWithScroll
  }
  const handleComposerSend = useCallback<
    NonNullable<React.ComponentProps<typeof InputBar>['onSend']>
  >(async (text, attachments, search, meta) => {
    const { pendingQueueCtl, inputBarRef, handleSendWithScroll } = composerSendRef.current
    if (pendingQueueCtl?.editingInputId) {
      const ok = await pendingQueueCtl.commitEdit(text)
      if (ok) inputBarRef.current?.restoreDraft?.({ text: '' })
      return ok
    }
    return handleSendWithScroll(text, attachments, search, meta)
  }, [])

  const composerTopSlot = useMemo(
    () => (
      <MobileComposerQueueTopSlot
        pendingQueueCtl={p.pendingQueueCtl}
        inputBarRef={p.inputBarRef}
        hasChatBackground={p.hasChatBackground}
        t={p.t}
      />
    ),
    [p.pendingQueueCtl, p.inputBarRef, p.hasChatBackground, p.t]
  )

  const modelSelector = useMemo(
    () =>
      p.handleSelectModel
        ? {
            currentProviderId: p.currentProviderId,
            currentModelId: p.currentModelId,
            currentProviderType: p.currentProviderType,
            displayModelName: p.displayModelName,
            providers: p.dialogueProviders || [],
            onSelectModel: p.handleSelectModel,
            onManageProviders: handleManageProviders,
            reasoningEffort
          }
        : undefined,
    [
      p.handleSelectModel,
      p.currentProviderId,
      p.currentModelId,
      p.currentProviderType,
      p.displayModelName,
      p.dialogueProviders,
      handleManageProviders,
      reasoningEffort
    ]
  )

  return { handleComposerSend, composerTopSlot, modelSelector }
}
