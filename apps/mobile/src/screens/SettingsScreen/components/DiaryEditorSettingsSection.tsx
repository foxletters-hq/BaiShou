import React, { useEffect, useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import {
  Image as ImageIcon,
  Maximize2,
  MessageSquare,
  ScanText,
  ShieldCheck
} from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  Button,
  Modal,
  modalActionsStyle,
  scrollIndicatorStyle,
  SettingsGroupCard,
  SettingsHelpIconButton,
  Switch,
  useNativeTheme,
  useSettingsCardStyles
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { useBaishou } from '../../../providers/BaishouProvider'
import {
  hydrateMobileCompressImagesOnInsert,
  setMobileCompressImagesOnInsert,
  useMobileSettingsStore
} from '../../../stores'
import { MobileDiaryHeadingColorSettings } from './MobileDiaryHeadingColorSettings'

export const DiaryEditorSettingsSection: React.FC = () => {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const cardStyles = useSettingsCardStyles()
  const { services } = useBaishou()
  const compressImagesOnInsert = useMobileSettingsStore((s) => s.compressImagesOnInsert)
  const [compressHelpOpen, setCompressHelpOpen] = useState(false)

  useEffect(() => {
    void hydrateMobileCompressImagesOnInsert(services?.settingsManager)
  }, [services?.settingsManager])

  const compressRules = [
    {
      key: 'photo',
      Icon: Maximize2,
      title: t('settings.diary_editor_compress_help_rule_photo_title', '普通照片高清缩放'),
      desc: t(
        'settings.diary_editor_compress_help_rule_photo_desc',
        '长边等比限制在 2560px 内，并以 88% 高清质量保存为 JPG，浏览与放大依然清晰。'
      )
    },
    {
      key: 'long',
      Icon: ScanText,
      title: t('settings.diary_editor_compress_help_rule_long_title', '超长截图护字不糊'),
      desc: t(
        'settings.diary_editor_compress_help_rule_long_desc',
        '聊天记录、网页长图按短边 1440px 保护，避免整图压缩导致文字发糊。'
      )
    },
    {
      key: 'lossless',
      Icon: ShieldCheck,
      title: t('settings.diary_editor_compress_help_rule_lossless_title', '小图与特殊格式保留原样'),
      desc: t(
        'settings.diary_editor_compress_help_rule_lossless_desc',
        '512KB 内小图、含透明通道的 PNG/WebP、动态 GIF 与 SVG 矢量图不作二次压缩。'
      )
    },
    {
      key: 'scope',
      Icon: MessageSquare,
      title: t('settings.diary_editor_compress_help_rule_scope_title', '同时作用于日记与 AI 对话'),
      desc: t(
        'settings.diary_editor_compress_help_rule_scope_desc',
        '对日记插图与对话图片附件均生效；关闭开关后，两处都将始终保存原图。'
      )
    }
  ]

  return (
    <View style={styles.container}>
      <SettingsGroupCard>
        <View style={styles.headerRow}>
          <View style={[styles.iconBadge, { backgroundColor: colors.primaryLight }]}>
            <ImageIcon size={18} color={colors.primary} strokeWidth={2} />
          </View>
          <Text style={[cardStyles.cardTitle, { color: colors.textPrimary, marginBottom: 0 }]}>
            {t('settings.diary_editor_media_title', '图片与附件')}
          </Text>
        </View>

        <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />

        <View style={styles.switchRow}>
          <View style={styles.textWrap}>
            <View style={styles.itemTitleRow}>
              <Text
                style={[styles.itemTitle, { color: colors.textPrimary }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.88}
              >
                {t('data_sync.compress_images_on_insert_title', '日记与对话图片自动缩放压缩')}
              </Text>
              <SettingsHelpIconButton
                onPress={() => setCompressHelpOpen(true)}
                accessibilityLabel={t(
                  'settings.diary_editor_compress_help_aria',
                  '查看图片自动缩放压缩规则'
                )}
              />
            </View>
            <Text style={[styles.itemDesc, { color: colors.textSecondary }]}>
              {t(
                'data_sync.compress_images_on_insert_desc',
                '自动缩放并高清压缩插图以节省空间，关闭后始终保存原图'
              )}
            </Text>
          </View>
          <Switch
            value={compressImagesOnInsert}
            onValueChange={(val) =>
              void setMobileCompressImagesOnInsert(val, services?.settingsManager)
            }
          />
        </View>
      </SettingsGroupCard>

      <MobileDiaryHeadingColorSettings />

      <Modal
        visible={compressHelpOpen}
        title={t('settings.diary_editor_compress_help_title', '图片自动缩放压缩规则')}
        onClose={() => setCompressHelpOpen(false)}
        avoidKeyboard={false}
      >
        <View style={styles.helpModalBody}>
          <ScrollView
            indicatorStyle={scrollIndicatorStyle(isDark)}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.helpScrollContent}
          >
            <Text style={[styles.helpIntro, { color: colors.textSecondary }]}>
              {t(
                'settings.diary_editor_compress_help_intro',
                '开启后，粘贴或导入图片时将按以下策略兼顾画质与存储空间：'
              )}
            </Text>
            {compressRules.map(({ key, Icon, title, desc }) => (
              <View
                key={key}
                style={[
                  styles.helpRuleCard,
                  {
                    backgroundColor: colors.bgApp,
                    borderColor: colors.borderCard,
                    borderRadius: sharedTokens.radius.control
                  }
                ]}
              >
                <View
                  style={[
                    styles.helpRuleIconBox,
                    {
                      backgroundColor: colors.primaryContainer,
                      borderRadius: sharedTokens.radius.sm
                    }
                  ]}
                >
                  <Icon size={16} color={colors.primary} strokeWidth={2} />
                </View>
                <View style={styles.helpRuleTextWrap}>
                  <Text style={[styles.helpRuleTitle, { color: colors.textPrimary }]}>{title}</Text>
                  <Text style={[styles.helpRuleDesc, { color: colors.textSecondary }]}>{desc}</Text>
                </View>
              </View>
            ))}
          </ScrollView>
          <View style={modalActionsStyle}>
            <Button variant="outline" size="sm" onPress={() => setCompressHelpOpen(false)}>
              {t('common.got_it', '知道了')}
            </Button>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: sharedTokens.spacing.md
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: sharedTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center'
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: sharedTokens.spacing.smPlus
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  textWrap: {
    flex: 1,
    minWidth: 0,
    gap: sharedTokens.spacing.xxs
  },
  itemTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
    gap: sharedTokens.spacing.xxs
  },
  itemTitle: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600',
    flexShrink: 1
  },
  itemDesc: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  },
  helpModalBody: {
    flexShrink: 1,
    minHeight: 0
  },
  helpScrollContent: {
    paddingVertical: sharedTokens.spacing.xs,
    paddingRight: sharedTokens.spacing.mdTight,
    gap: sharedTokens.spacing.sm
  },
  helpIntro: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20
  },
  helpRuleCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: sharedTokens.spacing.smPlus,
    padding: sharedTokens.spacing.smPlus,
    borderWidth: 1
  },
  helpRuleIconBox: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: sharedTokens.spacing.xxs
  },
  helpRuleTextWrap: {
    flex: 1,
    gap: sharedTokens.spacing.xxs
  },
  helpRuleTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600',
    lineHeight: 20
  },
  helpRuleDesc: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  }
})
