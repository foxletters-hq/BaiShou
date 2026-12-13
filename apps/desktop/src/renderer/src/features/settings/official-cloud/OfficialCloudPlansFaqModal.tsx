import React, { useEffect } from 'react'
import { CalendarClock, HardDrive, History, ShieldCheck, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button, Modal } from '@baishou/ui'
import modalStyles from './OfficialCloudModals.module.css'

export interface OfficialCloudPlansFaqModalProps {
  isOpen: boolean
  onClose: () => void
}

export const OfficialCloudPlansFaqModal: React.FC<OfficialCloudPlansFaqModalProps> = ({
  isOpen,
  onClose
}) => {
  const { t } = useTranslation()

  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [isOpen, onClose])

  const faqItems = [
    {
      id: 'philosophy',
      icon: <ShieldCheck size={16} />,
      question: t('official_cloud.plans_faq_q1_title', '我们的定价理念与普通网盘有何不同？'),
      answer: t(
        'official_cloud.plans_faq_q1_body',
        '白守云坚持零知识端到端加密：每篇日记与图片都在你的设备本机用专属密码独立加密后再上传，云端不做跨用户哈希去重，也不扫描任何内容，而是为你 1:1 独占高可用加密物理存储；全程无广告、不限速。'
      )
    },
    {
      id: 'billing',
      icon: <CalendarClock size={16} />,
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
      icon: <History size={16} />,
      question: t('official_cloud.plans_faq_q3_title', '历史版本空间与下载流量如何计算？'),
      answer: t(
        'official_cloud.plans_faq_q3_body',
        '每档套餐除主加密存储外，均额外独立配备等额「历史版本空间」（例如秋晓档为 6GB 主空间 + 6GB 历史空间），编辑与误删快照不挤占主空间。上传完全不计流量，仅拉取文件或解密恢复历史快照时扣减当月下载流量；用尽后可按需加购 30 天有效的 10GB 独立加油包。'
      )
    },
    {
      id: 'capacity',
      icon: <HardDrive size={16} />,
      question: t('official_cloud.plans_faq_q4_title', '几 GB 空间够用吗？大体积原档如何处理？'),
      answer: t(
        'official_cloud.plans_faq_q4_body',
        '纯文字日记百万字仅占数 MB，配合客户端内置高清插图智能压缩，2GB～6GB 即可从容容纳数千至上万张日常图文记忆。若你有大量原画视频或超大体积归档需求，白守客户端永久免费开放自建 S3 / WebDAV 同步，丰俭由人。'
      )
    }
  ]

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      zIndex={10050}
      animation="fade"
      className={modalStyles.modalShell}
      title={
        <div className={modalStyles.modalTitleRow}>
          <span>{t('official_cloud.plans_faq_modal_title', '定价理念与计费问答')}</span>
          <button
            type="button"
            className={modalStyles.modalCloseIconBtn}
            onClick={onClose}
            aria-label={t('common.close', '关闭')}
            title={t('common.close', '关闭')}
          >
            <X size={16} />
          </button>
        </div>
      }
    >
      <div className={modalStyles.faqModalStack}>
        <p className={modalStyles.faqSubtitle}>
          {t('official_cloud.plans_faq_subtitle', '关于存储定价、计费规则与空间用量的透明说明')}
        </p>

        <div className={modalStyles.faqScrollList}>
          {faqItems.map((item) => (
            <div key={item.id} className={modalStyles.faqItemCard}>
              <div className={modalStyles.faqItemHeader}>
                <span className={modalStyles.faqItemIconWrap}>{item.icon}</span>
                <h4 className={modalStyles.faqItemQuestion}>{item.question}</h4>
              </div>
              <p className={modalStyles.faqItemAnswer}>{item.answer}</p>
            </div>
          ))}
        </div>

        <div className={modalStyles.modalFooter}>
          <Button type="button" variant="outlined" size="small" onClick={onClose}>
            {t('common.got_it', '我知道了')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
