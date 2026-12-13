import React from 'react'
import { View, Text, TouchableOpacity } from 'react-native'
import { useTranslation } from 'react-i18next'
import {
  AGENT_GATE_PROFILE_DEFAULT_RULES,
  AgentGateEffect,
  AgentGateProfileId,
  type AgentGatePermissionRule
} from '@baishou/shared'
import { Input, useNativeTheme } from '@baishou/ui/native'
import { SettingsGroupCard } from './SettingsGroupCard'
import { agentGateSettingsStyles as styles } from './agent-gate-settings.styles'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

function ProfileRulesReadonly({
  title,
  rules,
  colors
}: {
  title: string
  rules: AgentGatePermissionRule[]
  colors: { textPrimary: string; textSecondary: string }
}) {
  return (
    <View style={styles.profileBlock}>
      <Text style={[styles.profileTitle, { color: colors.textPrimary }]}>{title}</Text>
      {rules.map((rule) => (
        <Text
          key={`${rule.action}-${rule.effect}-${rule.pattern ?? ''}`}
          style={[styles.profileRule, { color: colors.textSecondary }]}
        >
          {rule.action}
          {rule.pattern ? ` (${rule.pattern})` : ''} → {rule.effect}
        </Text>
      ))}
    </View>
  )
}

export function AgentGateProfileCard(props: {
  permissionRules: AgentGatePermissionRule[]
  ruleAction: string
  rulePattern: string
  ruleEffect: AgentGateEffect
  onRuleAction: (v: string) => void
  onRulePattern: (v: string) => void
  onRuleEffect: (v: AgentGateEffect) => void
  onAddRule: () => void
  onRemoveRule: (index: number) => void
}) {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const {
    permissionRules,
    ruleAction,
    rulePattern,
    ruleEffect,
    onRuleAction,
    onRulePattern,
    onRuleEffect,
    onAddRule,
    onRemoveRule
  } = props

  return (
    <SettingsGroupCard>
      <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
        {t('agent.gate.profile_title', '场景默认松紧')}
      </Text>
      <Text style={[styles.desc, { color: colors.textSecondary }]}>
        {t('agent.gate.profile_hint', '伙伴会话使用默认规则；下方可叠加你的自定义规则。')}
      </Text>
      <ProfileRulesReadonly
        title={t('agent.gate.profile_companion', '伙伴会话')}
        rules={[...AGENT_GATE_PROFILE_DEFAULT_RULES[AgentGateProfileId.Companion]]}
        colors={colors}
      />

      <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />
      <Text
        style={[styles.label, { color: colors.textPrimary, marginBottom: sharedTokens.spacing.sm }]}
      >
        {t('agent.gate.user_rules', '我的额外规则')}
      </Text>
      {permissionRules.length === 0 ? (
        <Text style={[styles.empty, { color: colors.textSecondary }]}>
          {t('agent.gate.user_rules_empty', '暂无')}
        </Text>
      ) : (
        permissionRules.map((rule, index) => (
          <View
            key={`${rule.action}-${index}`}
            style={[styles.listRow, { borderBottomColor: colors.borderSubtle }]}
          >
            <Text style={[styles.listPrimary, { color: colors.textPrimary, flex: 1 }]}>
              {rule.action}
              {rule.pattern ? ` · ${rule.pattern}` : ''} → {rule.effect}
            </Text>
            <TouchableOpacity
              onPress={() => onRemoveRule(index)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={[styles.removeText, { color: colors.error }]}>
                {t('common.remove', '移除')}
              </Text>
            </TouchableOpacity>
          </View>
        ))
      )}
      <Input
        value={ruleAction}
        onChangeText={onRuleAction}
        placeholder="action"
        autoCapitalize="none"
        autoCorrect={false}
        containerStyle={{ marginTop: sharedTokens.spacing.sm }}
      />
      <Input
        value={rulePattern}
        onChangeText={onRulePattern}
        placeholder={t('agent.gate.rule_pattern_optional', '可选 pattern')}
        autoCapitalize="none"
        autoCorrect={false}
        containerStyle={{ marginTop: sharedTokens.spacing.sm }}
      />
      <View style={styles.effectRow}>
        {([AgentGateEffect.Allow, AgentGateEffect.Ask, AgentGateEffect.Deny] as const).map(
          (effect) => {
            const active = ruleEffect === effect
            return (
              <TouchableOpacity
                key={effect}
                style={[
                  styles.effectChip,
                  {
                    borderColor: active ? colors.primary : colors.borderMuted,
                    backgroundColor: active ? colors.primaryLight : 'transparent'
                  }
                ]}
                onPress={() => onRuleEffect(effect)}
              >
                <Text
                  style={{
                    color: active ? colors.primary : colors.textSecondary,
                    fontWeight: active ? '600' : '400',
                    fontSize: mobileTypography.secondary.fontSize
                  }}
                >
                  {effect}
                </Text>
              </TouchableOpacity>
            )
          }
        )}
        <TouchableOpacity onPress={onAddRule} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Text style={[styles.addText, { color: colors.primary }]}>{t('common.add', '添加')}</Text>
        </TouchableOpacity>
      </View>
    </SettingsGroupCard>
  )
}
