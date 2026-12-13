import i18n from 'i18next'

/** 可排序的工具栏按钮（不含固定的「设置」按钮） */
export type MarkdownToolbarToolId =
  | 'timestamp'
  | 'image'
  | 'hash'
  | 'undo'
  | 'redo'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h5'
  | 'h6'
  | 'bold'
  | 'italic'
  | 'strikethrough'
  | 'code'
  | 'link'
  | 'list'
  | 'orderedList'
  | 'todoList'
  | 'quote'
  | 'codeBlock'
  | 'table'
  | 'hr'

export const MARKDOWN_TOOLBAR_TOOL_IDS: MarkdownToolbarToolId[] = [
  'timestamp',
  'image',
  'hash',
  'undo',
  'redo',
  'h1',
  'h2',
  'h3',
  'h5',
  'h6',
  'bold',
  'italic',
  'strikethrough',
  'code',
  'link',
  'list',
  'orderedList',
  'todoList',
  'quote',
  'codeBlock',
  'table',
  'hr'
]

export const DEFAULT_MARKDOWN_TOOLBAR_ORDER: MarkdownToolbarToolId[] = [
  ...MARKDOWN_TOOLBAR_TOOL_IDS
]

export interface MarkdownToolbarToolMeta {
  id: MarkdownToolbarToolId
  labelKey: string
  labelDefault: string
}

export const MARKDOWN_TOOLBAR_TOOL_META: Record<MarkdownToolbarToolId, MarkdownToolbarToolMeta> = {
  timestamp: {
    id: 'timestamp',
    labelKey: 'diary.toolbar_insert_timestamp_short',
    labelDefault: i18n.t('diary.toolbar_insert_timestamp_short', '插入时间戳')
  },
  hash: {
    id: 'hash',
    labelKey: 'diary.toolbar_insert_tag',
    labelDefault: i18n.t('diary.toolbar_insert_tag', '插入标签')
  },
  undo: {
    id: 'undo',
    labelKey: 'diary.toolbar_undo',
    labelDefault: i18n.t('diary.toolbar_undo', '撤销')
  },
  redo: {
    id: 'redo',
    labelKey: 'diary.toolbar_redo',
    labelDefault: i18n.t('diary.toolbar_redo', '重做')
  },
  h1: {
    id: 'h1',
    labelKey: 'diary.toolbar_insert_h1',
    labelDefault: i18n.t('diary.toolbar_insert_h1', '一级标题')
  },
  h2: {
    id: 'h2',
    labelKey: 'diary.toolbar_insert_h2',
    labelDefault: i18n.t('diary.toolbar_insert_h2', '二级标题')
  },
  h3: {
    id: 'h3',
    labelKey: 'diary.toolbar_insert_h3',
    labelDefault: i18n.t('diary.toolbar_insert_h3', '三级标题')
  },
  h5: {
    id: 'h5',
    labelKey: 'diary.toolbar_insert_h5',
    labelDefault: i18n.t('diary.toolbar_insert_h5', '插入五级标题')
  },
  h6: {
    id: 'h6',
    labelKey: 'diary.toolbar_insert_h6',
    labelDefault: i18n.t('diary.toolbar_insert_h6', '插入六级标题')
  },
  bold: {
    id: 'bold',
    labelKey: 'diary.toolbar_bold',
    labelDefault: i18n.t('diary.toolbar_bold', '加粗')
  },
  italic: {
    id: 'italic',
    labelKey: 'diary.toolbar_italic',
    labelDefault: i18n.t('diary.toolbar_italic', '斜体')
  },
  strikethrough: {
    id: 'strikethrough',
    labelKey: 'diary.toolbar_strikethrough',
    labelDefault: i18n.t('diary.toolbar_strikethrough', '删除线')
  },
  code: {
    id: 'code',
    labelKey: 'diary.toolbar_code',
    labelDefault: i18n.t('diary.toolbar_code', '行内代码')
  },
  link: {
    id: 'link',
    labelKey: 'diary.shortcut_link',
    labelDefault: i18n.t('diary.shortcut_link', '插入链接')
  },
  list: {
    id: 'list',
    labelKey: 'diary.toolbar_list',
    labelDefault: i18n.t('diary.toolbar_list', '无序列表')
  },
  orderedList: {
    id: 'orderedList',
    labelKey: 'diary.toolbar_ordered_list',
    labelDefault: i18n.t('diary.toolbar_ordered_list', '有序列表')
  },
  todoList: {
    id: 'todoList',
    labelKey: 'diary.toolbar_todo_list',
    labelDefault: i18n.t('diary.toolbar_todo_list', '待办列表')
  },
  quote: {
    id: 'quote',
    labelKey: 'diary.toolbar_quote',
    labelDefault: i18n.t('diary.toolbar_quote', '引用')
  },
  codeBlock: {
    id: 'codeBlock',
    labelKey: 'diary.toolbar_code_block',
    labelDefault: i18n.t('diary.toolbar_code_block', '代码块')
  },
  table: {
    id: 'table',
    labelKey: 'diary.shortcut_table',
    labelDefault: i18n.t('diary.shortcut_table', '插入表格')
  },
  hr: {
    id: 'hr',
    labelKey: 'diary.toolbar_hr',
    labelDefault: i18n.t('diary.toolbar_hr', '插入分割线')
  },
  image: {
    id: 'image',
    labelKey: 'diary.toolbar_insert_image',
    labelDefault: i18n.t('diary.toolbar_insert_image', '插入图片')
  }
}

function isLegacyIgnoredId(id: string): boolean {
  return id === 'divider' || id.startsWith('divider_') || id === 'readAloud'
}

export function normalizeMarkdownToolbarOrder(
  saved: string[] | null | undefined
): MarkdownToolbarToolId[] {
  if (!saved?.length) return [...DEFAULT_MARKDOWN_TOOLBAR_ORDER]

  const valid = new Set(MARKDOWN_TOOLBAR_TOOL_IDS)
  const seen = new Set<MarkdownToolbarToolId>()
  const ordered: MarkdownToolbarToolId[] = []

  for (const id of saved) {
    if (isLegacyIgnoredId(id)) continue
    if (!valid.has(id as MarkdownToolbarToolId) || seen.has(id as MarkdownToolbarToolId)) continue
    ordered.push(id as MarkdownToolbarToolId)
    seen.add(id as MarkdownToolbarToolId)
  }

  for (const id of MARKDOWN_TOOLBAR_TOOL_IDS) {
    if (!seen.has(id)) ordered.push(id)
  }

  return ordered
}
