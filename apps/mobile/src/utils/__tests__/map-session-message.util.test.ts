import { describe, expect, it } from 'vitest'
import { mapSessionMessageFromDb } from '../map-session-message.util'
import {
  normalizeUnknownFileCiteRefs,
  parseUnknownFileCiteRefs,
  parseUnknownSkillCiteRefs
} from '../map-session-cite.util'

describe('parseUnknownSkillCiteRefs', () => {
  it('should drop non-array payloads and non-object items', () => {
    expect(parseUnknownSkillCiteRefs('x')).toBeUndefined()
    expect(parseUnknownSkillCiteRefs([{ command: '/foo', content: 'a' }, 1, null])).toEqual([
      { command: '/foo', content: 'a' }
    ])
  })
})

describe('parseUnknownFileCiteRefs', () => {
  it('should keep null and undefined so the shared normalizer can treat them as empty', () => {
    expect(parseUnknownFileCiteRefs(null)).toBeNull()
    expect(parseUnknownFileCiteRefs(undefined)).toBeUndefined()
    expect(normalizeUnknownFileCiteRefs({ relativePath: 'a.md' })).toEqual([])
  })

  it('should drop non-array payloads and keep only object-shaped items', () => {
    expect(parseUnknownFileCiteRefs('notes.md')).toBeUndefined()
    expect(
      parseUnknownFileCiteRefs([
        { relativePath: 'a.md', comment: 'see' },
        'skip',
        { relativePath: 'b.md', selection: { startLine: 2, endLine: 4 } }
      ])
    ).toEqual([
      { relativePath: 'a.md', comment: 'see' },
      { relativePath: 'b.md', selection: { startLine: 2, endLine: 4 } }
    ])
  })
})

describe('mapSessionMessageFromDb', () => {
  it('should map persisted fileRefs after validating unknown JSON', () => {
    const mapped = mapSessionMessageFromDb({
      id: 'm1',
      role: 'user',
      parts: [
        {
          type: 'text',
          data: {
            text: 'see notes',
            fileRefs: [{ relativePath: 'notes.md' }, { relativePath: '' }]
          }
        }
      ]
    })
    expect(mapped.fileRefs).toEqual([{ relativePath: 'notes.md' }])
  })

  it('should omit cites when persisted fileRefs are not an array', () => {
    const mapped = mapSessionMessageFromDb({
      id: 'm2',
      role: 'user',
      parts: [{ type: 'text', data: { text: 'hi', fileRefs: { relativePath: 'a.md' } } }]
    })
    expect(mapped.fileRefs).toBeUndefined()
  })

  it('should map mixed text, reasoning, tools (filtering emoji_send), stripped attachments, and compaction in a single pass', () => {
    const mapped = mapSessionMessageFromDb({
      id: 'm3',
      role: 'assistant',
      parts: [
        { type: 'text', data: JSON.stringify({ text: 'step 1 think', isReasoning: true }) },
        {
          type: 'text',
          data: JSON.stringify({
            text: 'final answer',
            skillRefs: [{ command: '/plan', content: 'plan steps' }]
          })
        },
        {
          type: 'tool',
          data: JSON.stringify({
            callId: 'c1',
            name: 'diary_search',
            status: 'completed',
            result: []
          })
        },
        {
          type: 'tool',
          data: JSON.stringify({
            callId: 'c2',
            name: 'emoji_send',
            status: 'completed',
            result: {}
          })
        },
        {
          type: 'attachment',
          id: 'att-1',
          data: {
            name: 'photo.png',
            filePath: 'file:///demo/photo.png',
            isImage: true,
            data: 'BASE64_BLOB'
          }
        },
        {
          type: 'compaction',
          data: {
            compressedAt: 1700000000000,
            status: 'completed',
            phase: 'auto',
            streamTranscript: 'compact summary'
          }
        }
      ]
    })

    expect(mapped.reasoning).toBe('step 1 think')
    expect(mapped.content).toBe('final answer')
    expect(mapped.skillRefs).toEqual([{ command: 'plan', content: 'plan steps' }])
    expect(mapped.toolInvocations).toHaveLength(1)
    expect(mapped.toolInvocations?.[0]?.toolName).toBe('diary_search')
    expect(mapped.attachments?.[0]?.fileName).toBe('photo.png')
    expect((mapped.parts?.[4]?.data as Record<string, unknown>)?.data).toBeUndefined()
    expect(mapped.compactionRecord?.streamTranscript).toBe('compact summary')
  })
})
