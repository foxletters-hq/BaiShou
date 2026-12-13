import React from 'react'
import { Pressable, Text } from 'react-native'
import { useTranslation } from 'react-i18next'
import { useNativeTheme } from '../theme'
import { mobileTypography, sharedTokens } from '../../theme/tokens'
import { mcpSettingsCardStyles as styles } from './mcp-settings-card.styles'

export interface McpSingleEndpointFallbackProps {
  mcpEndpointUrl: string
  mcpSseEndpointUrl?: string
  onCopyEndpoint: (url?: string) => void
  onCopySseEndpoint?: (url?: string) => void
}

export const McpSingleEndpointFallback: React.FC<McpSingleEndpointFallbackProps> = ({
  mcpEndpointUrl,
  mcpSseEndpointUrl,
  onCopyEndpoint,
  onCopySseEndpoint
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()

  return (
    <>
      <Text style={[styles.label, { color: colors.textSecondary }]}>
        {t('settings.mcp_url_label', '连接地址（推荐）')}
      </Text>
      <Text style={[styles.mono, { color: colors.primary }]} selectable>
        {mcpEndpointUrl}
      </Text>
      <Pressable
        onPress={() => onCopyEndpoint(mcpEndpointUrl)}
        style={({ pressed }) => [
          styles.copyBtn,
          {
            backgroundColor: colors.primaryLight,
            borderColor: colors.primary,
            borderWidth: 1,
            opacity: pressed ? 0.8 : 1
          }
        ]}
      >
        <Text
          style={{
            color: colors.primary,
            fontWeight: '600',
            fontSize: mobileTypography.secondary.fontSize
          }}
        >
          {t('settings.mcp_copy_url_recommended', '复制 MCP（推荐）地址')}
        </Text>
      </Pressable>
      {mcpSseEndpointUrl ? (
        <>
          <Text
            style={[
              styles.label,
              { color: colors.textSecondary, marginTop: sharedTokens.spacing.smPlus }
            ]}
          >
            {t('settings.mcp_sse_label', '连接地址（SSE 兼容）')}
          </Text>
          <Text style={[styles.mono, { color: colors.textSecondary }]} selectable>
            {mcpSseEndpointUrl}
          </Text>
          {onCopySseEndpoint ? (
            <Pressable
              onPress={() => onCopySseEndpoint(mcpSseEndpointUrl)}
              style={({ pressed }) => [
                styles.copyBtn,
                {
                  backgroundColor: colors.bgSurface,
                  borderColor: colors.borderControl,
                  borderWidth: 1,
                  opacity: pressed ? 0.8 : 1
                }
              ]}
            >
              <Text
                style={{
                  color: colors.textSecondary,
                  fontWeight: '600',
                  fontSize: mobileTypography.secondary.fontSize
                }}
              >
                {t('settings.mcp_copy_sse_url', '复制 SSE 地址')}
              </Text>
            </Pressable>
          ) : null}
        </>
      ) : null}
    </>
  )
}
