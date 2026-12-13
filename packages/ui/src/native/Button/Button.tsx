import React, { forwardRef } from 'react'
import { ActivityIndicator, View, type StyleProp, type ViewStyle } from 'react-native'
import {
  Button as HeroButton,
  LinkButton,
  useButton,
  cn,
  type ButtonRootProps
} from 'heroui-native'
import { useNativeTheme } from '../theme'
import {
  resolveNativeButtonVariant,
  type LegacyButtonVariant,
  type NativeButtonVariant
} from './button.utils'
import {
  getHeroButtonLabelStyle,
  getHeroButtonRootStyle,
  resolveHeroButtonRootStyleWithOverride
} from './button-field.styles'
import { sharedTokens } from '../../theme/tokens'

export type { LegacyButtonVariant, NativeButtonVariant }
export { LinkButton, useButton }

export interface NativeButtonProps extends Pick<
  ButtonRootProps,
  | 'onPress'
  | 'style'
  | 'className'
  | 'accessibilityLabel'
  | 'accessibilityRole'
  | 'testID'
  | 'hitSlop'
  | 'size'
  | 'isIconOnly'
> {
  variant?: NativeButtonVariant
  isLoading?: boolean
  /** 危险操作样式 */
  destructive?: boolean
  disabled?: boolean
  isDisabled?: boolean
  children: React.ReactNode
}

type HeroButtonRef = React.ComponentRef<typeof HeroButton>

const NativeButtonRoot = forwardRef<HeroButtonRef, NativeButtonProps>(
  (
    {
      variant = 'elevated',
      isLoading = false,
      destructive = false,
      children,
      disabled,
      isDisabled,
      className,
      style,
      size = 'sm',
      ...props
    },
    ref
  ) => {
    const { colors, tokens } = useNativeTheme()
    const {
      variant: heroVariant,
      labelClassName,
      brand = false
    } = resolveNativeButtonVariant(variant, destructive)
    const mergedDisabled = Boolean(disabled || isDisabled || isLoading)
    const rootFallback = getHeroButtonRootStyle(colors, heroVariant, size, brand)
    const labelFallback = getHeroButtonLabelStyle(
      colors,
      heroVariant,
      labelClassName,
      tokens.fontFamily,
      size,
      brand
    )
    const mergedStyle: StyleProp<ViewStyle> =
      typeof style === 'function'
        ? undefined
        : [resolveHeroButtonRootStyleWithOverride(rootFallback, style), style]

    const wrapLabel = (text: string | number, key?: React.Key) => (
      <HeroButton.Label key={key} className={cn(labelClassName)} style={labelFallback}>
        {text}
      </HeroButton.Label>
    )

    const renderLabel = (node: React.ReactNode): React.ReactNode => {
      if (typeof node === 'string' || typeof node === 'number') {
        return wrapLabel(node)
      }
      if (Array.isArray(node)) {
        return node.map((child, index) => {
          if (typeof child === 'string' || typeof child === 'number') {
            return wrapLabel(child, `label-${index}`)
          }
          if (Array.isArray(child)) {
            return renderLabel(child)
          }
          return child
        })
      }
      if (
        React.isValidElement<{ children?: React.ReactNode }>(node) &&
        node.type === React.Fragment
      ) {
        return <>{renderLabel(node.props.children)}</>
      }
      return node
    }

    const spinnerColor =
      typeof labelFallback.color === 'string'
        ? labelFallback.color
        : brand
          ? colors.textOnPrimary
          : undefined

    const content = isLoading ? (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: typeof rootFallback.gap === 'number' ? rootFallback.gap : sharedTokens.spacing.xsPlus
        }}
      >
        <ActivityIndicator size="small" color={spinnerColor} />
        {renderLabel(children)}
      </View>
    ) : (
      renderLabel(children)
    )

    return (
      <HeroButton
        ref={ref}
        variant={heroVariant}
        size={size}
        isDisabled={mergedDisabled}
        className={className}
        style={
          typeof style === 'function'
            ? (state) => {
                const resolved = style(state)
                return [resolveHeroButtonRootStyleWithOverride(rootFallback, resolved), resolved]
              }
            : mergedStyle
        }
        {...props}
      >
        {content}
      </HeroButton>
    )
  }
)

NativeButtonRoot.displayName = 'NativeButton'

export const Button = Object.assign(NativeButtonRoot, {
  Label: HeroButton.Label
})
