import React from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, Sparkles } from 'lucide-react'
import { MAX_DIARY_TITLE_LENGTH } from '@baishou/shared'

export interface DiaryEditorTitleBarProps {
  title: string
  onTitleChange: (title: string) => void
  onGenerateTitle?: () => void
  isGeneratingTitle?: boolean
  hasContent?: boolean
  onEnterKey?: () => void
}

/** 大号无框标题（常规字重）+ 圆形 AI 图标按钮 + 与卡片一致的细线分隔点 */
export const DiaryEditorTitleBar: React.FC<DiaryEditorTitleBarProps> = React.memo(
  function DiaryEditorTitleBar({
    title,
    onTitleChange,
    onGenerateTitle,
    isGeneratingTitle = false,
    hasContent = false,
    onEnterKey
  }) {
    const { t } = useTranslation()
    const aiLabel = isGeneratingTitle
      ? t('diary.ai_summarizing_title', '正在生成标题…')
      : t('diary.ai_summarize_title_tip', '使用全局「默认命名与日记标题模型」总结标题')

    return (
      <div className="de-title-bar">
        <div className="de-title-bar-inner">
          <div className="de-title-row">
            <input
              type="text"
              className="de-title-input"
              value={title}
              maxLength={MAX_DIARY_TITLE_LENGTH}
              onChange={(e) => onTitleChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  e.currentTarget.blur()
                  onEnterKey?.()
                }
              }}
              placeholder={t('diary.title_placeholder', '添加标题…')}
              aria-label={t('diary.title_input_label', '日记标题')}
            />
            {onGenerateTitle ? (
              <button
                type="button"
                className={`de-title-ai-btn${isGeneratingTitle ? ' is-loading' : ''}`}
                onClick={onGenerateTitle}
                disabled={isGeneratingTitle || !hasContent}
                title={aiLabel}
                aria-label={t('diary.ai_summarize_title', 'AI 总结标题')}
                aria-busy={isGeneratingTitle}
              >
                {isGeneratingTitle ? (
                  <Loader2 size={15} className="de-title-ai-spinner" aria-hidden />
                ) : (
                  <Sparkles size={15} aria-hidden />
                )}
              </button>
            ) : null}
          </div>
          <span className="de-title-sep" aria-hidden="true">
            <i />
            <b />
            <i />
          </span>
        </div>
      </div>
    )
  }
)
