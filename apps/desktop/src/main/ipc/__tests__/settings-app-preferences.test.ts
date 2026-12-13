import { beforeEach, describe, expect, it, vi } from 'vitest'

const { storeState, settingsManagerMock } = vi.hoisted(() => {
  const state: { value: Record<string, unknown> | null } = { value: null }
  return {
    storeState: state,
    settingsManagerMock: {
      get: vi.fn(async (key: string) => {
        if (key !== 'settings') return null
        return state.value ? { ...state.value } : null
      }),
      set: vi.fn(async (key: string, nextValue: Record<string, unknown>) => {
        if (key === 'settings') {
          // 模拟轻微异步写盘以验证并发 patch 不会互相覆盖
          await Promise.resolve()
          state.value = { ...nextValue }
        }
      })
    }
  }
})

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn()
  }
}))

vi.mock('../settings.ipc', () => ({
  settingsManager: settingsManagerMock
}))

import { patchAppSettingsInMain } from '../settings-app.ipc'

describe('patchAppSettingsInMain', () => {
  beforeEach(() => {
    storeState.value = null
    vi.clearAllMocks()
  })

  it('merges preferences into settings key and skips disk writes when values are unchanged', async () => {
    const first = await patchAppSettingsInMain({
      themeMode: 'dark',
      themeColor: '#FF6B6B',
      seedColor: '#FF6B6B',
      fontSizeLevel: 3
    })
    expect(first).toBe(true)
    expect(settingsManagerMock.set).toHaveBeenCalledTimes(1)
    expect(storeState.value).toEqual({
      themeMode: 'dark',
      themeColor: '#FF6B6B',
      seedColor: '#FF6B6B',
      fontSizeLevel: 3
    })

    // 重复写入相同值时不得再次调用 settingsManager.set，防止脏盘触发同步回环
    const second = await patchAppSettingsInMain({
      themeMode: 'dark',
      seedColor: '#FF6B6B'
    })
    expect(second).toBe(false)
    expect(settingsManagerMock.set).toHaveBeenCalledTimes(1)
  })

  it('serializes concurrent patches so rapid preference changes do not lose updates', async () => {
    const [r1, r2, r3] = await Promise.all([
      patchAppSettingsInMain({ themeMode: 'light' }),
      patchAppSettingsInMain({ themeColor: '#6BCB77', seedColor: '#6BCB77' }),
      patchAppSettingsInMain({ language: 'en', showTopBarVaultSwitcher: true })
    ])

    expect([r1, r2, r3]).toEqual([true, true, true])
    expect(storeState.value).toEqual({
      themeMode: 'light',
      themeColor: '#6BCB77',
      seedColor: '#6BCB77',
      language: 'en',
      showTopBarVaultSwitcher: true
    })
  })
})
