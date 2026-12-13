import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { usePricingStatus } from '../usePricingStatus'

const showWarningMock = vi.fn()
const showErrorMock = vi.fn()
const showSuccessMock = vi.fn()

vi.mock('@baishou/ui', () => ({
  toast: {
    showWarning: (...args: unknown[]) => showWarningMock(...args),
    showError: (...args: unknown[]) => showErrorMock(...args),
    showSuccess: (...args: unknown[]) => showSuccessMock(...args)
  }
}))

const mockT = ((_key: string, fallback?: string) => fallback ?? _key) as unknown as TFunction

describe('usePricingStatus', () => {
  beforeEach(() => {
    showWarningMock.mockReset()
    showErrorMock.mockReset()
    showSuccessMock.mockReset()
  })

  afterEach(() => {
    delete (window as any).electron
  })

  it('never shows warning toast on boot even when remote models.dev fetch failed', async () => {
    const invoke = vi.fn(async (channel: string) => {
      if (channel === 'pricing:get-status') {
        return {
          lastUpdated: '2026-11-14T04:00:00.000Z',
          hasPrices: true,
          loadFailed: true,
          pricingSource: 'bundled',
          contextWindows: { 'gpt-4o': 128_000 }
        }
      }
      return undefined
    })
    ;(window as any).electron = { ipcRenderer: { invoke, on: vi.fn() } }

    const { result } = renderHook(() => usePricingStatus(mockT))

    await waitFor(() => {
      expect(result.current.pricingLastUpdated).toBeInstanceOf(Date)
    })

    expect(showWarningMock).not.toHaveBeenCalled()
    expect(showErrorMock).not.toHaveBeenCalled()
  })

  it('stays silent on boot if pricing:get-status IPC throws', async () => {
    const invoke = vi.fn(async () => {
      throw new Error('IPC channel busy')
    })
    ;(window as any).electron = { ipcRenderer: { invoke, on: vi.fn() } }

    renderHook(() => usePricingStatus(mockT))
    await act(async () => {
      await Promise.resolve()
    })

    expect(showWarningMock).not.toHaveBeenCalled()
    expect(showErrorMock).not.toHaveBeenCalled()
  })

  it('shows offline fallback feedback only when user manually clicks refresh and network fails', async () => {
    const invoke = vi.fn(async (channel: string) => {
      if (channel === 'pricing:get-status') {
        return {
          lastUpdated: '2026-11-14T04:00:00.000Z',
          hasPrices: true,
          loadFailed: false,
          pricingSource: 'bundled'
        }
      }
      if (channel === 'pricing:refresh') {
        return {
          success: false,
          lastUpdated: '2026-11-14T04:00:00.000Z',
          loadFailed: true,
          hasPrices: true,
          pricingSource: 'bundled'
        }
      }
      return undefined
    })
    ;(window as any).electron = { ipcRenderer: { invoke, on: vi.fn() } }

    const { result } = renderHook(() => usePricingStatus(mockT))
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('pricing:get-status'))

    let refreshRes: { success: boolean; error?: string } | undefined
    await act(async () => {
      refreshRes = await result.current.handleRefreshPricing()
    })

    expect(refreshRes?.success).toBe(false)
    expect(refreshRes?.error).toContain('继续使用内置/本地缓存价格表')
    expect(showErrorMock).toHaveBeenCalledTimes(1)
    expect(showWarningMock).not.toHaveBeenCalled()
  })

  it('updates pricingLastUpdated and shows success toast when manual refresh succeeds', async () => {
    const refreshedIso = '2026-11-14T05:30:00.000Z'
    const invoke = vi.fn(async (channel: string) => {
      if (channel === 'pricing:get-status') {
        return {
          lastUpdated: '2026-11-14T04:00:00.000Z',
          hasPrices: true,
          loadFailed: false,
          pricingSource: 'bundled'
        }
      }
      if (channel === 'pricing:refresh') {
        return {
          success: true,
          lastUpdated: refreshedIso,
          loadFailed: false,
          hasPrices: true,
          pricingSource: 'remote'
        }
      }
      return undefined
    })
    ;(window as any).electron = { ipcRenderer: { invoke, on: vi.fn() } }

    const { result } = renderHook(() => usePricingStatus(mockT))
    await waitFor(() => expect(result.current.pricingLastUpdated).not.toBeNull())

    await act(async () => {
      const res = await result.current.handleRefreshPricing()
      expect(res.success).toBe(true)
    })

    expect(result.current.pricingLastUpdated?.toISOString()).toBe(refreshedIso)
    expect(showSuccessMock).toHaveBeenCalledTimes(1)
  })
})
