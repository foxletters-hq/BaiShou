import { describe, expect, it } from 'vitest'
import {
  composeDiaryEditorContent,
  countDiaryNetWords,
  extractDiaryCleanProseAndSlots,
  stripDiaryYamlFrontmatter
} from '../../index'

function buildLongRealisticJournalMarkdown(): {
  rawMarkdown: string
  bodyWithoutFrontmatter: string
  tags: string[]
} {
  const tags = ['黄仁勋', '爸爸']
  const paragraphA =
    '凌晨测试了 Swarm 多智能体协作流水线，确认 v2.0.0 构建包在 16KB 页对齐与 SQLite 索引层表现稳定，同时核对了 `Stripe` 回调幂等逻辑与跨端同步链路。'
  const paragraphB =
    '上午继续梳理双端渲染细节，记录架构演进思考、模块边界约束与回归验证清单，保证每一处状态读取都严格对齐单一数据源，消除任何隐式截断导致的统计偏差。'

  const bodyLines = [
    '###### 00:53 - 凌晨技术思考与驻足惊叹',
    '#黄仁勋 #爸爸',
    '',
    ...Array.from({ length: 18 }, (_, i) => `${paragraphA}第 ${i + 1} 轮基准采样记录完成。`),
    '',
    '![清晨架构草图](Attachments/2026-12-01_1.webp)',
    '',
    '##### 14:20',
    ...Array.from({ length: 18 }, (_, i) => `${paragraphB}阶段核验批次 ${i + 1} 数据正常。`),
    '',
    '###### 22:40',
    '睡前补充收尾总结：Swarm 编排、v2.0.0 门禁、`Stripe` 沙盒对账与 16KB 产物校验全部闭环。',
    '![晚间验收截图](Attachments/2026-12-01_2.png)'
  ]

  const bodyWithoutFrontmatter = bodyLines.join('\n')
  const rawMarkdown = [
    '---',
    'id: 1733011200000',
    'date: 2026-12-01',
    'weather: sunny',
    'mood: Happy',
    'is_favorite: true',
    'tags: [黄仁勋, 爸爸]',
    '---',
    '',
    bodyWithoutFrontmatter
  ].join('\n')

  return { rawMarkdown, bodyWithoutFrontmatter, tags }
}

describe('diary-word-count.util (Plan A net word count SSOT)', () => {
  it('computes identical net word count > 2000 across raw frontmatter markdown, stripped body, and composed editor content', () => {
    const { rawMarkdown, bodyWithoutFrontmatter, tags } = buildLongRealisticJournalMarkdown()
    expect(bodyWithoutFrontmatter.length).toBeGreaterThan(2200)

    const fromRaw = extractDiaryCleanProseAndSlots(rawMarkdown)
    const fromStrippedBody = countDiaryNetWords(bodyWithoutFrontmatter)
    const composedEditor = composeDiaryEditorContent(bodyWithoutFrontmatter, tags)
    const fromComposedEditor = countDiaryNetWords(composedEditor)

    expect(fromRaw.wordCount).toBeGreaterThan(2000)
    expect(fromRaw.timeSlots).toEqual(['00:53', '14:20', '22:40'])
    expect(fromStrippedBody).toBe(fromRaw.wordCount)
    expect(fromComposedEditor).toBe(fromRaw.wordCount)

    // 即使外部导入文件的标签仅存在于 YAML Frontmatter、打开编辑器时由 composeDiaryEditorContent 补入独立标签行，字数也必须一字不差
    const bodyWithoutInlineTagLine = bodyWithoutFrontmatter.replace('#黄仁勋 #爸爸\n\n', '')
    const composedFromFrontmatterOnlyTags = composeDiaryEditorContent(
      bodyWithoutInlineTagLine,
      tags
    )
    expect(composedFromFrontmatterOnlyTags).toContain('#黄仁勋 #爸爸')
    expect(countDiaryNetWords(bodyWithoutInlineTagLine)).toBe(fromRaw.wordCount)
    expect(countDiaryNetWords(composedFromFrontmatterOnlyTags)).toBe(fromRaw.wordCount)
  })

  it('counts heading title text after timestamp while skipping pure timestamp headings and dedicated tag lines', () => {
    const sample = [
      '---',
      'date: 2026-12-01',
      '---',
      '###### 00:53 - 爸爸驻足惊叹 Swarm v2.0.0',
      '#黄仁勋 #爸爸',
      '##### 09:20',
      '阅读 `Stripe` 文档与 16KB 对齐规范。'
    ].join('\n')

    const res = extractDiaryCleanProseAndSlots(sample)
    expect(res.timeSlots).toEqual(['00:53', '09:20'])
    // 第 1 行标题剥离 ###### 后："00"(1) + "53"(1) + "爸爸驻足惊叹"(6) + "Swarm"(1) + "v2"(1) + "0"(1) + "0"(1) = 12
    // #黄仁勋 #爸爸 与 ##### 09:20 均不计入正文字数
    // 正文行："阅读"(2) + "Stripe"(1) + "文档与"(3) + "16KB"(1) + "对齐规范"(4) = 11
    // 合计 23 字
    expect(res.wordCount).toBe(23)
    expect(
      countDiaryNetWords(
        '###### 00:53 - 爸爸驻足惊叹 Swarm v2.0.0\n#黄仁勋 #爸爸\n##### 09:20\n阅读 `Stripe` 文档与 16KB 对齐规范。'
      )
    ).toBe(23)
  })

  it('does not misidentify Markdown horizontal rules in editor prose as YAML frontmatter', () => {
    const proseWithHorizontalRules = [
      '---',
      '第一段正文内容记录六个汉字',
      '---',
      '第二段正文内容'
    ].join('\n')

    expect(stripDiaryYamlFrontmatter(proseWithHorizontalRules)).toBe(proseWithHorizontalRules)
    expect(countDiaryNetWords(proseWithHorizontalRules)).toBe(20)
  })

  it('handles embedded large Base64 images, nested linked images, and unclosed parentheses in linear time without counting Base64 noise', () => {
    const base64Payload = 'A'.repeat(120_000)
    const unclosedParens = `[${'('.repeat(2000)}](${'x'.repeat(20000)}`
    const sample = [
      '###### 08:30',
      `清晨记录十个汉字在这里`,
      `![inline](data:image/png;base64,${base64Payload})`,
      `[![图说](local/thumb.png)](https://example.com/view(1))`,
      `参考 [白守文档](https://example.com/guide(v2)) 说明`,
      unclosedParens
    ].join('\n')

    const start = Date.now()
    const res = extractDiaryCleanProseAndSlots(sample)
    const elapsedMs = Date.now() - start

    expect(elapsedMs).toBeLessThan(500)
    expect(res.timeSlots).toEqual(['08:30'])
    // 不应把 base64 长串计入额外词数：正文包含 11汉字("清晨记录十个汉字在这里") + "参考"(2) + "白守文档"(4) + "说明"(2) + 未闭合长串里的 1 个拉丁词 = 20
    expect(res.wordCount).toBe(20)
    expect(res.cleanedForText).not.toContain(base64Payload.slice(0, 100))
  })
})
