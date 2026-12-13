import React from 'react'
import { CloudSyncPanel } from '@baishou/ui'
import { useTranslation } from 'react-i18next'
import { cloudSyncArchiveApi } from '../cloudSyncArchiveApi'

interface DataSyncPaneProps {
  settings: any
}

export const DataSyncPane: React.FC<DataSyncPaneProps> = ({ settings }) => {
  const { t, i18n } = useTranslation()
  const archiveLocale = settings.locale === 'system' ? i18n.language : settings.locale

  return (
    <div
      className="settings-pane settings-pane-full"
      style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden'
      }}
    >
      <div
        role="note"
        style={{
          margin: '0 0 12px 0',
          padding: '10px 14px',
          borderRadius: 10,
          border: '1px solid var(--border-subtle)',
          background: 'var(--bg-surface-normal)',
          color: 'var(--text-secondary)',
          fontSize: 'var(--settings-font-desc-size, 12.5px)',
          lineHeight: 1.55
        }}
      >
        {t(
          'settings.archive_plaintext_credentials_hint',
          '安全提示：本地全量备份 ZIP 包含小窝明文文件、本地数据库及已配置的明文 AI API 密钥与自建同步凭据，请妥善保管并勿公开分享；「关于」页导出的诊断日志已自动脱敏敏感凭据、用户目录与对话正文。'
        )}
      </div>
      <CloudSyncPanel
        savedConfig={settings.cloudSyncConfig}
        onSaveConfig={settings.setCloudSyncConfig}
        onSyncNow={async (config: any) => (window as any).api?.cloud?.syncNow(config)}
        onListRecords={async (config: any) => (window as any).api?.cloud?.listRecords(config)}
        onRestore={async (config: any, filename: string) =>
          (window as any).api?.cloud?.restore(config, filename)
        }
        onDownloadBackup={async (config: any, filename: string) =>
          (window as any).api?.cloud?.downloadRecord(config, filename)
        }
        onDeleteRecord={async (config: any, filename: string) =>
          (window as any).api?.cloud?.deleteRecord(config, filename)
        }
        onBatchDelete={async (config: any, filenames: string[]) =>
          (window as any).api?.cloud?.batchDelete(config, filenames)
        }
        onRename={async (config: any, oldName: string, newName: string) =>
          (window as any).api?.cloud?.rename(config, oldName, newName)
        }
        onListSnapshots={cloudSyncArchiveApi.listSnapshots}
        onRestoreSnapshot={cloudSyncArchiveApi.restoreSnapshot}
        onDeleteSnapshot={cloudSyncArchiveApi.deleteSnapshot}
        onBatchDeleteSnapshots={cloudSyncArchiveApi.batchDeleteSnapshots}
        onRenameSnapshot={cloudSyncArchiveApi.renameSnapshot}
        onExportZip={async () => (window as any).api?.archive?.exportZip(archiveLocale)}
        onImportZip={async (filePath: string) => {
          await (window as any).api?.archive?.importZip(filePath)
        }}
        onImportProgress={(callback) =>
          (window as any).api?.archive?.onArchiveImportProgress?.(
            (progress: { detail?: string }) => {
              if (progress.detail) callback(progress.detail)
            }
          ) ?? (() => {})
        }
        onPickArchiveFile={async () => {
          return await (window as any).api?.archive?.pickZip(archiveLocale)
        }}
      />
    </div>
  )
}
