import React from 'react'
import * as rtl from '@testing-library/react'
import * as routerDom from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ipcBus = vi.hoisted(() => {
  type Listener = (_evt: unknown, ...payload: unknown[]) => void
  const table = new Map<string, Set<Listener>>()
  const sentMessages: Array<{ channel: string; payload: unknown[] }> = []
  let maximizedFlag = false

  const emitToRenderer = (channel: string, ...payload: unknown[]): void => {
    const subscribers = table.get(channel)
    if (!subscribers) return
    for (const fn of Array.from(subscribers)) {
      fn({}, ...payload)
    }
  }

  return {
    getMaximized: () => maximizedFlag,
    setMaximized: (next: boolean) => {
      maximizedFlag = next
    },
    sentMessages,
    emitToRenderer,
    subscriberCount: (channel: string) => table.get(channel)?.size ?? 0,
    reset: () => {
      table.clear()
      sentMessages.length = 0
      maximizedFlag = false
    },
    ipcRendererStub: {
      on: (channel: string, fn: Listener) => {
        const bucket = table.get(channel) ?? new Set<Listener>()
        bucket.add(fn)
        table.set(channel, bucket)
      },
      off: (channel: string, fn: Listener) => {
        table.get(channel)?.delete(fn)
      },
      send: (channel: string, ...payload: unknown[]) => {
        sentMessages.push({ channel, payload })
        if (channel === 'window:getMaximized') {
          emitToRenderer('window:maximized-changed', maximizedFlag)
        }
      },
      invoke: vi.fn()
    }
  }
})

vi.mock('electron', () => ({
  ipcRenderer: ipcBus.ipcRendererStub,
  webFrame: { setZoomFactor: vi.fn(), getZoomFactor: () => 1 }
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallbackText?: string) => fallbackText ?? key
  })
}))

vi.mock('@baishou/shared', () => ({
  isIncrementalSyncReady: () => false
}))

vi.mock('@baishou/store', () => ({
  useSettingsStore: <T,>(selector: (s: { showTopBarVaultSwitcher: boolean }) => T): T =>
    selector({ showTopBarVaultSwitcher: false })
}))

vi.mock('@baishou/ui', () => {
  const EmptyStub = (): null => null
  return {
    IncrementalSyncPanel: EmptyStub,
    WorkspaceScopeHelpTooltip: EmptyStub
  }
})

vi.mock('../../../hooks/useOrchestratedSync', () => ({
  useOrchestratedSync: () => ({
    isSyncing: false,
    isPlanning: false,
    progress: null,
    progressPercent: 0,
    startSync: vi.fn(),
    runBackgroundOfficialCloudSync: vi.fn()
  })
}))

vi.mock('../../../lib/vault-runtime.util', () => {
  const noop = vi.fn()
  return { switchActiveVault: noop, persistActiveVaultName: noop }
})

vi.mock('../../../features/agent/AgentGatePendingDrawer', () => {
  const NullSlot = (): null => null
  return {
    AgentGatePendingBadgeButton: NullSlot,
    AgentGatePendingDrawer: NullSlot
  }
})

import { systemApi } from '../../../../../preload/system.api'
import { TitleBar } from '../index'

function locateControlByTooltip(root: HTMLElement, tooltip: string): HTMLButtonElement {
  const buttons = Array.from(root.querySelectorAll('button'))
  const matched = buttons.find((btn) => btn.getAttribute('title') === tooltip)
  if (!matched) {
    throw new Error(`Window button not found for tooltip: ${tooltip}`)
  }
  return matched
}

describe('Desktop TitleBar window frame state & controls', () => {
  beforeEach(() => {
    ipcBus.reset()
    Reflect.set(window, 'api', {
      window: systemApi.window,
      vault: {
        list: async () => [{ name: 'MainVault' }],
        getActive: async () => ({ name: 'MainVault' })
      },
      incrementalSync: {
        getConfig: async () => null
      }
    })
  })

  afterEach(() => {
    rtl.cleanup()
    Reflect.deleteProperty(window, 'api')
  })

  async function renderWelcomeBar(useStrictWrapper = false) {
    const element = (
      <routerDom.MemoryRouter initialEntries={['/welcome']}>
        <TitleBar />
      </routerDom.MemoryRouter>
    )
    const rendered = rtl.render(
      useStrictWrapper ? <React.StrictMode>{element}</React.StrictMode> : element
    )
    await rtl.act(async () => {
      await Promise.resolve()
    })
    return rendered
  }

  it('renders the square maximize glyph when window starts unmaximized', async () => {
    ipcBus.setMaximized(false)
    const { container } = await renderWelcomeBar()
    const button = locateControlByTooltip(container, '最大化')
    expect(button.querySelector('svg')?.classList.contains('lucide-square')).toBe(true)
  })

  it('renders the copy/restore glyph when window starts maximized', async () => {
    ipcBus.setMaximized(true)
    const { container } = await renderWelcomeBar()
    const button = locateControlByTooltip(container, '还原')
    expect(button.querySelector('svg')?.classList.contains('lucide-copy')).toBe(true)
  })

  it('switches tooltip and icon whenever main process broadcasts maximize transitions', async () => {
    const { container } = await renderWelcomeBar()
    expect(locateControlByTooltip(container, '最大化')).toBeDefined()

    rtl.act(() => {
      ipcBus.emitToRenderer('window:maximized-changed', true)
    })
    const restoreButton = locateControlByTooltip(container, '还原')
    expect(restoreButton.querySelector('svg')?.classList.contains('lucide-copy')).toBe(true)

    rtl.act(() => {
      ipcBus.emitToRenderer('window:maximized-changed', false)
    })
    const maximizeButton = locateControlByTooltip(container, '最大化')
    expect(maximizeButton.querySelector('svg')?.classList.contains('lucide-square')).toBe(true)
  })

  it('sends window:toggleMaximize in both normal and maximized states', async () => {
    const { container } = await renderWelcomeBar()
    ipcBus.sentMessages.length = 0

    rtl.fireEvent.click(locateControlByTooltip(container, '最大化'))
    expect(ipcBus.sentMessages.map((m) => m.channel)).toEqual(['window:toggleMaximize'])

    rtl.act(() => {
      ipcBus.emitToRenderer('window:maximized-changed', true)
    })
    ipcBus.sentMessages.length = 0

    rtl.fireEvent.click(locateControlByTooltip(container, '还原'))
    expect(ipcBus.sentMessages.map((m) => m.channel)).toEqual(['window:toggleMaximize'])
  })

  it('keeps exactly one active IPC listener under StrictMode and removes it on unmount', async () => {
    const { unmount } = await renderWelcomeBar(true)
    expect(ipcBus.subscriberCount('window:maximized-changed')).toBe(1)

    unmount()
    expect(ipcBus.subscriberCount('window:maximized-changed')).toBe(0)
  })
})
