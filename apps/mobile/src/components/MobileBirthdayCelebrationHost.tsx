import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { usePathname } from 'expo-router'
import {
  BIRTHDAY_CELEBRATED_STORAGE_KEY,
  type BirthdayCelebratedRecord,
  type BirthdayCelebrationDecision,
  evaluateBirthdayCelebration,
  getUserProfileFromSettings
} from '@baishou/shared'
import { ONBOARDING_STORAGE_KEY } from '../constants/storage'
import { subscribeUserProfileRefresh } from '../lib/user-profile-refresh-signal'
import { useBaishou } from '../providers/BaishouProvider'
import { BirthdayCelebrationModal } from './BirthdayCelebrationModal'

interface ActiveBirthdayCelebration {
  decision: BirthdayCelebrationDecision
  nickname: string | null
}

export interface MobileBirthdayHostCheckInput {
  birthday?: string | null
  nickname?: string | null
  now?: Date
  celebratedInSession?: BirthdayCelebratedRecord | null
}

export async function evaluateMobileBirthdayHostCheck(
  input: MobileBirthdayHostCheckInput
): Promise<ActiveBirthdayCelebration | null> {
  const onboardedRaw = await AsyncStorage.getItem(ONBOARDING_STORAGE_KEY)
  if (onboardedRaw !== '1') {
    return null
  }

  const decision = evaluateBirthdayCelebration({
    birthday: input.birthday,
    now: input.now ?? new Date(),
    onboardingCompleted: true,
    celebratedRecord: input.celebratedInSession ?? null
  })

  if (!decision.shouldCelebrate || !decision.monthDay) {
    return null
  }

  return {
    decision,
    nickname: input.nickname ?? null
  }
}

function msUntilNextLocalMidnight(nowMs: number): number {
  const now = new Date(nowMs)
  const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1)
  return Math.max(1000, nextMidnight.getTime() - nowMs)
}

export function MobileBirthdayCelebrationHost() {
  const { dbReady, services, vaultRevision } = useBaishou()
  const pathname = usePathname()
  const isOnboardingRoute = Boolean(pathname?.startsWith('/onboarding'))

  const [nowTick, setNowTick] = useState(() => Date.now())
  const [activeCelebration, setActiveCelebration] = useState<ActiveBirthdayCelebration | null>(null)
  // 仅在本次应用运行期内防重：冷启动重新打开软件时仍会送上生日祝福
  const celebratedInSessionRef = useRef<BirthdayCelebratedRecord | null>(null)

  useEffect(() => {
    void AsyncStorage.removeItem(BIRTHDAY_CELEBRATED_STORAGE_KEY).catch(() => undefined)
  }, [])

  const triggerEvaluation = useCallback(() => {
    setNowTick(Date.now())
  }, [])

  useEffect(() => {
    const unsubscribeProfile = subscribeUserProfileRefresh(triggerEvaluation)
    const appStateSubscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        triggerEvaluation()
      }
    })
    return () => {
      unsubscribeProfile()
      appStateSubscription.remove()
    }
  }, [triggerEvaluation])

  useEffect(() => {
    if (!dbReady || !services || isOnboardingRoute) {
      return
    }
    const midnightTimer = setTimeout(triggerEvaluation, msUntilNextLocalMidnight(nowTick))
    return () => {
      clearTimeout(midnightTimer)
    }
  }, [dbReady, services, isOnboardingRoute, nowTick, triggerEvaluation])

  useEffect(() => {
    if (!dbReady || !services || isOnboardingRoute) {
      setActiveCelebration(null)
      return
    }

    let cancelled = false
    const checkBirthday = async () => {
      try {
        const profile = await getUserProfileFromSettings(services.settingsManager)
        const result = await evaluateMobileBirthdayHostCheck({
          birthday: profile.birthday,
          nickname: profile.nickname,
          now: new Date(nowTick),
          celebratedInSession: celebratedInSessionRef.current
        })
        if (cancelled) {
          return
        }
        setActiveCelebration(result)
      } catch {
        if (!cancelled) {
          setActiveCelebration(null)
        }
      }
    }

    void checkBirthday()
    return () => {
      cancelled = true
    }
  }, [dbReady, services, vaultRevision, isOnboardingRoute, nowTick])

  const handleClose = useCallback(() => {
    if (
      activeCelebration &&
      activeCelebration.decision.monthDay &&
      activeCelebration.decision.year > 0
    ) {
      celebratedInSessionRef.current = {
        year: activeCelebration.decision.year,
        monthDay: activeCelebration.decision.monthDay
      }
    }
    setActiveCelebration(null)
  }, [activeCelebration])

  return (
    <BirthdayCelebrationModal
      visible={Boolean(activeCelebration)}
      nickname={activeCelebration?.nickname}
      onClose={handleClose}
    />
  )
}
