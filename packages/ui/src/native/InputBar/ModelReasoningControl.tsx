import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
  type LayoutRectangle
} from 'react-native'
import { useTranslation } from 'react-i18next'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Check, ChevronUp, Settings, Sparkles } from 'lucide-react-native'
import {
  formatReasoningEffortLabel,
  listSessionReasoningEffortSettings,
  type ReasoningEffortSetting
} from '@baishou/shared'
import { useNativeTheme } from '../theme'
import { ProviderBrandIcon } from '../ProviderBrandIcon'
import { ModelVisionBadge } from '../../shared/ModelVisionBadge'
import { computeModelReasoningPanelLayout } from './model-reasoning-panel-layout.util'
import { modelReasoningControlStyles as styles } from './model-reasoning-control.styles'
import { sharedTokens } from '../../theme/tokens'

export interface ModelReasoningProvider {
  id: string
  name: string
  type?: string
  models?: string[]
  enabledModels?: string[]
}

export interface ModelReasoningControlProps {
  currentProviderId?: string | null
  currentModelId?: string | null
  currentProviderType?: string | null
  displayModelName?: string | null
  providers?: ModelReasoningProvider[]
  onSelectModel?: (providerId: string, modelId: string) => void
  onManageProviders?: () => void
  reasoningEffort?: {
    value: ReasoningEffortSetting
    options: ReasoningEffortSetting[]
    onChange: (value: ReasoningEffortSetting) => void
  }
  hasChatBackground?: boolean
  fullWidth?: boolean
  grouped?: boolean
}

export function ModelReasoningControl({
  currentProviderId,
  currentModelId,
  currentProviderType,
  displayModelName,
  providers = [],
  onSelectModel,
  onManageProviders,
  reasoningEffort,
  hasChatBackground = false,
  fullWidth = false,
  grouped = false
}: ModelReasoningControlProps) {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const insets = useSafeAreaInsets()
  const { width: windowWidth, height: windowHeight } = useWindowDimensions()
  const triggerRef = useRef<View>(null)
  const [anchor, setAnchor] = useState<LayoutRectangle | null>(null)
  const [host, setHost] = useState<LayoutRectangle>({
    x: 0,
    y: 0,
    width: windowWidth,
    height: windowHeight
  })

  const measureTrigger = useCallback((onMeasured?: (rect: LayoutRectangle) => void) => {
    triggerRef.current?.measureInWindow((x, y, width, height) => {
      onMeasured?.({ x, y, width, height })
    })
  }, [])

  const open = () => measureTrigger((rect) => setAnchor(rect))
  const close = () => setAnchor(null)
  const isOpen = anchor != null

  useEffect(() => {
    if (!isOpen) return undefined
    const followTrigger = () => {
      measureTrigger((rect) => setAnchor((prev) => (prev == null ? prev : rect)))
    }
    followTrigger()
    const events =
      Platform.OS === 'ios'
        ? (['keyboardWillChangeFrame', 'keyboardWillHide', 'keyboardDidHide'] as const)
        : (['keyboardDidShow', 'keyboardDidHide'] as const)
    const subs = events.map((event) => Keyboard.addListener(event, followTrigger))
    const settleTimer = setTimeout(followTrigger, 280)
    return () => {
      subs.forEach((sub) => sub.remove())
      clearTimeout(settleTimer)
    }
  }, [isOpen, measureTrigger])

  const effortOptions = reasoningEffort?.options || []
  const hasEffortOptions = effortOptions.length > 0
  const effectiveEffortValue: ReasoningEffortSetting =
    reasoningEffort?.value && effortOptions.includes(reasoningEffort.value)
      ? reasoningEffort.value
      : 'auto'
  const modelText = displayModelName || currentModelId || t('agent.no_model_selected')
  const effortLabel = hasEffortOptions ? formatReasoningEffortLabel(effectiveEffortValue) : ''
  const effortSuffix = effortLabel ? ` · ${effortLabel}` : ''

  const panelLayout = computeModelReasoningPanelLayout({
    trigger: anchor ?? { x: 0, y: windowHeight, width: 0, height: 0 },
    host,
    triggerYOffset: Platform.OS === 'android' ? insets.top : 0
  })

  return (
    <>
      <View ref={triggerRef} collapsable={false} style={fullWidth ? styles.fullWidthHost : null}>
        <TouchableOpacity
          onPress={open}
          activeOpacity={0.75}
          hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
          accessibilityRole="button"
          accessibilityLabel={`${modelText}${effortSuffix}`}
          style={
            fullWidth
              ? grouped
                ? styles.triggerGrouped
                : [
                    styles.triggerFullWidth,
                    {
                      backgroundColor: colors.bgSurface,
                      borderColor: colors.borderSubtle
                    }
                  ]
              : [
                  styles.trigger,
                  {
                    backgroundColor: 'transparent',
                    borderColor: 'transparent',
                    borderWidth: 0,
                    paddingHorizontal: sharedTokens.spacing.xs,
                    maxWidth: Math.min(220, windowWidth - 140)
                  }
                ]
          }
        >
          <View style={styles.triggerLead}>
            {currentProviderId ? (
              <ProviderBrandIcon
                providerId={currentProviderId}
                providerType={currentProviderType || undefined}
                size={fullWidth ? 15 : 14}
              />
            ) : (
              <Sparkles size={fullWidth ? 14 : 13} color={colors.primary} strokeWidth={2} />
            )}
            <Text
              style={[
                styles.triggerText,
                {
                  color: fullWidth ? colors.textPrimary : colors.textSecondary,
                  fontWeight: fullWidth ? '600' : '500'
                }
              ]}
              numberOfLines={1}
            >
              {modelText}
              {!fullWidth && effortSuffix ? (
                <Text style={[styles.triggerEffortText, { color: colors.textTertiary }]}>
                  {effortSuffix}
                </Text>
              ) : null}
            </Text>
          </View>
          <View style={styles.triggerTrail}>
            {fullWidth && effortLabel ? (
              <View
                style={[
                  styles.effortPill,
                  {
                    backgroundColor: `rgba(${colors.primaryRgb}, ${isDark ? 0.2 : 0.1})`
                  }
                ]}
              >
                <Text style={[styles.effortPillText, { color: colors.primary }]} numberOfLines={1}>
                  {effortLabel}
                </Text>
              </View>
            ) : null}
            <ChevronUp size={fullWidth ? 14 : 12} color={colors.textTertiary} strokeWidth={2} />
          </View>
        </TouchableOpacity>
      </View>

      {isOpen ? (
        <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
          <View
            collapsable={false}
            style={styles.backdrop}
            onLayout={(event) => {
              const { width, height } = event.nativeEvent.layout
              if (width > 0 && height > 0) setHost({ x: 0, y: 0, width, height })
            }}
          >
            <Pressable style={StyleSheet.absoluteFill} onPress={close} />
            <View
              style={[
                styles.panel,
                {
                  bottom: panelLayout.bottom,
                  right: panelLayout.right,
                  width: panelLayout.width,
                  maxHeight: panelLayout.maxHeight,
                  backgroundColor: colors.bgSurface,
                  borderColor: hasChatBackground ? colors.borderControl : colors.borderMuted
                }
              ]}
            >
              {hasEffortOptions ? (
                <View style={styles.sectionWrap}>
                  <Text style={[styles.sectionTitle, { color: colors.textTertiary }]}>
                    {t('agent.reasoning.effort_section')}
                  </Text>
                  <View style={styles.effortRow}>
                    {effortOptions.map((opt) => {
                      const isSelected = opt === effectiveEffortValue
                      return (
                        <TouchableOpacity
                          key={opt}
                          activeOpacity={0.7}
                          onPress={() => {
                            reasoningEffort?.onChange(opt)
                            close()
                          }}
                          style={[
                            styles.effortChip,
                            isSelected
                              ? { backgroundColor: colors.primary, borderColor: colors.primary }
                              : {
                                  backgroundColor: colors.bgSurfaceHigh,
                                  borderColor: colors.borderSubtle
                                }
                          ]}
                        >
                          <Text
                            style={[
                              styles.effortChipLabel,
                              {
                                color: isSelected ? colors.textOnPrimary : colors.textSecondary,
                                fontWeight: isSelected ? '600' : '400'
                              }
                            ]}
                            numberOfLines={1}
                          >
                            {formatReasoningEffortLabel(opt)}
                          </Text>
                        </TouchableOpacity>
                      )
                    })}
                  </View>
                  <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />
                </View>
              ) : null}

              <View style={styles.sectionWrap}>
                <Text style={[styles.sectionTitle, { color: colors.textTertiary }]}>
                  {t('agent.assistant.select_model_title', '选择模型')}
                </Text>
              </View>

              <ScrollView
                style={styles.modelListScroll}
                contentContainerStyle={styles.modelListContent}
                showsVerticalScrollIndicator={false}
                nestedScrollEnabled
              >
                {providers.length === 0 ? (
                  <View style={styles.emptyWrap}>
                    <Text style={[styles.emptyText, { color: colors.textTertiary }]}>
                      {t('settings.no_available_models')}
                    </Text>
                  </View>
                ) : (
                  providers.map((provider) => {
                    const models =
                      provider.enabledModels && provider.enabledModels.length > 0
                        ? provider.enabledModels
                        : provider.models || []
                    if (models.length === 0) return null
                    return (
                      <View key={provider.id} style={styles.providerGroup}>
                        <View style={styles.providerHeader}>
                          <ProviderBrandIcon
                            providerId={provider.id}
                            providerType={provider.type}
                            size={13}
                          />
                          <Text
                            style={[styles.providerName, { color: colors.textTertiary }]}
                            numberOfLines={1}
                          >
                            {provider.name || provider.id}
                          </Text>
                        </View>
                        {models.map((modelId) => {
                          const isSelected =
                            provider.id === currentProviderId && modelId === currentModelId
                          return (
                            <TouchableOpacity
                              key={modelId}
                              activeOpacity={0.7}
                              onPress={() => {
                                onSelectModel?.(provider.id, modelId)
                                const nextEffortOptions = reasoningEffort
                                  ? listSessionReasoningEffortSettings(
                                      modelId,
                                      provider.type || provider.id || undefined
                                    )
                                  : []
                                if (nextEffortOptions.length === 0) {
                                  close()
                                }
                              }}
                              style={[
                                styles.modelRow,
                                isSelected ? { backgroundColor: colors.bgSurfaceHigh } : null
                              ]}
                            >
                              <View style={styles.modelInfo}>
                                <Text
                                  style={[
                                    styles.modelName,
                                    {
                                      color: isSelected ? colors.primary : colors.textPrimary,
                                      fontWeight: isSelected ? '600' : '400'
                                    }
                                  ]}
                                  numberOfLines={3}
                                >
                                  {modelId}
                                </Text>
                                <ModelVisionBadge
                                  modelId={modelId}
                                  providerKey={provider.id}
                                  size={13}
                                />
                              </View>
                              {isSelected ? (
                                <Check size={14} color={colors.primary} strokeWidth={2.2} />
                              ) : null}
                            </TouchableOpacity>
                          )
                        })}
                      </View>
                    )
                  })
                )}
              </ScrollView>

              {onManageProviders ? (
                <View>
                  <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />
                  <TouchableOpacity
                    style={styles.manageBtn}
                    activeOpacity={0.7}
                    onPress={() => {
                      close()
                      onManageProviders()
                    }}
                  >
                    <Settings size={13} color={colors.textSecondary} />
                    <Text style={[styles.manageBtnText, { color: colors.textSecondary }]}>
                      {t('settings.manage_providers')}
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  )
}
