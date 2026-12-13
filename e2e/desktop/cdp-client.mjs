/**
 * 零外部重型依赖的 Electron Chrome DevTools Protocol (CDP) 客户端与持久会话封装，
 * 直接基于 Node 原生 fetch + WebSocket 驱动桌面端渲染进程完成 E2E 拟真交互、截图与异常监控。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function listCdpTargets(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
      signal: AbortSignal.timeout(2000)
    })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

export async function waitForMainRendererTarget(port, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const targets = await listCdpTargets(port)
    if (Array.isArray(targets) && targets.length > 0) {
      const page =
        targets.find(
          (t) =>
            t.type === 'page' &&
            typeof t.webSocketDebuggerUrl === 'string' &&
            (t.url.includes('index.html') ||
              t.url.includes('localhost') ||
              t.url.includes('127.0.0.1'))
        ) ?? targets.find((t) => t.type === 'page' && typeof t.webSocketDebuggerUrl === 'string')
      if (page) return page
    }
    await sleep(250)
  }
  throw new Error(`等待 ${timeoutMs}ms 后仍未连接到 Electron CDP 端口 :${port}`)
}

const BENIGN_OFFLINE_ERROR_PATTERNS = [
  /ERR_INTERNET_DISCONNECTED/i,
  /ERR_NAME_NOT_RESOLVED/i,
  /ERR_CONNECTION_REFUSED/i,
  /ERR_NETWORK_CHANGED/i,
  /favicon\.ico/i,
  /vision:get-overlay/i,
  /context-window:get-overlay/i
]

function isBenignOfflineNoise(text) {
  return BENIGN_OFFLINE_ERROR_PATTERNS.some((re) => re.test(String(text || '')))
}

export class CdpSession {
  constructor(webSocketDebuggerUrl, options = {}) {
    this.url = webSocketDebuggerUrl
    this.stepDelayMs = Number(options.stepDelayMs || 0)
    this.screenshotDir = options.screenshotDir || null
    this.ws = null
    this.nextId = 1
    this.pending = new Map()
    this.runtimeExceptions = []
    this.consoleErrors = []
    this.logErrors = []
    this.screenshots = []
  }

  async connect(timeoutMs = 15_000) {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url)
      const timer = setTimeout(() => {
        try {
          ws.close()
        } catch {
          // ignore
        }
        reject(new Error(`连接 CDP WebSocket 超时 (${timeoutMs}ms)`))
      }, timeoutMs)

      ws.addEventListener('open', () => {
        clearTimeout(timer)
        this.ws = ws
        resolve()
      })

      ws.addEventListener('message', (event) => {
        this.#handleMessage(event.data)
      })

      ws.addEventListener('error', (err) => {
        clearTimeout(timer)
        reject(new Error(`CDP WebSocket 错误: ${err?.message || String(err)}`))
      })

      ws.addEventListener('close', () => {
        for (const [, entry] of this.pending) {
          clearTimeout(entry.timer)
          entry.reject(new Error('CDP WebSocket 连接已关闭'))
        }
        this.pending.clear()
      })
    })

    await this.send('Runtime.enable')
    await this.send('Page.enable')
    await this.send('Log.enable')
  }

  #handleMessage(rawData) {
    let msg
    try {
      msg = JSON.parse(String(rawData))
    } catch {
      return
    }

    if (typeof msg.id === 'number') {
      const entry = this.pending.get(msg.id)
      if (!entry) return
      this.pending.delete(msg.id)
      clearTimeout(entry.timer)
      if (msg.error) {
        entry.reject(new Error(`CDP 调用错误: ${msg.error.message || JSON.stringify(msg.error)}`))
      } else {
        entry.resolve(msg.result)
      }
      return
    }

    if (msg.method === 'Runtime.exceptionThrown') {
      const details = msg.params?.exceptionDetails
      const text = details?.exception?.description || details?.text || JSON.stringify(details ?? {})
      this.runtimeExceptions.push({
        timestamp: new Date().toISOString(),
        text
      })
    } else if (msg.method === 'Runtime.consoleAPICalled') {
      if (msg.params?.type === 'error') {
        const joined = (msg.params.args || [])
          .map((a) => a.description || a.value || a.unserializableValue || '')
          .join(' ')
          .trim()
        if (joined && !isBenignOfflineNoise(joined)) {
          this.consoleErrors.push({
            timestamp: new Date().toISOString(),
            text: joined
          })
        }
      }
    } else if (msg.method === 'Log.entryAdded') {
      const entry = msg.params?.entry
      if (entry?.level === 'error') {
        const text = `${entry.source || 'log'}: ${entry.text || ''} ${entry.url || ''}`.trim()
        if (!isBenignOfflineNoise(text)) {
          this.logErrors.push({
            timestamp: new Date().toISOString(),
            text
          })
        }
      }
    }
  }

  send(method, params = {}, timeoutMs = 20_000) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`CDP 未连接，无法发送 ${method}`))
    }
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP ${method} 超时 (${timeoutMs}ms)`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate(expression, timeoutMs = 20_000) {
    const result = await this.send(
      'Runtime.evaluate',
      {
        expression,
        awaitPromise: true,
        returnByValue: true
      },
      timeoutMs
    )
    if (result?.exceptionDetails) {
      const desc =
        result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text ||
        'Unknown renderer exception'
      throw new Error(`Renderer exception: ${desc}`)
    }
    return result?.result?.value
  }

  async bringToFront() {
    try {
      await this.send('Page.bringToFront')
    } catch {
      // ignore
    }
  }

  async dispatchMouseClick(x, y) {
    const px = Math.round(x)
    const py = Math.round(y)
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: px,
      y: py,
      button: 'none'
    })
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: px,
      y: py,
      button: 'left',
      clickCount: 1
    })
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: px,
      y: py,
      button: 'left',
      clickCount: 1
    })
  }

  async dispatchKey(key, code = key, modifiers = 0) {
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key,
      code,
      modifiers
    })
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code,
      modifiers
    })
  }

  async insertText(text) {
    await this.send('Input.insertText', { text: String(text) })
  }

  async pause(multiplier = 1) {
    const ms = Math.max(80, Math.round((this.stepDelayMs || 120) * multiplier))
    await sleep(ms)
  }

  async captureScreenshot(fileName) {
    if (!this.screenshotDir) return null
    mkdirSync(this.screenshotDir, { recursive: true })
    const outPath = `${this.screenshotDir.replace(/[\\/]+$/, '')}/${fileName}`
    mkdirSync(dirname(outPath), { recursive: true })
    const res = await this.send('Page.captureScreenshot', { format: 'png' }, 20_000)
    if (res?.data) {
      writeFileSync(outPath, Buffer.from(res.data, 'base64'))
      this.screenshots.push(outPath)
      return outPath
    }
    return null
  }

  getHealthSummary() {
    return {
      runtimeExceptionCount: this.runtimeExceptions.length,
      consoleErrorCount: this.consoleErrors.length,
      logErrorCount: this.logErrors.length,
      runtimeExceptions: this.runtimeExceptions,
      consoleErrors: this.consoleErrors,
      logErrors: this.logErrors
    }
  }

  close() {
    if (this.ws) {
      try {
        this.ws.close()
      } catch {
        // ignore
      }
      this.ws = null
    }
  }
}

export async function cdpEvaluate(webSocketDebuggerUrl, expression, timeoutMs = 15_000) {
  const session = new CdpSession(webSocketDebuggerUrl)
  try {
    await session.connect(timeoutMs)
    return await session.evaluate(expression, timeoutMs)
  } finally {
    session.close()
  }
}
