import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import {
  alignSplitIndexToSafeTurnBoundary,
  splitMessagesForCompression,
  trimLeadingOrphanMessagesAfterSnapshot,
  trimTrailingIncompleteUserTurn
} from '../context-compression-snapshot'
import {
  estimateWindowMessagesTokens,
  estimateWindowMessageTokens,
  extractMessageText
} from '../context-compression-text'
import { estimateTextTokens } from '../call-chain-view-model.builder'
import type { MessageWithParts } from '../message.adapter'

function findNextUserTurnStartRef(messages: MessageWithParts[], fromIndex: number): number {
  for (let i = fromIndex; i < messages.length; i++) {
    if (messages[i]!.role === 'user') return i
  }
  return messages.length
}

function trimTrailingToolTailRef(messages: MessageWithParts[]): MessageWithParts[] {
  let cutIndex = messages.length
  while (cutIndex > 0 && messages[cutIndex - 1]!.role === 'tool') {
    cutIndex--
  }
  return messages.slice(0, cutIndex)
}

/**
 * Unoptimized O(N^2) reference implementation of splitMessagesForCompression
 * (calling estimateWindowMessagesTokens(messages.slice(retainFromIndex)) directly on every iteration)
 * to formally prove 100% behavioral equivalence with the new O(N) suffix-sum algorithm.
 */
function naiveSplitMessagesForCompression(
  messagesAfterSnapshot: MessageWithParts[],
  keepTurns: number,
  preserveRecentTokens?: number
): {
  toCompress: MessageWithParts[]
  retain: MessageWithParts[]
  tailStartMessageId: string | null
} {
  if (messagesAfterSnapshot.length === 0) {
    return { toCompress: [], retain: [], tailStartMessageId: null }
  }

  const retainTurns = Math.max(1, keepTurns)
  const hasTokenBudget = preserveRecentTokens != null && preserveRecentTokens > 0
  let userTurnsSeen = 0
  let retainFromIndex = messagesAfterSnapshot.length
  let lastUserTurnStart = -1

  for (let i = messagesAfterSnapshot.length - 1; i >= 0; i--) {
    const msg = messagesAfterSnapshot[i]!
    const nextMsg = i < messagesAfterSnapshot.length - 1 ? messagesAfterSnapshot[i + 1] : null
    const isUser = msg.role === 'user'

    if (isUser && (!nextMsg || nextMsg.role !== 'user')) {
      if (lastUserTurnStart < 0) {
        let firstContiguousUser = i
        while (
          firstContiguousUser > 0 &&
          messagesAfterSnapshot[firstContiguousUser - 1]!.role === 'user'
        ) {
          firstContiguousUser--
        }
        lastUserTurnStart = firstContiguousUser
      }
      userTurnsSeen++
    }

    if (userTurnsSeen === retainTurns && isUser) {
      retainFromIndex = i
    } else if (userTurnsSeen > retainTurns) {
      break
    }
  }

  if (!hasTokenBudget) {
    while (retainFromIndex > 0 && messagesAfterSnapshot[retainFromIndex - 1]?.role === 'user') {
      retainFromIndex--
    }
    retainFromIndex = alignSplitIndexToSafeTurnBoundary(messagesAfterSnapshot, retainFromIndex)
    if (userTurnsSeen < retainTurns || retainFromIndex <= 0) {
      return { toCompress: [], retain: messagesAfterSnapshot, tailStartMessageId: null }
    }
  } else {
    if (userTurnsSeen <= retainTurns) {
      retainFromIndex = findNextUserTurnStartRef(messagesAfterSnapshot, 0)
    }
    while (retainFromIndex > 0 && messagesAfterSnapshot[retainFromIndex - 1]?.role === 'user') {
      retainFromIndex--
    }
    retainFromIndex = alignSplitIndexToSafeTurnBoundary(messagesAfterSnapshot, retainFromIndex)

    while (retainFromIndex < messagesAfterSnapshot.length) {
      const retainSlice = messagesAfterSnapshot.slice(retainFromIndex)
      if (estimateWindowMessagesTokens(retainSlice) <= preserveRecentTokens!) break
      const next = findNextUserTurnStartRef(messagesAfterSnapshot, retainFromIndex + 1)
      if (
        next >= messagesAfterSnapshot.length ||
        (lastUserTurnStart > 0 && next > lastUserTurnStart)
      ) {
        break
      }
      const alignedNext = alignSplitIndexToSafeTurnBoundary(messagesAfterSnapshot, next)
      if (alignedNext <= retainFromIndex) break
      retainFromIndex = alignedNext
    }

    if (retainFromIndex <= 0) {
      return { toCompress: [], retain: messagesAfterSnapshot, tailStartMessageId: null }
    }
  }

  if (retainFromIndex >= messagesAfterSnapshot.length) {
    return {
      toCompress: trimTrailingToolTailRef(
        trimLeadingOrphanMessagesAfterSnapshot([...messagesAfterSnapshot])
      ),
      retain: [],
      tailStartMessageId: null
    }
  }

  let toCompress = trimTrailingIncompleteUserTurn(messagesAfterSnapshot.slice(0, retainFromIndex))
  let cutIndex = toCompress.length
  while (cutIndex > 0 && toCompress[cutIndex - 1]!.role === 'tool') {
    cutIndex--
  }
  while (
    cutIndex > 0 &&
    cutIndex < messagesAfterSnapshot.length &&
    messagesAfterSnapshot[cutIndex]?.role === 'tool' &&
    toCompress[cutIndex - 1]?.role === 'assistant'
  ) {
    cutIndex--
  }
  toCompress = toCompress.slice(0, cutIndex)
  const effectiveRetainFrom =
    cutIndex < retainFromIndex && cutIndex > 0 ? cutIndex : retainFromIndex

  if (toCompress.length === 0) {
    return { toCompress: [], retain: messagesAfterSnapshot, tailStartMessageId: null }
  }
  if (toCompress.length === 1 && toCompress[0]!.role === 'assistant') {
    return { toCompress: [], retain: messagesAfterSnapshot, tailStartMessageId: null }
  }

  const retain = messagesAfterSnapshot.slice(effectiveRetainFrom)
  return {
    toCompress,
    retain,
    tailStartMessageId: retain[0]?.id ?? null
  }
}

interface RawMsgSpec {
  role: 'user' | 'assistant' | 'tool'
  partMode: 'singleText' | 'multiTextAndImg' | 'toolResult' | 'empty'
  textRepeat: number
  textSeed: string
}

const msgSpecArb: fc.Arbitrary<RawMsgSpec> = fc.record({
  role: fc.constantFrom<'user' | 'assistant' | 'tool'>('user', 'assistant', 'tool'),
  partMode: fc.constantFrom<'singleText' | 'multiTextAndImg' | 'toolResult' | 'empty'>(
    'singleText',
    'multiTextAndImg',
    'toolResult',
    'empty'
  ),
  textRepeat: fc.integer({ min: 0, max: 30 }),
  textSeed: fc.constantFrom('中文测试句子。', 'hello world ', '😀🦊 ', '')
})

function materializeMessages(specs: RawMsgSpec[]): MessageWithParts[] {
  return specs.map((spec, idx) => {
    const text = spec.textSeed.repeat(spec.textRepeat)
    const parts: Array<Record<string, unknown>> = []
    if (spec.partMode === 'singleText') {
      parts.push({ id: `p-${idx}-0`, type: 'text', data: { text } })
    } else if (spec.partMode === 'multiTextAndImg') {
      parts.push(
        { id: `p-${idx}-0`, type: 'text', data: { text } },
        { id: `p-${idx}-1`, type: 'image', data: { fileName: 'shot.png' } }
      )
    } else if (spec.partMode === 'toolResult') {
      parts.push({
        id: `p-${idx}-0`,
        type: 'tool',
        data: { name: 'search', arguments: { q: 'test' }, result: text }
      })
    }
    return {
      id: `m-${idx}`,
      sessionId: 's-split-fc',
      role: spec.role,
      isSummary: false,
      orderIndex: idx,
      createdAt: new Date(1_700_000_000_000 + idx * 1000),
      parts
    } as unknown as MessageWithParts
  })
}

describe('splitMessagesForCompression O(N) & WeakMap token cache fast-check equivalence', () => {
  it('O(N) suffix-sum splitMessagesForCompression matches naive O(N^2) reference 100% across 300 random timelines', () => {
    fc.assert(
      fc.property(
        fc.array(msgSpecArb, { minLength: 0, maxLength: 60 }),
        fc.integer({ min: 0, max: 12 }),
        fc.option(fc.integer({ min: 0, max: 4000 }), { nil: undefined }),
        (specs, keepTurns, preserveRecentTokens) => {
          const messages = materializeMessages(specs)
          const actual = splitMessagesForCompression(messages, keepTurns, preserveRecentTokens)
          const expected = naiveSplitMessagesForCompression(
            messages,
            keepTurns,
            preserveRecentTokens
          )

          expect(actual.toCompress.map((m) => m.id)).toEqual(expected.toCompress.map((m) => m.id))
          expect(actual.retain.map((m) => m.id)).toEqual(expected.retain.map((m) => m.id))
          expect(actual.tailStartMessageId).toBe(expected.tailStartMessageId)

          // Safety invariant: never tear an assistant(tool_call) -> tool(result) pair across the split boundary!
          if (
            actual.toCompress.length > 0 &&
            actual.retain.length > 0 &&
            actual.toCompress[actual.toCompress.length - 1]!.role === 'assistant'
          ) {
            expect(actual.retain[0]!.role).not.toBe('tool')
          }
        }
      ),
      { numRuns: 300, seed: 20261213 }
    )
  })

  it('estimateWindowMessageTokens WeakMap cache stays 100% consistent under repeated reads and in-place mutations across 250 runs', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 120 }),
        fc.string({ maxLength: 120 }),
        fc.boolean(),
        (initialText, mutatedText, appendImage) => {
          const msg = {
            id: 'm-cache',
            sessionId: 's-cache',
            role: 'assistant',
            isSummary: false,
            orderIndex: 1,
            createdAt: new Date(1_700_000_000_000),
            parts: [{ id: 'p-1', type: 'text', data: { text: initialText } }]
          } as unknown as MessageWithParts

          const expectedInitial = estimateTextTokens(extractMessageText(msg))
          expect(estimateWindowMessageTokens(msg)).toBe(expectedInitial)
          // Second read hits WeakMap cache
          expect(estimateWindowMessageTokens(msg)).toBe(expectedInitial)

          // Mutate text in-place on the same object reference
          ;(msg.parts[0]!.data as { text: string }).text = mutatedText
          const expectedAfterText = estimateTextTokens(extractMessageText(msg))
          expect(estimateWindowMessageTokens(msg)).toBe(expectedAfterText)

          if (appendImage) {
            ;(msg.parts as unknown as Array<Record<string, unknown>>).push({
              id: 'p-2',
              type: 'image',
              data: { fileName: 'pic.png' }
            })
            const expectedWithImg = estimateTextTokens(extractMessageText(msg)) + 1200
            expect(estimateWindowMessageTokens(msg)).toBe(expectedWithImg)
          }
        }
      ),
      { numRuns: 250, seed: 20261214 }
    )
  })
})
