import type { ButtonVariant } from 'heroui-native'

export type LegacyButtonVariant = 'elevated' | 'text' | 'outlined'

export type NativeButtonVariant = LegacyButtonVariant | ButtonVariant | 'brand'

export interface MappedButtonVariant {
  variant: ButtonVariant
  labelClassName?: string
  brand?: boolean
}

export function mapLegacyButtonVariant(
  variant: LegacyButtonVariant,
  destructive: boolean
): MappedButtonVariant {
  if (destructive) {
    return { variant: 'outline', labelClassName: 'text-danger' }
  }

  return { variant: 'outline' }
}

export function resolveNativeButtonVariant(
  variant: NativeButtonVariant = 'elevated',
  destructive: boolean
): MappedButtonVariant {
  if (variant === 'elevated' || variant === 'text' || variant === 'outlined') {
    return mapLegacyButtonVariant(variant, destructive)
  }
  if (variant === 'brand') {
    return destructive ? { variant: 'danger' } : { variant: 'primary', brand: true }
  }
  // 主 CTA 与桌面一致：描边表面，不用品牌实心；需要显式品牌蓝实心主 CTA 请使用 variant="brand"
  if (variant === 'primary' && !destructive) {
    return { variant: 'outline' }
  }
  if (destructive && (variant === 'primary' || variant === 'secondary')) {
    return { variant: 'danger' }
  }
  return { variant }
}
