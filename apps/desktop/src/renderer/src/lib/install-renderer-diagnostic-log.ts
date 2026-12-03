/**
 * 渲染进程转发 warn/error、未捕获异常与网络状态切换，避免高频 info/debug IPC 刷屏。
 */
export function installRendererDiagnosticLogCapture(): void {
  const api = window.api?.diagnosticLog
  if (!api?.append) return

  let forwarding = false

  const forwardSafe = (level: 'info' | 'warn' | 'error', message: string) => {
    if (forwarding || !message.trim()) return
    forwarding = true
    try {
      void api.append(level, message)
    } finally {
      forwarding = false
    }
  }

  const wrap = (
    level: 'warn' | 'error',
    original: (...args: unknown[]) => void
  ): ((...args: unknown[]) => void) => {
    return (...args: unknown[]) => {
      original(...args)
      if (forwarding) return
      const message = args
        .map((arg) => {
          if (arg instanceof Error) {
            return arg.stack || `${arg.name}: ${arg.message}`
          }
          if (typeof arg === 'string') return arg
          try {
            return JSON.stringify(arg)
          } catch {
            return String(arg)
          }
        })
        .join(' ')
      forwardSafe(level, message)
    }
  }

  console.warn = wrap('warn', console.warn.bind(console))
  console.error = wrap('error', console.error.bind(console))

  window.addEventListener('error', (event: ErrorEvent) => {
    const loc = event.filename ? ` (${event.filename}:${event.lineno}:${event.colno})` : ''
    const stack = event.error instanceof Error && event.error.stack ? `\n${event.error.stack}` : ''
    forwardSafe('error', `[window.error] ${event.message || 'Unknown error'}${loc}${stack}`)
  })

  window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    const reason = event.reason
    const detail =
      reason instanceof Error
        ? reason.stack || `${reason.name}: ${reason.message}`
        : typeof reason === 'string'
          ? reason
          : JSON.stringify(reason ?? 'unknown')
    forwardSafe('error', `[unhandledrejection] ${detail}`)
  })

  window.addEventListener('online', () => {
    forwardSafe('info', '[network] renderer online')
  })

  window.addEventListener('offline', () => {
    forwardSafe('warn', '[network] renderer offline')
  })

  forwardSafe('info', `[lifecycle] renderer capture ready (hash=${window.location.hash || '/'})`)
}
