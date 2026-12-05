import { describe, it, expect, vi, beforeEach } from 'vitest'
import { join } from 'path'

const appMock = vi.hoisted(() => ({
  isPackaged: false,
  name: '',
  paths: {
    appData: '/mock/AppData/Roaming',
    userData: '/mock/AppData/Roaming/Electron'
  },
  commandLine: {
    switches: new Set<string>(),
    hasSwitch: vi.fn((name: string) => appMock.commandLine.switches.has(name))
  },
  setName: vi.fn((name: string) => {
    appMock.name = name
  }),
  setPath: vi.fn((key: string, value: string) => {
    if (key === 'userData') {
      appMock.paths.userData = value
    }
  }),
  getPath: vi.fn((key: string) => {
    return appMock.paths[key as keyof typeof appMock.paths] ?? `/mock/${key}`
  })
}))

vi.mock('electron', () => ({
  app: appMock
}))

describe('configureDesktopAppIdentity', () => {
  beforeEach(() => {
    vi.resetModules()
    appMock.isPackaged = false
    appMock.name = ''
    appMock.paths.userData = '/mock/AppData/Roaming/Electron'
    appMock.commandLine.switches.clear()
    appMock.setName.mockClear()
    appMock.setPath.mockClear()
    appMock.getPath.mockClear()
  })

  it('uses isolated userData and dev display name when not packaged', async () => {
    await import('../app-identity')

    expect(appMock.setName).toHaveBeenCalledWith('白守 Dev')
    expect(appMock.setPath).toHaveBeenCalledWith(
      'userData',
      join('/mock/AppData/Roaming', '白守 Dev')
    )
  })

  it('keeps stable identity when packaged', async () => {
    appMock.isPackaged = true
    await import('../app-identity')

    expect(appMock.setName).toHaveBeenCalledWith('白守')
    expect(appMock.setPath).not.toHaveBeenCalled()
  })

  it('preserves explicit --user-data-dir switch instead of overriding userData to appData', async () => {
    appMock.commandLine.switches.add('user-data-dir')
    appMock.paths.userData = '/tmp/isolated-e2e-userdata'
    await import('../app-identity')

    expect(appMock.setName).toHaveBeenCalledWith('白守 Dev')
    expect(appMock.setPath).not.toHaveBeenCalled()
    expect(appMock.paths.userData).toBe('/tmp/isolated-e2e-userdata')
  })

  it('enables sandbox showcase mode only when unpackaged, --user-data-dir is explicit, and BAISHOU_E2E_SHOWCASE=1', async () => {
    const mod = await import('../app-identity')

    expect(mod.isSandboxShowcaseMode({ BAISHOU_E2E_SHOWCASE: '1' }, ['electron'])).toBe(false)
    expect(mod.isSandboxShowcaseMode({}, ['electron', '--user-data-dir=/tmp/sbx'])).toBe(false)
    expect(
      mod.isSandboxShowcaseMode({ BAISHOU_E2E_SHOWCASE: '1' }, [
        'electron',
        '--user-data-dir=/tmp/sbx'
      ])
    ).toBe(true)

    appMock.isPackaged = true
    expect(
      mod.isSandboxShowcaseMode({ BAISHOU_E2E_SHOWCASE: '1' }, [
        'electron',
        '--user-data-dir=/tmp/sbx'
      ])
    ).toBe(false)
  })

  it('centers, restores, and pins window always-on-top in applySandboxShowcaseWindow', async () => {
    const mod = await import('../app-identity')
    const winMock = {
      isDestroyed: vi.fn(() => false),
      isMinimized: vi.fn(() => true),
      restore: vi.fn(),
      setSize: vi.fn(),
      center: vi.fn(),
      setAlwaysOnTop: vi.fn(),
      show: vi.fn(),
      moveTop: vi.fn(),
      focus: vi.fn()
    }

    expect(mod.applySandboxShowcaseWindow(winMock)).toBe(true)
    expect(winMock.restore).toHaveBeenCalledTimes(1)
    expect(winMock.setSize).toHaveBeenCalledWith(
      mod.SHOWCASE_WINDOW_WIDTH,
      mod.SHOWCASE_WINDOW_HEIGHT
    )
    expect(winMock.center).toHaveBeenCalledTimes(1)
    expect(winMock.setAlwaysOnTop).toHaveBeenCalledWith(true, 'floating')
    expect(winMock.show).toHaveBeenCalledTimes(1)
    expect(winMock.moveTop).toHaveBeenCalledTimes(1)
    expect(winMock.focus).toHaveBeenCalledTimes(1)
  })
})
