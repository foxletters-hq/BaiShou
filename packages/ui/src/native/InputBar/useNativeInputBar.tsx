import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react'
import { Keyboard, type NativeSyntheticEvent, type TextInputKeyPressEventData } from 'react-native'
import { cancelAnimation, Easing, useSharedValue, withTiming } from 'react-native-reanimated'
import {
  CREATE_SKILL_SLASH_COMMAND,
  getCreateSkillGuidePrompt,
  type MockChatAttachment,
  type PromptShortcut,
  getDefaultShortcutLabelsFromT,
  localizePromptShortcuts
} from '@baishou/shared'
import { useComposerDraft, type ComposerSendSkillRef } from '../../shared/composer-draft'
import {
  appendSkillShortcutRef,
  buildNativeComposerSend,
  isSkillShortcut,
  normalizeRestoredSkillRefs,
  shouldSuppressShortcutEnterNewline,
  syncSkillRefsWithShortcuts
} from './composer-send-meta.util'
import { useTranslation } from 'react-i18next'
import { useNativeTheme } from '../../native/theme'
import { useNativeToast } from '../Toast'
import { useInputBarShortcuts } from '../../hooks/useInputBarShortcuts'
import { PLUS_PANEL_ANIM_MS, PLUS_PANEL_CLOSE_ANIM_MS } from './input-bar-height.util'
import type { InputBarProps, InputBarRef } from './input-bar.types'
import { resolveInlinePromptShortcutPanelHeight } from './InlinePromptShortcutList'
import { useNativeComposerHeight } from './useNativeComposerHeight'
import { useNativeInputBarLifecycle } from './useNativeInputBarLifecycle'
import { useNativeAttachmentPicker } from './useNativeAttachmentPicker'

const PANEL_EASING = Easing.out(Easing.cubic)

export function useNativeInputBar(props: InputBarProps, ref: React.ForwardedRef<InputBarRef>) {
  const {
    onSend,
    isLoading,
    allowSendWhileLoading = false,
    onStop,
    onRecall,
    shortcuts,
    onTriggerShortcut,
    onManageShortcuts,
    onOpenTools,
    searchMode = true,
    onToggleSearchMode,
    ttsMode = 'manual',
    onToggleTtsMode,
    onInputFocus,
    onInputBlur,
    onHeightChange,
    plusPanelLiftSv,
    composerEnabled = true,
    composerBlocked = false,
    onComposerBlocked,
    composerDraftKey,
    composerDraftStorage
  } = props

  const { t } = useTranslation()
  const toast = useNativeToast()
  const { colors, isDark } = useNativeTheme()
  const inputRef = useRef<any>(null)
  const textRef = useRef('')

  const [text, setText] = useState('')
  const [attachments, setAttachments] = useState<MockChatAttachment[]>([])
  const [skillRefs, setSkillRefs] = useState<ComposerSendSkillRef[]>([])
  const [isSending, setIsSending] = useState(false)
  const [isFocused, setIsFocused] = useState(false)
  const isFocusedRef = useRef(false)
  const [isExpanded, setIsExpanded] = useState(false)
  const isExpandedRef = useRef(false)
  const [showPlusPanel, setShowPlusPanel] = useState(false)
  const [plusPanelMounted, setPlusPanelMounted] = useState(false)
  const showPlusPanelRef = useRef(false)
  const plusPanelMountedRef = useRef(false)
  const wasFocusedBeforePlusPanelRef = useRef(false)
  const isPickingAttachmentRef = useRef(false)
  const composerEnabledRef = useRef(composerEnabled)
  const suppressShortcutEnterNewlineRef = useRef(false)
  const [retainedShortcutPanelHeight, setShortcutPanelHeight] = useState(0)

  isFocusedRef.current = isFocused
  isExpandedRef.current = isExpanded
  composerEnabledRef.current = composerEnabled

  const { clearDraft } = useComposerDraft({
    draftKey: composerDraftKey,
    draftStorage: composerDraftStorage,
    text,
    setText,
    draftSyncSuspended: isSending
  })

  useEffect(() => {
    textRef.current = text
  }, [text])

  const plusPanelProgress = useSharedValue(0)
  const closePlusPanel = useCallback(() => {
    wasFocusedBeforePlusPanelRef.current = false
    if (!showPlusPanelRef.current) return
    showPlusPanelRef.current = false
    setShowPlusPanel(false)
    cancelAnimation(plusPanelProgress)
    plusPanelProgress.value = withTiming(0, {
      duration: PLUS_PANEL_CLOSE_ANIM_MS,
      easing: PANEL_EASING
    })
  }, [plusPanelProgress])
  const heightCtl = useNativeComposerHeight({
    text,
    textRef,
    isFocused,
    isExpanded,
    setIsExpanded,
    onBeforeExpand: closePlusPanel
  })

  const localizedShortcuts = useMemo(() => {
    if (!shortcuts?.length) return undefined
    return localizePromptShortcuts(shortcuts, getDefaultShortcutLabelsFromT(t))
  }, [shortcuts, t])
  const shortcutHandlers = useInputBarShortcuts(text, setText, localizedShortcuts)

  useEffect(() => {
    setSkillRefs((prev) => syncSkillRefsWithShortcuts(prev, localizedShortcuts))
  }, [localizedShortcuts])

  const shortcutPanelHeight = shortcutHandlers.shortcutModeActive
    ? resolveInlinePromptShortcutPanelHeight(shortcutHandlers.filteredShortcuts.length)
    : retainedShortcutPanelHeight

  const applyComposerShortcut = useCallback(
    (shortcut: PromptShortcut) => {
      if (isSkillShortcut(shortcut) && shortcut.command) {
        setSkillRefs((prev) => appendSkillShortcutRef(prev, shortcut.command!, shortcut.content))
        if (textRef.current.startsWith('/')) textRef.current = ''
        setText((prev) => (prev.startsWith('/') ? '' : prev))
        shortcutHandlers.endShortcutSession()
        return
      }
      shortcutHandlers.applyShortcut(shortcut)
    },
    [shortcutHandlers]
  )

  const removeSkillRef = useCallback((command: string) => {
    const normalized = command.replace(/^\//, '')
    setSkillRefs((prev) => prev.filter((item) => item.command !== normalized))
  }, [])

  const syncBlurredState = useCallback(
    (notifyParent = true) => {
      if (isFocusedRef.current) {
        isFocusedRef.current = false
        setIsFocused(false)
      }
      if (isExpandedRef.current) {
        isExpandedRef.current = false
        setIsExpanded(false)
      }
      if (notifyParent) {
        onInputBlur?.()
      }
    },
    [onInputBlur]
  )

  const dismissComposerKeyboard = useCallback(() => {
    inputRef.current?.blur?.()
    Keyboard.dismiss()
  }, [])

  const {
    isMountedRef,
    plusPanelResetEpoch,
    clearPostReturnResetFrame,
    forceResetPlusPanelVisuals,
    schedulePostReturnPlusPanelReset,
    focusComposerInput,
    scheduleFocusRestoreWhenActive,
    cancelPendingFocusRestore,
    schedulePlusPanelPremount,
    cancelPlusPanelPremount,
    handleInputPressIn,
    handleInputFocus,
    handleInputBlur
  } = useNativeInputBarLifecycle({
    inputRef,
    isFocusedRef,
    showPlusPanelRef,
    plusPanelMounted,
    plusPanelMountedRef,
    isPickingAttachmentRef,
    composerEnabled,
    composerEnabledRef,
    plusPanelProgress,
    plusPanelLiftSv,
    setIsFocused,
    setPlusPanelMounted,
    setIsExpanded,
    closePlusPanel,
    syncBlurredState,
    dismissComposerKeyboard,
    onInputFocus
  })

  const closePlusPanelImmediate = useCallback(() => {
    const wasOpen = showPlusPanelRef.current
    const shouldResetEpoch = wasOpen || plusPanelProgress.value !== 0
    showPlusPanelRef.current = false
    wasFocusedBeforePlusPanelRef.current = false
    cancelPlusPanelPremount()
    if (wasOpen) setShowPlusPanel(false)
    // 卸载旧面板节点并强制归零 SharedValue（forceUpdate=true）且重建加号图标 Animated 子组件，
    // 彻底清除 Reanimated 4 remoteState 与 Fabric UpdatesRegistry 中残留的展开态高度与 45deg 旋转，
    // 避免跨 Activity 返回后因 _value === 0 短路跳过重绘导致加号卡在叉号或回底按钮悬空。
    if (plusPanelMountedRef.current) {
      plusPanelMountedRef.current = false
      setPlusPanelMounted(false)
    }
    forceResetPlusPanelVisuals({ bumpEpoch: shouldResetEpoch })
  }, [cancelPlusPanelPremount, forceResetPlusPanelVisuals, plusPanelProgress])

  useEffect(() => {
    if (!composerEnabled) cancelPendingFocusRestore()
  }, [cancelPendingFocusRestore, composerEnabled])

  const togglePlusPanel = useCallback(() => {
    cancelPendingFocusRestore()
    if (!showPlusPanelRef.current) {
      const wasFocused = isFocusedRef.current || Boolean(inputRef.current?.isFocused?.())
      wasFocusedBeforePlusPanelRef.current = wasFocused
      showPlusPanelRef.current = true
      clearPostReturnResetFrame()
      cancelPlusPanelPremount()
      plusPanelMountedRef.current = true
      setPlusPanelMounted(true)
      setShowPlusPanel(true)
      const keyboardActive = wasFocused || Keyboard.isVisible?.() === true
      if (keyboardActive) {
        dismissComposerKeyboard()
        syncBlurredState(true)
      }
      if (isExpandedRef.current) setIsExpanded(false)
      if (shortcutHandlers.shortcutModeActive) shortcutHandlers.endShortcutSession()
      cancelAnimation(plusPanelProgress)
      plusPanelProgress.value = withTiming(1, {
        duration: PLUS_PANEL_ANIM_MS,
        easing: PANEL_EASING
      })
      return
    }
    closePlusPanel()
  }, [
    cancelPendingFocusRestore,
    cancelPlusPanelPremount,
    clearPostReturnResetFrame,
    closePlusPanel,
    dismissComposerKeyboard,
    plusPanelProgress,
    shortcutHandlers,
    syncBlurredState
  ])

  const handlePickAttachmentSource = useNativeAttachmentPicker({
    inputRef,
    isFocusedRef,
    wasFocusedBeforePlusPanelRef,
    isPickingAttachmentRef,
    composerEnabledRef,
    isMountedRef,
    cancelPendingFocusRestore,
    scheduleFocusRestoreWhenActive,
    schedulePlusPanelPremount,
    schedulePostReturnPlusPanelReset,
    closePlusPanelImmediate,
    dismissComposerKeyboard,
    syncBlurredState,
    setAttachments,
    toast,
    t
  })

  useImperativeHandle(ref, () => ({
    insertText: (newText: string) => {
      setText((prev) => (prev ? `${prev}\n${newText}` : newText))
      requestAnimationFrame(() => focusComposerInput())
    },
    setText: (nextText: string) => {
      textRef.current = nextText
      setText(nextText)
    },
    restoreDraft: (draft) => {
      const nextText = typeof draft.text === 'string' ? draft.text : ''
      textRef.current = nextText
      setText(nextText)
      if (draft.skillRefs) {
        setSkillRefs(normalizeRestoredSkillRefs(draft.skillRefs))
      } else if (!nextText) {
        setSkillRefs([])
      }
    },
    insertShortcutContent: (content: string) => {
      shortcutHandlers.insertShortcutContent(content)
      requestAnimationFrame(() => focusComposerInput())
    },
    applyShortcut: (shortcut: PromptShortcut) => {
      applyComposerShortcut(shortcut)
      requestAnimationFrame(() => focusComposerInput())
    },
    focus: () => focusComposerInput(),
    blur: () => {
      cancelPendingFocusRestore()
      inputRef.current?.blur?.()
    },
    isFocused: () => Boolean(inputRef.current?.isFocused?.()),
    closePlusPanel,
    closePlusPanelImmediate
  }))

  const handleSend = useCallback(async () => {
    if (shortcutHandlers.shortcutModeActive && textRef.current.startsWith('/')) return
    if ((isLoading && !allowSendWhileLoading) || isSending) return
    if (inputRef.current?.isFocused?.()) {
      inputRef.current?.blur?.()
      await new Promise((resolve) => setTimeout(resolve, 32))
    }

    const latestText = textRef.current
    if (shortcutHandlers.shortcutModeActive && latestText.startsWith('/')) return
    if (!latestText.trim() && attachments.length === 0 && skillRefs.length === 0) return
    if (composerBlocked) {
      onComposerBlocked?.()
      return
    }

    const pendingText = latestText
    const pendingAttachments = attachments.length > 0 ? [...attachments] : []
    const pendingSkills = syncSkillRefsWithShortcuts(skillRefs, localizedShortcuts)
    const composed = buildNativeComposerSend({
      text: pendingText,
      skillRefs: pendingSkills,
      attachments: pendingAttachments
    })

    textRef.current = ''
    setText('')
    setAttachments([])
    setSkillRefs([])
    cancelPendingFocusRestore()
    syncBlurredState(true)
    closePlusPanel()
    heightCtl.resetHeightAfterSend()
    dismissComposerKeyboard()

    setIsSending(true)
    try {
      const accepted = await Promise.resolve(
        onSend(
          composed.modelText,
          pendingAttachments.length > 0 ? pendingAttachments : undefined,
          undefined,
          composed.meta
        )
      )
      if (accepted === false) {
        textRef.current = pendingText
        setText(pendingText)
        setAttachments(pendingAttachments)
        setSkillRefs(pendingSkills)
      } else {
        await clearDraft()
      }
    } finally {
      setIsSending(false)
    }
  }, [
    allowSendWhileLoading,
    attachments,
    cancelPendingFocusRestore,
    clearDraft,
    closePlusPanel,
    composerBlocked,
    dismissComposerKeyboard,
    heightCtl,
    isLoading,
    isSending,
    localizedShortcuts,
    onComposerBlocked,
    onSend,
    shortcutHandlers.shortcutModeActive,
    skillRefs,
    syncBlurredState
  ])

  const wrapPanelAction = useCallback(
    (action?: () => void, deferFrame = false) =>
      action
        ? () => {
            cancelPendingFocusRestore()
            closePlusPanelImmediate()
            dismissComposerKeyboard()
            syncBlurredState(true)
            if (deferFrame) {
              requestAnimationFrame(() => action())
            } else {
              action()
            }
          }
        : undefined,
    [cancelPendingFocusRestore, closePlusPanelImmediate, dismissComposerKeyboard, syncBlurredState]
  )

  const handleShortcutPress = useCallback(() => {
    cancelPendingFocusRestore()
    closePlusPanelImmediate()
    dismissComposerKeyboard()
    syncBlurredState(true)
    onManageShortcuts?.()
  }, [
    cancelPendingFocusRestore,
    closePlusPanelImmediate,
    dismissComposerKeyboard,
    onManageShortcuts,
    syncBlurredState
  ])

  const handleCreateSkillPress = useCallback(() => {
    const content = getCreateSkillGuidePrompt()
    setSkillRefs((prev) => appendSkillShortcutRef(prev, CREATE_SKILL_SLASH_COMMAND, content))
    closePlusPanel()
    setTimeout(() => focusComposerInput(), 40)
  }, [closePlusPanel, focusComposerInput])

  const handleChangeText = useCallback(
    (nextText: string) => {
      const suppressEnter = suppressShortcutEnterNewlineRef.current
      suppressShortcutEnterNewlineRef.current = false
      if (suppressEnter && shouldSuppressShortcutEnterNewline(nextText)) {
        textRef.current = ''
        setText('')
        return
      }
      const prevText = textRef.current
      textRef.current = nextText
      if (shortcuts?.length) {
        shortcutHandlers.handleTextChangeForShortcuts(prevText, nextText)
      } else if (nextText === '/' && prevText === '' && onTriggerShortcut) {
        onTriggerShortcut()
      }
      setText(nextText)
    },
    [shortcuts, shortcutHandlers, onTriggerShortcut]
  )

  const handleKeyPress = useCallback(
    (event: NativeSyntheticEvent<TextInputKeyPressEventData>) => {
      const key = event.nativeEvent.key
      if (shortcutHandlers.tryHandleShortcutKey(key, false, applyComposerShortcut)) {
        if (key === 'Enter') suppressShortcutEnterNewlineRef.current = true
        event.preventDefault?.()
      }
    },
    [applyComposerShortcut, shortcutHandlers]
  )

  const wrappedOnRecall = useMemo(() => wrapPanelAction(onRecall), [onRecall, wrapPanelAction])
  const wrappedOnOpenTools = useMemo(
    () => wrapPanelAction(onOpenTools, true),
    [onOpenTools, wrapPanelAction]
  )

  return {
    t,
    colors,
    isDark,
    inputRef,
    text,
    attachments,
    setAttachments,
    skillRefs,
    removeSkillRef,
    isSending,
    isFocused,
    isExpanded,
    showExpandToggle: heightCtl.showExpandToggle,
    showPlusPanel,
    plusPanelMounted,
    plusPanelResetEpoch,
    plusPanelProgress,
    inputHeight: heightCtl.inputHeight,
    inputScrollEnabled: heightCtl.inputScrollEnabled,
    shortcutPanelHeight,
    setShortcutPanelHeight,
    inputHeightSv: heightCtl.inputHeightSv,
    shortcutHandlers,
    applyComposerShortcut,
    handleInputFrameLayout: heightCtl.handleInputFrameLayout,
    handleContentSizeChange: heightCtl.handleContentSizeChange,
    toggleExpand: heightCtl.toggleExpand,
    closePlusPanel,
    closePlusPanelImmediate,
    togglePlusPanel,
    handlePickAttachmentSource,
    handleSend,
    handleShortcutPress,
    handleCreateSkillPress,
    handleChangeText,
    handleKeyPress,
    focusComposerInput,
    handleInputPressIn,
    handleInputFocus,
    handleInputBlur,
    searchMode,
    onToggleSearchMode,
    ttsMode,
    onToggleTtsMode,
    onHeightChange,
    composerEnabled,
    isLoading,
    allowSendWhileLoading,
    onStop,
    onRecall: wrappedOnRecall,
    onOpenTools: wrappedOnOpenTools
  }
}
