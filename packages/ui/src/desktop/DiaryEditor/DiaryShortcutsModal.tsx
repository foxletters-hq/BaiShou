import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, X } from 'lucide-react'
import { Button } from '../Button/Button'
import { Modal } from '../Modal/Modal'
import { SegmentedControl } from '../shared/SegmentedControl'
import {
  INSERT_TIMESTAMP_SHORTCUT_CHORD,
  formatShortcutChordKeys,
  isMacPlatform,
  useDiaryEditorShortcuts
} from './diary-editor-shortcuts'
import styles from './DiaryShortcutsModal.module.css'

export interface DiaryShortcutsModalProps {
  isOpen: boolean
  onClose: () => void
}

type ShortcutSheetCategoryKey = 'general' | 'markdown' | 'editing'

interface ShortcutDisplayItem {
  id: string
  label: string
  /** 支持单组快捷键（如 [['Ctrl', 'B']]）或多组并列组合（如 [['Tab'], ['Shift', 'Tab']]） */
  chords: string[][]
}

interface ShortcutCategorySection {
  key: ShortcutSheetCategoryKey
  title: string
  items: ShortcutDisplayItem[]
}

export const DiaryShortcutsModal: React.FC<DiaryShortcutsModalProps> = ({ isOpen, onClose }) => {
  const { t } = useTranslation()
  const shortcuts = useDiaryEditorShortcuts()
  const isMac = useMemo(() => isMacPlatform(), [])
  const modKey = isMac ? '⌘' : 'Ctrl'
  const [activeCategory, setActiveCategory] = useState<ShortcutSheetCategoryKey>('general')

  useEffect(() => {
    if (!isOpen) {
      setActiveCategory('general')
      return undefined
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  const sections = useMemo<ShortcutCategorySection[]>(
    () => [
      {
        key: 'general',
        title: t('diary.shortcuts_section_general', '常用操作'),
        items: [
          {
            id: 'save',
            label: t('diary.shortcut_in_place_save', '原地保存'),
            chords: [formatShortcutChordKeys(shortcuts.save, isMac, 'save')]
          },
          {
            id: 'undo',
            label: t('diary.toolbar_undo', '撤销'),
            chords: [formatShortcutChordKeys(shortcuts.undo, isMac, 'undo')]
          },
          {
            id: 'redo',
            label: t('diary.toolbar_redo', '重做'),
            chords: [formatShortcutChordKeys(shortcuts.redo, isMac, 'redo')]
          },
          {
            id: 'search',
            label: t('diary.shortcut_search', '查找 / 替换'),
            chords: [formatShortcutChordKeys(shortcuts.search, isMac, 'search')]
          }
        ]
      },
      {
        key: 'markdown',
        title: t('diary.shortcuts_section_markdown', 'Markdown 格式'),
        items: [
          {
            id: 'timestamp',
            label: t('diary.shortcut_timestamp', '插入当前时间戳 (##### HH:mm)'),
            chords: [formatShortcutChordKeys(INSERT_TIMESTAMP_SHORTCUT_CHORD, isMac)]
          },
          {
            id: 'bold',
            label: t('diary.toolbar_bold', '加粗'),
            chords: [formatShortcutChordKeys(shortcuts.bold, isMac, 'bold')]
          },
          {
            id: 'italic',
            label: t('diary.toolbar_italic', '斜体'),
            chords: [formatShortcutChordKeys(shortcuts.italic, isMac, 'italic')]
          },
          {
            id: 'strikethrough',
            label: t('diary.toolbar_strikethrough', '删除线'),
            chords: [formatShortcutChordKeys(shortcuts.strikethrough, isMac, 'strikethrough')]
          },
          {
            id: 'inlineCode',
            label: t('diary.toolbar_code', '行内代码'),
            chords: [formatShortcutChordKeys(shortcuts.inlineCode, isMac, 'inlineCode')]
          },
          {
            id: 'codeBlock',
            label: t('diary.toolbar_code_block', '代码块'),
            chords: [formatShortcutChordKeys(shortcuts.codeBlock, isMac, 'codeBlock')]
          },
          {
            id: 'insertLink',
            label: t('diary.shortcut_link', '插入链接'),
            chords: [formatShortcutChordKeys(shortcuts.insertLink, isMac, 'insertLink')]
          },
          {
            id: 'insertTable',
            label: t('diary.shortcut_table', '插入表格'),
            chords: [formatShortcutChordKeys(shortcuts.insertTable, isMac, 'insertTable')]
          }
        ]
      },
      {
        key: 'editing',
        title: t('diary.shortcuts_section_editing', '排版与交互'),
        items: [
          {
            id: 'continueBlock',
            label: t('diary.shortcut_continue_block', '列表 / 引用自动续行（空行再按退出）'),
            chords: [['Enter']]
          },
          {
            id: 'indent',
            label: t('diary.shortcut_indent', '增加 / 减少缩进'),
            chords: [['Tab'], ['Shift', 'Tab']]
          },
          {
            id: 'openLink',
            label: t('diary.shortcut_open_link', '打开文内链接'),
            chords: [[modKey, t('diary.shortcut_mouse_click', '单击')]]
          }
        ]
      }
    ],
    [isMac, modKey, shortcuts, t]
  )

  const categoryOptions = useMemo(
    () =>
      sections.map((section) => ({
        value: section.key,
        label: `${section.title} (${section.items.length})`
      })),
    [sections]
  )

  const activeSection = sections.find((section) => section.key === activeCategory) ?? sections[0]!

  const handleGoCustomize = () => {
    onClose()
    if (typeof window !== 'undefined') {
      window.location.hash = '#/settings/diary-editor'
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      animation="fade"
      className={styles.shortcutsModal}
      title={
        <div className={styles.headerRow}>
          <span>{t('diary.shortcuts_modal_title', '编辑器快捷键')}</span>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label={t('common.close', '关闭')}
          >
            <X size={16} />
          </button>
        </div>
      }
    >
      <div className={styles.modalBody}>
        <SegmentedControl
          value={activeCategory}
          options={categoryOptions}
          onChange={setActiveCategory}
          stretch
          aria-label={t('diary.shortcuts_modal_title', '编辑器快捷键')}
        />

        <div className={styles.modalListCard}>
          {activeSection.items.map((item) => (
            <div key={item.id} className={styles.shortcutRow}>
              <span className={styles.shortcutLabel}>{item.label}</span>
              <span className={styles.shortcutCapsule}>
                {item.chords.map((chord, chordIdx) => (
                  <React.Fragment key={`${item.id}-chord-${chordIdx}`}>
                    {chordIdx > 0 ? <span className={styles.keySlash}>/</span> : null}
                    <span className={styles.chordGroup}>
                      {chord.map((k, keyIdx) => (
                        <React.Fragment key={`${item.id}-${chordIdx}-${k}-${keyIdx}`}>
                          {keyIdx > 0 ? <span className={styles.keyPlus}>+</span> : null}
                          <kbd className={styles.kbd}>{k}</kbd>
                        </React.Fragment>
                      ))}
                    </span>
                  </React.Fragment>
                ))}
              </span>
            </div>
          ))}
        </div>

        <div className={styles.modalFooter}>
          <Button type="button" variant="outlined" size="small" onClick={handleGoCustomize}>
            <span>{t('diary.shortcuts_go_customize', '前往自定义快捷键')}</span>
            <ArrowRight size={14} aria-hidden />
          </Button>
        </div>
      </div>
    </Modal>
  )
}
