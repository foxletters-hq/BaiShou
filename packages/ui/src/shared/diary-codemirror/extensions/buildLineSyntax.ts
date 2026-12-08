import type { EditorState } from '@codemirror/state'
import {
  blockquoteLineStyle,
  headingLineStyles,
  headingMarkStyle,
  hideSyntaxReplaceSpec,
  hrLineStyle,
  hrWidgetReplaceSpec,
  inlineCodeMark
} from './styles'
import { pushLineDecoration, pushReplaceDecoration, type DecorationMark } from './decorationMarks'
import { forEachLineNumberInWindows, type LineRangeWindow } from './viewportLineWindow'
import type { DiaryCmPlatform } from '../types'

/** CommonMark ATX 标题需要 `#` 后有空白；`#标签` 是日记标签，不能当标题吃掉首个 `#` */
const ATX_HEADING_PREFIX_RE = /^(#{1,6})(?:\s+|$)/
const BLOCKQUOTE_PREFIX_RE = /^(\s*>\s?)/
/** CommonMark 风格 thematic break：至少 3 个相同 `-` / `*` / `_`，允许中间空格 */
const HR_LINE_RE = /^\s*([-*_])(?:\s*\1){2,}\s*$/
const STRONG_WRAPPER_RE = /\*\*(.+?)\*\*/g
const EMPHASIS_WRAPPER_RE = /(?<!\*)\*([^*]+)\*(?!\*)/g
const INLINE_CODE_WRAPPER_RE = /`([^`]+)`/g
const STRIKETHROUGH_WRAPPER_RE = /~~(.+?)~~/g

function selectionIntersectsRange(state: EditorState, from: number, to: number): boolean {
  for (const range of state.selection.ranges) {
    if (range.from < to && range.to > from) return true
  }
  return false
}

/** 引用块末尾的空 `>` 行：后面没有紧邻的引用行 */
function isTrailingEmptyBlockquoteLine(
  doc: EditorState['doc'],
  lineNumber: number,
  content: string
): boolean {
  if (content.trim().length > 0) return false
  if (lineNumber >= doc.lines) return true
  return !BLOCKQUOTE_PREFIX_RE.test(doc.line(lineNumber + 1).text)
}

function mayBeHrLine(text: string): boolean {
  if (text.length < 3) return false
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code === 32 || code === 9) continue
    // '-' (45), '*' (42), '_' (95)
    return code === 45 || code === 42 || code === 95
  }
  return false
}

function hideDelimiterRuns(
  marks: DecorationMark[],
  doc: EditorState['doc'],
  hideSpec: Parameters<typeof import('@codemirror/view').Decoration.replace>[0],
  lineFrom: number,
  text: string,
  re: RegExp,
  delimiterGroup: number,
  state: EditorState
): void {
  re.lastIndex = 0
  let match = re.exec(text)
  while (match) {
    const full = match[0]
    const inner = match[delimiterGroup] ?? ''
    const openLen = full.indexOf(inner)
    const closeLen = full.length - openLen - inner.length
    const runFrom = lineFrom + match.index
    const runTo = lineFrom + match.index + full.length

    if (!selectionIntersectsRange(state, runFrom, runTo)) {
      if (openLen > 0) {
        pushReplaceDecoration(
          marks,
          doc,
          lineFrom + match.index,
          lineFrom + match.index + openLen,
          hideSpec
        )
      }
      if (closeLen > 0) {
        pushReplaceDecoration(
          marks,
          doc,
          lineFrom + match.index + openLen + inner.length,
          lineFrom + match.index + full.length,
          hideSpec
        )
      }
    }
    match = re.exec(text)
  }
}

/** 行内代码：编辑时反引号留在灰底内，光标离开后隐藏反引号 */
function styleInlineCodeRuns(
  marks: DecorationMark[],
  doc: EditorState['doc'],
  hideSpec: Parameters<typeof import('@codemirror/view').Decoration.replace>[0],
  lineFrom: number,
  text: string,
  state: EditorState,
  inlineCodeKeySet?: Set<string>
): void {
  INLINE_CODE_WRAPPER_RE.lastIndex = 0
  let match = INLINE_CODE_WRAPPER_RE.exec(text)
  while (match) {
    const full = match[0]
    const inner = match[1] ?? ''
    const openLen = full.indexOf(inner)
    const closeLen = full.length - openLen - inner.length
    const from = lineFrom + match.index
    const to = from + full.length
    const innerFrom = from + openLen
    const innerTo = innerFrom + inner.length
    const editing = selectionIntersectsRange(state, from, to)

    // 灰底包住整段（含反引号）；chip 用固定行高，显示 ` 时不会撑高
    if (from < to) {
      marks.push(inlineCodeMark.range(from, to))
      inlineCodeKeySet?.add(`${from}:${to}`)
    }
    if (!editing) {
      if (openLen > 0) {
        pushReplaceDecoration(marks, doc, from, from + openLen, hideSpec)
      }
      if (closeLen > 0) {
        pushReplaceDecoration(marks, doc, innerTo, to, hideSpec)
      }
    }
    match = INLINE_CODE_WRAPPER_RE.exec(text)
  }
}

export function collectLineSyntaxDecorations(
  state: EditorState,
  activeLines: Set<number>,
  marks: DecorationMark[],
  skipLineNumbers: Set<number> | undefined,
  platform?: DiaryCmPlatform,
  lineWindows?: readonly LineRangeWindow[],
  inlineCodeKeySet?: Set<string>
): void {
  const doc = state.doc
  const hideSpec = hideSyntaxReplaceSpec(platform?.interactionMode === 'touch')

  forEachLineNumberInWindows(doc, lineWindows, (lineNum) => {
    if (skipLineNumbers?.has(lineNum)) return
    const line = doc.line(lineNum)
    const text = line.text
    if (text.length === 0) return
    const isActiveLine = activeLines.has(lineNum)

    if (text.charCodeAt(0) === 35) {
      const heading = text.match(ATX_HEADING_PREFIX_RE)
      if (heading) {
        const lineStyle = headingLineStyles[heading[1].length]
        if (lineStyle) pushLineDecoration(marks, lineStyle, line.from)
        const markTo = line.from + heading[0].length
        if (!isActiveLine) {
          pushReplaceDecoration(marks, doc, line.from, markTo, hideSpec)
        } else if (line.from < markTo) {
          marks.push(headingMarkStyle.range(line.from, markTo))
        }
        return
      }
    }

    // 表格分隔行含 `|`，不当作分割线
    if (mayBeHrLine(text) && !text.includes('|') && HR_LINE_RE.test(text)) {
      pushLineDecoration(marks, hrLineStyle, line.from)
      if (!isActiveLine && line.from < line.to) {
        pushReplaceDecoration(marks, doc, line.from, line.to, hrWidgetReplaceSpec)
      }
      return
    }

    if (text.includes('>')) {
      const quote = text.match(BLOCKQUOTE_PREFIX_RE)
      if (quote) {
        if (!isActiveLine) {
          pushReplaceDecoration(marks, doc, line.from, line.from + quote[0].length, hideSpec)
        }
        const quoteContent = text.slice(quote[0].length)
        if (isActiveLine || !isTrailingEmptyBlockquoteLine(doc, lineNum, quoteContent)) {
          pushLineDecoration(marks, blockquoteLineStyle, line.from)
        }
      }
    }

    const hasAsterisk = text.includes('*')
    if (hasAsterisk) {
      if (text.includes('**')) {
        hideDelimiterRuns(marks, doc, hideSpec, line.from, text, STRONG_WRAPPER_RE, 1, state)
      }
    }
    if (text.includes('~~')) {
      hideDelimiterRuns(marks, doc, hideSpec, line.from, text, STRIKETHROUGH_WRAPPER_RE, 1, state)
    }
    if (text.includes('`') && !text.includes('```')) {
      styleInlineCodeRuns(marks, doc, hideSpec, line.from, text, state, inlineCodeKeySet)
    }
    if (hasAsterisk) {
      hideDelimiterRuns(marks, doc, hideSpec, line.from, text, EMPHASIS_WRAPPER_RE, 1, state)
    }
  })
}
