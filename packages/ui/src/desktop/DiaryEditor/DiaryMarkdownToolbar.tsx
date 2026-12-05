import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Code,
  FileCode,
  Image as ImageIcon,
  Keyboard,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Quote,
  Redo2,
  Table,
  Undo2
} from 'lucide-react'
import type { DiaryCmMarkdownMark } from '../../shared/diary-codemirror/types'
import {
  INSERT_TIMESTAMP_SHORTCUT_CHORD,
  formatShortcutChordText,
  isMacPlatform,
  useDiaryEditorShortcuts
} from './diary-editor-shortcuts'
import { DiaryShortcutsModal } from './DiaryShortcutsModal'
import styles from './DiaryMarkdownToolbar.module.css'

export interface DiaryMarkdownToolbarProps {
  onInsertText: (prefix: string, suffix?: string) => void
  onToggleLinePrefix?: (prefix: string) => void
  onInsertCodeBlock?: () => void
  onInsertTimestamp?: () => void
  onInsertLink?: () => void
  onInsertTable?: () => void
  onInsertHorizontalRule?: () => void
  onUndo: () => void
  onRedo: () => void
  onToggleMark: (marker: DiaryCmMarkdownMark) => void
  onPickImages?: () => void
  pickingImages?: boolean
}

const SCROLL_STEP_PX = 160

function ToolbarDivider() {
  return <span className={styles.toolbarDivider} aria-hidden />
}

export const DiaryMarkdownToolbar = React.memo(function DiaryMarkdownToolbar({
  onInsertText,
  onToggleLinePrefix,
  onInsertCodeBlock,
  onInsertTimestamp,
  onInsertLink,
  onInsertTable,
  onInsertHorizontalRule,
  onUndo,
  onRedo,
  onToggleMark,
  onPickImages,
  pickingImages = false
}: DiaryMarkdownToolbarProps) {
  const { t } = useTranslation()
  const viewportRef = useRef<HTMLDivElement>(null)
  const [canScrollLeft, setCanScrollLeft] = useState(false)
  const [canScrollRight, setCanScrollRight] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const shortcuts = useDiaryEditorShortcuts()
  const isMac = useMemo(() => isMacPlatform(), [])

  const handleLinePrefix = useCallback(
    (prefix: string) => {
      if (onToggleLinePrefix) {
        onToggleLinePrefix(prefix)
      } else {
        onInsertText(prefix)
      }
    },
    [onToggleLinePrefix, onInsertText]
  )

  const handleTimestamp = useCallback(() => {
    if (onInsertTimestamp) {
      onInsertTimestamp()
      return
    }
    const now = new Date()
    const hh = String(now.getHours()).padStart(2, '0')
    const mm = String(now.getMinutes()).padStart(2, '0')
    onInsertText(`##### ${hh}:${mm}\n`)
  }, [onInsertTimestamp, onInsertText])

  const handleCodeBlock = useCallback(() => {
    if (onInsertCodeBlock) {
      onInsertCodeBlock()
    } else {
      onInsertText('```\n', '\n```')
    }
  }, [onInsertCodeBlock, onInsertText])

  const handleLink = useCallback(() => {
    if (onInsertLink) {
      onInsertLink()
    } else {
      onInsertText('[', '](https://)')
    }
  }, [onInsertLink, onInsertText])

  const handleTable = useCallback(() => {
    if (onInsertTable) {
      onInsertTable()
    } else {
      const col1 = t('diary.table_default_col_1', '列 1')
      const col2 = t('diary.table_default_col_2', '列 2')
      onInsertText(`\n| ${col1} | ${col2} |\n| --- | --- |\n|  |  |\n`)
    }
  }, [onInsertTable, onInsertText, t])

  const handleHorizontalRule = useCallback(() => {
    if (onInsertHorizontalRule) {
      onInsertHorizontalRule()
    } else {
      onInsertText('\n\n---\n')
    }
  }, [onInsertHorizontalRule, onInsertText])

  const updateScrollAffordance = useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const maxScroll = viewport.scrollWidth - viewport.clientWidth
    if (maxScroll <= 2) {
      setCanScrollLeft(false)
      setCanScrollRight(false)
      return
    }
    setCanScrollLeft(viewport.scrollLeft > 2)
    setCanScrollRight(maxScroll - viewport.scrollLeft > 2)
  }, [])

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return

    updateScrollAffordance()

    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateScrollAffordance) : null
    observer?.observe(viewport)
    if (viewport.firstElementChild) {
      observer?.observe(viewport.firstElementChild)
    }

    window.addEventListener('resize', updateScrollAffordance)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', updateScrollAffordance)
    }
  }, [updateScrollAffordance])

  const scrollToolbar = useCallback((direction: -1 | 1) => {
    viewportRef.current?.scrollBy({ left: direction * SCROLL_STEP_PX, behavior: 'smooth' })
  }, [])

  const showScrollControls = canScrollLeft || canScrollRight
  const timestampChordText = formatShortcutChordText(INSERT_TIMESTAMP_SHORTCUT_CHORD, isMac)

  return (
    <div className={styles.toolbar} data-diary-markdown-toolbar>
      {showScrollControls ? (
        <button
          type="button"
          className={styles.scrollBtn}
          onClick={() => scrollToolbar(-1)}
          disabled={!canScrollLeft}
          title={t('diary.toolbar_scroll_left', '向左滚动工具栏')}
          aria-label={t('diary.toolbar_scroll_left', '向左滚动工具栏')}
        >
          <ChevronLeft className={styles.scrollIcon} />
        </button>
      ) : null}

      <div ref={viewportRef} className={styles.viewport} onScroll={updateScrollAffordance}>
        <div className={styles.scroll}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnTimestamp}`}
            onClick={handleTimestamp}
            title={`${t('diary.toolbar_insert_timestamp', '插入当前时间戳 · ##### HH:mm')} (${timestampChordText})`}
            aria-label={t('diary.toolbar_insert_timestamp_short', '插入时间戳')}
          >
            <Clock className={styles.icon} />
            <span className={styles.timestampLabel}>
              {t('diary.toolbar_timestamp_label', '时间戳')}
            </span>
          </button>

          <button
            type="button"
            className={styles.btn}
            onClick={onPickImages}
            disabled={!onPickImages || pickingImages}
            title={t('diary.toolbar_insert_image', '插入图片')}
            aria-label={t('diary.toolbar_insert_image', '插入图片')}
          >
            <ImageIcon className={styles.icon} />
          </button>

          <button
            type="button"
            className={`${styles.btn} ${styles.hash}`}
            onClick={() => onInsertText('#')}
            title={t('diary.toolbar_insert_tag', '插入标签')}
            aria-label={t('diary.toolbar_insert_tag', '插入标签')}
          >
            #
          </button>

          <ToolbarDivider />

          <button
            type="button"
            className={styles.btn}
            onClick={onUndo}
            title={`${t('diary.toolbar_undo', '撤销')} (${formatShortcutChordText(shortcuts.undo, isMac, 'undo')})`}
            aria-label={t('diary.toolbar_undo', '撤销')}
          >
            <Undo2 className={styles.icon} />
          </button>

          <button
            type="button"
            className={styles.btn}
            onClick={onRedo}
            title={`${t('diary.toolbar_redo', '重做')} (${formatShortcutChordText(shortcuts.redo, isMac, 'redo')})`}
            aria-label={t('diary.toolbar_redo', '重做')}
          >
            <Redo2 className={styles.icon} />
          </button>

          <ToolbarDivider />

          <button
            type="button"
            className={`${styles.btn} ${styles.btnHeading}`}
            onClick={() => handleLinePrefix('# ')}
            title={t('diary.toolbar_insert_h1', '一级标题')}
            aria-label={t('diary.toolbar_insert_h1', '一级标题')}
          >
            H1
          </button>

          <button
            type="button"
            className={`${styles.btn} ${styles.btnHeading}`}
            onClick={() => handleLinePrefix('## ')}
            title={t('diary.toolbar_insert_h2', '二级标题')}
            aria-label={t('diary.toolbar_insert_h2', '二级标题')}
          >
            H2
          </button>

          <button
            type="button"
            className={`${styles.btn} ${styles.btnHeading}`}
            onClick={() => handleLinePrefix('### ')}
            title={t('diary.toolbar_insert_h3', '三级标题')}
            aria-label={t('diary.toolbar_insert_h3', '三级标题')}
          >
            H3
          </button>

          <ToolbarDivider />

          <button
            type="button"
            className={`${styles.btn} ${styles.btnMark}`}
            onClick={() => onToggleMark('**')}
            title={`${t('diary.toolbar_bold', '加粗')} (${formatShortcutChordText(shortcuts.bold, isMac, 'bold')})`}
            aria-label={t('diary.toolbar_bold', '加粗')}
          >
            B
          </button>

          <button
            type="button"
            className={`${styles.btn} ${styles.btnMark} ${styles.italic}`}
            onClick={() => onToggleMark('*')}
            title={`${t('diary.toolbar_italic', '斜体')} (${formatShortcutChordText(shortcuts.italic, isMac, 'italic')})`}
            aria-label={t('diary.toolbar_italic', '斜体')}
          >
            I
          </button>

          <button
            type="button"
            className={`${styles.btn} ${styles.btnMark} ${styles.strike}`}
            onClick={() => onToggleMark('~~')}
            title={`${t('diary.toolbar_strikethrough', '删除线')} (${formatShortcutChordText(shortcuts.strikethrough, isMac, 'strikethrough')})`}
            aria-label={t('diary.toolbar_strikethrough', '删除线')}
          >
            S
          </button>

          <button
            type="button"
            className={styles.btn}
            onClick={() => onToggleMark('`')}
            title={`${t('diary.toolbar_code', '行内代码')} (${formatShortcutChordText(shortcuts.inlineCode, isMac, 'inlineCode')})`}
            aria-label={t('diary.toolbar_code', '行内代码')}
          >
            <Code className={styles.icon} />
          </button>

          <button
            type="button"
            className={styles.btn}
            onClick={handleLink}
            title={`${t('diary.shortcut_link', '插入链接')} (${formatShortcutChordText(shortcuts.insertLink, isMac, 'insertLink')})`}
            aria-label={t('diary.shortcut_link', '插入链接')}
          >
            <Link2 className={styles.icon} />
          </button>

          <ToolbarDivider />

          <button
            type="button"
            className={styles.btn}
            onClick={() => handleLinePrefix('- ')}
            title={t('diary.toolbar_list', '无序列表')}
            aria-label={t('diary.toolbar_list', '无序列表')}
          >
            <List className={styles.icon} />
          </button>

          <button
            type="button"
            className={styles.btn}
            onClick={() => handleLinePrefix('1. ')}
            title={t('diary.toolbar_ordered_list', '有序列表')}
            aria-label={t('diary.toolbar_ordered_list', '有序列表')}
          >
            <ListOrdered className={styles.icon} />
          </button>

          <button
            type="button"
            className={styles.btn}
            onClick={() => handleLinePrefix('- [ ] ')}
            title={t('diary.toolbar_todo_list', '待办列表')}
            aria-label={t('diary.toolbar_todo_list', '待办列表')}
          >
            <ListTodo className={styles.icon} />
          </button>

          <button
            type="button"
            className={styles.btn}
            onClick={() => handleLinePrefix('> ')}
            title={t('diary.toolbar_quote', '引用')}
            aria-label={t('diary.toolbar_quote', '引用')}
          >
            <Quote className={styles.icon} />
          </button>

          <button
            type="button"
            className={styles.btn}
            onClick={handleCodeBlock}
            title={`${t('diary.toolbar_code_block', '代码块')} (${formatShortcutChordText(shortcuts.codeBlock, isMac, 'codeBlock')})`}
            aria-label={t('diary.toolbar_code_block', '代码块')}
          >
            <FileCode className={styles.icon} />
          </button>

          <button
            type="button"
            className={styles.btn}
            onClick={handleTable}
            title={`${t('diary.shortcut_table', '插入表格')} (${formatShortcutChordText(shortcuts.insertTable, isMac, 'insertTable')})`}
            aria-label={t('diary.shortcut_table', '插入表格')}
          >
            <Table className={styles.icon} />
          </button>

          <button
            type="button"
            className={styles.btn}
            onClick={handleHorizontalRule}
            title={t('diary.toolbar_hr', '插入分割线')}
            aria-label={t('diary.toolbar_hr', '插入分割线')}
          >
            <Minus className={styles.icon} />
          </button>
        </div>
      </div>

      {showScrollControls ? (
        <button
          type="button"
          className={styles.scrollBtn}
          onClick={() => scrollToolbar(1)}
          disabled={!canScrollRight}
          title={t('diary.toolbar_scroll_right', '向右滚动工具栏')}
          aria-label={t('diary.toolbar_scroll_right', '向右滚动工具栏')}
        >
          <ChevronRight className={styles.scrollIcon} />
        </button>
      ) : null}

      <button
        type="button"
        className={`${styles.btn} ${styles.shortcutTriggerBtn}`}
        onClick={() => setShortcutsOpen(true)}
        title={t('diary.toolbar_shortcuts', '快捷键说明')}
        aria-label={t('diary.toolbar_shortcuts', '快捷键说明')}
      >
        <Keyboard className={styles.icon} />
        <span className={styles.shortcutTriggerLabel}>
          {t('diary.toolbar_shortcuts_short', '快捷键')}
        </span>
      </button>

      <DiaryShortcutsModal isOpen={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  )
})
