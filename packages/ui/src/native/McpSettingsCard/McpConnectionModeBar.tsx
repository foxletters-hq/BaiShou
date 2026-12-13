import React from 'react'
import { Text, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { SegmentedControl } from '../SegmentedControl'
import { useNativeTheme } from '../theme'
import { mcpSettingsCardStyles as styles } from './mcp-settings-card.styles'

export type McpAddressMode = 'local' | 'lan'

export interface McpConnectionModeBarProps {
  mode: McpAddressMode
  hasLanEndpoint: boolean
  lanHostLabel: string
  onChangeMode: (next: McpAddressMode) => void
}

export const McpConnectionModeBar: React.FC<McpConnectionModeBarProps> = ({
  mode,
  hasLanEndpoint,
  lanHostLabel,
  onChangeMode
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()

  const modeOptions = React.useMemo(
    () => [
      {
        value: 'local' as const,
        label: t('settings.mcp_mode_local_tab', '本机软件连接 (127.0.0.1)')
      },
      {
        value: 'lan' as const,
        label: hasLanEndpoint
          ? t('settings.mcp_mode_lan_with_ip', '局域网连接 ({{host}})', { host: lanHostLabel })
          : t('settings.mcp_mode_lan_tab', '局域网跨设备连接')
      }
    ],
    [hasLanEndpoint, lanHostLabel, t]
  )

  const descText =
    mode === 'local'
      ? t(
          'settings.mcp_mode_local_desc',
          '推荐同一台设备内的 AI 软件直连（使用 127.0.0.1 本机环回地址，不经过外部网络，稳定低延迟）。'
        )
      : hasLanEndpoint
        ? t(
            'settings.mcp_mode_lan_desc',
            '适用于同一 Wi-Fi / 局域网下的电脑或其他手机跨设备访问，下方小窝地址已切换为当前局域网 IP。'
          )
        : t(
            'settings.mcp_mode_lan_unavailable_desc',
            '当前未检测到可用的局域网 IPv4 地址；请先连接 Wi-Fi 后再供同一局域网内的其他设备访问。'
          )

  return (
    <View style={styles.modeSection}>
      <SegmentedControl<McpAddressMode>
        size="small"
        value={mode}
        options={modeOptions}
        onChange={onChangeMode}
      />
      <View
        style={[
          styles.modeHintCard,
          {
            backgroundColor: colors.bgSurface,
            borderColor: colors.borderSubtle
          }
        ]}
      >
        <Text style={[styles.modeHintText, { color: colors.textSecondary }]}>{descText}</Text>
      </View>
    </View>
  )
}
