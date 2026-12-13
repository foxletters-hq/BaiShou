import React, { type ReactNode } from 'react'
import { TouchableOpacity, Text, StyleSheet, ActivityIndicator } from 'react-native'
import {
  Clock,
  Code,
  FileCode,
  Image,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Quote,
  Redo2,
  Table,
  Undo2
} from 'lucide-react-native'
import type { TFunction } from 'i18next'
import type { useNativeTheme } from '../../native/theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import type { DiaryCmMarkdownMark } from '../../shared/diary-codemirror/types'
import { mobileTypography, sharedTokens } from '../../theme/tokens'
import type { MarkdownToolbarToolId } from './markdown-toolbar.types'

export const ToolbarButton = React.memo(function ToolbarButton({
  onPress,
  disabled = false,
  borderColor,
  accessibilityLabel,
  testID,
  children
}: {
  onPress?: () => void
  disabled?: boolean
  borderColor: string
  accessibilityLabel: string
  testID?: string
  children: ReactNode
}) {
  return (
    <TouchableOpacity
      testID={testID}
      style={[toolbarItemStyles.btn, { borderColor }, disabled && toolbarItemStyles.btnDisabled]}
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      delayPressIn={72}
      accessibilityLabel={accessibilityLabel}
      activeOpacity={0.65}
    >
      {children}
    </TouchableOpacity>
  )
})

export interface RenderMarkdownToolParams {
  id: MarkdownToolbarToolId
  colors: ReturnType<typeof useNativeTheme>['colors']
  t: TFunction
  guardPress: (action?: () => void) => () => void
  onInsertText: (prefix: string, suffix?: string) => void
  onInsertTimestamp: () => void
  onUndo?: () => void
  onRedo?: () => void
  onToggleMark?: (marker: DiaryCmMarkdownMark) => void
  onPickImages?: () => void
  pickingImages: boolean
}

export function renderMarkdownToolbarItem(params: RenderMarkdownToolParams): ReactNode {
  const {
    id,
    colors,
    t,
    guardPress,
    onInsertText,
    onInsertTimestamp,
    onUndo,
    onRedo,
    onToggleMark,
    onPickImages,
    pickingImages
  } = params
  const iconColor = colors.textSecondary
  const disabledIcon = colors.textTertiary

  switch (id) {
    case 'timestamp':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-timestamp"
          borderColor={colors.borderControl}
          onPress={guardPress(onInsertTimestamp)}
          accessibilityLabel={t('diary.toolbar_insert_timestamp_short', '插入时间戳')}
        >
          <Clock size={20} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
        </ToolbarButton>
      )
    case 'undo':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-undo"
          borderColor={colors.borderControl}
          onPress={guardPress(onUndo)}
          disabled={!onUndo}
          accessibilityLabel={t('diary.toolbar_undo', '撤销')}
        >
          <Undo2
            size={22}
            color={onUndo ? iconColor : disabledIcon}
            strokeWidth={DEFAULT_STROKE_WIDTH}
          />
        </ToolbarButton>
      )
    case 'redo':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-redo"
          borderColor={colors.borderControl}
          onPress={guardPress(onRedo)}
          disabled={!onRedo}
          accessibilityLabel={t('diary.toolbar_redo', '重做')}
        >
          <Redo2
            size={22}
            color={onRedo ? iconColor : disabledIcon}
            strokeWidth={DEFAULT_STROKE_WIDTH}
          />
        </ToolbarButton>
      )
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h5':
    case 'h6': {
      const level = Number(id.slice(1))
      const hashes = '#'.repeat(level)
      const headingAccessibilityLabel =
        id === 'h1'
          ? t('diary.toolbar_insert_h1', '一级标题')
          : id === 'h2'
            ? t('diary.toolbar_insert_h2', '二级标题')
            : id === 'h3'
              ? t('diary.toolbar_insert_h3', '三级标题')
              : id === 'h5'
                ? t('diary.toolbar_insert_h5', '插入五级标题')
                : t('diary.toolbar_insert_h6', '插入六级标题')
      return (
        <ToolbarButton
          key={id}
          testID={`md-tool-${id}`}
          borderColor={colors.borderControl}
          onPress={guardPress(() => onInsertText(`${hashes} `))}
          accessibilityLabel={headingAccessibilityLabel}
        >
          <Text style={[toolbarItemStyles.labelText, { color: colors.textSecondary }]}>
            {id.toUpperCase()}
          </Text>
        </ToolbarButton>
      )
    }
    case 'bold':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-bold"
          borderColor={colors.borderControl}
          onPress={guardPress(() => onToggleMark?.('**'))}
          disabled={!onToggleMark}
          accessibilityLabel={t('diary.toolbar_bold', '加粗')}
        >
          <Text
            style={[
              toolbarItemStyles.markText,
              { color: onToggleMark ? colors.textPrimary : disabledIcon }
            ]}
          >
            B
          </Text>
        </ToolbarButton>
      )
    case 'italic':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-italic"
          borderColor={colors.borderControl}
          onPress={guardPress(() => onToggleMark?.('*'))}
          disabled={!onToggleMark}
          accessibilityLabel={t('diary.toolbar_italic', '斜体')}
        >
          <Text
            style={[
              toolbarItemStyles.markText,
              toolbarItemStyles.italicText,
              { color: onToggleMark ? colors.textPrimary : disabledIcon }
            ]}
          >
            I
          </Text>
        </ToolbarButton>
      )
    case 'strikethrough':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-strikethrough"
          borderColor={colors.borderControl}
          onPress={guardPress(() => onToggleMark?.('~~'))}
          disabled={!onToggleMark}
          accessibilityLabel={t('diary.toolbar_strikethrough', '删除线')}
        >
          <Text
            style={[
              toolbarItemStyles.markText,
              toolbarItemStyles.strikeText,
              { color: onToggleMark ? colors.textPrimary : disabledIcon }
            ]}
          >
            S
          </Text>
        </ToolbarButton>
      )
    case 'code':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-code"
          borderColor={colors.borderControl}
          onPress={guardPress(() => onToggleMark?.('`'))}
          disabled={!onToggleMark}
          accessibilityLabel={t('diary.toolbar_code', '行内代码')}
        >
          <Code
            size={22}
            color={onToggleMark ? iconColor : disabledIcon}
            strokeWidth={DEFAULT_STROKE_WIDTH}
          />
        </ToolbarButton>
      )
    case 'link':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-link"
          borderColor={colors.borderControl}
          onPress={guardPress(() => onInsertText('[', '](https://)'))}
          accessibilityLabel={t('diary.shortcut_link', '插入链接')}
        >
          <Link2 size={21} color={iconColor} strokeWidth={DEFAULT_STROKE_WIDTH} />
        </ToolbarButton>
      )
    case 'quote':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-quote"
          borderColor={colors.borderControl}
          onPress={guardPress(() => onInsertText('> '))}
          accessibilityLabel={t('diary.toolbar_quote', '引用')}
        >
          <Quote size={22} color={iconColor} strokeWidth={DEFAULT_STROKE_WIDTH} />
        </ToolbarButton>
      )
    case 'list':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-list"
          borderColor={colors.borderControl}
          onPress={guardPress(() => onInsertText('- '))}
          accessibilityLabel={t('diary.toolbar_list', '无序列表')}
        >
          <List size={22} color={iconColor} strokeWidth={DEFAULT_STROKE_WIDTH} />
        </ToolbarButton>
      )
    case 'orderedList':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-orderedList"
          borderColor={colors.borderControl}
          onPress={guardPress(() => onInsertText('1. '))}
          accessibilityLabel={t('diary.toolbar_ordered_list', '有序列表')}
        >
          <ListOrdered size={22} color={iconColor} strokeWidth={DEFAULT_STROKE_WIDTH} />
        </ToolbarButton>
      )
    case 'todoList':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-todoList"
          borderColor={colors.borderControl}
          onPress={guardPress(() => onInsertText('- [ ] '))}
          accessibilityLabel={t('diary.toolbar_todo_list', '待办列表')}
        >
          <ListTodo size={22} color={iconColor} strokeWidth={DEFAULT_STROKE_WIDTH} />
        </ToolbarButton>
      )
    case 'codeBlock':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-codeBlock"
          borderColor={colors.borderControl}
          onPress={guardPress(() => onInsertText('```\n', '\n```'))}
          accessibilityLabel={t('diary.toolbar_code_block', '代码块')}
        >
          <FileCode size={21} color={iconColor} strokeWidth={DEFAULT_STROKE_WIDTH} />
        </ToolbarButton>
      )
    case 'table':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-table"
          borderColor={colors.borderControl}
          onPress={guardPress(() => {
            const col1 = t('diary.table_default_col_1', '列 1')
            const col2 = t('diary.table_default_col_2', '列 2')
            onInsertText(`\n| ${col1} | ${col2} |\n| --- | --- |\n|  |  |\n`)
          })}
          accessibilityLabel={t('diary.shortcut_table', '插入表格')}
        >
          <Table size={21} color={iconColor} strokeWidth={DEFAULT_STROKE_WIDTH} />
        </ToolbarButton>
      )
    case 'hr':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-hr"
          borderColor={colors.borderControl}
          onPress={guardPress(() => onInsertText('\n\n---\n'))}
          accessibilityLabel={t('diary.toolbar_hr', '插入分割线')}
        >
          <Minus size={22} color={iconColor} strokeWidth={DEFAULT_STROKE_WIDTH} />
        </ToolbarButton>
      )
    case 'hash':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-hash"
          borderColor={colors.borderControl}
          onPress={guardPress(() => onInsertText('#'))}
          accessibilityLabel={t('diary.toolbar_insert_tag', '插入标签')}
        >
          <Text style={[toolbarItemStyles.hashText, { color: iconColor }]}>#</Text>
        </ToolbarButton>
      )
    case 'image':
      return (
        <ToolbarButton
          key={id}
          testID="md-tool-image"
          borderColor={colors.borderControl}
          onPress={guardPress(onPickImages)}
          disabled={!onPickImages || pickingImages}
          accessibilityLabel={t('diary.toolbar_insert_image', '插入图片')}
        >
          {pickingImages ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Image
              size={22}
              color={onPickImages ? iconColor : disabledIcon}
              strokeWidth={DEFAULT_STROKE_WIDTH}
            />
          )}
        </ToolbarButton>
      )
    default:
      return null
  }
}

export const toolbarItemStyles = StyleSheet.create({
  btn: {
    minWidth: 44,
    height: 40,
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: sharedTokens.spacing.smPlus
  },
  btnDisabled: {
    opacity: 0.45
  },
  hashText: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: '600',
    lineHeight: 24
  },
  labelText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600',
    letterSpacing: 0.3
  },
  markText: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: '600',
    lineHeight: 22
  },
  italicText: {
    fontStyle: 'italic'
  },
  strikeText: {
    textDecorationLine: 'line-through'
  }
})
