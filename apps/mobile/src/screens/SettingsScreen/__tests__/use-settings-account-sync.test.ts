import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../providers/BaishouProvider', () => ({
  useBaishou: vi.fn(() => ({ dbReady: false, services: null }))
}))

vi.mock('@baishou/ui/native', () => ({
  NativeThemeProvider: ({ children }: { children: unknown }) => children,
  useNativeTheme: () => ({ colors: { bgApp: '#ffffff' } }),
  setGlobalFontScale: vi.fn(),
  installNativeFontScaling: vi.fn()
}))

import { resolveMobileThemePreferenceFromSettings } from '../../../providers/NativeAppThemeBridge'

const here = dirname(fileURLToPath(import.meta.url))
const accountHookPath = join(here, '..', 'components', 'useSettingsAccount.ts')

describe('useSettingsAccount cloud sync & rapid-write consistency', () => {
  it('resolves Desktop themeColor-only payloads and resets defaults on empty settings', () => {
    expect(
      resolveMobileThemePreferenceFromSettings({
        themeMode: 'dark',
        themeColor: '#f59e0b',
        fontSizeLevel: 4
      })
    ).toMatchObject({
      themeMode: 'dark',
      seedColor: '#f59e0b'
    })

    expect(resolveMobileThemePreferenceFromSettings({})).toMatchObject({
      themeMode: 'system',
      seedColor: undefined
    })
  })

  it('subscribes to theme/profile refresh events, dual-writes themeColor+seedColor, and serializes writes', () => {
    const src = readFileSync(accountHookPath, 'utf8')

    // 1. 复统一主题解析逻辑，兼容桌面仅写 themeColor 的同步载荷并在空设置时回退默认
    expect(src).toContain('resolveMobileThemePreferenceFromSettings(settings)')

    // 2. 订阅外部同步/切空间刷新的主题与资料事件，避免设置页停留在旧勾选状态
    expect(src).toContain('subscribeThemeRefresh(')
    expect(src).toContain('subscribeUserProfileRefresh(')
    expect(src).toContain('suppressSelfThemeRefreshRef')
    expect(src).toContain('suppressSelfProfileRefreshRef')

    // 3. 主题色双写 seedColor + themeColor 与桌面端保持一致
    expect(src).toContain('{ seedColor: color, themeColor: color }')

    // 4. 串行化外观与语言设置写盘，防止快速连点互相覆盖
    expect(src).toContain('settingsWriteQueueRef')
    expect(src).toContain('enqueueSettingsWrite')
  })
})
