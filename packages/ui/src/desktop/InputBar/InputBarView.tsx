import React, { useCallback, useMemo, useRef, useState } from 'react'
import styles from './InputBar.module.css'
import { motion } from 'framer-motion'
import type { useInputBar } from './useInputBar'
import { AnchoredContextMenu } from '../ContextMenu/AnchoredContextMenu'
import {
  getContextMenuBoundsForAnchor,
  type ContextMenuBounds
} from '../ContextMenu/context-menu-placement.util'
import { getInputBarTextareaMinHeight } from './useInputBarExpand'
import { InputBarSkillEditor } from './InputBarSkillEditor'
import { InputBarAttachmentStrip } from './InputBarAttachmentStrip'
import { FileMentionPicker } from './FileMentionPicker'
import { SkillSlashPicker } from './SkillSlashPicker'
import { ArrowRight, Plus } from 'lucide-react'
import { resolveInputBarPrimaryAction } from '../../shared/input-bar-primary-action.util'
import { shouldAcceptAttachmentDrag } from './input-bar-drop.util'
import { buildInputBarPlusMenuItems, buildInputBarSkillMenuItems } from './input-bar-menus.util'
import {
  buildComposerContextMenuState,
  InputBarComposerContextMenu,
  type ComposerContextMenuState
} from './InputBarComposerContextMenu'
import { collectClipboardImageFiles, fileToChatAttachment } from './input-bar-attachment.util'
import { insertPlainTextIntoComposer } from './input-bar-clipboard.util'

type InputBarViewModel = ReturnType<typeof useInputBar>

type MenuAnchorState = {
  x: number
  y: number
  bounds: ContextMenuBounds
}

export function InputBarView({ vm }: { vm: InputBarViewModel }) {
  const {
    t,
    text,
    attachments,
    setAttachments,
    editorRef,
    composerSyncKey,
    composerSyncHtml,
    handleComposerSnapshot,
    handleSend,
    handleKeyDown,
    fileInputRef,
    addAttachments,
    handlePickFiles,
    handleNativeWebFileChange,
    handleAttachmentDrop,
    attachmentIntake,
    composerBlocked = false,
    handlePaste,
    onOpenFileRef,
    skillPickerOpen,
    closeSkillPicker,
    slashPickerEntries,
    skillPickerIndex,
    setSkillPickerIndex,
    mentionPickerOpen,
    closeMentionPicker,
    mentionPickerEntries,
    mentionPickerIndex,
    setMentionPickerIndex,
    applyFileMention,
    fileRefs,
    applyShortcut,
    armCreateSkillChip,
    skillRefs,
    toggleSearchMode,
    handlePromptShortcut,
    localizedShortcuts,
    isLoading,
    allowSendWhileLoading = false,
    isSending,
    onStop,
    onRecall,
    onOpenTools,
    searchMode,
    ttsMode,
    onToggleTtsMode,
    bottomLeading,
    bottomTrailing,
    footer,
    sendIconSize = 16,
    minRows = 1
  } = vm

  const translateLabel = useCallback(
    (key: string, fallback?: string) => String(t(key, fallback ?? '')),
    [t]
  )

  const textareaMinHeight = getInputBarTextareaMinHeight(minRows)
  const inputWrapperRef = useRef<HTMLDivElement>(null)
  const [dropActive, setDropActive] = useState(false)
  const [composerMenu, setComposerMenu] = useState<ComposerContextMenuState | null>(null)

  const clearDropActive = useCallback(() => setDropActive(false), [])
  const closeComposerMenu = useCallback(() => setComposerMenu(null), [])

  const safeAddAttachments = useCallback(
    async (files: File[]) => {
      if (!files.length) return
      if (typeof addAttachments === 'function') {
        await addAttachments(files)
        return
      }
      if (typeof setAttachments === 'function') {
        const converted = await Promise.all(files.map(fileToChatAttachment))
        if (converted.length > 0) {
          setAttachments((prev) => [...prev, ...converted])
        }
      }
    },
    [addAttachments, setAttachments]
  )

  const safeHandlePaste = useCallback(
    (e: React.ClipboardEvent<HTMLDivElement>) => {
      if (typeof handlePaste === 'function') {
        handlePaste(e)
        return
      }
      const clipboardData = e.clipboardData
      if (!clipboardData) return
      const imageFiles = collectClipboardImageFiles(clipboardData)
      if (imageFiles.length > 0) {
        e.preventDefault()
        void safeAddAttachments(imageFiles)
        return
      }
      e.preventDefault()
      const plain = clipboardData.getData('text/plain')
      if (!plain) return
      const inserted =
        typeof document !== 'undefined' &&
        typeof document.execCommand === 'function' &&
        document.execCommand('insertText', false, plain)
      if (!inserted) {
        insertPlainTextIntoComposer(e.currentTarget, plain)
        e.currentTarget.dispatchEvent(new Event('input', { bubbles: true }))
      }
    },
    [handlePaste, safeAddAttachments]
  )

  const handleComposerContextMenu = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const nextState = buildComposerContextMenuState(e, editorRef.current)
      if (nextState) {
        setPlusMenu(null)
        setComposerMenu(nextState)
      }
    },
    [editorRef]
  )

  const handleDragOverCapture = useCallback(
    (e: React.DragEvent) => {
      if (!shouldAcceptAttachmentDrag(e.dataTransfer, attachmentIntake)) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'copy'
      setDropActive(true)
    },
    [attachmentIntake]
  )

  const handleDragLeaveCapture = useCallback((e: React.DragEvent) => {
    const next = e.relatedTarget as Node | null
    if (next && e.currentTarget.contains(next)) return
    setDropActive(false)
  }, [])

  const handleDropCapture = useCallback(
    (e: React.DragEvent) => {
      if (!shouldAcceptAttachmentDrag(e.dataTransfer, attachmentIntake)) return
      e.preventDefault()
      e.stopPropagation()
      clearDropActive()
      void handleAttachmentDrop(e.dataTransfer)
    },
    [attachmentIntake, clearDropActive, handleAttachmentDrop]
  )

  const [plusMenu, setPlusMenu] = useState<MenuAnchorState | null>(null)
  const plusMenuOpen = plusMenu != null

  const closePlusMenu = useCallback(() => setPlusMenu(null), [])

  const openPlusMenu = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    const anchor = e.currentTarget
    const rect = anchor.getBoundingClientRect()
    const bounds = getContextMenuBoundsForAnchor(anchor)
    setComposerMenu(null)
    setPlusMenu((prev) =>
      prev
        ? null
        : {
            x: rect.left + 10,
            y: rect.top - 14,
            bounds
          }
    )
    requestAnimationFrame(() => anchor.blur())
  }, [])

  const skillSubmenuItems = useMemo(
    () =>
      buildInputBarSkillMenuItems({
        t: translateLabel,
        localizedShortcuts,
        handlePromptShortcut,
        armCreateSkillChip,
        applyShortcut
      }),
    [translateLabel, localizedShortcuts, handlePromptShortcut, armCreateSkillChip, applyShortcut]
  )

  const slashPickerItems = useMemo(
    () =>
      slashPickerEntries.map((entry) => ({
        id: entry.id,
        name: entry.name,
        description: entry.description,
        badgeLabel: entry.isBuiltin ? t('shortcut.builtin_tag', '内置') : undefined,
        iconKind:
          entry.kind === 'create'
            ? ('create' as const)
            : entry.skill?.source === 'workspace'
              ? ('workspace' as const)
              : ('software' as const),
        onSelect: () => {
          if (entry.kind === 'create') armCreateSkillChip()
          else if (entry.skill) applyShortcut(entry.skill)
        }
      })),
    [slashPickerEntries, armCreateSkillChip, applyShortcut, t]
  )

  const plusMenuItems = useMemo(
    () =>
      buildInputBarPlusMenuItems({
        t: translateLabel,
        handlePickFiles,
        skillSubmenuItems,
        onRecall,
        searchMode,
        toggleSearchMode,
        ttsMode,
        onToggleTtsMode,
        onOpenTools
      }),
    [
      translateLabel,
      handlePickFiles,
      skillSubmenuItems,
      onRecall,
      searchMode,
      toggleSearchMode,
      ttsMode,
      onToggleTtsMode,
      onOpenTools
    ]
  )

  const placeholder =
    skillRefs.length > 0
      ? t('shortcut.skill_ref_placeholder', '补充说明（可选）…')
      : (vm.placeholder ?? t('agent.chat.input_hint', 'Type a message… Shift+Enter for new line'))

  const mentionPickerItems = useMemo(
    () =>
      mentionPickerEntries.map((entry) => ({
        id: entry.id,
        path: entry.path,
        group: entry.group,
        onSelect: () => applyFileMention(entry.path)
      })),
    [applyFileMention, mentionPickerEntries]
  )

  const canSend = Boolean(
    text.trim() || attachments.length > 0 || skillRefs.length > 0 || fileRefs.length > 0
  )
  const primaryAction = resolveInputBarPrimaryAction({
    isLoading,
    canSend,
    allowSendWhileLoading,
    hasStopHandler: Boolean(onStop)
  })
  const sendDisabled = isSending || !canSend || (isLoading && !allowSendWhileLoading)

  return (
    <div
      className={styles.containerMask}
      data-desktop-input-bar
      onDragOverCapture={handleDragOverCapture}
      onDragLeaveCapture={handleDragLeaveCapture}
      onDropCapture={handleDropCapture}
      style={
        {
          ['--input-bar-textarea-min-height' as string]: `${textareaMinHeight}px`
        } as React.CSSProperties
      }
    >
      <input
        type="file"
        multiple
        ref={fileInputRef}
        onChange={handleNativeWebFileChange}
        style={{ display: 'none' }}
      />
      <div className={styles.constrainedBox}>
        {skillPickerOpen && slashPickerItems.length > 0 ? (
          <SkillSlashPicker
            items={slashPickerItems}
            selectedIndex={skillPickerIndex}
            onSelectIndex={setSkillPickerIndex}
            onClose={closeSkillPicker}
          />
        ) : null}
        {mentionPickerOpen ? (
          <FileMentionPicker
            items={mentionPickerItems}
            selectedIndex={mentionPickerIndex}
            onSelectIndex={setMentionPickerIndex}
            onClose={closeMentionPicker}
            emptyHint={t('agent.chat.file_mention_empty', '输入文件名以搜索文件')}
          />
        ) : null}

        <div
          className={`${styles.composerShell}${footer ? ` ${styles.composerShellWithFooter}` : ''}${dropActive ? ` ${styles.composerShellDropActive}` : ''}`}
        >
          <div className={styles.inputCard}>
            <InputBarAttachmentStrip
              attachments={attachments}
              onRemove={(id) => setAttachments((prev) => prev.filter((p) => p.id !== id))}
            />
            <div className={styles.topRow}>
              <div
                className={styles.inputWrapper}
                ref={inputWrapperRef}
                onContextMenu={handleComposerContextMenu}
              >
                <InputBarSkillEditor
                  editorRef={editorRef}
                  syncKey={composerSyncKey}
                  syncHtml={composerSyncHtml}
                  syncPlainText={text}
                  placeholder={placeholder}
                  minRows={minRows}
                  onSnapshot={handleComposerSnapshot}
                  onKeyDown={handleKeyDown}
                  onPaste={safeHandlePaste}
                  onOpenFileRef={onOpenFileRef}
                />
              </div>
            </div>

            <div className={styles.bottomRow}>
              <div className={styles.bottomLeading}>
                <button
                  className={`${styles.appMenuBtn} ${plusMenuOpen ? styles.appMenuBtnActive : ''}`}
                  onClick={openPlusMenu}
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={plusMenuOpen}
                  title={t('input.open_actions', '更多操作')}
                >
                  <Plus size={16} strokeWidth={2} />
                </button>
                {bottomLeading}
              </div>

              <div className={styles.bottomRight}>
                {bottomTrailing ? (
                  <div className={styles.bottomTrailing}>{bottomTrailing}</div>
                ) : null}
                <div className={styles.sendBtnWrapper}>
                  {primaryAction === 'stop' ? (
                    <motion.button
                      className={`${styles.actionBtn} ${styles.stopBtn}`}
                      onClick={onStop}
                      type="button"
                      whileTap={{ scale: 0.92 }}
                      aria-label={t('common.stop', '停止')}
                      title={t('common.stop', '停止')}
                    >
                      <span className={styles.stopSquare} aria-hidden />
                    </motion.button>
                  ) : (
                    <motion.button
                      className={`${styles.actionBtn} ${styles.sendBtn} ${sendDisabled ? styles.sendBtnDisabled : ''}`}
                      onClick={handleSend}
                      disabled={sendDisabled}
                      type="button"
                      whileTap={{ scale: 0.92 }}
                      aria-label={t('common.send', '发送')}
                      title={t('common.send', '发送')}
                    >
                      <ArrowRight size={sendIconSize} strokeWidth={2.4} />
                    </motion.button>
                  )}
                </div>
              </div>
            </div>
          </div>
          {footer ? <div className={styles.footer}>{footer}</div> : null}
        </div>
      </div>

      {plusMenu && (
        <AnchoredContextMenu
          x={plusMenu.x}
          y={plusMenu.y}
          items={plusMenuItems}
          onClose={closePlusMenu}
          bounds={plusMenu.bounds}
          preferAbove
        />
      )}

      <InputBarComposerContextMenu
        menu={composerMenu}
        editorRef={editorRef}
        disabled={composerBlocked}
        onClose={closeComposerMenu}
        onSnapshot={handleComposerSnapshot}
        addAttachments={safeAddAttachments}
        setAttachments={setAttachments}
        t={translateLabel}
      />
    </div>
  )
}
