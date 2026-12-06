import { DIARY_EDITOR_OVERLAY_Z } from '../editorOverlayZIndex'
import { IMAGE_SIZE_CONFIG } from '../utils/image-utils'

/**
 * 代码块、图片、占位、日记标签与表格 tooltip。
 * 这些是正文装饰，不是表格格子结构，单独改图片/标签时不必打开 chrome 表。
 */
export const editorThemeMarkdown = {
  '.cm-code': {
    fontFamily: 'var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)',
    backgroundColor: 'var(--bg-surface-normal)',
    padding: '2px 6px',
    borderRadius: '4px',
    fontSize: '0.9em'
  },
  '.cm-codeBlock': {
    fontFamily: 'var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)',
    backgroundColor: 'var(--bg-surface-normal)',
    padding: '16px',
    borderRadius: '8px',
    border: '1px solid var(--border-subtle)',
    margin: '16px 0',
    fontSize: '0.9em',
    overflowX: 'auto',
    lineHeight: '1.6'
  },

  // 围栏代码块行级灰底（inline live preview）
  '.cm-rendered-codeBlock': {
    fontFamily: 'var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)',
    backgroundColor: 'var(--bg-surface-normal)',
    fontSize: '0.9em',
    lineHeight: '1.5'
  },
  '.cm-code-line': {
    backgroundColor: 'var(--bg-code-block) !important',
    fontFamily: 'var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)',
    fontSize: '0.9em',
    paddingLeft: '12px !important',
    paddingRight: '12px !important',
    minHeight: '1.5em',
    lineHeight: '1.5'
  },
  '.cm-code-line .cm-rendered-inline-code': {
    display: 'inline',
    height: 'auto',
    backgroundColor: 'transparent !important',
    padding: '0 !important',
    margin: '0 !important',
    borderRadius: '0 !important',
    fontFamily: 'inherit',
    fontSize: 'inherit',
    lineHeight: 'inherit'
  },
  '.cm-activeLine.cm-code-line': {
    backgroundColor: 'var(--bg-code-block) !important'
  },
  '.cm-line.cm-wb-properties': {
    backgroundColor:
      'color-mix(in srgb, var(--text-primary) 4%, var(--bg-surface-low, var(--bg-editor)))',
    padding: '4px 12px'
  },
  '.cm-line.cm-wb-properties-first': {
    paddingTop: '14px',
    borderTopLeftRadius: '8px',
    borderTopRightRadius: '8px'
  },
  '.cm-line.cm-wb-properties-last': {
    paddingBottom: '26px',
    borderBottomLeftRadius: '8px',
    borderBottomRightRadius: '8px'
  },
  '.cm-wb-property-key': {
    color: 'var(--text-secondary)',
    fontWeight: '600'
  },
  '.cm-line.cm-wb-hr': {
    position: 'relative',
    minHeight: '1.5em',
    paddingTop: '14px',
    paddingBottom: '14px'
  },
  '.cm-wb-hr-widget': {
    display: 'inline-block',
    width: '100%',
    height: '0',
    margin: '0',
    borderTop: '1px solid var(--border-control)',
    verticalAlign: 'middle',
    pointerEvents: 'none',
    boxSizing: 'border-box'
  },
  '.cm-code-line-top': {
    paddingTop: '4px !important',
    minHeight: 'calc(1.5em + 4px)',
    borderTopLeftRadius: '6px',
    borderTopRightRadius: '6px'
  },
  '.cm-code-line-bottom': {
    paddingBottom: '4px !important',
    minHeight: 'calc(1.5em + 4px)',
    borderBottomLeftRadius: '6px',
    borderBottomRightRadius: '6px'
  },
  '.cm-code-line-top.cm-code-line-bottom': {
    minHeight: 'calc(1.5em + 8px)'
  },
  '.cm-rendered-codeMark': {
    color: 'var(--text-tertiary)',
    fontSize: '0.85em',
    userSelect: 'none'
  },
  '.cm-link': {
    color: 'var(--color-primary)',
    textDecoration: 'none'
  },
  '.cm-url': {
    color: 'var(--text-tertiary)',
    fontSize: '0.85em'
  },
  '.cm-strikethrough': {
    textDecoration: 'line-through',
    color: 'var(--text-tertiary)'
  },
  '.cm-strong': { fontWeight: '700' },
  '.cm-emphasis': { fontStyle: 'italic' },
  '.cm-image': {
    maxWidth: '100%',
    height: 'auto',
    borderRadius: '8px',
    cursor: 'pointer'
  },
  // 图片容器与占位统一采用 inline-block + vertical-align: bottom，避免 CM6 行内 replace widget
  // 前后的 .cm-widgetBuffer 被 block 容器拆成上下两行幽灵匿名行盒（原导致约 36~40px 空白死区）
  '.cm-image-container': {
    position: 'relative',
    display: 'inline-block',
    verticalAlign: 'bottom',
    maxWidth: '100%',
    width: 'fit-content',
    margin: 'var(--spacing-xs-plus, 6px) 0',
    borderRadius: 'var(--radius-sm, 8px)',
    boxSizing: 'border-box'
  },
  // 恢复图片行 cm-widgetBuffer 的 1em 高度并底对齐，避免双端光标停在图片前后边界时
  // 受全局 height: 0 影响渲染出 0px 不可见光标或巨型光标，同时避免 baseline 撑出多余 descender 留白
  '& .cm-line:has(.cm-image-container, .cm-image-placeholder) > .cm-widgetBuffer': {
    height: '1em',
    verticalAlign: 'bottom'
  },
  // 退格待删态：内嵌四边主色圆角边框 + 轻遮罩，满宽移动端图片也不会被滚动容器左右裁切；
  // 同时隐藏桌面端 .cm-image-active 外描边，避免双层叠框
  '.cm-image-container.cm-image-delete-armed': {
    outline: 'none'
  },
  '.cm-image-container.cm-image-delete-armed::after, .cm-image-placeholder.cm-image-delete-armed::after':
    {
      content: '""',
      position: 'absolute',
      inset: '0',
      borderRadius: 'var(--radius-sm, 8px)',
      boxShadow: 'inset 0 0 0 2.5px var(--color-primary)',
      backgroundColor: 'color-mix(in srgb, var(--color-primary) 12%, transparent)',
      pointerEvents: 'none',
      zIndex: '2'
    },
  '.cm-image-container.cm-image-container--unsized': {
    maxWidth: `min(100%, ${IMAGE_SIZE_CONFIG.defaultDisplayWidth}px)`
  },
  '.cm-image-placeholder': {
    position: 'relative',
    display: 'inline-block',
    verticalAlign: 'bottom',
    width: '100%',
    minHeight: '96px',
    margin: 'var(--spacing-xs-plus, 6px) 0',
    borderRadius: 'var(--radius-sm, 8px)',
    backgroundColor: 'var(--bg-surface-normal)',
    border: '1px dashed var(--border-subtle)',
    boxSizing: 'border-box'
  },
  '.cm-image-resizable': {
    display: 'block',
    maxWidth: '100%',
    width: 'auto',
    height: 'auto',
    borderRadius: '8px',
    cursor: 'pointer'
  },
  '.cm-placeholder': {
    color: 'var(--text-tertiary)',
    opacity: '0.6',
    fontSize: 'inherit',
    lineHeight: 'inherit'
  },
  '.cm-diary-tag-token': {
    display: 'inline-block',
    borderRadius: '6px',
    padding: '0 7px',
    margin: '0 6px 0 0',
    // 与正文同字号，不再单独放大；紧凑行高避免把圆角描边标签撑成厚重糖果块
    fontSize: 'inherit',
    fontWeight: '500',
    lineHeight: '1.35',
    verticalAlign: 'baseline',
    boxSizing: 'border-box',
    color: 'var(--diary-tag-fg, #334155)',
    backgroundColor: 'var(--diary-tag-bg, rgba(15, 23, 42, 0.035))',
    border: '1px solid var(--diary-tag-border, rgba(15, 23, 42, 0.08))',
    transition: 'background-color 150ms ease, border-color 150ms ease, color 150ms ease'
  },
  '.cm-diary-tag-token:hover': {
    color: 'var(--diary-tag-hover-fg, #0f172a)',
    backgroundColor: 'var(--diary-tag-hover-bg, rgba(15, 23, 42, 0.06))',
    borderColor:
      'var(--diary-tag-hover-border, color-mix(in srgb, var(--color-primary, #5ba8f5) 36%, rgba(15, 23, 42, 0.12)))'
  },
  '[data-theme="dark"] & .cm-diary-tag-token': {
    color: 'var(--diary-tag-fg, #cbd5e1)',
    backgroundColor: 'var(--diary-tag-bg, rgba(255, 255, 255, 0.055))',
    borderColor: 'var(--diary-tag-border, rgba(255, 255, 255, 0.10))'
  },
  '[data-theme="dark"] & .cm-diary-tag-token:hover': {
    color: 'var(--diary-tag-hover-fg, #f1f5f9)',
    backgroundColor: 'var(--diary-tag-hover-bg, rgba(255, 255, 255, 0.09))',
    borderColor:
      'var(--diary-tag-hover-border, color-mix(in srgb, var(--color-primary, #5ba8f5) 44%, rgba(255, 255, 255, 0.16)))'
  },
  '& .cm-line:has(.cm-diary-tag-token)': {
    lineHeight: 'inherit'
  },

  /* 行列菜单用实底，z-index 略高于正文右键菜单，避免半透明叠到正文上 */
  '.cm-tooltip.tbl-menu-tooltip': {
    border: 'none',
    padding: 0,
    backgroundColor: 'transparent',
    zIndex: String(DIARY_EDITOR_OVERLAY_Z.tableMenu),
    boxSizing: 'border-box',
    overflow: 'visible'
  },
  '.cm-tooltip.tbl-menu-tooltip .tbl-menu': {
    backgroundColor: 'var(--bg-surface-raised)',
    border: '1px solid var(--border-muted)',
    boxShadow: 'var(--shadow-md, 0 4px 12px rgba(0, 0, 0, 0.12))',
    borderRadius: 'var(--radius-sm, 8px)',
    zIndex: String(DIARY_EDITOR_OVERLAY_Z.tableMenu)
  }
}
