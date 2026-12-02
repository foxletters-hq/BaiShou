import React, { useState } from 'react'
import {
  BookOpen,
  ChevronRight,
  FolderKanban,
  Layers,
  MessageCircle,
  Paperclip,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import scopeStyles from './OfficialCloudScopePanel.module.css'

export interface OfficialCloudScopePanelProps {
  mode?: 'official-cloud' | 'self-hosted'
  defaultExpanded?: boolean
}

interface ScopeAssetItem {
  key: string
  icon: React.ReactNode
  title: string
  codeBadge?: string
  desc: React.ReactNode
  wide?: boolean
}

export const OfficialCloudScopePanel: React.FC<OfficialCloudScopePanelProps> = ({
  mode = 'official-cloud',
  defaultExpanded = false
}) => {
  const { t } = useTranslation()
  const [open, setOpen] = useState(defaultExpanded)
  const isOfficial = mode === 'official-cloud'

  const items: ScopeAssetItem[] = [
    {
      key: 'vaults',
      icon: <Layers size={14} />,
      title: t('official_cloud.scope_item_vaults_title', '全部工作区'),
      desc: t(
        'official_cloud.scope_item_vaults_desc',
        '覆盖数据根目录下的所有独立工作区，多空间结构完整对齐'
      )
    },
    {
      key: 'diaries',
      icon: <BookOpen size={14} />,
      title: t('official_cloud.scope_item_diaries_title', '日记正文'),
      desc: t(
        'official_cloud.scope_item_diaries_desc',
        '每日日记全文、标签、心情与元数据按修改增量双向同步'
      )
    },
    {
      key: 'summaries',
      icon: <Sparkles size={14} />,
      title: t('official_cloud.scope_item_summaries_title', '回忆总结'),
      desc: t(
        'official_cloud.scope_item_summaries_desc',
        '周记、月报、季报与年度总结归档跨设备自动同步留存'
      )
    },
    {
      key: 'companions',
      icon: <MessageCircle size={14} />,
      title: t('official_cloud.scope_item_companions_title', '伙伴与对话'),
      desc: t(
        'official_cloud.scope_item_companions_desc',
        'AI 伙伴人设、会话历史记录与长期陪伴上下文无缝衔接'
      )
    },
    {
      key: 'media',
      icon: <Paperclip size={14} />,
      title: t('official_cloud.scope_item_media_title', '头像与附件'),
      desc: isOfficial
        ? t('official_cloud.scope_item_media_desc', '日记插图、伙伴头像与会话附件按需增量加密传输')
        : t(
            'data_sync.scope_item_media_desc',
            '日记中插入的图片、语音、视频及头像附件（聊天背景图仅保留在本地）'
          )
    },
    {
      key: 'settings',
      icon: <SlidersHorizontal size={14} />,
      title: t('official_cloud.scope_item_settings_title', '工作区配置'),
      codeBadge: '.baishou/settings/',
      desc: isOfficial ? (
        t(
          'official_cloud.scope_item_settings_desc',
          '模型服务与工作区偏好配置，上传前全程端到端加密保护'
        )
      ) : (
        <>
          {t('data_sync.scope_item_settings_desc_prefix', '根级 ')}
          <code className={scopeStyles.codePill}>.baishou/settings/</code>
          {t('data_sync.scope_item_settings_desc_mid', ' 与 ')}
          <code className={scopeStyles.codePill}>.agents/skills/</code>
          {t(
            'data_sync.scope_item_settings_desc_suffix',
            '（含模型服务配置）；本地 SQLite 索引、云同步凭据与本机临时缓存不上传'
          )}
        </>
      )
    },
    {
      key: 'registry',
      icon: <FolderKanban size={14} />,
      title: t('official_cloud.scope_item_registry_title', '工作区注册表'),
      codeBadge: 'vault_registry.json',
      desc: t('official_cloud.scope_item_registry_desc', '记录多工作区的名称、排序与目录映射关系'),
      wide: true
    }
  ]

  return (
    <div className={scopeStyles.scopeCard}>
      <button
        type="button"
        className={scopeStyles.scopeTriggerBar}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={scopeStyles.scopeTriggerLeft}>
          <ChevronRight
            size={15}
            className={`${scopeStyles.scopeChevron}${open ? ` ${scopeStyles.scopeChevronOpen}` : ''}`}
          />
          <span>
            {isOfficial
              ? t('official_cloud.sync_scope_toggle', '查看纳入云同步的数据范围')
              : t('data_sync.sync_scope_toggle', '查看纳入增量同步的数据范围')}
          </span>
        </span>
        <span className={scopeStyles.scopeBadge}>
          {isOfficial
            ? t('official_cloud.scope_panel_badge', '双向增量 · 端到端加密')
            : t('data_sync.scope_panel_badge', '多工作区增量双向同步')}
        </span>
      </button>

      <div
        className={`${scopeStyles.scopeDrawer}${open ? ` ${scopeStyles.scopeDrawerOpen}` : ''}`}
        aria-hidden={!open}
      >
        <div className={scopeStyles.scopeDrawerInner}>
          <div className={scopeStyles.scopePanelBody}>
            <div className={scopeStyles.scopeItemsGrid}>
              {items.map((item) => (
                <div
                  key={item.key}
                  className={`${scopeStyles.scopeItemCard}${
                    item.wide ? ` ${scopeStyles.scopeItemCardWide}` : ''
                  }`}
                >
                  <span className={scopeStyles.scopeIconWrap}>{item.icon}</span>
                  <div className={scopeStyles.scopeItemContent}>
                    <div className={scopeStyles.scopeItemTitleRow}>
                      <span className={scopeStyles.scopeItemTitle}>{item.title}</span>
                      {item.codeBadge && (
                        <code className={scopeStyles.codePill}>{item.codeBadge}</code>
                      )}
                    </div>
                    <div className={scopeStyles.scopeItemDesc}>{item.desc}</div>
                  </div>
                </div>
              ))}
            </div>

            <div className={scopeStyles.scopeFooterNote}>
              <ShieldCheck size={14} className={scopeStyles.scopeFooterIcon} />
              <span>
                {isOfficial
                  ? t(
                      'official_cloud.scope_panel_footer',
                      '采用零知识端到端独立加密与文件级双向增量合并，每份记忆密文均独立物理存储，未改动的日记与附件不消耗流量；配合内置插图智能压缩，数 GB 即可容纳数年图文记忆（大体积原档亦可免费使用自建 S3 / WebDAV 同步）。'
                    )
                  : t(
                      'data_sync.incremental_sync_scope_notice',
                      '文件粒度双向增量传输：仅传输产生变动的文件，未修改的文件不产生流量；支持离线编写后，手动同步时按三向合并安全合流。'
                    )}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
