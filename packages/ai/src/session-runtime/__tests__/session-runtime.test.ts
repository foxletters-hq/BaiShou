import { describe, it, expect, beforeEach } from 'vitest'
import {
  ContextEpoch,
  MemoryContextEpochStore,
  SessionInbox,
  MemorySessionInboxStore,
  resolveSessionRuntimeProfile,
  prepareSystemPromptWithEpoch
} from '../index'
import { resetContextEpochStoreForTests, setContextEpochStore } from '../context-epoch/store'
import { resetSharedContextEpochForTests } from '../context-epoch/context-epoch'
import { resetSharedSessionInboxForTests, setSessionInboxStore } from '../inbox/inbox'

describe('session-runtime context epoch', () => {
  beforeEach(() => {
    resetContextEpochStoreForTests()
    setContextEpochStore(new MemoryContextEpochStore())
    resetSharedContextEpochForTests()
  })

  it('keeps baseline stable and emits updates when skills catalog changes', () => {
    const epoch = new ContextEpoch()
    const full1 = [
      '<assistant_persona>',
      'You are helpful.',
      '</assistant_persona>',
      '',
      '<runtime_context>',
      'time-a',
      '</runtime_context>',
      '',
      '<skills_catalog>',
      'skill=a',
      '</skills_catalog>'
    ].join('\n')

    const first = epoch.prepare({
      sessionId: 's1',
      fullSystemPrompt: full1,
      sourceContents: {
        'runtime/time': 'time-a',
        'skills/catalog': 'skill=a'
      }
    })
    expect(first.isNewEpoch).toBe(true)
    expect(first.baseline).toContain('You are helpful.')

    const second = epoch.prepare({
      sessionId: 's1',
      fullSystemPrompt: full1.replace('skill=a', 'skill=b').replace('time-a', 'time-b'),
      sourceContents: {
        'runtime/time': 'time-b',
        'skills/catalog': 'skill=b'
      }
    })
    expect(second.isNewEpoch).toBe(false)
    expect(second.updates.map((u) => u.sourceId).sort()).toEqual(['runtime/time', 'skills/catalog'])
    expect(second.baseline).toBe(first.baseline)
  })

  it('replace clears sources and bumps baselineSeq', () => {
    const epoch = new ContextEpoch()
    epoch.prepare({
      sessionId: 's2',
      fullSystemPrompt: '<assistant_persona>\nP\n</assistant_persona>',
      sourceContents: { 'runtime/time': 't' }
    })
    const replaced = epoch.replace('s2', 'new-baseline')
    expect(replaced.baselineSeq).toBe(1)
    expect(replaced.baseline).toBe('new-baseline')
    expect(Object.keys(replaced.sources)).toHaveLength(0)
  })

  it('replace empty baseline then prepare rebuilds from full system', () => {
    const epoch = new ContextEpoch()
    const full = [
      '<assistant_persona>',
      'Stable persona.',
      '</assistant_persona>',
      '',
      '<runtime_context>',
      'time-old',
      '</runtime_context>',
      '',
      '<skills_catalog>',
      'skill=old',
      '</skills_catalog>'
    ].join('\n')

    epoch.prepare({
      sessionId: 's3',
      fullSystemPrompt: full,
      sourceContents: {
        'runtime/time': 'time-old',
        'skills/catalog': 'skill=old'
      }
    })

    // 压缩成功后 replace('')：清空 sources、bump seq；下次 prepare 因 baseline 空走 strip(full)
    const replaced = epoch.replace('s3', '')
    expect(replaced.baselineSeq).toBe(1)
    expect(replaced.baseline).toBe('')
    expect(Object.keys(replaced.sources)).toHaveLength(0)

    const nextFull = full.replace('time-old', 'time-new').replace('skill=old', 'skill=new')
    const prepared = epoch.prepare({
      sessionId: 's3',
      fullSystemPrompt: nextFull,
      sourceContents: {
        'runtime/time': 'time-new',
        'skills/catalog': 'skill=new'
      }
    })
    expect(prepared.isNewEpoch).toBe(false)
    expect(prepared.baselineSeq).toBe(1)
    expect(prepared.baseline).toContain('Stable persona.')
    expect(prepared.baseline).not.toContain('time-new')
    expect(prepared.baseline).not.toContain('skill=new')
    expect(prepared.systemPrompt).toContain('Stable persona.')
    expect(prepared.systemPrompt).toContain('time-new')
    expect(prepared.systemPrompt).toContain('skill=new')
  })

  it('reuses composed systemPrompt when full fingerprint and sources unchanged', () => {
    const epoch = new ContextEpoch()
    const full = [
      '<assistant_persona>',
      'You are helpful.',
      '</assistant_persona>',
      '',
      '<runtime_context>',
      'time-a',
      '</runtime_context>',
      '',
      '<skills_catalog>',
      'skill=a',
      '</skills_catalog>'
    ].join('\n')

    const first = epoch.prepare({
      sessionId: 's-cache',
      fullSystemPrompt: full,
      sourceContents: {
        'runtime/time': 'time-a',
        'skills/catalog': 'skill=a'
      }
    })
    expect(first.isNewEpoch).toBe(true)

    const second = epoch.prepare({
      sessionId: 's-cache',
      fullSystemPrompt: full,
      sourceContents: {
        'runtime/time': 'time-a',
        'skills/catalog': 'skill=a'
      }
    })
    expect(second.isNewEpoch).toBe(false)
    expect(second.updates).toEqual([])
    expect(second.systemPrompt).toBe(first.systemPrompt)
    expect(second.baselineSeq).toBe(first.baselineSeq)

    const peeked = epoch.peekUnchangedPrepare('s-cache', full)
    expect(peeked?.systemPrompt).toBe(first.systemPrompt)
    expect(peeked?.updates).toEqual([])
  })

  it('rebuilds epoch immediately when baseline changes even if volatile sources are unchanged', () => {
    const epoch = new ContextEpoch()
    const full1 = [
      '<assistant_persona>',
      'You are helpful.',
      '</assistant_persona>',
      '',
      '<available_tools>',
      'Note: Web search tool is not enabled yet.',
      '</available_tools>',
      '',
      '<runtime_context>',
      'time-a',
      '</runtime_context>'
    ].join('\n')
    const first = epoch.prepare({
      sessionId: 's-baseline-change',
      fullSystemPrompt: full1,
      sourceContents: { 'runtime/time': 'time-a' }
    })
    expect(first.isNewEpoch).toBe(true)
    expect(first.baselineSeq).toBe(0)

    // 会话中途修改人设 / 身份卡 / 开关联网等基线变更：即使 runtime_context 未变也必须立即重建
    const full2 = full1
      .replace('You are helpful.', 'You are warm and sharp.')
      .replace('Note: Web search tool is not enabled yet.', 'Tools are enabled for this session.')
    const second = epoch.prepare({
      sessionId: 's-baseline-change',
      fullSystemPrompt: full2,
      sourceContents: { 'runtime/time': 'time-a' }
    })
    expect(second.isNewEpoch).toBe(true)
    expect(second.baselineSeq).toBe(1)
    expect(second.updates).toEqual([])
    expect(second.baseline).toContain('You are warm and sharp.')
    expect(second.systemPrompt).toContain('You are warm and sharp.')
    expect(second.systemPrompt).not.toContain('Web search tool is not enabled yet.')
  })

  it('tracks skills_catalog_update changes and keeps first-turn vs next-turn section order identical', () => {
    const full1 = [
      '<assistant_persona>',
      'Partner persona.',
      '</assistant_persona>',
      '',
      '<available_tools>',
      'Tools are enabled for this session.',
      '</available_tools>',
      '',
      '<runtime_context>',
      '[Current Vault / Workspace]: Personal',
      '</runtime_context>',
      '',
      '<skills_catalog>',
      '- alpha: desc A',
      '</skills_catalog>',
      '',
      '<skills_catalog_update>',
      'New skills:\n- beta: desc B',
      '</skills_catalog_update>'
    ].join('\n')

    const first = prepareSystemPromptWithEpoch({
      sessionId: 's-skills-delta',
      fullSystemPrompt: full1
    })
    expect(first.isNewEpoch).toBe(true)
    expect(first.baseline).not.toContain('<skills_catalog_update>')
    expect(first.systemPrompt).toBe(full1)

    const full2 = full1.replace('- beta: desc B', '- beta: desc B\n- gamma: desc C')
    const second = prepareSystemPromptWithEpoch({
      sessionId: 's-skills-delta',
      fullSystemPrompt: full2
    })
    expect(second.isNewEpoch).toBe(false)
    expect(second.baseline).toBe(first.baseline)
    expect(second.updates).toEqual([
      {
        sourceId: 'skills/catalog_update',
        content: 'New skills:\n- beta: desc B\n- gamma: desc C'
      }
    ])
    expect(second.systemPrompt).toBe(full2)
    expect(second.systemPrompt.indexOf('<available_tools>')).toBeLessThan(
      second.systemPrompt.indexOf('<runtime_context>')
    )
    expect(second.systemPrompt.indexOf('<runtime_context>')).toBeLessThan(
      second.systemPrompt.indexOf('<skills_catalog>')
    )
    expect(second.systemPrompt.indexOf('<skills_catalog>')).toBeLessThan(
      second.systemPrompt.indexOf('<skills_catalog_update>')
    )
  })

  it('prepareSystemPromptWithEpoch returns cached without re-extract on same full', () => {
    const full = [
      '<assistant_persona>',
      'P',
      '</assistant_persona>',
      '<runtime_context>',
      't1',
      '</runtime_context>'
    ].join('\n')
    const a = prepareSystemPromptWithEpoch({ sessionId: 's-prep', fullSystemPrompt: full })
    const b = prepareSystemPromptWithEpoch({ sessionId: 's-prep', fullSystemPrompt: full })
    expect(b.systemPrompt).toBe(a.systemPrompt)
    expect(b.updates).toEqual([])
    expect(b.isNewEpoch).toBe(false)
  })
})

describe('resolveSessionRuntimeProfile', () => {
  it('defaults companion to v2 off', () => {
    expect(resolveSessionRuntimeProfile({ sessionKind: 'companion' }).sessionRuntimeV2).toBe(false)
    expect(resolveSessionRuntimeProfile({}).sessionRuntimeV2).toBe(false)
  })

  it('honors explicit false over option true', () => {
    expect(
      resolveSessionRuntimeProfile({
        sessionKind: 'companion',
        userConfig: { sessionRuntimeV2: false }
      }).sessionRuntimeV2
    ).toBe(false)
    expect(
      resolveSessionRuntimeProfile({
        sessionKind: 'companion',
        userConfig: { 'sessionRuntime.v2': false },
        options: { sessionRuntimeV2: true }
      }).sessionRuntimeV2
    ).toBe(false)
    expect(
      resolveSessionRuntimeProfile({
        sessionKind: 'companion',
        options: { sessionRuntimeV2: false }
      }).sessionRuntimeV2
    ).toBe(false)
  })

  it('enables companion v2 when config or option is explicit true', () => {
    expect(
      resolveSessionRuntimeProfile({
        sessionKind: 'companion',
        userConfig: { sessionRuntimeV2: true }
      }).sessionRuntimeV2
    ).toBe(true)
    expect(
      resolveSessionRuntimeProfile({
        sessionKind: 'companion',
        options: { sessionRuntimeV2: true }
      }).sessionRuntimeV2
    ).toBe(true)
  })

  it('resolves interrupt from v2 or explicit true', () => {
    expect(
      resolveSessionRuntimeProfile({
        sessionKind: 'companion',
        options: { sessionRuntimeV2: true }
      }).interruptOnGateReject
    ).toBe(true)
    expect(
      resolveSessionRuntimeProfile({
        sessionKind: 'companion',
        userConfig: { interruptOnGateReject: true }
      }).interruptOnGateReject
    ).toBe(true)
    expect(resolveSessionRuntimeProfile({ sessionKind: 'companion' }).interruptOnGateReject).toBe(
      false
    )
  })

  it('resolves maxSteps and doomLoopThreshold with clamps', () => {
    expect(
      resolveSessionRuntimeProfile({
        userConfig: { maxSteps: 7, doomLoopThreshold: 5 }
      })
    ).toMatchObject({ maxSteps: 7, doomLoopThreshold: 5 })
    expect(
      resolveSessionRuntimeProfile({
        userConfig: { maxSteps: 100, doomLoopThreshold: 1 },
        options: { maxSteps: 12, doomLoopThreshold: 9 }
      })
    ).toMatchObject({ maxSteps: 12, doomLoopThreshold: 9 })
    expect(resolveSessionRuntimeProfile({}).maxSteps).toBe(Number.POSITIVE_INFINITY)
    expect(resolveSessionRuntimeProfile({}).doomLoopThreshold).toBe(3)
  })
})

describe('session-runtime inbox', () => {
  beforeEach(() => {
    resetSharedSessionInboxForTests()
    setSessionInboxStore(new MemorySessionInboxStore())
  })

  it('promotes steer before queue and survives listPending', () => {
    const inbox = new SessionInbox()
    inbox.admit({ sessionId: 's', text: 'q1', delivery: 'queue' })
    inbox.admit({ sessionId: 's', text: 's1', delivery: 'steer' })
    inbox.admit({ sessionId: 's', text: 'q2', delivery: 'queue' })
    const first = inbox.promoteNext('s')
    expect(first?.text).toBe('s1')
    const second = inbox.promoteNext('s')
    expect(second?.text).toBe('q1')
    expect(inbox.listPending('s')).toHaveLength(1)
  })

  it('should update pending text when editing a queued input', () => {
    const inbox = new SessionInbox()
    const admitted = inbox.admit({ sessionId: 's', text: 'old', delivery: 'queue' })
    const updated = inbox.updatePendingText(admitted.id, 'new follow-up')
    expect(updated?.text).toBe('new follow-up')
    expect(inbox.listPending('s')[0]?.text).toBe('new follow-up')
  })

  it('should promote edited item first when delivery is switched to steer', () => {
    const inbox = new SessionInbox()
    const first = inbox.admit({ sessionId: 's', text: 'later', delivery: 'queue' })
    inbox.admit({ sessionId: 's', text: 'earlier-queue', delivery: 'queue' })
    inbox.setPendingDelivery(first.id, 'steer')
    expect(inbox.promoteNext('s')?.text).toBe('later')
  })
})
