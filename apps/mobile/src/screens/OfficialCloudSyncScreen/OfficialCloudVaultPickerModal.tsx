import React, { useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Check, Folder } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import type { VaultDiaryHistoryGroup } from '@baishou/shared'
import {
  Input,
  Modal,
  Pagination,
  scrollIndicatorStyle,
  type useNativeTheme
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import {
  paginateVaultHistoryGroups,
  VAULT_PICKER_PAGE_SIZE
} from './official-cloud-versions-view.util'
import { useOfficialCloudModalMaxHeight } from './official-cloud-modal-layout.util'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudVaultPickerModalProps {
  visible: boolean
  groups: readonly VaultDiaryHistoryGroup[]
  selectedVaultKey: string
  colors: ThemeColors
  isDark: boolean
  onSelectVault: (vaultKey: string) => void
  onClose: () => void
}

export const OfficialCloudVaultPickerModal: React.FC<OfficialCloudVaultPickerModalProps> = ({
  visible,
  groups,
  selectedVaultKey,
  colors,
  isDark,
  onSelectVault,
  onClose
}) => {
  const { t } = useTranslation()
  const modalMaxHeight = useOfficialCloudModalMaxHeight()
  const [searchQuery, setSearchQuery] = useState('')
  const [page, setPage] = useState(1)

  useEffect(() => {
    if (!visible) return
    setSearchQuery('')
    const activeIdx = groups.findIndex((g) => g.vaultKey === selectedVaultKey)
    const initialPage = activeIdx >= 0 ? Math.floor(activeIdx / VAULT_PICKER_PAGE_SIZE) + 1 : 1
    setPage(initialPage)
  }, [groups, selectedVaultKey, visible])

  const paged = useMemo(
    () =>
      paginateVaultHistoryGroups({
        groups,
        query: searchQuery,
        page,
        pageSize: VAULT_PICKER_PAGE_SIZE
      }),
    [groups, page, searchQuery]
  )

  return (
    <Modal
      visible={visible}
      title={t('official_cloud.versions_vault_picker_title', '选择小窝')}
      contentMaxHeight={modalMaxHeight}
      onClose={onClose}
    >
      <View style={styles.container}>
        <Input
          value={searchQuery}
          onChangeText={(next) => {
            setSearchQuery(next)
            setPage(1)
          }}
          placeholder={t('official_cloud.versions_vault_search_placeholder', '搜索小窝名称…')}
          autoCorrect={false}
        />

        {paged.total === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
              {t('official_cloud.versions_vault_search_empty', '未找到匹配的小窝')}
            </Text>
          </View>
        ) : (
          <ScrollView
            style={styles.listScroll}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator
            indicatorStyle={scrollIndicatorStyle(isDark)}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {paged.pageItems.map((g) => {
              const selected = g.vaultKey === selectedVaultKey
              return (
                <Pressable
                  key={g.vaultKey}
                  onPress={() => {
                    onSelectVault(g.vaultKey)
                    onClose()
                  }}
                  style={({ pressed }) => [
                    styles.itemRow,
                    {
                      backgroundColor: selected ? colors.primaryLight : colors.bgApp,
                      borderColor: selected ? colors.primary : colors.borderControl,
                      opacity: pressed ? 0.78 : 1
                    }
                  ]}
                >
                  <View style={styles.itemLeft}>
                    <Folder
                      size={16}
                      color={selected ? colors.primary : colors.textSecondary}
                      strokeWidth={2}
                    />
                    <Text
                      style={[
                        styles.itemName,
                        { color: selected ? colors.primary : colors.textPrimary }
                      ]}
                      numberOfLines={1}
                    >
                      {g.vaultName}
                    </Text>
                  </View>

                  <View style={styles.itemRight}>
                    <Text
                      style={[
                        styles.itemCount,
                        { color: selected ? colors.primary : colors.textTertiary }
                      ]}
                    >
                      {t('official_cloud.versions_entry_count', '{{count}} 篇', {
                        count: g.totalCount
                      })}
                    </Text>
                    {g.deletedCount > 0 ? (
                      <View
                        style={[styles.deletedBadge, { backgroundColor: colors.errorContainer }]}
                      >
                        <Text
                          style={[
                            styles.deletedBadgeText,
                            { color: colors.onErrorContainer ?? colors.error }
                          ]}
                        >
                          {t('official_cloud.versions_deleted_short_count', '删 {{count}}', {
                            count: g.deletedCount
                          })}
                        </Text>
                      </View>
                    ) : null}
                    {selected ? <Check size={16} color={colors.primary} strokeWidth={2.2} /> : null}
                  </View>
                </Pressable>
              )
            })}
          </ScrollView>
        )}

        {paged.total > 0 ? (
          <View style={[styles.footerSection, { borderTopColor: colors.borderSubtle }]}>
            <Text style={[styles.pageInfoText, { color: colors.textTertiary }]}>
              {t(
                'official_cloud.versions_vault_page_info',
                '第 {{page}} / {{totalPages}} 页（共 {{total}} 个小窝）',
                {
                  page: paged.currentPage,
                  totalPages: paged.totalPages,
                  total: paged.total
                }
              )}
            </Text>
            {paged.totalPages > 1 ? (
              <Pagination current={paged.currentPage} total={paged.totalPages} onChange={setPage} />
            ) : null}
          </View>
        ) : null}
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0,
    gap: sharedTokens.spacing.smPlus
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: sharedTokens.spacing.lg
  },
  emptyText: {
    fontSize: mobileTypography.secondary.fontSize
  },
  listScroll: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0
  },
  listContent: {
    gap: sharedTokens.spacing.xsPlus,
    paddingRight: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.xs
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1
  },
  itemLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  itemName: {
    flexShrink: 1,
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '500'
  },
  itemRight: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  itemCount: {
    fontSize: mobileTypography.caption.fontSize,
    fontVariant: ['tabular-nums']
  },
  deletedBadge: {
    paddingHorizontal: sharedTokens.spacing.xsPlus,
    paddingVertical: 1,
    borderRadius: sharedTokens.radius.full
  },
  deletedBadgeText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  footerSection: {
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    paddingTop: sharedTokens.spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth
  },
  pageInfoText: {
    fontSize: mobileTypography.caption.fontSize,
    fontVariant: ['tabular-nums']
  }
})
