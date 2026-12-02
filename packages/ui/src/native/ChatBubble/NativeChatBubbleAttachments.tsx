import React, { useState } from 'react'
import { View, Text, Image, TouchableOpacity, StyleSheet } from 'react-native'
import type { MockChatAttachment } from '@baishou/shared'
import { iconSizes, mobileTypography, sharedTokens } from '../../theme/tokens'
import { useNativeTheme } from '../theme'

export type NativeChatAttachmentDisplay = 'thumb' | 'sticker' | 'userCardSingle' | 'userCardGrid'

interface NativeChatBubbleAttachmentsProps {
  attachments: MockChatAttachment[]
  isUserBubble?: boolean
  display?: NativeChatAttachmentDisplay
  placement?: 'before' | 'after'
  standalone?: boolean
  onImagePress?: (uri: string) => void
}

const NativeAttachmentImageItem: React.FC<{
  att: MockChatAttachment
  display: NativeChatAttachmentDisplay
  borderColor: string
  cardBackgroundColor: string
  onImagePress?: (uri: string) => void
}> = ({ att, display, borderColor, cardBackgroundColor, onImagePress }) => {
  const [aspectRatio, setAspectRatio] = useState<number | null>(null)
  const isSticker = display === 'sticker'
  const isUserSingle = display === 'userCardSingle'
  const isUserGrid = display === 'userCardGrid'

  const maxSingleWidth = 200
  const maxSingleHeight = 160
  let singleWidth = 180
  let singleHeight = 135
  if (aspectRatio && Number.isFinite(aspectRatio) && aspectRatio > 0) {
    if (aspectRatio >= maxSingleWidth / maxSingleHeight) {
      singleWidth = maxSingleWidth
      singleHeight = Math.max(88, Math.round(maxSingleWidth / Math.min(2.2, aspectRatio)))
    } else {
      singleHeight = maxSingleHeight
      singleWidth = Math.max(96, Math.round(maxSingleHeight * Math.max(0.6, aspectRatio)))
    }
  }

  const imageStyle = isSticker
    ? styles.stickerImage
    : isUserSingle
      ? [
          styles.userSingleImage,
          {
            width: singleWidth,
            height: singleHeight,
            borderColor,
            backgroundColor: cardBackgroundColor
          }
        ]
      : isUserGrid
        ? [
            styles.userGridImage,
            {
              borderColor,
              backgroundColor: cardBackgroundColor
            }
          ]
        : styles.image

  const imgNode = (
    <Image
      source={{ uri: att.filePath }}
      style={imageStyle}
      resizeMode={isSticker ? 'contain' : 'cover'}
      resizeMethod="resize"
      accessibilityLabel={att.fileName}
      onLoad={(e) => {
        if (!isUserSingle) return
        const src = e.nativeEvent?.source
        if (src?.width && src?.height && src.height > 0) {
          setAspectRatio(src.width / src.height)
        }
      }}
    />
  )

  if (!onImagePress) return imgNode

  return (
    <TouchableOpacity
      activeOpacity={0.88}
      onPress={() => onImagePress(att.filePath)}
      accessibilityRole="imagebutton"
      accessibilityLabel={att.fileName}
    >
      {imgNode}
    </TouchableOpacity>
  )
}

export const NativeChatBubbleAttachments: React.FC<NativeChatBubbleAttachmentsProps> = ({
  attachments,
  isUserBubble = false,
  display = 'thumb',
  placement = 'before',
  standalone = false,
  onImagePress
}) => {
  const { colors } = useNativeTheme()

  if (!attachments.length) return null

  return (
    <View
      style={[
        styles.wrap,
        isUserBubble ? styles.wrapUser : styles.wrapAssistant,
        standalone ? styles.wrapStandalone : placement === 'after' ? styles.wrapAfter : null
      ]}
    >
      {attachments.map((att, index) => (
        <View key={`${att.id}-${index}`} style={styles.item}>
          {att.isImage ? (
            <NativeAttachmentImageItem
              att={att}
              display={display}
              borderColor={colors.borderSubtle}
              cardBackgroundColor={colors.bgSurface}
              onImagePress={onImagePress}
            />
          ) : (
            <View
              style={[
                styles.document,
                {
                  backgroundColor: colors.bgSurfaceHigh,
                  borderColor: colors.borderSubtle
                }
              ]}
            >
              <Text style={styles.docIcon}>{att.isPdf || att.isText ? '📄' : '📁'}</Text>
              <View style={styles.docTextWrap}>
                <View style={styles.docTitleRow}>
                  <Text style={[styles.docName, { color: colors.textPrimary }]} numberOfLines={2}>
                    {att.fileName}
                  </Text>
                  {att.selection ? (
                    <Text
                      style={[
                        styles.selectionBadge,
                        { color: colors.primary, backgroundColor: `${colors.primary}18` }
                      ]}
                      numberOfLines={1}
                    >
                      {att.selection.startLine === att.selection.endLine
                        ? `L${att.selection.startLine}`
                        : `L${att.selection.startLine}-L${att.selection.endLine}`}
                    </Text>
                  ) : null}
                </View>
                {att.comment?.trim() ? (
                  <Text
                    style={[styles.docComment, { color: colors.textSecondary }]}
                    numberOfLines={2}
                  >
                    {att.comment.trim()}
                  </Text>
                ) : null}
              </View>
            </View>
          )}
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.sm,
    marginBottom: sharedTokens.spacing.sm
  },
  wrapAfter: {
    marginTop: sharedTokens.spacing.sm,
    marginBottom: 0
  },
  wrapStandalone: {
    marginTop: 0,
    marginBottom: 0
  },
  wrapUser: {
    justifyContent: 'flex-end',
    gap: sharedTokens.spacing.xsPlus
  },
  wrapAssistant: {
    justifyContent: 'flex-start'
  },
  item: {
    flexShrink: 0
  },
  image: {
    width: 140,
    height: 140,
    borderRadius: sharedTokens.radius.sm,
    backgroundColor: 'transparent'
  },
  userSingleImage: {
    maxWidth: '100%',
    borderRadius: sharedTokens.radius.md,
    borderWidth: StyleSheet.hairlineWidth
  },
  userGridImage: {
    width: 98,
    height: 98,
    borderRadius: sharedTokens.radius.md,
    borderWidth: StyleSheet.hairlineWidth
  },
  stickerImage: {
    width: 220,
    height: 220,
    maxWidth: '100%',
    borderRadius: sharedTokens.radius.md,
    backgroundColor: 'transparent'
  },
  document: {
    minWidth: 160,
    maxWidth: 230,
    padding: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  },
  docIcon: {
    fontSize: iconSizes.lg
  },
  docTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2
  },
  docTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs
  },
  docName: {
    flex: 1,
    fontSize: mobileTypography.caption.fontSize
  },
  selectionBadge: {
    fontSize: mobileTypography.caption.fontSize,
    fontFamily: 'monospace',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: sharedTokens.radius.xs,
    overflow: 'hidden'
  },
  docComment: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 15
  }
})
