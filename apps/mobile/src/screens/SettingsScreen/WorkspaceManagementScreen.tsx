import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { View, Text, Pressable, ScrollView } from 'react-native'
import { useTranslation } from 'react-i18next'
import {
  scrollIndicatorStyle,
  useNativeTheme,
  useDialog,
  useNativeToast,
  Input,
  Pagination,
  type VaultInfo
} from '@baishou/ui/native'
import { normalizeVaultNameForCompare } from '@baishou/core-mobile'
import { formatIncrementalSyncPlanBytes, validateWorkspaceName } from '@baishou/shared'
import { StackScreenLayout } from '../../components/StackScreenLayout'
import { getStackScreenChrome } from '../../components/stackScreenChrome'
import { useBaishou } from '../../providers/BaishouProvider'
import { mobileTypography } from '@baishou/ui/theme/tokens'
import { workspaceManagementStyles as styles } from './workspace-management.styles'

const PAGE_SIZE = 10

function formatLastAccessed(value: Date | string | undefined, fallback: string): string {
  if (!value) return fallback
  try {
    const d = typeof value === 'string' ? new Date(value) : value
    const ts = d.getTime()
    if (!Number.isFinite(ts) || ts <= 0) return fallback
    return d.toLocaleString().split('.')[0].replace('T', ' ')
  } catch {
    return fallback
  }
}

function toTimestamp(value: Date | string | undefined): number {
  if (!value) return 0
  try {
    return (typeof value === 'string' ? new Date(value) : value).getTime()
  } catch {
    return 0
  }
}

export const WorkspaceManagementScreen: React.FC = () => {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const chrome = getStackScreenChrome(colors)
  const { services, dbReady, vaultRevision, vaultSwitching } = useBaishou()
  const dialog = useDialog()
  const toast = useNativeToast()

  const [vaults, setVaults] = useState<VaultInfo[]>([])
  const [activeVault, setActiveVault] = useState<VaultInfo | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [currentPage, setCurrentPage] = useState(1)

  const loadVaults = useCallback(async () => {
    if (!services || !dbReady) return
    try {
      const allVaults = await services.vaultService.getAllVaults()
      const active = await services.vaultService.getActiveVault()
      setVaults(
        allVaults.map((v) => ({
          id: v.id,
          name: v.name,
          path: v.path,
          createdAt: v.createdAt,
          lastAccessedAt: v.lastAccessedAt
        }))
      )
      setActiveVault(
        active
          ? {
              id: active.id,
              name: active.name,
              path: active.path,
              createdAt: active.createdAt,
              lastAccessedAt: active.lastAccessedAt
            }
          : null
      )
    } catch (e) {
      console.warn('Load vaults failed', e)
    }
  }, [dbReady, services])

  useEffect(() => {
    void loadVaults()
  }, [loadVaults, vaultRevision, vaultSwitching])

  useEffect(() => {
    setCurrentPage(1)
  }, [searchQuery])

  const filteredVaults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const sorted = [...vaults].sort(
      (a, b) => toTimestamp(b.lastAccessedAt) - toTimestamp(a.lastAccessedAt)
    )
    if (!q) return sorted
    return sorted.filter((v) => v.name.toLowerCase().includes(q))
  }, [vaults, searchQuery])

  const totalPages = Math.max(1, Math.ceil(filteredVaults.length / PAGE_SIZE))
  const safePage = Math.min(currentPage, totalPages)

  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages)
  }, [currentPage, totalPages])

  const pagedVaults = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE
    return filteredVaults.slice(start, start + PAGE_SIZE)
  }, [filteredVaults, safePage])

  const showPagination = totalPages > 1

  const handleCreate = async () => {
    if (!services || vaultSwitching) return
    const name = await dialog.prompt(t('workspace.new_name', '小窝名称'), '')
    if (name === null) return
    const validation = validateWorkspaceName(
      name,
      vaults.map((v) => v.name)
    )
    if (!validation.ok) {
      toast.showWarning(
        validation.reason === 'duplicate'
          ? t('workspace.name_exists', '已经有同名小窝啦，换一个名字试试。')
          : t('workspace.name_invalid', '小窝名称不能包含特殊字符，且不能以点号结尾。')
      )
      return
    }
    try {
      await services.switchVault(validation.name)
      const afterActive = await services.vaultService.getActiveVault()
      await loadVaults()
      if (
        !afterActive ||
        normalizeVaultNameForCompare(afterActive.name) !==
          normalizeVaultNameForCompare(validation.name)
      ) {
        toast.showError(t('workspace.create_failed', '创建失败'))
        return
      }
      toast.showSuccess(t('common.save_success'))
    } catch {
      toast.showError(t('workspace.create_failed', '创建失败'))
    }
  }

  const handleSwitch = async (name: string) => {
    if (!services || vaultSwitching) return
    const targetNorm = normalizeVaultNameForCompare(name.trim())
    try {
      const beforeActive = await services.vaultService.getActiveVault()
      const beforeAccessTs = toTimestamp(beforeActive?.lastAccessedAt)
      await services.switchVault(name)
      const afterActive = await services.vaultService.getActiveVault()
      await loadVaults()
      if (!afterActive || normalizeVaultNameForCompare(afterActive.name) !== targetNorm) {
        toast.showError(t('workspace.switch_failed', '切换小窝失败，请重试'))
        return
      }
      const afterAccessTs = toTimestamp(afterActive.lastAccessedAt)
      if (
        beforeActive &&
        normalizeVaultNameForCompare(beforeActive.name) === targetNorm &&
        beforeAccessTs === afterAccessTs
      ) {
        toast.showInfo(t('common.already_active_vault', '已在当前小窝「{{name}}」', { name }))
      } else {
        toast.showSuccess(t('common.save_success'))
      }
    } catch {
      toast.showError(t('workspace.switch_failed', '切换小窝失败，请重试'))
    }
  }

  const handleRename = async (vault: VaultInfo) => {
    if (!services?.renameVault) return
    const name = await dialog.prompt(
      t('workspace.rename_prompt', '将「{{name}}」重命名为：', { name: vault.name }),
      vault.name
    )
    if (name === null || name.trim() === vault.name) return
    const validation = validateWorkspaceName(
      name,
      vaults.filter((v) => v.name !== vault.name).map((v) => v.name)
    )
    if (!validation.ok) {
      toast.showWarning(
        validation.reason === 'duplicate'
          ? t('workspace.name_exists', '已经有同名小窝啦，换一个名字试试。')
          : t('workspace.name_invalid', '小窝名称不能包含特殊字符，且不能以点号结尾。')
      )
      return
    }
    const next = validation.name

    let bytesLabel = t('workspace.rename_bytes_unknown', '该小窝的全部文件')
    try {
      const bytes = await services.estimateVaultRenameBytes?.(vault.id || vault.name)
      if (typeof bytes === 'number' && bytes > 0) {
        bytesLabel = formatIncrementalSyncPlanBytes(bytes)
      }
    } catch {
      // keep fallback
    }

    const confirmed = await dialog.confirm(
      t(
        'workspace.rename_confirm',
        '确定将「{{oldName}}」重命名为「{{newName}}」吗？\n\n下次同步将按朴素路径重新上传约 {{bytes}}（旧路径删除 + 新路径上传）。其它设备同步前请先完成本机同步。',
        { oldName: vault.name, newName: next, bytes: bytesLabel }
      )
    )
    if (!confirmed) return

    try {
      await services.renameVault(vault.id || vault.name, next)
      await loadVaults()
      toast.showSuccess(t('workspace.rename_success', '已重命名'))
    } catch {
      toast.showError(t('workspace.rename_failed', '重命名失败'))
    }
  }

  const handleDelete = async (vaultName: string) => {
    const input = await dialog.prompt(
      t('workspace.delete_confirm_input', '请输入小窝名称 "{{name}}" 以确认删除：', {
        name: vaultName
      })
    )
    if (input === vaultName) {
      try {
        await services!.deleteVault(vaultName)
        await loadVaults()
        toast.showSuccess(t('common.save_success'))
      } catch {
        toast.showError(t('common.errors.save_failed'))
      }
    } else if (input !== null) {
      toast.showError(t('workspace.delete_name_mismatch', '名称不匹配，删除已取消。'))
    }
  }

  const handleImportExisting = async () => {
    if (!services || vaultSwitching) return
    try {
      const candidates = (await services.vaultService.discoverUnregisteredDiskVaults?.()) ?? []
      if (candidates.length === 0) {
        toast.showInfo(t('workspace.import_none_found', '当前存储目录下没有待导入的未登记文件夹'))
        return
      }
      const listText = candidates
        .map((c) =>
          c.hasVaultMeta || c.hasLegacyContent
            ? `• ${c.name} (${t('workspace.import_recognized_tag', '含小窝数据')})`
            : `• ${c.name}`
        )
        .join('\n')
      const confirmed = await dialog.confirm(
        t(
          'workspace.import_confirm',
          '检测到以下未登记在注册表中的文件夹：\n\n{{list}}\n\n确定将它们导入为小窝并纳入云同步吗？',
          { list: listText }
        ),
        { title: t('workspace.import_title', '导入已有小窝文件夹') }
      )
      if (!confirmed) return
      const imported =
        (await services.vaultService.importDiskVaultFolders?.(candidates.map((c) => c.name))) ?? []
      await loadVaults()
      if (imported.length > 0) {
        toast.showSuccess(
          t('workspace.import_success', '已导入 {{count}} 个小窝', { count: imported.length })
        )
      }
    } catch {
      toast.showError(t('workspace.import_failed', '导入已有文件夹失败'))
    }
  }

  return (
    <StackScreenLayout
      title={t('workspace.manage', '管理小窝')}
      {...chrome}
      contentStyle={styles.layoutContent}
    >
      <ScrollView
        style={[styles.scroll, { backgroundColor: colors.bgApp }]}
        contentContainerStyle={styles.scrollContent}
        indicatorStyle={scrollIndicatorStyle(isDark)}
      >
        <View
          style={[
            styles.flatCard,
            { backgroundColor: colors.bgSurface, borderColor: colors.borderMuted }
          ]}
        >
          <Input
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t('workspace.search_placeholder', '搜索小窝…')}
            autoCapitalize="none"
            autoCorrect={false}
          />
        </View>

        {filteredVaults.length === 0 ? (
          <View
            style={[
              styles.flatCard,
              styles.emptyRow,
              { backgroundColor: colors.bgSurface, borderColor: colors.borderMuted }
            ]}
          >
            <Text
              style={{ color: colors.textSecondary, fontSize: mobileTypography.secondary.fontSize }}
            >
              {t('workspace.search_empty', '没有匹配的小窝')}
            </Text>
          </View>
        ) : null}

        {pagedVaults.map((vault) => {
          const isActive = activeVault?.name === vault.name
          return (
            <View
              key={vault.id || vault.name}
              style={[
                styles.flatCard,
                styles.vaultCard,
                { backgroundColor: colors.bgSurface, borderColor: colors.borderMuted }
              ]}
            >
              <Pressable
                disabled={isActive || vaultSwitching}
                onPress={() => void handleSwitch(vault.name)}
                style={({ pressed }) => [
                  styles.vaultMainArea,
                  pressed && !isActive && !vaultSwitching ? styles.vaultMainAreaPressed : null
                ]}
              >
                <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>{vault.name}</Text>
                <Text style={[styles.sub, { color: colors.textSecondary }]}>
                  {t('workspace.last_accessed', '上次访问: {{time}}', {
                    time: formatLastAccessed(
                      vault.lastAccessedAt,
                      t('common.unknown_time', '未知时间')
                    )
                  })}
                </Text>
              </Pressable>
              <View style={styles.actions}>
                {isActive ? (
                  <Pressable
                    disabled={vaultSwitching}
                    hitSlop={8}
                    onPress={() => void handleSwitch(vault.name)}
                    style={({ pressed }) => [styles.actionBtn, pressed ? { opacity: 0.72 } : null]}
                  >
                    <Text style={[styles.badge, { color: colors.primary }]}>
                      {t('workspace.current_short', '当前')}
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    disabled={vaultSwitching}
                    hitSlop={8}
                    onPress={() => void handleSwitch(vault.name)}
                    style={({ pressed }) => [styles.actionBtn, pressed ? { opacity: 0.72 } : null]}
                  >
                    <Text style={[styles.action, { color: colors.primary }]}>
                      {t('workspace.switch', '切换')}
                    </Text>
                  </Pressable>
                )}
                <Pressable
                  disabled={vaultSwitching}
                  hitSlop={8}
                  onPress={() => void handleRename(vault)}
                  style={({ pressed }) => [styles.actionBtn, pressed ? { opacity: 0.72 } : null]}
                >
                  <Text style={[styles.action, { color: colors.primary }]}>
                    {t('workspace.rename', '重命名')}
                  </Text>
                </Pressable>
                {!isActive ? (
                  <Pressable
                    disabled={vaultSwitching}
                    hitSlop={8}
                    onPress={() => void handleDelete(vault.name)}
                    style={({ pressed }) => [styles.actionBtn, pressed ? { opacity: 0.72 } : null]}
                  >
                    <Text style={[styles.action, { color: colors.error }]}>
                      {t('workspace.delete', '删除')}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          )
        })}

        {filteredVaults.length > 0 ? (
          <View style={styles.paginationWrap}>
            <Text style={[styles.pageInfo, { color: colors.textSecondary }]}>
              {t('workspace.page_info', '共 {{total}} 个 · 第 {{page}} / {{pages}} 页', {
                total: filteredVaults.length,
                page: safePage,
                pages: totalPages
              })}
            </Text>
            {showPagination ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.paginationScrollContent}
              >
                <Pagination
                  current={safePage}
                  total={totalPages}
                  onChange={setCurrentPage}
                  siblingCount={1}
                  showFirstLast
                />
              </ScrollView>
            ) : null}
          </View>
        ) : null}

        <Pressable
          disabled={vaultSwitching}
          onPress={() => void handleImportExisting()}
          style={({ pressed }) => [
            styles.flatCard,
            styles.createCard,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderMuted,
              opacity: vaultSwitching ? 0.5 : pressed ? 0.92 : 1
            }
          ]}
        >
          <Text style={[styles.rowTitle, { color: colors.textPrimary, flex: 1 }]}>
            {t('workspace.import_existing', '导入已有文件夹')}
          </Text>
          <Text style={{ color: colors.textSecondary, fontSize: mobileTypography.title.fontSize }}>
            ›
          </Text>
        </Pressable>

        <Pressable
          disabled={vaultSwitching}
          onPress={() => void handleCreate()}
          style={({ pressed }) => [
            styles.flatCard,
            styles.createCard,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderMuted,
              opacity: vaultSwitching ? 0.5 : pressed ? 0.92 : 1
            }
          ]}
        >
          <Text style={[styles.rowTitle, { color: colors.primary, flex: 1 }]}>
            {t('workspace.create_new', '创建新小窝')}
          </Text>
          <Text style={{ color: colors.primary, fontSize: mobileTypography.title.fontSize }}>
            +
          </Text>
        </Pressable>
      </ScrollView>
    </StackScreenLayout>
  )
}
