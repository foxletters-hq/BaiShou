import React from 'react'
import { useTranslation } from 'react-i18next'
import {
  getUserGenderI18nKey,
  normalizeGraphAwakenNickname,
  USER_GENDERS,
  type CompressionPromptLocale,
  type UserGender
} from '@baishou/shared'
import { Input } from '@baishou/ui'
import icon from '../../../../../resources/icon.png?asset'
import { ONBOARDING_PAGE, SLIDE_THEMES } from './onboarding-theme'
import { OnboardingGlowIcon } from './components/OnboardingGlowIcon'
import { OnboardingStorageSlide } from './components/OnboardingStorageSlide'
import { OnboardingLanguagePage } from './OnboardingLanguagePage'
import { GraphAwakenBirthdayField } from '../graph/GraphAwakenBirthdayField'
import styles from './OnboardingScreen.module.css'

export interface DesktopOnboardingSlidesProps {
  selectedLanguage: CompressionPromptLocale | null
  onSelectLanguage: (lang: CompressionPromptLocale) => void
  nickname: string
  nicknameError: boolean
  onChangeNickname: (next: string) => void
  birthday: string
  onChangeBirthday: (next: string) => void
  gender: UserGender | null
  onChangeGender: (next: UserGender | null) => void
  customGender: string
  onChangeCustomGender: (next: string) => void
  selectedPath: string
  onPickDirectory: () => Promise<void>
}

export function buildDesktopOnboardingSlides(
  props: DesktopOnboardingSlidesProps
): Array<() => React.ReactNode> {
  return [
    () => (
      <OnboardingLanguagePage
        selectedLanguage={props.selectedLanguage}
        onSelectLanguage={props.onSelectLanguage}
      />
    ),
    () => <DesktopOnboardingWelcomeSlide />,
    () => (
      <DesktopOnboardingProfileSlide
        nickname={props.nickname}
        nicknameError={props.nicknameError}
        onChangeNickname={props.onChangeNickname}
        birthday={props.birthday}
        onChangeBirthday={props.onChangeBirthday}
        gender={props.gender}
        onChangeGender={props.onChangeGender}
        customGender={props.customGender}
        onChangeCustomGender={props.onChangeCustomGender}
      />
    ),
    () => (
      <DesktopOnboardingInfoSlide
        page={ONBOARDING_PAGE.PHILOSOPHY}
        titleKey="onboarding.philosophy_title"
        bodyKey="onboarding.philosophy_desc"
      />
    ),
    () => (
      <DesktopOnboardingInfoSlide
        page={ONBOARDING_PAGE.COMPRESSION}
        iconSize={56}
        titleKey="onboarding.compression_title"
        bodyKey="onboarding.compression_desc"
      />
    ),
    () => (
      <DesktopOnboardingStoragePage
        selectedPath={props.selectedPath}
        onPickDirectory={props.onPickDirectory}
      />
    ),
    () => (
      <DesktopOnboardingInfoSlide
        page={ONBOARDING_PAGE.API}
        titleKey="onboarding.api_guide_title"
        bodyKey="onboarding.api_guide_desc"
      />
    ),
    () => (
      <DesktopOnboardingInfoSlide
        page={ONBOARDING_PAGE.PRIVACY}
        titleKey="onboarding.privacy_title"
        bodyKey="onboarding.privacy_desc"
        sloganKey="onboarding.slogan"
      />
    )
  ]
}

const DesktopOnboardingWelcomeSlide: React.FC = () => {
  const { t } = useTranslation()
  return (
    <div className={styles.slideInner}>
      <div className={styles.welcomeIconWrap}>
        <img src={icon} alt={t('common.app_title', 'BaiShou')} className={styles.welcomeIcon} />
      </div>
      <h1 className={styles.welcomeTitle}>{t('onboarding.welcome_title')}</h1>
      <p className={styles.welcomeTagline}>{t('onboarding.welcome_tagline')}</p>
      <p className={styles.welcomeDesc}>{t('onboarding.welcome_desc')}</p>
    </div>
  )
}

const DesktopOnboardingProfileSlide: React.FC<{
  nickname: string
  nicknameError: boolean
  onChangeNickname: (next: string) => void
  birthday: string
  onChangeBirthday: (next: string) => void
  gender: UserGender | null
  onChangeGender: (next: UserGender | null) => void
  customGender: string
  onChangeCustomGender: (next: string) => void
}> = ({
  nickname,
  nicknameError,
  onChangeNickname,
  birthday,
  onChangeBirthday,
  gender,
  onChangeGender,
  customGender,
  onChangeCustomGender
}) => {
  const { t } = useTranslation()
  return (
    <div className={styles.slideInner}>
      <OnboardingGlowIcon theme={SLIDE_THEMES[ONBOARDING_PAGE.PROFILE]} />
      <div className={styles.slideSpacerMedium} />
      <h2 className={styles.slideTitle}>{t('onboarding.profile_title')}</h2>
      <div className={styles.profileForm}>
        <div className={styles.profileField}>
          <div className={styles.labelRow}>
            <span className={styles.profileLabel}>{t('onboarding.nickname_label')}</span>
            <span className={styles.requiredMark}>*</span>
          </div>
          <Input
            value={nickname}
            onChange={(e) => onChangeNickname(e.target.value)}
            placeholder={t('onboarding.nickname_placeholder')}
            error={
              nicknameError && !normalizeGraphAwakenNickname(nickname)
                ? t('onboarding.nickname_required')
                : undefined
            }
          />
        </div>

        <div className={styles.profileField}>
          <span className={styles.profileLabel}>{t('onboarding.birthday_label')}</span>
          <GraphAwakenBirthdayField
            value={birthday}
            onChange={onChangeBirthday}
            placeholder={t('onboarding.birthday_placeholder')}
          />
        </div>

        <div className={styles.profileField}>
          <span className={styles.profileLabel}>{t('onboarding.gender_label')}</span>
          <div className={styles.genderRow} role="radiogroup">
            {USER_GENDERS.map((g) => {
              const active = gender === g
              return (
                <button
                  key={g}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={active ? styles.genderChipActive : styles.genderChip}
                  onClick={() => onChangeGender(active ? null : g)}
                >
                  {t(getUserGenderI18nKey(g))}
                </button>
              )
            })}
          </div>
          {gender === 'other' ? (
            <Input
              value={customGender}
              onChange={(e) => onChangeCustomGender(e.target.value)}
              placeholder={t('profile.custom_gender_placeholder')}
            />
          ) : null}
        </div>
      </div>
    </div>
  )
}

const DesktopOnboardingStoragePage: React.FC<{
  selectedPath: string
  onPickDirectory: () => Promise<void>
}> = ({ selectedPath, onPickDirectory }) => {
  const { t } = useTranslation()
  return (
    <div className={styles.slideInner}>
      <OnboardingGlowIcon theme={SLIDE_THEMES[ONBOARDING_PAGE.STORAGE]} />
      <div className={styles.slideSpacerLarge} />
      <h2 className={styles.slideTitle}>{t('onboarding.storage_title')}</h2>
      <div className={styles.slideSpacerMedium} />
      <p className={styles.slideBody}>{t('onboarding.storage_desc')}</p>
      <div className={styles.slideSpacerLarge} />
      <OnboardingStorageSlide rootPath={selectedPath} onChangeStorage={onPickDirectory} />
    </div>
  )
}

const DesktopOnboardingInfoSlide: React.FC<{
  page: number
  iconSize?: number
  titleKey: string
  bodyKey: string
  sloganKey?: string
}> = ({ page, iconSize, titleKey, bodyKey, sloganKey }) => {
  const { t } = useTranslation()
  return (
    <div className={styles.slideInner}>
      <OnboardingGlowIcon theme={SLIDE_THEMES[page]} size={iconSize} />
      <div className={styles.slideSpacerLarge} />
      <h2 className={styles.slideTitle}>{t(titleKey)}</h2>
      <div className={styles.slideSpacerMedium} />
      <p className={styles.slideBody}>{t(bodyKey)}</p>
      {sloganKey ? (
        <>
          <div className={styles.sloganSpacer} />
          <p className={styles.slogan}>{t(sloganKey)}</p>
        </>
      ) : null}
    </div>
  )
}
