import React, { useEffect } from 'react'
import { History, KeyRound, Laptop, Lock, RefreshCw, ShieldCheck, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button, Modal } from '@baishou/ui'
import modalStyles from './OfficialCloudModals.module.css'

export interface OfficialCloudCapabilitiesHelpModalProps {
  isOpen: boolean
  onClose: () => void
}

export const OfficialCloudCapabilitiesHelpModal: React.FC<
  OfficialCloudCapabilitiesHelpModalProps
> = ({ isOpen, onClose }) => {
  const { t } = useTranslation()

  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  const items = [
    {
      id: 'auto',
      icon: <RefreshCw size={15} />,
      title: t('official_cloud.val_auto_title', '无感自动云同步'),
      desc: t(
        'official_cloud.val_auto_desc',
        '写完日记或更新记忆后后台静默增量同步，零弹窗打扰，仅在发生双端冲突时温和提示。'
      )
    },
    {
      id: 'e2ee',
      icon: <Lock size={15} />,
      title: t('official_cloud.val_e2ee_title', '上传前端到端加密'),
      desc: t(
        'official_cloud.val_e2ee_desc',
        '所有日记、插图与 AI 记忆在离开本机前均用云同步加密密码完成加密，官方服务器也无法查看。'
      )
    },
    {
      id: 'history',
      icon: <History size={15} />,
      title: t('official_cloud.versions_page_title', '历史版本时光机'),
      desc: t(
        'official_cloud.val_history_desc',
        '日记每次编辑与误删自动留存最近 30 天加密历史快照（默认单篇云端最多留存 5 版，每篇最新 1 份豁免超期清理），可随时按时间点安全解密恢复。'
      )
    },
    {
      id: 'multi',
      icon: <Laptop size={15} />,
      title: t('official_cloud.val_multi_title', '多端互通与设备管理'),
      desc: t(
        'official_cloud.val_multi_desc',
        '桌面端与移动端无缝加密协同，随时查看在线设备并一键移除遗失设备授权。'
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
          <span>{t('official_cloud.capabilities_help_modal_title', '官方云核心守护能力')}</span>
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
          {t(
            'official_cloud.capabilities_help_modal_subtitle',
            '开启自动云同步后，以下四项能力将在后台为你持续护航'
          )}
        </p>

        <div className={modalStyles.helpCardsGrid}>
          {items.map((item) => (
            <div key={item.id} className={modalStyles.faqItemCard}>
              <div className={modalStyles.faqItemHeader}>
                <span className={modalStyles.faqItemIconWrap}>{item.icon}</span>
                <h4 className={modalStyles.faqItemQuestion}>{item.title}</h4>
              </div>
              <p className={modalStyles.faqItemAnswer}>{item.desc}</p>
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

export interface OfficialCloudE2eeHelpModalProps {
  isOpen: boolean
  onClose: () => void
}

export const OfficialCloudE2eeHelpModal: React.FC<OfficialCloudE2eeHelpModalProps> = ({
  isOpen,
  onClose
}) => {
  const { t } = useTranslation()

  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  const items = [
    {
      id: 'local-encrypt',
      icon: <ShieldCheck size={15} />,
      title: t('official_cloud.e2ee_help_item1_title', '本机先加密再上传，零知识守护'),
      desc: t(
        'official_cloud.e2ee_help_item1_desc',
        '日记正文、图片附件与 AI 记忆在离开本机前均使用你的「云同步加密密码」完成加密，白守官方服务器仅保存密文，任何人都无法查看。'
      )
    },
    {
      id: 'separate-pwd',
      icon: <Lock size={15} />,
      title: t('official_cloud.e2ee_help_item2_title', '独立于登录密码与设备锁屏密码'),
      desc: t(
        'official_cloud.e2ee_help_item2_desc',
        '平时打开应用写日记无需重复输入，仅在首次启用或新设备首次接入云同步时验证一次。'
      )
    },
    {
      id: 'recovery',
      icon: <KeyRound size={15} />,
      title: t('official_cloud.e2ee_help_item3_title', '无法通过邮箱重置，请妥善保存恢复码'),
      desc: t(
        'official_cloud.e2ee_help_item3_desc',
        '正因官方不保存你的加密密码，遗忘后无法代为找回；「应急恢复码」是新设备解锁或重设加密密码的唯一备用凭证。'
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
          <span>{t('official_cloud.e2ee_help_modal_title', '什么是端到端加密保护？')}</span>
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
        <div className={modalStyles.faqScrollList}>
          {items.map((item) => (
            <div key={item.id} className={modalStyles.faqItemCard}>
              <div className={modalStyles.faqItemHeader}>
                <span className={modalStyles.faqItemIconWrap}>{item.icon}</span>
                <h4 className={modalStyles.faqItemQuestion}>{item.title}</h4>
              </div>
              <p className={modalStyles.faqItemAnswer}>{item.desc}</p>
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
