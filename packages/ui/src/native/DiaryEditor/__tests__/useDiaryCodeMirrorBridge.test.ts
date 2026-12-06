import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useDiaryCodeMirrorBridge } from '../useDiaryCodeMirrorBridge'
import {
  parseDiaryCmFromWebViewMessage,
  type DiaryCmToWebViewMessage
} from '../../../shared/diary-codemirror/types'

const theme = {
  isDark: false,
  textPrimary: '#111',
  textSecondary: '#666',
  bgEditor: '#fff',
  borderColor: '#ddd',
  primary: '#007aff',
  tagColors: ['#60A5FA', '#34D399', '#F59E0B', '#A78BFA'] as [string, string, string, string]
}

function attachMockWebView(bridge: ReturnType<typeof useDiaryCodeMirrorBridge>) {
  const postMessage = vi.fn()
  const injectJavaScript = vi.fn()
  Object.defineProperty(bridge.webViewRef, 'current', {
    configurable: true,
    writable: true,
    value: { postMessage, injectJavaScript }
  })
  return postMessage
}

function postedMessages(postMessage: ReturnType<typeof vi.fn>): DiaryCmToWebViewMessage[] {
  return postMessage.mock.calls.map(([raw]) => JSON.parse(raw as string))
}

function sendFromWebView(
  bridge: ReturnType<typeof useDiaryCodeMirrorBridge>,
  message: Record<string, unknown>
) {
  act(() => {
    bridge.onWebViewMessage({ nativeEvent: { data: JSON.stringify(message) } })
  })
}

function markReady(bridge: ReturnType<typeof useDiaryCodeMirrorBridge>) {
  sendFromWebView(bridge, { type: 'ready' })
}

describe('useDiaryCodeMirrorBridge ready queue', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('queues outbound commands until WebView ready, then flushes after init', () => {
    const { result } = renderHook(() => useDiaryCodeMirrorBridge({ content: 'seed', theme }))
    const postMessage = attachMockWebView(result.current)

    act(() => {
      result.current.insertAtCursor('queued text')
      result.current.focusAtOffset(4)
    })
    expect(postMessage).not.toHaveBeenCalled()
    expect(result.current.isReady()).toBe(false)

    markReady(result.current)

    expect(result.current.isReady()).toBe(true)
    const messages = postedMessages(postMessage)
    expect(messages[0]).toMatchObject({
      type: 'init',
      payload: { content: 'seed', interactionMode: 'touch' }
    })
    expect(messages.slice(1)).toEqual([
      { type: 'insertAtCursor', payload: { text: 'queued text' } },
      { type: 'setSelection', payload: { start: 4, end: 4 } },
      { type: 'focus' }
    ])
  })

  it('sends commands immediately once ready', () => {
    const { result } = renderHook(() => useDiaryCodeMirrorBridge({ content: 'live', theme }))
    const postMessage = attachMockWebView(result.current)
    markReady(result.current)
    postMessage.mockClear()

    act(() => {
      result.current.blur()
    })

    expect(postedMessages(postMessage)).toEqual([{ type: 'blur' }])
    expect(result.current.webViewRef.current?.injectJavaScript).not.toHaveBeenCalled()
  })

  it('does not inject JavaScript when posting toolbar commands', () => {
    const { result } = renderHook(() => useDiaryCodeMirrorBridge({ content: 'live', theme }))
    const postMessage = attachMockWebView(result.current)
    markReady(result.current)
    const inject = result.current.webViewRef.current?.injectJavaScript as ReturnType<typeof vi.fn>
    inject.mockClear()
    postMessage.mockClear()

    act(() => {
      result.current.insertAtCursor('![img](attachment/x)')
    })

    expect(postMessage).toHaveBeenCalledOnce()
    expect(inject).not.toHaveBeenCalled()
  })
})

describe('useDiaryCodeMirrorBridge echo suppress', () => {
  it('ignores WebView change echo after RN setContent sync', () => {
    const onChange = vi.fn()
    const { result, rerender } = renderHook(
      ({ content }) => useDiaryCodeMirrorBridge({ content, theme, onChange }),
      { initialProps: { content: 'initial' } }
    )
    attachMockWebView(result.current)
    markReady(result.current)
    onChange.mockClear()

    rerender({ content: 'switched diary' })

    sendFromWebView(result.current, {
      type: 'change',
      payload: { content: 'switched diary' }
    })
    expect(onChange).not.toHaveBeenCalled()

    sendFromWebView(result.current, {
      type: 'change',
      payload: { content: 'user typed here' }
    })
    expect(onChange).toHaveBeenCalledOnce()
    expect(onChange).toHaveBeenCalledWith('user typed here')
  })

  it('ignores WebView change echo after init mount', () => {
    const onChange = vi.fn()
    const { result } = renderHook(() =>
      useDiaryCodeMirrorBridge({ content: '##### 07:00\n', theme, onChange })
    )
    attachMockWebView(result.current)
    markReady(result.current)
    onChange.mockClear()

    sendFromWebView(result.current, {
      type: 'change',
      payload: { content: '##### 07:00\n' }
    })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('does not push setContent while WebView leads during rapid delete', () => {
    const onChange = vi.fn()
    const { result, rerender } = renderHook(
      ({ content }) => useDiaryCodeMirrorBridge({ content, theme, onChange }),
      { initialProps: { content: 'hello world' } }
    )
    const postMessage = attachMockWebView(result.current)
    markReady(result.current)
    onChange.mockClear()
    postMessage.mockClear()

    sendFromWebView(result.current, {
      type: 'change',
      payload: { content: 'hello worl' }
    })
    expect(onChange).toHaveBeenCalledWith('hello worl')

    rerender({ content: 'hello world' })
    expect(postedMessages(postMessage).some((m) => m.type === 'setContent')).toBe(false)
  })

  it('does not push setContent after WebView deletes to empty while RN still has text', () => {
    const onChange = vi.fn()
    const { result, rerender } = renderHook(
      ({ content }) => useDiaryCodeMirrorBridge({ content, theme, onChange }),
      { initialProps: { content: '残留正文' } }
    )
    const postMessage = attachMockWebView(result.current)
    markReady(result.current)
    postMessage.mockClear()

    sendFromWebView(result.current, {
      type: 'change',
      payload: { content: '' }
    })
    expect(onChange).toHaveBeenCalledWith('')

    // pushSetContent 引用变化或父级重渲染时，空文档也不能被旧正文覆盖
    rerender({ content: '残留正文' })
    expect(postedMessages(postMessage).some((m) => m.type === 'setContent')).toBe(false)
  })

  it('does not suppress unrelated change after echo was consumed', () => {
    const onChange = vi.fn()
    const { result, rerender } = renderHook(
      ({ content }) => useDiaryCodeMirrorBridge({ content, theme, onChange }),
      { initialProps: { content: 'v1' } }
    )
    attachMockWebView(result.current)
    markReady(result.current)
    onChange.mockClear()

    rerender({ content: 'v2' })
    sendFromWebView(result.current, { type: 'change', payload: { content: 'v2' } })
    sendFromWebView(result.current, { type: 'change', payload: { content: 'v2 again' } })

    expect(onChange).toHaveBeenCalledOnce()
    expect(onChange).toHaveBeenCalledWith('v2 again')
  })
})

describe('useDiaryCodeMirrorBridge onWebViewMessage', () => {
  it('ignores malformed WebView payloads', () => {
    const onChange = vi.fn()
    const { result } = renderHook(() => useDiaryCodeMirrorBridge({ content: 'x', theme, onChange }))
    attachMockWebView(result.current)

    act(() => {
      result.current.onWebViewMessage({ nativeEvent: { data: '{bad json' } })
      result.current.onWebViewMessage({
        nativeEvent: { data: JSON.stringify({ type: 'setContent', payload: { content: 'nope' } }) }
      })
    })

    expect(onChange).not.toHaveBeenCalled()
    expect(parseDiaryCmFromWebViewMessage('{bad json')).toBeNull()
  })

  it('requests ready again when load ends before handshake', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useDiaryCodeMirrorBridge({ content: 'seed', theme }))
    const postMessage = attachMockWebView(result.current)

    act(() => {
      result.current.onWebViewLoadStart()
      result.current.onWebViewLoadEnd()
    })

    act(() => {
      vi.advanceTimersByTime(80)
    })

    expect(postedMessages(postMessage).some((m) => m.type === 'requestReady')).toBe(true)

    act(() => {
      vi.advanceTimersByTime(330)
    })

    expect(postedMessages(postMessage).some((m) => m.type === 'init')).toBe(true)
    vi.useRealTimers()
  })

  it('ignores bundle leak in change events', () => {
    const onChange = vi.fn()
    const { result } = renderHook(() =>
      useDiaryCodeMirrorBridge({ content: 'ok', theme, onChange })
    )
    attachMockWebView(result.current)
    markReady(result.current)
    onChange.mockClear()

    sendFromWebView(result.current, {
      type: 'change',
      payload: {
        content:
          'Object.defineProperty matchBefore createDiaryCodeMirror ReactNativeWebView ' +
          'x'.repeat(200)
      }
    })

    expect(onChange).not.toHaveBeenCalled()
  })

  it('forwards dismissKeyboard to onDismissKeyboard', () => {
    const onDismissKeyboard = vi.fn()
    const { result } = renderHook(() =>
      useDiaryCodeMirrorBridge({ content: 'x', theme, onDismissKeyboard })
    )
    attachMockWebView(result.current)

    act(() => {
      result.current.onWebViewMessage({
        nativeEvent: { data: JSON.stringify({ type: 'dismissKeyboard' }) }
      })
    })

    expect(onDismissKeyboard).toHaveBeenCalledOnce()
  })

  it('forwards confirmRequest to onConfirmRequest and can respond', () => {
    const onConfirmRequest = vi.fn(
      (_payload: { requestId: string }, respond: (confirmed: boolean) => void) => {
        respond(true)
      }
    )
    const { result } = renderHook(() =>
      useDiaryCodeMirrorBridge({ content: 'x', theme, onConfirmRequest })
    )
    const postMessage = attachMockWebView(result.current)
    markReady(result.current)

    act(() => {
      result.current.onWebViewMessage({
        nativeEvent: {
          data: JSON.stringify({
            type: 'confirmRequest',
            payload: {
              requestId: 'c1',
              message: '确定删除？'
            }
          })
        }
      })
    })

    expect(onConfirmRequest).toHaveBeenCalledOnce()
    expect(postedMessages(postMessage).some((m) => m.type === 'confirmResponse')).toBe(true)
  })

  it('notifies onDirty immediately on WebView dirty signal and blocks stale setContent push', () => {
    const onDirty = vi.fn()
    const { result, rerender } = renderHook(
      ({ content }) => useDiaryCodeMirrorBridge({ content, theme, onDirty }),
      { initialProps: { content: 'seed' } }
    )
    const postMessage = attachMockWebView(result.current)
    markReady(result.current)
    postMessage.mockClear()

    sendFromWebView(result.current, { type: 'dirty' })
    expect(onDirty).toHaveBeenCalledOnce()

    // WebView 已持有未刷新的草稿变更时，父级旧 content 重渲染不应反向覆盖编辑器
    rerender({ content: 'seed' })
    expect(postedMessages(postMessage).some((m) => m.type === 'setContent')).toBe(false)
  })

  it('flushes live WebView content via flushRequest/flushResponse before save or exit', async () => {
    const onChange = vi.fn()
    const onSelectionChange = vi.fn()
    const { result } = renderHook(() =>
      useDiaryCodeMirrorBridge({
        content: 'initial',
        theme,
        onChange,
        onSelectionChange
      })
    )
    const postMessage = attachMockWebView(result.current)
    markReady(result.current)
    postMessage.mockClear()
    onChange.mockClear()

    let resolvedContent: string | null = null
    let flushPromise!: Promise<string | null>
    act(() => {
      flushPromise = result.current.flushContent().then((val) => {
        resolvedContent = val
        return val
      })
    })

    const sent = postedMessages(postMessage)
    expect(sent).toHaveLength(1)
    expect(sent[0]?.type).toBe('flushRequest')
    const requestId =
      sent[0]?.type === 'flushRequest' ? sent[0].payload.requestId : 'missing-request-id'

    sendFromWebView(result.current, {
      type: 'flushResponse',
      payload: {
        requestId,
        content: 'initial + unflushed typing',
        selectionStart: 26,
        selectionEnd: 26
      }
    })

    await act(async () => {
      await flushPromise
    })

    expect(resolvedContent).toBe('initial + unflushed typing')
    expect(onChange).toHaveBeenCalledWith('initial + unflushed typing')
    expect(onSelectionChange).toHaveBeenCalledWith(26, 26)
  })

  it('posts wrapSelection and insertTimestamp commands directly to WebView', () => {
    const { result } = renderHook(() => useDiaryCodeMirrorBridge({ content: 'body', theme }))
    const postMessage = attachMockWebView(result.current)
    markReady(result.current)
    postMessage.mockClear()

    act(() => {
      result.current.wrapSelection('**', '**')
      result.current.insertTimestamp('14:35')
    })

    expect(postedMessages(postMessage)).toEqual([
      { type: 'wrapSelection', payload: { prefix: '**', suffix: '**' } },
      { type: 'insertTimestamp', payload: { hhmm: '14:35' } }
    ])
  })

  it('forces setContent into WebView when externalContentRevision increments during history restore even with shared prefix', async () => {
    const onChange = vi.fn()
    const basePrefix =
      '#日常 #复盘\n##### 08:30\n今天早晨在公园慢跑了五公里，阳光穿过树叶非常舒服。'
    const editedDraft = `${basePrefix}\n\n##### 22:10\n晚间临时补充了一段尚未保存的草稿内容。`
    const restoredVersion = `${basePrefix}\n\n##### 12:00\n中午整理了本周阅读笔记。`

    const { result, rerender } = renderHook(
      ({ content, externalContentRevision }) =>
        useDiaryCodeMirrorBridge({
          content,
          externalContentRevision,
          theme,
          onChange
        }),
      {
        initialProps: {
          content: basePrefix,
          externalContentRevision: 1
        }
      }
    )
    const postMessage = attachMockWebView(result.current)
    markReady(result.current)
    postMessage.mockClear()
    onChange.mockClear()

    // 模拟用户在 WebView 中编辑并打开历史弹窗前触发 flushContent
    sendFromWebView(result.current, {
      type: 'change',
      payload: { content: editedDraft }
    })
    rerender({ content: editedDraft, externalContentRevision: 1 })
    postMessage.mockClear()

    let flushPromise!: Promise<string>
    act(() => {
      flushPromise = result.current.flushContent()
    })
    const flushMsg = postedMessages(postMessage).find((m) => m.type === 'flushRequest')
    const reqId = flushMsg?.type === 'flushRequest' ? flushMsg.payload.requestId : 'req-1'
    sendFromWebView(result.current, {
      type: 'flushResponse',
      payload: {
        requestId: reqId,
        content: editedDraft,
        selectionStart: editedDraft.length,
        selectionEnd: editedDraft.length
      }
    })
    await act(async () => {
      await flushPromise
    })
    postMessage.mockClear()
    onChange.mockClear()

    // 模拟恢复同篇日记的早期历史版本（共享超过 32 字符前缀，乃至前缀包含关系）
    rerender({ content: restoredVersion, externalContentRevision: 2 })

    expect(postedMessages(postMessage)).toEqual([
      {
        type: 'setContent',
        payload: { content: restoredVersion, force: true }
      }
    ])

    // WebView 回传 setContent 同步后的相同文本回声应被抑制，不触发脏状态
    sendFromWebView(result.current, {
      type: 'change',
      payload: { content: restoredVersion }
    })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('forces setContent when restoring an earlier prefix/suffix snapshot after deleting content to empty', () => {
    const v1 = '#随笔\n今天完成了阶段性总结与计划梳理。'
    const { result, rerender } = renderHook(
      ({ content, externalContentRevision }) =>
        useDiaryCodeMirrorBridge({ content, externalContentRevision, theme }),
      { initialProps: { content: v1, externalContentRevision: 0 } }
    )
    const postMessage = attachMockWebView(result.current)
    markReady(result.current)

    // 用户将编辑器内容删空，随后通过历史记录恢复回 v1
    sendFromWebView(result.current, { type: 'change', payload: { content: '' } })
    rerender({ content: '', externalContentRevision: 0 })
    postMessage.mockClear()

    rerender({ content: v1, externalContentRevision: 1 })
    expect(postedMessages(postMessage)).toEqual([
      { type: 'setContent', payload: { content: v1, force: true } }
    ])
  })

  it('clears cached URLs and sends refreshAttachments when attachmentRefreshRevision increments', async () => {
    const resolveAttachmentUrl = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce('file:///cached/old.jpg')
      .mockResolvedValueOnce('file:///cached/new.jpg')

    const { result, rerender } = renderHook(
      ({ attachmentRefreshRevision }) =>
        useDiaryCodeMirrorBridge({
          content: '![a](attachment/a.jpg)',
          attachmentRefreshRevision,
          theme,
          resolveAttachmentUrl
        }),
      { initialProps: { attachmentRefreshRevision: 0 } }
    )
    const postMessage = attachMockWebView(result.current)
    markReady(result.current)
    postMessage.mockClear()

    // 首次解析并写入缓存
    sendFromWebView(result.current, {
      type: 'resolveUrlRequest',
      payload: { requestId: 'r1', srcRaw: 'attachment/a.jpg' }
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(resolveAttachmentUrl).toHaveBeenCalledTimes(1)
    postMessage.mockClear()

    // 同步完成递增 attachmentRefreshRevision：应清空缓存并向 WebView 发出 refreshAttachments
    rerender({ attachmentRefreshRevision: 1 })
    expect(postedMessages(postMessage)).toEqual([{ type: 'refreshAttachments' }])
    postMessage.mockClear()

    // 再次请求应穿透已清缓存重新调用 resolver
    sendFromWebView(result.current, {
      type: 'resolveUrlRequest',
      payload: { requestId: 'r2', srcRaw: 'attachment/a.jpg' }
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(resolveAttachmentUrl).toHaveBeenCalledTimes(2)
    expect(postedMessages(postMessage)).toEqual([
      {
        type: 'resolveUrlResponse',
        payload: { requestId: 'r2', url: 'file:///cached/new.jpg' }
      }
    ])
  })
})
