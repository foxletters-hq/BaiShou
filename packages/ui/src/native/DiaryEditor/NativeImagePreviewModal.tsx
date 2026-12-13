import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Image,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent
} from 'react-native'
import { Download, RotateCcw, RotateCw, Share2, ZoomIn, ZoomOut } from 'lucide-react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTranslation } from 'react-i18next'
import { useNativeTheme } from '../theme'
import { ToastContext } from '../Toast/toast-context'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { mobileTypography, sharedTokens } from '../../theme/tokens'
import {
  getNativeSaveImageToGallery,
  type NativeSaveImageToGalleryHandler
} from './native-image-gallery-saver'

const MIN_SCALE = 0.5
const MAX_SCALE = 4
const DOUBLE_TAP_DELAY_MS = 280

function clampScale(value: number): number {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, value))
}

function getTouchDistance(touches: readonly { pageX: number; pageY: number }[]): number {
  if (touches.length < 2) return 0
  const dx = touches[0]!.pageX - touches[1]!.pageX
  const dy = touches[0]!.pageY - touches[1]!.pageY
  return Math.hypot(dx, dy)
}

export type NativeShareImageHandler = (uri: string) => Promise<void>

interface NativeImagePreviewModalProps {
  uri: string | null
  onClose: () => void
  onSaveToGallery?: NativeSaveImageToGalleryHandler | null
  onShareImage?: NativeShareImageHandler | null
}

export const NativeImagePreviewModal: React.FC<NativeImagePreviewModalProps> = ({
  uri,
  onClose,
  onSaveToGallery,
  onShareImage
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const insets = useSafeAreaInsets()
  const toast = useContext(ToastContext)
  const [scale, setScale] = useState(1)
  const [translate, setTranslate] = useState({ x: 0, y: 0 })
  const [rotation, setRotation] = useState(0)
  const [saving, setSaving] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [stageSize, setStageSize] = useState<{ width: number; height: number } | null>(null)
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null)
  const [inlineBanner, setInlineBanner] = useState<{ text: string; isError: boolean } | null>(null)
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setImageSize(null)
  }, [uri])

  const handleStageLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout
    setStageSize((prev) => {
      if (prev && Math.abs(prev.width - width) < 0.5 && Math.abs(prev.height - height) < 0.5) {
        return prev
      }
      return { width, height }
    })
  }, [])

  const fittedImageSize = useMemo(() => {
    if (!stageSize || !imageSize || stageSize.width <= 0 || stageSize.height <= 0) {
      return null
    }
    const swapped = Math.abs(rotation % 180) === 90
    const naturalW = swapped ? imageSize.height : imageSize.width
    const naturalH = swapped ? imageSize.width : imageSize.height
    if (naturalW <= 0 || naturalH <= 0) return null
    const fitScale = Math.min(stageSize.width / naturalW, stageSize.height / naturalH)
    return {
      width: Math.max(1, naturalW * fitScale),
      height: Math.max(1, naturalH * fitScale)
    }
  }, [imageSize, rotation, stageSize])

  const scaleRef = useRef(1)
  scaleRef.current = scale
  const translateRef = useRef({ x: 0, y: 0 })
  translateRef.current = translate
  const gestureStartRef = useRef({
    pinchDistance: 0,
    startScale: 1,
    startX: 0,
    startY: 0,
    moved: false
  })
  const lastTapAtRef = useRef(0)

  const clearBannerTimer = useCallback(() => {
    if (bannerTimerRef.current) {
      clearTimeout(bannerTimerRef.current)
      bannerTimerRef.current = null
    }
  }, [])

  useEffect(() => clearBannerTimer, [clearBannerTimer])

  const resetView = useCallback(() => {
    setScale(1)
    setTranslate({ x: 0, y: 0 })
    setRotation(0)
    setInlineBanner(null)
    clearBannerTimer()
  }, [clearBannerTimer])

  const handleClose = useCallback(() => {
    resetView()
    onClose()
  }, [onClose, resetView])

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: (evt) =>
          evt.nativeEvent.touches.length >= 2 || scaleRef.current > 1,
        onMoveShouldSetPanResponder: (evt, gs) =>
          evt.nativeEvent.touches.length >= 2 ||
          (scaleRef.current > 1 && (Math.abs(gs.dx) > 3 || Math.abs(gs.dy) > 3)),
        onPanResponderGrant: (evt: GestureResponderEvent) => {
          const touches = evt.nativeEvent.touches
          gestureStartRef.current = {
            pinchDistance: touches.length >= 2 ? getTouchDistance(touches) : 0,
            startScale: scaleRef.current,
            startX: translateRef.current.x,
            startY: translateRef.current.y,
            moved: false
          }
        },
        onPanResponderMove: (evt: GestureResponderEvent, gs) => {
          const touches = evt.nativeEvent.touches
          if (touches.length >= 2) {
            const dist = getTouchDistance(touches)
            if (gestureStartRef.current.pinchDistance <= 0) {
              gestureStartRef.current.pinchDistance = dist
              gestureStartRef.current.startScale = scaleRef.current
              return
            }
            if (dist > 0) {
              gestureStartRef.current.moved = true
              const nextScale = clampScale(
                gestureStartRef.current.startScale * (dist / gestureStartRef.current.pinchDistance)
              )
              setScale(nextScale)
              if (nextScale <= 1) {
                setTranslate({ x: 0, y: 0 })
              }
            }
            return
          }
          if (scaleRef.current > 1) {
            gestureStartRef.current.moved = true
            setTranslate({
              x: gestureStartRef.current.startX + gs.dx,
              y: gestureStartRef.current.startY + gs.dy
            })
          }
        },
        onPanResponderRelease: () => {
          gestureStartRef.current.pinchDistance = 0
          if (scaleRef.current <= 1) {
            setScale(1)
            setTranslate({ x: 0, y: 0 })
          }
        }
      }),
    []
  )

  const handleImageTap = useCallback(() => {
    const now = Date.now()
    if (now - lastTapAtRef.current <= DOUBLE_TAP_DELAY_MS) {
      lastTapAtRef.current = 0
      if (scaleRef.current > 1.05) {
        setScale(1)
        setTranslate({ x: 0, y: 0 })
      } else {
        setScale(2)
        setTranslate({ x: 0, y: 0 })
      }
      return
    }
    lastTapAtRef.current = now
  }, [])

  const saveHandler =
    onSaveToGallery === undefined ? getNativeSaveImageToGallery() : onSaveToGallery

  const showModalFeedback = useCallback(
    (text: string, isError: boolean) => {
      clearBannerTimer()
      setInlineBanner({ text, isError })
      bannerTimerRef.current = setTimeout(() => {
        bannerTimerRef.current = null
        setInlineBanner(null)
      }, 2200)
      if (isError) toast?.showError(text)
      else toast?.showSuccess(text)
    },
    [clearBannerTimer, toast]
  )

  const handleSaveToGallery = useCallback(async () => {
    if (!uri || !saveHandler || saving) return
    setSaving(true)
    try {
      await saveHandler(uri)
      showModalFeedback(t('common.saved_to_album', '已保存到系统相册'), false)
    } catch (error) {
      console.error('[NativeImagePreviewModal] save to gallery failed:', error)
      showModalFeedback(t('common.save_to_album_failed', '保存到相册失败'), true)
    } finally {
      setSaving(false)
    }
  }, [saveHandler, saving, showModalFeedback, t, uri])

  const handleShare = useCallback(async () => {
    if (!uri || sharing) return
    setSharing(true)
    try {
      if (onShareImage) {
        await onShareImage(uri)
      } else {
        await Share.share(Platform.OS === 'ios' ? { url: uri } : { message: uri, url: uri })
      }
    } catch (error) {
      console.error('[NativeImagePreviewModal] share failed:', error)
      showModalFeedback(t('image_preview.share_failed', '分享图片失败'), true)
    } finally {
      setSharing(false)
    }
  }, [onShareImage, sharing, showModalFeedback, t, uri])

  if (!uri) return null

  const toolbarBottom = Math.max(insets.bottom, sharedTokens.spacing.md) + sharedTokens.spacing.xl
  const hitBoxSizeStyle =
    scale <= 1.02 && fittedImageSize ? fittedImageSize : styles.imageHitBoxFill

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={handleClose}
    >
      <Pressable style={styles.overlay} onPress={handleClose}>
        <View
          style={[
            styles.imageWrap,
            {
              paddingTop: Math.max(insets.top, sharedTokens.spacing.md) + sharedTokens.spacing.lg,
              paddingBottom: toolbarBottom + 56
            }
          ]}
          pointerEvents="box-none"
          {...panResponder.panHandlers}
        >
          <View style={styles.stage} pointerEvents="box-none" onLayout={handleStageLayout}>
            <Pressable style={[styles.imageHitBox, hitBoxSizeStyle]} onPress={handleImageTap}>
              <Image
                source={{ uri }}
                style={[
                  styles.image,
                  {
                    transform: [
                      { translateX: translate.x },
                      { translateY: translate.y },
                      { scale },
                      { rotate: `${rotation}deg` }
                    ]
                  }
                ]}
                resizeMode="contain"
                onLoad={(event) => {
                  const source = event.nativeEvent?.source
                  if (source && source.width > 0 && source.height > 0) {
                    setImageSize({ width: source.width, height: source.height })
                  }
                }}
              />
            </Pressable>
          </View>
        </View>

        {inlineBanner ? (
          <View
            pointerEvents="none"
            style={[
              styles.bannerWrap,
              {
                backgroundColor: inlineBanner.isError ? colors.error : colors.bgSurface,
                borderColor: inlineBanner.isError ? colors.error : colors.borderSubtle
              }
            ]}
          >
            <Text
              style={[
                styles.bannerText,
                { color: inlineBanner.isError ? '#ffffff' : colors.textPrimary }
              ]}
            >
              {inlineBanner.text}
            </Text>
          </View>
        ) : null}

        <View style={[styles.toolbar, { bottom: toolbarBottom }]} pointerEvents="box-none">
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={[
              styles.controls,
              { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }
            ]}
          >
            <TouchableOpacity
              style={styles.toolBtn}
              onPress={() => setScale((s) => clampScale(s + 0.25))}
              accessibilityLabel={t('image_preview.zoom_in', '放大')}
            >
              <ZoomIn size={22} color={colors.textSecondary} strokeWidth={DEFAULT_STROKE_WIDTH} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.toolBtn}
              onPress={() => {
                setScale((s) => {
                  const next = clampScale(s - 0.25)
                  if (next <= 1) setTranslate({ x: 0, y: 0 })
                  return next
                })
              }}
              accessibilityLabel={t('image_preview.zoom_out', '缩小')}
            >
              <ZoomOut size={22} color={colors.textSecondary} strokeWidth={DEFAULT_STROKE_WIDTH} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.toolBtn}
              onPress={() => setRotation((r) => r + 90)}
              accessibilityLabel={t('image_preview.rotate', '旋转')}
            >
              <RotateCw size={22} color={colors.textSecondary} strokeWidth={DEFAULT_STROKE_WIDTH} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.toolBtn}
              onPress={resetView}
              accessibilityLabel={t('image_preview.reset', '重置')}
            >
              <RotateCcw
                size={22}
                color={colors.textSecondary}
                strokeWidth={DEFAULT_STROKE_WIDTH}
              />
            </TouchableOpacity>
            <TouchableOpacity
              testID="image-preview-share"
              style={styles.toolBtn}
              onPress={() => void handleShare()}
              disabled={sharing}
              accessibilityLabel={t('image_preview.share', '分享图片')}
            >
              {sharing ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Share2 size={20} color={colors.textSecondary} strokeWidth={DEFAULT_STROKE_WIDTH} />
              )}
            </TouchableOpacity>
            {saveHandler ? (
              <TouchableOpacity
                testID="image-preview-save-to-album"
                style={styles.toolBtn}
                onPress={() => void handleSaveToGallery()}
                disabled={saving}
                accessibilityLabel={t('common.save_to_album', '保存到相册')}
              >
                {saving ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Download
                    size={20}
                    color={colors.textSecondary}
                    strokeWidth={DEFAULT_STROKE_WIDTH}
                  />
                )}
              </TouchableOpacity>
            ) : null}
          </Pressable>
        </View>
      </Pressable>
    </Modal>
  )
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center'
  },
  imageWrap: {
    flex: 1,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: sharedTokens.spacing.md
  },
  stage: {
    flex: 1,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center'
  },
  imageHitBox: {
    justifyContent: 'center',
    alignItems: 'center'
  },
  imageHitBoxFill: {
    width: '100%',
    height: '100%'
  },
  image: {
    width: '100%',
    height: '100%'
  },
  bannerWrap: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 64 : 48,
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1
  },
  bannerText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: mobileTypography.secondary.fontWeight
  },
  toolbar: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center'
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: sharedTokens.spacing.xsPlus,
    paddingVertical: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.modal,
    borderWidth: 1,
    gap: sharedTokens.spacing.xxs
  },
  toolBtn: {
    width: 36,
    height: 36,
    borderRadius: sharedTokens.radius.sm,
    justifyContent: 'center',
    alignItems: 'center'
  }
})
