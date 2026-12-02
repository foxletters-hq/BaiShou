import { DEFAULT_BUILTIN_ASSISTANT_AVATAR_PATH } from './builtin-assistant-avatars.constants'
import {
  DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS,
  DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD,
  DEFAULT_ASSISTANT_CONTEXT_WINDOW
} from './assistant-memory-defaults.constants'
import {
  DEFAULT_LATTE_ASSISTANT_DESCRIPTIONS,
  getDefaultLatteAssistantDescription,
  getDefaultLatteAssistantSystemPrompt
} from './latte-assistant-prompt.defaults'

/** 各工作区内置默认伙伴的稳定 ID（与磁盘 JSON 文件名一致；遗留） */
export const DEFAULT_LATTE_ASSISTANT_ID = 'default'

/**
 * 系统特殊伙伴 Latte 的稳定 ID（新版本创建；升级时只新建、不改写旧伙伴）。
 * 与 {@link DEFAULT_LATTE_ASSISTANT_ID} 脱钩。
 */
export const SYSTEM_LATTE_ASSISTANT_ID = 'latte'

export const LATTE_ASSISTANT_NAME = 'Latte'

/** Q 版立绘（桌面 / 移动端共用，源文件在 packages/shared/assets/images/） */
export const LATTE_CHIBI_IMAGE_PATH = 'assets/images/latte-chibi.png'

/** 看板娘设置页顶部横幅图（1600px 轻量压缩版，桌面 / 移动端共用） */
export const LATTE_BANNER_IMAGE_PATH = 'assets/images/latte-banner-main.jpg'

/** @deprecated 请使用 {@link getDefaultLatteAssistantDescription} */
export const LATTE_ASSISTANT_DESCRIPTION = getDefaultLatteAssistantDescription('zh')

/** @deprecated 请使用 {@link getDefaultLatteAssistantSystemPrompt} */
export const LATTE_ASSISTANT_SYSTEM_PROMPT = getDefaultLatteAssistantSystemPrompt('zh')

/** 曾用于内置默认助手的旧名称（用于无损升级到 Latte） */
export const LEGACY_DEFAULT_ASSISTANT_NAMES = [
  '默认伙伴',
  'Default Companion',
  'Default Assistant',
  '預設夥伴',
  '默認夥伴',
  'デフォルトパートナー',
  'デフォルトアシスタント'
] as const

export type DefaultLatteAssistantSeed = {
  name: string
  description: string
  avatarPath: string
  systemPrompt: string
  isDefault: true
  isPinned: false
  contextWindow: number
  compressTokenThreshold: number
  compressKeepTurns: number
  assistantKind: 'companion'
}

export function getDefaultLatteAssistantSeed(locale?: string): DefaultLatteAssistantSeed {
  return {
    name: LATTE_ASSISTANT_NAME,
    description: getDefaultLatteAssistantDescription(locale),
    avatarPath: DEFAULT_BUILTIN_ASSISTANT_AVATAR_PATH,
    systemPrompt: getDefaultLatteAssistantSystemPrompt(locale),
    isDefault: true,
    isPinned: false,
    contextWindow: DEFAULT_ASSISTANT_CONTEXT_WINDOW,
    compressTokenThreshold: DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD,
    compressKeepTurns: DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS,
    assistantKind: 'companion'
  }
}

/** 系统 Latte 种子；isDefault 由 ensure 按仓状态决定，此处默认 false */
export type SystemLatteAssistantSeed = {
  name: string
  description: string
  avatarPath: string
  systemPrompt: string
  customSystemPrompt: string
  isDefault: false
  isPinned: false
  contextWindow: number
  compressTokenThreshold: number
  compressKeepTurns: number
  assistantKind: 'companion'
}

export function getSystemLatteAssistantSeed(locale?: string): SystemLatteAssistantSeed {
  return {
    name: LATTE_ASSISTANT_NAME,
    description: getDefaultLatteAssistantDescription(locale),
    avatarPath: DEFAULT_BUILTIN_ASSISTANT_AVATAR_PATH,
    systemPrompt: getDefaultLatteAssistantSystemPrompt(locale),
    customSystemPrompt: '',
    isDefault: false,
    isPinned: false,
    contextWindow: DEFAULT_ASSISTANT_CONTEXT_WINDOW,
    compressTokenThreshold: DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD,
    compressKeepTurns: DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS,
    assistantKind: 'companion'
  }
}

/** 系统默认 Latte 记忆出厂默认值代数（v2 = 无限上下文 + 20w 阈值 + 6 轮保留） */
export const LATTE_MEMORY_DEFAULTS_VERSION = 2

/**
 * 判断伙伴记忆参数是否仍处于旧版出厂默认值（尚未被用户自定义修改）：
 * - 旧版 v1a：有限 20 轮 + 60,000 阈值 + 3 轮保留
 * - 旧版 v1b：无限 -1 + 150,000 阈值 + 3 轮保留
 * - 历史过渡组合：(20 | -1) + (60,000 | 150,000) + (3 | null/undefined)
 */
export function isLegacyFactoryLatteMemoryConfig(input: {
  contextWindow?: number | null
  compressTokenThreshold?: number | null
  compressKeepTurns?: number | null
}): boolean {
  const cw = input.contextWindow
  const threshold = input.compressTokenThreshold
  const keepTurns = input.compressKeepTurns
  if (cw !== 20 && cw !== -1) return false
  if (threshold !== 60_000 && threshold !== 150_000) return false
  if (keepTurns !== 3 && keepTurns != null) return false
  return true
}

export function isSystemLatteAssistantId(id: string | null | undefined): boolean {
  return id === SYSTEM_LATTE_ASSISTANT_ID
}

/** 判断名称是否仍为出厂默认（Latte 或历史默认伙伴名），未被用户改名 */
export function isFactoryLatteAssistantName(name: string | null | undefined): boolean {
  const trimmed = name?.trim()
  if (!trimmed) return true
  if (trimmed.toLowerCase() === LATTE_ASSISTANT_NAME.toLowerCase()) return true
  return (LEGACY_DEFAULT_ASSISTANT_NAMES as readonly string[]).includes(trimmed)
}

/** 判断描述是否仍为出厂默认（空或四语言默认描述） */
export function isFactoryLatteAssistantDescription(
  description: string | null | undefined
): boolean {
  const trimmed = description?.trim()
  if (!trimmed) return true
  return Object.values(DEFAULT_LATTE_ASSISTANT_DESCRIPTIONS).some((desc) => desc === trimmed)
}

/** Core / IPC：禁止删除系统 Latte 时的稳定错误码 */
export const SYSTEM_LATTE_ASSISTANT_CANNOT_DELETE = 'SYSTEM_LATTE_ASSISTANT_CANNOT_DELETE'
