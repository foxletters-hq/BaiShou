import i18n from 'i18next'
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react'
import { AppState, Keyboard, Platform, StyleSheet, View, type ViewStyle } from 'react-native'
import { WebView } from 'react-native-webview'
import type {
  DiaryCmConfirmRequestPayload,
  DiaryCmMarkdownMark,
  DiaryCmTheme
} from '../../shared/diary-codemirror/types'
import { useDialog } from '../Dialog'
import { ShimmerLoadingText } from '../ShimmerLoadingText'
import { useNativeTheme } from '../theme'
import { buildDiaryCmThemeFromNative } from './diary-cm-theme.util'
import {
  useDiaryCodeMirrorBridge,
  type UseDiaryCodeMirrorBridgeOptions
} from './useDiaryCodeMirrorBridge'

const EDITOR_MIN_HEIGHT = 320

export interface DiaryEditorWebViewDocument {
  uri: string
  baseUrl: string
  /** bundle 版本戳；变化时强制 WebView remount */
  cacheKey?: string
}

export interface NativeDiaryCodeMirrorEditorHandle {
  focusAtOffset: (offset: number) => void
  blur: () => void
  insertAtCursor: (text: string) => void
  insertAtRange: (start: number, end: number, text: string) => void
  wrapSelection: (prefix: string, suffix?: string) => void
  insertTimestamp: (hhmm: string) => void
  replaceContent: (content: string) => void
  flushContent: () => Promise<string>
  undo: () => void
  redo: () => void
  toggleMarkdownMark: (marker: DiaryCmMarkdownMark) => void
  deleteRange: (from: number, to: number) => void
}

export interface NativeDiaryCodeMirrorEditorProps extends Pick<
  UseDiaryCodeMirrorBridgeOptions,
  | 'content'
  | 'externalContentRevision'
  | 'attachmentRefreshRevision'
  | 'placeholder'
  | 'editable'
  | 'onDirty'
  | 'onChange'
  | 'onSelectionChange'
  | 'onFocus'
  | 'onBlur'
  | 'onContentHeight'
  | 'onCaretViewport'
  | 'onPanScroll'
  | 'tagColorRegistry'
  | 'onImageAction'
  | 'onImagePreview'
  | 'onPasteImages'
  | 'onPasteUnsupportedFile'
  | 'resolveAttachmentUrl'
  | 'onDismissKeyboard'
  | 'onConfirmRequest'
  | 'onTableSheetRequest'
> {
  /** WebView 文档（同目录 index.html + bundle，由宿主 app 预加载后传入） */
  editorWebViewSource: DiaryEditorWebViewDocument
  /** 页面聚焦时为 true；false 时卸载 WebView 释放内存（P-5） */
  active?: boolean
  /** 键盘弹出高度，用于 WebView 容器底部 inset（I-13） */
  keyboardInset?: number
  /** WebView 内滚动时需预留的底部遮挡高度（如 RN 浮动工具栏） */
  bottomScrollInset?: number
  /** 键盘弹出时固定贴在键盘上方的附属工具栏高度，用于物理收缩 WebView 视口避免光标被遮挡 */
  bottomAccessoryHeight?: number
  /** 可选：覆盖默认主题；未传时从 useNativeTheme 推导 */
  theme?: DiaryCmTheme
  /** H1-H6 自定义标题颜色，注入到 WebView CSS 变量 */
  headingColors?: DiaryCmTheme['headingColors']
  /** WebView 内容区最小高度（仅加载占位） */
  minHeight?: number
  /** 填满父级剩余空间，在固定顶栏布局下启用 */
  fillViewport?: boolean
  /** WebView 首次就绪前居中展示的流光加载文案 */
  loadingLabel?: string
  style?: ViewStyle
}

export const NativeDiaryCodeMirrorEditor = React.memo(
  forwardRef<NativeDiaryCodeMirrorEditorHandle, NativeDiaryCodeMirrorEditorProps>(
    function NativeDiaryCodeMirrorEditor(
      {
        editorWebViewSource,
        content,
        externalContentRevision,
        attachmentRefreshRevision,
        placeholder,
        editable = true,
        active = true,
        keyboardInset = 0,
        bottomScrollInset = 0,
        bottomAccessoryHeight = 0,
        theme: themeOverride,
        headingColors,
        onDirty,
        onChange,
        onSelectionChange,
        onFocus,
        onBlur,
        onContentHeight,
        onCaretViewport,
        onPanScroll,
        tagColorRegistry,
        onImageAction,
        onImagePreview,
        onPasteImages,
        onPasteUnsupportedFile,
        resolveAttachmentUrl,
        onDismissKeyboard,
        onConfirmRequest,
        onTableSheetRequest,
        style,
        minHeight = EDITOR_MIN_HEIGHT,
        fillViewport = false,
        loadingLabel
      },
      ref
    ) {
      const { colors, isDark, contentFontScale } = useNativeTheme()
      const theme = useMemo(
        () =>
          themeOverride ??
          buildDiaryCmThemeFromNative(isDark, colors, contentFontScale, headingColors),
        [colors, isDark, contentFontScale, headingColors, themeOverride]
      )

      const dialog = useDialog()

      const defaultDismissKeyboard = useCallback(() => {
        Keyboard.dismiss()
      }, [])

      const defaultConfirmRequest = useCallback(
        (payload: DiaryCmConfirmRequestPayload, respond: (confirmed: boolean) => void) => {
          void dialog
            .confirm(payload.message, {
              title:
                payload.title ??
                i18n.t(
                  'auto.packages.ui.src.native.DiaryEditor.NativeDiaryCodeMirrorEditor.L123',
                  '确认删除'
                ),
              confirmText:
                payload.confirmText ??
                i18n.t(
                  'auto.packages.ui.src.native.DiaryEditor.NativeDiaryCodeMirrorEditor.L124',
                  '删除'
                ),
              cancelText:
                payload.cancelText ??
                i18n.t(
                  'auto.packages.ui.src.native.DiaryEditor.NativeDiaryCodeMirrorEditor.L125',
                  '取消'
                ),
              destructive: payload.destructive ?? true
            })
            .then(respond)
        },
        [dialog]
      )

      const [webViewRevealed, setWebViewRevealed] = useState(false)
      const revealFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

      const clearRevealFallbackTimer = useCallback(() => {
        if (revealFallbackTimerRef.current) {
          clearTimeout(revealFallbackTimerRef.current)
          revealFallbackTimerRef.current = null
        }
      }, [])

      const revealWebView = useCallback(() => {
        clearRevealFallbackTimer()
        setWebViewRevealed(true)
      }, [clearRevealFallbackTimer])

      const effectiveBottomScrollInset =
        keyboardInset > 0 && fillViewport
          ? Math.max(0, bottomScrollInset - bottomAccessoryHeight)
          : bottomScrollInset
      const physicalBottomMargin =
        keyboardInset > 0 ? keyboardInset + (fillViewport ? bottomAccessoryHeight : 0) : 0

      const bridge = useDiaryCodeMirrorBridge({
        content,
        externalContentRevision,
        attachmentRefreshRevision,
        placeholder,
        theme,
        editable,
        onDirty,
        onChange,
        onSelectionChange,
        onFocus,
        onBlur,
        onContentHeight,
        onCaretViewport,
        onPanScroll,
        tagColorRegistry,
        onImageAction,
        onImagePreview,
        onEditorMounted: revealWebView,
        onPasteImages,
        onPasteUnsupportedFile,
        resolveAttachmentUrl,
        bottomScrollInset: effectiveBottomScrollInset,
        onDismissKeyboard: onDismissKeyboard ?? defaultDismissKeyboard,
        onConfirmRequest: onConfirmRequest ?? defaultConfirmRequest,
        onTableSheetRequest
      })

      useEffect(() => {
        if (!active) {
          void bridge.flushContent()
          bridge.blur()
        }
        // bridge 每轮新对象，只跟稳定的方法引用走
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [active, bridge.blur, bridge.flushContent])

      useEffect(() => {
        const sub = AppState.addEventListener('change', (nextState) => {
          if (nextState !== 'active') {
            void bridge.flushContent()
          }
        })
        return () => sub.remove()
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [bridge.flushContent])

      useEffect(() => {
        bridge.setScrollInsets(effectiveBottomScrollInset, keyboardInset > 0)
        if (keyboardInset > 0) {
          const delayMs = Platform.OS === 'ios' ? 90 : 180
          const timer = setTimeout(() => bridge.scrollCaretIntoView(), delayMs)
          return () => clearTimeout(timer)
        }
        return undefined
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [
        effectiveBottomScrollInset,
        keyboardInset,
        bridge.setScrollInsets,
        bridge.scrollCaretIntoView
      ])

      useImperativeHandle(
        ref,
        () => ({
          focusAtOffset: bridge.focusAtOffset,
          blur: bridge.blur,
          insertAtCursor: bridge.insertAtCursor,
          insertAtRange: bridge.insertAtRange,
          wrapSelection: bridge.wrapSelection,
          insertTimestamp: bridge.insertTimestamp,
          replaceContent: bridge.replaceContent,
          flushContent: bridge.flushContent,
          undo: bridge.undo,
          redo: bridge.redo,
          toggleMarkdownMark: bridge.toggleMarkdownMark,
          deleteRange: bridge.deleteRange
        }),
        [
          bridge.blur,
          bridge.deleteRange,
          bridge.flushContent,
          bridge.focusAtOffset,
          bridge.insertAtCursor,
          bridge.insertAtRange,
          bridge.insertTimestamp,
          bridge.redo,
          bridge.replaceContent,
          bridge.toggleMarkdownMark,
          bridge.undo,
          bridge.wrapSelection
        ]
      )

      const webViewRemountKey = editorWebViewSource.cacheKey ?? editorWebViewSource.uri

      useEffect(() => {
        clearRevealFallbackTimer()
        if (!active) {
          setWebViewRevealed(false)
          return
        }
        setWebViewRevealed(false)
        revealFallbackTimerRef.current = setTimeout(() => {
          revealFallbackTimerRef.current = null
          setWebViewRevealed(true)
        }, 650)
        return clearRevealFallbackTimer
      }, [active, webViewRemountKey, clearRevealFallbackTimer])

      const webViewSource = useMemo(
        () => ({
          uri: editorWebViewSource.uri,
          baseUrl: editorWebViewSource.baseUrl
        }),
        [editorWebViewSource.baseUrl, editorWebViewSource.uri]
      )

      const editorBackground = theme.bgEditor

      const preContentThemeScript = useMemo(() => {
        const bgLiteral = JSON.stringify(editorBackground)
        const schemeLiteral = JSON.stringify(theme.isDark ? 'dark' : 'light')
        return `;(function(){try{var d=document.documentElement;if(d){d.style.backgroundColor=${bgLiteral};d.style.colorScheme=${schemeLiteral};}if(document.body){document.body.style.backgroundColor=${bgLiteral};}}catch(e){}})();true;`
      }, [editorBackground, theme.isDark])

      const editorBlockHeight = Math.max(minHeight, EDITOR_MIN_HEIGHT)

      const shellStyle = useMemo(
        () => [
          styles.shell,
          fillViewport
            ? {
                flex: 1,
                marginBottom: physicalBottomMargin,
                backgroundColor: editorBackground
              }
            : {
                minHeight: editorBlockHeight,
                marginBottom: physicalBottomMargin,
                backgroundColor: editorBackground
              },
          style
        ],
        [editorBackground, editorBlockHeight, fillViewport, physicalBottomMargin, style]
      )

      const webViewStyle = useMemo(
        () => [
          styles.webView,
          fillViewport
            ? { flex: 1, backgroundColor: 'transparent' }
            : { backgroundColor: 'transparent', height: editorBlockHeight }
        ],
        [editorBlockHeight, fillViewport]
      )

      const webViewContainerStyle = useMemo(
        () => [
          styles.webViewContainer,
          fillViewport
            ? { flex: 1, backgroundColor: editorBackground }
            : { backgroundColor: editorBackground, height: editorBlockHeight }
        ],
        [editorBackground, editorBlockHeight, fillViewport]
      )

      const handleWebViewError = (event: { nativeEvent: { description?: string } }) => {
        console.error('[DiaryEditor WebView] error:', event.nativeEvent.description ?? 'load error')
        revealWebView()
      }

      const handleConsoleMessage = (event: { nativeEvent: { message?: string } }) => {
        if (event.nativeEvent.message) {
          console.log('[DiaryEditor WebView]', event.nativeEvent.message)
        }
      }

      const handleLoadStart = () => {
        if (typeof __DEV__ !== 'undefined' && __DEV__) {
          console.log('[DiaryEditor WebView] loadStart', editorWebViewSource.uri)
        }
        setWebViewRevealed(false)
        bridge.onWebViewLoadStart()
      }

      const handleLoadEnd = () => {
        if (typeof __DEV__ !== 'undefined' && __DEV__) {
          console.log('[DiaryEditor WebView] loadEnd')
        }
        bridge.onWebViewLoadEnd()
        clearRevealFallbackTimer()
        revealFallbackTimerRef.current = setTimeout(() => {
          revealFallbackTimerRef.current = null
          setWebViewRevealed(true)
        }, 380)
      }

      return (
        <View style={shellStyle} collapsable={false}>
          {active ? (
            <WebView
              key={webViewRemountKey}
              ref={bridge.webViewRef}
              source={webViewSource}
              originWhitelist={['*']}
              allowFileAccess
              allowFileAccessFromFileURLs
              allowUniversalAccessFromFileURLs={Platform.OS === 'android'}
              javaScriptEnabled
              domStorageEnabled
              cacheEnabled={false}
              injectedJavaScriptBeforeContentLoaded={preContentThemeScript}
              keyboardDisplayRequiresUserAction={false}
              hideKeyboardAccessoryView={false}
              scrollEnabled={fillViewport}
              nestedScrollEnabled={fillViewport}
              overScrollMode="never"
              bounces={false}
              showsVerticalScrollIndicator={false}
              showsHorizontalScrollIndicator={false}
              onMessage={bridge.onWebViewMessage}
              onLoadStart={handleLoadStart}
              onLoadEnd={handleLoadEnd}
              onError={handleWebViewError}
              onHttpError={handleWebViewError}
              {...(__DEV__
                ? ({
                    onConsoleMessage: handleConsoleMessage
                  } as Record<string, unknown>)
                : {})}
              style={webViewStyle}
              containerStyle={webViewContainerStyle}
              mixedContentMode="always"
              setSupportMultipleWindows={false}
              androidLayerType="hardware"
              {...(Platform.OS === 'ios'
                ? {
                    allowingReadAccessToURL: editorWebViewSource.baseUrl,
                    dataDetectorTypes: 'none' as const
                  }
                : {})}
            />
          ) : null}
          {active ? (
            loadingLabel ? (
              <ShimmerLoadingText
                testID="diary-webview-theme-mask"
                visible={!webViewRevealed}
                label={loadingLabel}
                bottomOffset={bottomAccessoryHeight}
                fadeInMs={0}
                fadeOutMs={120}
                style={{ backgroundColor: editorBackground }}
              />
            ) : !webViewRevealed ? (
              <View
                testID="diary-webview-theme-mask"
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, { backgroundColor: editorBackground }]}
              />
            ) : null
          ) : null}
        </View>
      )
    }
  )
)

const styles = StyleSheet.create({
  shell: {
    alignSelf: 'stretch',
    width: '100%',
    overflow: 'visible'
  },
  webViewContainer: {
    width: '100%'
  },
  webView: {
    width: '100%'
  }
})
