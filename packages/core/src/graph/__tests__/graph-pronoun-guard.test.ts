import { describe, expect, it, vi } from 'vitest'
import { graphNodeIdForEntity } from '@baishou/shared'
import { isDisallowedGraphEntityName, sanitizeGraphEntityAliases } from '../graph-entity-name.guard'
import { buildExtractPrompt } from '../graph-llm-extraction.prompt'
import {
  alignEntityPool,
  buildEntityAlignPrompt,
  buildNameCandidateJudgePrompt
} from '../graph-entity-align'
import { persistGraphExtractDraft } from '../graph-llm-extraction.persist'
import type { GraphExtractDraft } from '../graph-llm-extraction.types'
import { createService, FILE } from './graph-extract-commit.test-helpers'

const VAULT = 'vlt_aaaaaaaaaaaaaaaa'

describe('graph-entity-name.guard', () => {
  it('blocks bare Chinese, English, Japanese pronouns and generic placeholders', () => {
    const blocked = [
      '',
      '   ',
      '我',
      '你',
      '您',
      '他',
      '她',
      '它',
      'TA',
      'ta',
      '我们',
      '你们',
      '他们',
      '她们',
      '咱们',
      '对方',
      '那个人',
      '某人',
      '某某',
      '本人',
      '自己',
      '日记的主人',
      '作者',
      '用户',
      '「我」',
      '“他”',
      '(TA)',
      '[对方]',
      '"you"',
      'I',
      'me',
      'You',
      'he',
      'She',
      'they',
      'them',
      'someone',
      'that person',
      'author',
      'user',
      'わたし',
      'あなた',
      '彼女',
      '相手',
      '2026-12-02',
      '2026/12/02',
      '2026.12.02',
      '2026年12月2日',
      '12月2日',
      '「2026-08-04」',
      '今天',
      '昨天',
      '前天',
      '明天',
      '上周',
      '本周',
      '上个月',
      '这个月',
      '今年',
      '去年'
    ]
    for (const candidate of blocked) {
      expect(isDisallowedGraphEntityName(candidate), `should block "${candidate}"`).toBe(true)
    }
  })

  it('allows real entity names and explicitly whitelisted diary entry anchors', () => {
    const allowed = [
      'Alice',
      'Bob',
      '小明',
      '林他',
      '我爱我家',
      'TA咖啡',
      'YouTube',
      'MySQL',
      '五月天',
      '明天见计划',
      '2026年度复盘',
      '日记'
    ]
    for (const candidate of allowed) {
      expect(isDisallowedGraphEntityName(candidate), `should allow "${candidate}"`).toBe(false)
    }
    expect(
      isDisallowedGraphEntityName('2026-08-04', {
        allowedEntryNames: ['2026-08-04', 'entry', '日记']
      })
    ).toBe(false)
    expect(
      isDisallowedGraphEntityName('2026-08-03', {
        allowedEntryNames: ['2026-08-04', 'entry', '日记']
      })
    ).toBe(true)
  })

  it('sanitizes aliases by removing bare pronouns while deduplicating valid aliases', () => {
    expect(
      sanitizeGraphEntityAliases([
        'Bob哥',
        '他',
        'TA',
        '对方',
        '「你」',
        'bob哥',
        'Bob',
        '  ',
        123 as unknown as string
      ])
    ).toEqual(['Bob哥', 'Bob'])
  })
})

describe('graph extraction & alignment pronoun prompts', () => {
  it('reinforces adaptive perspective detection (including companion first-person logs), pronoun ban, and skip-on-ambiguity in buildExtractPrompt', () => {
    const prompt = buildExtractPrompt(
      '今天我陪Alice去书店，他挑了很久，我看着他笑得很开心。',
      '2026-08-04',
      'Alice'
    )
    expect(prompt.user).toContain('Alice')
    expect(prompt.user).toContain('禁止使用「日记的主人」')
    expect(prompt.user).toContain('切勿机械假定每篇日记的第一人称「我」必为「Alice」')
    expect(prompt.user).toContain('AI 伙伴或他人第一人称口吻记录')
    expect(prompt.user).not.toContain('日记默认叙述者为作者本人')
    expect(prompt.user).toContain('视角切换')
    expect(prompt.user).toContain('书信')
    expect(prompt.user).toContain('严禁将任何裸人称代词')
    expect(prompt.user).toContain('宁缺毋滥直接跳过')
    expect(prompt.user).toContain('由系统自动创建')
    expect(prompt.user).toContain('严禁在 entities 数组中输出具体日期')
  })

  it('adds perspective and pronoun verification guardrails to alignment prompts', () => {
    const alignPrompt = buildEntityAlignPrompt({
      incoming: [{ ref: 'i1', name: 'Bob', nodeType: 'person', aliases: [], summary: '朋友' }],
      existing: [
        { ref: 'e1', id: 'n1', name: 'Bob', nodeType: 'person', aliases: [], summary: '同事' }
      ]
    })
    expect(alignPrompt.user).toContain('书信')
    expect(alignPrompt.user).toContain('严禁仅凭代词')

    const candidatePrompt = buildNameCandidateJudgePrompt({
      incoming: { name: 'Bob', nodeType: 'person', aliases: [], summary: '朋友' },
      candidates: [{ id: 'n1', name: 'Bob', discriminator: '同事', aliases: [], summary: '同事' }],
      sourceContext: '给Alice的信里提到他今天来过。'
    })
    expect(candidatePrompt.user).toContain('代词归属存疑')
  })
})

describe('GraphLlmExtractionService & persist pronoun filtering', () => {
  it('filters bare pronoun entities, aliases, and edges in extractDraft', async () => {
    const { service } = createService({
      llm: async () =>
        JSON.stringify({
          entities: [
            {
              name: 'Alice',
              type: 'person',
              aliases: ['我', '小A', '本人'],
              summary: '作者',
              confidence: 95
            },
            {
              name: 'Bob',
              type: 'person',
              aliases: ['他', '对方', '老B'],
              summary: '朋友',
              confidence: 90
            },
            {
              name: '他',
              type: 'person',
              aliases: ['那个人'],
              summary: '未知人物',
              confidence: 70
            },
            { name: 'TA', type: 'person', aliases: [], summary: '代指', confidence: 60 },
            { name: '我', type: 'person', aliases: [], summary: '第一人称', confidence: 80 },
            { name: 'she', type: 'person', aliases: [], summary: 'pronoun', confidence: 65 },
            { name: '2026-03-15', type: 'event', aliases: [], summary: '当天日期', confidence: 85 },
            { name: '今天', type: 'topic', aliases: [], summary: '相对日期', confidence: 75 }
          ],
          edges: [
            { from: 'Alice', to: 'Bob', type: 'relates_to', excerpt: '聊天', confidence: 90 },
            { from: 'Alice', to: '2026-03-15', type: 'mentions', excerpt: '日记', confidence: 90 },
            { from: '他', to: '2026-03-15', type: 'mentions', excerpt: '他说', confidence: 60 },
            {
              from: 'Alice',
              to: '对方',
              type: 'relates_to',
              excerpt: '和对方吃饭',
              confidence: 70
            },
            { from: '我', to: 'Bob', type: 'relates_to', excerpt: '引用语', confidence: 75 }
          ]
        })
    })

    const draft = await service.extractDraft({
      vaultId: VAULT,
      vaultName: 'Personal',
      filePath: FILE,
      contentHash: 'hash-pronoun',
      selfName: 'Alice'
    })

    expect(draft.entities.map((e) => e.name)).toEqual(['Alice', 'Bob'])
    expect(draft.entities[0]?.aliases).toEqual(['小A'])
    expect(draft.entities[1]?.aliases).toEqual(['老B'])
    expect(draft.edges.map((e) => `${e.from}->${e.to}`)).toEqual([
      'Alice->Bob',
      'Alice->2026-03-15'
    ])
  })

  it('drops bare pronoun nodes and edges defensively inside persistGraphExtractDraft', async () => {
    const writtenNodes: Array<Record<string, unknown>> = []
    const writtenEdges: Array<Record<string, unknown>> = []
    const draft: GraphExtractDraft = {
      vaultId: VAULT,
      vaultName: 'Personal',
      filePath: 'Journal/2026-09-19.md',
      contentHash: 'h1',
      hash: 'h1',
      dateStr: '2026-09-19',
      shardMonth: '2026-09',
      validFrom: 1,
      entities: [
        { name: 'Alice', type: 'person', aliases: ['我', '小A'], summary: '作者', confidence: 90 },
        { name: '对方', type: 'person', aliases: ['他'], summary: '泛指', confidence: 80 },
        { name: 'TA', type: 'person', aliases: [], summary: '代词', confidence: 75 }
      ],
      edges: [
        { from: 'Alice', to: '2026-09-19', type: 'mentions', excerpt: '写日记', confidence: 90 },
        { from: '对方', to: '2026-09-19', type: 'mentions', excerpt: '提到对方', confidence: 80 },
        { from: 'Alice', to: 'TA', type: 'relates_to', excerpt: '见到TA', confidence: 75 }
      ],
      sourceContext: '今天写了日记'
    }

    await persistGraphExtractDraft(
      {
        repo: {
          getNodeById: vi.fn(async () => null),
          findNodesByNameOrAlias: vi.fn(async () => []),
          listEdgesTouching: vi.fn(async () => [])
        } as never,
        graphManager: {
          writeRecord: vi.fn(
            async (record: Record<string, unknown>, opts: { collection: string }) => {
              if (opts.collection === 'nodes') writtenNodes.push(record)
              else writtenEdges.push(record)
            }
          ),
          supersedeAiEdgesBySourceRef: vi.fn(async () => 0)
        } as never
      },
      draft,
      new Map(),
      100
    )

    const personNodes = writtenNodes.filter((n) => n.nodeType === 'person')
    expect(personNodes.map((n) => n.name)).toEqual(['Alice'])
    expect(personNodes[0]?.aliases).toEqual(['Alice', '小A'])
    expect(writtenEdges).toHaveLength(1)
    expect(writtenEdges[0]?.fromId).toBe(graphNodeIdForEntity(VAULT, 'person', 'Alice'))
  })

  it('ignores bare pronoun entities inside alignEntityPool', async () => {
    const findCandidates = vi.fn(async () => [])
    const out = await alignEntityPool(
      [
        { name: '他', nodeType: 'person', aliases: ['某人'], summary: '代词' },
        { name: 'Alice', nodeType: 'person', aliases: ['我', '小A'], summary: '作者' }
      ],
      {
        findCandidatesByNameOrAlias: findCandidates,
        nodeIdForEntity: (type, name) => graphNodeIdForEntity(VAULT, type, name)
      }
    )
    expect(out.size).toBe(1)
    expect(out.get('person\0alice')?.canonicalName).toBe('Alice')
    expect(out.get('person\0alice')?.aliases).toEqual(['Alice', '小A'])
    expect(findCandidates).toHaveBeenCalledTimes(1)
    expect(findCandidates).toHaveBeenCalledWith('Alice', 'person')
  })
})
