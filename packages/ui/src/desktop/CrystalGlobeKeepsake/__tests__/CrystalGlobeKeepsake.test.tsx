import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KeepsakeVisualConfig } from '@baishou/shared'
import { CrystalGlobeKeepsake } from '../index'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string) => fallback ?? _key
    })
  }
})

const sampleConfig: KeepsakeVisualConfig = {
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

describe('CrystalGlobeKeepsake (desktop)', () => {
  const originalIO = globalThis.IntersectionObserver
  const originalMatchMedia = window.matchMedia

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    globalThis.IntersectionObserver = originalIO
    window.matchMedia = originalMatchMedia
  })

  it('renders all 6 contract layers, plaque text, and unique gradient IDs across multiple globes', () => {
    const { container } = render(
      <>
        <CrystalGlobeKeepsake config={sampleConfig} data-testid="globe-a" showShakeHint />
        <CrystalGlobeKeepsake
          config={{
            ...sampleConfig,
            foregroundColor: '#39C5BB',
            innerContent: {
              particles: 'music_notes',
              centerpiece: 'synthesizer_mic',
              accents: [],
              plaqueText: null
            }
          }}
          data-testid="globe-b"
        />
      </>
    )

    const globeA = screen.getByTestId('globe-a')
    expect(globeA.getAttribute('data-centerpiece')).toBe('amethyst_geode')
    expect(globeA.getAttribute('data-particles')).toBe('water_bubbles')
    expect(screen.getByTestId('globe-a-plaque-text').textContent).toBe('Alice 2026')
    expect(screen.queryByTestId('globe-b-plaque-text')).toBeNull()
    expect(screen.getByText('轻触摇晃')).toBeTruthy()

    const layerOrder = Array.from(globeA.querySelectorAll('[data-layer]')).map((el) =>
      el.getAttribute('data-layer')
    )
    expect(layerOrder).toEqual(['backdrop', 'floor', 'scenery', 'particles', 'glass', 'base'])

    const defsIds = Array.from(
      container.querySelectorAll('defs linearGradient, defs radialGradient, defs clipPath')
    ).map((el) => el.getAttribute('id'))
    expect(defsIds.length).toBeGreaterThan(10)
    expect(new Set(defsIds).size).toBe(defsIds.length)
  })

  it('triggers damped shake on click and settles cleanly after settleMs', () => {
    const onShake = vi.fn()
    render(<CrystalGlobeKeepsake config={sampleConfig} onShake={onShake} />)

    const root = screen.getByTestId('crystal-globe-keepsake')
    const trigger = screen.getByTestId('crystal-globe-keepsake-trigger')
    expect(trigger.getAttribute('aria-label')).toBe('轻触摇晃水晶球')
    expect(root.getAttribute('data-shaking')).toBe('false')

    fireEvent.click(trigger)
    expect(onShake).toHaveBeenCalledTimes(1)
    expect(root.getAttribute('data-shaking')).toBe('true')

    act(() => {
      vi.advanceTimersByTime(1700)
    })
    expect(root.getAttribute('data-shaking')).toBe('false')
  })

  it('triggers shake via keyboard Enter for accessibility', async () => {
    vi.useRealTimers()
    const user = userEvent.setup()
    const onShake = vi.fn()
    render(<CrystalGlobeKeepsake config={sampleConfig} onShake={onShake} />)

    const root = screen.getByTestId('crystal-globe-keepsake')
    const trigger = screen.getByTestId('crystal-globe-keepsake-trigger')
    trigger.focus()
    await user.keyboard('{Enter}')
    expect(onShake).toHaveBeenCalledTimes(1)
    expect(root.getAttribute('data-shaking')).toBe('true')
  })

  it('pauses animation when IntersectionObserver reports out of view and disconnects on unmount', () => {
    let observerCallback: IntersectionObserverCallback | null = null
    const disconnect = vi.fn()
    const observe = vi.fn()
    globalThis.IntersectionObserver = class {
      constructor(cb: IntersectionObserverCallback) {
        observerCallback = cb
      }
      observe = observe
      disconnect = disconnect
      unobserve = vi.fn()
      takeRecords = () => []
      root = null
      rootMargin = ''
      thresholds = []
    }

    const { unmount } = render(<CrystalGlobeKeepsake config={sampleConfig} />)
    const root = screen.getByTestId('crystal-globe-keepsake')
    expect(observe).toHaveBeenCalledTimes(1)
    expect(root.getAttribute('data-paused')).toBe('false')

    act(() => {
      observerCallback?.([{ isIntersecting: false } as IntersectionObserverEntry], {} as never)
    })
    expect(root.getAttribute('data-paused')).toBe('true')

    act(() => {
      observerCallback?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as never)
    })
    expect(root.getAttribute('data-paused')).toBe('false')

    unmount()
    expect(disconnect).toHaveBeenCalledTimes(1)
  })

  it('respects prefers-reduced-motion and falls back safely on malformed config', () => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      media: '(prefers-reduced-motion: reduce)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    })

    const onShake = vi.fn()
    render(<CrystalGlobeKeepsake config={{ invalid: true }} onShake={onShake} />)

    const root = screen.getByTestId('crystal-globe-keepsake')
    expect(root.getAttribute('data-centerpiece')).toBe('snowman')
    expect(root.getAttribute('data-particles')).toBe('snow')
    expect(root.getAttribute('data-reduced-motion')).toBe('true')
    expect(root.getAttribute('data-paused')).toBe('true')

    fireEvent.click(screen.getByTestId('crystal-globe-keepsake-trigger'))
    expect(onShake).toHaveBeenCalledTimes(1)
    expect(root.getAttribute('data-shaking')).toBe('false')
  })

  it('renders non-interactive static stage without button when interactive=false', () => {
    render(<CrystalGlobeKeepsake config={sampleConfig} interactive={false} size="sm" />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByRole('img', { name: '轻触摇晃水晶球' })).toBeTruthy()
  })
})
