/**
 * 白守统一日志工具
 *
 * 替代裸 console.log，提供分级日志能力。
 * 后续可无缝替换为 pino 或其他结构化日志库。
 */

type LogMeta = Record<string, unknown> | string | number | Error

export type LoggerLevel = 'info' | 'warn' | 'error' | 'debug'
export type LoggerSink = (level: LoggerLevel, message: string, meta?: LogMeta) => void

interface Logger {
  info(message: string, meta?: LogMeta): void
  warn(message: string, meta?: LogMeta): void
  error(message: string, meta?: LogMeta): void
  debug(message: string, meta?: LogMeta): void
}

const loggerSinks = new Set<LoggerSink>()

/** 注册日志接收器（例如移动端在 __DEV__ 下直写诊断日志文件，避免破坏 RN LogBox 堆栈） */
export function registerLoggerSink(sink: LoggerSink): () => void {
  loggerSinks.add(sink)
  return () => {
    loggerSinks.delete(sink)
  }
}

function notifySinks(level: LoggerLevel, message: string, meta?: LogMeta): void {
  for (const sink of loggerSinks) {
    try {
      sink(level, message, meta)
    } catch {
      // 诊断日志写入失败不得中断业务日志输出
    }
  }
}

function formatMeta(meta?: LogMeta): unknown[] {
  if (meta === undefined) return []
  if (meta instanceof Error) return [meta]
  if (typeof meta === 'object') return [meta]
  return [meta]
}

export const logger: Logger = {
  info(message: string, meta?: LogMeta) {
    console.log(`[INFO] ${message}`, ...formatMeta(meta))
    notifySinks('info', message, meta)
  },
  warn(message: string, meta?: LogMeta) {
    console.warn(`[WARN] ${message}`, ...formatMeta(meta))
    notifySinks('warn', message, meta)
  },
  error(message: string, meta?: LogMeta) {
    console.error(`[ERROR] ${message}`, ...formatMeta(meta))
    notifySinks('error', message, meta)
  },
  debug(message: string, meta?: LogMeta) {
    console.debug(`[DEBUG] ${message}`, ...formatMeta(meta))
    notifySinks('debug', message, meta)
  }
}
