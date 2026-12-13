import React from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { CalendarClock, HardDrive, History, ShieldCheck } from 'lucide-react-native'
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

export interface OfficialCloudMobilePlansFaqModalProps {
  visible: boolean
  onClose: () => void
}

export const OfficialCloudMobilePlansFaqModal: React.FC<OfficialCloudMobilePlansFaqModalProps> = ({
  visible,
  onClose
}) => {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const modalMaxHeight = useOfficialCloudModalMaxHeight()

  const faqItems = [
    {
      id: 'philosophy',
      Icon: ShieldCheck,
      question: t('official_cloud.plans_faq_q1_title', '我们的定价理念与普通网盘有何不同？'),
      answer: t(
        'official_cloud.plans_faq_q1_body',
        '白守云坚持零知识端到端加密：每篇日记与图片都在你的设备本机用专属密码独立加密后再上传，云端不做跨用户哈希去重，也不扫描任何内容，而是为你 1:1 独占高可用加密物理存储；全程无广告、不限速。'
      )
    },
    {
      id: 'billing',
      Icon: CalendarClock,
      question: t(
        'official_cloud.plans_faq_q2_title',
        '计费方式、升级折算与到期 30 天宽限期如何计算？'
      ),
      answer: t(
        'official_cloud.plans_faq_q2_body',
        '所有方案均为单次购买，到期不自动扣费；按年订阅享 10 个月特惠价。有效期内同档续费时长在原到期时间基础上直接顺延；升级更高方案时，之前已充值、尚未用完的剩余会员额度/时长不会作废，系统会自动按档位价格比例将其等值折算为新方案时长并往后延续累加（新空间与设备配额立即生效）。到期后享有 30 天只读宽限期（可正常拉取、查看历史与导出），满 30 天未续费将停止云端访问并进入自动清理队列，最晚于 7 天内清理完毕，本机明文数据始终不受影响。'
      )
    },
    {
      id: 'history-traffic',
      Icon: History,
      question: t('official_cloud.plans_faq_q3_title', '历史版本空间与下载流量如何计算？'),
      answer: t(
        'official_cloud.plans_faq_q3_body',
        '每档套餐除主加密存储外，均额外独立配备等额「历史版本空间」（例如秋晓档为 6GB 主空间 + 6GB 历史空间），编辑与误删快照不挤占主空间。上传完全不计流量，仅拉取文件或解密恢复历史快照时扣减当月下载流量；用尽后可按需加购 30 天有效的 10GB 独立加油包。'
      )
    },
    {
      id: 'capacity',
      Icon: HardDrive,
      question: t('official_cloud.plans_faq_q4_title', '几 GB 空间够用吗？大体积原档如何处理？'),
      answer: t(
        'official_cloud.plans_faq_q4_body',
        '纯文字日记百万字仅占数 MB，配合客户端内置高清插图智能压缩，2GB～6GB 即可从容容纳数千至上万张日常图文记忆。若你有大量原画视频或超大体积归档需求，白守客户端永久免费开放自建 S3 / WebDAV 同步，丰俭由人。'
      )
    }
  ]

  return (
    <Modal
      visible={visible}
      title={t('official_cloud.plans_faq_modal_title', '定价理念与计费问答')}
      contentMaxHeight={modalMaxHeight}
      onClose={onClose}
      avoidKeyboard={false}
    >
      <View style={styles.root}>
        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
          {t('official_cloud.plans_faq_subtitle', '关于存储定价、计费规则与空间用量的透明说明')}
        </Text>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator
          indicatorStyle={scrollIndicatorStyle(isDark)}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
        >
          {faqItems.map(({ id, Icon, question, answer }) => (
            <View
              key={id}
              style={[
                styles.faqCard,
                {
                  backgroundColor: colors.bgApp,
                  borderColor: colors.borderSubtle
                }
              ]}
            >
              <View style={styles.faqHeader}>
                <View style={[styles.iconBox, { backgroundColor: colors.primaryLight }]}>
                  <Icon size={15} color={colors.primary} strokeWidth={2} />
                </View>
                <Text style={[styles.question, { color: colors.textPrimary }]}>{question}</Text>
              </View>
              <Text style={[styles.answer, { color: colors.textSecondary }]}>{answer}</Text>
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
  faqCard: {
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1,
    padding: sharedTokens.spacing.mdTight,
    gap: sharedTokens.spacing.xsPlus
  },
  faqHeader: {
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
  question: {
    flex: 1,
    minWidth: 0,
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600',
    lineHeight: 20
  },
  answer: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20
  }
})
