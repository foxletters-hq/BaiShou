import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, RotateCcw } from 'lucide-react'
import {
  Button,
  DEFAULT_DIARY_EDITOR_SHORTCUTS,
  eventToShortcutChord,
  formatShortcutChordKeys,
  HelpTooltip,
  Modal,
  SegmentedControl,
  useToast,
  type DiaryEditorShortcutActionId,
  type DiaryEditorShortcutsMap
} from '@baishou/ui'
import styles from './DiaryEditorSettingsPane.module.css'

const NON_MODIFIER_KEYS = new Set(['Control', 'Meta', 'Alt', 'Shift', 'CapsLock', 'OS'])

type ShortcutCategoryKey = 'general' | 'markdown'

const GENERAL_SHORTCUT_IDS: DiaryEditorShortcutActionId[] = ['save', 'undo', 'redo', 'search']
const MARKDOWN_SHORTCUT_IDS: DiaryEditorShortcutActionId[] = [
  'bold',
  'italic',
  'strikethrough',
  'inlineCode',
  'codeBlock',
  'insertLink',
  'insertTable'
]

export interface DiaryEditorShortcutsModalProps {
  isOpen: boolean
  onClose: () => void
  isMac: boolean
  shortcuts: DiaryEditorShortcutsMap
  conflicts: Partial<Record<DiaryEditorShortcutActionId, DiaryEditorShortcutActionId[]>>
  hasCustomShortcuts: boolean
  onSetShortcut: (id: DiaryEditorShortcutActionId, chord: string) => void
  onResetShortcut: (id: DiaryEditorShortcutActionId) => void
  onResetAll: () => void
}

export const DiaryEditorShortcutsModal: React.FC<DiaryEditorShortcutsModalProps> = ({
  isOpen,
  onClose,
  isMac,
  shortcuts,
  conflicts,
  hasCustomShortcuts,
  onSetShortcut,
  onResetShortcut,
  onResetAll
}) => {
  const { t } = useTranslation()
  const toast = useToast()
  const [activeCategory, setActiveCategory] = useState<ShortcutCategoryKey>('general')
  const [recordingId, setRecordingId] = useState<DiaryEditorShortcutActionId | null>(null)

  useEffect(() => {
    if (!isOpen) {
      setRecordingId(null)
    }
  }, [isOpen])

  const actionLabels = useMemo<Record<DiaryEditorShortcutActionId, string>>(
    () => ({
      save: t('diary.shortcut_in_place_save', '原地保存'),
      undo: t('diary.toolbar_undo', '撤销'),
      redo: t('diary.toolbar_redo', '重做'),
      search: t('diary.shortcut_search', '查找 / 替换'),
      bold: t('diary.toolbar_bold', '加粗'),
      italic: t('diary.toolbar_italic', '斜体'),
      strikethrough: t('diary.toolbar_strikethrough', '删除线'),
      inlineCode: t('diary.toolbar_code', '行内代码'),
      codeBlock: t('diary.toolbar_code_block', '代码块'),
      insertLink: t('diary.shortcut_link', '插入链接'),
      insertTable: t('diary.shortcut_table', '插入表格')
    }),
    [t]
  )

  const handleClose = useCallback(() => {
    setRecordingId(null)
    onClose()
  }, [onClose])

  useEffect(() => {
    if (!isOpen) return

    const handleCaptureKeyDown = (event: KeyboardEvent) => {
      if (!recordingId) {
        if (event.key === 'Escape') {
          event.preventDefault()
          handleClose()
        }
        return
      }

      event.preventDefault()
      event.stopPropagation()

      if (event.key === 'Escape') {
        setRecordingId(null)
        return
      }
      if (NON_MODIFIER_KEYS.has(event.key)) {
        return
      }

      const chord = eventToShortcutChord(event, isMac)
      if (!chord) {
        toast.showWarning(
          t(
            'settings.diary_editor_shortcut_need_modifier',
            '请搭配 Ctrl / Cmd / Alt 修饰键，或使用 F1–F12 功能键'
          )
        )
        return
      }

      onSetShortcut(recordingId, chord)
      setRecordingId(null)
    }

    const handleBlur = () => setRecordingId(null)

    window.addEventListener('keydown', handleCaptureKeyDown, true)
    window.addEventListener('blur', handleBlur)
    return () => {
      window.removeEventListener('keydown', handleCaptureKeyDown, true)
      window.removeEventListener('blur', handleBlur)
    }
  }, [handleClose, isMac, isOpen, onSetShortcut, recordingId, t, toast])

  const conflictCount = Object.keys(conflicts).length
  const generalHasConflict = GENERAL_SHORTCUT_IDS.some((id) => (conflicts[id]?.length ?? 0) > 0)
  const markdownHasConflict = MARKDOWN_SHORTCUT_IDS.some((id) => (conflicts[id]?.length ?? 0) > 0)
  const activeItems = activeCategory === 'general' ? GENERAL_SHORTCUT_IDS : MARKDOWN_SHORTCUT_IDS

  const categoryOptions = useMemo(
    () => [
      {
        value: 'general' as const,
        label: (
          <span className={styles.segmentOptionLabel}>
            <span>{`${t('diary.shortcuts_section_general', '常用操作')} (${GENERAL_SHORTCUT_IDS.length})`}</span>
            {generalHasConflict ? <span className={styles.segmentConflictDot} aria-hidden /> : null}
          </span>
        )
      },
      {
        value: 'markdown' as const,
        label: (
          <span className={styles.segmentOptionLabel}>
            <span>{`${t('diary.shortcuts_section_markdown', 'Markdown 格式')} (${MARKDOWN_SHORTCUT_IDS.length})`}</span>
            {markdownHasConflict ? (
              <span className={styles.segmentConflictDot} aria-hidden />
            ) : null}
          </span>
        )
      }
    ],
    [generalHasConflict, markdownHasConflict, t]
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      animation="fade"
      className={styles.shortcutsModal}
      title={
        <div className={styles.modalHeaderTitle}>
          <span>{t('settings.diary_editor_shortcuts_title', '编辑器快捷键')}</span>
          <HelpTooltip
            size={14}
            content={t(
              'settings.diary_editor_shortcuts_help',
              '点击右侧快捷键按钮后按下新的组合键即可修改（需包含 Ctrl / Cmd / Alt 修饰键或使用 F1–F12），按 Esc 取消录制。修改后会立即在日记编辑器中生效。'
            )}
          />
        </div>
      }
    >
      <div className={styles.modalBody}>
        <SegmentedControl
          value={activeCategory}
          options={categoryOptions}
          onChange={(next) => {
            setRecordingId(null)
            setActiveCategory(next)
          }}
          stretch
          aria-label={t('settings.diary_editor_shortcuts_title', '编辑器快捷键')}
        />

        {conflictCount > 0 ? (
          <div className={styles.conflictBanner} role="status">
            <AlertTriangle size={16} className={styles.conflictBannerIcon} aria-hidden />
            <span>
              {t(
                'settings.diary_editor_shortcuts_conflict_banner',
                '检测到多组动作使用了相同的快捷键，按下时将仅触发其中一项，建议调整冲突项。'
              )}
            </span>
          </div>
        ) : null}

        <div className={styles.modalListCard}>
          {activeItems.map((id) => {
            const isRecording = recordingId === id
            const isCustomized = shortcuts[id] !== DEFAULT_DIARY_EDITOR_SHORTCUTS[id]
            const rowConflicts = conflicts[id]
            const hasConflict = Boolean(rowConflicts && rowConflicts.length > 0)
            const keys = formatShortcutChordKeys(shortcuts[id], isMac, id)
            const conflictNames = (rowConflicts || [])
              .map((otherId) => actionLabels[otherId])
              .join('、')

            return (
              <div
                key={id}
                className={`${styles.shortcutRow} ${hasConflict ? styles.shortcutRowConflict : ''}`}
              >
                <div className={styles.shortcutInfo}>
                  <div className={styles.shortcutTitleLine}>
                    <span className={styles.shortcutTitle}>{actionLabels[id]}</span>
                    {isCustomized ? (
                      <span className={styles.customizedBadge}>
                        {t('settings.diary_editor_shortcut_customized', '已自定义')}
                      </span>
                    ) : null}
                  </div>
                  {hasConflict ? (
                    <span className={styles.conflictHint}>
                      {t(
                        'settings.diary_editor_shortcut_conflict_with',
                        '与「{{names}}」快捷键冲突',
                        { names: conflictNames }
                      )}
                    </span>
                  ) : null}
                </div>

                <div className={styles.shortcutControls}>
                  {isCustomized ? (
                    <button
                      type="button"
                      className={styles.resetIconBtn}
                      onClick={() => {
                        if (recordingId === id) setRecordingId(null)
                        onResetShortcut(id)
                      }}
                      title={t('settings.restore_default', '恢复默认')}
                      aria-label={t('settings.restore_default', '恢复默认')}
                    >
                      <RotateCcw size={14} />
                    </button>
                  ) : null}

                  <button
                    type="button"
                    className={[
                      styles.recorderBtn,
                      isRecording ? styles.recorderBtnRecording : '',
                      hasConflict && !isRecording ? styles.recorderBtnConflict : ''
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => setRecordingId(isRecording ? null : id)}
                    aria-pressed={isRecording}
                  >
                    {isRecording ? (
                      <span>
                        {t('settings.diary_editor_shortcut_recording', '按下组合键 · Esc 取消')}
                      </span>
                    ) : (
                      keys.map((k, idx) => (
                        <React.Fragment key={`${id}-${k}-${idx}`}>
                          {idx > 0 ? <span className={styles.keyPlus}>+</span> : null}
                          <kbd className={styles.kbd}>{k}</kbd>
                        </React.Fragment>
                      ))
                    )}
                  </button>
                </div>
              </div>
            )
          })}
        </div>

        <p className={styles.builtinNoteText}>
          {t(
            'settings.diary_editor_shortcuts_builtin_note',
            '插入时间戳（Ctrl/Cmd+Alt+T）、列表自动续行（Enter）、缩进调整（Tab / Shift+Tab）与文内链接跳转（Ctrl/Cmd+单击）保持编辑器内置行为，无需额外配置。'
          )}
        </p>

        <div className={styles.modalFooter}>
          <Button
            type="button"
            variant="outlined"
            size="small"
            disabled={!hasCustomShortcuts}
            onClick={() => {
              setRecordingId(null)
              onResetAll()
            }}
          >
            {t('settings.diary_editor_shortcuts_reset_all', '恢复默认快捷键')}
          </Button>
          <Button type="button" variant="elevated" size="small" onClick={handleClose}>
            {t('common.done', '完成')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
