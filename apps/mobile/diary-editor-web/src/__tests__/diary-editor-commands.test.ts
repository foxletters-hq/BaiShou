import { beforeEach, describe, expect, it, vi } from 'vitest'
import { StateEffect } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

vi.mock('@baishou/ui/shared/diary-codemirror', () => ({
  forceImageRefresh: StateEffect.define<null>()
}))
vi.mock('@baishou/ui/shared/diary-codemirror/extensions/diarySyntaxTreeGrowth', () => ({
  diarySyntaxTreeGrowthEffect: StateEffect.define<null>()
}))
vi.mock('@baishou/ui/shared/diary-codemirror/extensions/diaryTagLinePlugin', () => ({
  refreshDiaryTagColorRegistryEffect: StateEffect.define<Record<string, number>>(),
  setActiveDiaryTagColorRegistry: vi.fn()
}))

import { handleResolveUrlResponse, refreshAttachments, setContent } from '../diary-editor-commands'
import { buildPlatform, requestAttachmentUrl } from '../diary-editor-platform'
import {
  DEFAULT_THEME,
  diaryEditorState,
  failedUrlSrcs,
  pendingUrlRequests,
  urlCache
} from '../diary-editor-state'

function createMockCommandView(initialDoc: string, hasFocus: boolean) {
  let docText = initialDoc
  const dispatch = vi.fn((spec: { changes?: { from: number; to: number; insert: string } }) => {
    if (spec.changes) {
      docText =
        docText.slice(0, spec.changes.from) + spec.changes.insert + docText.slice(spec.changes.to)
    }
  })
  const view = {
    hasFocus,
    scrollDOM: { scrollTop: 12 },
    state: {
      doc: {
        get length() {
          return docText.length
        },
        toString: () => docText
      },
      selection: {
        main: { anchor: 0, head: 0 }
      }
    },
    dispatch
  } as unknown as EditorView

  return { view, dispatch, getDoc: () => docText }
}

describe('diary-editor-commands setContent', () => {
  beforeEach(() => {
    diaryEditorState.view = null
    diaryEditorState.suppressChangeEcho = false
    diaryEditorState.suppressCaretScrollOnce = false
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 1
    })
  })

  it('blocks stale non-forced setContent when focused and incoming text extends current prefix', () => {
    const { view, getDoc } = createMockCommandView('今天天气不错', true)
    diaryEditorState.view = view

    setContent('今天天气不错，出去散步了', false)

    expect(getDoc()).toBe('今天天气不错')
  })

  it('applies forced setContent during history restore even when focused and sharing prefix', () => {
    const { view, getDoc } = createMockCommandView('今天天气不错', true)
    diaryEditorState.view = view

    setContent('今天天气不错，恢复历史完整段落', true)

    expect(getDoc()).toBe('今天天气不错，恢复历史完整段落')
  })
})

describe('diary-editor-commands attachment resolution & retry', () => {
  const postMessage = vi.fn()

  beforeEach(() => {
    diaryEditorState.view = null
    urlCache.clear()
    pendingUrlRequests.clear()
    failedUrlSrcs.clear()
    postMessage.mockReset()
    vi.stubGlobal('window', {
      ReactNativeWebView: { postMessage }
    })
  })

  it('stops resolveUrlRequest spin loop on null response and retries after refreshAttachments', () => {
    const { view, dispatch } = createMockCommandView('![p](attachment/sync.jpg)', false)
    diaryEditorState.view = view

    // 首次请求发往 RN
    expect(requestAttachmentUrl('attachment/sync.jpg')).toBe('attachment/sync.jpg')
    expect(postMessage).toHaveBeenCalledTimes(1)
    const firstReq = JSON.parse(postMessage.mock.calls[0]![0] as string)
    expect(firstReq.type).toBe('resolveUrlRequest')

    // 附件尚未落盘，RN 返回 null：不应再派发 forceImageRefresh，也不应再次发请求
    handleResolveUrlResponse(firstReq.payload.requestId, null)
    expect(dispatch).not.toHaveBeenCalled()
    expect(failedUrlSrcs.has('attachment/sync.jpg')).toBe(true)

    expect(requestAttachmentUrl('attachment/sync.jpg')).toBe('attachment/sync.jpg')
    expect(postMessage).toHaveBeenCalledTimes(1)

    // 同步完成后 RN 下发 refreshAttachments：清理失败态并派发 forceImageRefresh，随后允许重试
    refreshAttachments()
    expect(failedUrlSrcs.size).toBe(0)
    expect(dispatch).toHaveBeenCalledTimes(1)

    expect(requestAttachmentUrl('attachment/sync.jpg')).toBe('attachment/sync.jpg')
    expect(postMessage).toHaveBeenCalledTimes(2)
    const retryReq = JSON.parse(postMessage.mock.calls[1]![0] as string)
    handleResolveUrlResponse(retryReq.payload.requestId, 'data:image/jpeg;base64,AA==')
    expect(dispatch).toHaveBeenCalledTimes(2)
    expect(requestAttachmentUrl('attachment/sync.jpg')).toBe('data:image/jpeg;base64,AA==')
  })

  it('resolves both attachment/ and ./attachment/ via platform adapter', () => {
    const platform = buildPlatform(
      {
        content: '',
        theme: DEFAULT_THEME,
        interactionMode: 'touch'
      },
      { reportContentMetrics: vi.fn() }
    )

    platform.resolveAttachmentUrl('./attachment/sub.png')
    expect(postMessage).toHaveBeenCalledTimes(1)
    const req = JSON.parse(postMessage.mock.calls[0]![0] as string)
    expect(req.payload.srcRaw).toBe('./attachment/sub.png')
  })
})
