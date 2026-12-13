import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EditorState, Text } from '@codemirror/state'
import { markdown } from '@codemirror/lang-markdown'
import { afterEach, describe, expect, it } from 'vitest'
import { createDiaryCodeMirror } from '../createDiaryCodeMirror'
import { buildMarkerHidingDecorations } from '../extensions/build'
import {
  collectFencedCodeBlockRanges,
  findFencedCodeBlockNearPos
} from '../extensions/fencedCodeScan'
import { tablePreviewField } from '../extensions/tablePreviewField'

const dir = dirname(fileURLToPath(import.meta.url))

describe('diary-codemirror IME composition & fenced block perf', () => {
  let parent: HTMLElement | null = null

  afterEach(() => {
    parent?.remove()
    parent = null
  })

  it('defers full-doc onChange during IME composition and flushes reliably after composition', async () => {
    parent = document.createElement('div')
    document.body.appendChild(parent)
    const emitted: string[] = []

    const view = createDiaryCodeMirror(parent, {
      content: '初始段落\n',
      platform: { resolveAttachmentUrl: (u) => u, interactionMode: 'mouse' },
      onChange: (next) => emitted.push(next)
    })
    emitted.length = 0

    let mockComposing = true
    Object.defineProperty(view, 'composing', {
      configurable: true,
      get: () => mockComposing
    })

    // 模拟拼音输入中间帧：doc 变化但 view.composing === true，不应触发全文 onChange
    view.dispatch({
      changes: { from: view.state.doc.length, insert: 'ni' }
    })
    view.dispatch({
      changes: { from: view.state.doc.length, insert: 'hao' }
    })
    expect(emitted).toHaveLength(0)

    // 模拟候选词上屏完成：composing 变回 false 并触发 compositionend，准确回传一次完整文本
    mockComposing = false
    view.contentDOM.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    await new Promise((resolve) => queueMicrotask(resolve))

    expect(emitted).toEqual(['初始段落\nnihao'])

    // 模拟组合态失焦兜底（如直接点击返回/保存按钮）：blur 立即 flush，零丢字
    emitted.length = 0
    mockComposing = true
    view.dispatch({
      changes: { from: view.state.doc.length, insert: '!' }
    })
    expect(emitted).toHaveLength(0)

    view.contentDOM.dispatchEvent(new FocusEvent('blur'))
    expect(emitted).toEqual(['初始段落\nnihao!'])

    view.destroy()
  })

  it('extracts hovered fenced code block locally and caches per immutable Text instance', () => {
    const raw = [
      '# 标题',
      ...Array.from({ length: 200 }, (_, i) => `普通正文第 ${i + 1} 行`),
      '```ts',
      'const alpha = 1',
      'const beta = 2',
      '```',
      ...Array.from({ length: 200 }, (_, i) => `尾部正文第 ${i + 1} 行`),
      '```',
      'plain block',
      '```'
    ].join('\n')

    const doc = Text.of(raw.split('\n'))
    const tsFenceOffset = raw.indexOf('const alpha = 1')
    const localBlock = findFencedCodeBlockNearPos(doc, tsFenceOffset)
    expect(localBlock).not.toBeNull()
    expect(localBlock?.content).toBe('const alpha = 1\nconst beta = 2')

    const firstScan = collectFencedCodeBlockRanges(doc)
    const secondScan = collectFencedCodeBlockRanges(doc)
    expect(secondScan).toBe(firstScan)
    expect(firstScan).toHaveLength(2)

    const plainOffset = raw.indexOf('plain block')
    expect(findFencedCodeBlockNearPos(doc, plainOffset)?.content).toBe('plain block')
  })

  it('uses var(--font-family) instead of hardcoded system-ui in table menu theme', () => {
    const tableMenuTheme = readFileSync(join(dir, '../theme/editor-theme-table-menu.ts'), 'utf8')
    expect(tableMenuTheme).toContain("fontFamily: 'var(--font-family)'")
    expect(tableMenuTheme).not.toContain('system-ui')
  })

  it('culls off-viewport live-preview decorations on large docs while keeping fenced block borders accurate', () => {
    const lines = [
      '# 顶部标题',
      ...Array.from({ length: 110 }, (_, i) => `顶部正文 ${i + 1} **加粗**`),
      '```ts',
      ...Array.from({ length: 60 }, (_, i) => `const line_${i + 1} = ${i}`),
      '```',
      ...Array.from({ length: 120 }, (_, i) => `底部正文 ${i + 1} **底部加粗**`),
      '## 底部二级标题'
    ]
    const state = EditorState.create({
      doc: lines.join('\n'),
      selection: { anchor: 0, head: 0 },
      extensions: [markdown()]
    })

    // 视口仅落在中部代码块内部（第 130~140 行），顶部第 1 行与底部最后一行远在 overscan 之外
    const visibleFrom = state.doc.line(130).from
    const visibleTo = state.doc.line(140).to
    const deco = buildMarkerHidingDecorations(
      state,
      { resolveAttachmentUrl: (u) => u, interactionMode: 'touch' },
      { hasFocus: true, visibleRanges: [{ from: visibleFrom, to: visibleTo }] }
    )

    let bottomHeadingDecorated = false
    const bottomLine = state.doc.line(state.doc.lines)
    deco.between(bottomLine.from, bottomLine.to, (_from, _to, value) => {
      if (value.spec.class === 'cm-rendered-h2') bottomHeadingDecorated = true
    })
    expect(bottomHeadingDecorated).toBe(false)

    // 中部代码块处于视口内：中间行应为普通 cm-code-line，不能误标为 top/bottom
    const midCodeLine = state.doc.line(135)
    const midLineClasses: string[] = []
    deco.between(midCodeLine.from, midCodeLine.from, (_from, _to, value) => {
      if (typeof value.spec.class === 'string') midLineClasses.push(value.spec.class)
    })
    expect(midLineClasses).toContain('cm-code-line')
    expect(midLineClasses).not.toContain('cm-code-line cm-code-line-top')
  })

  it('defers livePreview & tag-line decoration rebuilds while composing and rebuilds after compositionend', async () => {
    parent = document.createElement('div')
    document.body.appendChild(parent)
    const view = createDiaryCodeMirror(parent, {
      content: '已有正文\n',
      platform: {
        resolveAttachmentUrl: (u) => u,
        interactionMode: 'touch',
        scrollMode: 'viewport',
        tagLineMode: true
      }
    })

    let mockComposing = true
    Object.defineProperty(view, 'composing', {
      configurable: true,
      get: () => mockComposing
    })

    // 组合输入过程中插入标签文本：映射旧装饰而不中途拆卸重建新标签节点
    view.dispatch({
      changes: { from: view.state.doc.length, insert: '#新标签 ' },
      selection: { anchor: view.state.doc.length + 5, head: view.state.doc.length + 5 }
    })
    expect(parent.querySelector('.cm-diary-tag-token')).toBeNull()

    mockComposing = false
    view.contentDOM.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    await new Promise((resolve) => queueMicrotask(resolve))

    expect(parent.querySelector('.cm-diary-tag-token')?.textContent).toBe('#新标签')
    view.destroy()
  })

  it('preserves tablePreviewField DecorationSet reference on touch selection/typing outside tables', () => {
    const ext = tablePreviewField({
      resolveAttachmentUrl: (u) => u,
      interactionMode: 'touch'
    })
    const doc = '| A | B |\n| --- | --- |\n| 1 | 2 |\n\n表后普通段落'
    let state = EditorState.create({
      doc,
      selection: { anchor: doc.length, head: doc.length },
      extensions: [markdown(), ext]
    })

    // 提取初始表格 widget 引用
    const field = ext as Parameters<EditorState['field']>[0]
    const initialSet = state.field(field)

    // 表后纯光标移动：不应触发整表 DecorationSet 重建
    state = state.update({
      selection: { anchor: doc.length - 2, head: doc.length - 2 }
    }).state
    expect(state.field(field)).toBe(initialSet)

    // 表后追加普通文字：表格节点区间未变，DecorationSet 应原地保持
    state = state.update({
      changes: { from: doc.length, insert: '继续输入' },
      selection: { anchor: doc.length + 4, head: doc.length + 4 }
    }).state
    expect(state.field(field)).toBe(initialSet)
  })
})
