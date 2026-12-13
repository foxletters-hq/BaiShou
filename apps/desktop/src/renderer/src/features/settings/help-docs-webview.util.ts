/** Chromium `net::ERR_ABORTED`：重定向或后一次导航取消了当前加载，页面仍可能打开成功。 */
export const CHROMIUM_ERR_ABORTED = -3

/** 独立持久化分区：缓存官网静态资源与 WebFont 字体切片，避免每次切回教程页冷启动重拉字体导致 FOUT 跳变 */
export const HELP_DOCS_WEBVIEW_PARTITION = 'persist:help-docs'

/** 首帧字体就绪等待上限（毫秒）：命中磁盘缓存时通常 <20ms 即完成，弱网超时后立即显影绝不卡白屏 */
export const HELP_DOCS_FONT_SETTLE_TIMEOUT_MS = 240

export type HelpDocsWebviewFailLoad = {
  isMainFrame?: boolean
  errorCode?: number | string
}

export function isHelpDocsMainFrameFailure(event: HelpDocsWebviewFailLoad): boolean {
  if (event.isMainFrame !== true) return false
  const errorCode = Number(event.errorCode)
  if (!Number.isFinite(errorCode) || errorCode >= 0) return false
  return errorCode !== CHROMIUM_ERR_ABORTED
}

export function isHelpDocsSuccessfulDocumentUrl(url: string | undefined | null): boolean {
  if (!url) return false
  return url.startsWith('https://') || url.startsWith('http://')
}

/** Electron webview 才有 getURL / executeJavaScript；DOM 里 createElement('webview') 只是 HTMLElement */
export interface HelpDocsWebviewHost {
  getURL?: () => string
  executeJavaScript?: (code: string, userGesture?: boolean) => Promise<unknown>
}

export function isHelpDocsWebviewHost(value: unknown): value is HelpDocsWebviewHost {
  if (typeof value !== 'object' || value === null) return false
  if (!('getURL' in value)) return false
  return typeof value.getURL === 'function'
}

export function readHelpDocsWebviewUrl(webview: HelpDocsWebviewHost): string {
  return typeof webview.getURL === 'function' ? webview.getURL() : ''
}

const STABILIZE_DOCS_FONTS_SCRIPT = `
  (function() {
    try {
      var links = document.querySelectorAll('link[href*="fonts.googleapis.com"][href*="display=swap"]');
      for (var i = 0; i < links.length; i++) {
        var href = links[i].getAttribute('href');
        if (href) {
          links[i].setAttribute('href', href.replace('display=swap', 'display=optional'));
        }
      }
      if (document.fonts && document.fonts.ready) {
        return document.fonts.ready.then(function() { return true; });
      }
    } catch (_) {}
    return Promise.resolve(true);
  })();
`

export async function waitForHelpDocsFontsSettled(
  webview: unknown,
  timeoutMs: number = HELP_DOCS_FONT_SETTLE_TIMEOUT_MS
): Promise<void> {
  const host =
    typeof webview === 'object' && webview !== null ? (webview as HelpDocsWebviewHost) : null
  if (!host || typeof host.executeJavaScript !== 'function') {
    return
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs)
  })

  try {
    await Promise.race([
      host.executeJavaScript(STABILIZE_DOCS_FONTS_SCRIPT, false).then(() => undefined),
      timeoutPromise
    ])
  } catch {
    // 忽略跨域或销毁瞬间的脚本执行异常，直接放行显影
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
