import React from 'react'
import { useTranslation } from 'react-i18next'
import { Copy, RefreshCw } from 'lucide-react'
import { isMcpAuthEnabled } from '@baishou/shared'
import { Switch } from '../Switch/Switch'
import { Input } from '../Input/Input'
import { Pagination } from '../Pagination'
import { SegmentedControl } from '../shared/SegmentedControl'
import { useToast } from '../Toast/useToast'
import { buildMcpSseUrl, buildMcpUrl } from './mcp-url'
import type { McpServerConfig, McpWorkspaceOption } from './index'
import styles from './McpEndpointsSection.module.css'

export const MCP_WORKSPACE_PAGE_SIZE = 3

export type McpAccessMode = 'local' | 'lan'

export interface McpEndpointsSectionProps {
  config: McpServerConfig
  onChange: (config: McpServerConfig) => void
  onRequestRefreshToken?: () => void
  standalone: boolean
  lanHost: string | null
  workspaces?: McpWorkspaceOption[]
}

export const McpEndpointsSection: React.FC<McpEndpointsSectionProps> = ({
  config,
  onChange,
  onRequestRefreshToken,
  standalone,
  lanHost,
  workspaces
}) => {
  const { t } = useTranslation()
  const toast = useToast()
  const [workspacePage, setWorkspacePage] = React.useState(1)
  const [accessMode, setAccessMode] = React.useState<McpAccessMode>('local')

  const cleanLanHost = lanHost?.trim() || ''
  const hasLanHost =
    cleanLanHost.length > 0 && cleanLanHost !== '127.0.0.1' && cleanLanHost !== 'localhost'
  const effectiveAccessMode: McpAccessMode = accessMode === 'lan' && hasLanHost ? 'lan' : 'local'
  const endpointHost = effectiveAccessMode === 'lan' ? cleanLanHost : '127.0.0.1'

  const totalWorkspacePages = Math.max(
    1,
    Math.ceil((workspaces?.length ?? 0) / MCP_WORKSPACE_PAGE_SIZE)
  )
  const safeWorkspacePage = Math.min(workspacePage, totalWorkspacePages)

  React.useEffect(() => {
    if (workspacePage > totalWorkspacePages) {
      setWorkspacePage(totalWorkspacePages)
    }
  }, [workspacePage, totalWorkspacePages])

  const pagedWorkspaces = React.useMemo(() => {
    if (!workspaces) return []
    const start = (safeWorkspacePage - 1) * MCP_WORKSPACE_PAGE_SIZE
    return workspaces.slice(start, start + MCP_WORKSPACE_PAGE_SIZE)
  }, [workspaces, safeWorkspacePage])

  const mcpUrl = buildMcpUrl(config.mcpPort, endpointHost)
  const mcpSseUrl = buildMcpSseUrl(config.mcpPort, endpointHost)
  const authEnabled = isMcpAuthEnabled(config)
  const authTokenForUi = authEnabled ? config.mcpAuthToken : undefined

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.showSuccess(t('common.copied', '已复制到剪贴板'))
    } catch {
      toast.showError(t('common.copy_failed', '复制失败'))
    }
  }

  return (
    <div className={standalone ? styles.standaloneConnectionSection : styles.connectionSection}>
      <div className={styles.portRow}>
        <span className={styles.portLabel}>{t('settings.mcp_port', '端口')}</span>
        <Input
          type="number"
          fieldSize="small"
          className={styles.portInputHost}
          value={config.mcpPort}
          min={1000}
          max={65535}
          onChange={(e) => {
            const val = parseInt(e.target.value, 10)
            if (!isNaN(val)) onChange({ ...config, mcpPort: val })
          }}
        />
      </div>

      <div className={styles.accessModeSection}>
        <div className={styles.accessModeHeader}>
          <span className={styles.portLabel}>
            {t('settings.mcp_access_mode_label', '访问场景')}
          </span>
          <SegmentedControl
            value={effectiveAccessMode}
            options={[
              {
                value: 'local',
                label: t('settings.mcp_access_mode_local', '本机软件连接（推荐）')
              },
              {
                value: 'lan',
                label: hasLanHost
                  ? t('settings.mcp_access_mode_lan_with_ip', '局域网跨设备（{{ip}}）', {
                      ip: cleanLanHost
                    })
                  : t('settings.mcp_access_mode_lan', '局域网跨设备'),
                disabled: !hasLanHost
              }
            ]}
            onChange={setAccessMode}
            aria-label={t('settings.mcp_access_mode_label', '访问场景')}
          />
        </div>
        <p className={styles.accessModeHint}>
          {effectiveAccessMode === 'lan'
            ? t(
                'settings.mcp_access_mode_lan_hint',
                '供同一 Wi-Fi / 局域网下的手机、平板或另一台电脑接入时使用（当前局域网 IP：{{ip}}）。',
                { ip: cleanLanHost }
              )
            : t(
                'settings.mcp_access_mode_local_hint',
                '在同一台电脑上的 Claude Desktop、Cursor 等客户端接入时请选择此项（使用 127.0.0.1，更稳定且不受网络切换影响）。'
              )}
        </p>
      </div>

      {workspaces && workspaces.length > 0 ? (
        <div className={styles.workspaceListSection}>
          <div className={styles.workspaceSectionHeader}>
            <span className={styles.portLabel}>
              {t('settings.mcp_workspaces_title', '目标小窝连接地址')}
            </span>
            <span className={styles.workspaceHint}>
              {t(
                'settings.mcp_workspace_suffix_hint',
                '所有小窝已同时暴露，每个小窝拥有独立的 ?vault=<小窝ID> 连接地址，支持在外部客户端中同时配置多个小窝，无需切换。'
              )}
            </span>
          </div>
          <div className={styles.workspaceList}>
            {pagedWorkspaces.map((w) => {
              const itemMcpUrl = buildMcpUrl(config.mcpPort, endpointHost, w.id)
              const itemSseUrl = buildMcpSseUrl(config.mcpPort, endpointHost, w.id)
              return (
                <div key={w.id} className={styles.workspaceItemRow}>
                  <div className={styles.workspaceItemMeta}>
                    <div className={styles.workspaceItemTitleRow}>
                      <span className={styles.workspaceItemName}>{w.name}</span>
                    </div>
                    <span className={styles.endpointUrl} title={itemMcpUrl}>
                      {itemMcpUrl}
                    </span>
                  </div>
                  <div className={styles.workspaceItemActions}>
                    <button
                      type="button"
                      className={styles.copyTagBtn}
                      onClick={(e) => {
                        e.stopPropagation()
                        void copyText(itemSseUrl)
                      }}
                      aria-label={t(
                        'settings.mcp_copy_workspace_sse_url',
                        '复制 {{name}} 的 SSE 地址',
                        { name: w.name }
                      )}
                      title={itemSseUrl}
                    >
                      <span>{t('settings.mcp_protocol_sse', 'SSE')}</span>
                      <Copy size={13} />
                    </button>
                    <button
                      type="button"
                      className={styles.copyTagBtnRecommended}
                      onClick={(e) => {
                        e.stopPropagation()
                        void copyText(itemMcpUrl)
                      }}
                      aria-label={t(
                        'settings.mcp_copy_workspace_url',
                        '复制 {{name}} 的 MCP 地址',
                        { name: w.name }
                      )}
                      title={itemMcpUrl}
                    >
                      <span>{t('settings.mcp_protocol_recommended', 'MCP（推荐）')}</span>
                      <Copy size={13} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
          {totalWorkspacePages > 1 ? (
            <div className={styles.workspacePaginationRow}>
              <span className={styles.workspacePageInfo}>
                {t('workspace.page_info', '共 {{total}} 个 · 第 {{page}} / {{pages}} 页', {
                  total: workspaces.length,
                  page: safeWorkspacePage,
                  pages: totalWorkspacePages
                })}
              </span>
              <Pagination
                current={safeWorkspacePage}
                total={totalWorkspacePages}
                onChange={setWorkspacePage}
                siblingCount={1}
                showJumper={false}
              />
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <div className={styles.endpointRow}>
            <span className={styles.endpointLabel}>
              {t('settings.mcp_url_label', '连接地址（推荐）')}
            </span>
            <span className={styles.endpointUrl}>{mcpUrl}</span>
            <button
              type="button"
              className={styles.copyBtn}
              onClick={(e) => {
                e.stopPropagation()
                void copyText(mcpUrl)
              }}
              aria-label={t('settings.mcp_copy_url', '复制 MCP 地址')}
              title={t('common.copy', '复制')}
            >
              <Copy size={18} />
            </button>
          </div>
          <div className={styles.endpointRow}>
            <span className={styles.endpointLabel}>
              {t('settings.mcp_sse_url_label', 'SSE 地址（兼容）')}
            </span>
            <span className={styles.endpointUrl}>{mcpSseUrl}</span>
            <button
              type="button"
              className={styles.copyBtn}
              onClick={(e) => {
                e.stopPropagation()
                void copyText(mcpSseUrl)
              }}
              aria-label={t('settings.mcp_copy_sse_url', '复制 SSE 地址')}
              title={t('common.copy', '复制')}
            >
              <Copy size={18} />
            </button>
          </div>
        </>
      )}

      <div className={`settings-list-tile settings-list-tile-noclick ${styles.authToggleRow}`}>
        <div className="settings-list-tile-content">
          <span className="settings-list-tile-title">
            {t('settings.mcp_auth_enable', '启用鉴权')}
          </span>
          <span className="settings-list-tile-subtitle">
            {t('settings.mcp_auth_enable_desc', '开启后外部客户端需携带访问令牌')}
          </span>
        </div>
        <Switch
          checked={authEnabled}
          aria-label={t('settings.mcp_auth_enable', '启用鉴权')}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => onChange({ ...config, mcpAuthEnabled: e.target.checked })}
        />
      </div>

      {authEnabled && authTokenForUi ? (
        <div className={styles.endpointRow}>
          <span className={styles.endpointLabel}>{t('settings.mcp_auth_token', '访问令牌')}</span>
          <span className={styles.endpointUrl}>{authTokenForUi}</span>
          <div className={styles.tokenActions}>
            {onRequestRefreshToken ? (
              <button
                type="button"
                className={styles.copyBtn}
                onClick={onRequestRefreshToken}
                aria-label={t('settings.mcp_refresh_token', '刷新访问令牌')}
                title={t('settings.mcp_refresh_token', '刷新访问令牌')}
              >
                <RefreshCw size={18} />
              </button>
            ) : null}
            <button
              type="button"
              className={styles.copyBtn}
              onClick={() => void copyText(authTokenForUi)}
              aria-label={t('settings.mcp_copy_token', '复制访问令牌')}
              title={t('common.copy', '复制')}
            >
              <Copy size={18} />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
