import React from 'react'
import { useTranslation } from 'react-i18next'
import '../shared/SettingsListTile.css'
import './StorageSettingsCard.css'
import { SettingsExpansionTile } from '../shared/SettingsExpansionTile'
import { Button } from '../Button/Button'
import { Folder, FolderSync, Paperclip } from 'lucide-react'

export interface StorageSettingsCardProps {
  storageRootPath?: string
  externalJournalsPath?: string | null
  externalJournalsDefaultPath?: string
  externalJournalsFileCount?: number
  externalJournalsPathAvailable?: boolean
  externalSummariesPath?: string | null
  externalSummariesDefaultPath?: string
  externalSummariesFileCount?: number
  externalSummariesFileCounts?: {
    weekly: number
    monthly: number
    quarterly: number
    yearly: number
  }
  externalSummariesPathAvailable?: boolean
  sqliteSizeStats?: string
  vectorDbStats?: string
  mediaCacheStats?: string
  totalLimit?: string
  /** @deprecated 使用 onChangeDirectory */
  onChangeRoot?: () => Promise<void>
  onChangeDirectory?: () => void | Promise<void>
  changeDirectoryLabel?: string
  onMigrateDirectory?: () => void | Promise<void>
  migrateDirectoryLabel?: string
  onChangeExternalJournalsDirectory?: () => void | Promise<void>
  onClearExternalJournalsDirectory?: () => void | Promise<void>
  onChangeExternalSummariesDirectory?: () => void | Promise<void>
  onClearExternalSummariesDirectory?: () => void | Promise<void>
  onNavigateToAttachments?: () => void
  embedded?: boolean
  isLast?: boolean
  onClearCache?: () => void
  onVacuumDb?: () => void
  onRefreshStats?: () => Promise<any>
}

export const StorageSettingsCard: React.FC<StorageSettingsCardProps> = ({
  storageRootPath = '...',
  externalJournalsPath = null,
  externalJournalsDefaultPath,
  externalJournalsFileCount,
  externalJournalsPathAvailable = true,
  externalSummariesPath = null,
  externalSummariesDefaultPath,
  externalSummariesFileCount,
  externalSummariesFileCounts,
  externalSummariesPathAvailable = true,
  onChangeRoot,
  onChangeDirectory,
  changeDirectoryLabel,
  onMigrateDirectory,
  migrateDirectoryLabel,
  onChangeExternalJournalsDirectory,
  onClearExternalJournalsDirectory,
  onChangeExternalSummariesDirectory,
  onClearExternalSummariesDirectory,
  onNavigateToAttachments,
  embedded = false,
  isLast = false
}) => {
  const { t } = useTranslation()
  const handleChangeDirectory = onChangeDirectory ?? onChangeRoot

  const journalsDisplayPath =
    externalJournalsPath ||
    externalJournalsDefaultPath ||
    t('storage.external_journals_default', '使用工作区内 Journals')

  const summariesDisplayPath =
    externalSummariesPath ||
    externalSummariesDefaultPath ||
    t('storage.external_summaries_default', '使用工作区内 Archives')

  const summariesBreakdownText = externalSummariesFileCounts
    ? t('storage.external_summaries_scan_breakdown', {
        weekly: externalSummariesFileCounts.weekly,
        monthly: externalSummariesFileCounts.monthly,
        quarterly: externalSummariesFileCounts.quarterly,
        yearly: externalSummariesFileCounts.yearly,
        defaultValue:
          '其中周记 {{weekly}} · 月记 {{monthly}} · 季报 {{quarterly}} · 年记 {{yearly}}'
      })
    : undefined

  return (
    <SettingsExpansionTile
      embedded={embedded}
      isLast={isLast}
      icon={<FolderSync size={20} />}
      title={t('settings.storage_manager', '存储管理')}
      subtitle={t('settings.storage_root_desc', '管理数据存储路径与附件')}
    >
      <div className={`storage-settings-list${embedded ? ' storage-settings-list-embedded' : ''}`}>
        <div className="storage-settings-row">
          <div className="storage-settings-main">
            <div className="storage-settings-icon">
              <Folder size={18} />
            </div>
            <div className="storage-settings-body">
              <div className="storage-settings-title-row">
                <span className="storage-settings-title">
                  {t('settings.storage_root', '数据根目录')}
                </span>
              </div>
              <code className="storage-settings-path" title={storageRootPath}>
                {storageRootPath}
              </code>
            </div>
          </div>

          {(handleChangeDirectory || onMigrateDirectory) && (
            <div className="storage-settings-actions">
              {onMigrateDirectory ? (
                <Button
                  type="button"
                  variant="outlined"
                  size="small"
                  onClick={() => void onMigrateDirectory()}
                >
                  {migrateDirectoryLabel ?? t('storage.migrate_directory', '迁移数据目录')}
                </Button>
              ) : null}
              {handleChangeDirectory ? (
                <Button
                  type="button"
                  variant="outlined"
                  size="small"
                  onClick={() => void handleChangeDirectory()}
                >
                  {changeDirectoryLabel ?? t('storage.change_directory', '更换目录')}
                </Button>
              ) : null}
            </div>
          )}
        </div>

        {(onChangeExternalJournalsDirectory || onClearExternalJournalsDirectory) && (
          <div className="storage-settings-row">
            <div className="storage-settings-main">
              <div className="storage-settings-icon">
                <Folder size={18} />
              </div>
              <div className="storage-settings-body">
                <div className="storage-settings-title-row">
                  <span className="storage-settings-title">
                    {t('storage.external_journals_title', '外部日记目录')}
                  </span>
                  <span
                    className={`storage-settings-badge${externalJournalsPath ? ' storage-settings-badge-custom' : ''}`}
                  >
                    {externalJournalsPath
                      ? t('agent.assistants.custom_tag', '自定义')
                      : t('settings.font_size_default', '默认')}
                  </span>
                  {typeof externalJournalsFileCount === 'number' ? (
                    <span className="storage-settings-badge">
                      {t('storage.external_journals_scan_count', {
                        count: externalJournalsFileCount,
                        defaultValue: '已识别 {{count}} 篇日记 Markdown'
                      })}
                    </span>
                  ) : null}
                </div>
                <code className="storage-settings-path" title={journalsDisplayPath}>
                  {journalsDisplayPath}
                </code>
                {externalJournalsPath && !externalJournalsPathAvailable ? (
                  <span className="storage-settings-warning">
                    {t(
                      'storage.external_path_not_available_on_device',
                      '该路径在本机不可访问（可能来自其他设备的同步配置）'
                    )}
                  </span>
                ) : null}
                <span className="storage-settings-desc">
                  {t(
                    'storage.external_journals_hint',
                    '本机读写位置，不会同步到其他设备。云端增量同步以工作区虚拟路径 Personal/Journals 为准。'
                  )}
                </span>
              </div>
            </div>

            <div className="storage-settings-actions">
              {onChangeExternalJournalsDirectory ? (
                <Button
                  type="button"
                  variant="outlined"
                  size="small"
                  onClick={() => void onChangeExternalJournalsDirectory()}
                >
                  {t('storage.external_journals_pick', '自定义日记目录')}
                </Button>
              ) : null}
              {externalJournalsPath && onClearExternalJournalsDirectory ? (
                <Button
                  type="button"
                  variant="outlined"
                  size="small"
                  onClick={() => void onClearExternalJournalsDirectory()}
                >
                  {t('storage.external_journals_clear', '恢复默认目录')}
                </Button>
              ) : null}
            </div>
          </div>
        )}

        {(onChangeExternalSummariesDirectory || onClearExternalSummariesDirectory) && (
          <div className="storage-settings-row">
            <div className="storage-settings-main">
              <div className="storage-settings-icon">
                <Folder size={18} />
              </div>
              <div className="storage-settings-body">
                <div className="storage-settings-title-row">
                  <span className="storage-settings-title">
                    {t('storage.external_summaries_title', '外部总结目录')}
                  </span>
                  <span
                    className={`storage-settings-badge${externalSummariesPath ? ' storage-settings-badge-custom' : ''}`}
                  >
                    {externalSummariesPath
                      ? t('agent.assistants.custom_tag', '自定义')
                      : t('settings.font_size_default', '默认')}
                  </span>
                  {typeof externalSummariesFileCount === 'number' ? (
                    <span className="storage-settings-badge" title={summariesBreakdownText}>
                      {t('storage.external_summaries_scan_count', {
                        count: externalSummariesFileCount,
                        defaultValue: '已识别 {{count}} 篇总结 Markdown'
                      })}
                    </span>
                  ) : null}
                </div>
                <code className="storage-settings-path" title={summariesDisplayPath}>
                  {summariesDisplayPath}
                </code>
                {externalSummariesPath && !externalSummariesPathAvailable ? (
                  <span className="storage-settings-warning">
                    {t(
                      'storage.external_path_not_available_on_device',
                      '该路径在本机不可访问（可能来自其他设备的同步配置）'
                    )}
                  </span>
                ) : null}
                <span className="storage-settings-desc">
                  {t(
                    'storage.external_summaries_hint',
                    '本机读写位置，不会同步到其他设备。云端以工作区虚拟路径 Personal/Archives 为准。'
                  )}
                </span>
              </div>
            </div>

            <div className="storage-settings-actions">
              {onChangeExternalSummariesDirectory ? (
                <Button
                  type="button"
                  variant="outlined"
                  size="small"
                  onClick={() => void onChangeExternalSummariesDirectory()}
                >
                  {t('storage.external_summaries_pick', '自定义总结目录')}
                </Button>
              ) : null}
              {externalSummariesPath && onClearExternalSummariesDirectory ? (
                <Button
                  type="button"
                  variant="outlined"
                  size="small"
                  onClick={() => void onClearExternalSummariesDirectory()}
                >
                  {t('storage.external_summaries_clear', '恢复默认目录')}
                </Button>
              ) : null}
            </div>
          </div>
        )}

        {onNavigateToAttachments ? (
          <div className="storage-settings-row">
            <div className="storage-settings-main">
              <div className="storage-settings-icon">
                <Paperclip size={18} />
              </div>
              <div className="storage-settings-body">
                <div className="storage-settings-title-row">
                  <span className="storage-settings-title">
                    {t('settings.attachment_management', '附件管理')}
                  </span>
                </div>
                <span className="storage-settings-desc">
                  {t('settings.attachment_management_desc', '管理所有对话附件，支持批量删除')}
                </span>
              </div>
            </div>

            <div className="storage-settings-actions">
              <Button
                type="button"
                variant="outlined"
                size="small"
                onClick={onNavigateToAttachments}
              >
                {t('storage.manage_attachments', '管理附件')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </SettingsExpansionTile>
  )
}
