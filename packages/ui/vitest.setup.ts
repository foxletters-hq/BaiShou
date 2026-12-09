import '@testing-library/jest-dom'
import { cleanup } from '@testing-library/react'
import i18n from 'i18next'
import { afterAll, afterEach, vi } from 'vitest'

if (!i18n.isInitialized) {
  void i18n.init({
    lng: 'zh',
    fallbackLng: 'zh',
    resources: {},
    initImmediate: false
  })
}

/** codemirror-markdown-tables 检测 hover 能力 */
if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  window.matchMedia = (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false
  })
}

/** codemirror-markdown-tables 表格尺寸观测 */
if (typeof globalThis.ResizeObserver !== 'function') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as typeof ResizeObserver
}

afterEach(() => {
  cleanup()
})

afterAll(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  if (typeof window !== 'undefined') {
    window.localStorage?.clear()
    window.sessionStorage?.clear()
  }
  if (typeof document !== 'undefined') {
    document.body.innerHTML = ''
    document.documentElement.className = ''
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.removeAttribute('style')
  }
})
