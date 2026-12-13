import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetPath, mockGetVersion, mockWriteText } = vi.hoisted(() => ({
  mockGetPath: vi.fn(),
  mockGetVersion: vi.fn(() => '2.0.0'),
  mockWriteText: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    getPath: mockGetPath,
    getVersion: mockGetVersion,
    on: vi.fn()
  },
  clipboard: {
    writeText: mockWriteText
  },
  shell: {
    showItemInFolder: vi.fn()
  }
}))

import {
  appendDiagnosticLog,
  buildDiagnosticLogExportText,
  buildDiagnosticLogHeader,
  redactDesktopDiagnosticPaths,
  resetDesktopDiagnosticLogForTests
} from '../desktop-diagnostic-log.service'

describe('desktop-diagnostic-log.service <USER_HOME> & credential redaction', () => {
  let tmpRoot = ''
  let fakeHome = ''
  let fakeUserData = ''

  beforeEach(async () => {
    resetDesktopDiagnosticLogForTests()
    tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'bs-diag-svc-'))
    fakeHome = path.join(tmpRoot, 'CustomHome_Alice')
    fakeUserData = path.join(fakeHome, 'AppData', 'Roaming', 'baishou')
    await fs.promises.mkdir(fakeUserData, { recursive: true })

    mockGetPath.mockImplementation((name: string) => {
      if (name === 'home') return fakeHome
      if (name === 'userData') return fakeUserData
      if (name === 'desktop') return path.join(fakeHome, 'Desktop')
      return tmpRoot
    })
  })

  afterEach(async () => {
    resetDesktopDiagnosticLogForTests()
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      await fs.promises.rm(tmpRoot, { recursive: true, force: true })
    }
  })

  it('redacts userData and logsDir in buildDiagnosticLogHeader to <USER_HOME>', () => {
    const header = buildDiagnosticLogHeader(2)
    expect(header).toContain('userData: <USER_HOME>')
    expect(header).toContain('logsDir: <USER_HOME>')
    expect(header).toContain('baishou_logs')
    expect(header).not.toContain('CustomHome_Alice')
  })

  it('redacts custom home paths, standard OS home paths, API keys, and emails in exported log text and historical rotated files', async () => {
    const logsDir = path.join(fakeUserData, 'baishou_logs')
    await fs.promises.mkdir(logsDir, { recursive: true })
    await fs.promises.writeFile(
      path.join(logsDir, 'baishou_diagnostic.1.log'),
      `# BaiShouDiagnosticLogVersion: 1.5.9\n2026-11-27T00:00:00.000Z [WARN] legacy path=${fakeHome}/Vault email=user@example.com key=sk-proj-1234567890abcdef`,
      'utf8'
    )

    appendDiagnosticLog(
      'error',
      `Sync failed at C:\\Users\\Alice\\Documents\\Vault and ${fakeUserData}\\config.json`,
      { apiKey: 'secret-ai-key-42', webdavPassword: 'nas-password-99' }
    )

    const exported = await buildDiagnosticLogExportText()

    expect(exported).toContain('userData: <USER_HOME>')
    expect(exported).toContain('logsDir: <USER_HOME>')
    expect(exported).toContain('legacy path=<USER_HOME>/Vault')
    expect(exported).toContain('<USER_HOME>\\Documents\\Vault')
    expect(exported).toContain('<REDACTED_EMAIL>')
    expect(exported).not.toContain('CustomHome_Alice')
    expect(exported).not.toContain('Users\\Alice')
    expect(exported).not.toContain('user@example.com')
    expect(exported).not.toContain('1234567890abcdef')
    expect(exported).not.toContain('secret-ai-key-42')
    expect(exported).not.toContain('nas-password-99')
  })

  it('redactDesktopDiagnosticPaths handles forward slashes, backslashes, and JSON-escaped backslashes', () => {
    const custom = 'D:\\PrivateHome\\Alice'
    const sample =
      'raw=D:\\PrivateHome\\Alice\\Vault slash=D:/PrivateHome/Alice/Vault json="D:\\\\PrivateHome\\\\Alice\\\\Vault"'
    const redacted = redactDesktopDiagnosticPaths(sample, custom)
    expect(redacted).not.toContain('PrivateHome')
    expect(redacted).toContain('raw=<USER_HOME>\\Vault')
    expect(redacted).toContain('slash=<USER_HOME>/Vault')
    expect(redacted).toContain('json="<USER_HOME>\\\\Vault"')
  })
})
