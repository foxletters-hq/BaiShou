import React from 'react'
import { useTranslation } from 'react-i18next'
import { Eye, EyeOff, Key, Save } from 'lucide-react'
import { HelpTooltip } from '../HelpTooltip'
import { Input } from '../Input/Input'
import styles from './WebSearchSettingsView.module.css'
import stack from '../shared/SettingsStack.module.css'

interface DeepSeekApiKeySectionProps {
  localApiKey: string
  apiKeyVisible: boolean
  onApiKeyChange: (value: string) => void
  onToggleVisibility: () => void
  onSave: () => void
}

export const DeepSeekApiKeySection: React.FC<DeepSeekApiKeySectionProps> = ({
  localApiKey,
  apiKeyVisible,
  onApiKeyChange,
  onToggleVisibility,
  onSave
}) => {
  const { t } = useTranslation()

  const desc = t(
    'agent.tools.param_deepseek_api_key_desc',
    '国内直连高速稳定；留空自动复用已配置的 DeepSeek 供应商密钥，按 DeepSeek 官方接口标准计费。'
  )

  return (
    <div className={stack.stackGroup}>
      <div className={stack.sectionLabelRow}>
        <h3 className={stack.sectionLabel}>
          {t('agent.tools.param_deepseek_api_key', 'DeepSeek Search API Key（选填）')}
        </h3>
        <HelpTooltip size={14} content={desc} />
      </div>
      <div className={stack.cardSection}>
        <div className={styles.apiConfigBody}>
          <p className={styles.apiConfigHint}>{desc}</p>
          <div className={styles.textFieldWrapper}>
            <Key size={20} className={styles.textFieldIcon} />
            <Input
              fieldSize="small"
              type={apiKeyVisible ? 'text' : 'password'}
              placeholder={t(
                'agent.tools.param_deepseek_api_key_placeholder',
                '留空则自动复用 DeepSeek 供应商密钥'
              )}
              className={styles.textFieldInput}
              inputClassName="baishou-form-field--embed"
              value={localApiKey}
              onChange={(e) => onApiKeyChange(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && onSave()}
              trailing={
                <button
                  type="button"
                  className={styles.iconIconButton}
                  onClick={onToggleVisibility}
                >
                  {apiKeyVisible ? <Eye size={20} /> : <EyeOff size={20} />}
                </button>
              }
            />
            <button type="button" className={styles.iconIconButton} onClick={onSave}>
              <Save size={20} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
