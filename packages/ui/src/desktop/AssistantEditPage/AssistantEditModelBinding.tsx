import React from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, Sparkles } from 'lucide-react'
import { getProviderIcon } from '../../utils/provider-icons'
import { useTheme } from '../../hooks'
import { Button } from '../Button/Button'
import { sharedTokens } from '../../theme/tokens'
import styles from './AssistantEditPage.module.css'

interface AssistantEditModelBindingProps {
  providerId?: string
  providerName?: string
  providerType?: string
  modelId?: string
  onOpenPicker: () => void
  onClearBinding: () => void
}

export const AssistantEditModelBinding: React.FC<AssistantEditModelBindingProps> = ({
  providerId,
  providerName,
  providerType,
  modelId,
  onOpenPicker,
  onClearBinding
}) => {
  const { t } = useTranslation()
  const { isDark } = useTheme()
  const providerIconSrc = providerId
    ? getProviderIcon(providerId, isDark) ||
      (providerType ? getProviderIcon(providerType, isDark) : undefined)
    : undefined

  const globalModelLabel = t('agent.assistant.use_global_model', '使用全局模型')
  const displayProvider = providerName?.trim() || providerId?.trim() || ''
  const boundLabel = providerId
    ? modelId
      ? `${displayProvider} · ${modelId}`
      : displayProvider
    : ''
  const buttonLabel = boundLabel || globalModelLabel

  return (
    <div className={styles.modelBindingRow}>
      <div className={styles.modelBindingMeta}>
        <label className={styles.fieldLabel} style={{ marginBottom: sharedTokens.spacing.xs }}>
          {t('agent.assistant.bind_model_label', '绑定模型')}
        </label>
        <p className={styles.descText} style={{ margin: 0 }}>
          {t(
            'agent.assistant.bind_model_desc',
            '绑定后，和伙伴创建对话时，会默认优先使用选择的模型'
          )}
        </p>
      </div>

      <div className={styles.modelBindingActions}>
        {providerId ? (
          <Button type="button" variant="outlined" size="small" onClick={onClearBinding}>
            {t('common.restore_default', '恢复默认')}
          </Button>
        ) : null}
        <button
          type="button"
          className={styles.modelSelectBtn}
          onClick={onOpenPicker}
          title={buttonLabel}
        >
          <span className={styles.modelIcon} aria-hidden>
            {providerIconSrc ? (
              <img src={providerIconSrc} alt="" className={styles.modelIconImg} />
            ) : (
              <Sparkles size={16} />
            )}
          </span>
          <span className={styles.modelSelectLabel}>{buttonLabel}</span>
          <ChevronRight size={15} className={styles.modelSelectChevron} aria-hidden />
        </button>
      </div>
    </div>
  )
}
