type DiaryBridgeDebugDetail = Record<string, unknown>

declare global {
  interface Window {
    __diaryBridgeDebug?: boolean
  }
  var __DEV__: boolean | undefined
}

export function isDiaryBridgeDebugEnabled(): boolean {
  return typeof window !== 'undefined' && window.__diaryBridgeDebug === true
}

/** WebView → RN 调试日志（仅在显式开启 window.__diaryBridgeDebug === true 时转发，避免逐键 JSON 过桥） */
export function logDiaryBridge(scope: string, tag: string, detail?: DiaryBridgeDebugDetail): void {
  if (!isDiaryBridgeDebugEnabled()) return

  const payload = detail ?? {}
  const line = `[${scope}] ${tag}${Object.keys(payload).length ? ` ${JSON.stringify(payload)}` : ''}`
  if (typeof console !== 'undefined') {
    console.log(line)
  }

  try {
    window.ReactNativeWebView?.postMessage(
      JSON.stringify({
        type: 'debug',
        payload: { scope, tag, detail: payload }
      })
    )
  } catch {
    // ignore
  }
}
