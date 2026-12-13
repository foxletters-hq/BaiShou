import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  formatBaiShouCloudDeviceIdShort,
  normalizeBaiShouCloudClientErrorMessage,
  type BaiShouCloudDeviceItemDto
} from '@baishou/shared'
import { Button, Modal, useDialog, useToast } from '@baishou/ui'
import { formatCloudDate, formatCloudDeviceIpLabel } from './official-cloud-format.util'
import styles from './OfficialCloudSync.module.css'
import modalStyles from './OfficialCloudModals.module.css'

export interface OfficialCloudDevicesModalProps {
  isOpen: boolean
  onClose: () => void
  onCurrentDeviceRevoked: () => void
}

export const OfficialCloudDevicesModal: React.FC<OfficialCloudDevicesModalProps> = ({
  isOpen,
  onClose,
  onCurrentDeviceRevoked
}) => {
  const { t } = useTranslation()
  const dialog = useDialog()
  const toast = useToast()
  const [devices, setDevices] = useState<BaiShouCloudDeviceItemDto[]>([])
  const [revokingId, setRevokingId] = useState<string | null>(null)

  const loadDevices = useCallback(async () => {
    try {
      const list = await window.api.baishouCloud.listDevices()
      setDevices(list)
    } catch (err: unknown) {
      const msg = normalizeBaiShouCloudClientErrorMessage(err)
      if (msg) toast.showError(msg)
    }
  }, [toast])

  useEffect(() => {
    if (!isOpen) return
    void loadDevices()
  }, [isOpen, loadDevices])

  const handleRevoke = async (item: BaiShouCloudDeviceItemDto) => {
    if (item.isCurrentDevice) {
      const ok = await dialog.confirm(
        t('official_cloud.confirm_revoke_self', '移除当前设备将立即退出本机登录状态，确认继续？'),
        t('official_cloud.devices_modal_title', '已绑定同步设备管理')
      )
      if (!ok) return
    }

    setRevokingId(item.deviceId)
    try {
      await window.api.baishouCloud.revokeDevice(item.deviceId)
      toast.showSuccess(t('official_cloud.toast_device_revoked', '设备授权已移除'))
      if (item.isCurrentDevice) {
        onClose()
        onCurrentDeviceRevoked()
      } else {
        await loadDevices()
      }
    } catch (err: unknown) {
      const msg = normalizeBaiShouCloudClientErrorMessage(err)
      if (msg) toast.showError(msg)
    } finally {
      setRevokingId(null)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      className={modalStyles.modalShell}
      title={t('official_cloud.devices_modal_title', '已绑定同步设备管理')}
      animation="fade"
    >
      <div className={modalStyles.modalBodyStack}>
        {devices.length === 0 ? (
          <div className={styles.metaText}>{t('official_cloud.devices_empty', '暂无设备记录')}</div>
        ) : (
          <div className={modalStyles.modalScrollList}>
            {devices.map((item) => {
              const ipLabel = formatCloudDeviceIpLabel(item.lastIp, t)
              const shortId = formatBaiShouCloudDeviceIdShort(item.deviceId)
              const detailLine = [
                shortId ? `ID: ${shortId}` : null,
                item.appVersion ? `v${item.appVersion}` : null,
                ipLabel
              ]
                .filter(Boolean)
                .join(' · ')
              return (
                <div key={item.deviceId} className={styles.listItem}>
                  <div className={styles.accountIdentity}>
                    <div className={styles.actionRow}>
                      <span className={styles.alertTitle}>
                        {item.deviceName} ({item.platform})
                      </span>
                      {item.isCurrentDevice && (
                        <span className={`${styles.statusPill} ${styles.statusPillSuccess}`}>
                          {t('official_cloud.device_current_tag', '当前设备')}
                        </span>
                      )}
                    </div>
                    <span className={styles.metaText}>
                      {t('official_cloud.device_last_seen', '最近活跃：{{time}}', {
                        time: formatCloudDate(item.lastActiveAt, t)
                      })}
                    </span>
                    {detailLine ? <span className={styles.metaText}>{detailLine}</span> : null}
                  </div>

                  <Button
                    type="button"
                    variant="outlined"
                    size="small"
                    isLoading={revokingId === item.deviceId}
                    onClick={() => void handleRevoke(item)}
                  >
                    {t('official_cloud.btn_revoke_device', '移除授权')}
                  </Button>
                </div>
              )
            })}
          </div>
        )}
        <div className={modalStyles.modalFooter}>
          <Button type="button" variant="outlined" size="small" onClick={onClose}>
            {t('common.close', '关闭')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
