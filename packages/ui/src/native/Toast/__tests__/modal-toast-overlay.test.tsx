import React from 'react'
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockRootToastShow = vi.fn()
const mockRootToastHide = vi.fn()

function flattenStyle(style: unknown): Record<string, unknown> | undefined {
  if (!style) return undefined
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyle))
  return typeof style === 'object' ? (style as Record<string, unknown>) : undefined
}

function createStub(tag: 'div' | 'span') {
  return ({
    style,
    testID,
    children,
    onPress,
    collapsable: _collapsable,
    pointerEvents: _pointerEvents,
    accessibilityRole: _accessibilityRole,
    accessibilityLabel: _accessibilityLabel
  }: {
    style?: unknown
    testID?: string
    children?: React.ReactNode
    onPress?: () => void
    collapsable?: boolean
    pointerEvents?: string
    accessibilityRole?: string
    accessibilityLabel?: string
  }) =>
    React.createElement(
      tag,
      {
        'data-testid': testID,
        style: flattenStyle(style),
        onClick: onPress
      },
      children
    )
}

vi.mock('react-native', () => ({
  Dimensions: {
    get: () => ({ width: 390, height: 844 })
  },
  Modal: ({ visible, children }: { visible?: boolean; children?: React.ReactNode }) =>
    visible ? React.createElement('div', { 'data-testid': 'rn-modal-window' }, children) : null,
  Platform: {
    OS: 'android',
    Version: 35,
    select: <T,>(spec: { ios?: T; android?: T; default?: T }) => spec.android ?? spec.default
  },
  Pressable: createStub('div'),
  StatusBar: { currentHeight: 28 },
  StyleSheet: {
    absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
    absoluteFillObject: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
    create: <T extends Record<string, unknown>>(styles: T) => styles
  },
  Text: createStub('span'),
  View: createStub('div'),
  useWindowDimensions: () => ({ width: 390, height: 844 })
}))

vi.mock('react-native-safe-area-context', () => {
  const SafeAreaInsetsContext = React.createContext({ top: 32, right: 0, bottom: 0, left: 0 })
  return {
    SafeAreaInsetsContext,
    useSafeAreaInsets: () => ({ top: 32, right: 0, bottom: 0, left: 0 })
  }
})

vi.mock('react-native-reanimated', () => ({
  default: {
    View: createStub('div')
  },
  Easing: {
    out: (fn: (v: number) => number) => fn,
    in: (fn: (v: number) => number) => fn,
    cubic: (v: number) => v
  },
  useSharedValue: (initial: number) => ({ value: initial }),
  useAnimatedStyle: (updater: () => Record<string, unknown>) => updater(),
  withTiming: (toValue: number) => toValue
}))

vi.mock('lucide-react-native', () => ({
  CircleAlert: 'span',
  CircleCheck: 'span',
  Info: 'span',
  TriangleAlert: 'span'
}))

vi.mock('heroui-native', () => ({
  useToast: () => ({
    isToastVisible: false,
    toast: {
      show: mockRootToastShow,
      hide: mockRootToastHide
    }
  })
}))

vi.mock('../../hooks/useKeyboardHeight', () => ({
  useKeyboardHeight: () => ({ keyboardHeight: 0 })
}))

vi.mock('../../theme', () => ({
  useNativeTheme: () => ({
    isDark: false,
    colors: {
      primary: '#5BA8F5',
      success: '#10B981',
      warning: '#F59E0B',
      error: '#EF4444',
      bgOverlay: 'rgba(0, 0, 0, 0.35)',
      bgSurface: '#FFFFFF',
      borderMuted: '#E5E7EB',
      borderSubtle: '#F1F5F9',
      textPrimary: '#1A1C23'
    },
    tokens: {
      spacing: { sm: 8, md: 16, lg: 24 },
      radius: { modal: 12 }
    }
  })
}))

import { zIndexTokens } from '../../../theme/tokens'
import { FloatingModal } from '../../FloatingModal/FloatingModal'
import { Modal } from '../../Modal/Modal'
import { ToastProvider, useNativeToast } from '../Toast'
import { resetNativeToastOverlayStoreForTesting } from '../native-toast-overlay.store'

describe('Native Modal & FloatingModal top-layer Toast host', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockRootToastShow.mockReset()
    mockRootToastHide.mockReset()
    resetNativeToastOverlayStoreForTesting()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders error toast inside the open Modal native window above the modal card rather than behind it', () => {
    const toastApiRef: { current: ReturnType<typeof useNativeToast> | null } = { current: null }

    function Trigger() {
      toastApiRef.current = useNativeToast()
      return null
    }

    render(
      <ToastProvider>
        <Trigger />
        <Modal visible title="设置账号登录密码" onClose={() => {}}>
          <div>表单正文</div>
        </Modal>
      </ToastProvider>
    )

    act(() => {
      toastApiRef.current!.showError('发送过于频繁，请 60 秒后再试')
    })

    // 绝不把 Toast 渲染在主视图底层
    expect(mockRootToastShow).not.toHaveBeenCalled()

    const modalWindow = screen.getByTestId('rn-modal-window')
    const toastHost = screen.getByTestId('native-modal-toast-host')
    expect(modalWindow.contains(toastHost)).toBe(true)
    expect(Number(toastHost.style.zIndex)).toBe(zIndexTokens.toast)
    expect(screen.getByText('发送过于频繁，请 60 秒后再试')).toBeTruthy()
  })

  it('mounts toast only in the topmost modal when Modal and FloatingModal are stacked, and falls back when top closes', () => {
    const toastApiRef: { current: ReturnType<typeof useNativeToast> | null } = { current: null }

    function Trigger() {
      toastApiRef.current = useNativeToast()
      return null
    }

    const { rerender } = render(
      <ToastProvider>
        <Trigger />
        <Modal visible title="外层弹窗" onClose={() => {}}>
          <div>外层内容</div>
        </Modal>
        <FloatingModal visible onClose={() => {}}>
          <div>顶层浮窗</div>
        </FloatingModal>
      </ToastProvider>
    )

    act(() => {
      toastApiRef.current!.showError('请勿频繁发送验证码')
    })

    const modalWindows = screen.getAllByTestId('rn-modal-window')
    expect(modalWindows).toHaveLength(2)
    const toastHosts = screen.getAllByTestId('native-modal-toast-host')
    expect(toastHosts).toHaveLength(1)
    expect(modalWindows[1]!.contains(toastHosts[0]!)).toBe(true)
    expect(modalWindows[0]!.contains(toastHosts[0]!)).toBe(false)

    // 关闭顶层 FloatingModal 后，仍打开的外层 Modal 自动承接该提示，不会丢失
    rerender(
      <ToastProvider>
        <Trigger />
        <Modal visible title="外层弹窗" onClose={() => {}}>
          <div>外层内容</div>
        </Modal>
        <FloatingModal visible={false} onClose={() => {}}>
          <div>顶层浮窗</div>
        </FloatingModal>
      </ToastProvider>
    )

    const fallbackHost = screen.getByTestId('native-modal-toast-host')
    expect(screen.getByTestId('rn-modal-window').contains(fallbackHost)).toBe(true)
    expect(screen.getByText('请勿频繁发送验证码')).toBeTruthy()
  })
})
