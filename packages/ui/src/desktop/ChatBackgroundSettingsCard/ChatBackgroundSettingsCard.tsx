import React, { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, ImagePlus } from 'lucide-react'
import {
  CHAT_BACKGROUND_BLUR_MAX,
  CHAT_BACKGROUND_BLUR_MIN,
  CHAT_BACKGROUND_OVERLAY_TRANSPARENCY_MAX,
  CHAT_BACKGROUND_OVERLAY_TRANSPARENCY_MIN,
  chatBackgroundOverlayAlpha,
  chatBackgroundOverlayOpacityFromTransparency,
  chatBackgroundOverlayTransparencyFromOpacity,
  chatBackgroundOverlayTransparencyProgress,
  normalizeChatBackgroundBlur,
  normalizeChatBackgroundOverlayOpacity
} from '@baishou/shared'
import { Button } from '../Button/Button'
import { Modal } from '../Modal/Modal'
import '../shared/SettingsListTile.css'
import './ChatBackgroundSettingsCard.css'

export interface ChatBackgroundSettingsProps {
  backgroundPath?: string | null
  blur?: number
  overlayOpacity?: number
  /** 当前活跃小窝名称；用于在副标题和弹窗中提示按小窝独立生效 */
  activeVaultName?: string | null
  onPickBackground: () => void
  onClearBackground: () => void
  onBlurChange?: (value: number) => void
  onOverlayOpacityChange?: (value: number) => void
  embedded?: boolean
  isLast?: boolean
}

interface WallpaperRangeControlProps {
  label: string
  readout: string
  min: number
  max: number
  value: number
  progressRatio: number
  onDraftChange: (next: number) => void
  onCommit: () => void
}

const WallpaperRangeControl: React.FC<WallpaperRangeControlProps> = ({
  label,
  readout,
  min,
  max,
  value,
  progressRatio,
  onDraftChange,
  onCommit
}) => {
  const clampedRatio = Math.min(1, Math.max(0, progressRatio))
  return (
    <div className="bs-wallpaper-control">
      <div className="bs-wallpaper-control-header">
        <span className="bs-wallpaper-control-title">{label}</span>
        <span className="bs-wallpaper-control-readout">{readout}</span>
      </div>
      <input
        type="range"
        className="bs-wallpaper-slider"
        min={min}
        max={max}
        step={1}
        value={value}
        aria-label={label}
        onChange={(event) => onDraftChange(Number(event.currentTarget.value))}
        onPointerUp={onCommit}
        onMouseUp={onCommit}
        onKeyUp={onCommit}
        style={{ backgroundSize: `${clampedRatio * 100}% 100%` }}
      />
    </div>
  )
}

export const ChatBackgroundSettingsCard: React.FC<ChatBackgroundSettingsProps> = ({
  backgroundPath,
  blur = 0,
  overlayOpacity = 0,
  activeVaultName,
  onPickBackground,
  onClearBackground,
  onBlurChange,
  onOverlayOpacityChange,
  embedded = false,
  isLast = false
}) => {
  const { t } = useTranslation()
  const [modalOpen, setModalOpen] = useState(false)
  const [pendingBlur, setPendingBlur] = useState<number | null>(null)
  const [pendingTransparency, setPendingTransparency] = useState<number | null>(null)

  const persistedBlur = normalizeChatBackgroundBlur(blur)
  const persistedOpacity = normalizeChatBackgroundOverlayOpacity(overlayOpacity)
  const persistedTransparency = chatBackgroundOverlayTransparencyFromOpacity(persistedOpacity)

  const activeBlur = pendingBlur ?? persistedBlur
  const activeTransparency = pendingTransparency ?? persistedTransparency
  const previewScrimAlpha = chatBackgroundOverlayAlpha(
    chatBackgroundOverlayOpacityFromTransparency(activeTransparency)
  )

  const flushBlur = useCallback(() => {
    if (pendingBlur !== null && pendingBlur !== persistedBlur) {
      onBlurChange?.(pendingBlur)
    }
    setPendingBlur(null)
  }, [onBlurChange, pendingBlur, persistedBlur])

  const flushTransparency = useCallback(() => {
    if (pendingTransparency !== null && pendingTransparency !== persistedTransparency) {
      onOverlayOpacityChange?.(chatBackgroundOverlayOpacityFromTransparency(pendingTransparency))
    }
    setPendingTransparency(null)
  }, [onOverlayOpacityChange, pendingTransparency, persistedTransparency])

  const handleDismissDialog = useCallback(() => {
    flushBlur()
    flushTransparency()
    setModalOpen(false)
  }, [flushBlur, flushTransparency])

  const handleResetWallpaper = useCallback(() => {
    setPendingBlur(null)
    setPendingTransparency(null)
    onClearBackground()
  }, [onClearBackground])

  const hasCustomImage = Boolean(backgroundPath)
  const baseStatusText = hasCustomImage
    ? t('settings.chat_background_custom', '已启用自定义图片')
    : t('settings.chat_background_default', '默认纯色')
  const statusText = activeVaultName
    ? t('settings.chat_background_vault_scoped_status', '{{status}} · 仅当前小窝「{{name}}」生效', {
        status: baseStatusText,
        name: activeVaultName
      })
    : baseStatusText
  const tileClassName =
    !embedded && !isLast
      ? 'settings-list-tile settings-expansion-summary-divider'
      : 'settings-list-tile'

  return (
    <div className="bs-wallpaper-entry">
      <button type="button" className={tileClassName} onClick={() => setModalOpen(true)}>
        <div className="settings-list-tile-leading">
          <ImagePlus size={20} />
        </div>
        <div className="settings-list-tile-content">
          <span className="settings-list-tile-title">
            {t('settings.chat_background', '对话壁纸')}
          </span>
          <span className="settings-list-tile-subtitle">{statusText}</span>
        </div>
        <ChevronRight size={18} className="settings-list-tile-trailing" />
      </button>

      <Modal
        isOpen={modalOpen}
        onClose={handleDismissDialog}
        animation="fade"
        className="bs-wallpaper-dialog"
        title={t('settings.chat_background', '对话壁纸')}
      >
        <div className="bs-wallpaper-sheet">
          <button type="button" className="bs-wallpaper-stage" onClick={onPickBackground}>
            {hasCustomImage && backgroundPath ? (
              <>
                <img
                  className="bs-wallpaper-stage-media"
                  src={backgroundPath}
                  alt={t('settings.chat_background', '对话壁纸')}
                  style={{
                    filter: activeBlur > 0 ? `blur(${activeBlur}px)` : undefined,
                    transform: activeBlur > 0 ? 'scale(1.06)' : undefined
                  }}
                />
                {previewScrimAlpha > 0 ? (
                  <span
                    aria-hidden="true"
                    className="bs-wallpaper-stage-scrim"
                    style={{ opacity: Math.min(1, previewScrimAlpha / 0.5) }}
                  />
                ) : null}
              </>
            ) : (
              <span className="bs-wallpaper-stage-empty">
                <ImagePlus size={30} />
                <span>{t('settings.chat_background_pick_hint', '点击此处从本地选取壁纸图片')}</span>
              </span>
            )}
            <span className="bs-wallpaper-stage-hover">
              <ImagePlus size={20} />
              <span>
                {hasCustomImage
                  ? t('settings.chat_background_change', '更换图片')
                  : t('settings.chat_background_select', '选取图片')}
              </span>
            </span>
          </button>

          {hasCustomImage ? (
            <>
              <div className="bs-wallpaper-tuning">
                <WallpaperRangeControl
                  label={t('settings.chat_background_blur', '画面柔焦半径')}
                  readout={`${activeBlur}px`}
                  min={CHAT_BACKGROUND_BLUR_MIN}
                  max={CHAT_BACKGROUND_BLUR_MAX}
                  value={activeBlur}
                  progressRatio={activeBlur / CHAT_BACKGROUND_BLUR_MAX}
                  onDraftChange={setPendingBlur}
                  onCommit={flushBlur}
                />
                <WallpaperRangeControl
                  label={t('settings.chat_background_overlay', '暗角遮罩透光度')}
                  readout={`${activeTransparency}%`}
                  min={CHAT_BACKGROUND_OVERLAY_TRANSPARENCY_MIN}
                  max={CHAT_BACKGROUND_OVERLAY_TRANSPARENCY_MAX}
                  value={activeTransparency}
                  progressRatio={chatBackgroundOverlayTransparencyProgress(activeTransparency)}
                  onDraftChange={setPendingTransparency}
                  onCommit={flushTransparency}
                />
              </div>

              <div className="bs-wallpaper-clear-row">
                <button
                  type="button"
                  className="bs-wallpaper-clear-btn"
                  onClick={handleResetWallpaper}
                >
                  {t('settings.chat_background_reset', '恢复默认')}
                </button>
              </div>
            </>
          ) : null}

          <div className="bs-wallpaper-footer">
            {hasCustomImage ? (
              <>
                <Button type="button" variant="outlined" size="small" onClick={onPickBackground}>
                  {t('settings.chat_background_change', '更换图片')}
                </Button>
                <Button type="button" variant="elevated" size="small" onClick={handleDismissDialog}>
                  {t('common.done', '完成')}
                </Button>
              </>
            ) : (
              <>
                <Button type="button" variant="outlined" size="small" onClick={handleDismissDialog}>
                  {t('common.cancel', '取消')}
                </Button>
                <Button type="button" variant="elevated" size="small" onClick={onPickBackground}>
                  {t('settings.chat_background_select', '选取图片')}
                </Button>
              </>
            )}
          </div>
        </div>
      </Modal>
    </div>
  )
}
