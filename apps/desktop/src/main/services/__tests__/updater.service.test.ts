import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { UpdateStatus } from '../updater.types'
import { UpdateTimeoutError, UpdateCheckError } from '../updater.errors'

const electronAppMock = vi.hoisted(() => ({
  getVersion: vi.fn(() => 'v1.0.4'),
  isPackaged: false
}))

const channelMock = vi.hoisted(() => ({
  fetchReleaseChannelManifest: vi.fn(),
  isAppVersionNewer: vi.fn((latest: string, current: string) => latest > current),
  releaseTagToPageUrl: vi.fn((tag: string) => `https://github.com/example/releases/tag/${tag}`)
}))

const shellMock = vi.hoisted(() => ({
  openExternal: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('electron-updater', () => ({
  autoUpdater: {
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn(),
    on: vi.fn(),
    removeAllListeners: vi.fn(),
    autoDownload: false,
    autoInstallOnAppQuit: false,
    logger: null,
    currentVersion: 'v1.0.4'
  }
}))

vi.mock('electron', () => ({
  app: electronAppMock,
  shell: shellMock,
  BrowserWindow: {
    getAllWindows: vi.fn(() => [])
  }
}))

vi.mock('@baishou/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@baishou/shared')>()
  return {
    ...actual,
    fetchReleaseChannelManifest: channelMock.fetchReleaseChannelManifest,
    isAppVersionNewer: channelMock.isAppVersionNewer,
    releaseTagToPageUrl: channelMock.releaseTagToPageUrl
  }
})

vi.mock('../../../app-version', () => ({
  APP_VERSION: 'v1.0.4',
  APP_VERSION_NUMBER: '1.0.4'
}))

describe('UpdaterService', () => {
  let updaterService: any
  let mockAutoUpdater: any

  beforeEach(async () => {
    vi.clearAllMocks()
    channelMock.isAppVersionNewer.mockImplementation(
      (latest: string, current: string) => latest > current
    )
    const { autoUpdater } = await import('electron-updater')
    mockAutoUpdater = autoUpdater

    const { UpdaterService } = await import('../updater.service')
    updaterService = new UpdaterService()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  describe('getCurrentVersion', () => {
    it('should return current version', () => {
      const version = updaterService.getCurrentVersion()
      expect(version).toBe('v1.0.4')
    })
  })

  describe('checkForUpdates', () => {
    beforeEach(() => {
      electronAppMock.isPackaged = true
    })

    it('should return hasUpdate true when channel has newer windows build', async () => {
      channelMock.fetchReleaseChannelManifest.mockResolvedValue({
        windows: {
          version: '2.0.0',
          tag: 'desktop/v2.0.0',
          downloadUrl: 'https://example.com/setup.exe',
          artifact: 'BaiShou-Windows-Setup.exe'
        }
      })
      channelMock.isAppVersionNewer.mockReturnValue(true)

      const result = await updaterService.checkForUpdates()

      expect(result.hasUpdate).toBe(true)
      expect(result.updateInfo?.version).toBe('2.0.0')
      expect(result.updateInfo?.releaseUrl).toBe('https://example.com/setup.exe')
      expect(mockAutoUpdater.checkForUpdates).not.toHaveBeenCalled()
    })

    it('should return hasUpdate false when channel windows is up to date', async () => {
      channelMock.fetchReleaseChannelManifest.mockResolvedValue({
        windows: {
          version: '1.0.4',
          tag: 'desktop/v1.0.4',
          downloadUrl: 'https://example.com/setup.exe',
          artifact: 'BaiShou-Windows-Setup.exe'
        }
      })
      channelMock.isAppVersionNewer.mockReturnValue(false)

      const result = await updaterService.checkForUpdates()

      expect(result.hasUpdate).toBe(false)
      expect(result.updateInfo).toBeNull()
    })

    it('falls back to electron-updater when channel fetch fails', async () => {
      channelMock.fetchReleaseChannelManifest.mockRejectedValue(new Error('Network error'))

      mockAutoUpdater.checkForUpdates.mockResolvedValue({
        isUpdateAvailable: true,
        updateInfo: {
          version: '2.0.0',
          releaseNotes: 'New features',
          releaseDate: '2026-05-13'
        }
      })

      const result = await updaterService.checkForUpdates()

      expect(result.hasUpdate).toBe(true)
      expect(mockAutoUpdater.checkForUpdates).toHaveBeenCalled()
    })

    it('should throw UpdateTimeoutError when check times out', async () => {
      channelMock.fetchReleaseChannelManifest.mockImplementation(
        () => new Promise((resolve) => setTimeout(resolve, 15000))
      )

      await expect(updaterService.checkForUpdates()).rejects.toThrow(UpdateTimeoutError)
    }, 15000)

    it('should throw UpdateCheckError when electron fallback fails', async () => {
      channelMock.fetchReleaseChannelManifest.mockRejectedValue(new Error('Network error'))
      mockAutoUpdater.checkForUpdates.mockRejectedValue(new Error('Network error'))

      await expect(updaterService.checkForUpdates()).rejects.toThrow(UpdateCheckError)
    })
  })

  describe('downloadUpdate', () => {
    it('opens channel download url in browser when available', async () => {
      electronAppMock.isPackaged = true
      channelMock.fetchReleaseChannelManifest.mockResolvedValue({
        windows: {
          version: '2.0.0',
          tag: 'desktop/v2.0.0',
          downloadUrl: 'https://example.com/setup.exe',
          artifact: 'BaiShou-Windows-Setup.exe'
        }
      })
      channelMock.isAppVersionNewer.mockReturnValue(true)

      await updaterService.checkForUpdates()
      await updaterService.downloadUpdate()

      expect(shellMock.openExternal).toHaveBeenCalledWith('https://example.com/setup.exe')
      expect(mockAutoUpdater.downloadUpdate).not.toHaveBeenCalled()
    })

    it('opens fallback release url in browser when no channel download url', async () => {
      await updaterService.downloadUpdate()

      expect(shellMock.openExternal).toHaveBeenCalledWith(expect.stringContaining('releases/tag/v'))
      expect(mockAutoUpdater.downloadUpdate).not.toHaveBeenCalled()
    })

    it('should throw UpdateCheckError when opening url fails', async () => {
      shellMock.openExternal.mockRejectedValueOnce(new Error('Browser failed to launch'))

      await expect(updaterService.downloadUpdate()).rejects.toThrow(UpdateCheckError)
    })
  })

  describe('quitAndInstall', () => {
    it('should call autoUpdater.quitAndInstall', () => {
      updaterService.quitAndInstall()

      expect(mockAutoUpdater.quitAndInstall).toHaveBeenCalledWith(true, true)
    })
  })

  describe('setAutoCheck, getAutoCheck and checkOnBootIfEnabled', () => {
    let tempDir: string
    let configFilePath: string

    beforeEach(() => {
      tempDir = mkdtempSync(join(tmpdir(), 'baishou-updater-test-'))
      configFilePath = join(tempDir, 'updater_config.json')
    })

    afterEach(() => {
      rmSync(tempDir, { recursive: true, force: true })
    })

    it('defaults to true when config file does not exist or is malformed', async () => {
      const { UpdaterService } = await import('../updater.service')
      const freshService = new UpdaterService({ configFilePath })
      expect(freshService.getAutoCheck()).toBe(true)

      writeFileSync(configFilePath, '{invalid json', 'utf-8')
      const malformedService = new UpdaterService({ configFilePath })
      expect(malformedService.getAutoCheck()).toBe(true)
    })

    it('persists autoCheck state to disk and reloads across UpdaterService instances', async () => {
      const { UpdaterService } = await import('../updater.service')
      const serviceA = new UpdaterService({ configFilePath })
      expect(serviceA.getAutoCheck()).toBe(true)

      serviceA.setAutoCheck(false)
      expect(serviceA.getAutoCheck()).toBe(false)
      expect(JSON.parse(readFileSync(configFilePath, 'utf-8'))).toEqual({ autoCheck: false })

      const serviceB = new UpdaterService({ configFilePath })
      expect(serviceB.getAutoCheck()).toBe(false)

      serviceB.setAutoCheck(true)
      const serviceC = new UpdaterService({ configFilePath })
      expect(serviceC.getAutoCheck()).toBe(true)
    })

    it('skips boot update check when autoCheck is false and checks when autoCheck is true', async () => {
      electronAppMock.isPackaged = true
      channelMock.fetchReleaseChannelManifest.mockResolvedValue({
        windows: {
          version: '2.0.0',
          tag: 'desktop/v2.0.0',
          downloadUrl: 'https://example.com/setup.exe',
          artifact: 'BaiShou-Windows-Setup.exe'
        }
      })
      channelMock.isAppVersionNewer.mockReturnValue(true)

      const { UpdaterService } = await import('../updater.service')
      const service = new UpdaterService({ configFilePath })
      service.setAutoCheck(false)

      const skippedResult = await service.checkOnBootIfEnabled()
      expect(skippedResult).toBeNull()
      expect(channelMock.fetchReleaseChannelManifest).not.toHaveBeenCalled()
      expect(mockAutoUpdater.checkForUpdates).not.toHaveBeenCalled()

      service.setAutoCheck(true)
      const checkedResult = await service.checkOnBootIfEnabled()
      expect(checkedResult?.hasUpdate).toBe(true)
      expect(channelMock.fetchReleaseChannelManifest).toHaveBeenCalledTimes(1)
    })
  })

  describe('event listeners', () => {
    it('should register event listeners on initialization', () => {
      expect(mockAutoUpdater.on).toHaveBeenCalledWith('update-available', expect.any(Function))
      expect(mockAutoUpdater.on).toHaveBeenCalledWith('update-not-available', expect.any(Function))
      expect(mockAutoUpdater.on).toHaveBeenCalledWith('error', expect.any(Function))
    })

    it('should emit status change events', () => {
      const statusChangeHandler = vi.fn()
      updaterService.onStatusChange(statusChangeHandler)

      const updateAvailableCallback = mockAutoUpdater.on.mock.calls.find(
        (call: any[]) => call[0] === 'update-available'
      )?.[1]

      if (updateAvailableCallback) {
        updateAvailableCallback({
          version: '2.0.0',
          releaseNotes: 'New features',
          releaseDate: '2026-05-13'
        })

        expect(statusChangeHandler).toHaveBeenCalledWith({
          status: UpdateStatus.AVAILABLE,
          updateInfo: expect.objectContaining({
            version: '2.0.0'
          })
        })
      }
    })
  })
})
