import '@testing-library/jest-dom/vitest'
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

// react-dom@19 在 jsdom unmount 时需要访问 window
if (typeof window === 'undefined') {
  ;(globalThis as unknown as { window: typeof globalThis }).window = globalThis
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
