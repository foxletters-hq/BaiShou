import React, { useMemo, useRef, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { getBaiShouCloudEmailSuggestions } from '@baishou/shared'
import { Input, type useNativeTheme } from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobileEmailFieldProps {
  value: string
  onChangeText: (next: string) => void
  placeholder?: string
  colors: ThemeColors
}

export const OfficialCloudMobileEmailField: React.FC<OfficialCloudMobileEmailFieldProps> = ({
  value,
  onChangeText,
  placeholder,
  colors
}) => {
  const { t } = useTranslation()
  const [active, setActive] = useState(false)
  const [dismissedForValue, setDismissedForValue] = useState<string | null>(null)
  const selectingCandidateRef = useRef(false)
  const blurredWhileSelectingRef = useRef(false)

  const suggestions = useMemo(() => {
    if (!active || dismissedForValue === value) return []
    return getBaiShouCloudEmailSuggestions(value)
  }, [active, dismissedForValue, value])

  const handleSelectCandidate = (candidate: string) => {
    const blurred = blurredWhileSelectingRef.current
    selectingCandidateRef.current = false
    blurredWhileSelectingRef.current = false
    setDismissedForValue(candidate)
    if (blurred) {
      setActive(false)
    }
    onChangeText(candidate)
  }

  return (
    <View style={styles.wrap}>
      <Input
        value={value}
        onChangeText={(next) => {
          blurredWhileSelectingRef.current = false
          setActive(true)
          setDismissedForValue(null)
          onChangeText(next)
        }}
        onFocus={() => {
          blurredWhileSelectingRef.current = false
          setActive(true)
          setDismissedForValue(null)
        }}
        onBlur={() => {
          if (selectingCandidateRef.current) {
            blurredWhileSelectingRef.current = true
            return
          }
          setActive(false)
        }}
        placeholder={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        keyboardType="email-address"
      />

      {suggestions.length > 0 ? (
        <View
          accessibilityLabel={t('official_cloud.email_suffix_list_label', '常用邮箱后缀候选')}
          style={[
            styles.dropdown,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderControl
            }
          ]}
        >
          {suggestions.map((candidate, idx) => {
            const atPos = candidate.lastIndexOf('@')
            const localPart = atPos >= 0 ? candidate.slice(0, atPos) : candidate
            const domainPart = atPos >= 0 ? candidate.slice(atPos) : ''
            return (
              <TouchableOpacity
                key={candidate}
                activeOpacity={0.65}
                style={[
                  styles.optionRow,
                  idx > 0 && {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: colors.borderSubtle
                  }
                ]}
                onPressIn={() => {
                  selectingCandidateRef.current = true
                  blurredWhileSelectingRef.current = false
                }}
                onPressOut={() => {
                  selectingCandidateRef.current = false
                  if (blurredWhileSelectingRef.current) {
                    queueMicrotask(() => {
                      if (!selectingCandidateRef.current && blurredWhileSelectingRef.current) {
                        blurredWhileSelectingRef.current = false
                        setActive(false)
                      }
                    })
                  }
                }}
                onPress={() => handleSelectCandidate(candidate)}
              >
                <View style={styles.optionTextRow}>
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    style={[styles.localText, { color: colors.textSecondary }]}
                  >
                    {localPart}
                  </Text>
                  <Text numberOfLines={1} style={[styles.domainText, { color: colors.primary }]}>
                    {domainPart}
                  </Text>
                </View>
              </TouchableOpacity>
            )
          })}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    gap: sharedTokens.spacing.xs
  },
  dropdown: {
    borderWidth: 1,
    borderRadius: sharedTokens.radius.md,
    overflow: 'hidden'
  },
  optionRow: {
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.sm
  },
  optionTextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0
  },
  localText: {
    flexShrink: 1,
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20
  },
  domainText: {
    flexShrink: 0,
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20,
    fontWeight: '600'
  }
})
