import type { LucideIcon } from 'lucide-react-native'
import {
  Cloud,
  FolderOpen,
  Languages,
  Layers,
  Library,
  Lock,
  PawPrint,
  User
} from 'lucide-react-native'

export const BRAND_BLUE = '#9AD4EA'
export const BRAND_BLUE_DARK = '#5BA8CD'

export const NUM_ONBOARDING_PAGES = 8

export const ONBOARDING_PAGE = {
  LANGUAGE: 0,
  WELCOME: 1,
  PROFILE: 2,
  PHILOSOPHY: 3,
  COMPRESSION: 4,
  STORAGE: 5,
  API: 6,
  PRIVACY: 7
} as const

export const ONBOARDING_BG_GRADIENT: [string, string] = ['#FFFBF5', '#D9EEF8']

/**
 * 引导页固定使用浅暖米白→晴空蓝渐变背景（OnboardingBackground），
 * 即使系统处于暗色模式也必须搭配高对比度浅底专属色板，避免近白文字不可读与深色卡片割裂。
 */
export const ONBOARDING_PALETTE = {
  textPrimary: '#1A1C23',
  textSecondary: '#4A5568',
  textTertiary: '#7B8798',
  textOnPrimary: '#FFFFFF',
  bgSurface: 'rgba(255, 255, 255, 0.90)',
  bgGlassSurface: 'rgba(255, 255, 255, 0.72)',
  borderMuted: 'rgba(26, 28, 35, 0.12)',
  borderControl: 'rgba(26, 28, 35, 0.16)',
  primary: BRAND_BLUE_DARK,
  error: '#EF4444'
} as const

export interface SlideTheme {
  iconColor: string
  glowColor: string
  icon: LucideIcon
}

export const SLIDE_THEMES: SlideTheme[] = [
  {
    iconColor: BRAND_BLUE_DARK,
    glowColor: 'rgba(91, 168, 205, 0.2)',
    icon: Languages
  },
  {
    iconColor: BRAND_BLUE,
    glowColor: 'rgba(154, 212, 234, 0.22)',
    icon: PawPrint
  },
  {
    iconColor: '#64B5F6',
    glowColor: 'rgba(100, 181, 246, 0.2)',
    icon: User
  },
  {
    iconColor: '#9B8DC4',
    glowColor: 'rgba(155, 141, 196, 0.2)',
    icon: Library
  },
  {
    iconColor: '#3D8FD9',
    glowColor: 'rgba(61, 143, 217, 0.2)',
    icon: Layers
  },
  {
    iconColor: '#FFB74D',
    glowColor: 'rgba(255, 183, 77, 0.15)',
    icon: FolderOpen
  },
  {
    iconColor: '#90CAF9',
    glowColor: 'rgba(144, 202, 249, 0.15)',
    icon: Cloud
  },
  {
    iconColor: '#81C784',
    glowColor: 'rgba(129, 199, 132, 0.15)',
    icon: Lock
  }
]
