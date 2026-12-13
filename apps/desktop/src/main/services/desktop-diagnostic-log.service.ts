import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { app, clipboard, shell } from 'electron'
import { redactBaiShouDiagnosticText } from '@baishou/shared'
import {
  DIAGNOSTIC_MAX_EXPORT_BYTES,
  DIAGNOSTIC_MAX_FILE_BYTES,
  DIAGNOSTIC_MAX_MEMORY_ENTRIES,
  DIAGNOSTIC_MAX_ROTATED_FILES,
  DIAGNOSTIC_RETENTION_MAX_AGE_MS,
  DiagnosticLogBuffer,
  assembleDiagnosticExportChunks,
  buildDiagnosticExportFileName,
  formatDiagnosticLogEntry,
  getRotatedDiagnosticLogFileName,
  isDiagnosticLogExpired,
  parseRotatedDiagnosticLogIndex,
  serializeDiagnosticArgs,
  shouldRotateDiagnosticLog,
  trimDiagnosticText,
  type DiagnosticLogLevel
} from './desktop-diagnostic-log.util'

export { buildDiagnosticExportFileName }

const LOG_FILENAME = 'baishou_diagnostic.log'
const LOG_VERSION_MARKER = '# BaiShouDiagnosticLogVersion: '
const FLUSH_DEBOUNCE_MS = 250

const buffer = new DiagnosticLogBuffer(DIAGNOSTIC_MAX_MEMORY_ENTRIES)
let persistedTail = ''
let flushTimer: ReturnType<typeof setTimeout> | undefined
let captureInstalled = false
let lastPersistError: string | undefined
let capturingConsole = false
let persistChain: Promise<void> = Promise.resolve()

function safeGetAppPath(name: 'userData' | 'home' | 'desktop'): string {
  try {
    return typeof app?.getPath === 'function' ? app.getPath(name) : ''
  } catch {
    return ''
  }
}

function resolveUserHomeDir(): string {
  const electronHome = safeGetAppPath('home').trim()
  if (electronHome) return electronHome
  try {
    return os.homedir().trim()
  } catch {
    return ''
  }
}

/** 将桌面端路径与日志正文中的当前操作系统用户主目录及常见凭据统一脱敏为 `<USER_HOME>`。 */
export function redactDesktopDiagnosticPaths(text: string, customHomeDir?: string): string {
  if (!text) return text
  let out = text
  const rawHome = (customHomeDir ?? resolveUserHomeDir()).replace(/[\\/]+$/, '')
  if (rawHome && rawHome !== '/' && !/^[A-Za-z]:$/.test(rawHome)) {
    const slash = rawHome.replace(/\\/g, '/')
    const win = rawHome.replace(/\//g, '\\')
    const escapedWin = win.replace(/\\/g, '\\\\')
    const flags = process.platform === 'win32' ? 'gi' : 'g'
    for (const c of [escapedWin, win, slash]) {
      if (c)
        out = out.replace(
          new RegExp(c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags),
          '<USER_HOME>'
        )
    }
  }
  return redactBaiShouDiagnosticText(out)
}

function getLogsDirectory(): string {
  const userDataDir = safeGetAppPath('userData')
  return userDataDir ? path.join(userDataDir, 'baishou_logs') : ''
}

function getLogFilePath(): string {
  const dir = getLogsDirectory()
  return dir ? path.join(dir, LOG_FILENAME) : ''
}

function resolveAppVersionLabel(): string {
  return app.getVersion()
}

function formatPersistedDiagnosticLog(body: string, version = resolveAppVersionLabel()): string {
  return `${LOG_VERSION_MARKER}${version}\n${body}`
}

function parsePersistedDiagnosticLog(text: string): { version?: string; body: string } {
  if (!text.startsWith(LOG_VERSION_MARKER)) {
    return { body: text }
  }
  const firstNewline = text.indexOf('\n')
  if (firstNewline < 0) {
    return { version: text.slice(LOG_VERSION_MARKER.length).trim(), body: '' }
  }
  return {
    version: text.slice(LOG_VERSION_MARKER.length, firstNewline).trim(),
    body: text.slice(firstNewline + 1)
  }
}

async function pruneExpiredRotatedLogs(dir: string): Promise<void> {
  try {
    if (!fs.existsSync(dir)) return
    const names = await fs.promises.readdir(dir)
    const now = Date.now()
    for (const name of names) {
      const idx = parseRotatedDiagnosticLogIndex(name, LOG_FILENAME)
      if (idx == null) continue
      const fullPath = path.join(dir, name)
      try {
        const stat = await fs.promises.stat(fullPath)
        if (
          idx > DIAGNOSTIC_MAX_ROTATED_FILES ||
          isDiagnosticLogExpired(stat.mtimeMs, now, DIAGNOSTIC_RETENTION_MAX_AGE_MS)
        ) {
          await fs.promises.unlink(fullPath)
        }
      } catch {
        // ignore concurrent deletion
      }
    }
  } catch {
    // ignore directory read failures
  }
}

async function rotateDiagnosticLogFiles(dir: string): Promise<void> {
  const oldestPath = path.join(
    dir,
    getRotatedDiagnosticLogFileName(DIAGNOSTIC_MAX_ROTATED_FILES, LOG_FILENAME)
  )
  if (fs.existsSync(oldestPath)) {
    await fs.promises.unlink(oldestPath).catch(() => {})
  }

  for (let i = DIAGNOSTIC_MAX_ROTATED_FILES - 1; i >= 1; i -= 1) {
    const src = path.join(dir, getRotatedDiagnosticLogFileName(i, LOG_FILENAME))
    const dest = path.join(dir, getRotatedDiagnosticLogFileName(i + 1, LOG_FILENAME))
    if (fs.existsSync(src)) {
      await fs.promises.rename(src, dest).catch(() => {})
    }
  }

  const activePath = path.join(dir, LOG_FILENAME)
  const firstRotated = path.join(dir, getRotatedDiagnosticLogFileName(1, LOG_FILENAME))
  if (fs.existsSync(activePath)) {
    await fs.promises.rename(activePath, firstRotated).catch(() => {})
  }
}

export function appendDiagnosticLog(
  level: DiagnosticLogLevel,
  message: string,
  extra?: unknown
): void {
  buffer.append(level, redactDesktopDiagnosticPaths(message), extra)
  schedulePersist()
}

export function appendDiagnosticBreadcrumb(message: string): void {
  buffer.breadcrumb(redactDesktopDiagnosticPaths(message))
  schedulePersist()
}

function schedulePersist(): void {
  if (flushTimer) return
  flushTimer = setTimeout(() => {
    flushTimer = undefined
    void enqueuePersist()
  }, FLUSH_DEBOUNCE_MS)
}

function enqueuePersist(): Promise<void> {
  persistChain = persistChain.then(() => persistDiagnosticLog()).catch(() => {})
  return persistChain
}

export async function flushDiagnosticLogNow(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = undefined
  }
  await enqueuePersist()
}

async function persistDiagnosticLog(): Promise<void> {
  const lines = buffer
    .getUnflushedFormattedLines()
    .map((line) => redactDesktopDiagnosticPaths(line))
  if (lines.length === 0) return

  try {
    const dir = getLogsDirectory()
    if (!dir) return
    await fs.promises.mkdir(dir, { recursive: true })
    await pruneExpiredRotatedLogs(dir)

    const filePath = getLogFilePath()
    if (!filePath) return
    const currentVersion = resolveAppVersionLabel()
    let transitionNote = ''

    if (fs.existsSync(filePath)) {
      try {
        const stat = await fs.promises.stat(filePath)
        const headBuf = Buffer.alloc(128)
        const fd = await fs.promises.open(filePath, 'r')
        let headStr = ''
        try {
          const { bytesRead } = await fd.read(headBuf, 0, headBuf.length, 0)
          headStr = headBuf.subarray(0, bytesRead).toString('utf8')
        } finally {
          await fd.close()
        }

        const parsedHead = parsePersistedDiagnosticLog(headStr)
        if (parsedHead.version && parsedHead.version !== currentVersion && stat.size > 0) {
          await rotateDiagnosticLogFiles(dir)
          persistedTail = ''
          transitionNote = formatDiagnosticLogEntry({
            ts: Date.now(),
            level: 'info',
            message: `[lifecycle] app version changed ${parsedHead.version} -> ${currentVersion} (previous log rotated)`
          })
        } else {
          const appendBytes = Buffer.byteLength(lines.join('\n'), 'utf8') + 1
          if (shouldRotateDiagnosticLog(stat.size, appendBytes, DIAGNOSTIC_MAX_FILE_BYTES)) {
            await rotateDiagnosticLogFiles(dir)
            persistedTail = ''
          }
        }
      } catch {
        // fallback to rewrite below
      }
    }

    const chunkLines = transitionNote ? [transitionNote, ...lines] : lines
    const chunkText = trimDiagnosticText(chunkLines.join('\n'), DIAGNOSTIC_MAX_FILE_BYTES)

    if (fs.existsSync(filePath)) {
      await fs.promises.appendFile(filePath, `\n${chunkText}`, 'utf8')
      persistedTail = trimDiagnosticText(
        persistedTail ? `${persistedTail}\n${chunkText}` : chunkText,
        DIAGNOSTIC_MAX_FILE_BYTES
      )
    } else {
      await fs.promises.writeFile(
        filePath,
        formatPersistedDiagnosticLog(chunkText, currentVersion),
        'utf8'
      )
      persistedTail = chunkText
    }

    buffer.markFlushed()
    lastPersistError = undefined
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : String(error)
    lastPersistError = redactDesktopDiagnosticPaths(rawMsg)
  }
}

async function readActiveDiagnosticLogBody(): Promise<string> {
  try {
    const filePath = getLogFilePath()
    if (!fs.existsSync(filePath)) return persistedTail
    const raw = await fs.promises.readFile(filePath, 'utf8')
    const body = redactDesktopDiagnosticPaths(parsePersistedDiagnosticLog(raw).body)
    persistedTail = body
    return body
  } catch {
    return persistedTail
  }
}

async function readHistoricalRotatedChunks(): Promise<Array<{ label: string; body: string }>> {
  const chunks: Array<{ label: string; body: string }> = []
  try {
    const dir = getLogsDirectory()
    if (!fs.existsSync(dir)) return chunks
    await pruneExpiredRotatedLogs(dir)

    for (let i = DIAGNOSTIC_MAX_ROTATED_FILES; i >= 1; i -= 1) {
      const name = getRotatedDiagnosticLogFileName(i, LOG_FILENAME)
      const fullPath = path.join(dir, name)
      if (!fs.existsSync(fullPath)) continue
      try {
        const raw = await fs.promises.readFile(fullPath, 'utf8')
        const parsed = parsePersistedDiagnosticLog(raw)
        if (parsed.body.trim()) {
          const verTag = parsed.version ? ` v${parsed.version}` : ''
          chunks.push({
            label: `${name}${verTag}`,
            body: redactDesktopDiagnosticPaths(parsed.body)
          })
        }
      } catch {
        // skip unreadable rotated file
      }
    }
  } catch {
    // ignore
  }
  return chunks
}

export function buildDiagnosticLogHeader(rotatedCount = 0): string {
  const mem = process.memoryUsage()
  const toMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)}MB`
  const redactedUserData = redactDesktopDiagnosticPaths(safeGetAppPath('userData'))
  const redactedLogsDir = redactDesktopDiagnosticPaths(getLogsDirectory())
  const lines = [
    '=== BaiShou Desktop Diagnostic Log ===',
    `appVersion: ${resolveAppVersionLabel()}`,
    `platform: ${process.platform} ${process.arch}`,
    `electron: ${process.versions.electron}`,
    `chrome: ${process.versions.chrome}`,
    `node: ${process.versions.node}`,
    `uptimeSec: ${Math.round(process.uptime())}`,
    `memory: rss=${toMb(mem.rss)} heapUsed=${toMb(mem.heapUsed)} heapTotal=${toMb(mem.heapTotal)}`,
    `retentionPolicy: maxFile=${toMb(DIAGNOSTIC_MAX_FILE_BYTES)} maxRotated=${DIAGNOSTIC_MAX_ROTATED_FILES} maxAgeDays=30`,
    `rotatedFilesIncluded: ${rotatedCount}`,
    `userData: ${redactedUserData}`,
    `logsDir: ${redactedLogsDir}`,
    `memoryEntries: ${buffer.size()}`,
    `unflushedEntries: ${buffer.unflushedSize()}`,
    ...(lastPersistError
      ? [`persistError: ${redactDesktopDiagnosticPaths(lastPersistError)}`]
      : []),
    `exportedAt: ${new Date().toISOString()}`,
    '======================================',
    ''
  ]
  return lines.join('\n')
}

export async function buildDiagnosticLogExportText(): Promise<string> {
  await flushDiagnosticLogNow()
  const rotatedChunks = await readHistoricalRotatedChunks()
  const persisted = await readActiveDiagnosticLogBody()
  const pending = redactDesktopDiagnosticPaths(buffer.getUnflushedFormattedLines().join('\n'))
  const memory = redactDesktopDiagnosticPaths(buffer.peekAllFormattedLines().join('\n'))

  let activeBody = ''
  if (persisted && memory) {
    activeBody = persisted.includes(memory.split('\n')[0] ?? '')
      ? [persisted, pending].filter(Boolean).join('\n')
      : [persisted, memory].filter(Boolean).join('\n')
  } else {
    activeBody = [persisted, pending || memory].filter(Boolean).join('\n')
  }

  const allChunks = [
    ...rotatedChunks,
    ...(activeBody.trim()
      ? [{ label: `${LOG_FILENAME} v${resolveAppVersionLabel()} (active)`, body: activeBody }]
      : [])
  ]
  const combined = redactDesktopDiagnosticPaths(
    assembleDiagnosticExportChunks(allChunks, DIAGNOSTIC_MAX_EXPORT_BYTES)
  )

  return `${buildDiagnosticLogHeader(rotatedChunks.length)}${combined || '(empty)'}`
}

export async function exportDiagnosticLogToDesktop(): Promise<{
  filePath: string
  fileName: string
  charCount: number
}> {
  const text = await buildDiagnosticLogExportText()
  const fileName = buildDiagnosticExportFileName()
  const filePath = path.join(app.getPath('desktop'), fileName)
  await fs.promises.writeFile(filePath, text, 'utf8')
  try {
    shell.showItemInFolder(filePath)
  } catch {
    // ignore reveal failures
  }
  return { filePath, fileName, charCount: text.length }
}

export async function copyDiagnosticLogToClipboard(): Promise<{ charCount: number }> {
  const text = await buildDiagnosticLogExportText()
  clipboard.writeText(text)
  return { charCount: text.length }
}

export async function bootstrapDiagnosticLogFromDisk(): Promise<void> {
  try {
    await pruneExpiredRotatedLogs(getLogsDirectory())
  } catch {
    // ignore
  }
  persistedTail = await readActiveDiagnosticLogBody()
  appendDiagnosticBreadcrumb(`app bootstrap (v${resolveAppVersionLabel()}, pid=${process.pid})`)
}

function wrapConsoleMethod(
  level: DiagnosticLogLevel,
  original: (...args: unknown[]) => void
): (...args: unknown[]) => void {
  return (...args: unknown[]) => {
    original(...args)
    if (capturingConsole) return
    capturingConsole = true
    try {
      buffer.append(level, redactDesktopDiagnosticPaths(serializeDiagnosticArgs(args)))
      schedulePersist()
    } finally {
      capturingConsole = false
    }
  }
}

/** 拦截主进程 console 及 Electron 进程生命周期，采集同步/崩溃等诊断信息 */
export function installDesktopDiagnosticLogCapture(): void {
  if (captureInstalled) return
  captureInstalled = true

  appendDiagnosticBreadcrumb('diagnostic log capture installing')

  const consoleRef = console as Console &
    Record<'log' | 'info' | 'warn' | 'error' | 'debug', (...args: unknown[]) => void>
  const originalLog = consoleRef.log.bind(consoleRef)
  consoleRef.log = wrapConsoleMethod('info', originalLog)
  consoleRef.info = wrapConsoleMethod('info', consoleRef.info?.bind(consoleRef) ?? originalLog)
  consoleRef.warn = wrapConsoleMethod('warn', consoleRef.warn.bind(consoleRef))
  consoleRef.error = wrapConsoleMethod('error', consoleRef.error.bind(consoleRef))
  consoleRef.debug = wrapConsoleMethod('debug', consoleRef.debug?.bind(consoleRef) ?? originalLog)

  process.on('uncaughtException', (error) => {
    appendDiagnosticLog(
      'error',
      `Uncaught exception in main process: ${error?.message ?? String(error)}`,
      error
    )
    void flushDiagnosticLogNow().catch(() => {})
  })

  process.on('unhandledRejection', (reason) => {
    appendDiagnosticLog(
      'warn',
      `Unhandled rejection in main process: ${reason instanceof Error ? reason.message : String(reason)}`,
      reason
    )
  })

  if (typeof app?.on === 'function') {
    app.on('render-process-gone', (_event, webContents, details) => {
      appendDiagnosticLog(
        'error',
        `[lifecycle] render-process-gone reason=${details.reason} exitCode=${details.exitCode} wcId=${webContents?.id ?? 'unknown'}`
      )
      void flushDiagnosticLogNow().catch(() => {})
    })

    app.on('child-process-gone', (_event, details) => {
      appendDiagnosticLog(
        'warn',
        `[lifecycle] child-process-gone type=${details.type} name=${details.name ?? ''} reason=${details.reason} exitCode=${details.exitCode}`
      )
    })

    app.on('browser-window-created', (_event, win) => {
      appendDiagnosticBreadcrumb(`browser-window-created id=${win.id}`)
    })

    app.on('before-quit', () => {
      appendDiagnosticBreadcrumb('app before-quit')
      void flushDiagnosticLogNow().catch(() => {})
    })
  }

  appendDiagnosticBreadcrumb('diagnostic log capture installed')
}

/** @internal 仅供单元测试重置模块状态 */
export function resetDesktopDiagnosticLogForTests(): void {
  buffer.clear()
  persistedTail = ''
  lastPersistError = undefined
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = undefined
  }
  captureInstalled = false
}
