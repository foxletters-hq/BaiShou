import type { TFunction } from 'i18next'
import { normalizeBaiShouCloudClientErrorMessage } from '@baishou/shared'

const NO_IPC_HANDLER_RE = /No handler registered for\s+['"]?[^'"]+['"]?/i

/**
 * Electron 开发热更新或旧版桌面主进程尚未重启时，preload 或 ipcMain 缺少新增官方云通道。
 */
export class BaiShouCloudStaleMainBridgeError extends Error {
  readonly channel: string

  constructor(channel: string) {
    super(`STALE_MAIN_BRIDGE:${channel}`)
    this.name = 'BaiShouCloudStaleMainBridgeError'
    this.channel = channel
  }
}

function getRawErrorMessage(err: unknown): string {
  if (typeof err === 'string') return err
  if (err instanceof Error) return err.message || ''
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = (err as { message?: unknown }).message
    return typeof msg === 'string' ? msg : ''
  }
  return ''
}

function isNoIpcHandlerError(err: unknown): boolean {
  return NO_IPC_HANDLER_RE.test(getRawErrorMessage(err))
}

export function isBaiShouCloudStaleMainBridgeError(err: unknown): boolean {
  return err instanceof BaiShouCloudStaleMainBridgeError || isNoIpcHandlerError(err)
}

export function getDesktopCloudRestartRequiredMessage(t: TFunction): string {
  return t(
    'official_cloud.err_desktop_restart_required',
    '主进程接口已更新，请重启桌面端应用后再试'
  )
}

/**
 * 优先调用 preload 暴露的 `window.api.baishouCloud[method]`；
 * 当仅 preload 尚未重载而主进程已注册对应通道时，降级通过 `window.electron.ipcRenderer.invoke` 直调；
 * 若主进程同样未注册该通道，则统一抛出 `BaiShouCloudStaleMainBridgeError`。
 */
export async function invokeBaiShouCloudIpc<T>(
  method: keyof BaiShouCloudAPI,
  channel: string,
  ...args: unknown[]
): Promise<T> {
  const api = window.api?.baishouCloud
  const fn: unknown = api?.[method]
  if (typeof fn === 'function') {
    try {
      return (await (fn as (...callArgs: unknown[]) => Promise<T>).apply(api, args)) as T
    } catch (err: unknown) {
      if (isNoIpcHandlerError(err)) {
        throw new BaiShouCloudStaleMainBridgeError(channel)
      }
      throw err
    }
  }

  const ipcInvoke = window.electron?.ipcRenderer?.invoke
  if (typeof ipcInvoke === 'function') {
    try {
      return (await ipcInvoke(channel, ...args)) as T
    } catch (err: unknown) {
      if (isNoIpcHandlerError(err)) {
        throw new BaiShouCloudStaleMainBridgeError(channel)
      }
      throw new Error(normalizeBaiShouCloudClientErrorMessage(err, 'CLOUD_IPC_FAILED'))
    }
  }

  throw new BaiShouCloudStaleMainBridgeError(channel)
}
