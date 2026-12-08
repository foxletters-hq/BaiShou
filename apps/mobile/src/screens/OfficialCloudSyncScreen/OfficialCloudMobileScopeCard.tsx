import React, { useEffect, useRef, useState } from 'react'
import {
  Animated,
  Easing,
  LayoutAnimation,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native'
import type { LucideIcon } from 'lucide-react-native'
import {
  BookOpen,
  Calendar,
  ChevronDown,
  Database,
  Folder,
  Images,
  MessageCircle,
  Settings
} from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import type { useNativeTheme } from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobileScopeCardProps {
  colors: ThemeColors
  mode?: 'official-cloud' | 'self-hosted'
  defaultExpanded?: boolean
}

interface ScopeAssetItem {
  id: string
  icon: LucideIcon
  title: string
  desc: string
  codeToken?: string
}

export const OfficialCloudMobileScopeCard: React.FC<OfficialCloudMobileScopeCardProps> = ({
  colors,
  mode = 'official-cloud',
  defaultExpanded = false
}) => {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(defaultExpanded)
  const rotateAnim = useRef(new Animated.Value(defaultExpanded ? 1 : 0)).current

  useEffect(() => {
    Animated.timing(rotateAnim, {
      toValue: expanded ? 1 : 0,
      duration: 200,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true
    }).start()
  }, [expanded, rotateAnim])

  const chevronTransform = {
    transform: [
      {
        rotate: rotateAnim.interpolate({
          inputRange: [0, 1],
          outputRange: ['0deg', '180deg']
        })
      }
    ]
  }

  const isOfficial = mode === 'official-cloud'

  const items: ScopeAssetItem[] = [
    {
      id: 'vaults',
      icon: Folder,
      title: t('official_cloud.scope_item_vaults_title', '全部工作区'),
      desc: t(
        'official_cloud.scope_item_vaults_desc',
        '覆盖数据根目录下的所有独立工作区，多空间结构完整对齐'
      )
    },
    {
      id: 'diaries',
      icon: BookOpen,
      title: t('official_cloud.scope_item_diaries_title', '日记正文'),
      desc: t(
        'official_cloud.scope_item_diaries_desc',
        '每日日记全文、标签、心情与元数据按修改增量双向同步'
      )
    },
    {
      id: 'summaries',
      icon: Calendar,
      title: t('official_cloud.scope_item_summaries_title', '回忆总结'),
      desc: t(
        'official_cloud.scope_item_summaries_desc',
        '周记、月报、季报与年度总结归档跨设备自动同步留存'
      )
    },
    {
      id: 'companions',
      icon: MessageCircle,
      title: t('official_cloud.scope_item_companions_title', '伙伴与对话'),
      desc: t(
        'official_cloud.scope_item_companions_desc',
        'AI 伙伴人设、会话历史记录与长期陪伴上下文无缝衔接'
      )
    },
    {
      id: 'media',
      icon: Images,
      title: t('official_cloud.scope_item_media_title', '头像与附件'),
      desc: isOfficial
        ? t('official_cloud.scope_item_media_desc', '日记插图、伙伴头像与会话附件按需增量加密传输')
        : t(
            'data_sync.scope_item_media_desc',
            '日记中插入的图片、语音、视频及头像附件（聊天背景图仅保留在本地）'
          )
    },
    {
      id: 'settings',
      icon: Settings,
      title: t('official_cloud.scope_item_settings_title', '工作区配置'),
      desc: isOfficial
        ? t(
            'official_cloud.scope_item_settings_desc',
            '模型服务与工作区偏好配置，上传前全程端到端加密保护'
          )
        : t('data_sync.incremental_group_config', '配置与空间注册表'),
      codeToken: '.baishou/settings/'
    },
    {
      id: 'registry',
      icon: Database,
      title: t('official_cloud.scope_item_registry_title', '工作区注册表'),
      desc: t('official_cloud.scope_item_registry_desc', '记录多工作区的名称、排序与目录映射关系'),
      codeToken: 'vault_registry.json'
    }
  ]

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.bgSurface,
          borderColor: colors.borderSubtle
        }
      ]}
    >
      <TouchableOpacity
        style={styles.headerBtn}
        onPress={() => {
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut)
          setExpanded((v) => !v)
        }}
        activeOpacity={0.75}
      >
        <View style={styles.headerLeft}>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
            {isOfficial
              ? t('official_cloud.sync_scope_toggle', '查看纳入云同步的数据范围')
              : t('data_sync.sync_scope_toggle', '查看纳入增量同步的数据范围')}
          </Text>
          <View style={[styles.badgePill, { backgroundColor: colors.primaryLight }]}>
            <Text style={[styles.badgeText, { color: colors.primary }]}>
              {isOfficial
                ? t('official_cloud.scope_panel_badge', '双向增量 · 端到端加密')
                : t('data_sync.scope_panel_badge', '多工作区增量双向同步')}
            </Text>
          </View>
        </View>
        <Animated.View style={chevronTransform}>
          <ChevronDown size={18} color={colors.textSecondary} />
        </Animated.View>
      </TouchableOpacity>

      {expanded && (
        <View style={styles.body}>
          <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />
          <View style={styles.grid}>
            {items.map((item) => {
              const Icon = item.icon
              return (
                <View
                  key={item.id}
                  style={[
                    styles.itemCard,
                    {
                      backgroundColor: colors.bgSurface,
                      borderColor: colors.borderSubtle
                    }
                  ]}
                >
                  <View style={[styles.iconBox, { backgroundColor: colors.primaryLight }]}>
                    <Icon size={16} color={colors.primary} strokeWidth={2} />
                  </View>
                  <View style={styles.itemContent}>
                    <View style={styles.itemTitleRow}>
                      <Text style={[styles.itemTitle, { color: colors.textPrimary }]}>
                        {item.title}
                      </Text>
                      {item.codeToken ? (
                        <View
                          style={[
                            styles.codePill,
                            {
                              backgroundColor: colors.bgSurface,
                              borderColor: colors.borderSubtle
                            }
                          ]}
                        >
                          <Text style={[styles.codePillText, { color: colors.textSecondary }]}>
                            {item.codeToken}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={[styles.itemDesc, { color: colors.textSecondary }]}>
                      {item.desc}
                    </Text>
                  </View>
                </View>
              )
            })}
          </View>

          <View
            style={[
              styles.footerBox,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle
              }
            ]}
          >
            <Text style={[styles.footerText, { color: colors.textSecondary }]}>
              {isOfficial
                ? t(
                    'official_cloud.scope_panel_footer',
                    '采用零知识端到端独立加密与文件级双向增量合并，每份记忆密文均独立物理存储，未改动的日记与附件不消耗流量；配合内置插图智能压缩，数 GB 即可容纳数年图文记忆（大体积原档亦可免费使用自建 S3 / WebDAV 同步）。'
                  )
                : t(
                    'data_sync.incremental_sync_scope_notice',
                    '文件粒度双向增量传输：仅传输产生变动的文件，未修改的文件不产生流量；支持离线编写后，手动同步时按三向合并安全合流。'
                  )}
            </Text>
          </View>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    borderRadius: sharedTokens.radius.lg,
    borderWidth: 1,
    overflow: 'hidden'
  },
  headerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.sm
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xsPlus
  },
  headerTitle: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600'
  },
  badgePill: {
    paddingHorizontal: sharedTokens.spacing.xsPlus,
    paddingVertical: 2,
    borderRadius: sharedTokens.radius.full
  },
  badgeText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  divider: {
    height: 1
  },
  body: {
    paddingHorizontal: sharedTokens.spacing.md,
    paddingBottom: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.smPlus
  },
  grid: {
    gap: sharedTokens.spacing.xsPlus
  },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: sharedTokens.spacing.sm,
    padding: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1
  },
  iconBox: {
    width: 32,
    height: 32,
    borderRadius: sharedTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1
  },
  itemContent: {
    flex: 1,
    gap: 3
  },
  itemTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xs
  },
  itemTitle: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600'
  },
  codePill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: sharedTokens.radius.xs,
    borderWidth: 1
  },
  codePillText: {
    fontSize: mobileTypography.caption.fontSize,
    fontFamily: 'monospace'
  },
  itemDesc: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 17
  },
  footerBox: {
    padding: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1
  },
  footerText: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  }
})
