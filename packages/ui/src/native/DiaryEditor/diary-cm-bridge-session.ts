import type {
  DiaryCmInitPayload,
  DiaryCmTheme,
  DiaryTagColorRegistry
} from '../../shared/diary-codemirror/types'
import type { NativeDiaryCmOutboundMessage } from './diary-cm-bridge.types'

export function buildInitPayload(
  content: string,
  placeholder: string | undefined,
  theme: DiaryCmTheme,
  editable: boolean,
  tagColorRegistry: DiaryTagColorRegistry | undefined,
  bottomScrollInset: number
): DiaryCmInitPayload {
  return {
    content,
    placeholder,
    theme,
    interactionMode: 'touch',
    editable,
    scrollMode: 'viewport',
    tagLineMode: true,
    tagColorRegistry,
    scrollInsets: { bottom: Math.max(0, bottomScrollInset) }
  }
}

export function shouldInjectDiaryBridgeMessage(
  platformOs: string,
  message: NativeDiaryCmOutboundMessage
): boolean {
  return (
    platformOs === 'android' &&
    (message.type === 'tableSheetResponse' || message.type === 'confirmResponse')
  )
}

export function hasCustomDiaryHeadingColors(headingColors: DiaryCmTheme['headingColors']): boolean {
  if (!headingColors) return false
  return Object.values(headingColors).some(
    (val) => typeof val === 'string' && val.trim().length > 0
  )
}

export interface PendingFlushRequest {
  resolve: (content: string) => void
  timeoutId: ReturnType<typeof setTimeout>
}

export const DIARY_CM_FLUSH_REQUEST_TIMEOUT_MS = 450
let flushRequestSeq = 0

export function nextDiaryBridgeFlushRequestId(): string {
  return `flush-${Date.now()}-${++flushRequestSeq}`
}
