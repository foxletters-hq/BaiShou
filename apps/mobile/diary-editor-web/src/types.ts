import type {
  DiaryCmFromWebViewMessage,
  DiaryCmInitPayload,
  DiaryCmTheme,
  DiaryCmToWebViewMessage
} from '@baishou/ui/shared/diary-codemirror/types'

export interface ExtendedDiaryCmTheme extends DiaryCmTheme {
  textTertiary?: string
  textOnPrimary?: string
  bgSecondary?: string
  bgSurfaceRaised?: string
  borderMuted?: string
  borderControl?: string
  borderStrong?: string
  error?: string
  selectionBg?: string
  selectionFg?: string
}

/** RN → WebView 消息（见方案 §7.1） */
export type RnToWebViewMessage =
  | DiaryCmToWebViewMessage
  | { type: 'setTheme'; payload: { theme: ExtendedDiaryCmTheme } }

/** WebView → RN 消息（见方案 §7.2） */
export type WebViewToRnMessage = DiaryCmFromWebViewMessage

export interface InitPayload extends Omit<DiaryCmInitPayload, 'theme'> {
  theme: ExtendedDiaryCmTheme
}

declare global {
  interface Window {
    ReactNativeWebView?: {
      postMessage: (message: string) => void
    }
  }
}

export {}
