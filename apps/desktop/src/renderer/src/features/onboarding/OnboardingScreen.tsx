import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  APP_UI_LANGUAGE_ORDER,
  normalizeGraphAwakenNickname,
  type CompressionPromptLocale,
  type UserGender
} from '@baishou/shared'
import { useToast } from '@baishou/ui'
import { useSettingsStore } from '@baishou/store'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import {
  BRAND_BLUE_DARK,
  NUM_ONBOARDING_PAGES,
  ONBOARDING_PAGE,
  SLIDE_THEMES
} from './onboarding-theme'
import { OnboardingBackground } from './components/OnboardingBackground'
import { buildDesktopOnboardingSlides } from './OnboardingSlides'
import styles from './OnboardingScreen.module.css'

export const OnboardingScreen: React.FC = () => {
  const { t } = useTranslation()
  const toast = useToast()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const isPreview = searchParams.get('preview') === '1'
  const setLocale = useSettingsStore((s) => s.setLocale)
  const persistedLocale = useSettingsStore((s) => s.locale)
  const [currentPage, setCurrentPage] = useState(0)
  const [selectedPath, setSelectedPath] = useState('')
  const [isFinishing, setIsFinishing] = useState(false)
  const [selectedLanguage, setSelectedLanguage] = useState<CompressionPromptLocale | null>(null)
  const [languageConfirmed, setLanguageConfirmed] = useState(false)
  const [nickname, setNickname] = useState('')
  const [nicknameError, setNicknameError] = useState(false)
  const [birthday, setBirthday] = useState('')
  const [gender, setGender] = useState<UserGender | null>(null)
  const [customGender, setCustomGender] = useState('')
  const scrollViewportRef = useRef<HTMLDivElement>(null)
  const programmaticTargetRef = useRef<number | null>(null)

  const applyOnboardingLanguage = useCallback(
    async (lang: CompressionPromptLocale) => {
      setSelectedLanguage(lang)
      setLanguageConfirmed(true)
      setLocale(lang)
      try {
        const features = (await window.api.settings.getFeatures()) || {}
        await window.api.settings.setFeatures({ ...features, language: lang })
        await window.api.ensureDefaultLatteAssistant(lang)
      } catch (e) {
        console.warn('Failed to persist onboarding language', e)
      }
    },
    [setLocale]
  )

  const persistOnboardingProfile = useCallback(async () => {
    const name = normalizeGraphAwakenNickname(nickname)
    if (!name) return null
    try {
      const current = (await window.api.profile?.getProfile?.()) || {}
      await window.api.profile?.saveProfile?.({
        ...current,
        nickname: name,
        birthday: birthday.trim() || null,
        gender: gender ?? null,
        customGender: gender === 'other' && customGender.trim() ? customGender.trim() : null
      })
      await window.api.settings?.setGraphSelfNameConfigured?.(true)
    } catch (e) {
      console.warn('Failed to persist onboarding profile', e)
    }
    return name
  }, [birthday, customGender, gender, nickname])

  useEffect(() => {
    if (isPreview) return undefined

    const cleanup = window.api.onboarding.onReady(() => {
      navigate('/')
    })

    void window.api.onboarding.check().then((res) => {
      setSelectedPath(res.currentPath)
    })

    void window.api.profile
      ?.getProfile?.()
      .then((prof) => {
        if (!prof) return
        const normalized = normalizeGraphAwakenNickname(prof.nickname)
        if (normalized) setNickname(normalized)
        if (prof.birthday) setBirthday(String(prof.birthday).trim())
        if (prof.gender) setGender(prof.gender as UserGender)
        if (prof.customGender) setCustomGender(String(prof.customGender).trim())
      })
      .catch(() => {
        /* profile may not be ready yet */
      })

    return () => cleanup()
  }, [navigate, isPreview])

  useEffect(() => {
    if (isPreview) return

    const restoreLanguage = async () => {
      let lang: CompressionPromptLocale | null = null

      if (
        persistedLocale &&
        persistedLocale !== 'system' &&
        APP_UI_LANGUAGE_ORDER.includes(persistedLocale as CompressionPromptLocale)
      ) {
        lang = persistedLocale as CompressionPromptLocale
      } else {
        try {
          const features = (await window.api.settings.getFeatures()) || {}
          const saved = features.language
          if (
            typeof saved === 'string' &&
            APP_UI_LANGUAGE_ORDER.includes(saved as CompressionPromptLocale)
          ) {
            lang = saved as CompressionPromptLocale
          }
        } catch {
          /* settings may be unavailable before bootstrap */
        }
      }

      if (lang) {
        setSelectedLanguage(lang)
        setLanguageConfirmed(true)
        setLocale(lang)
      }
    }

    void restoreLanguage()
  }, [isPreview, persistedLocale, setLocale])

  useEffect(() => {
    if (!isPreview) return
    void window.api.onboarding.check().then((res) => {
      setSelectedPath(res.currentPath)
    })
  }, [isPreview])

  const goToPage = useCallback((page: number, options?: { animated?: boolean }) => {
    const target = Math.max(0, Math.min(page, NUM_ONBOARDING_PAGES - 1))
    programmaticTargetRef.current = target
    const viewport = scrollViewportRef.current
    if (!viewport) return

    viewport.scrollTo({
      left: target * viewport.clientWidth,
      behavior: options?.animated === false ? 'auto' : 'smooth'
    })
  }, [])

  const finishOnboarding = useCallback(async () => {
    if (isPreview) {
      navigate('/')
      return
    }

    if (!languageConfirmed || !selectedLanguage) {
      toast.showWarning(t('onboarding.language_required'))
      goToPage(ONBOARDING_PAGE.LANGUAGE)
      return
    }

    if (!normalizeGraphAwakenNickname(nickname)) {
      setNicknameError(true)
      toast.showWarning(t('onboarding.nickname_required'))
      goToPage(ONBOARDING_PAGE.PROFILE)
      return
    }

    setIsFinishing(true)
    try {
      if (selectedPath.trim()) {
        await window.api.onboarding.setDirectory(selectedPath.trim())
      }
      await persistOnboardingProfile()
      await window.api.ensureDefaultLatteAssistant(selectedLanguage)
      await window.api.onboarding.dismissLegacyMigrationPrompt?.()
      await window.api.onboarding.finish()
    } catch (e) {
      console.error('Failed to finish onboarding', e)
      setIsFinishing(false)
    }
  }, [
    goToPage,
    isPreview,
    languageConfirmed,
    navigate,
    nickname,
    persistOnboardingProfile,
    selectedLanguage,
    selectedPath,
    t,
    toast
  ])

  const handleNext = () => {
    if (isFinishing) return

    if (currentPage === ONBOARDING_PAGE.LANGUAGE) {
      if (!selectedLanguage) {
        toast.showWarning(t('onboarding.language_required'))
        return
      }
      void applyOnboardingLanguage(selectedLanguage)
    }

    if (currentPage === ONBOARDING_PAGE.PROFILE) {
      if (!normalizeGraphAwakenNickname(nickname)) {
        setNicknameError(true)
        toast.showWarning(t('onboarding.nickname_required'))
        return
      }
      void persistOnboardingProfile()
    }

    if (currentPage < NUM_ONBOARDING_PAGES - 1) {
      goToPage(currentPage + 1)
    } else {
      void finishOnboarding()
    }
  }

  const handlePrevious = () => {
    if (currentPage > 0) {
      goToPage(currentPage - 1)
    }
  }

  const handlePickDirectory = async () => {
    const path = await window.api.onboarding.pickDirectory()
    if (!path) return

    setSelectedPath(path)
    if (!isPreview) {
      await window.api.onboarding.setDirectory(path)
    }
  }

  const handleScroll = useCallback(() => {
    const viewport = scrollViewportRef.current
    if (!viewport || viewport.clientWidth === 0) return

    const page = Math.round(viewport.scrollLeft / viewport.clientWidth)
    const clampedPage = Math.max(0, Math.min(page, NUM_ONBOARDING_PAGES - 1))

    const pendingTarget = programmaticTargetRef.current
    if (pendingTarget !== null) {
      if (clampedPage !== pendingTarget) return
      programmaticTargetRef.current = null
    }

    if (!isPreview && clampedPage > ONBOARDING_PAGE.LANGUAGE && !languageConfirmed) {
      goToPage(ONBOARDING_PAGE.LANGUAGE, { animated: false })
      return
    }

    if (clampedPage > ONBOARDING_PAGE.PROFILE && !normalizeGraphAwakenNickname(nickname)) {
      setNicknameError(true)
      goToPage(ONBOARDING_PAGE.PROFILE, { animated: false })
      return
    }

    setCurrentPage((prev) => (clampedPage !== prev ? clampedPage : prev))
  }, [goToPage, isPreview, languageConfirmed, nickname])

  useEffect(() => {
    const viewport = scrollViewportRef.current
    if (!viewport) return

    const onResize = () => {
      goToPage(currentPage, { animated: false })
    }

    viewport.addEventListener('scroll', handleScroll, { passive: true })
    window.addEventListener('resize', onResize)
    return () => {
      viewport.removeEventListener('scroll', handleScroll)
      window.removeEventListener('resize', onResize)
    }
  }, [currentPage, goToPage, handleScroll])

  const theme = SLIDE_THEMES[currentPage]
  const isLast = currentPage === NUM_ONBOARDING_PAGES - 1
  const nextBlockedOnLanguage =
    !isPreview && currentPage === ONBOARDING_PAGE.LANGUAGE && !languageConfirmed
  const nextBlockedOnNickname =
    currentPage === ONBOARDING_PAGE.PROFILE && !normalizeGraphAwakenNickname(nickname)

  const slides = buildDesktopOnboardingSlides({
    selectedLanguage,
    onSelectLanguage: (lang) => void applyOnboardingLanguage(lang),
    nickname,
    nicknameError,
    onChangeNickname: (val) => {
      setNickname(val)
      if (nicknameError && normalizeGraphAwakenNickname(val)) {
        setNicknameError(false)
      }
    },
    birthday,
    onChangeBirthday: setBirthday,
    gender,
    onChangeGender: setGender,
    customGender,
    onChangeCustomGender: setCustomGender,
    selectedPath,
    onPickDirectory: handlePickDirectory
  })

  return (
    <div className={styles.screen}>
      <OnboardingBackground />

      <div className={styles.safeArea}>
        <div ref={scrollViewportRef} className={styles.scrollViewport}>
          {slides.map((renderSlide, index) => (
            <div key={index} className={styles.page}>
              <div className={styles.pageScrollContent}>{renderSlide()}</div>
            </div>
          ))}
        </div>

        <div className={styles.bottomControls}>
          <div className={styles.indicators}>
            {Array.from({ length: NUM_ONBOARDING_PAGES }).map((_, index) => {
              const active = currentPage === index
              return (
                <div
                  key={index}
                  className={styles.indicator}
                  style={{
                    width: active ? 20 : 7,
                    backgroundColor: active ? theme.iconColor : '#D1D5DB'
                  }}
                />
              )
            })}
          </div>

          <div className={styles.navActions}>
            {currentPage > 0 && (
              <button type="button" className={styles.backButton} onClick={handlePrevious}>
                <ChevronLeft size={12} color="#9CA3AF" />
                <span>{t('common.back')}</span>
              </button>
            )}

            <button
              type="button"
              className={styles.nextButton}
              onClick={handleNext}
              disabled={isFinishing || nextBlockedOnLanguage || nextBlockedOnNickname}
              style={{
                backgroundColor: isLast ? theme.iconColor : BRAND_BLUE_DARK
              }}
            >
              <span>
                {isFinishing
                  ? t('common.loading')
                  : isLast
                    ? t('onboarding.get_started')
                    : t('common.next')}
              </span>
              {!isLast && !isFinishing && <ChevronRight size={14} color="#FFFFFF" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
