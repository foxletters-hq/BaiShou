import React, { useEffect, useState } from 'react'
import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native'
import { Eye, EyeOff } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { useNativeTheme, Switch, Input, HelpTooltip } from '@baishou/ui/native'
import {
  isDeepSeekOfficialProvider,
  isOpenAiResponsesEnabledForProvider,
  type AIProviderConfig
} from '@baishou/shared'
import { ProviderBrandIcon } from './ProviderBrandIcon'
import { AIProviderModelList } from './AIProviderModelList'
import { useAIProviderConfigForm } from './useAIProviderConfigForm'
import { aiProviderConfigFormStyles as styles } from './ai-provider-config-form.styles'
import type { ProviderListItem } from '../utils/provider-settings'

interface AIProviderConfigFormProps {
  providerId: string
  providerMeta?: ProviderListItem
  savedProviders: AIProviderConfig[]
  onProvidersChange: (next: AIProviderConfig[]) => void
}

export const AIProviderConfigForm: React.FC<AIProviderConfigFormProps> = (props) => {
  const { providerId } = props
  const { t } = useTranslation()
  const { colors, tokens } = useNativeTheme()
  const [showApiKey, setShowApiKey] = useState(false)

  useEffect(() => {
    setShowApiKey(false)
  }, [providerId])

  const {
    activeConfig,
    localApiKey,
    setLocalApiKey,
    localBaseUrl,
    setLocalBaseUrl,
    modelSearchQuery,
    setModelSearchQuery,
    isTesting,
    isFetching,
    normalizeBaseUrlOnBlur,
    handleSaveConfig,
    handleResetConfig,
    handleToggleEnable,
    handleToggleResponsesProtocol,
    handleFetchModels,
    handlePromptAddModel,
    handleDeleteModel,
    handleTestConnection,
    handleDeleteProvider,
    sortedDisplayModels,
    visibleModels,
    hasMoreModels,
    showAllLoadedHint,
    toggleModelEnabled,
    loadMoreModels
  } = useAIProviderConfigForm(props)

  const effectiveType = String(activeConfig.type || providerId || '').toLowerCase()
  const showResponsesProtocolToggle =
    providerId === 'openai' ||
    effectiveType === 'openai' ||
    effectiveType === 'openai-responses' ||
    effectiveType === 'openai-chat'
  const effectiveBaseUrl =
    localBaseUrl.trim() || activeConfig.baseUrl || props.providerMeta?.defaultBase || ''
  const isResponsesProtocolChecked = isOpenAiResponsesEnabledForProvider(
    effectiveType,
    effectiveBaseUrl
  )

  const cardStyle = {
    backgroundColor: colors.bgSurface,
    borderRadius: tokens.radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle
  }

  return (
    <View style={[styles.configCard, cardStyle]}>
      <View style={styles.configHeader}>
        <View style={styles.configTitleRow}>
          <ProviderBrandIcon providerId={providerId} providerType={activeConfig.type} size={24} />
          <Text style={[styles.configTitle, { color: colors.textPrimary }]} numberOfLines={1}>
            {activeConfig.name}
          </Text>
          {isDeepSeekOfficialProvider(providerId) ? (
            <HelpTooltip
              content={t(
                'ai_config.deepseek_peak_pricing_help',
                '本地费用估算根据 DeepSeek 官方规则按调用时段区分计费：\n\n• 高峰时段（按平时 2 倍估算）：工作日 9:00–12:00、14:00–18:00（北京时间）\n• 空闲时段（正常单价）：工作日其余时段、周末及法定节假日\n\n注：仅用于本地成本估算参考，实际扣费以 DeepSeek 控制台账单为准。'
              )}
            />
          ) : null}
        </View>
        <Switch value={activeConfig.isEnabled} onValueChange={handleToggleEnable} />
      </View>

      {activeConfig.isSystem && (
        <Text style={[styles.systemBadge, { color: colors.textSecondary }]}>
          {t('agent.provider.system', '系统内置')}
        </Text>
      )}

      <View style={styles.fieldLabelRow}>
        <Text style={[styles.fieldLabelInline, { color: colors.textSecondary }]}>
          {t('ai_config.base_url', 'API 地址')}
        </Text>
        <HelpTooltip
          content={t(
            'ai_config.test_connection_help',
            '填写 API 地址与密钥后，可先点击「获取模型」拉取列表，再点击「测试连接」验证配置是否可用。'
          )}
        />
      </View>
      <Input
        value={localBaseUrl}
        onChangeText={setLocalBaseUrl}
        onEndEditing={() => {
          const normalized = normalizeBaseUrlOnBlur(localBaseUrl)
          if (normalized !== localBaseUrl) setLocalBaseUrl(normalized)
        }}
        placeholder={
          props.providerMeta?.defaultBase || t('tts.settings.base_url_label', 'API Base URL')
        }
        autoCapitalize="none"
        autoCorrect={false}
      />

      <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
        {t('ai_config.api_key', 'API Key')}
      </Text>
      <Input
        value={localApiKey}
        onChangeText={setLocalApiKey}
        placeholder={t('ai_config.api_key_placeholder', 'API Key')}
        secureTextEntry={!showApiKey}
        autoCapitalize="none"
        autoCorrect={false}
        rightSlot={
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => setShowApiKey((prev) => !prev)}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={styles.visibilityToggle}
            accessibilityLabel={showApiKey ? t('common.hide', '隐藏') : t('common.show', '显示')}
          >
            {showApiKey ? (
              <EyeOff size={20} color={colors.textSecondary} />
            ) : (
              <Eye size={20} color={colors.textSecondary} />
            )}
          </TouchableOpacity>
        }
      />

      {showResponsesProtocolToggle && (
        <View style={styles.protocolToggleRow}>
          <View style={styles.protocolToggleLabelRow}>
            <Text style={[styles.fieldLabelInline, { color: colors.textSecondary }]}>
              {t('provider.openai_responses_toggle', 'Responses 协议 (/v1/responses)')}
            </Text>
            <HelpTooltip
              content={t(
                'provider.openai_responses_toggle_help',
                '官方默认地址自动开启 /v1/responses 新接口；使用第三方中转站时默认关闭（走 /v1/chat/completions），若中转站支持 /v1/responses 可手动开启以同时使用工具调用与推理思考。'
              )}
            />
          </View>
          <Switch
            value={isResponsesProtocolChecked}
            onValueChange={handleToggleResponsesProtocol}
          />
        </View>
      )}

      <View style={styles.actionRow}>
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: colors.bgApp }]}
          onPress={handleFetchModels}
          disabled={isFetching}
        >
          {isFetching ? (
            <ActivityIndicator color={colors.primary} size="small" />
          ) : (
            <Text style={[styles.actionBtnText, { color: colors.textPrimary }]}>
              {t('settings.fetch_models')}
            </Text>
          )}
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: colors.bgApp }]}
          onPress={handlePromptAddModel}
        >
          <Text style={[styles.actionBtnText, { color: colors.textPrimary }]}>
            {t('agent.provider.add_model', '添加模型')}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: colors.primary }]}
          onPress={handleTestConnection}
          disabled={isTesting}
        >
          {isTesting ? (
            <ActivityIndicator color={colors.textOnPrimary} size="small" />
          ) : (
            <Text style={[styles.actionBtnText, { color: colors.textOnPrimary }]}>
              {t('settings.test_connection')}
            </Text>
          )}
        </TouchableOpacity>
      </View>

      <View style={styles.actionRow}>
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: colors.bgApp }]}
          onPress={handleResetConfig}
        >
          <Text style={[styles.actionBtnText, { color: colors.textSecondary }]}>
            {t('settings.reset_default', '恢复默认')}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: colors.bgApp }]}
          onPress={handleSaveConfig}
        >
          <Text style={[styles.actionBtnText, { color: colors.textPrimary }]}>
            {t('common.save')}
          </Text>
        </TouchableOpacity>
      </View>

      <AIProviderModelList
        providerId={providerId}
        models={activeConfig.models || []}
        enabledModels={activeConfig.enabledModels || []}
        modelSearchQuery={modelSearchQuery}
        onModelSearchQueryChange={setModelSearchQuery}
        sortedDisplayModels={sortedDisplayModels}
        visibleModels={visibleModels}
        hasMoreModels={hasMoreModels}
        showAllLoadedHint={showAllLoadedHint}
        onLoadMore={loadMoreModels}
        onToggleModel={toggleModelEnabled}
        onAddModel={handlePromptAddModel}
        onDeleteModel={handleDeleteModel}
      />

      {!activeConfig.isSystem && (
        <TouchableOpacity style={styles.deleteLink} onPress={handleDeleteProvider}>
          <Text style={{ color: colors.error, fontWeight: '600' }}>{t('common.delete')}</Text>
        </TouchableOpacity>
      )}
    </View>
  )
}
