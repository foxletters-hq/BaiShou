import { useTranslation } from 'react-i18next'
import React from 'react'
import { Archive, BookOpen, Sparkles } from 'lucide-react'
import './DashboardHeroBanner.css'

export interface DashboardHeroBannerProps {
  /** 日记总篇数（可选，传入后在页头右侧展示轻量统计） */
  diaryCount?: number
  /** 已归档周期总结总数（可选，传入后在页头右侧展示轻量统计） */
  summaryCount?: number
  /** 点击归档统计胶囊时的快捷跳转回调（如切到归档画廊） */
  onOpenGallery?: () => void
  /** 右侧自定义扩展操作区 */
  actions?: React.ReactNode
}

/**
 * 桌面端回忆页现代页头：去除旧版应用名前缀与左粗蓝线提示框，
 * 直接融于画布，呈现利落标题、克制副标题与轻量归档概览。
 */
export const DashboardHeroBanner: React.FC<DashboardHeroBannerProps> = ({
  diaryCount,
  summaryCount,
  onOpenGallery,
  actions
}) => {
  const { t } = useTranslation()
  const hasStats = typeof diaryCount === 'number' || typeof summaryCount === 'number'

  return (
    <header className="dashboard-hero-banner">
      <div className="dashboard-hero-lead">
        <span className="dashboard-hero-emblem" aria-hidden>
          <Sparkles size={18} />
        </span>
        <div className="dashboard-hero-copy">
          <div className="dashboard-hero-header">
            <h1 className="dashboard-hero-title">
              {t('summary.collective_memories_title', '回忆')}
            </h1>
            <span className="dashboard-hero-tag">{t('summary.shared_memory', '共同回忆')}</span>
          </div>

          <p className="dashboard-hero-desc">
            {t(
              'summary.algorithm_desc',
              '层层沉淀时光印记，凝练日常细节，构建我们共同的记忆脉络。'
            )}
          </p>
        </div>
      </div>

      {hasStats || actions ? (
        <div className="dashboard-hero-aside">
          {typeof diaryCount === 'number' ? (
            <span className="dashboard-hero-stat">
              <BookOpen size={13} className="dashboard-hero-stat-icon" aria-hidden />
              <span>
                {t('summary.hero_diary_stat', '日记 {{count}}', {
                  count: diaryCount
                })}
              </span>
            </span>
          ) : null}

          {typeof summaryCount === 'number' ? (
            onOpenGallery ? (
              <button
                type="button"
                className="dashboard-hero-stat dashboard-hero-stat--interactive"
                onClick={onOpenGallery}
              >
                <Archive size={13} className="dashboard-hero-stat-icon" aria-hidden />
                <span>
                  {t('summary.hero_archive_stat', '归档 {{count}}', {
                    count: summaryCount
                  })}
                </span>
              </button>
            ) : (
              <span className="dashboard-hero-stat">
                <Archive size={13} className="dashboard-hero-stat-icon" aria-hidden />
                <span>
                  {t('summary.hero_archive_stat', '归档 {{count}}', {
                    count: summaryCount
                  })}
                </span>
              </span>
            )
          ) : null}

          {actions}
        </div>
      ) : null}
    </header>
  )
}
