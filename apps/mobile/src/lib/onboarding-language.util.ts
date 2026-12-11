import AsyncStorage from '@react-native-async-storage/async-storage'
import i18n from 'i18next'
import {
  APP_UI_LANGUAGE_ORDER,
  resolveBootstrapUiLocale,
  withSummaryPromptLocaleFromUi,
  type ResolvedAppUiLanguage,
  type SummaryConfig
} from '@baishou/shared'
import {
  ensureDefaultLatteAssistant,
  syncDefaultLatteAssistantLocale,
  type AssistantManagerService,
  type SettingsManagerService
} from '@baishou/core-mobile'
import { ONBOARDING_STORAGE_KEY, ONBOARDING_UI_LANGUAGE_KEY } from '../constants/storage'
import { getSystemLanguage } from './device-locale'

export type OnboardingUiLanguage = ResolvedAppUiLanguage

const LANGUAGE_LABELS: Record<OnboardingUiLanguage, string> = {
  zh: i18n.t('auto.apps.mobile.src.lib.onboarding.language.util.L20', '简体中文'),
  'zh-TW': i18n.t('auto.apps.mobile.src.lib.onboarding.language.util.L21', '繁體中文'),
  en: 'English',
  ja: i18n.t('auto.apps.mobile.src.lib.onboarding.language.util.L23', '日本語')
}

export const ONBOARDING_LANGUAGE_OPTIONS = APP_UI_LANGUAGE_ORDER.map((id) => ({
  id,
  label: LANGUAGE_LABELS[id]
}))

export function isOnboardingUiLanguage(value: string): value is OnboardingUiLanguage {
  return (APP_UI_LANGUAGE_ORDER as readonly string[]).includes(value)
}

export async function resolveMobileBootstrapUiLocale(
  settingsLanguage?: string | null
): Promise<ResolvedAppUiLanguage | null> {
  const hasOnboarded = (await AsyncStorage.getItem(ONBOARDING_STORAGE_KEY)) === '1'
  const onboardingLang = await readOnboardingUiLanguage()
  return resolveBootstrapUiLocale({
    savedLanguage: settingsLanguage,
    onboardingLanguage: onboardingLang,
    systemLocale: getSystemLanguage(),
    hasCompletedOnboarding: hasOnboarded
  })
}

/** 仅写入 AsyncStorage 并切换 i18n，不依赖外部存储权限 */
export async function applyOnboardingUiLanguage(lang: OnboardingUiLanguage): Promise<void> {
  await AsyncStorage.setItem(ONBOARDING_UI_LANGUAGE_KEY, lang)
  if (i18n.language !== lang) {
    await i18n.changeLanguage(lang)
  }
}

export interface SyncOnboardingLanguageOptions {
  /**
   * 挂载已有外部目录时，若磁盘 settings 已存在合法语言或自定义配置，
   * 保留原有语言与 summary_config 不被引导页默认值覆盖，其余旧设置项始终合并保留。
   */
  preserveExistingSettings?: boolean
}

/** 外部 BaiShou_Root 就绪后，将引导页语言同步到工作区 settings / 默认伙伴 */
export async function syncOnboardingUiLanguageToVault(
  lang: OnboardingUiLanguage,
  deps: {
    settingsManager: SettingsManagerService
    assistantManager: AssistantManagerService
  },
  options?: SyncOnboardingLanguageOptions
): Promise<void> {
  const existingSettings =
    (await deps.settingsManager.get<Record<string, unknown>>('settings')) || {}
  const existingLangRaw =
    typeof existingSettings.language === 'string' ? existingSettings.language.trim() : ''
  const hasExistingValidLanguage =
    existingLangRaw.length > 0 && isOnboardingUiLanguage(existingLangRaw)

  const effectiveLang: OnboardingUiLanguage =
    options?.preserveExistingSettings && hasExistingValidLanguage ? existingLangRaw : lang

  if (existingSettings.language !== effectiveLang) {
    await deps.settingsManager.set('settings', {
      ...existingSettings,
      language: effectiveLang
    })
  }

  await ensureDefaultLatteAssistant(deps.assistantManager, effectiveLang)
  if (!options?.preserveExistingSettings || !hasExistingValidLanguage) {
    await syncDefaultLatteAssistantLocale(deps.assistantManager, effectiveLang)
  }

  const summaryConfig = (await deps.settingsManager.get<SummaryConfig>('summary_config')) || {}
  const hasExistingSummaryLocale = Boolean(summaryConfig.promptLocale)
  if (!options?.preserveExistingSettings || !hasExistingSummaryLocale) {
    const { config: nextSummary, changed } = withSummaryPromptLocaleFromUi(
      summaryConfig,
      effectiveLang
    )
    if (changed) {
      await deps.settingsManager.set('summary_config', nextSummary)
    }
  }
}

export async function readOnboardingUiLanguage(): Promise<OnboardingUiLanguage | null> {
  const raw = await AsyncStorage.getItem(ONBOARDING_UI_LANGUAGE_KEY)
  if (raw && isOnboardingUiLanguage(raw)) return raw
  return null
}

export async function hasPersistedOnboardingUiLanguage(): Promise<boolean> {
  return (await readOnboardingUiLanguage()) !== null
}
