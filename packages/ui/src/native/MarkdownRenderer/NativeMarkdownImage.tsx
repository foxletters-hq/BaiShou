import React, { useEffect, useState } from 'react'
import {
  Image,
  Pressable,
  View,
  ActivityIndicator,
  StyleSheet,
  Text,
  type ImageStyle,
  type StyleProp
} from 'react-native'
import { ImageOff } from 'lucide-react-native'
import { useNativeTheme } from '../theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

function isDisplayableUri(uri: string): boolean {
  return (
    uri.startsWith('data:') ||
    uri.startsWith('http://') ||
    uri.startsWith('https://') ||
    uri.startsWith('file://') ||
    uri.startsWith('content://')
  )
}

export interface NativeMarkdownImageProps {
  rawSrc: string
  alt?: string
  imageStyle?: object
  syncUri?: string | null
  loadImageUri?: (src: string) => Promise<string | null>
  onPress?: (rawSrc: string, resolvedUri: string) => void
}

export const NativeMarkdownImage: React.FC<NativeMarkdownImageProps> = ({
  rawSrc,
  alt,
  imageStyle,
  syncUri,
  loadImageUri,
  onPress
}) => {
  const { colors } = useNativeTheme()
  const [uri, setUri] = useState<string | null>(() => {
    if (syncUri && isDisplayableUri(syncUri)) return syncUri
    if (syncUri && !syncUri.startsWith('attachment/')) return syncUri
    return null
  })
  const [loading, setLoading] = useState(() => {
    if (syncUri && isDisplayableUri(syncUri)) return false
    if (syncUri && !syncUri.startsWith('attachment/')) return false
    return Boolean(loadImageUri || rawSrc.startsWith('attachment/'))
  })
  const [failed, setFailed] = useState(false)
  const [aspectRatio, setAspectRatio] = useState<number | null>(null)

  useEffect(() => {
    let cancelled = false
    setAspectRatio(null)

    const load = async () => {
      setFailed(false)
      if (syncUri && isDisplayableUri(syncUri)) {
        setUri(syncUri)
        setLoading(false)
        return
      }

      if (!loadImageUri) {
        if (syncUri && !syncUri.startsWith('attachment/')) {
          setUri(syncUri)
        }
        setLoading(false)
        return
      }

      setLoading(true)
      try {
        const loaded = await loadImageUri(rawSrc)
        if (!cancelled) {
          setUri(loaded)
          setFailed(!loaded)
        }
      } catch {
        if (!cancelled) {
          setUri(null)
          setFailed(true)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [rawSrc, syncUri, loadImageUri])

  if (loading && !uri) {
    return (
      <View
        pointerEvents={onPress ? 'auto' : 'none'}
        style={[
          styles.frame,
          imageStyle,
          styles.placeholder,
          styles.minPlaceholderHeight,
          { backgroundColor: colors.bgSurfaceHighest }
        ]}
      >
        <ActivityIndicator size="small" color={colors.primary} />
      </View>
    )
  }

  if (!uri || failed) {
    if (!failed) return null
    return (
      <View
        pointerEvents={onPress ? 'auto' : 'none'}
        style={[
          styles.frame,
          imageStyle,
          styles.placeholder,
          styles.minPlaceholderHeight,
          styles.failed,
          { backgroundColor: colors.bgSurfaceHighest, borderColor: colors.borderSubtle }
        ]}
      >
        <ImageOff size={28} color={colors.textTertiary} strokeWidth={DEFAULT_STROKE_WIDTH} />
        <Text style={[styles.failedText, { color: colors.textTertiary }]} numberOfLines={1}>
          {alt || rawSrc}
        </Text>
      </View>
    )
  }

  const flattened = StyleSheet.flatten(imageStyle as StyleProp<ImageStyle>)
  const resolvedMaxHeight =
    typeof flattened?.maxHeight === 'number' ? flattened.maxHeight : undefined
  const resolvedAspectRatio = aspectRatio ?? 16 / 10
  const resolvedBorderRadius =
    typeof flattened?.borderRadius === 'number' ? flattened.borderRadius : sharedTokens.radius.sm

  const img = (
    <View
      pointerEvents="none"
      style={[styles.frame, imageStyle, { borderRadius: resolvedBorderRadius }]}
    >
      <Image
        source={{ uri }}
        style={[
          styles.imageFill,
          resolvedMaxHeight !== undefined ? { maxHeight: resolvedMaxHeight } : null,
          { aspectRatio: resolvedAspectRatio, borderRadius: resolvedBorderRadius }
        ]}
        resizeMode={aspectRatio ? 'cover' : 'contain'}
        accessibilityLabel={alt}
        onLoad={(e) => {
          const source = e.nativeEvent?.source
          if (source && source.width > 0 && source.height > 0) {
            setAspectRatio(source.width / source.height)
          }
        }}
        onError={() => setFailed(true)}
      />
    </View>
  )

  if (!onPress) return img

  return (
    <Pressable
      style={styles.frameWrapper}
      onPress={() => onPress(rawSrc, uri)}
      accessibilityRole="imagebutton"
    >
      {img}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  frameWrapper: {
    width: '100%',
    flexGrow: 0,
    flexShrink: 0
  },
  frame: {
    width: '100%',
    flexGrow: 0,
    flexShrink: 0,
    overflow: 'hidden',
    borderRadius: sharedTokens.radius.sm
  },
  imageFill: {
    width: '100%',
    overflow: 'hidden'
  },
  minPlaceholderHeight: {
    minHeight: 96
  },
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center'
  },
  failed: {
    borderWidth: 1,
    padding: sharedTokens.spacing.mdTight,
    gap: sharedTokens.spacing.sm
  },
  failedText: {
    fontSize: mobileTypography.caption.fontSize
  }
})
