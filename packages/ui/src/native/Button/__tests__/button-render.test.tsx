import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('heroui-native', () => {
  const Label = ({ children }: { children?: React.ReactNode }) => (
    <span data-testid="hero-label">{children}</span>
  )
  const HeroButton = Object.assign(
    ({ children }: { children?: React.ReactNode }) => (
      <div data-testid="hero-button">{children}</div>
    ),
    { Label }
  )
  return {
    Button: HeroButton,
    LinkButton: () => null,
    useButton: () => ({}),
    cn: (...parts: Array<string | undefined>) => parts.filter(Boolean).join(' ')
  }
})

vi.mock('react-native', () => ({
  ActivityIndicator: ({ color }: { color?: string }) => (
    <span data-testid="spinner" data-color={color ?? ''} />
  ),
  View: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T): T => styles
  }
}))

vi.mock('../../theme', () => ({
  useNativeTheme: () => ({
    colors: {
      bgSurface: '#ffffff',
      borderControl: '#d0d0d0',
      textPrimary: '#111111',
      textSecondary: '#666666',
      primary: '#5BA8F5',
      textOnPrimary: '#ffffff',
      error: '#EF4444'
    },
    tokens: {
      fontFamily: 'System'
    }
  })
}))

import { Button } from '../Button'
import {
  getHeroButtonLabelStyle,
  getHeroButtonRootStyle,
  resolveHeroButtonRootStyleWithOverride
} from '../button-field.styles'
import { lightColors } from '../../../theme/light'
import { mobileControlTokens, sharedTokens } from '../../../theme/tokens'

describe('Native Button mixed children wrapping', () => {
  afterEach(cleanup)

  it('wraps string nodes inside HeroButton.Label when mixed with icons', () => {
    const { getAllByTestId, getByTestId } = render(
      <Button>
        <span data-testid="btn-icon">icon</span>
        Restore snapshot
      </Button>
    )

    expect(getByTestId('btn-icon')).toBeTruthy()
    const labels = getAllByTestId('hero-label')
    expect(labels).toHaveLength(1)
    expect(labels[0]?.textContent).toBe('Restore snapshot')
  })

  it('wraps number and string children inside HeroButton.Label across fragments', () => {
    const { getAllByTestId } = render(
      <Button>
        <>Delete {3} items</>
      </Button>
    )
    const numLabels = getAllByTestId('hero-label')
    expect(numLabels.map((n) => n.textContent)).toEqual(['Delete ', '3', ' items'])
  })

  it('maps sm / md / lg to the compact (32) / Input-height default (40) / large (48) tiers', () => {
    const compact = getHeroButtonRootStyle(lightColors, 'outline', 'sm')
    expect(compact.minHeight).toBe(mobileControlTokens.compactHeight)
    expect(compact.alignSelf).toBe('flex-start')

    const medium = getHeroButtonRootStyle(lightColors, 'outline', 'md')
    expect(medium.height).toBe(mobileControlTokens.height)
    expect(medium.minHeight).toBe(mobileControlTokens.height)
    expect(medium.borderRadius).toBe(sharedTokens.radius.md)
    expect(medium.paddingVertical).toBe(0)

    const large = getHeroButtonRootStyle(lightColors, 'outline', 'lg')
    expect(large.minHeight).toBe(mobileControlTokens.largeHeight)

    expect(
      getHeroButtonLabelStyle(lightColors, 'outline', undefined, undefined, 'md').fontSize
    ).toBe(getHeroButtonLabelStyle(lightColors, 'outline', undefined, undefined, 'sm').fontSize)

    const brandRoot = getHeroButtonRootStyle(lightColors, 'primary', 'md', true)
    const brandLabel = getHeroButtonLabelStyle(
      lightColors,
      'primary',
      undefined,
      undefined,
      'md',
      true
    )
    expect(brandRoot.backgroundColor).toBe(lightColors.primary)
    expect(brandRoot.borderColor).toBe(lightColors.primary)
    expect(brandLabel.color).toBe(lightColors.textOnPrimary)
    expect(brandLabel.fontWeight).toBe('600')

    // Default primary variant without brand keeps surface outline appearance
    const outlinePrimaryRoot = getHeroButtonRootStyle(lightColors, 'primary', 'md', false)
    expect(outlinePrimaryRoot.backgroundColor).toBe(lightColors.bgSurface)
  })

  it('strips conflicting flexShrink: 0 and alignSelf: flex-start when caller passes flexible layout style', () => {
    const compact = getHeroButtonRootStyle(lightColors, 'outline', 'sm')
    const flexSm = resolveHeroButtonRootStyleWithOverride(compact, { flex: 1, minWidth: 0 })
    expect(flexSm.flexShrink).toBeUndefined()
    expect(flexSm.alignSelf).toBeUndefined()

    const medium = getHeroButtonRootStyle(lightColors, 'outline', 'md')
    const flexMd = resolveHeroButtonRootStyleWithOverride(medium, [{ flex: 1, minWidth: 0 }])
    expect(flexMd.flexShrink).toBeUndefined()

    // Non-flexible override keeps original compact fallback untouched
    const nonFlex = resolveHeroButtonRootStyleWithOverride(compact, { marginTop: 8 })
    expect(nonFlex.flexShrink).toBe(0)
    expect(nonFlex.alignSelf).toBe('flex-start')
  })

  it('matches spinner color to resolved button foreground for brand and destructive loading states', () => {
    const brandView = render(
      <Button variant="brand" isLoading>
        Restore
      </Button>
    )
    expect(brandView.getByTestId('spinner').getAttribute('data-color')).toBe('#ffffff')
    cleanup()

    const dangerView = render(
      <Button variant="outlined" destructive isLoading>
        Purge
      </Button>
    )
    expect(dangerView.getByTestId('spinner').getAttribute('data-color')).toBe('#EF4444')
  })
})
