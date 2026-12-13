import React, { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, RotateCcw, X } from 'lucide-react'
import { Modal } from '@baishou/ui/desktop/Modal/Modal'
import { SIDEBAR_NAV_GROUPS, buildSidebarNavItems, type SidebarNavId } from './sidebar-nav-catalog'
import styles from './SidebarManageModal.module.css'

interface SidebarManageModalProps {
  isOpen: boolean
  hiddenItems: string[]
  onClose: () => void
  onToggle: (id: SidebarNavId) => void
  onRestoreDefaults: () => void
}

export const SidebarManageModal: React.FC<SidebarManageModalProps> = ({
  isOpen,
  hiddenItems,
  onClose,
  onToggle,
  onRestoreDefaults
}) => {
  const { t } = useTranslation()
  const titleId = useId()
  const descId = useId()
  const allItems = buildSidebarNavItems(t)
  const hiddenSet = new Set(hiddenItems)

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      closeOnOverlayClick
      animation="fade"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      className={styles.modal}
      zIndex={1200}
    >
      <div className={styles.modalShell}>
        <header className={styles.header}>
          <div className={styles.headerText}>
            <h2 id={titleId} className={styles.headerTitle}>
              {t('sidebar.manage_title', '自定义侧边栏')}
            </h2>
            <p id={descId} className={styles.headerDesc}>
              {t(
                'sidebar.manage_hint',
                '勾选要固定在日记区左侧的入口，分组与系统设置一致。未勾选的项仍可通过底部「设置」访问。'
              )}
            </p>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label={t('titlebar.close', '关闭')}
            title={t('titlebar.close', '关闭')}
          >
            <X size={16} strokeWidth={2} aria-hidden />
          </button>
        </header>

        <div className={styles.scrollArea}>
          <div className={styles.groupList}>
            {SIDEBAR_NAV_GROUPS.map((group) => {
              const validIds = group.itemIds.filter((id) => Boolean(allItems[id]))
              if (validIds.length === 0) return null
              return (
                <section key={group.key} className={styles.groupSection}>
                  <h3 className={styles.groupTitle}>{t(group.labelKey, group.defaultLabel)}</h3>
                  <div className={styles.optionGrid}>
                    {validIds.map((id) => {
                      const item = allItems[id]
                      const visible = !hiddenSet.has(id)
                      return (
                        <button
                          key={id}
                          type="button"
                          role="checkbox"
                          aria-checked={visible}
                          className={`${styles.option} ${visible ? styles.optionActive : ''}`}
                          onClick={() => onToggle(id)}
                        >
                          <span className={styles.optionLeading}>
                            <span className={styles.optionIconBadge} aria-hidden>
                              {item.icon}
                            </span>
                            <span className={styles.optionLabel}>{item.label}</span>
                          </span>
                          <span className={styles.checkBadge} aria-hidden>
                            <Check size={11} strokeWidth={2.75} className={styles.checkIcon} />
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </section>
              )
            })}
          </div>
        </div>

        <footer className={styles.footer}>
          <button type="button" className={styles.resetBtn} onClick={onRestoreDefaults}>
            <RotateCcw size={14} strokeWidth={2} aria-hidden />
            <span>{t('sidebar.restore_defaults', '恢复默认')}</span>
          </button>
          <button type="button" className={styles.doneBtn} onClick={onClose}>
            {t('common.done', '完成')}
          </button>
        </footer>
      </div>
    </Modal>
  )
}
