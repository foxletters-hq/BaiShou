import React, { forwardRef, useCallback, useEffect, useRef, useState } from 'react'
import {
  View,
  TouchableOpacity,
  Pressable,
  Text,
  Image,
  ScrollView,
  StyleSheet,
  type LayoutChangeEvent
} from 'react-native'
import Animated, { useAnimatedReaction, useAnimatedStyle } from 'react-native-reanimated'
import { ArrowUp, Maximize2, Minimize2, Square } from 'lucide-react-native'
import { Input } from '../Input/Input'
import { InlinePromptShortcutList } from './InlinePromptShortcutList'
import { resolveInputBarPrimaryAction } from '../../shared/input-bar-primary-action.util'
import { LucideIcon } from '../icons/LucideIcon'
import { sharedTokens } from '../../theme/tokens'
import { INPUT_MIN_HEIGHT } from './input-bar-height.util'
import type { AttachmentSourceChoice } from './attachment-picker.util'
import { nativeInputBarStyles as styles } from './native-input-bar.styles'
import {
  BAISHOU_PAPER_MIST_DARK,
  BAISHOU_PAPER_MIST_LIGHT,
  InputBarPlusPanel
} from './InputBarPlusPanel'
import { InputBarPlusIconAnimated, InputBarPlusPanelWrapAnimated } from './InputBarAnimatedParts'
import { useNativeInputBar } from './useNativeInputBar'
import { NativeSkillCiteChip } from '../ChatBubble/NativeSkillCiteChip'
import { SkillCitePreviewDialog } from '../ChatBubble/SkillCitePreviewDialog'
import { ContextUsageDetailModal } from './ContextUsageRing'
import type { InputBarProps, InputBarRef } from './input-bar.types'

export type { InputBarProps, InputBarRef, InputBarModelSelector } from './input-bar.types'
export { ModelReasoningControl } from './ModelReasoningControl'
export { InputBarPlusPanel } from './InputBarPlusPanel'
export { ContextUsageRing, type ContextUsageRingProps } from './ContextUsageRing'

export const InputBar = React.memo(
  forwardRef<InputBarRef, InputBarProps>((props, ref) => {
    const bar = useNativeInputBar(props, ref)
    const { colors, t } = bar
    const hasChatBackground = Boolean(props.hasChatBackground)
    const [previewSkill, setPreviewSkill] = useState<{ command: string; content: string } | null>(
      null
    )
    const [contextUsageModalOpen, setContextUsageModalOpen] = useState(false)
    const topSlotHeightRef = useRef(0)
    const baseChromeHeightRef = useRef(0)
    const lastReportedBaseHeightRef = useRef(0)
    const plusPanelLiftSv = props.plusPanelLiftSv
    const onPlusPanelSlotHeightChange = props.onPlusPanelSlotHeightChange

    const {
      closePlusPanelImmediate,
      handlePickAttachmentSource,
      onHeightChange,
      inputHeightSv,
      plusPanelProgress,
      plusPanelHandoffFromSv,
      plusPanelHeightSv,
      plusPanelMountedRef,
      gpuSheetMode
    } = bar
    const reportBaseDockHeight = useCallback(() => {
      const next = Math.ceil(topSlotHeightRef.current + baseChromeHeightRef.current)
      if (next <= 0 || next === lastReportedBaseHeightRef.current) return
      lastReportedBaseHeightRef.current = next
      onHeightChange?.(next)
    }, [onHeightChange])

    const handleTopSlotLayout = useCallback(
      (event: LayoutChangeEvent) => {
        const next = Math.ceil(event.nativeEvent.layout.height)
        if (next === topSlotHeightRef.current) return
        topSlotHeightRef.current = next
        if (plusPanelLiftSv) reportBaseDockHeight()
      },
      [plusPanelLiftSv, reportBaseDockHeight]
    )

    const handleBaseRowLayout = useCallback(
      (event: LayoutChangeEvent) => {
        // 加上 composerChrome 上下 padding 与顶部 hairline 边框，精确对齐收起态底栏总高
        const next = Math.ceil(event.nativeEvent.layout.height) + sharedTokens.spacing.sm * 2 + 1
        if (next === baseChromeHeightRef.current) return
        baseChromeHeightRef.current = next
        if (plusPanelLiftSv) reportBaseDockHeight()
      },
      [plusPanelLiftSv, reportBaseDockHeight]
    )

    useAnimatedReaction(
      () => {
        const p = plusPanelProgress.value
        const targetLift = gpuSheetMode
          ? plusPanelHeightSv.value
          : plusPanelHeightSv.value + sharedTokens.spacing.sm
        const fromLift = plusPanelHandoffFromSv.value
        return fromLift > 0 ? fromLift + p * (targetLift - fromLift) : p * targetLift
      },
      (nextLift) => {
        if (plusPanelLiftSv) {
          plusPanelLiftSv.value = nextLift
        }
      },
      [gpuSheetMode, plusPanelHandoffFromSv, plusPanelHeightSv, plusPanelLiftSv, plusPanelProgress]
    )

    useEffect(() => {
      return () => {
        if (plusPanelLiftSv) {
          plusPanelLiftSv.value = 0
        }
        onPlusPanelSlotHeightChange?.(0)
      }
    }, [onPlusPanelSlotHeightChange, plusPanelLiftSv])

    const handlePlusPanelContentLayout = useCallback(
      (event: LayoutChangeEvent) => {
        const next = Math.ceil(event.nativeEvent.layout.height)
        if (next <= 0) return
        if (Math.abs(next - plusPanelHeightSv.value) >= 1) {
          plusPanelHeightSv.value = next
        }
        if (gpuSheetMode && plusPanelMountedRef.current) {
          onPlusPanelSlotHeightChange?.(next)
        }
      },
      [gpuSheetMode, onPlusPanelSlotHeightChange, plusPanelHeightSv, plusPanelMountedRef]
    )
    const handlePressContextUsage = useCallback(() => {
      closePlusPanelImmediate()
      setContextUsageModalOpen(true)
    }, [closePlusPanelImmediate])
    const handlePickSource = useCallback(
      (source: AttachmentSourceChoice) => {
        void handlePickAttachmentSource(source)
      },
      [handlePickAttachmentSource]
    )

    const canSend = Boolean(
      bar.text.trim() || bar.attachments.length > 0 || bar.skillRefs.length > 0
    )

    const inputFrameAnimatedStyle = useAnimatedStyle(
      () => ({
        height: inputHeightSv.value,
        overflow: 'hidden' as const
      }),
      [inputHeightSv]
    )

    const capsuleSurfaceStyle = {
      backgroundColor: bar.isDark ? BAISHOU_PAPER_MIST_DARK : BAISHOU_PAPER_MIST_LIGHT,
      borderColor: bar.isFocused ? colors.borderControl : colors.borderSubtle
    }

    const plusButtonSurfaceStyle = bar.showPlusPanel
      ? {
          backgroundColor: bar.isDark ? colors.bgSurfaceHigh : colors.primaryLight,
          borderColor: colors.primary
        }
      : {
          backgroundColor: bar.isDark ? BAISHOU_PAPER_MIST_DARK : BAISHOU_PAPER_MIST_LIGHT,
          borderColor: colors.borderSubtle
        }

    return (
      <View
        pointerEvents={gpuSheetMode ? 'box-none' : 'auto'}
        onLayout={
          plusPanelLiftSv
            ? undefined
            : (event) => {
                const next = Math.ceil(event.nativeEvent.layout.height)
                if (next > 0) bar.onHeightChange?.(next)
              }
        }
        style={styles.container}
      >
        <View
          pointerEvents={gpuSheetMode ? 'box-none' : 'auto'}
          style={[
            styles.composerBlock,
            bar.shortcutPanelHeight > 0 ? { paddingTop: bar.shortcutPanelHeight } : null
          ]}
        >
          <InlinePromptShortcutList
            visible={bar.shortcutHandlers.shortcutModeActive}
            shortcuts={bar.shortcutHandlers.filteredShortcuts}
            selectedIndex={bar.shortcutHandlers.selectedIndex}
            onSelect={bar.applyComposerShortcut}
            onHeightChange={bar.setShortcutPanelHeight}
            hasChatBackground={hasChatBackground}
          />

          <View onLayout={plusPanelLiftSv ? handleTopSlotLayout : undefined}>{props.topSlot}</View>

          <View
            style={[
              styles.composerChrome,
              {
                borderTopColor: colors.borderSubtle,
                borderTopWidth: StyleSheet.hairlineWidth,
                backgroundColor: colors.bgSurface
              }
            ]}
          >
            <View onLayout={plusPanelLiftSv ? handleBaseRowLayout : undefined}>
              {bar.attachments.length > 0 ? (
                <ScrollView
                  horizontal
                  style={styles.attachmentList}
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="always"
                >
                  {bar.attachments.map((att) => (
                    <View
                      key={att.id}
                      style={[
                        styles.attachmentChip,
                        {
                          borderColor: colors.borderMuted,
                          backgroundColor: colors.bgSurfaceHigh
                        }
                      ]}
                    >
                      {att.isImage ? (
                        <Image source={{ uri: att.filePath }} style={styles.attImage} />
                      ) : (
                        <View style={styles.attDoc}>
                          <Text style={styles.attDocIcon}>
                            {att.isPdf || att.isText ? '📄' : '📁'}
                          </Text>
                          <Text
                            style={[styles.attDocName, { color: colors.textSecondary }]}
                            numberOfLines={1}
                          >
                            {att.fileName}
                          </Text>
                        </View>
                      )}
                      <TouchableOpacity
                        style={[styles.attRemoveBtn, { backgroundColor: colors.bgOverlay }]}
                        onPress={() =>
                          bar.setAttachments((prev) => prev.filter((p) => p.id !== att.id))
                        }
                      >
                        <Text style={[styles.attRemoveLabel, { color: colors.textOnPrimary }]}>
                          ×
                        </Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                </ScrollView>
              ) : null}

              <View
                pointerEvents={bar.composerEnabled ? 'auto' : 'none'}
                style={styles.composerRow}
              >
                <Pressable
                  style={[styles.composerCapsule, capsuleSurfaceStyle]}
                  onPress={bar.focusComposerInput}
                  accessible={false}
                >
                  <View style={styles.inputCard}>
                    {bar.skillRefs.length > 0 ? (
                      <View style={styles.skillCiteRow}>
                        {bar.skillRefs.map((skill) => (
                          <NativeSkillCiteChip
                            key={skill.command}
                            command={skill.command}
                            onPress={() => setPreviewSkill(skill)}
                            onRemove={() => bar.removeSkillRef(skill.command)}
                          />
                        ))}
                      </View>
                    ) : null}
                    <View
                      style={[
                        styles.topRow,
                        bar.inputHeight <= INPUT_MIN_HEIGHT + 1 ? styles.topRowSingleLine : null
                      ]}
                    >
                      <Animated.View
                        style={[styles.inputWrapper, inputFrameAnimatedStyle]}
                        onLayout={bar.handleInputFrameLayout}
                      >
                        <Input
                          ref={bar.inputRef}
                          bare
                          keyboardAware={false}
                          className="border-0 bg-transparent"
                          style={[
                            styles.input,
                            {
                              color: colors.textPrimary,
                              height: '100%',
                              flex: 1
                            }
                          ]}
                          value={bar.text}
                          onChangeText={bar.handleChangeText}
                          onKeyPress={bar.handleKeyPress}
                          onContentSizeChange={bar.handleContentSizeChange}
                          placeholder={t('agent.chat.composer_hint')}
                          multiline
                          scrollEnabled={bar.inputScrollEnabled}
                          nestedScrollEnabled
                          textAlignVertical={
                            !bar.isExpanded && bar.inputHeight <= INPUT_MIN_HEIGHT + 1
                              ? 'center'
                              : 'top'
                          }
                          editable={bar.composerEnabled}
                          onPressIn={bar.composerEnabled ? bar.handleInputPressIn : undefined}
                          onFocus={bar.composerEnabled ? bar.handleInputFocus : undefined}
                          onBlur={bar.composerEnabled ? bar.handleInputBlur : undefined}
                        />
                      </Animated.View>
                      {bar.showExpandToggle ? (
                        <TouchableOpacity
                          style={[
                            styles.expandToggle,
                            bar.inputHeight > INPUT_MIN_HEIGHT + 1
                              ? styles.expandToggleMultiline
                              : null
                          ]}
                          onPress={bar.toggleExpand}
                          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                          accessibilityLabel={
                            bar.isExpanded
                              ? t('agent.chat.composer_collapse')
                              : t('agent.chat.composer_expand')
                          }
                        >
                          <LucideIcon
                            icon={bar.isExpanded ? Minimize2 : Maximize2}
                            size={15}
                            color={colors.textTertiary}
                          />
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </View>
                </Pressable>

                <View style={styles.plusButtonWrap}>
                  <TouchableOpacity
                    style={[styles.plusButton, plusButtonSurfaceStyle]}
                    activeOpacity={0.78}
                    onPress={bar.togglePlusPanel}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: bar.showPlusPanel }}
                    accessibilityLabel={t('agent.chat.plus_panel_toggle')}
                  >
                    <InputBarPlusIconAnimated
                      key={bar.plusPanelResetEpoch}
                      progress={plusPanelProgress}
                      color={bar.showPlusPanel ? colors.primary : colors.textSecondary}
                    />
                  </TouchableOpacity>
                </View>

                <View style={styles.actionButtonWrap}>
                  {resolveInputBarPrimaryAction({
                    isLoading: bar.isLoading,
                    canSend,
                    allowSendWhileLoading: bar.allowSendWhileLoading,
                    hasStopHandler: Boolean(bar.onStop)
                  }) === 'stop' ? (
                    <TouchableOpacity
                      style={[styles.stopBtn, { backgroundColor: colors.textPrimary }]}
                      activeOpacity={0.8}
                      onPress={bar.onStop}
                      accessibilityRole="button"
                      accessibilityLabel={t('agent.chat.composer_stop')}
                    >
                      <Square
                        size={13}
                        color={colors.bgSurface}
                        fill={colors.bgSurface}
                        strokeWidth={2}
                      />
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity
                      style={[
                        styles.sendBtn,
                        canSend
                          ? { backgroundColor: colors.primary }
                          : {
                              backgroundColor: bar.isDark
                                ? BAISHOU_PAPER_MIST_DARK
                                : BAISHOU_PAPER_MIST_LIGHT,
                              borderColor: colors.borderSubtle,
                              borderWidth: 1
                            }
                      ]}
                      activeOpacity={0.82}
                      onPress={() => void bar.handleSend()}
                      disabled={bar.isSending || !canSend}
                      accessibilityRole="button"
                      accessibilityLabel={t('agent.chat.composer_send')}
                    >
                      <LucideIcon
                        icon={ArrowUp}
                        size={18}
                        color={canSend ? colors.textOnPrimary : colors.textTertiary}
                      />
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            </View>

            {!gpuSheetMode && bar.plusPanelMounted ? (
              <InputBarPlusPanelWrapAnimated
                progress={plusPanelProgress}
                panelHeightSv={plusPanelHeightSv}
                showPlusPanel={bar.showPlusPanel}
                onContentLayout={handlePlusPanelContentLayout}
              >
                <InputBarPlusPanel
                  colors={colors}
                  isDark={bar.isDark}
                  hasChatBackground={hasChatBackground}
                  modelSelector={props.modelSelector}
                  reasoningEffort={props.reasoningEffort}
                  contextUsage={props.contextUsage}
                  onPressContextUsage={handlePressContextUsage}
                  searchMode={bar.searchMode}
                  onToggleSearchMode={bar.onToggleSearchMode}
                  ttsMode={bar.ttsMode}
                  onToggleTtsMode={bar.onToggleTtsMode}
                  onPickSource={handlePickSource}
                  onShortcutPress={bar.handleShortcutPress}
                  onRecall={bar.onRecall}
                  onOpenTools={bar.onOpenTools}
                />
              </InputBarPlusPanelWrapAnimated>
            ) : null}
          </View>

          {gpuSheetMode && bar.plusPanelMounted ? (
            <InputBarPlusPanelWrapAnimated
              progress={plusPanelProgress}
              panelHeightSv={plusPanelHeightSv}
              showPlusPanel={bar.showPlusPanel}
              onContentLayout={handlePlusPanelContentLayout}
              gpuSheetMode
              sheetSlotHeight={props.plusPanelSlotHeight ?? 0}
              surfaceColor={colors.bgSurface}
            >
              <InputBarPlusPanel
                colors={colors}
                isDark={bar.isDark}
                hasChatBackground={hasChatBackground}
                modelSelector={props.modelSelector}
                reasoningEffort={props.reasoningEffort}
                contextUsage={props.contextUsage}
                onPressContextUsage={handlePressContextUsage}
                searchMode={bar.searchMode}
                onToggleSearchMode={bar.onToggleSearchMode}
                ttsMode={bar.ttsMode}
                onToggleTtsMode={bar.onToggleTtsMode}
                onPickSource={handlePickSource}
                onShortcutPress={bar.handleShortcutPress}
                onRecall={bar.onRecall}
                onOpenTools={bar.onOpenTools}
              />
            </InputBarPlusPanelWrapAnimated>
          ) : null}
        </View>
        {props.contextUsage && contextUsageModalOpen ? (
          <ContextUsageDetailModal
            visible={contextUsageModalOpen}
            onClose={() => setContextUsageModalOpen(false)}
            {...props.contextUsage}
            hasChatBackground={hasChatBackground}
          />
        ) : null}
        {previewSkill ? (
          <SkillCitePreviewDialog
            visible
            command={previewSkill.command}
            content={previewSkill.content}
            onClose={() => setPreviewSkill(null)}
          />
        ) : null}
      </View>
    )
  })
)

InputBar.displayName = 'InputBar'
