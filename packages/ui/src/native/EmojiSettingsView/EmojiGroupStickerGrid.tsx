import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type LayoutChangeEvent
} from 'react-native'
import { Plus, Trash2 } from 'lucide-react-native'
import type { EmojiGroup, EmojiItem } from '@baishou/shared'
import { useDialog } from '../Dialog'
import { useNativeTheme } from '../theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

export interface StickerImportBatchEntry {
  relativePath: string
  originalName: string
  error: string | null
}

export interface EmojiGroupStickerGridProps {
  group: EmojiGroup
  onChange: (group: EmojiGroup) => void
  onPickAndImport: () => Promise<StickerImportBatchEntry[]>
  onResolvePath: (relativePath: string) => Promise<string>
  onDelete: (relativePath: string) => Promise<boolean>
}

function formatStickerDefaultLabel(relativePath: string, originalName: string): string {
  const baseLabel =
    originalName.trim() ||
    relativePath
      .split('/')
      .pop()
      ?.replace(/\.[^./\\]+$/, '') ||
    ''
  return baseLabel.replace(/^emoji_/, '').trim()
}

function classifyImportedStickerBatch(records: readonly StickerImportBatchEntry[]): {
  createdItems: EmojiItem[]
  errorReasons: string[]
} {
  const createdItems: EmojiItem[] = []
  const errorReasons: string[] = []

  for (const record of records) {
    if (record.error) {
      errorReasons.push(record.error)
      continue
    }
    const cleanPath = record.relativePath.trim()
    if (!cleanPath) continue
    const fileId = cleanPath.split('/').pop() || cleanPath
    createdItems.push({
      id: fileId,
      name: formatStickerDefaultLabel(cleanPath, record.originalName),
      relativePath: cleanPath
    })
  }

  return { createdItems, errorReasons }
}

/**
 * 移动端表情包分组详情贴纸三列管理网格：支持并发解析本地贴纸预览、批量相册导入、内联改名与删除。
 */
export const EmojiGroupStickerGrid: React.FC<EmojiGroupStickerGridProps> = ({
  group,
  onChange,
  onPickAndImport,
  onResolvePath,
  onDelete
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const dialog = useDialog()
  const [uriByStickerId, setUriByStickerId] = useState<Record<string, string>>({})
  const [importing, setImporting] = useState(false)
  const [gridWidth, setGridWidth] = useState(0)

  const cellPixelWidth =
    gridWidth > 0 ? Math.floor((gridWidth - sharedTokens.spacing.smPlus * 2) / 3) : undefined

  useEffect(() => {
    let active = true
    const items = group.emojis ?? []
    if (items.length === 0) {
      setUriByStickerId({})
      return () => {
        active = false
      }
    }

    void Promise.all(
      items.map(async (entry) => {
        try {
          const resolvedUri = await onResolvePath(entry.relativePath)
          return resolvedUri ? ([entry.id, resolvedUri] as const) : null
        } catch {
          return null
        }
      })
    ).then((pairs) => {
      if (!active) return
      const nextMap: Record<string, string> = {}
      for (const pair of pairs) {
        if (pair) {
          nextMap[pair[0]] = pair[1]
        }
      }
      setUriByStickerId(nextMap)
    })

    return () => {
      active = false
    }
  }, [group.emojis, onResolvePath])

  const handleContainerLayout = (event: LayoutChangeEvent) => {
    const measuredWidth = Math.floor(event.nativeEvent.layout.width)
    if (measuredWidth > 0 && measuredWidth !== gridWidth) {
      setGridWidth(measuredWidth)
    }
  }

  const handleImportPress = async () => {
    if (importing) return
    setImporting(true)
    try {
      const batch = await onPickAndImport()
      if (!Array.isArray(batch) || batch.length === 0) return

      const { createdItems, errorReasons } = classifyImportedStickerBatch(batch)
      if (errorReasons.length > 0) {
        void dialog.alert(
          errorReasons.join('；'),
          t('agent.tools.emoji_import_error_title', '导入失败')
        )
      }
      if (createdItems.length > 0) {
        onChange({
          ...group,
          emojis: [...(group.emojis ?? []), ...createdItems]
        })
      }
    } catch {
      void dialog.alert(
        t('agent.tools.emoji_import_error', '表情包导入失败'),
        t('agent.tools.emoji_import_error_title', '导入失败')
      )
    } finally {
      setImporting(false)
    }
  }

  const handleRemovePress = async (stickerId: string) => {
    const target = group.emojis?.find((entry) => entry.id === stickerId)
    if (!target) return
    onChange({
      ...group,
      emojis: (group.emojis ?? []).filter((entry) => entry.id !== stickerId)
    })
    await onDelete(target.relativePath).catch(() => false)
  }

  const handleCaptionEdit = (stickerId: string, caption: string) => {
    onChange({
      ...group,
      emojis: (group.emojis ?? []).map((entry) =>
        entry.id === stickerId ? { ...entry, name: caption } : entry
      )
    })
  }

  const stickerList = group.emojis ?? []

  return (
    <View style={styles.wrap} onLayout={handleContainerLayout}>
      <TouchableOpacity
        style={[
          styles.uploadTrigger,
          {
            borderColor: colors.borderMuted,
            backgroundColor: colors.bgSurfaceNormal
          }
        ]}
        onPress={() => void handleImportPress()}
        disabled={importing}
      >
        {importing ? (
          <ActivityIndicator color={colors.primary} />
        ) : (
          <>
            <Plus size={18} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
            <Text style={[styles.uploadTriggerLabel, { color: colors.primary }]}>
              {t('agent.tools.emoji_add', '添加表情包')}
            </Text>
          </>
        )}
      </TouchableOpacity>

      <ScrollView
        style={styles.scrollViewport}
        contentContainerStyle={styles.grid}
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
      >
        {stickerList.map((sticker) => {
          const previewUri = uriByStickerId[sticker.id]
          return (
            <View
              key={sticker.id}
              style={[
                styles.stickerTile,
                cellPixelWidth ? { width: cellPixelWidth } : null,
                { borderColor: colors.borderMuted, backgroundColor: colors.bgSurface }
              ]}
            >
              <View style={[styles.previewFrame, { backgroundColor: colors.bgSurfaceNormal }]}>
                {previewUri ? (
                  <Image
                    source={{ uri: previewUri }}
                    style={styles.previewImage}
                    resizeMode="contain"
                  />
                ) : (
                  <Text
                    style={{
                      color: colors.textTertiary,
                      fontSize: mobileTypography.caption.fontSize
                    }}
                  >
                    ?
                  </Text>
                )}
              </View>

              <TextInput
                style={[
                  styles.captionField,
                  { color: colors.textPrimary, borderColor: colors.borderMuted }
                ]}
                value={sticker.name}
                onChangeText={(nextValue) => handleCaptionEdit(sticker.id, nextValue)}
                placeholder={t('agent.tools.emoji_name_placeholder', '名称')}
                placeholderTextColor={colors.textTertiary}
                maxLength={20}
              />

              <TouchableOpacity
                style={styles.removeTrigger}
                onPress={() => void handleRemovePress(sticker.id)}
                accessibilityLabel={t('common.delete')}
              >
                <Trash2 size={16} color={colors.error} strokeWidth={DEFAULT_STROKE_WIDTH} />
              </TouchableOpacity>
            </View>
          )
        })}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { width: '100%', gap: sharedTokens.spacing.mdTight },
  scrollViewport: { width: '100%' },
  uploadTrigger: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: sharedTokens.spacing.sm,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: sharedTokens.radius.md,
    paddingVertical: sharedTokens.spacing.mdSnug
  },
  uploadTriggerLabel: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600'
  },
  grid: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.smPlus,
    paddingBottom: sharedTokens.spacing.sm
  },
  stickerTile: {
    width: '31%',
    minWidth: 0,
    borderWidth: 1,
    borderRadius: sharedTokens.radius.md,
    padding: sharedTokens.spacing.sm,
    gap: sharedTokens.spacing.xsPlus
  },
  previewFrame: {
    aspectRatio: 1,
    borderRadius: sharedTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden'
  },
  previewImage: {
    width: '100%',
    height: '100%'
  },
  captionField: {
    borderWidth: 1,
    borderRadius: sharedTokens.radius.sm,
    fontSize: mobileTypography.caption.fontSize,
    paddingHorizontal: sharedTokens.spacing.xsPlus,
    paddingVertical: sharedTokens.spacing.xs
  },
  removeTrigger: {
    alignSelf: 'flex-end',
    padding: sharedTokens.spacing.xxs
  }
})
