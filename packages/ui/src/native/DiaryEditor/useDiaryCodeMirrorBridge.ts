import { useCallback, useEffect, useRef } from 'react'
import { Platform } from 'react-native'
import type { WebView } from 'react-native-webview'
import {
  DIARY_CM_RESOLVE_URL_TIMEOUT_MS,
  parseDiaryCmFromWebViewMessage,
  serializeDiaryCmToWebViewMessage,
  type DiaryCmFromWebViewMessage
} from '../../shared/diary-codemirror/types'
import { DiaryCmAttachmentUrlCache } from './diary-cm-attachment-url-cache'
import { buildDiaryHeadingColorWebViewScript } from '../../shared/diary-heading-colors.util'
import {
  isLikelyEditorBundleLeak,
  isStaleControlledContentEcho,
  looksLikeExternalContentReplace
} from './diary-cm-content.util'
import { handleDiaryCmInboundMessage } from './diary-cm-bridge-inbound'
import {
  buildInitPayload,
  DIARY_CM_FLUSH_REQUEST_TIMEOUT_MS,
  hasCustomDiaryHeadingColors,
  nextDiaryBridgeFlushRequestId,
  shouldInjectDiaryBridgeMessage,
  type PendingFlushRequest
} from './diary-cm-bridge-session'
import type {
  DiaryCodeMirrorBridgeApi,
  NativeDiaryCmOutboundMessage,
  UseDiaryCodeMirrorBridgeOptions
} from './diary-cm-bridge.types'

export type {
  DiaryCodeMirrorBridgeApi,
  NativeDiaryCmOutboundMessage,
  UseDiaryCodeMirrorBridgeOptions
} from './diary-cm-bridge.types'

interface PendingUrlRequest {
  timeoutId: ReturnType<typeof setTimeout>
}

export function useDiaryCodeMirrorBridge(
  options: UseDiaryCodeMirrorBridgeOptions
): DiaryCodeMirrorBridgeApi {
  const {
    content,
    externalContentRevision,
    attachmentRefreshRevision,
    editable = true,
    tagColorRegistry,
    theme
  } = options

  const webViewRef = useRef<WebView | null>(null)
  const isReadyRef = useRef(false)
  const editorMountedRef = useRef(false)
  const pendingOutboundRef = useRef<NativeDiaryCmOutboundMessage[]>([])
  const pendingUrlRequestsRef = useRef<Map<string, PendingUrlRequest>>(new Map())
  const pendingFlushRequestsRef = useRef<Map<string, PendingFlushRequest>>(new Map())
  const hasInjectedHeadingColorsRef = useRef(false)
  const echoSuppressContentRef = useRef<string | null>(null)
  const lastWebViewContentRef = useRef<string | null>(null)
  const lastExternalRevisionRef = useRef<number | undefined>(externalContentRevision)
  const lastAttachmentRefreshRevisionRef = useRef<number | undefined>(attachmentRefreshRevision)
  const lastTagColorRegistryRef = useRef<string | null>(null)
  const lastEditableRef = useRef<boolean | null>(null)
  const lastThemeSerializedRef = useRef<string | null>(null)
  const loadEndRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const initSentForLoadRef = useRef(false)
  const webViewOwnsContentRef = useRef(false)

  const optionsRef = useRef(options)
  optionsRef.current = options

  const attachmentUrlCacheRef = useRef<DiaryCmAttachmentUrlCache | null>(null)
  if (!attachmentUrlCacheRef.current) {
    attachmentUrlCacheRef.current = new DiaryCmAttachmentUrlCache()
  }
  const attachmentUrlCache = attachmentUrlCacheRef.current

  const logBridge = useCallback((message: string) => {
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.log(`[DiaryEditor Bridge] ${message}`)
    }
  }, [])

  const probeWebViewBoot = useCallback(() => {
    webViewRef.current?.injectJavaScript(
      `;(function(){try{var ok=!!window.__diaryCmOnNativeMessage;window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(JSON.stringify({type:"contentHeight",payload:{height:ok?1:-1}}))}catch(e){}})();true;`
    )
  }, [])

  const postToWebView = useCallback((message: NativeDiaryCmOutboundMessage) => {
    const serialized =
      message.type === 'setTheme'
        ? JSON.stringify(message)
        : serializeDiaryCmToWebViewMessage(message)
    if (shouldInjectDiaryBridgeMessage(Platform.OS, message)) {
      const encoded = JSON.stringify(serialized)
      webViewRef.current?.injectJavaScript(
        `;(function(){try{var h=window.__diaryCmOnNativeMessage;if(h)h(${encoded});}catch(e){}})();true;`
      )
      return
    }
    // 常规消息仅 postMessage：与 injectJavaScript 双发会导致 WebView 执行两次（如工具栏插入重复）
    webViewRef.current?.postMessage(serialized)
  }, [])

  const enqueueOrSend = useCallback(
    (message: NativeDiaryCmOutboundMessage) => {
      if (!isReadyRef.current) {
        pendingOutboundRef.current.push(message)
        return
      }
      postToWebView(message)
    },
    [postToWebView]
  )

  const flushPendingOutbound = useCallback(() => {
    const queue = pendingOutboundRef.current
    pendingOutboundRef.current = []
    for (const message of queue) {
      postToWebView(message)
    }
  }, [postToWebView])

  const syncHeadingColorsScript = useCallback(
    (headingColors: UseDiaryCodeMirrorBridgeOptions['theme']['headingColors']) => {
      const hasCustom = hasCustomDiaryHeadingColors(headingColors)
      if (!hasCustom && !hasInjectedHeadingColorsRef.current) return
      hasInjectedHeadingColorsRef.current = hasCustom
      webViewRef.current?.injectJavaScript(buildDiaryHeadingColorWebViewScript(headingColors))
    },
    []
  )

  const resolveAllPendingFlushes = useCallback((fallbackContent: string) => {
    for (const pending of pendingFlushRequestsRef.current.values()) {
      clearTimeout(pending.timeoutId)
      pending.resolve(fallbackContent)
    }
    pendingFlushRequestsRef.current.clear()
  }, [])

  const sendInit = useCallback(() => {
    const opts = optionsRef.current
    const payload = buildInitPayload(
      opts.content,
      opts.placeholder,
      opts.theme,
      opts.editable ?? true,
      opts.tagColorRegistry,
      opts.bottomScrollInset ?? 0
    )
    lastEditableRef.current = opts.editable ?? true
    lastThemeSerializedRef.current = JSON.stringify(opts.theme)
    webViewOwnsContentRef.current = false
    // 抑制 mount 后 WebView 因 createDiaryCodeMirror 插入全文触发的 change 回传
    echoSuppressContentRef.current = opts.content
    postToWebView({ type: 'init', payload })
    syncHeadingColorsScript(opts.theme.headingColors)
    lastWebViewContentRef.current = opts.content
    editorMountedRef.current = true
  }, [postToWebView, syncHeadingColorsScript])

  const resetSession = useCallback(() => {
    if (loadEndRetryTimerRef.current) {
      clearTimeout(loadEndRetryTimerRef.current)
      loadEndRetryTimerRef.current = null
    }
    resolveAllPendingFlushes(lastWebViewContentRef.current ?? optionsRef.current.content)
    isReadyRef.current = false
    editorMountedRef.current = false
    initSentForLoadRef.current = false
    webViewOwnsContentRef.current = false
    hasInjectedHeadingColorsRef.current = false
    pendingOutboundRef.current = []
    lastWebViewContentRef.current = null
    lastEditableRef.current = null
    lastThemeSerializedRef.current = null
  }, [resolveAllPendingFlushes])

  const respondResolveUrl = useCallback(
    (requestId: string, url: string | null) => {
      const pending = pendingUrlRequestsRef.current.get(requestId)
      if (!pending) return
      clearTimeout(pending.timeoutId)
      pendingUrlRequestsRef.current.delete(requestId)
      enqueueOrSend({
        type: 'resolveUrlResponse',
        payload: { requestId, url }
      })
    },
    [enqueueOrSend]
  )

  const handleResolveUrlRequest = useCallback(
    (requestId: string, srcRaw: string) => {
      if (pendingUrlRequestsRef.current.has(requestId)) return

      const timeoutId = setTimeout(() => {
        respondResolveUrl(requestId, null)
      }, DIARY_CM_RESOLVE_URL_TIMEOUT_MS)

      pendingUrlRequestsRef.current.set(requestId, { timeoutId })

      void attachmentUrlCache
        .resolve(srcRaw, async (raw) => {
          try {
            return (await optionsRef.current.resolveAttachmentUrl?.(raw)) ?? null
          } catch {
            return null
          }
        })
        .then((url) => respondResolveUrl(requestId, url))
        .catch(() => respondResolveUrl(requestId, null))
    },
    [attachmentUrlCache, respondResolveUrl]
  )

  const resolveFlushRequest = useCallback((requestId: string, payload: { content: string }) => {
    const pending = pendingFlushRequestsRef.current.get(requestId)
    if (!pending) return
    clearTimeout(pending.timeoutId)
    pendingFlushRequestsRef.current.delete(requestId)
    pending.resolve(payload.content)
  }, [])

  const handleFromWebView = useCallback(
    (message: DiaryCmFromWebViewMessage) => {
      handleDiaryCmInboundMessage({
        message,
        options: optionsRef.current,
        logBridge,
        enqueueOrSend,
        flushPendingOutbound,
        sendInit,
        handleResolveUrlRequest,
        resolveFlushRequest,
        refs: {
          isReadyRef,
          editorMountedRef,
          initSentForLoadRef,
          lastWebViewContentRef,
          webViewOwnsContentRef,
          echoSuppressContentRef
        }
      })
    },
    [
      enqueueOrSend,
      flushPendingOutbound,
      handleResolveUrlRequest,
      logBridge,
      resolveFlushRequest,
      sendInit
    ]
  )

  const onWebViewMessage = useCallback(
    (event: { nativeEvent: { data: string } }) => {
      const message = parseDiaryCmFromWebViewMessage(event.nativeEvent.data)
      if (message) handleFromWebView(message)
    },
    [handleFromWebView]
  )

  const onWebViewLoadStart = useCallback(() => {
    resetSession()
  }, [resetSession])

  const onWebViewLoadEnd = useCallback(() => {
    if (loadEndRetryTimerRef.current) {
      clearTimeout(loadEndRetryTimerRef.current)
    }

    const tryHandshake = (forceInit: boolean) => {
      if (!isReadyRef.current) {
        logBridge(forceInit ? 'requestReady (force)' : 'requestReady')
        postToWebView({ type: 'requestReady' })
      }
      if (forceInit && !initSentForLoadRef.current) {
        logBridge('force init (no ready received)')
        isReadyRef.current = true
        initSentForLoadRef.current = true
        sendInit()
        flushPendingOutbound()
      }
    }

    probeWebViewBoot()
    tryHandshake(false)
    loadEndRetryTimerRef.current = setTimeout(() => {
      tryHandshake(false)
      loadEndRetryTimerRef.current = setTimeout(() => {
        loadEndRetryTimerRef.current = null
        tryHandshake(true)
      }, 250)
    }, 80)
  }, [flushPendingOutbound, logBridge, postToWebView, probeWebViewBoot, sendInit])

  const pushSetContent = useCallback(
    (nextContent: string, force = false) => {
      if (isLikelyEditorBundleLeak(nextContent)) return
      echoSuppressContentRef.current = nextContent
      webViewOwnsContentRef.current = false
      enqueueOrSend({
        type: 'setContent',
        payload: force ? { content: nextContent, force: true } : { content: nextContent }
      })
      lastWebViewContentRef.current = nextContent
    },
    [enqueueOrSend]
  )

  const replaceContent = useCallback(
    (nextContent: string) => {
      pushSetContent(nextContent, true)
    },
    [pushSetContent]
  )

  useEffect(() => {
    const prevExternalRev = lastExternalRevisionRef.current
    const externalRevChanged =
      externalContentRevision !== undefined && externalContentRevision !== prevExternalRev
    lastExternalRevisionRef.current = externalContentRevision

    if (!isReadyRef.current) return

    if (externalRevChanged) {
      pushSetContent(content, true)
      return
    }

    if (content === lastWebViewContentRef.current) return

    if (webViewOwnsContentRef.current) {
      const prev = lastWebViewContentRef.current ?? ''
      // 长按删除等：WebView 领先时，禁止把 RN 滞后正文回写（否则光标跑到文字前面）
      if (isStaleControlledContentEcho(prev, content)) return
      if (!looksLikeExternalContentReplace(prev, content)) return
    }

    pushSetContent(content)
  }, [content, externalContentRevision, pushSetContent])

  useEffect(() => {
    if (attachmentRefreshRevision === lastAttachmentRefreshRevisionRef.current) return
    lastAttachmentRefreshRevisionRef.current = attachmentRefreshRevision
    attachmentUrlCache.clear()
    if (!isReadyRef.current) return
    enqueueOrSend({ type: 'refreshAttachments' })
  }, [attachmentRefreshRevision, attachmentUrlCache, enqueueOrSend])

  useEffect(() => {
    if (!isReadyRef.current) return
    const serialized = JSON.stringify(tagColorRegistry ?? {})
    if (serialized === lastTagColorRegistryRef.current) return
    lastTagColorRegistryRef.current = serialized
    enqueueOrSend({
      type: 'setTagColorRegistry',
      payload: { registry: tagColorRegistry ?? {} }
    })
  }, [enqueueOrSend, tagColorRegistry])

  useEffect(() => {
    if (!isReadyRef.current) return
    if (lastEditableRef.current === editable) return
    lastEditableRef.current = editable
    enqueueOrSend({ type: 'setEditable', payload: { editable } })
  }, [editable, enqueueOrSend])

  useEffect(() => {
    if (!isReadyRef.current) return
    const serialized = JSON.stringify(theme)
    if (serialized === lastThemeSerializedRef.current) return
    lastThemeSerializedRef.current = serialized
    enqueueOrSend({ type: 'setTheme', payload: { theme } })
    syncHeadingColorsScript(theme.headingColors)
  }, [enqueueOrSend, syncHeadingColorsScript, theme])

  useEffect(() => {
    const pendingUrlRequests = pendingUrlRequestsRef.current
    return () => {
      if (loadEndRetryTimerRef.current) {
        clearTimeout(loadEndRetryTimerRef.current)
      }
      for (const pending of pendingUrlRequests.values()) {
        clearTimeout(pending.timeoutId)
      }
      pendingUrlRequests.clear()
      attachmentUrlCache.clear()
      resetSession()
    }
  }, [attachmentUrlCache, resetSession])

  const focusAtOffset = useCallback(
    (offset: number) => {
      const s = Math.max(0, offset)
      enqueueOrSend({ type: 'setSelection', payload: { start: s, end: s } })
      enqueueOrSend({ type: 'focus' })
    },
    [enqueueOrSend]
  )
  const blur = useCallback(() => enqueueOrSend({ type: 'blur' }), [enqueueOrSend])
  const insertAtCursor = useCallback(
    (text: string) => enqueueOrSend({ type: 'insertAtCursor', payload: { text } }),
    [enqueueOrSend]
  )
  const insertAtRange = useCallback(
    (start: number, end: number, text: string) => {
      enqueueOrSend({ type: 'setSelection', payload: { start, end } })
      enqueueOrSend({ type: 'insertAtCursor', payload: { text } })
    },
    [enqueueOrSend]
  )
  const wrapSelection = useCallback(
    (prefix: string, suffix?: string) =>
      enqueueOrSend({ type: 'wrapSelection', payload: suffix ? { prefix, suffix } : { prefix } }),
    [enqueueOrSend]
  )
  const insertTimestamp = useCallback(
    (hhmm: string) => enqueueOrSend({ type: 'insertTimestamp', payload: { hhmm } }),
    [enqueueOrSend]
  )
  const flushContent = useCallback((): Promise<string> => {
    const fallback = () => lastWebViewContentRef.current ?? optionsRef.current.content
    if (!isReadyRef.current || !editorMountedRef.current || !webViewRef.current) {
      return Promise.resolve(fallback())
    }
    const requestId = nextDiaryBridgeFlushRequestId()
    return new Promise<string>((resolve) => {
      const timeoutId = setTimeout(() => {
        pendingFlushRequestsRef.current.delete(requestId)
        resolve(fallback())
      }, DIARY_CM_FLUSH_REQUEST_TIMEOUT_MS)
      pendingFlushRequestsRef.current.set(requestId, { resolve, timeoutId })
      postToWebView({ type: 'flushRequest', payload: { requestId } })
    })
  }, [postToWebView])
  const setScrollInsets = useCallback(
    (bottom: number, keyboardVisible?: boolean) =>
      enqueueOrSend({
        type: 'setScrollInsets',
        payload: {
          bottom: Math.max(0, bottom),
          ...(keyboardVisible !== undefined ? { keyboardVisible } : {})
        }
      }),
    [enqueueOrSend]
  )
  const scrollCaretIntoView = useCallback(
    () => enqueueOrSend({ type: 'scrollCaretIntoView' }),
    [enqueueOrSend]
  )
  const deleteRange = useCallback(
    (from: number, to: number) => enqueueOrSend({ type: 'deleteRange', payload: { from, to } }),
    [enqueueOrSend]
  )
  const undo = useCallback(() => enqueueOrSend({ type: 'undo' }), [enqueueOrSend])
  const redo = useCallback(() => enqueueOrSend({ type: 'redo' }), [enqueueOrSend])
  const toggleMarkdownMark = useCallback(
    (marker: import('../../shared/diary-codemirror/types').DiaryCmMarkdownMark) =>
      enqueueOrSend({ type: 'toggleMarkdownMark', payload: { marker } }),
    [enqueueOrSend]
  )

  return {
    webViewRef,
    onWebViewMessage,
    onWebViewLoadStart,
    onWebViewLoadEnd,
    focusAtOffset,
    blur,
    insertAtCursor,
    insertAtRange,
    wrapSelection,
    insertTimestamp,
    replaceContent,
    flushContent,
    undo,
    redo,
    toggleMarkdownMark,
    isReady: () => isReadyRef.current,
    setScrollInsets,
    scrollCaretIntoView,
    deleteRange
  }
}
