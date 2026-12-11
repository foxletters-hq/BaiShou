import React, { useCallback, useEffect, useRef, useState } from 'react'
import { View, ScrollView, StatusBar } from 'react-native'
import { useRouter, useNavigation, useLocalSearchParams } from 'expo-router'
import { useTranslation } from 'react-i18next'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { ScreenSafeArea } from '@/src/components/ScreenSafeArea'
import {
  LEGACY_MIGRATION_PROMPT_DISMISSED_KEY,
  ONBOARDING_STORAGE_KEY
} from '../../constants/storage'
import { useStoragePermission } from '../../hooks/useStoragePermission'
import { NativeThemeProvider, useNativeThemeContext, useNativeToast } from '@baishou/ui/native'
import { NUM_ONBOARDING_PAGES, ONBOARDING_PAGE, SLIDE_THEMES } from './onboarding-theme'
import { styles } from './OnboardingScreen.styles'
import { useOnboardingPaging } from './useOnboardingPaging'
import { OnboardingBackground } from './components/OnboardingBackground'
import { OnboardingInfoSlide } from './OnboardingInfoSlide'
import { OnboardingLanguageSlide } from './components/OnboardingLanguageSlide'
import { OnboardingWelcomeSlide } from './components/OnboardingWelcomeSlide'
import { OnboardingProfileSlide } from './components/OnboardingProfileSlide'
import {
  OnboardingBottomControls,
  OnboardingStorageStepSlide,
  useOnboardingHardwareBack,
  useOnboardingWelcomeFloat
} from './components/OnboardingBottomControls'
import { useBaishou } from '@/src/providers/BaishouProvider'
import type { UserGender } from '@baishou/shared'
import {
  applyOnboardingUiLanguage,
  hasPersistedOnboardingUiLanguage,
  readOnboardingUiLanguage,
  syncOnboardingUiLanguageToVault,
  type OnboardingUiLanguage
} from '@/src/lib/onboarding-language.util'
import {
  normalizeOnboardingNickname,
  persistOnboardingNickname,
  persistOnboardingProfile,
  readOnboardingProfile,
  syncOnboardingNicknameToVault,
  syncOnboardingProfileToVault,
  type OnboardingProfileInput
} from '@/src/lib/onboarding-nickname.util'
import { isExternalStorageRequiredError } from '@/src/services/storage-permission.service'

// Re-export helpers for chrome/test compatibility
export { persistOnboardingNickname, syncOnboardingNicknameToVault }

export const OnboardingScreen: React.FC = () => {
  const router = useRouter()
  const { preview } = useLocalSearchParams<{ preview?: string }>()
  const isPreview = preview === '1'
  const navigation = useNavigation()
  const { t } = useTranslation()
  const toast = useNativeToast()
  const { seedColor, contentFontScale } = useNativeThemeContext()
  const storagePermission = useStoragePermission()
  const { services, dbReady, storageReady } = useBaishou()
  const [currentPage, setCurrentPage] = useState(0)
  const [selectedLanguage, setSelectedLanguage] = useState<OnboardingUiLanguage | null>(null)
  const [languageConfirmed, setLanguageConfirmed] = useState(false)
  const [nickname, setNickname] = useState('')
  const [nicknameError, setNicknameError] = useState(false)
  const [birthday, setBirthday] = useState('')
  const [gender, setGender] = useState<UserGender | null>(null)
  const [customGender, setCustomGender] = useState('')
  const scrollViewRef = useRef<ScrollView>(null)
  const programmaticTargetRef = useRef<number | null>(null)
  const allowLeaveRef = useRef(false)
  const [isMountingStorage, setIsMountingStorage] = useState(false)

  const storageReadyToAdvance =
    !storagePermission.isAndroid ||
    (storagePermission.permissionChecked &&
      storagePermission.granted === true &&
      (storageReady || storagePermission.isStoragePending))
  const nextBlockedOnStorage =
    currentPage === ONBOARDING_PAGE.STORAGE && storagePermission.isAndroid && !storageReadyToAdvance
  const nextBlockedOnLanguage =
    !isPreview &&
    currentPage === ONBOARDING_PAGE.LANGUAGE &&
    !languageConfirmed &&
    !selectedLanguage
  const nextBlockedOnNickname =
    currentPage === ONBOARDING_PAGE.PROFILE && !normalizeOnboardingNickname(nickname)

  const { goToPage, handlePrevious, handleScroll } = useOnboardingPaging({
    currentPage,
    setCurrentPage,
    languageConfirmed,
    isPreview,
    nickname,
    storageReadyToAdvance,
    scrollViewRef,
    programmaticTargetRef,
    setNicknameError,
    toast,
    t,
    normalizeNickname: normalizeOnboardingNickname
  })

  const welcomeScale = useOnboardingWelcomeFloat()
  useOnboardingHardwareBack({
    currentPage,
    goToPage,
    navigation,
    allowLeaveRef,
    isPreview
  })

  const ensureAndroidStorageMounted = async (): Promise<boolean> => {
    if (!storagePermission.isAndroid) return true
    if (!storagePermission.permissionChecked || storagePermission.granted !== true) {
      return false
    }
    if (storageReady) return true
    if (!dbReady) return false
    setIsMountingStorage(true)
    try {
      return await storagePermission.retryMount()
    } finally {
      setIsMountingStorage(false)
    }
  }

  useEffect(() => {
    if (isPreview) return
    void readOnboardingUiLanguage().then((lang) => {
      if (!lang) return
      setSelectedLanguage(lang)
      setLanguageConfirmed(true)
    })
    void readOnboardingProfile().then((prof) => {
      if (prof.nickname) setNickname(prof.nickname)
      if (prof.birthday) setBirthday(prof.birthday)
      if (prof.gender) setGender(prof.gender)
      if (prof.customGender) setCustomGender(prof.customGender)
    })
  }, [isPreview])

  const syncLanguageToVaultIfReady = useCallback(
    async (lang: OnboardingUiLanguage) => {
      if (isPreview || !dbReady || !storageReady || !services) return
      try {
        await syncOnboardingUiLanguageToVault(
          lang,
          {
            settingsManager: services.settingsManager,
            assistantManager: services.assistantManager
          },
          { preserveExistingSettings: true }
        )
      } catch (e) {
        if (!isExternalStorageRequiredError(e)) {
          console.warn('[Onboarding] vault language sync failed:', e)
        }
      }
    },
    [isPreview, dbReady, storageReady, services]
  )

  const persistLanguageSelection = async (lang: OnboardingUiLanguage) => {
    if (isPreview) {
      setLanguageConfirmed(true)
      return
    }
    await applyOnboardingUiLanguage(lang)
    setLanguageConfirmed(true)
    await syncLanguageToVaultIfReady(lang)
  }

  const syncProfileToVaultIfReady = useCallback(
    async (prof: OnboardingProfileInput) => {
      if (isPreview || !dbReady || !storageReady || !services) return
      try {
        await syncOnboardingProfileToVault(prof, services.settingsManager, {
          preserveExistingProfile: true
        })
      } catch (e) {
        if (!isExternalStorageRequiredError(e)) {
          console.warn('[Onboarding] vault profile sync failed:', e)
        }
      }
    },
    [isPreview, dbReady, storageReady, services]
  )

  const persistProfileSelection = async (
    prof: OnboardingProfileInput
  ): Promise<OnboardingProfileInput | null> => {
    if (isPreview) {
      const normalized = normalizeOnboardingNickname(prof.nickname)
      if (!normalized) return null
      setNickname(normalized)
      setBirthday(prof.birthday ?? '')
      setGender(prof.gender ?? null)
      setCustomGender(prof.customGender ?? '')
      return {
        nickname: normalized,
        birthday: prof.birthday ?? null,
        gender: prof.gender ?? null,
        customGender: prof.customGender ?? null
      }
    }
    const saved = await persistOnboardingProfile(prof)
    if (!saved) return null
    setNickname(saved.nickname)
    setBirthday(saved.birthday ?? '')
    setGender(saved.gender)
    setCustomGender(saved.customGender ?? '')
    await syncProfileToVaultIfReady(saved)
    return saved
  }

  useEffect(() => {
    if (isPreview || !selectedLanguage || !languageConfirmed) return
    void syncLanguageToVaultIfReady(selectedLanguage)
  }, [isPreview, selectedLanguage, languageConfirmed, syncLanguageToVaultIfReady])

  useEffect(() => {
    if (isPreview) return
    const name = normalizeOnboardingNickname(nickname)
    if (!name) return
    void syncProfileToVaultIfReady({ nickname: name, birthday, gender, customGender })
  }, [isPreview, nickname, birthday, gender, customGender, syncProfileToVaultIfReady])

  const requireLanguageBeforeLeave = async (): Promise<boolean> => {
    if (isPreview || languageConfirmed) return true
    const persisted = await hasPersistedOnboardingUiLanguage()
    if (persisted) {
      setLanguageConfirmed(true)
      return true
    }
    toast.showWarning(t('onboarding.language_required'))
    goToPage(ONBOARDING_PAGE.LANGUAGE, { animated: true })
    return false
  }

  const requireNicknameBeforeLeave = async (): Promise<boolean> => {
    const persisted = isPreview
      ? normalizeOnboardingNickname(nickname)
      : (normalizeOnboardingNickname(nickname) ?? (await readOnboardingProfile()).nickname)
    if (persisted) {
      setNickname(persisted)
      setNicknameError(false)
      return true
    }
    setNicknameError(true)
    toast.showWarning(t('onboarding.nickname_required'))
    goToPage(ONBOARDING_PAGE.PROFILE, { animated: true })
    return false
  }

  const finishOnboarding = async () => {
    if (!(await requireLanguageBeforeLeave())) return
    if (!(await requireNicknameBeforeLeave())) return
    if (isPreview) {
      allowLeaveRef.current = true
      router.back()
      return
    }
    if (storagePermission.isAndroid && storagePermission.granted === true && !storageReady) {
      const mounted = await ensureAndroidStorageMounted()
      if (!mounted) {
        toast.showWarning(t('storage.external_access_error'))
        return
      }
    }
    allowLeaveRef.current = true
    const name = normalizeOnboardingNickname(nickname)
    if (name) {
      await persistProfileSelection({ nickname: name, birthday, gender, customGender })
    }
    if (selectedLanguage) {
      await persistLanguageSelection(selectedLanguage)
    }
    await AsyncStorage.setItem(ONBOARDING_STORAGE_KEY, '1')
    await AsyncStorage.setItem(LEGACY_MIGRATION_PROMPT_DISMISSED_KEY, '1')
    router.replace('/(tabs)')
  }

  const handleNext = async () => {
    if (currentPage === ONBOARDING_PAGE.LANGUAGE) {
      if (!selectedLanguage) {
        toast.showWarning(t('onboarding.language_required'))
        return
      }
      await persistLanguageSelection(selectedLanguage)
    }

    if (currentPage === ONBOARDING_PAGE.PROFILE) {
      const saved = await persistProfileSelection({ nickname, birthday, gender, customGender })
      if (!saved?.nickname) {
        setNicknameError(true)
        toast.showWarning(t('onboarding.nickname_required'))
        return
      }
      setNicknameError(false)
    }

    if (storagePermission.isAndroid && currentPage === ONBOARDING_PAGE.STORAGE) {
      if (!storagePermission.permissionChecked) return
      if (storagePermission.granted !== true) {
        toast.showWarning(t('storage.all_files_access_settings_hint'))
        return
      }
      if (!storageReady && !(await ensureAndroidStorageMounted())) {
        toast.showWarning(t('storage.external_access_error'))
        return
      }
    }

    if (currentPage < NUM_ONBOARDING_PAGES - 1) {
      goToPage(currentPage + 1)
    } else {
      void finishOnboarding()
    }
  }

  const info = (page: number, title: string, body: string, slogan?: string) => () => (
    <OnboardingInfoSlide
      theme={SLIDE_THEMES[page]}
      title={t(title)}
      body={t(body)}
      slogan={slogan ? t(slogan) : undefined}
    />
  )

  const slides = [
    () => (
      <OnboardingLanguageSlide
        selectedLanguage={selectedLanguage}
        onSelectLanguage={(lang) => {
          setSelectedLanguage(lang)
          void persistLanguageSelection(lang).catch(() => {
            toast.showError(t('onboarding.language_save_error', '无法保存语言设置，请重试'))
          })
        }}
      />
    ),
    () => <OnboardingWelcomeSlide welcomeScale={welcomeScale} />,
    () => (
      <OnboardingProfileSlide
        nickname={nickname}
        onChangeNickname={(val) => {
          setNickname(val)
          if (nicknameError && normalizeOnboardingNickname(val)) setNicknameError(false)
        }}
        nicknameError={nicknameError}
        birthday={birthday}
        onChangeBirthday={setBirthday}
        gender={gender}
        onChangeGender={setGender}
        customGender={customGender}
        onChangeCustomGender={setCustomGender}
      />
    ),
    info(ONBOARDING_PAGE.PHILOSOPHY, 'onboarding.philosophy_title', 'onboarding.philosophy_desc'),
    info(
      ONBOARDING_PAGE.COMPRESSION,
      'onboarding.compression_title',
      'onboarding.compression_desc'
    ),
    () => (
      <OnboardingStorageStepSlide
        granted={storagePermission.granted}
        permissionChecked={storagePermission.permissionChecked}
        needsFullFileAccess={storagePermission.needsFullFileAccess}
        isStoragePending={storagePermission.isStoragePending || isMountingStorage}
        mountFailed={storagePermission.mountFailed}
        onRequestPermission={storagePermission.request}
        onRetryMount={() => void storagePermission.retryMount()}
      />
    ),
    info(ONBOARDING_PAGE.API, 'onboarding.api_guide_title', 'onboarding.api_guide_desc'),
    info(
      ONBOARDING_PAGE.PRIVACY,
      'onboarding.privacy_title',
      'onboarding.privacy_desc',
      'onboarding.slogan'
    )
  ]

  const isLast = currentPage === NUM_ONBOARDING_PAGES - 1
  const nextDimmed =
    nextBlockedOnLanguage ||
    nextBlockedOnNickname ||
    isMountingStorage ||
    (nextBlockedOnStorage && storagePermission.granted !== true)
  const nextLabel = isMountingStorage
    ? t('storage.mounting')
    : isLast
      ? t('onboarding.get_started')
      : t('common.next')

  return (
    <NativeThemeProvider
      themeMode="light"
      seedColor={seedColor}
      contentFontScale={contentFontScale}
    >
      <View style={styles.container}>
        <StatusBar barStyle="dark-content" backgroundColor="transparent" translucent />
        <OnboardingBackground />

        <ScreenSafeArea preset="screen" style={styles.safeArea}>
          <ScrollView
            ref={scrollViewRef}
            horizontal
            pagingEnabled
            scrollEnabled={isPreview || languageConfirmed || currentPage > ONBOARDING_PAGE.LANGUAGE}
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={handleScroll}
            scrollEventThrottle={16}
            style={styles.scrollView}
          >
            {slides.map((renderSlide, index) => (
              <View key={index} style={styles.page}>
                <ScrollView
                  contentContainerStyle={styles.pageScrollContent}
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  {renderSlide()}
                </ScrollView>
              </View>
            ))}
          </ScrollView>

          <OnboardingBottomControls
            currentPage={currentPage}
            isLast={isLast}
            isMountingStorage={isMountingStorage}
            nextDimmed={nextDimmed}
            nextDisabledTouchFeedback={
              nextBlockedOnLanguage || nextBlockedOnNickname || isMountingStorage
            }
            nextLabel={nextLabel}
            onPrevious={handlePrevious}
            onNext={() => void handleNext()}
          />
        </ScreenSafeArea>
      </View>
    </NativeThemeProvider>
  )
}
