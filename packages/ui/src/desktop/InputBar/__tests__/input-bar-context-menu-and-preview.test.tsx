import React, { createRef } from 'react'
import { fireEvent, render, renderHook, screen, waitFor, act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockChatAttachment } from '@baishou/shared'
import { InputBar } from '../InputBar'
import {
  copyComposerSelection,
  cutComposerSelection,
  pasteIntoComposer,
  probeComposerClipboardCanPaste,
  readSelectionStateInComposer,
  selectAllInComposer
} from '../input-bar-clipboard.util'
import { InputBarComposerContextMenu } from '../InputBarComposerContextMenu'
import { InputBarAttachmentStrip } from '../InputBarAttachmentStrip'
import { useInputBarSend } from '../useInputBarSend'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, fallback?: string | { defaultValue?: string }) => {
        if (typeof fallback === 'string') return fallback
        if (fallback && typeof fallback === 'object' && fallback.defaultValue) {
          return fallback.defaultValue
        }
        return key
      }
    })
  }
})

vi.mock('../../Toast/useToast', () => ({
  useToast: () => ({
    showSuccess: vi.fn(),
    showError: vi.fn()
  })
}))

function mountComposer(text = ''): HTMLDivElement {
  const root = document.createElement('div')
  root.contentEditable = 'true'
  if (text) {
    root.appendChild(document.createTextNode(text))
  }
  document.body.appendChild(root)
  return root
}

describe('InputBar right-click context menu, image paste & pending attachment Lightbox', () => {
  const writeTextMock = vi.fn(async () => undefined)
  const readTextMock = vi.fn(async () => '')
  const readMock = vi.fn(async () => [] as ClipboardItem[])

  beforeEach(() => {
    writeTextMock.mockClear()
    readTextMock.mockReset()
    readMock.mockReset()
    if (typeof URL.createObjectURL !== 'function') {
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: vi.fn(() => 'blob:http://localhost/mock-paste-img')
      })
    } else {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:http://localhost/mock-paste-img')
    }
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: writeTextMock,
        readText: readTextMock,
        read: readMock
      }
    })
  })

  it('pastes screenshot image from clipboard via right-click Paste into addAttachments', async () => {
    const root = mountComposer('先写半句')
    const pngBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })
    readMock.mockResolvedValueOnce([
      {
        types: ['image/png'],
        getType: vi.fn(async () => pngBlob)
      } as unknown as ClipboardItem
    ])

    const addAttachments = vi.fn(async () => undefined)
    const onSnapshot = vi.fn()

    await pasteIntoComposer({
      root,
      savedRange: null,
      addAttachments,
      onSnapshot
    })

    expect(addAttachments).toHaveBeenCalledTimes(1)
    const files = addAttachments.mock.calls[0]?.[0] as File[]
    expect(files).toHaveLength(1)
    expect(files[0]!.type).toBe('image/png')
    expect(files[0]!.name).toMatch(/\.png$/)
    root.remove()
  })

  it('never throws addAttachments is not a function when HMR leaves addAttachments undefined', async () => {
    const root = mountComposer('')
    const pngBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })
    readMock.mockResolvedValueOnce([
      {
        types: ['image/png'],
        getType: vi.fn(async () => pngBlob)
      } as unknown as ClipboardItem
    ])

    let list: MockChatAttachment[] = []
    const setAttachments: React.Dispatch<React.SetStateAction<MockChatAttachment[]>> = (
      updater
    ) => {
      list = typeof updater === 'function' ? updater(list) : updater
    }

    await expect(
      pasteIntoComposer({
        root,
        savedRange: null,
        addAttachments: undefined,
        setAttachments,
        onSnapshot: vi.fn()
      })
    ).resolves.toBeUndefined()

    expect(list).toHaveLength(1)
    expect(list[0]?.isImage).toBe(true)
    root.remove()
  })

  it('supports Cut, Copy, plain-text Paste, Select All and clipboard state probing', async () => {
    const root = mountComposer('Hello BaiShou')
    const textNode = root.firstChild!
    const range = document.createRange()
    range.setStart(textNode, 0)
    range.setEnd(textNode, 5)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)

    const selState = readSelectionStateInComposer(root)
    expect(selState.hasSelection).toBe(true)
    expect(selState.selectedText).toBe('Hello')
    expect(selState.hasContent).toBe(true)

    await copyComposerSelection(selState.selectedText)
    expect(writeTextMock).toHaveBeenCalledWith('Hello')

    const snapshots: string[] = []
    await cutComposerSelection({
      root,
      savedRange: selState.range,
      selectedText: selState.selectedText,
      onSnapshot: (snap) => snapshots.push(snap.plainText)
    })
    expect(root.textContent).toBe(' BaiShou')
    expect(snapshots.at(-1)).toBe(' BaiShou')

    readMock.mockResolvedValueOnce([])
    readTextMock.mockResolvedValueOnce('Hi')
    const insertRange = document.createRange()
    insertRange.setStart(root.firstChild!, 0)
    insertRange.collapse(true)

    await pasteIntoComposer({
      root,
      savedRange: insertRange,
      addAttachments: vi.fn(async () => undefined),
      onSnapshot: (snap) => snapshots.push(snap.plainText)
    })
    expect(root.textContent).toBe('Hi BaiShou')

    selectAllInComposer(root)
    expect(window.getSelection()?.toString()).toBe('Hi BaiShou')

    readMock.mockResolvedValueOnce([])
    readTextMock.mockResolvedValueOnce('')
    expect(await probeComposerClipboardCanPaste()).toBe(false)

    root.remove()
  })

  it('renders composer context menu items with proper enabled/disabled states', async () => {
    readMock.mockResolvedValue([
      { types: ['image/png'], getType: vi.fn() } as unknown as ClipboardItem
    ])
    const editorRef = createRef<HTMLDivElement>()
    const root = mountComposer('')
    ;(editorRef as React.MutableRefObject<HTMLDivElement | null>).current = root

    render(
      <InputBarComposerContextMenu
        menu={{
          x: 120,
          y: 200,
          bounds: { left: 0, top: 0, right: 800, bottom: 600 },
          savedRange: null,
          selectedText: '',
          hasSelection: false,
          hasContent: false
        }}
        editorRef={editorRef}
        onClose={vi.fn()}
        onSnapshot={vi.fn()}
        addAttachments={vi.fn(async () => undefined)}
        t={(_k, fb) => fb || _k}
      />
    )

    const items = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('button.context-menu-item')
    )
    expect(items).toHaveLength(4)
    expect(items[0]!.disabled).toBe(true)
    expect(items[1]!.disabled).toBe(true)
    await waitFor(() => {
      expect(items[2]!.disabled).toBe(false)
    })
    expect(items[3]!.disabled).toBe(true)

    root.remove()
  })

  it('integrates real <InputBar attachmentIntake="companion" /> Ctrl+V + right-click paste + inline compact strip + Lightbox preview', async () => {
    const onSend = vi.fn(async () => true)
    const { container } = render(
      <InputBar isLoading={false} attachmentIntake="companion" onSend={onSend} />
    )

    const textbox = screen.getByRole('textbox')

    // 1. Ctrl+V 粘贴纯文本正常落入编辑器
    fireEvent.paste(textbox, {
      clipboardData: {
        items: [],
        files: [],
        getData: (type: string) => (type === 'text/plain' ? '测试粘贴文本' : '')
      }
    })
    expect(textbox.textContent).toContain('测试粘贴文本')

    // 2. Ctrl+V 粘贴截图文件：缩略图渲染在 .composerShell > .inputCard 内部上方
    const pastedPng = new File([new Uint8Array([137, 80, 78, 71])], 'ctrl-v-shot.png', {
      type: 'image/png'
    })
    fireEvent.paste(textbox, {
      clipboardData: {
        items: [
          {
            kind: 'file',
            type: 'image/png',
            getAsFile: () => pastedPng
          }
        ],
        files: [pastedPng],
        getData: () => ''
      }
    })

    const previewBtn = await screen.findByRole('button', { name: '预览图片：ctrl-v-shot.png' })
    const composerShell = container.querySelector('div[class*="composerShell"]')
    const inputCard = container.querySelector('div[class*="inputCard"]')
    expect(composerShell).not.toBeNull()
    expect(inputCard).not.toBeNull()
    expect(composerShell!.contains(previewBtn)).toBe(true)
    expect(inputCard!.contains(previewBtn)).toBe(true)

    // 3. 右键菜单「粘贴」截图同样正常进入内嵌缩略图条，绝不抛异常（probe + paste 会连续调用 clipboard.read）
    const menuPngBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })
    readMock.mockResolvedValue([
      {
        types: ['image/png'],
        getType: vi.fn(async () => menuPngBlob)
      } as unknown as ClipboardItem
    ])
    fireEvent.contextMenu(textbox, { clientX: 160, clientY: 260 })
    const pasteMenuBtn = await waitFor(() => {
      const btn = Array.from(
        document.body.querySelectorAll<HTMLButtonElement>('button.context-menu-item')
      ).find((el) => el.textContent?.includes('粘贴'))
      expect(btn).toBeTruthy()
      expect(btn!.disabled).toBe(false)
      return btn!
    })
    fireEvent.click(pasteMenuBtn)

    await waitFor(() => {
      expect(container.querySelectorAll('button[class*="attPreviewBtn"]').length).toBe(2)
    })

    // 4. 点击待发送图片缩略图同步打开 Lightbox 大图预览
    fireEvent.click(previewBtn)
    const modalImg = document.body.querySelector(
      '.image-preview-overlay img[alt="ctrl-v-shot.png"]'
    )
    expect(modalImg).not.toBeNull()
    expect(modalImg?.getAttribute('src')).toBe('blob:http://localhost/mock-paste-img')
  })

  it('opens Lightbox immediately for local physical path outside Vault without failing on IPC', async () => {
    ;(window as Window & { api?: unknown }).api = {
      attachment: {
        getFullImage: vi.fn(async () => null)
      }
    }
    const onRemove = vi.fn()
    render(
      <InputBarAttachmentStrip
        attachments={[
          {
            id: 'att-outside-vault',
            fileName: 'Snap #1.png',
            filePath: 'C:\\Users\\Demo\\Pictures\\Snap #1.png',
            isImage: false
          }
        ]}
        onRemove={onRemove}
      />
    )

    const previewBtn = screen.getByRole('button', { name: '预览图片：Snap #1.png' })
    await act(async () => {
      fireEvent.click(previewBtn)
    })

    const modalImg = document.body.querySelector('.image-preview-overlay img[alt="Snap #1.png"]')
    expect(modalImg).not.toBeNull()
    expect(modalImg?.getAttribute('src')).toBe('local:///C:/Users/Demo/Pictures/Snap%20%231.png')
  })

  it('allows sending image-only messages when composer text is empty', async () => {
    const onSend = vi.fn(async () => true)
    const onEmptySubmit = vi.fn()
    const editorRef = createRef<HTMLDivElement>()
    const htmlSnapshotRef = { current: '' }

    const { result } = renderHook(() =>
      useInputBarSend({
        editorRef,
        text: '',
        skillRefs: [],
        fileRefs: [],
        sendTextCache: '',
        attachments: [
          {
            id: 'only-img',
            fileName: 'only.png',
            filePath: 'blob:http://localhost/only',
            isImage: true
          }
        ],
        isSending: false,
        htmlSnapshotRef,
        addSkillRef: vi.fn(),
        createSkillScope: 'software',
        t: (_k, fb) => fb || '',
        allowSendWhileLoading: false,
        isLoading: false,
        composerBlocked: false,
        onSend,
        onEmptySubmit,
        searchMode: true,
        clearDraft: vi.fn(async () => undefined),
        setText: vi.fn(),
        setAttachments: vi.fn(),
        setSkillRefs: vi.fn(),
        setFileRefs: vi.fn(),
        setSendTextCache: vi.fn(),
        setSlashToken: vi.fn(),
        setMentionToken: vi.fn(),
        setSkillPickerOpen: vi.fn(),
        setMentionPickerOpen: vi.fn(),
        setComposerSyncHtml: vi.fn(),
        setComposerSyncKey: vi.fn(),
        setIsSending: vi.fn()
      })
    )

    await act(async () => {
      await result.current.sendComposer()
    })

    expect(onEmptySubmit).not.toHaveBeenCalled()
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(onSend.mock.calls[0]?.[0]).toBe('')
    expect(onSend.mock.calls[0]?.[1]).toHaveLength(1)
  })
})
