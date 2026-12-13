import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Folder, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { VaultDiaryHistoryGroup } from '@baishou/shared'
import { Button, Input, Pagination } from '@baishou/ui'
import pickerStyles from './OfficialCloudVaultPicker.module.css'

export const VAULT_PICKER_PAGE_SIZE = 6

export interface OfficialCloudVaultPickerProps {
  groups: readonly VaultDiaryHistoryGroup[]
  activeGroup: VaultDiaryHistoryGroup
  onSelectVault: (vaultKey: string) => void
}

export const OfficialCloudVaultPicker: React.FC<OfficialCloudVaultPickerProps> = ({
  groups,
  activeGroup,
  onSelectVault
}) => {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [currentPage, setCurrentPage] = useState(1)

  const anchorRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const closeDropdown = useCallback(() => {
    setIsOpen(false)
    setSearchQuery('')
  }, [])

  const toggleDropdown = useCallback(() => {
    setIsOpen((prev) => {
      const next = !prev
      if (next) {
        setSearchQuery('')
        const activeIdx = groups.findIndex((g) => g.vaultKey === activeGroup.vaultKey)
        const initialPage = activeIdx >= 0 ? Math.floor(activeIdx / VAULT_PICKER_PAGE_SIZE) + 1 : 1
        setCurrentPage(initialPage)
      }
      return next
    })
  }, [activeGroup.vaultKey, groups])

  useEffect(() => {
    if (!isOpen) return
    const raf = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus()
    })
    const handleOutsideMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (target && anchorRef.current && !anchorRef.current.contains(target)) {
        closeDropdown()
      }
    }
    const handleCaptureKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        closeDropdown()
      }
    }
    document.addEventListener('mousedown', handleOutsideMouseDown)
    window.addEventListener('keydown', handleCaptureKeyDown, true)
    return () => {
      window.cancelAnimationFrame(raf)
      document.removeEventListener('mousedown', handleOutsideMouseDown)
      window.removeEventListener('keydown', handleCaptureKeyDown, true)
    }
  }, [closeDropdown, isOpen])

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return groups
    return groups.filter((group) => group.vaultName.toLowerCase().includes(q))
  }, [groups, searchQuery])

  const totalPages = Math.max(1, Math.ceil(filteredGroups.length / VAULT_PICKER_PAGE_SIZE))
  const safePage = Math.min(Math.max(1, currentPage), totalPages)

  const pagedGroups = useMemo(() => {
    const start = (safePage - 1) * VAULT_PICKER_PAGE_SIZE
    return filteredGroups.slice(start, start + VAULT_PICKER_PAGE_SIZE)
  }, [filteredGroups, safePage])

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchQuery(e.target.value)
    setCurrentPage(1)
  }

  const handleSelectOption = (vaultKey: string) => {
    onSelectVault(vaultKey)
    closeDropdown()
  }

  const pickerTitle = t('official_cloud.versions_vault_picker_title', '选择小窝')

  return (
    <div className={pickerStyles.pickerSection}>
      <div className={pickerStyles.headerRow}>
        <span className={pickerStyles.headerLabel}>
          {t('official_cloud.versions_select_vault', '选择小窝')}
        </span>
        <span className={pickerStyles.headerSummary}>
          {t('official_cloud.versions_vault_summary', '共 {{vaults}} 个小窝', {
            vaults: groups.length
          })}
        </span>
      </div>

      <div ref={anchorRef} className={pickerStyles.pickerAnchor}>
        <Button
          type="button"
          variant="outlined"
          size="small"
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-label={`${pickerTitle}: ${activeGroup.vaultName}`}
          className={`${pickerStyles.triggerBtn}${isOpen ? ` ${pickerStyles.triggerBtnOpen}` : ''}`}
          onClick={toggleDropdown}
        >
          <span className={pickerStyles.triggerMain}>
            <Folder size={14} className={pickerStyles.folderIcon} aria-hidden />
            <span className={pickerStyles.vaultNameText}>{activeGroup.vaultName}</span>
            <span className={pickerStyles.countPill}>{activeGroup.totalCount}</span>
            {activeGroup.deletedCount > 0 ? (
              <span className={pickerStyles.deletedPill}>
                {t('official_cloud.versions_deleted_short_count', '删 {{count}}', {
                  count: activeGroup.deletedCount
                })}
              </span>
            ) : null}
          </span>
          <ChevronDown
            size={15}
            className={`${pickerStyles.chevronIcon}${isOpen ? ` ${pickerStyles.chevronOpen}` : ''}`}
            aria-hidden
          />
        </Button>

        {isOpen ? (
          <div
            className={`baishou-menu-popup ${pickerStyles.dropdownPanel}`}
            role="region"
            aria-label={pickerTitle}
          >
            <div className={pickerStyles.searchRow}>
              <Input
                ref={searchInputRef}
                fieldSize="small"
                value={searchQuery}
                onChange={handleSearchChange}
                leading={<Search size={13} aria-hidden />}
                placeholder={t('official_cloud.versions_vault_search_placeholder', '搜索小窝名称…')}
                aria-label={t('official_cloud.versions_vault_search_placeholder', '搜索小窝名称…')}
              />
            </div>

            {filteredGroups.length === 0 ? (
              <div className={pickerStyles.emptySearchBox} role="status">
                {t('official_cloud.versions_vault_search_empty', '未找到匹配的小窝')}
              </div>
            ) : (
              <>
                <div className={pickerStyles.optionsList} role="listbox" aria-label={pickerTitle}>
                  {pagedGroups.map((group) => {
                    const selected = group.vaultKey === activeGroup.vaultKey
                    return (
                      <Button
                        key={group.vaultKey}
                        type="button"
                        variant="outlined"
                        size="small"
                        role="option"
                        aria-selected={selected}
                        className={`${pickerStyles.optionBtn}${
                          selected ? ` ${pickerStyles.optionSelected}` : ''
                        }`}
                        onClick={() => handleSelectOption(group.vaultKey)}
                      >
                        <span className={pickerStyles.triggerMain}>
                          <Folder size={13} className={pickerStyles.folderIcon} aria-hidden />
                          <span className={pickerStyles.vaultNameText}>{group.vaultName}</span>
                          <span className={pickerStyles.countPill}>{group.totalCount}</span>
                          {group.deletedCount > 0 ? (
                            <span className={pickerStyles.deletedPill}>
                              {t('official_cloud.versions_deleted_short_count', '删 {{count}}', {
                                count: group.deletedCount
                              })}
                            </span>
                          ) : null}
                        </span>
                        {selected ? (
                          <Check size={14} className={pickerStyles.checkIcon} aria-hidden />
                        ) : null}
                      </Button>
                    )
                  })}
                </div>

                <div className={pickerStyles.paginationRow}>
                  <span className={pickerStyles.pageInfoText}>
                    {t(
                      'official_cloud.versions_vault_page_info',
                      '第 {{page}} / {{totalPages}} 页（共 {{total}} 个小窝）',
                      {
                        page: safePage,
                        totalPages,
                        total: filteredGroups.length
                      }
                    )}
                  </span>
                  {totalPages > 1 ? (
                    <Pagination
                      current={safePage}
                      total={totalPages}
                      onChange={setCurrentPage}
                      showJumper={false}
                    />
                  ) : null}
                </div>
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>
  )
}
