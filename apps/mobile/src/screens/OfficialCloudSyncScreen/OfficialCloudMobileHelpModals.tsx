import React from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import type { LucideIcon } from 'lucide-react-native'
import {
  Clock,
  Gauge,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Wifi
} from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  Button,
  Modal,
  modalActionsStyle,
  scrollIndicatorStyle,
  useNativeTheme
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { useOfficialCloudModalMaxHeight } from './official-cloud-modal-layout.util'

interface HelpCardItem {
  id: string
  Icon: LucideIcon
  title: string
  desc: string
}

interface OfficialCloudMobileInfoModalProps {
  visible: boolean
  title: string
  subtitle?: string
  items: HelpCardItem[]
  onClose: () => void
}

const OfficialCloudMobileInfoModal: React.FC<OfficialCloudMobileInfoModalProps> = ({
  visible,
  title,
  subtitle,
  items,
  onClose
}) => {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const modalMaxHeight = useOfficialCloudModalMaxHeight()

  return (
    <Modal
      visible={visible}
      title={title}
      contentMaxHeight={modalMaxHeight}
      onClose={onClose}
      avoidKeyboard={false}
    >
      <View style={styles.root}>
        {subtitle ? (
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>{subtitle}</Text>
        ) : null}

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator
          indicatorStyle={scrollIndicatorStyle(isDark)}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
        >
          {items.map(({ id, Icon, title: itemTitle, desc }) => (
            <View
              key={id}
              style={[
                styles.infoCard,
                {
                  backgroundColor: colors.bgApp,
                  borderColor: colors.borderSubtle
                }
              ]}
            >
              <View style={styles.cardHeader}>
                <View style={[styles.iconBox, { backgroundColor: colors.primaryLight }]}>
                  <Icon size={15} color={colors.primary} strokeWidth={2} />
                </View>
                <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>{itemTitle}</Text>
              </View>
              <Text style={[styles.cardDesc, { color: colors.textSecondary }]}>{desc}</Text>
            </View>
          ))}
        </ScrollView>

        <View style={modalActionsStyle}>
          <Button variant="outline" size="sm" onPress={onClose}>
            {t('common.got_it', '我知道了')}
          </Button>
        </View>
      </View>
    </Modal>
  )
}

export const OfficialCloudMobileCapabilitiesHelpModal: React.FC<{
  visible: boolean
  onClose: () => void
}> = ({ visible, onClose }) => {
  const { t } = useTranslation()

  const items: HelpCardItem[] = [
    {
      id: 'auto',
      Icon: RefreshCw,
      title: t('official_cloud.val_auto_title', '无感自动云同步'),
      desc: t(
        'official_cloud.val_auto_desc',
        '写完日记或更新记忆后后台静默增量同步，零弹窗打扰，仅在发生双端冲突时温和提示。'
      )
    },
    {
      id: 'e2ee',
      Icon: ShieldCheck,
      title: t('official_cloud.val_e2ee_title', '上传前端到端加密'),
      desc: t(
        'official_cloud.val_e2ee_desc',
        '所有日记、插图与 AI 记忆在离开本机前均用云同步加密密码完成加密，官方服务器也无法查看。'
      )
    },
    {
      id: 'history',
      Icon: Clock,
      title: t('official_cloud.versions_page_title', '历史版本时光机'),
      desc: t(
        'official_cloud.adv_versions_clean_desc',
        '日记每次修改与误删自动留存最近 30 天加密历史快照（默认单篇云端最多留存 5 版，每篇最新 1 份豁免超期清理），误改内容可随时一键解密回退。'
      )
    },
    {
      id: 'devices',
      Icon: Smartphone,
      title: t('official_cloud.val_multi_title', '多端互通与设备管理'),
      desc: t(
        'official_cloud.adv_devices_desc',
        '桌面端与移动端零知识端到端加密协同，随时查看各端活跃时间，设备遗失可一键远程移除授权。'
      )
    }
  ]

  return (
    <OfficialCloudMobileInfoModal
      visible={visible}
      title={t('official_cloud.capabilities_help_modal_title', '官方云核心守护能力')}
      subtitle={t(
        'official_cloud.capabilities_help_modal_subtitle',
        '开启自动云同步后，以下四项能力将在后台为你持续护航'
      )}
      items={items}
      onClose={onClose}
    />
  )
}

export const OfficialCloudMobileE2eeHelpModal: React.FC<{
  visible: boolean
  onClose: () => void
}> = ({ visible, onClose }) => {
  const { t } = useTranslation()

  const items: HelpCardItem[] = [
    {
      id: 'local-encrypt',
      Icon: ShieldCheck,
      title: t('official_cloud.e2ee_help_item1_title', '本机先加密再上传，零知识守护'),
      desc: t(
        'official_cloud.e2ee_help_item1_desc',
        '日记正文、图片附件与 AI 记忆在离开本机前均使用你的「云同步加密密码」完成加密，白守官方服务器仅保存密文，任何人都无法查看。'
      )
    },
    {
      id: 'separate-pwd',
      Icon: Lock,
      title: t('official_cloud.e2ee_help_item2_title', '独立于登录密码与设备锁屏密码'),
      desc: t(
        'official_cloud.e2ee_help_item2_desc',
        '平时打开应用写日记无需重复输入，仅在首次启用或新设备首次接入云同步时验证一次。'
      )
    },
    {
      id: 'recovery',
      Icon: KeyRound,
      title: t('official_cloud.e2ee_help_item3_title', '无法通过邮箱重置，请妥善保存恢复码'),
      desc: t(
        'official_cloud.e2ee_help_item3_desc',
        '正因官方不保存你的加密密码，遗忘后无法代为找回；「应急恢复码」是新设备解锁或重设加密密码的唯一备用凭证。'
      )
    }
  ]

  return (
    <OfficialCloudMobileInfoModal
      visible={visible}
      title={t('official_cloud.e2ee_help_modal_title', '什么是端到端加密保护？')}
      items={items}
      onClose={onClose}
    />
  )
}

export const OfficialCloudMobileTrafficHelpModal: React.FC<{
  visible: boolean
  onClose: () => void
}> = ({ visible, onClose }) => {
  const { t } = useTranslation()

  const items: HelpCardItem[] = [
    {
      id: 'metered-only',
      Icon: Wifi,
      title: t('official_cloud.traffic_help_item1_title', '仅在移动数据下生效，Wi-Fi 零打扰'),
      desc: t(
        'official_cloud.traffic_help_item1_desc',
        '开启后仅在蜂窝移动数据或按流量计费网络下生效；连接 Wi-Fi 时不会弹出流量确认提示。'
      )
    },
    {
      id: 'strict-total',
      Icon: Gauge,
      title: t('official_cloud.traffic_help_item2_title', '按上传与下载合计体积严格判断'),
      desc: t(
        'official_cloud.traffic_help_item2_desc',
        '同步前自动统计本次待上传与待下载文件总大小，仅当合计体积严格超过设定阈值（按 1 GB = 1024 MB 计算）时才弹出提醒，你仍可选择继续同步或等待 Wi-Fi。'
      )
    },
    {
      id: 'unit-switch',
      Icon: SlidersHorizontal,
      title: t('official_cloud.traffic_help_item3_title', '支持 MB / GB 自由切换'),
      desc: t(
        'official_cloud.traffic_help_item3_desc',
        '可在 1 MB 至 10 GB（10240 MB）范围内按需设置阈值，切换单位时自动与底层字节阈值精准换算。'
      )
    }
  ]

  return (
    <OfficialCloudMobileInfoModal
      visible={visible}
      title={t('official_cloud.traffic_help_modal_title', '同步流量提示说明')}
      items={items}
      onClose={onClose}
    />
  )
}

const styles = StyleSheet.create({
  root: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0,
    gap: sharedTokens.spacing.smPlus
  },
  subtitle: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20
  },
  scroll: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0
  },
  scrollContent: {
    gap: sharedTokens.spacing.smPlus,
    paddingRight: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.xs
  },
  infoCard: {
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1,
    padding: sharedTokens.spacing.mdTight,
    gap: sharedTokens.spacing.xsPlus
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  },
  iconBox: {
    width: 28,
    height: 28,
    borderRadius: sharedTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  cardTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600',
    lineHeight: 20
  },
  cardDesc: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20
  }
})
