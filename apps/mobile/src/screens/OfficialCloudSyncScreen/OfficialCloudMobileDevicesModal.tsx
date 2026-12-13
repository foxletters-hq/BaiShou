import React from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { formatBaiShouCloudDeviceIdShort, type BaiShouCloudDeviceItemDto } from '@baishou/shared'
import {
  Button,
  Modal,
  modalActionsStyle,
  scrollIndicatorStyle,
  type useNativeTheme
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import {
  formatOfficialCloudDeviceIp,
  formatOfficialCloudLocalDateTime
} from './official-cloud-mobile.utils'
import { useOfficialCloudModalMaxHeight } from './official-cloud-modal-layout.util'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobileDevicesModalProps {
  visible: boolean
  devices: BaiShouCloudDeviceItemDto[]
  colors: ThemeColors
  isDark: boolean
  onClose: () => void
  onRevokeDevice: (deviceId: string, isCurrent: boolean) => void
}

export const OfficialCloudMobileDevicesModal: React.FC<OfficialCloudMobileDevicesModalProps> = ({
  visible,
  devices,
  colors,
  isDark,
  onClose,
  onRevokeDevice
}) => {
  const { t } = useTranslation()
  const modalMaxHeight = useOfficialCloudModalMaxHeight()

  return (
    <Modal
      visible={visible}
      title={t('official_cloud.devices_modal_title', '已绑定同步设备管理')}
      contentMaxHeight={modalMaxHeight}
      avoidKeyboard={false}
      onClose={onClose}
    >
      <View style={styles.stack}>
        {devices.length === 0 ? (
          <Text style={[styles.caption, { color: colors.textSecondary }]}>
            {t('official_cloud.devices_empty', '暂无设备记录')}
          </Text>
        ) : (
          <ScrollView
            style={styles.devicesScroll}
            contentContainerStyle={styles.devicesList}
            showsVerticalScrollIndicator
            indicatorStyle={scrollIndicatorStyle(isDark)}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {devices.map((d) => {
              const ipLabel = formatOfficialCloudDeviceIp(d.lastIp, t)
              const shortId = formatBaiShouCloudDeviceIdShort(d.deviceId)
              const detailLine = [
                shortId ? `ID: ${shortId}` : null,
                d.appVersion ? `v${d.appVersion}` : null,
                ipLabel
              ]
                .filter(Boolean)
                .join(' · ')
              return (
                <View
                  key={d.deviceId}
                  style={[
                    styles.deviceCard,
                    {
                      backgroundColor: colors.bgSurface,
                      borderColor: colors.borderControl
                    }
                  ]}
                >
                  <View style={styles.flex1}>
                    <View style={styles.titleRow}>
                      <Text
                        style={[styles.deviceTitle, { color: colors.textPrimary }]}
                        numberOfLines={2}
                      >
                        {d.deviceName} ({d.platform})
                      </Text>
                      {d.isCurrentDevice ? (
                        <View
                          style={[styles.currentPill, { backgroundColor: colors.primaryLight }]}
                        >
                          <Text style={[styles.currentPillText, { color: colors.primary }]}>
                            {t('official_cloud.device_current_tag', '当前设备')}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={[styles.caption, { color: colors.textSecondary }]}>
                      {t('official_cloud.device_last_seen', '最近活跃：{{time}}', {
                        time: formatOfficialCloudLocalDateTime(d.lastActiveAt, true)
                      })}
                    </Text>
                    {detailLine ? (
                      <Text style={[styles.ipText, { color: colors.textTertiary }]}>
                        {detailLine}
                      </Text>
                    ) : null}
                  </View>
                  <Button
                    variant="outline"
                    size="sm"
                    onPress={() => onRevokeDevice(d.deviceId, d.isCurrentDevice)}
                  >
                    {t('official_cloud.btn_revoke_device', '移除授权')}
                  </Button>
                </View>
              )
            })}
          </ScrollView>
        )}
        <View style={modalActionsStyle}>
          <Button variant="outline" onPress={onClose}>
            {t('common.close', '关闭')}
          </Button>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  stack: { flexGrow: 0, flexShrink: 1, minHeight: 0, gap: sharedTokens.spacing.smPlus },
  flex1: { flex: 1, minWidth: 0 },
  devicesScroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  devicesList: {
    gap: sharedTokens.spacing.sm,
    paddingRight: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.xs
  },
  deviceCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm,
    padding: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xs,
    marginBottom: 2
  },
  deviceTitle: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600'
  },
  currentPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: sharedTokens.radius.full
  },
  currentPillText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  caption: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  },
  ipText: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 17,
    marginTop: 1
  }
})
