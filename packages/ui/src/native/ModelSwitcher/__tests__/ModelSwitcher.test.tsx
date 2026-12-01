import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { resetReasoningCatalogForTests } from '@baishou/shared'

vi.mock('react-native', () => ({
  View: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  Modal: ({ visible, children }: { visible?: boolean; children?: React.ReactNode }) =>
    visible ? <div role="dialog">{children}</div> : null,
  Pressable: ({ children, onPress }: { children?: React.ReactNode; onPress?: () => void }) => (
    <button type="button" onClick={onPress}>
      {children}
    </button>
  ),
  TouchableOpacity: ({
    children,
    onPress,
    disabled,
    accessibilityLabel
  }: {
    children?: React.ReactNode
    onPress?: () => void
    disabled?: boolean
    accessibilityLabel?: string
  }) => (
    <button type="button" disabled={disabled} aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
  Platform: { OS: 'android' },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
  StyleSheet: {
    create: <T,>(styles: T): T => styles,
    absoluteFill: {},
    hairlineWidth: 1
  }
}))

vi.mock('lucide-react-native', () => ({
  Check: () => <span data-testid="icon-check" />,
  Settings: () => <span data-testid="icon-settings" />,
  X: () => <span data-testid="icon-close" />
}))

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string) => fallback ?? _key
    })
  }
})

vi.mock('../../theme', () => ({
  getNativeElevationStyle: () => ({}),
  useNativeTheme: () => ({
    colors: {
      bgOverlay: 'rgba(0,0,0,0.4)',
      bgSurface: '#ffffff',
      bgSurfaceHigh: '#f5f5f5',
      bgSurfaceNormal: '#eeeeee',
      borderMuted: '#cccccc',
      borderSubtle: '#e5e5e5',
      primary: '#3366ff',
      textOnPrimary: '#ffffff',
      textPrimary: '#111111',
      textSecondary: '#666666',
      textTertiary: '#999999'
    },
    maxModalWidth: 420,
    isDark: false
  })
}))

vi.mock('../../ProviderBrandIcon', () => ({
  ProviderBrandIcon: () => <span data-testid="provider-icon" />
}))

vi.mock('../../../shared/ModelVisionBadge', () => ({
  ModelVisionBadge: () => null
}))

import { ModelSwitcher, type MockAiProviderModel } from '../ModelSwitcher'

const SAMPLE_PROVIDERS: MockAiProviderModel[] = [
  {
    id: 'prov-openai-custom',
    name: 'OpenAI',
    type: 'openai',
    enabledModels: ['gpt-5.4', 'gpt-4o']
  },
  {
    id: 'prov-anthropic-custom',
    name: 'Anthropic',
    type: 'anthropic',
    enabledModels: ['claude-opus-4-6']
  }
]

describe('Native ModelSwitcher reasoning effort panel', () => {
  afterEach(() => {
    cleanup()
    resetReasoningCatalogForTests()
  })

  it('shows reasoning section even before selecting a model, updates options by provider.type, and saves chosen effort', () => {
    const onSelect = vi.fn()
    const onClose = vi.fn()

    render(
      <ModelSwitcher
        isOpen
        onClose={onClose}
        providers={SAMPLE_PROVIDERS}
        currentProviderId={null}
        currentModelId={null}
        onSelect={onSelect}
        showReasoningPanel
        reasoningEffort="auto"
      />
    )

    // 未选模型时即展示思考强度区与 Default 占位
    expect(screen.getByText('思考强度')).toBeInTheDocument()
    expect(screen.getByText('Default')).toBeInTheDocument()
    expect(screen.queryByText('xhigh')).not.toBeInTheDocument()

    // 点选 gpt-5.4 后立刻展示 OpenAI 推理档位
    fireEvent.click(screen.getByText('gpt-5.4'))
    expect(screen.getByText('low')).toBeInTheDocument()
    expect(screen.getByText('medium')).toBeInTheDocument()
    expect(screen.getByText('high')).toBeInTheDocument()
    expect(screen.getByText('xhigh')).toBeInTheDocument()

    fireEvent.click(screen.getByText('xhigh'))
    fireEvent.click(screen.getByText('保存'))

    expect(onSelect).toHaveBeenCalledWith('prov-openai-custom', 'gpt-5.4', 'xhigh')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('restores remembered per-model reasoning effort and clamps unsupported efforts to auto', () => {
    const onSelect = vi.fn()
    const onClose = vi.fn()

    render(
      <ModelSwitcher
        isOpen
        onClose={onClose}
        providers={SAMPLE_PROVIDERS}
        currentProviderId="prov-openai-custom"
        currentModelId="gpt-5.4"
        onSelect={onSelect}
        showReasoningPanel
        reasoningEffort="xhigh"
        resolveModelReasoningEffort={(pid, mid) => {
          if (pid === 'prov-anthropic-custom' && mid === 'claude-opus-4-6') return 'max'
          return 'auto'
        }}
      />
    )

    // 切换到 claude-opus-4-6 时，通过 resolveModelReasoningEffort 回显其记忆的 max 档
    fireEvent.click(screen.getByText('claude-opus-4-6'))
    expect(screen.getByText('max')).toBeInTheDocument()
    expect(screen.queryByText('xhigh')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('保存'))
    expect(onSelect).toHaveBeenCalledWith('prov-anthropic-custom', 'claude-opus-4-6', 'max')
  })

  it('falls back to auto when switching to a non-effort model and hides panel when showReasoningPanel is false', () => {
    const onSelect = vi.fn()
    const onClose = vi.fn()

    const { rerender } = render(
      <ModelSwitcher
        isOpen
        onClose={onClose}
        providers={SAMPLE_PROVIDERS}
        currentProviderId="prov-openai-custom"
        currentModelId="gpt-5.4"
        onSelect={onSelect}
        showReasoningPanel
        reasoningEffort="xhigh"
      />
    )

    // 切换到不支持思考档位的 gpt-4o，点击保存必须归一化为 auto 而非残留 xhigh
    fireEvent.click(screen.getByText('gpt-4o'))
    expect(screen.queryByText('xhigh')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('保存'))
    expect(onSelect).toHaveBeenCalledWith('prov-openai-custom', 'gpt-4o', 'auto')

    // 关闭再以 showReasoningPanel=false 重新打开时隐藏思考强度区，且 onSelect 不回传 effort
    onSelect.mockClear()
    rerender(
      <ModelSwitcher
        isOpen={false}
        onClose={onClose}
        providers={SAMPLE_PROVIDERS}
        currentProviderId="prov-openai-custom"
        currentModelId="gpt-5.4"
        onSelect={onSelect}
        showReasoningPanel={false}
      />
    )
    rerender(
      <ModelSwitcher
        isOpen
        onClose={onClose}
        providers={SAMPLE_PROVIDERS}
        currentProviderId="prov-openai-custom"
        currentModelId="gpt-5.4"
        onSelect={onSelect}
        showReasoningPanel={false}
      />
    )

    expect(screen.queryByText('思考强度')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('保存'))
    expect(onSelect).toHaveBeenCalledWith('prov-openai-custom', 'gpt-5.4', undefined)
  })
})
