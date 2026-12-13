import { vi } from 'vitest'
import type { MockChatAttachment } from '@baishou/shared'

export function createFakeNativeInput(callbacks: { onFocus?: () => void; onBlur?: () => void }) {
  let focused = false
  return {
    isFocused: vi.fn(() => focused),
    focus: vi.fn(() => {
      if (focused) return
      focused = true
      callbacks.onFocus?.()
    }),
    blur: vi.fn(() => {
      if (!focused) return
      focused = false
      callbacks.onBlur?.()
    }),
    setNativeFocusedRaw: (next: boolean) => {
      focused = next
    }
  }
}

export function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

export const SAMPLE_IMAGE: MockChatAttachment = {
  id: 'img-sample-1',
  fileName: 'photo-1.jpg',
  filePath: 'file:///mock/photo-1.jpg',
  isImage: true,
  isPdf: false,
  isText: false,
  fileSize: 12345
}
