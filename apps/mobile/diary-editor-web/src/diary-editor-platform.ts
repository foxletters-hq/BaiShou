import type { DiaryCmPlatform } from '@baishou/ui/shared/diary-codemirror'
import { isDiaryAttachmentRelativeSrc } from '@baishou/ui/shared/diary-codemirror/utils/diary-attachment-url.util'
import { logDiaryBridge } from '@baishou/ui/shared/diary-codemirror/diaryBridgeDebug'

import type { ExtendedDiaryCmTheme, InitPayload, WebViewToRnMessage } from './types'
import { diaryEditorState, failedUrlSrcs, pendingUrlRequests, urlCache } from './diary-editor-state'

export function postToNative(message: WebViewToRnMessage): void {
  window.ReactNativeWebView?.postMessage(JSON.stringify(message))
}

export function logEditor(tag: string, detail?: Record<string, unknown>): void {
  logDiaryBridge('diaryCm', tag, detail)
}

export function requestAttachmentUrl(srcRaw: string): string {
  const cached = urlCache.get(srcRaw)
  if (cached) return cached
  if (failedUrlSrcs.has(srcRaw)) return srcRaw

  const existingRequestId = [...pendingUrlRequests.entries()].find(([, src]) => src === srcRaw)?.[0]
  if (!existingRequestId) {
    const requestId = `url-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    pendingUrlRequests.set(requestId, srcRaw)
    postToNative({ type: 'resolveUrlRequest', payload: { requestId, srcRaw } })
  }

  return srcRaw
}

export function buildPlatform(
  init: InitPayload,
  deps: { reportContentMetrics: () => void }
): DiaryCmPlatform {
  return {
    resolveAttachmentUrl(srcRaw: string) {
      if (!isDiaryAttachmentRelativeSrc(srcRaw)) return srcRaw
      return requestAttachmentUrl(srcRaw)
    },
    onImageAction(action, payload) {
      postToNative({
        type: 'imageAction',
        payload: {
          action,
          from: payload.from,
          to: payload.to,
          srcRaw: payload.srcRaw
        }
      })
    },
    onExternalImagePreview(resolvedSrc) {
      postToNative({
        type: 'imagePreview',
        payload: { srcRaw: resolvedSrc, resolvedUrl: resolvedSrc }
      })
    },
    onImageTap({ to }) {
      if (!diaryEditorState.view) return
      let pos = to
      const doc = diaryEditorState.view.state.doc
      if (pos < doc.length && doc.sliceString(pos, pos + 1) === '\n') pos += 1
      diaryEditorState.view.dispatch({ selection: { anchor: pos, head: pos } })
      diaryEditorState.view.focus()
      window.requestAnimationFrame(() => deps.reportContentMetrics())
    },
    interactionMode: init.interactionMode,
    tagLineMode: init.tagLineMode,
    scrollMode: init.scrollMode ?? 'document'
  }
}

const MONO_FONT_STACK =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", monospace'

function codeBlockSurface(theme: ExtendedDiaryCmTheme): string {
  return theme.isDark ? '#2a2e38' : '#eceef2'
}

function inlineCodeSurface(theme: ExtendedDiaryCmTheme): string {
  return theme.isDark ? '#32363f' : '#f0f2f5'
}

export function applyTheme(theme: ExtendedDiaryCmTheme): void {
  const root = document.documentElement
  root.dataset.theme = theme.isDark ? 'dark' : 'light'
  root.style.colorScheme = theme.isDark ? 'dark' : 'light'
  root.style.backgroundColor = theme.bgEditor
  root.style.setProperty('--text-primary', theme.textPrimary)
  root.style.setProperty('--text-secondary', theme.textSecondary)
  root.style.setProperty('--text-tertiary', theme.textTertiary ?? theme.textSecondary)
  root.style.setProperty('--text-on-primary', theme.textOnPrimary ?? '#ffffff')
  root.style.setProperty(
    '--text-selection-bg',
    theme.selectionBg ?? (theme.isDark ? 'rgba(91, 168, 245, 0.32)' : 'rgba(91, 168, 245, 0.24)')
  )
  root.style.setProperty('--text-selection-fg', theme.selectionFg ?? theme.textPrimary)
  root.style.setProperty('--bg-editor', theme.bgEditor)
  root.style.setProperty('--bg-surface', theme.bgEditor)
  root.style.setProperty(
    '--bg-secondary',
    theme.bgSecondary ?? (theme.isDark ? '#1e1e22' : '#f0f2f5')
  )
  root.style.setProperty(
    '--bg-surface-raised',
    theme.bgSurfaceRaised ?? (theme.isDark ? '#2d2d31' : '#ffffff')
  )
  root.style.setProperty('--bg-surface-normal', inlineCodeSurface(theme))
  root.style.setProperty('--bg-code-block', codeBlockSurface(theme))
  root.style.setProperty('--border-subtle', theme.borderColor)
  root.style.setProperty(
    '--border-muted',
    theme.borderMuted ?? (theme.isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)')
  )
  root.style.setProperty(
    '--border-control',
    theme.borderControl ?? (theme.isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.10)')
  )
  const borderStrong =
    theme.borderStrong ?? (theme.isDark ? 'rgba(255, 255, 255, 0.20)' : 'rgba(0, 0, 0, 0.16)')
  root.style.setProperty('--border-strong', borderStrong)
  root.style.setProperty('--cm-table-border', borderStrong)
  const errorColor = theme.error ?? (theme.isDark ? '#f87171' : '#ef4444')
  root.style.setProperty('--color-danger', errorColor)
  root.style.setProperty('--color-error', errorColor)
  root.style.setProperty('--color-primary', theme.primary)
  root.style.setProperty(
    '--color-primary-light',
    `color-mix(in srgb, ${theme.primary} 35%, transparent)`
  )
  root.style.setProperty('--font-family-mono', MONO_FONT_STACK)
  theme.tagColors.forEach((fg, index) => {
    root.style.setProperty(`--tag-${index}-fg`, fg)
  })
  ;(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const).forEach((level) => {
    const customColor = theme.headingColors?.[level]?.trim()
    if (customColor) {
      root.style.setProperty(`--diary-${level}-color`, customColor)
    } else {
      root.style.removeProperty(`--diary-${level}-color`)
    }
  })
  // WebView 不加载桌面 css-variables，这里补齐编辑器会用到的字号 token，
  // 否则 var(--ui-fs-lg) 无效会退回浏览器默认 16px，且不跟随软件字体大小。
  const rawFontScale = theme.fontScale
  const fontScale =
    typeof rawFontScale === 'number' && Number.isFinite(rawFontScale) && rawFontScale > 0
      ? rawFontScale
      : 1
  root.style.setProperty('--ui-font-scale', String(fontScale))
  root.style.setProperty('--ui-fs-sm', `calc(12px * ${fontScale})`)
  root.style.setProperty('--ui-fs-md', `calc(13px * ${fontScale})`)
  root.style.setProperty('--ui-fs-lg', `calc(14px * ${fontScale})`)
  root.style.setProperty('--ui-fs-xl', `calc(16px * ${fontScale})`)
  root.style.setProperty('--content-font-size', `calc(14px * ${fontScale})`)
  root.style.setProperty('--content-font-size-md', `calc(14px * ${fontScale})`)
  // 移动端编辑器正文对齐 mobileTypography.body（14px * fontScale），与日记卡片/对话保持同档阅读尺度
  root.style.setProperty('--content-font-size-lg', `calc(14px * ${fontScale})`)
  document.body.style.backgroundColor = theme.bgEditor
  document.body.style.color = theme.textPrimary
}
