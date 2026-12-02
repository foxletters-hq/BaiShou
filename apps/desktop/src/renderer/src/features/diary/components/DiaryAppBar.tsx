import React from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import {
  ChevronLeft,
  ChevronRight,
  Filter,
  Heart,
  LayoutGrid,
  List,
  PenLine,
  Plus,
  Search,
  X
} from 'lucide-react'
import {
  WEATHER_IDS,
  getWeatherEmoji,
  weatherI18nKey,
  MOOD_IDS,
  getMoodEmoji,
  getMoodLabelFallback,
  moodI18nKey,
  type WeatherId,
  type MoodId
} from '@baishou/shared'
import { Input, SegmentedControl, YearMonthPicker, type SegmentedControlOption } from '@baishou/ui'
import { motion, AnimatePresence } from 'framer-motion'
import { isSameYearMonth, shiftYearMonth, type DiaryViewMode } from '../utils/diary-card-meta.util'

export interface DiaryAppBarProps {
  searchQuery: string
  onSearchChange: (q: string) => void
  selectedMonth: Date | null
  onMonthChange: (m: Date | null) => void
  filterWeathers: string[]
  onFilterWeathersChange: (weathers: string[]) => void
  filterMoods: string[]
  onFilterMoodsChange: (moods: string[]) => void
  filterFavorite: boolean
  onFilterFavoriteChange: (v: boolean) => void
  totalCount: number
  isCountExact?: boolean
  loading?: boolean
  viewMode: DiaryViewMode
  onViewModeChange: (mode: DiaryViewMode) => void
  hasTodayEntry: boolean
  /** 开启后，点击主新建按钮始终进入空白专注片段书写 */
  focusFragmentMode?: boolean
  onEditToday: () => void
  onAddNew: () => void
}

/** 日记页面顶部工具栏：快捷翻月、篇数统计、筛选、搜索、双视图切换与智能写日记按钮 */
export const DiaryAppBar: React.FC<DiaryAppBarProps> = ({
  searchQuery,
  onSearchChange,
  selectedMonth,
  onMonthChange,
  filterWeathers,
  onFilterWeathersChange,
  filterMoods,
  onFilterMoodsChange,
  filterFavorite,
  onFilterFavoriteChange,
  totalCount,
  isCountExact = true,
  loading = false,
  viewMode,
  onViewModeChange,
  hasTodayEntry,
  focusFragmentMode = false,
  onEditToday,
  onAddNew
}) => {
  const { t } = useTranslation()
  const location = useLocation()
  const [isFilterOpen, setIsFilterOpen] = React.useState(false)
  const filterRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    setIsFilterOpen(false)
  }, [location.pathname])

  const hasActiveFilters = filterWeathers.length > 0 || filterMoods.length > 0 || filterFavorite
  const isSearching = searchQuery.trim().length > 0
  const isViewingThisMonth = isSameYearMonth(selectedMonth)

  const weatherLabelFallback: Record<WeatherId, string> = {
    sunny: t('auto.apps.desktop.src.renderer.src.features.diary.components.DiaryAppBar.L63', '晴'),
    cloudy: t(
      'auto.apps.desktop.src.renderer.src.features.diary.components.DiaryAppBar.L64',
      '多云'
    ),
    overcast: t(
      'auto.apps.desktop.src.renderer.src.features.diary.components.DiaryAppBar.L65',
      '阴'
    ),
    light_rain: t(
      'auto.apps.desktop.src.renderer.src.features.diary.components.DiaryAppBar.L66',
      '小雨'
    ),
    heavy_rain: t(
      'auto.apps.desktop.src.renderer.src.features.diary.components.DiaryAppBar.L67',
      '大雨'
    ),
    snow: t('auto.apps.desktop.src.renderer.src.features.diary.components.DiaryAppBar.L68', '雪'),
    fog: t('auto.apps.desktop.src.renderer.src.features.diary.components.DiaryAppBar.L69', '雾'),
    windy: t('auto.apps.desktop.src.renderer.src.features.diary.components.DiaryAppBar.L70', '风')
  }

  const getWeatherLabel = (id: WeatherId) =>
    t(`diary.weather.${weatherI18nKey(id)}`, weatherLabelFallback[id])

  const getMoodLabel = (id: MoodId) => t(`diary.mood.${moodI18nKey(id)}`, getMoodLabelFallback(id))

  const clearFilters = () => {
    onFilterWeathersChange([])
    onFilterMoodsChange([])
    onFilterFavoriteChange(false)
  }

  const handleJumpThisMonth = () => {
    const now = new Date()
    onMonthChange(new Date(now.getFullYear(), now.getMonth(), 1))
  }

  const numericCount = isCountExact ? totalCount : Math.max(0, totalCount - 1)
  const rawCountBadgeText = isSearching
    ? t('diary.search_entry_count', '找到 {{count}} 篇', { count: numericCount })
    : selectedMonth
      ? t('diary.month_entry_count', '本月 {{count}} 篇', { count: numericCount })
      : t('diary.total_entry_count', '共 {{count}} 篇', { count: numericCount })
  const countBadgeText = isCountExact
    ? rawCountBadgeText
    : rawCountBadgeText.replace(String(numericCount), `${numericCount}+`)

  const viewOptions = React.useMemo<ReadonlyArray<SegmentedControlOption<DiaryViewMode>>>(
    () => [
      {
        value: 'grid',
        title: t('diary.view_grid', '网格'),
        ariaLabel: t('diary.view_grid', '网格'),
        label: (
          <span className="diary-view-seg-label">
            <LayoutGrid size={14} />
            <span className="diary-view-seg-text">{t('diary.view_grid', '网格')}</span>
          </span>
        )
      },
      {
        value: 'list',
        title: t('diary.view_list', '列表'),
        ariaLabel: t('diary.view_list', '列表'),
        label: (
          <span className="diary-view-seg-label">
            <List size={14} />
            <span className="diary-view-seg-text">{t('diary.view_list', '列表')}</span>
          </span>
        )
      }
    ],
    [t]
  )

  return (
    <div className="diary-appbar">
      <div className="diary-appbar-left">
        {/* 快捷翻月按钮 + 年月选择器 + 回到本月 */}
        <div className="diary-month-nav">
          <button
            type="button"
            className="diary-month-step-btn"
            onClick={() => onMonthChange(shiftYearMonth(selectedMonth, -1))}
            title={t('diary.prev_month', '上个月')}
            aria-label={t('diary.prev_month', '上个月')}
          >
            <ChevronLeft size={16} />
          </button>

          <YearMonthPicker
            selectedMonth={selectedMonth}
            onChange={onMonthChange}
            titlePlaceholder={t('diary.all_diaries', '全部日记')}
          />

          <button
            type="button"
            className="diary-month-step-btn"
            onClick={() => onMonthChange(shiftYearMonth(selectedMonth, 1))}
            title={t('diary.next_month', '下个月')}
            aria-label={t('diary.next_month', '下个月')}
          >
            <ChevronRight size={16} />
          </button>

          {!isViewingThisMonth && !isSearching ? (
            <button type="button" className="diary-this-month-btn" onClick={handleJumpThisMonth}>
              {t('diary.back_to_this_month', '回到本月')}
            </button>
          ) : null}
        </div>

        {/* 筛选按钮 */}
        <div className="diary-filter-wrapper" ref={filterRef}>
          <button
            type="button"
            className={`diary-filter-btn ${hasActiveFilters ? 'active' : ''}`}
            onClick={() => setIsFilterOpen(!isFilterOpen)}
            title={t('diary.filter', '筛选')}
            aria-label={t('diary.filter', '筛选')}
          >
            <Filter size={15} />
            {hasActiveFilters && <span className="diary-filter-badge" />}
          </button>

          <AnimatePresence>
            {isFilterOpen && (
              <motion.div
                className="diary-filter-overlay"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
                onClick={() => setIsFilterOpen(false)}
              />
            )}
          </AnimatePresence>

          <AnimatePresence>
            {isFilterOpen && (
              <motion.div
                className="diary-filter-panel"
                initial={{ opacity: 0, y: -8, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.96 }}
                transition={{ duration: 0.15 }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="diary-filter-header">
                  <span className="diary-filter-title">{t('diary.filter', '筛选')}</span>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      className="diary-filter-clear"
                      onClick={(e) => {
                        e.stopPropagation()
                        clearFilters()
                      }}
                    >
                      <X size={13} />
                      {t('diary.clear_filter', '清除')}
                    </button>
                  )}
                </div>

                <div className="diary-filter-section">
                  <button
                    type="button"
                    className={`diary-filter-option diary-filter-favorite-option ${filterFavorite ? 'active' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      onFilterFavoriteChange(!filterFavorite)
                    }}
                  >
                    <Heart
                      size={15}
                      className="diary-filter-favorite-heart"
                      fill={filterFavorite ? 'currentColor' : 'none'}
                    />
                    <span>{t('diary.filter_favorite', '收藏')}</span>
                  </button>
                </div>

                <div className="diary-filter-section">
                  <div className="diary-filter-section-label">
                    {t('diary.filter_weather', '天气')}
                  </div>
                  <div className="diary-filter-weather-grid">
                    {WEATHER_IDS.map((weather) => (
                      <button
                        type="button"
                        key={weather}
                        className={`diary-filter-weather-btn ${filterWeathers.includes(weather) ? 'active' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          onFilterWeathersChange(
                            filterWeathers.includes(weather)
                              ? filterWeathers.filter((w) => w !== weather)
                              : [...filterWeathers, weather]
                          )
                        }}
                        title={getWeatherLabel(weather)}
                        aria-label={getWeatherLabel(weather)}
                      >
                        <span className="diary-filter-weather-emoji">
                          {getWeatherEmoji(weather)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="diary-filter-section">
                  <div className="diary-filter-section-label">{t('diary.filter_mood', '心情')}</div>
                  <div className="diary-filter-weather-grid">
                    {MOOD_IDS.map((mood) => (
                      <button
                        type="button"
                        key={mood}
                        className={`diary-filter-weather-btn ${filterMoods.includes(mood) ? 'active' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          onFilterMoodsChange(
                            filterMoods.includes(mood)
                              ? filterMoods.filter((m) => m !== mood)
                              : [...filterMoods, mood]
                          )
                        }}
                        title={getMoodLabel(mood)}
                        aria-label={getMoodLabel(mood)}
                      >
                        <span className="diary-filter-weather-emoji">{getMoodEmoji(mood)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* 篇数统计轻量徽章 */}
        {!(loading && totalCount === 0) ? (
          <span
            className={`diary-entry-count-badge${isSearching || hasActiveFilters ? ' diary-entry-count-badge--filtered' : ''}`}
          >
            {countBadgeText}
          </span>
        ) : null}
      </div>

      <div className="diary-appbar-right">
        {/* 搜索框 + 一键清空 */}
        <div className="diary-search-wrapper">
          <Search size={15} className="diary-search-icon" />
          <Input
            fieldSize="small"
            type="text"
            inputClassName="diary-search-input"
            placeholder={t('common.search_hint', '搜索记忆...')}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && searchQuery) {
                e.preventDefault()
                onSearchChange('')
              }
            }}
          />
          {searchQuery.length > 0 ? (
            <button
              type="button"
              className="diary-search-clear-btn"
              onClick={() => onSearchChange('')}
              title={t('diary.clear_search', '清空搜索')}
              aria-label={t('diary.clear_search', '清空搜索')}
            >
              <X size={14} />
            </button>
          ) : null}
        </div>

        {/* 卡片网格 / 紧凑列表 双视图切换 */}
        <div className="diary-view-seg-wrap">
          <SegmentedControl<DiaryViewMode>
            value={viewMode}
            options={viewOptions}
            onChange={onViewModeChange}
            aria-label={t('diary.view_mode_label', '视图模式')}
          />
        </div>

        {/* 智能主操作按钮：专注片段模式始终新建空白片段；关闭时今日已有日记显示「续写今天」，否则显示「写日记」 */}
        <button
          type="button"
          className={`diary-add-btn${!focusFragmentMode && hasTodayEntry ? ' diary-add-btn--continue' : ''}`}
          onClick={focusFragmentMode ? onAddNew : hasTodayEntry ? onEditToday : onAddNew}
          title={
            !focusFragmentMode && hasTodayEntry
              ? t('settings.edit_today_tooltip', '编辑今日记录')
              : t('settings.write_today_tooltip', '记录今天')
          }
        >
          {!focusFragmentMode && hasTodayEntry ? <PenLine size={15} /> : <Plus size={16} />}
          <span>
            {!focusFragmentMode && hasTodayEntry
              ? t('diary.continue_today', '续写今天')
              : t('settings.write_diary_button', '写日记')}
          </span>
        </button>
      </div>
    </div>
  )
}
