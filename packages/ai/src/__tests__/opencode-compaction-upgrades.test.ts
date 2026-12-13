import { describe, it, expect, vi, beforeEach } from 'vitest'
import { estimateTextTokens } from '../agent/call-chain-view-model.builder'
import {
  PRUNE_PROTECT_TOKENS,
  TOOL_PAYLOAD_PRUNE_FIELD_MAX_BYTES
} from '../agent/compression.constants'
import { CompressionPruneService } from '../agent/compression-prune.service'
import {
  isCompressionCircuitOpen,
  recordCompressionFailure,
  recordCompressionSuccess,
  resetCompressionCircuitBreaker
} from '../agent/compression-circuit-breaker'
import {
  buildOverflowRecoveryCompressionConfig,
  isContextOverflowError
} from '../agent/compression-overflow.util'
import {
  buildCompressionUserMessageContent,
  capSingleMessageForCompression,
  preserveRecentTokenBudget,
  resolveSessionCompressionConfig,
  sliceMessagesByRecentTurns,
  splitMessagesForCompression
} from '../agent/context-compression.utils'
import { resolveSessionAssistantContext } from '../agent/session-assistant-context.util'
import type { MessageWithParts } from '../agent/message.adapter'

function makeMsg(
  id: string,
  role: MessageWithParts['role'],
  orderIndex: number,
  parts: MessageWithParts['parts']
): MessageWithParts {
  return {
    id,
    sessionId: 's-opencode',
    role,
    isSummary: false,
    orderIndex,
    createdAt: new Date(2026, 10, 11, 10, orderIndex),
    parts
  }
}

function makeTextPart(id: string, messageId: string, text: string): MessageWithParts['parts'][0] {
  return {
    id,
    messageId,
    sessionId: 's-opencode',
    type: 'text',
    data: { text }
  }
}

function makeToolPart(
  id: string,
  messageId: string,
  name: string,
  data: Record<string, unknown>
): MessageWithParts['parts'][0] {
  return {
    id,
    messageId,
    sessionId: 's-opencode',
    type: 'tool',
    data: { callId: id, name, status: 'completed', ...data }
  }
}

describe('opencode-aligned compaction upgrades (#18a & #18b)', () => {
  beforeEach(() => {
    resetCompressionCircuitBreaker()
  })

  describe('CJK & ASCII calibrated token estimation', () => {
    it('weights CJK denser than ASCII/JSON while matching ~0.25 tok/char for ASCII', () => {
      const ascii = '{"key":"value","count":1234567890}'.repeat(100) // 3400 ASCII chars -> ~850 tokens
      const cjk = '今天天气很好我们去散步写了很长的日记记录心情'.repeat(100) // 2200 CJK chars -> ~1430 tokens

      const asciiTokens = estimateTextTokens(ascii)
      const cjkTokens = estimateTextTokens(cjk)

      expect(asciiTokens).toBeGreaterThanOrEqual(800)
      expect(asciiTokens).toBeLessThanOrEqual(900)
      expect(cjkTokens).toBeGreaterThanOrEqual(1400)
      expect(cjkTokens).toBeLessThanOrEqual(1500)
    })
  })

  describe('Default memory parameters & dynamic preserveRecentTokenBudget', () => {
    it('scales preserveRecentTokenBudget dynamically up to 60k so 6 turns are not crushed by 8k cap', () => {
      expect(
        preserveRecentTokenBudget({
          threshold: 200_000,
          keepTurns: 6,
          modelContextWindow: 400_000
        })
      ).toBe(60_000)

      expect(
        preserveRecentTokenBudget({
          threshold: 20_000,
          keepTurns: 6,
          modelContextWindow: 128_000
        })
      ).toBe(6_000)
    })

    it('propagates assistant contextWindow = -1 as recentCount = 0 (unlimited) and resolves 200k / 6 / locale', async () => {
      const latteRow = {
        name: 'Latte',
        contextWindow: -1,
        compressTokenThreshold: 200_000,
        compressKeepTurns: 6
      }
      const ctx = await resolveSessionAssistantContext({
        sessionId: 's-opencode',
        sessionRepo: {},
        assistantRepo: {
          findById: vi.fn().mockResolvedValue(latteRow)
        },
        sessionObj: { assistantId: 'latte', vaultId: 'vlt_test' }
      })

      expect(ctx.mergedUserConfig['recentCount']).toBe(0)

      const cfg = await resolveSessionCompressionConfig('s-opencode', {} as never, {
        session: { assistantId: 'latte', vaultId: 'vlt_test', modelId: 'gpt-5.4' },
        assistant: ctx.resolvedAssistant,
        locale: 'zh'
      })

      expect(cfg.threshold).toBe(200_000)
      expect(cfg.keepTurns).toBe(6)
      expect(cfg.locale).toBe('zh')
    })

    it('ignores legacy positive contextWindow on assistant rows and falls back compressTokenThreshold <= 0 to 200k', async () => {
      const legacyRow = {
        name: 'LegacyPartner',
        contextWindow: 20,
        compressTokenThreshold: 0,
        compressKeepTurns: 4
      }
      const ctx = await resolveSessionAssistantContext({
        sessionId: 's-legacy-window',
        sessionRepo: {},
        assistantRepo: {
          findById: vi.fn().mockResolvedValue(legacyRow)
        },
        sessionObj: { assistantId: 'ast-legacy', vaultId: 'vlt_test' }
      })

      expect(ctx.mergedUserConfig['recentCount']).toBe(0)

      const cfg = await resolveSessionCompressionConfig('s-legacy-window', {} as never, {
        session: { assistantId: 'ast-legacy', vaultId: 'vlt_test', modelId: 'deepseek-v4-flash' },
        assistant: ctx.resolvedAssistant
      })
      expect(cfg.threshold).toBe(200_000)
      expect(cfg.keepTurns).toBe(4)
    })
  })

  describe('Stage 1 lossless pre-compression tool pruning', () => {
    it('skips DB write in pre-compress mode when savings are below PRUNE_MINIMUM_TOKENS (20k)', async () => {
      const updatePartsDataById = vi.fn().mockResolvedValue(undefined)
      const messages: MessageWithParts[] = [
        makeMsg('u-0', 'user', 1, [makeTextPart('p-0', 'u-0', 'old')]),
        makeMsg('a-0', 'assistant', 2, [
          makeToolPart('t-0', 'a-0', 'diary_read', {
            result: { content: 'a'.repeat(4_000) } // ~1,143 tokens < 20,000 minimum
          })
        ]),
        ...Array.from({ length: 6 }, (_, idx) => [
          makeMsg(`u-${idx + 1}`, 'user', idx * 2 + 3, [
            makeTextPart(`pu-${idx}`, `u-${idx + 1}`, 'hi')
          ]),
          makeMsg(`a-${idx + 1}`, 'assistant', idx * 2 + 4, [
            makeTextPart(`pa-${idx}`, `a-${idx + 1}`, 'ok')
          ])
        ]).flat()
      ]

      const count = await CompressionPruneService.pruneSession(
        { updatePartsDataById } as never,
        's-opencode',
        messages,
        { mode: 'pre-compress', keepTurns: 6 }
      )

      expect(count).toBe(0)
      expect(updatePartsDataById).not.toHaveBeenCalled()
    })

    it('protects recent 60k tool token pool (PRUNE_PROTECT_TOKENS=60_000, fieldMax=64KB) before pruning older heavy tool outputs', async () => {
      expect(PRUNE_PROTECT_TOKENS).toBe(60_000)
      expect(TOOL_PAYLOAD_PRUNE_FIELD_MAX_BYTES).toBe(64 * 1024)

      const updatePartsDataById = vi.fn().mockResolvedValue(undefined)
      // 40,000 CJK chars = 120,000 UTF-8 bytes (~34,286 tokens)
      const heavyDiary = '日'.repeat(40_000)
      // 50,000 CJK chars = 150,000 UTF-8 bytes (~42,858 tokens < 60,000 -> still inside 60k protection pool)
      const midProtectedDiary = '中'.repeat(50_000)
      // 75,000 CJK chars = 225,000 UTF-8 bytes (~64,286 tokens > 60,000 -> saturates 60k recent tool protection window)
      const recentProtectedDiary = '近'.repeat(75_000)

      const recentTurns = Array.from({ length: 6 }, (_, idx) => [
        makeMsg(`u-${idx + 3}`, 'user', idx * 2 + 5, [
          makeTextPart(`pu-${idx}`, `u-${idx + 3}`, 'turn')
        ]),
        makeMsg(`a-${idx + 3}`, 'assistant', idx * 2 + 6, [
          makeTextPart(`pa-${idx}`, `a-${idx + 3}`, 'reply')
        ])
      ]).flat()

      // Within 60k pool (~42.8k seen before older tool): older tool stays protected
      const withinPoolMessages: MessageWithParts[] = [
        makeMsg('u-old-1', 'user', 1, [makeTextPart('p1', 'u-old-1', 'read diary')]),
        makeMsg('a-old-1', 'assistant', 2, [
          makeToolPart('t-protected-by-60k', 'a-old-1', 'diary_read', {
            result: { content: heavyDiary }
          })
        ]),
        makeMsg('u-old-2', 'user', 3, [makeTextPart('p2', 'u-old-2', 'more diary')]),
        makeMsg('a-old-2', 'assistant', 4, [
          makeToolPart('t-recent-43k', 'a-old-2', 'diary_read', {
            result: { content: midProtectedDiary }
          })
        ]),
        ...recentTurns
      ]
      const withinCount = await CompressionPruneService.pruneSession(
        { updatePartsDataById } as never,
        's-opencode',
        withinPoolMessages,
        { mode: 'pre-compress', keepTurns: 6 }
      )
      expect(withinCount).toBe(0)
      expect(updatePartsDataById).not.toHaveBeenCalled()

      // Exceeding 60k pool: older non-skill tool is pruned while skill_read & recent 60k remain intact
      const messages: MessageWithParts[] = [
        makeMsg('u-old-1', 'user', 1, [makeTextPart('p1', 'u-old-1', 'read skill & diary')]),
        makeMsg('a-old-1', 'assistant', 2, [
          makeToolPart('t-skill', 'a-old-1', 'skill_read', {
            result: { content: heavyDiary }
          }),
          makeToolPart('t-prune-me', 'a-old-1', 'diary_read', {
            result: { content: heavyDiary }
          })
        ]),
        makeMsg('u-old-2', 'user', 3, [makeTextPart('p2', 'u-old-2', 'more diary')]),
        makeMsg('a-old-2', 'assistant', 4, [
          makeToolPart('t-recent-60k', 'a-old-2', 'diary_read', {
            result: { content: recentProtectedDiary }
          })
        ]),
        ...recentTurns
      ]

      const count = await CompressionPruneService.pruneSession(
        { updatePartsDataById } as never,
        's-opencode',
        messages,
        { mode: 'pre-compress', keepTurns: 6 }
      )

      expect(count).toBe(1)
      expect(updatePartsDataById).toHaveBeenCalledTimes(1)
      const updates = updatePartsDataById.mock.calls[0]![0] as Array<{ id: string }>
      expect(updates.map((u) => u.id)).toEqual(['t-prune-me'])
    })
  })

  describe('Atomic tool_call / tool_result turn boundary & active turn safety', () => {
    it('never leaves an orphan role=tool message at the start of retain or slice', () => {
      const messages: MessageWithParts[] = [
        makeMsg('u-1', 'user', 1, [makeTextPart('p-u1', 'u-1', 'search diary')]),
        makeMsg('a-1', 'assistant', 2, [
          makeToolPart('tc-1', 'a-1', 'diary_search', { arguments: { query: '春天' } })
        ]),
        makeMsg('tool-1', 'tool', 3, [makeTextPart('p-t1', 'tool-1', 'found 3 entries')]),
        makeMsg('a-2', 'assistant', 4, [makeTextPart('p-a2', 'a-2', '找到了三条记录')]),
        makeMsg('u-2', 'user', 5, [makeTextPart('p-u2', 'u-2', '谢谢')])
      ]

      const split = splitMessagesForCompression(messages, 1, 10)
      expect(split.retain.length).toBeGreaterThanOrEqual(1)
      expect(split.retain[0]?.id).toBe('u-2')
      expect(split.retain[0]?.role).not.toBe('tool')

      const sliced = sliceMessagesByRecentTurns(messages, 2)
      expect(sliced[0]?.id).toBe('u-1')
    })
  })

  describe('Single-message & compaction-input budget protection', () => {
    it('caps oversized single messages preserving head and tail', () => {
      const huge = '头'.repeat(25_000) + '中'.repeat(20_000) + '尾'.repeat(10_000)
      const capped = capSingleMessageForCompression(huge, 10_000)
      expect(capped.length).toBeLessThan(11_000)
      expect(capped.startsWith('头'.repeat(100))).toBe(true)
      expect(capped.endsWith('尾'.repeat(100))).toBe(true)
      expect(capped).toContain('单条内容过长，中间省略')
    })

    it('budgets transcript blocks and formats tool arguments when maxInputTokens is tight', () => {
      const messages: MessageWithParts[] = Array.from({ length: 12 }, (_, idx) =>
        makeMsg(`m-${idx}`, idx % 2 === 0 ? 'user' : 'assistant', idx + 1, [
          idx === 0
            ? makeToolPart('tc-budget', 'm-0', 'diary_search', {
                arguments: { keyword: '咖啡' },
                result: { hits: 2 }
              })
            : makeTextPart(`pt-${idx}`, `m-${idx}`, `第${idx}条对话内容：`.repeat(200))
        ])
      )

      const content = buildCompressionUserMessageContent(messages, '旧摘要锚点', {
        wrapMessageTime: true,
        maxInputTokens: 2_500
      })

      expect(content).not.toBeNull()
      expect(content).toContain('<previous-summary>')
      expect(content).toContain('[工具调用 diary_search(')
      expect(content).toContain('中段早期对话因超出单次摘要窗口已省略')
      expect(estimateTextTokens(content!)).toBeLessThanOrEqual(2_800)
    })
  })

  describe('Compression circuit breaker & context overflow detection', () => {
    it('opens circuit after 2 consecutive failures, blocks auto-compress during cooldown, and allows force bypass', () => {
      const now = 1_700_000_000_000
      expect(isCompressionCircuitOpen('sess-cb', 20, false, now)).toBe(false)

      recordCompressionFailure('sess-cb', 20, now)
      expect(isCompressionCircuitOpen('sess-cb', 20, false, now + 1_000)).toBe(false)

      recordCompressionFailure('sess-cb', 20, now + 2_000)
      expect(isCompressionCircuitOpen('sess-cb', 21, false, now + 3_000)).toBe(true)
      expect(isCompressionCircuitOpen('sess-cb', 21, true, now + 3_000)).toBe(false)
      expect(isCompressionCircuitOpen('sess-cb', 26, false, now + 3_000)).toBe(false)

      recordCompressionSuccess('sess-cb')
      expect(isCompressionCircuitOpen('sess-cb', 21, false, now + 3_000)).toBe(false)
    })

    it('detects provider context-overflow errors while excluding TPM/rate-limit errors', () => {
      expect(
        isContextOverflowError(
          new Error(
            "This model's maximum context length is 128000 tokens. However, your messages resulted in 142000 tokens."
          )
        )
      ).toBe(true)
      expect(
        isContextOverflowError({
          code: 'context_length_exceeded',
          message: 'Prompt is too long: 205123 tokens > 200000 maximum'
        })
      ).toBe(true)
      expect(
        isContextOverflowError(
          new Error('Input exceeds the context limit (1048569 tokens). Please shorten the input.')
        )
      ).toBe(true)
      expect(isContextOverflowError(new Error('413 Payload Too Large'))).toBe(true)
      expect(
        isContextOverflowError(
          new Error(
            'Rate limit reached for gpt-4o on tokens per min (TPM): Limit 30000, Requested 35000'
          )
        )
      ).toBe(false)

      const forced = buildOverflowRecoveryCompressionConfig({
        threshold: 200_000,
        keepTurns: 6
      })
      expect(forced.force).toBe(true)
    })
  })
})
