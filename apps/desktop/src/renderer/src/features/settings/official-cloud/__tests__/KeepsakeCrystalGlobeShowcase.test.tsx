import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearCachedKeepsakes, type BaiShouCloudUserTitleDto } from '@baishou/shared'

const mockT = (_key: string, fallback?: string, opts?: Record<string, unknown>) => {
  let out = fallback ?? _key
  if (opts) {
    for (const [k, v] of Object.entries(opts)) {
      out = out.replaceAll(`{{${k}}}`, String(v))
    }
  }
  return out
}

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({ t: mockT })
  }
})

vi.mock('@baishou/ui', () => ({
  useToast: () => ({
    showSuccess: vi.fn(),
    showError: vi.fn(),
    showInfo: vi.fn(),
    showWarning: vi.fn()
  }),
  Button: ({
    children,
    isLoading,
    disabled,
    ...rest
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
    isLoading?: boolean
    variant?: string
    size?: string
  }) => (
    <button {...rest} disabled={Boolean(disabled || isLoading)}>
      {children}
    </button>
  ),
  Modal: ({ isOpen, children }: { isOpen?: boolean; children?: React.ReactNode }) =>
    isOpen ? <div role="dialog">{children}</div> : null,
  SegmentedControl: <T extends string>({
    value,
    options,
    onChange
  }: {
    value: T
    options: ReadonlyArray<{ value: T; label: React.ReactNode }>
    onChange: (next: T) => void
  }) => (
    <div>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          aria-pressed={opt.value === value}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}))

import { OfficialCloudKeepsakeModal } from '../OfficialCloudKeepsakeModal'

describe('Desktop Keepsake Crystal Globe Showcase', () => {
  afterEach(() => {
    clearCachedKeepsakes()
    cleanup()
    vi.restoreAllMocks()
  })

  it('renders CrystalGlobeKeepsake for crystal_globe titles while preserving classic pedestal for legacy titles', async () => {
    const classicTitle: BaiShouCloudUserTitleDto = {
      id: 't-classic-1',
      label: '春樱旅人',
      stylePreset: 'sakura',
      description: '旧版无 visualConfig 字段的经典称号',
      grantedAt: '2026-11-01T00:00:00.000Z',
      i18nKey: null
    }
    const globeTitle: BaiShouCloudUserTitleDto = {
      id: 't-globe-1',
      label: '水胆紫晶纪念',
      stylePreset: 'serene',
      description: '致敬一路同行的冬日微光',
      grantedAt: '2026-12-06T00:00:00.000Z',
      i18nKey: null,
      visualConfig: {
        templateType: 'crystal_globe',
        foregroundColor: '#C084FC',
        backgroundColor: '#2E1065',
        innerContent: {
          particles: 'water_bubbles',
          centerpiece: 'amethyst_geode',
          accents: ['coconut_milk_tea', 'violin'],
          plaqueText: 'Alice 2026'
        }
      }
    }
    const unknownTemplateTitle = {
      id: 't-future-1',
      label: '未来样式兜底',
      stylePreset: 'amber' as const,
      description: null,
      grantedAt: '2026-12-05T00:00:00.000Z',
      i18nKey: null,
      visualConfig: { templateType: 'future_hologram' }
    } as unknown as BaiShouCloudUserTitleDto

    ;(window as unknown as { api: unknown }).api = {
      baishouCloud: {
        getKeepsakes: vi.fn().mockResolvedValue({
          equippedTitleId: 't-globe-1',
          titles: [globeTitle, classicTitle, unknownTemplateTitle],
          redeemedTickets: []
        }),
        equipTitle: vi.fn().mockResolvedValue({ equippedTitleId: null, equippedTitle: null })
      }
    }

    render(
      <OfficialCloudKeepsakeModal
        isOpen
        userId="user-alice"
        accountNickname="Alice"
        createdAt="2026-10-04T12:00:00.000Z"
        onClose={vi.fn()}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('永久称号 (3)')).toBeTruthy()
    })
    fireEvent.click(screen.getByText('永久称号 (3)'))

    const globeCard = screen.getByTestId('keepsake-title-card-t-globe-1')
    expect(globeCard.getAttribute('data-template-type')).toBe('crystal_globe')
    expect(screen.getByTestId('keepsake-title-globe-stage-t-globe-1')).toBeTruthy()
    expect(screen.getByTestId('keepsake-title-globe-t-globe-1')).toBeTruthy()
    expect(screen.getByTestId('keepsake-title-plaque-t-globe-1').textContent).toContain(
      'Alice 2026'
    )
    expect(globeCard.textContent).toContain('水胆紫晶纪念')
    expect(globeCard.textContent).toContain('致敬一路同行的冬日微光')
    expect(globeCard.textContent).toContain('水晶球信物')
    expect(screen.queryByTestId('keepsake-title-pedestal-t-globe-1')).toBeNull()

    // Click crystal globe triggers shake smoothly
    fireEvent.click(screen.getByTestId('keepsake-title-globe-t-globe-1-trigger'))
    expect(screen.getByTestId('keepsake-title-globe-t-globe-1').getAttribute('data-shaking')).toBe(
      'true'
    )

    // Classic & unknown-template cards keep original classic pedestal unchanged
    const classicCard = screen.getByTestId('keepsake-title-card-t-classic-1')
    expect(classicCard.getAttribute('data-template-type')).toBe('classic')
    expect(screen.getByTestId('keepsake-title-pedestal-t-classic-1')).toBeTruthy()
    expect(screen.queryByTestId('keepsake-title-globe-t-classic-1')).toBeNull()

    const futureCard = screen.getByTestId('keepsake-title-card-t-future-1')
    expect(futureCard.getAttribute('data-template-type')).toBe('classic')
    expect(screen.getByTestId('keepsake-title-pedestal-t-future-1')).toBeTruthy()
  })
})
