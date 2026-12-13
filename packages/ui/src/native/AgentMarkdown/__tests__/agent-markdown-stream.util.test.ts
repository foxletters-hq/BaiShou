import { describe, expect, it } from 'vitest'
import {
  applyAlphaToColor,
  completeStreamingMarkdownSlice,
  computeStreamingRevealStep,
  computeStreamingTailAlpha,
  computeTargetRevealRate,
  snapStreamingRevealIndex,
  splitStreamingMarkdownBlocks,
  stepRevealVelocity
} from '../agent-markdown-stream.util'
import { getStableAstNodeKey } from '../../MarkdownRenderer/legacy-markdown-streaming-tail'

describe('agent-markdown-stream.util', () => {
  it('computes continuous adaptive reveal rate, smooth velocity slewing, and step size', () => {
    expect(computeTargetRevealRate(0, true)).toBe(0)
    expect(computeTargetRevealRate(10, true)).toBe(38)
    expect(computeTargetRevealRate(60, true)).toBe(84)
    expect(computeTargetRevealRate(200, true)).toBe(182)
    expect(computeTargetRevealRate(600, true)).toBe(280)
    expect(computeTargetRevealRate(20, false)).toBe(85)
    expect(computeTargetRevealRate(200, false)).toBe(340)

    // 速率惯性追踪应平滑爬升与缓降，不因突发大包瞬间跳速
    const acc1 = stepRevealVelocity(30, 180, 0.032)
    expect(acc1).toBeGreaterThan(30)
    expect(acc1).toBeLessThan(70)
    const dec1 = stepRevealVelocity(180, 30, 0.032)
    expect(dec1).toBeLessThan(180)
    expect(dec1).toBeGreaterThan(150)

    expect(computeStreamingRevealStep(0, true)).toBe(0)
    expect(computeStreamingRevealStep(6, true)).toBe(1)
    expect(computeStreamingRevealStep(48, true)).toBe(2)
    expect(computeStreamingRevealStep(120, true)).toBe(4)
    expect(computeStreamingRevealStep(400, true)).toBe(9)
    expect(computeStreamingRevealStep(20, false)).toBe(3)
    expect(computeStreamingRevealStep(160, false)).toBe(11)
  })

  it('splits streaming markdown into cacheable top-level blocks while preserving fences, lists, blockquotes, and ref links', () => {
    expect(splitStreamingMarkdownBlocks('')).toEqual([])
    expect(splitStreamingMarkdownBlocks('单段正文内容')).toEqual(['单段正文内容'])

    expect(splitStreamingMarkdownBlocks('## 小节标题\n\n第一段正文。\n\n第二段正文。')).toEqual([
      '## 小节标题',
      '第一段正文。',
      '第二段正文。'
    ])

    const withCodeFence = '前置说明。\n\n```ts\nconst a = 1\n\nconst b = 2\n```\n\n后续总结。'
    expect(splitStreamingMarkdownBlocks(withCodeFence)).toEqual([
      '前置说明。',
      '```ts\nconst a = 1\n\nconst b = 2\n```',
      '后续总结。'
    ])

    const withLooseOrderedList = '步骤如下：\n\n1. 第一步\n\n2. 第二步\n\n全部完成。'
    expect(splitStreamingMarkdownBlocks(withLooseOrderedList)).toEqual([
      '步骤如下：\n\n1. 第一步\n\n2. 第二步',
      '全部完成。'
    ])

    const withBlockquoteAndContinuation = '> 引用第一段\n\n> 引用第二段\n\n普通尾段。'
    expect(splitStreamingMarkdownBlocks(withBlockquoteAndContinuation)).toEqual([
      '> 引用第一段\n\n> 引用第二段',
      '普通尾段。'
    ])

    const withReferenceLink = '查看 [示例文档][ref]\n\n[ref]: https://example.com'
    expect(splitStreamingMarkdownBlocks(withReferenceLink)).toEqual([withReferenceLink])
  })

  it('snaps reveal cursor past surrogate pairs, markdown markers, and link URLs', () => {
    const emojiText = '你好😀世界'
    // '你好' length 2, '😀' is index 2..4 (surrogate pair)
    expect(snapStreamingRevealIndex(emojiText, 3)).toBe(4)

    const boldText = '这是 **重点** 内容'
    // index 4 lands inside '**'
    expect(snapStreamingRevealIndex(boldText, 4)).toBe(5)

    const linkText = '查看 [引用](baishou-cite://turn/1) 详情'
    // index 8 lands inside '(baishou-cite://turn/1)'
    const snappedLink = snapStreamingRevealIndex(linkText, 12)
    expect(linkText.slice(0, snappedLink)).toBe('查看 [引用](baishou-cite://turn/1)')
  })

  it('auto-closes unclosed code fences and inline emphasis during partial streaming', () => {
    expect(completeStreamingMarkdownSlice('```ts\nconst x = 1', true)).toBe(
      '```ts\nconst x = 1\n```'
    )
    expect(completeStreamingMarkdownSlice('这是 **加粗中', true)).toBe('这是 **加粗中**')
    expect(completeStreamingMarkdownSlice('调用 `foo.bar', true)).toBe('调用 `foo.bar`')
    expect(completeStreamingMarkdownSlice('已完成 **加粗** 文本', false)).toBe(
      '已完成 **加粗** 文本'
    )
  })

  it('computes monotonically decreasing tail alpha from solid boundary to tip and applies color alpha', () => {
    const nearSolid = computeStreamingTailAlpha(0, 28)
    const middle = computeStreamingTailAlpha(13, 28)
    const atTip = computeStreamingTailAlpha(27, 28)

    expect(nearSolid).toBeGreaterThan(middle)
    expect(middle).toBeGreaterThan(atTip)
    expect(atTip).toBeGreaterThanOrEqual(0.08)
    expect(nearSolid).toBeLessThanOrEqual(1)

    expect(applyAlphaToColor('#1F2937', 0.5)).toBe('rgba(31, 41, 55, 0.500)')
    expect(applyAlphaToColor('rgb(255, 255, 255)', 0.25)).toBe('rgba(255, 255, 255, 0.250)')
    expect(applyAlphaToColor('#1F2937', 1)).toBe('#1F2937')
  })

  it('produces stable positional keys for markdown AST nodes', () => {
    const root = { type: 'body', index: 0 }
    const para = { type: 'paragraph', index: 2 }
    const textGroup = { type: 'textgroup', index: 0 }
    const leaf = { type: 'text', index: 1 }

    expect(getStableAstNodeKey(leaf, [textGroup, para, root])).toBe('md_2_0_1_text')
    expect(getStableAstNodeKey(para, [root])).toBe('md_2_paragraph')
  })
})
