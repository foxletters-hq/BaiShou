import React, { useCallback, useState } from 'react'
import {
  View,
  Text,
  Pressable,
  Image,
  Modal,
  FlatList,
  useWindowDimensions,
  type ListRenderItem
} from 'react-native'
import { useTranslation } from 'react-i18next'
import { useNativeTheme } from '../theme'
import type { GalleryImage } from './gallery-panel.types'
import { NUM_COLUMNS } from './gallery-panel.utils'
import { galleryPanelStyles as styles } from './gallery-panel.styles'

interface GalleryImageGridProps {
  images: GalleryImage[]
  onImagePress?: (uri: string) => void
}

interface GalleryImageTileProps {
  item: GalleryImage
  imageSize: number
  bgSurfaceNormal: string
  borderSubtle: string
  textOnPrimary: string
  onPressUri: (uri: string) => void
}

const GalleryImageTile = React.memo(function GalleryImageTile({
  item,
  imageSize,
  bgSurfaceNormal,
  borderSubtle,
  textOnPrimary,
  onPressUri
}: GalleryImageTileProps) {
  const handlePress = useCallback(() => onPressUri(item.uri), [item.uri, onPressUri])

  return (
    <Pressable
      style={[
        styles.imageWrapper,
        {
          width: imageSize,
          height: imageSize,
          backgroundColor: bgSurfaceNormal,
          borderColor: borderSubtle
        }
      ]}
      onPress={handlePress}
    >
      <Image source={{ uri: item.uri }} style={styles.image} resizeMode="cover" />
      {item.caption ? (
        <View style={styles.captionBar}>
          <Text style={[styles.captionText, { color: textOnPrimary }]} numberOfLines={1}>
            {item.caption}
          </Text>
        </View>
      ) : null}
    </Pressable>
  )
})

export const GalleryImageGrid: React.FC<GalleryImageGridProps> = React.memo(
  function GalleryImageGrid({ images, onImagePress }) {
    const { t } = useTranslation()
    const { colors } = useNativeTheme()
    const { width: screenWidth } = useWindowDimensions()
    const [fullscreenUri, setFullscreenUri] = useState<string | null>(null)

    const imageSize = (screenWidth - 32) / NUM_COLUMNS - 4

    const handlePressUri = useCallback(
      (uri: string) => {
        if (onImagePress) {
          onImagePress(uri)
        } else {
          setFullscreenUri(uri)
        }
      },
      [onImagePress]
    )

    const handleCloseFullscreen = useCallback(() => setFullscreenUri(null), [])

    const keyExtractor = useCallback(
      (item: GalleryImage, index: number) => `${item.uri}-${index}`,
      []
    )

    const renderImageItem = useCallback<ListRenderItem<GalleryImage>>(
      ({ item }) => (
        <GalleryImageTile
          item={item}
          imageSize={imageSize}
          bgSurfaceNormal={colors.bgSurfaceNormal}
          borderSubtle={colors.borderSubtle}
          textOnPrimary={colors.textOnPrimary}
          onPressUri={handlePressUri}
        />
      ),
      [colors.bgSurfaceNormal, colors.borderSubtle, colors.textOnPrimary, handlePressUri, imageSize]
    )

    if (!images || images.length === 0) {
      return (
        <View
          style={[
            styles.empty,
            {
              backgroundColor: colors.bgSurfaceNormal,
              borderColor: colors.borderSubtle
            }
          ]}
        >
          <Text style={[styles.emptyIcon, { color: colors.textTertiary }]}>🖼️</Text>
          <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
            {t('diary.no_content')}
          </Text>
        </View>
      )
    }

    return (
      <View style={[styles.container, { backgroundColor: colors.bgSurface }]}>
        <FlatList
          data={images}
          keyExtractor={keyExtractor}
          renderItem={renderImageItem}
          numColumns={NUM_COLUMNS}
          scrollEnabled={false}
          columnWrapperStyle={styles.row}
          initialNumToRender={12}
          maxToRenderPerBatch={9}
          windowSize={5}
        />

        <Modal
          visible={fullscreenUri !== null}
          transparent
          animationType="fade"
          onRequestClose={handleCloseFullscreen}
        >
          <Pressable
            style={[styles.fullscreenOverlay, { backgroundColor: colors.inverseSurface }]}
            onPress={handleCloseFullscreen}
          >
            <Pressable style={styles.closeBtn} onPress={handleCloseFullscreen}>
              <Text style={[styles.closeBtnText, { color: colors.textOnPrimary }]}>×</Text>
            </Pressable>
            {fullscreenUri ? (
              <Image
                source={{ uri: fullscreenUri }}
                style={styles.fullscreenImage}
                resizeMode="contain"
              />
            ) : null}
          </Pressable>
        </Modal>
      </View>
    )
  }
)
