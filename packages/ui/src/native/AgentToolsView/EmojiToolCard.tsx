import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native'
import {
  Image as ImageIcon,
  ImagePlus,
  Settings2,
  Smile,
  Trash2,
  Upload
} from 'lucide-react-native'
import { stripStickerFileExtension } from '@baishou/shared'
import { AGENT_TOOL_ICON_SIZE, DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { mobileTypography, sharedTokens } from '../../theme/tokens'
import { Modal } from '../Modal'
import { Switch } from '../Switch'
import { useDialog } from '../Dialog'
import { useNativeTheme } from '../theme'
import { HelpTooltip } from '../Tooltip/HelpTooltip'
import { computeStickerGridTileWidth } from './sticker-grid-width.util'

export interface EmojiItem {
  id: string
  name: string
  relativePath: string
}

export interface EmojiToolConfig {
  enabled: boolean
  emojis: EmojiItem[]
}

export interface NativeStickerImportEntry {
  relativePath: string
  originalName: string
  error: string | null
}

export interface EmojiToolCardProps {
  config: EmojiToolConfig
  onChange: (config: EmojiToolConfig) => void
  onPickAndImport: () => Promise<NativeStickerImportEntry[]>
  onResolvePath: (relativePath: string) => Promise<string>
  onDelete: (relativePath: string) => Promise<boolean>
}

const FALLBACK_STICKER_CONFIG: EmojiToolConfig = { enabled: false, emojis: [] }
const DEFAULT_TILE_EDGE = 96
const TILE_CAPTION_HEIGHT = 28

export { computeStickerGridTileWidth } from './sticker-grid-width.util'

/** 白守原生伙伴贴纸工具卡片（移动端视图） */
export const EmojiToolCard: React.FC<EmojiToolCardProps> = ({
  config,
  onChange,
  onPickAndImport,
  onResolvePath,
  onDelete
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const dialog = useDialog()
  const activeConfig = config ?? FALLBACK_STICKER_CONFIG
  const stickers = useMemo(
    () => (Array.isArray(activeConfig.emojis) ? activeConfig.emojis : []),
    [activeConfig.emojis]
  )
  const isEnabled = activeConfig.enabled === true

  const [sheetVisible, setSheetVisible] = useState(false)
  const [resolvedUris, setResolvedUris] = useState<Record<string, string>>({})
  const [importing, setImporting] = useState(false)
  const [gridWidth, setGridWidth] = useState(0)
  const tileEdge =
    computeStickerGridTileWidth(gridWidth, sharedTokens.spacing.smPlus) ?? DEFAULT_TILE_EDGE

  const syncPreviewUris = useCallback(async () => {
    if (stickers.length === 0) {
      setResolvedUris({})
      return
    }
    const nextMap: Record<string, string> = {}
    for (const item of stickers) {
      try {
        const resolved = await onResolvePath(item.relativePath)
        if (resolved) nextMap[item.id] = resolved
      } catch {
        // 本地缺失贴纸静默跳过预览
      }
    }
    setResolvedUris(nextMap)
  }, [onResolvePath, stickers])

  useEffect(() => {
    void syncPreviewUris()
  }, [syncPreviewUris])

  useEffect(() => {
    if (sheetVisible) void syncPreviewUris()
  }, [sheetVisible, syncPreviewUris])

  const handleSelectAndImport = async () => {
    if (importing) return
    setImporting(true)
    try {
      const batch = await onPickAndImport()
      if (!batch?.length) return

      const appended: EmojiItem[] = []
      const failures: string[] = []
      for (const entry of batch) {
        if (entry.error) {
          failures.push(entry.error)
          continue
        }
        if (!entry.relativePath) continue
        const fileKey =
          entry.relativePath.replace(/\\/g, '/').split('/').pop() || entry.relativePath
        const displayLabel = (entry.originalName || stripStickerFileExtension(fileKey)).replace(
          /^emoji_/,
          ''
        )
        appended.push({
          id: fileKey,
          name: displayLabel || stripStickerFileExtension(fileKey),
          relativePath: entry.relativePath
        })
      }

      if (failures.length > 0) {
        const detail =
          failures.length === 1
            ? failures[0]!
            : `${t('agent.tools.emoji_import_partial_error', '{{count}} 张贴纸未能导入', {
                count: failures.length
              })}：${failures.join('；')}`
        void dialog.alert(detail, t('agent.tools.emoji_import_error_title', '贴纸导入提示'))
      }
      if (appended.length > 0) {
        onChange({ ...activeConfig, emojis: [...stickers, ...appended] })
      }
    } catch {
      void dialog.alert(
        t('agent.tools.emoji_import_error', '贴纸导入未完成，请稍后重试'),
        t('agent.tools.emoji_import_error_title', '贴纸导入提示')
      )
    } finally {
      setImporting(false)
    }
  }

  const handleRemoveItem = async (stickerId: string) => {
    const target = stickers.find((entry) => entry.id === stickerId)
    if (!target) return
    onChange({ ...activeConfig, emojis: stickers.filter((entry) => entry.id !== stickerId) })
    await onDelete(target.relativePath).catch(() => false)
  }

  const handleUpdateLabel = (stickerId: string, nextLabel: string) => {
    onChange({
      ...activeConfig,
      emojis: stickers.map((entry) =>
        entry.id === stickerId ? { ...entry, name: nextLabel } : entry
      )
    })
  }

  return (
    <View
      style={[
        styles.cardShell,
        {
          borderColor: colors.borderStrong,
          backgroundColor: colors.bgSurface,
          opacity: isEnabled ? 1 : 0.78
        }
      ]}
    >
      <View style={styles.rowLayout}>
        <View
          style={[
            styles.iconBadge,
            { backgroundColor: isEnabled ? colors.primaryLight : colors.bgSurfaceNormal }
          ]}
        >
          <Smile
            size={AGENT_TOOL_ICON_SIZE}
            color={isEnabled ? colors.primary : colors.textSecondary}
            strokeWidth={DEFAULT_STROKE_WIDTH}
          />
        </View>

        <View style={styles.titleColumn}>
          <View style={styles.titleInline}>
            <Text
              style={[
                styles.titleText,
                { color: isEnabled ? colors.textPrimary : colors.textSecondary }
              ]}
            >
              {t('agent.tools.emoji_send', '表情贴纸')}
            </Text>
            <HelpTooltip
              size={16}
              content={t(
                'agent.tools.emoji_send_desc',
                '允许伙伴结合对话氛围挑选贴纸回应，让日常交流更有温度'
              )}
            />
          </View>
        </View>

        <TouchableOpacity
          style={styles.manageIconBtn}
          onPress={() => setSheetVisible(true)}
          accessibilityLabel={t('agent.tools.emoji_settings', '管理贴纸')}
        >
          <Settings2 size={18} color={colors.textSecondary} strokeWidth={DEFAULT_STROKE_WIDTH} />
        </TouchableOpacity>
        <Switch
          value={isEnabled}
          onValueChange={() => onChange({ ...activeConfig, enabled: !isEnabled })}
        />
      </View>

      <Modal
        visible={sheetVisible}
        onClose={() => setSheetVisible(false)}
        title={t('agent.tools.emoji_settings_title', '表情贴纸管理')}
        contentMaxHeight={500}
      >
        <View
          style={styles.sheetBody}
          onLayout={(e) => {
            const next = Math.floor(e.nativeEvent.layout.width)
            if (next > 0 && next !== gridWidth) setGridWidth(next)
          }}
        >
          <Text style={[styles.sectionCaption, { color: colors.textSecondary }]}>
            {t('agent.tools.emoji_manage_label', '贴纸图库')}
          </Text>
          <ScrollView
            style={styles.matrixScroll}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.matrixWrap}>
              {stickers.map((item) => (
                <View
                  key={item.id}
                  style={[
                    styles.stickerTile,
                    {
                      width: tileEdge,
                      height: tileEdge + TILE_CAPTION_HEIGHT,
                      borderColor: colors.borderMuted
                    }
                  ]}
                >
                  <View
                    style={[
                      styles.thumbFrame,
                      {
                        width: tileEdge,
                        height: tileEdge,
                        backgroundColor: colors.bgSurfaceNormal
                      }
                    ]}
                  >
                    {resolvedUris[item.id] ? (
                      <Image
                        source={{ uri: resolvedUris[item.id] }}
                        style={styles.thumbImage}
                        resizeMode="contain"
                      />
                    ) : (
                      <ImageIcon
                        size={24}
                        color={colors.textTertiary}
                        strokeWidth={DEFAULT_STROKE_WIDTH}
                      />
                    )}
                  </View>
                  <View style={styles.captionStrip}>
                    <TextInput
                      style={[
                        styles.captionInput,
                        { color: colors.textPrimary, borderColor: colors.borderMuted }
                      ]}
                      value={item.name}
                      onChangeText={(val) => handleUpdateLabel(item.id, val)}
                      placeholder={t('agent.tools.emoji_name_placeholder', '贴纸含义')}
                      placeholderTextColor={colors.textTertiary}
                      maxLength={24}
                    />
                    <TouchableOpacity
                      style={styles.removeActionBtn}
                      onPress={() => void handleRemoveItem(item.id)}
                      accessibilityLabel={t('agent.tools.emoji_delete', '移除贴纸')}
                    >
                      <Trash2
                        size={16}
                        color={colors.textSecondary}
                        strokeWidth={DEFAULT_STROKE_WIDTH}
                      />
                    </TouchableOpacity>
                  </View>
                </View>
              ))}

              {stickers.length === 0 ? (
                <TouchableOpacity
                  style={[styles.emptyImportCard, { borderColor: colors.borderMuted }]}
                  onPress={() => void handleSelectAndImport()}
                  disabled={importing}
                  activeOpacity={0.72}
                >
                  {importing ? (
                    <ActivityIndicator size="small" color={colors.textTertiary} />
                  ) : (
                    <ImagePlus
                      size={30}
                      color={colors.textTertiary}
                      strokeWidth={DEFAULT_STROKE_WIDTH}
                    />
                  )}
                  <Text style={[styles.emptyImportLabel, { color: colors.textTertiary }]}>
                    {importing
                      ? t('agent.tools.emoji_importing', '正在导入贴纸…')
                      : t('agent.tools.emoji_empty_hint', '暂未添加贴纸，轻触从相册选择')}
                  </Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={[
                    styles.appendTileBtn,
                    {
                      width: tileEdge,
                      height: tileEdge + TILE_CAPTION_HEIGHT,
                      borderColor: colors.borderMuted,
                      backgroundColor: colors.bgSurfaceNormal
                    }
                  ]}
                  onPress={() => void handleSelectAndImport()}
                  disabled={importing}
                  activeOpacity={0.72}
                >
                  {importing ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <Upload
                      size={22}
                      color={colors.textSecondary}
                      strokeWidth={DEFAULT_STROKE_WIDTH}
                    />
                  )}
                  <Text style={[styles.appendTileLabel, { color: colors.textSecondary }]}>
                    {importing
                      ? t('agent.tools.emoji_importing', '正在导入…')
                      : t('agent.tools.emoji_add', '添加贴纸')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </ScrollView>
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  cardShell: { borderWidth: 1, borderRadius: sharedTokens.radius.control, overflow: 'hidden' },
  rowLayout: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus,
    gap: sharedTokens.spacing.mdTight
  },
  iconBadge: {
    width: 32,
    height: 32,
    padding: sharedTokens.spacing.xsPlus,
    borderRadius: sharedTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center'
  },
  titleColumn: { flex: 1, justifyContent: 'center' },
  titleInline: { flexDirection: 'row', alignItems: 'center', gap: sharedTokens.spacing.sm },
  titleText: { fontSize: mobileTypography.body.fontSize, fontWeight: '600' },
  manageIconBtn: {
    padding: sharedTokens.spacing.xsPlus,
    borderRadius: sharedTokens.radius.xsPlus
  },
  sheetBody: { width: '100%', gap: sharedTokens.spacing.mdTight },
  sectionCaption: { fontSize: mobileTypography.secondary.fontSize, fontWeight: '600' },
  matrixScroll: { width: '100%', maxHeight: 280 },
  matrixWrap: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.smPlus
  },
  stickerTile: {
    borderWidth: 1,
    borderRadius: sharedTokens.radius.sm,
    overflow: 'hidden'
  },
  thumbFrame: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: sharedTokens.spacing.xs
  },
  thumbImage: { width: '100%', height: '100%', borderRadius: sharedTokens.radius.xs },
  captionStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xxs,
    paddingHorizontal: sharedTokens.spacing.xs,
    paddingVertical: sharedTokens.spacing.xxs,
    height: TILE_CAPTION_HEIGHT
  },
  captionInput: {
    flex: 1,
    fontSize: mobileTypography.caption.fontSize,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: sharedTokens.radius.xs,
    paddingHorizontal: sharedTokens.spacing.xs,
    paddingVertical: sharedTokens.spacing.xxs,
    includeFontPadding: false
  },
  removeActionBtn: { padding: sharedTokens.spacing.xxs, borderRadius: sharedTokens.radius.xs },
  appendTileBtn: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: sharedTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    gap: sharedTokens.spacing.xs
  },
  appendTileLabel: { fontSize: mobileTypography.caption.fontSize },
  emptyImportCard: {
    width: '100%',
    minHeight: 140,
    paddingVertical: sharedTokens.spacing.lg,
    paddingHorizontal: sharedTokens.spacing.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: sharedTokens.radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    gap: sharedTokens.spacing.sm
  },
  emptyImportLabel: { fontSize: mobileTypography.secondary.fontSize, textAlign: 'center' }
})
