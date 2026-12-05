import React from 'react'
import { useTranslation } from 'react-i18next'
import '../shared/SettingsListTile.css'
import {
  isSettingsInlineHelpTarget,
  settingsInlineHelpHostProps
} from '../shared/settingsInlineHelpBlock'
import { Switch } from '../Switch/Switch'
import { Button } from '../Button/Button'
import { withAppContentOverlay } from '../overlay'
import styles from './McpSettingsCard.module.css'
import { McpHelpButton } from './McpHelpButton'
import { McpEndpointsSection, MCP_WORKSPACE_PAGE_SIZE } from './McpEndpointsSection'
import { useToast } from '../Toast/useToast'
import { Cable, ChevronDown } from 'lucide-react'
import { isMcpAuthEnabled } from '@baishou/shared'

export interface McpServerConfig {
  mcpEnabled: boolean
  mcpPort: number
  mcpAuthEnabled?: boolean
  mcpAuthToken?: string
  mcpAutoApproveTools?: boolean
}

export interface McpWorkspaceOption {
  id: string
  name: string
}

interface McpSettingsCardProps {
  config: McpServerConfig
  onChange: (config: McpServerConfig) => void
  onRefreshToken?: () => void | Promise<void>
  /** 独立设置页：平铺展示，无折叠头 */
  standalone?: boolean
  /** 本机局域网 IPv4，用于展示对外连接地址 */
  lanHost?: string | null
  /** 可选工作空间列表，用于在连接地址中拼接 ?vault=<vaultId> 映射 */
  workspaces?: McpWorkspaceOption[]
  /** 当前活跃工作空间 ID，作为默认选中项 */
  activeWorkspaceId?: string
}

export { buildMcpUrl, buildMcpSseUrl } from './mcp-url'
export { McpToolsListPanel } from './McpToolsListPanel'
export type { McpToolInfo } from './McpToolsListPanel'
export { MCP_WORKSPACE_PAGE_SIZE }

export const McpSettingsCard: React.FC<McpSettingsCardProps> = ({
  config,
  onChange,
  onRefreshToken,
  standalone = false,
  lanHost = null,
  workspaces
}) => {
  const { t } = useTranslation()
  const [collapsed, setCollapsed] = React.useState(true)
  const [showRefreshConfirm, setShowRefreshConfirm] = React.useState(false)
  const toast = useToast()

  const authEnabled = isMcpAuthEnabled(config)
  const authTokenForUi = authEnabled ? config.mcpAuthToken : undefined

  const enableRow = (
    <div
      className={`settings-list-tile settings-list-tile-noclick ${standalone ? '' : styles.indentedTile}`}
    >
      <div className="settings-list-tile-content">
        <span className={`settings-list-tile-title ${styles.titleRow}`}>
          {t('settings.mcp_enable', '启用 MCP 服务')}
          <span {...settingsInlineHelpHostProps}>
            <McpHelpButton
              size={16}
              mcpPort={config.mcpPort}
              mcpAuthEnabled={authEnabled}
              mcpAuthToken={authTokenForUi}
              lanHost={lanHost}
              workspaces={workspaces}
            />
          </span>
          {config.mcpEnabled ? <span className={styles.statusIndicator} aria-hidden /> : null}
        </span>
        <span className="settings-list-tile-subtitle">
          {config.mcpEnabled
            ? t('settings.mcp_running', '运行中 · 端口 $port').replace(
                '$port',
                config.mcpPort.toString()
              )
            : t('settings.mcp_desc', '允许外部 AI 通过 MCP 协议调用白守工具')}
        </span>
      </div>
      <Switch
        checked={config.mcpEnabled}
        aria-label={t('settings.mcp_enable', '启用 MCP 服务')}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => onChange({ ...config, mcpEnabled: e.target.checked })}
      />
    </div>
  )

  const handleConfirmRefreshToken = async () => {
    setShowRefreshConfirm(false)
    try {
      await onRefreshToken?.()
      toast.showSuccess(t('settings.mcp_token_refreshed', '访问令牌已刷新'))
    } catch {
      toast.showError(t('common.errors.save_failed', '保存失败'))
    }
  }

  const refreshConfirmDialog = showRefreshConfirm ? (
    <div
      className={withAppContentOverlay(styles.confirmOverlay)}
      onClick={() => setShowRefreshConfirm(false)}
    >
      <div className={styles.confirmBox} onClick={(e) => e.stopPropagation()}>
        <div className={styles.confirmTitle}>
          {t('settings.mcp_refresh_token_title', '刷新访问令牌')}
        </div>
        <div className={styles.confirmMessage}>
          {t(
            'settings.mcp_refresh_token_message',
            '刷新后旧令牌将立即失效，已配置的外部客户端需要更新 Authorization 头。确定要继续吗？'
          )}
        </div>
        <div className={styles.confirmActions}>
          <Button
            type="button"
            variant="outlined"
            size="small"
            onClick={() => setShowRefreshConfirm(false)}
          >
            {t('common.cancel', '取消')}
          </Button>
          <Button
            type="button"
            variant="outlined"
            size="small"
            onClick={() => void handleConfirmRefreshToken()}
          >
            {t('settings.mcp_refresh_token_confirm', '刷新令牌')}
          </Button>
        </div>
      </div>
    </div>
  ) : null

  const connectionCollapse = (
    <div
      className={`${styles.connectionCollapseWrapper} ${config.mcpEnabled ? styles.connectionCollapseOpen : ''}`}
    >
      <div className={styles.connectionCollapseInner}>
        <div className={`settings-list-divider ${standalone ? '' : 'indent'}`} />
        <McpEndpointsSection
          config={config}
          onChange={onChange}
          onRequestRefreshToken={onRefreshToken ? () => setShowRefreshConfirm(true) : undefined}
          standalone={standalone}
          lanHost={lanHost}
          workspaces={workspaces}
        />
      </div>
    </div>
  )

  if (standalone) {
    return (
      <div className={styles.standaloneRoot}>
        {enableRow}
        {connectionCollapse}
        {refreshConfirmDialog}
      </div>
    )
  }

  return (
    <div>
      <div
        className="settings-list-tile"
        onClick={(e) => {
          if (isSettingsInlineHelpTarget(e.target)) return
          setCollapsed((v) => !v)
        }}
        style={{ cursor: 'pointer' }}
      >
        <div className="settings-list-tile-leading">
          <Cable size={24} />
        </div>
        <div className="settings-list-tile-content">
          <span className={`settings-list-tile-title ${styles.titleRow}`}>
            {t('settings.mcp_title', 'MCP Server')}
            <span {...settingsInlineHelpHostProps}>
              <McpHelpButton
                size={16}
                mcpPort={config.mcpPort}
                mcpAuthEnabled={authEnabled}
                mcpAuthToken={authTokenForUi}
                lanHost={lanHost}
                workspaces={workspaces}
              />
            </span>
            {config.mcpEnabled && <span className={styles.statusIndicator} aria-hidden />}
          </span>
          <span className="settings-list-tile-subtitle">
            {config.mcpEnabled
              ? t('settings.mcp_running', '运行中 · 端口 $port').replace(
                  '$port',
                  config.mcpPort.toString()
                )
              : t('settings.mcp_desc', '允许外部 AI 通过 MCP 协议调用白守工具')}
          </span>
        </div>
        <ChevronDown
          size={24}
          style={{
            color: 'var(--text-secondary)',
            transition: 'transform 0.25s',
            transform: collapsed ? 'rotate(0deg)' : 'rotate(180deg)',
            flexShrink: 0
          }}
        />
      </div>

      <div className={`${styles.collapseWrapper} ${collapsed ? '' : styles.collapseOpen}`}>
        <div className={styles.collapseInner}>
          <div className="settings-list-divider indent" />
          {enableRow}
          {connectionCollapse}
        </div>
      </div>
      {refreshConfirmDialog}
    </div>
  )
}
