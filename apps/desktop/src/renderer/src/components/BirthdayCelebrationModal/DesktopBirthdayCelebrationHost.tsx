import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import {
  BIRTHDAY_CELEBRATED_STORAGE_KEY,
  type BirthdayCelebratedRecord,
  evaluateBirthdayCelebration
} from '@baishou/shared'
import { useUserProfileStore } from '@baishou/store'
import { subscribeDesktopVaultScope } from '../../cache/desktop-vault-scope'
import { BirthdayCelebrationModal } from './BirthdayCelebrationModal'

function clearLegacyDesktopCelebratedRecord(): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return
  }
  try {
    window.localStorage.removeItem(BIRTHDAY_CELEBRATED_STORAGE_KEY)
  } catch {
    // 隐私模式或存储受限时静默忽略
  }
}

function msUntilNextLocalMidnight(nowMs: number): number {
  const now = new Date(nowMs)
  const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1)
  return Math.max(1000, nextMidnight.getTime() - nowMs)
}

export function DesktopBirthdayCelebrationHost() {
  const location = useLocation()
  const isWelcomeRoute = location.pathname.startsWith('/welcome')
  const profile = useUserProfileStore((state) => state.profile)
  const isLoading = useUserProfileStore((state) => state.isLoading)
  const loadProfile = useUserProfileStore((state) => state.loadProfile)

  const [onboardingCompleted, setOnboardingCompleted] = useState(false)
  const [nowTick, setNowTick] = useState(() => Date.now())
  // 仅在本次应用运行期内防重：关闭软件/刷新后重新打开仍会送上生日祝福
  const [celebratedInSession, setCelebratedInSession] = useState<BirthdayCelebratedRecord | null>(
    null
  )
  const requestedProfileRef = useRef(false)

  useEffect(() => {
    clearLegacyDesktopCelebratedRecord()
  }, [])

  useEffect(() => {
    if (isWelcomeRoute) {
      setOnboardingCompleted(false)
      requestedProfileRef.current = false
      return
    }

    let cancelled = false
    const checkOnboarding = async () => {
      try {
        const res = await window.api?.onboarding?.check?.()
        if (!cancelled) {
          setOnboardingCompleted(res?.needsOnboarding === false)
        }
      } catch {
        if (!cancelled) {
          setOnboardingCompleted(false)
        }
      }
    }

    void checkOnboarding()
    return () => {
      cancelled = true
    }
  }, [isWelcomeRoute])

  useEffect(() => {
    if (!onboardingCompleted || isWelcomeRoute) {
      return
    }
    if (!profile && !isLoading && !requestedProfileRef.current) {
      requestedProfileRef.current = true
      void loadProfile()
    }
  }, [onboardingCompleted, isWelcomeRoute, profile, isLoading, loadProfile])

  useEffect(() => {
    if (!onboardingCompleted || isWelcomeRoute) {
      return
    }
    const refreshNow = () => {
      setNowTick(Date.now())
    }
    const handleVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        refreshNow()
      }
    }

    window.addEventListener('focus', refreshNow)
    document.addEventListener('visibilitychange', handleVisibility)

    const midnightTimer = window.setTimeout(refreshNow, msUntilNextLocalMidnight(nowTick))
    const unsubscribeVault = subscribeDesktopVaultScope(() => {
      requestedProfileRef.current = false
      refreshNow()
      void loadProfile()
    })

    return () => {
      window.removeEventListener('focus', refreshNow)
      document.removeEventListener('visibilitychange', handleVisibility)
      window.clearTimeout(midnightTimer)
      unsubscribeVault()
    }
  }, [onboardingCompleted, isWelcomeRoute, nowTick, loadProfile])

  const decision =
    isWelcomeRoute || !onboardingCompleted || !profile
      ? { shouldCelebrate: false, year: 0, monthDay: null }
      : evaluateBirthdayCelebration({
          birthday: profile.birthday,
          now: new Date(nowTick),
          onboardingCompleted,
          celebratedRecord: celebratedInSession
        })

  const handleClose = () => {
    if (decision.monthDay && decision.year > 0) {
      setCelebratedInSession({
        year: decision.year,
        monthDay: decision.monthDay
      })
    }
  }

  return (
    <BirthdayCelebrationModal
      isOpen={decision.shouldCelebrate}
      nickname={profile?.nickname}
      onClose={handleClose}
    />
  )
}
