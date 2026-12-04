import { describe, it, expect } from 'vitest'
import {
  DEPRECATED_LATTE_ASSISTANT_SYSTEM_PROMPTS,
  isFactoryLatteAssistantSystemPrompt,
  isLegacyDefaultAssistantSystemPrompt,
  getDefaultLatteAssistantSystemPrompt
} from '../latte-assistant-prompt.defaults'
import {
  normalizeAppUiLanguage,
  resolveAppUiLanguageFromSystemLocale,
  resolveBootstrapUiLocale
} from '../../utils/app-ui-locale.util'

describe('app-ui-locale.util', () => {
  it('resolves zh-TW from system locale', () => {
    expect(resolveAppUiLanguageFromSystemLocale('zh-TW')).toBe('zh-TW')
    expect(resolveAppUiLanguageFromSystemLocale('zh-HK')).toBe('zh-TW')
  })

  it('defers bootstrap locale until onboarding language is chosen', () => {
    expect(
      resolveBootstrapUiLocale({
        savedLanguage: 'system',
        systemLocale: 'en-US',
        hasCompletedOnboarding: false
      })
    ).toBeNull()
  })

  it('uses explicit saved language before onboarding completion', () => {
    expect(
      resolveBootstrapUiLocale({
        savedLanguage: 'ja',
        hasCompletedOnboarding: false
      })
    ).toBe('ja')
  })

  it('falls back to system locale after onboarding completion', () => {
    expect(
      resolveBootstrapUiLocale({
        savedLanguage: 'system',
        systemLocale: 'en-US',
        hasCompletedOnboarding: true
      })
    ).toBe('en')
  })

  it('normalizes explicit app languages only', () => {
    expect(normalizeAppUiLanguage('zh-TW')).toBe('zh-TW')
    expect(normalizeAppUiLanguage('system')).toBeNull()
  })
})

describe('latte-assistant-prompt.defaults', () => {
  it('treats legacy default assistant prompt as factory', () => {
    expect(isLegacyDefaultAssistantSystemPrompt('你是一个友善且有创意的AI助手。')).toBe(true)
    expect(isFactoryLatteAssistantSystemPrompt('你是一个友善且有创意的AI助手。')).toBe(true)
  })

  it('recognizes all deprecated factory Latte prompts across 4 locales for lossless upgrade', () => {
    for (const deprecatedPrompt of DEPRECATED_LATTE_ASSISTANT_SYSTEM_PROMPTS) {
      expect(isFactoryLatteAssistantSystemPrompt(deprecatedPrompt)).toBe(true)
    }
    expect(isFactoryLatteAssistantSystemPrompt('这是用户自己手写的人设提示词')).toBe(false)
  })

  it('recognizes the app-named variant of the current default prompt as factory', () => {
    const current = getDefaultLatteAssistantSystemPrompt('zh')
    const previous = current
      .replace('也是这个应用的亲密伙伴', '也是白守的亲密伙伴')
      .replace('让每一次对话都更有温度', '让每一次对话都让白守更有温度')
    expect(previous).not.toBe(current)
    expect(isFactoryLatteAssistantSystemPrompt(previous)).toBe(true)
    expect(current).not.toContain('白守')
  })

  it('returns localized default prompt with canonical 3rd-gen appearance and natural lines', () => {
    const zh = getDefaultLatteAssistantSystemPrompt('zh')
    const zhTW = getDefaultLatteAssistantSystemPrompt('zh-TW')
    const en = getDefaultLatteAssistantSystemPrompt('en')
    const ja = getDefaultLatteAssistantSystemPrompt('ja')

    expect(en.startsWith('You are Latte.')).toBe(true)
    expect(zh.includes('你是 Latte')).toBe(true)
    expect(zh.includes('## 爱好')).toBe(true)
    expect(zh.includes('## 典型台词')).toBe(true)
    expect(zh.includes('复古金色圆怀表')).toBe(true)
    expect(zh.includes('日记本给你留着空页呢')).toBe(true)
    expect(zh.includes('骄傲归骄傲')).toBe(false)

    expect(zhTW.includes('復古金色圓懷錶')).toBe(true)
    expect(en.includes('pocket watch')).toBe(true)
    expect(ja.includes('懐中時計')).toBe(true)
  })
})
