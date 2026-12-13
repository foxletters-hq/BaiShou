import React from 'react'
import { useTranslation } from 'react-i18next'
import { SegmentedControl } from '@baishou/ui'

interface SummaryTabBarProps {
  activeTab: 'panel' | 'gallery'
  onTabChange: (tab: 'panel' | 'gallery') => void
}

/** 回忆页顶部导航栏：分段切换控件支持窄宽度自适应安全内边距 */
export const SummaryTabBar: React.FC<SummaryTabBarProps> = ({ activeTab, onTabChange }) => {
  const { t } = useTranslation()

  return (
    <div className="sp-header">
      <div className="sp-header-tabs">
        <SegmentedControl
          value={activeTab}
          options={[
            { value: 'panel', label: t('summary.panel_tab', '大盘概况') },
            { value: 'gallery', label: t('summary.memory_gallery', '归档画廊') }
          ]}
          onChange={onTabChange}
        />
      </div>
    </div>
  )
}
