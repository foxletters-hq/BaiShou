import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import React, { createRef } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockChatMessage } from '@baishou/shared'
import {
  computeUserSingleImageDimensions,
  USER_SINGLE_IMAGE_MAX_HEIGHT,
  USER_SINGLE_IMAGE_MAX_WIDTH
} from '../ChatAttachmentImage'
import { ChatBubbleUserRow } from '../ChatBubbleUserRow'
import {
  CHAT_ATTACHMENT_THUMB_SIZE,
  clearChatAttachmentImageCaches,
  resolveHiDpiChatThumbSize
} from '../chat-attachment-thumbnail.util'

const userAttCss = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../ChatBubbleUserAttachments.module.css'),
  'utf8'
)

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

function buildUserMessage(overrides: Partial<MockChatMessage>): MockChatMessage {
  return {
    id: 'msg-user-1',
    role: 'user',
    content: '',
    timestamp: new Date('2026-11-14T10:00:00Z'),
    ...overrides
  }
}

function renderUserRow(message: MockChatMessage) {
  return render(
    <ChatBubbleUserRow
      message={message}
      userProfile={{ nickname: 'DemoUser' }}
      isEditing={false}
      editedContent=""
      setEditedContent={vi.fn()}
      textareaRef={createRef<HTMLTextAreaElement>()}
      onEditorKeyDown={vi.fn()}
      onCancelEdit={vi.fn()}
      onSaveEdit={vi.fn()}
      hasResendEdit={false}
      onCopy={vi.fn()}
      t={(_k, fb) => fb}
    />
  )
}

describe('ChatBubble user standalone images & HiDPI thumbnail sizing', () => {
  beforeEach(() => {
    clearChatAttachmentImageCaches()
    ;(window as Window & { api?: unknown }).api = {
      attachment: {
        getThumbnail: vi.fn(
          async (_p: string, maxSize: number) => `data:image/png;base64,thumb_${maxSize}`
        ),
        getFullImage: vi.fn(async () => 'data:image/png;base64,full_hd_image')
      }
    }
  })

  it('computes sharp HiDPI thumbnail long-edge sizes instead of 96px', () => {
    expect(CHAT_ATTACHMENT_THUMB_SIZE).toBeGreaterThanOrEqual(320)
    expect(resolveHiDpiChatThumbSize(240, 1)).toBe(480)
    expect(resolveHiDpiChatThumbSize(240, 2)).toBe(480)
    expect(resolveHiDpiChatThumbSize(240, 3)).toBe(720)
  })

  it('sizes single user image tightly without cyclic min(..., 100%) right-side whitespace and shrinks card dimensions', () => {
    expect(USER_SINGLE_IMAGE_MAX_WIDTH).toBe(220)
    expect(USER_SINGLE_IMAGE_MAX_HEIGHT).toBe(168)
    expect(computeUserSingleImageDimensions(1920, 1080)).toEqual({ width: 220, height: 124 })
    expect(computeUserSingleImageDimensions(900, 1600)).toEqual({ width: 95, height: 168 })
    expect(computeUserSingleImageDimensions(120, 90)).toEqual({ width: 120, height: 90 })

    expect(userAttCss).toContain('width: fit-content;')
    expect(userAttCss).not.toContain('min(260px, 100%)')
    expect(userAttCss).not.toContain('min(220px, 100%)')
    expect(userAttCss).toContain('width: 100px;')
  })

  it('renders user image card ABOVE user text bubble, applies exact loaded dimensions, and opens HD Lightbox on click', async () => {
    const message = buildUserMessage({
      content: '试着把这种图写到日记里面',
      attachments: [
        {
          id: 'img-1',
          fileName: 'screenshot.png',
          filePath: 'D:/vault/Attachments/s1/screenshot.png',
          isImage: true
        }
      ]
    })

    const { container } = renderUserRow(message)

    const imgBtn = await screen.findByRole('button', { name: 'screenshot.png' })
    const textNode = screen.getByText('试着把这种图写到日记里面')

    const bubbleCard = textNode.closest('div[class*="userBubbleCard"]')
    expect(bubbleCard).not.toBeNull()
    expect(bubbleCard!.contains(imgBtn)).toBe(false)
    expect(
      Boolean(imgBtn.compareDocumentPosition(bubbleCard!) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)

    const imgEl = await waitFor(() => {
      const node = container.querySelector<HTMLImageElement>('img[alt="screenshot.png"]')
      expect(node).not.toBeNull()
      return node!
    })
    Object.defineProperty(imgEl, 'naturalWidth', { value: 900, configurable: true })
    Object.defineProperty(imgEl, 'naturalHeight', { value: 1600, configurable: true })
    fireEvent.load(imgEl)
    expect(imgEl.style.width).toBe('95px')
    expect(imgEl.style.height).toBe('168px')

    fireEvent.click(imgBtn)
    await waitFor(() => {
      const overlayImg = document.body.querySelector(
        '.image-preview-overlay img[alt="screenshot.png"]'
      )
      expect(overlayImg).not.toBeNull()
      expect(overlayImg?.getAttribute('src')).toBe('data:image/png;base64,full_hd_image')
    })
  })

  it('does NOT render an empty text bubble card when user sends image-only message', async () => {
    const message = buildUserMessage({
      content: '   ',
      attachments: [
        {
          id: 'img-only-1',
          fileName: 'photo1.png',
          filePath: 'D:/vault/Attachments/s1/photo1.png',
          isImage: true
        },
        {
          id: 'img-only-2',
          fileName: 'photo2.png',
          filePath: 'D:/vault/Attachments/s1/photo2.png',
          isImage: true
        }
      ]
    })

    const { container } = renderUserRow(message)

    expect(screen.getByRole('button', { name: 'photo1.png' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'photo2.png' })).toBeTruthy()
    await waitFor(() => {
      expect(container.querySelector('img[alt="photo1.png"]')).not.toBeNull()
      expect(container.querySelector('img[alt="photo2.png"]')).not.toBeNull()
    })
    expect(container.querySelector('div[class*="userBubbleCard"]')).toBeNull()
  })
})
