import React from 'react'
import { History, Laptop, Lock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import loginStyles from './OfficialCloudLogin.module.css'

export const OfficialCloudLoginHeroSection: React.FC = () => {
  const { t } = useTranslation()

  const featureHighlights = [
    {
      key: 'e2ee',
      icon: <Lock size={15} />,
      title: t('official_cloud.feat_e2ee_title', '上传前零知识端到端加密'),
      desc: t(
        'official_cloud.feat_e2ee_desc',
        '日记与附件在本机使用你的云同步加密密码完成加密后再上传，云端仅托管密文，官方也无法查看。'
      )
    },
    {
      key: 'history',
      icon: <History size={15} />,
      title: t('official_cloud.feat_history_title', '30 天历史版本回退'),
      desc: t(
        'official_cloud.feat_history_desc',
        '每次修改与误删自动留存最近 30 天加密历史快照，随时按时间点一键解密回退。'
      )
    },
    {
      key: 'multi',
      icon: <Laptop size={15} />,
      title: t('official_cloud.feat_multi_title', '多端互通与设备授权管理'),
      desc: t(
        'official_cloud.feat_multi_desc',
        '桌面端与移动端后台无感加密同步，随时查看在线设备并一键移除遗失设备授权。'
      )
    }
  ]

  return (
    <section className={loginStyles.heroCard}>
      <div className={loginStyles.heroHeader}>
        <h3 className={loginStyles.heroTitle}>
          {t('official_cloud.hero_title', '登录白守官方云，开启专属安全同步')}
        </h3>
        <p className={loginStyles.heroSubtitle}>
          {t(
            'official_cloud.hero_subtitle',
            '日记、图片与 AI 记忆均在本机完成加密后再上传，连白守官方服务器也无法查看任何内容。'
          )}
        </p>
      </div>

      <div className={loginStyles.featureList}>
        {featureHighlights.map((feat) => (
          <div key={feat.key} className={loginStyles.featureRow}>
            <span className={loginStyles.featureIconBadge}>{feat.icon}</span>
            <div className={loginStyles.featureContent}>
              <span className={loginStyles.featureTitle}>{feat.title}</span>
              <div className={loginStyles.featureDesc}>{feat.desc}</div>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
