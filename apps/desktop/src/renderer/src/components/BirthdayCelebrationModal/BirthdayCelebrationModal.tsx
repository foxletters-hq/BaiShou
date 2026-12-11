import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Button } from '@baishou/ui/desktop/Button/Button'
import { Modal } from '@baishou/ui/desktop/Modal/Modal'
import { resolveBirthdayDisplayNickname } from '@baishou/shared'
import styles from './BirthdayCelebrationModal.module.css'

export interface BirthdayCelebrationModalProps {
  isOpen: boolean
  nickname?: string | null
  onClose: () => void
}

type ConfettiTone = 'tonePrimary' | 'toneWarning' | 'toneSuccess' | 'tonePink' | 'toneBlue'
type ConfettiShape = 'shapeRibbon' | 'shapePetal' | 'shapeDot'

interface ConfettiSeed {
  id: string
  left: string
  delay: string
  duration: string
  tone: ConfettiTone
  shape: ConfettiShape
  drift: 'driftLeft' | 'driftRight'
}

const FULLSCREEN_CONFETTI_SEEDS: readonly ConfettiSeed[] = Array.from({ length: 24 }, (_, idx) => {
  const tones: readonly ConfettiTone[] = [
    'tonePrimary',
    'toneWarning',
    'tonePink',
    'toneSuccess',
    'toneBlue'
  ]
  const shapes: readonly ConfettiShape[] = ['shapeRibbon', 'shapePetal', 'shapeDot']
  const durations = ['2.8s', '3.2s', '3.6s', '4.1s']
  return {
    id: `fs-${idx}`,
    left: `${4 + ((idx * 39) % 92)}%`,
    delay: `${((idx % 8) * 0.28).toFixed(2)}s`,
    duration: durations[idx % durations.length],
    tone: tones[idx % tones.length],
    shape: shapes[idx % shapes.length],
    drift: idx % 2 === 0 ? 'driftLeft' : 'driftRight'
  }
})

const MODAL_CONFETTI_SEEDS: readonly ConfettiSeed[] = Array.from({ length: 12 }, (_, idx) => {
  const tones: readonly ConfettiTone[] = [
    'toneWarning',
    'tonePink',
    'tonePrimary',
    'toneBlue',
    'toneSuccess'
  ]
  const shapes: readonly ConfettiShape[] = ['shapePetal', 'shapeRibbon', 'shapeDot']
  return {
    id: `modal-${idx}`,
    left: `${6 + idx * 8}%`,
    delay: `${((idx % 5) * 0.32).toFixed(2)}s`,
    duration: `${(2.6 + (idx % 3) * 0.4).toFixed(1)}s`,
    tone: tones[idx % tones.length],
    shape: shapes[idx % shapes.length],
    drift: idx % 2 === 0 ? 'driftLeft' : 'driftRight'
  }
})

export function BirthdayCelebrationModal({
  isOpen,
  nickname,
  onClose
}: BirthdayCelebrationModalProps) {
  const { t } = useTranslation()

  if (!isOpen) {
    return null
  }

  const displayNickname = resolveBirthdayDisplayNickname(nickname)
  const titleText = displayNickname
    ? t('birthday.title_named', '生日快乐，{{name}}！', { name: displayNickname })
    : t('birthday.title_default', '生日快乐！')

  const fullscreenConfetti =
    typeof document !== 'undefined'
      ? createPortal(
          <div
            className={styles.fullscreenConfettiLayer}
            aria-hidden="true"
            data-testid="birthday-fullscreen-confetti"
          >
            {FULLSCREEN_CONFETTI_SEEDS.map((piece) => (
              <span
                key={piece.id}
                data-testid="birthday-fullscreen-confetti-piece"
                className={`${styles.fullscreenConfettiPiece} ${styles[piece.tone]} ${styles[piece.shape]} ${styles[piece.drift]}`}
                style={{
                  left: piece.left,
                  animationDelay: piece.delay,
                  animationDuration: piece.duration
                }}
              />
            ))}
          </div>,
          document.body
        )
      : null

  return (
    <>
      {fullscreenConfetti}
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        closeOnOverlayClick={true}
        animation="scale"
        zIndex={1000}
        className={styles.birthdayModal}
      >
        <div className={styles.celebrateBody}>
          <div
            className={styles.celebrateConfettiLayer}
            aria-hidden="true"
            data-testid="birthday-modal-confetti"
          >
            {MODAL_CONFETTI_SEEDS.map((piece) => (
              <span
                key={piece.id}
                className={`${styles.modalConfettiPiece} ${styles[piece.tone]} ${styles[piece.shape]}`}
                style={{
                  left: piece.left,
                  animationDelay: piece.delay,
                  animationDuration: piece.duration
                }}
              />
            ))}
          </div>

          <div className={styles.celebrateStage}>
            <div className={styles.celebrateGlowPulse} aria-hidden="true" />
            <div className={styles.celebrateIconRing}>
              <span
                className={styles.cakeEmoji}
                role="img"
                aria-label={t('birthday.cake_aria', '生日蛋糕')}
              >
                🎂
              </span>
            </div>
          </div>

          <h2 className={styles.celebrateTitle}>{titleText}</h2>

          <p className={styles.celebrateSubtitle}>
            {t('birthday.subtitle', '今天是属于你的特别日子，白守陪你又走过了一岁光阴。')}
          </p>

          <div className={styles.celebrateWishCard}>
            {t(
              'birthday.wish_card',
              '愿新的一岁平安顺遂、眼底常有星光，所有值得珍藏的小确幸都能如约而至，把日常认真写进生活的每一页。'
            )}
          </div>

          <div className={styles.celebrateFooter}>
            <Button variant="elevated" className={styles.confirmBtn} onClick={onClose}>
              {t('birthday.confirm_btn', '收下这份祝福')}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  )
}
