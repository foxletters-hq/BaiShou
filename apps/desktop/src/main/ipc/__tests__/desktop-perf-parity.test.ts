import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentMessage, AgentPart } from '@baishou/shared'
import { VAULT_EXTERNAL_PATHS_FILE } from '@baishou/core/shared'
import { mapAgentMessageForRenderer } from '../map-agent-message-for-renderer'
import {
  beginMainStreamSnapshot,
  clearMainStreamSnapshot,
  ElectronStreamEmitter,
  getActiveMainStreamSnapshot
} from '../electron-stream-emitter'
import {
  ENSURED_DIR_TTL_MS,
  ensureDesktopDirCached,
  invalidateDesktopPathCaches,
  readCachedExternalPaths,
  readCachedSettingsJson,
  readCachedVaultRegistryEntries,
  resolveVerifiedDesktopRoot,
  writeCachedSettingsJson
} from '../../services/desktop-path-cache.util'

describe('Desktop performance parity & main-process optimizations', () => {
  afterEach(() => {
    clearMainStreamSnapshot()
    invalidateDesktopPathCaches()
    vi.useRealTimers()
  })

  it('mapAgentMessageForRenderer preserves exact semantics in single-pass mapping', () => {
    const msg: AgentMessage = {
      id: 'msg-1',
      sessionId: 'sess-1',
      role: 'assistant',
      isSummary: false,
      orderIndex: 2,
      createdAt: new Date('2026-06-01T10:00:00.000Z')
    }
    const parts: AgentPart[] = [
      {
        id: 'p-2',
        messageId: 'msg-1',
        sessionId: 'sess-1',
        type: 'text',
        data: JSON.stringify({
          seq: 2,
          text: 'Final reply for Alice.',
          skillRefs: [{ command: 'plan', content: 'Plan steps' }],
          fileRefs: [{ relativePath: 'Journals/2026/06/2026-06-01.md', origin: 'mention' }]
        }),
        createdAt: new Date('2026-06-01T10:00:02.000Z')
      },
      {
        id: 'p-1',
        messageId: 'msg-1',
        sessionId: 'sess-1',
        type: 'text',
        data: JSON.stringify({ seq: 1, text: 'Draft reasoning step', isReasoning: true }),
        createdAt: new Date('2026-06-01T10:00:01.000Z')
      },
      {
        id: 'p-tool-1',
        messageId: 'msg-1',
        sessionId: 'sess-1',
        type: 'tool',
        data: {
          seq: 3,
          callId: 'c1',
          name: 'search_diaries',
          status: 'completed',
          arguments: { query: 'GreenPark' },
          result: { count: 2 }
        },
        createdAt: new Date('2026-06-01T10:00:03.000Z')
      },
      {
        id: 'p-tool-emoji',
        messageId: 'msg-1',
        sessionId: 'sess-1',
        type: 'tool',
        data: { seq: 4, callId: 'c2', name: 'emoji_send', status: 'completed', arguments: {} },
        createdAt: new Date('2026-06-01T10:00:04.000Z')
      },
      {
        id: 'p-att',
        messageId: 'msg-1',
        sessionId: 'sess-1',
        type: 'attachment',
        data: {
          seq: 5,
          name: 'note.png',
          mimeType: 'image/png',
          url: 'local-file:///demo/note.png'
        },
        createdAt: new Date('2026-06-01T10:00:05.000Z')
      },
      {
        id: 'p-img-upper',
        messageId: 'msg-1',
        sessionId: 'sess-1',
        type: 'IMAGE' as AgentPart['type'],
        data: {
          seq: 6,
          name: 'sketch.png',
          mimeType: 'image/png',
          url: 'local-file:///demo/sketch.png'
        },
        createdAt: new Date('2026-06-01T10:00:06.000Z')
      }
    ]

    const mapped = mapAgentMessageForRenderer(msg, parts, true)
    expect(mapped.content).toBe('Final reply for Alice.')
    expect(mapped.reasoning).toBe('Draft reasoning step')
    expect(mapped.skillRefs).toHaveLength(1)
    expect(mapped.skillRefs?.[0]?.command).toBe('plan')
    expect(mapped.fileRefs).toHaveLength(1)
    expect(mapped.toolInvocations).toHaveLength(1)
    expect(mapped.toolInvocations?.[0]?.toolName).toBe('search_diaries')
    expect(mapped.toolInvocations?.[0]?.state).toBe('result')
    expect(mapped.attachments).toHaveLength(2)
    expect(mapped.hasCompactionMarker).toBe(false)
    expect(mapped.parts?.[0]?.id).toBe('p-1')

    // 单 part 快路径（无附件、无排序开销）
    const singleMapped = mapAgentMessageForRenderer(
      { ...msg, id: 'msg-single', role: 'user' },
      [
        {
          id: 'p-only',
          messageId: 'msg-single',
          sessionId: 'sess-1',
          type: 'text',
          data: { text: 'Hello Bob' },
          createdAt: new Date('2026-06-01T10:00:00.000Z')
        }
      ],
      false
    )
    expect(singleMapped.content).toBe('Hello Bob')
    expect(singleMapped.attachments).toEqual([])
    expect(singleMapped.parts).toBeUndefined()
  })

  it('ElectronStreamEmitter coalesces burst tokens into 16ms IPC frames with 0ms TTFT and strict tool/finish ordering', () => {
    vi.useFakeTimers()
    const sent: Array<{ channel: string; payload: any }> = []
    const fakeEvent = {
      sender: {
        isDestroyed: () => false,
        send: (channel: string, payload: unknown) => {
          sent.push({ channel, payload })
        }
      }
    } as unknown as Electron.IpcMainInvokeEvent

    const emitter = new ElectronStreamEmitter(fakeEvent, 16)
    const sid = 'sess-stream-1'

    // 首包零延迟立即发送（0ms TTFT）
    emitter.sendReasoningChunk(sid, 'Think 1 ')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toEqual({
      channel: 'agent:reasoning-chunk',
      payload: { sessionId: sid, chunk: 'Think 1 ' }
    })

    // 同一帧内连发多个思考 token 合并为 1 次 IPC；在未 flush 前快照严格与已发 IPC 水位保持一致
    emitter.sendReasoningChunk(sid, 'Think 2 ')
    emitter.sendReasoningChunk(sid, 'Think 3')
    expect(sent).toHaveLength(1)
    expect(getActiveMainStreamSnapshot(sid)?.reasoning).toBe('Think 1 ')

    // 切到正文前先严格按序冲刷思考缓冲（同时推进快照水位），再合并连发正文
    emitter.sendChunk(sid, 'Hello ')
    emitter.sendChunk(sid, 'Alice ')
    emitter.sendChunk(sid, 'and Bob')
    expect(sent).toHaveLength(2)
    expect(sent[1]).toEqual({
      channel: 'agent:reasoning-chunk',
      payload: { sessionId: sid, chunk: 'Think 2 Think 3' }
    })
    expect(getActiveMainStreamSnapshot(sid)?.reasoning).toBe('Think 1 Think 2 Think 3')
    expect(getActiveMainStreamSnapshot(sid)?.text).toBe('')

    // 工具开始前强制冲刷待发正文，严格保序
    emitter.sendToolStart(sid, 'search_diaries', { q: 'demo' }, 'call-1')
    expect(sent[2]).toEqual({
      channel: 'agent:stream-chunk',
      payload: { sessionId: sid, chunk: 'Hello Alice and Bob' }
    })
    expect(getActiveMainStreamSnapshot(sid)?.text).toBe('Hello Alice and Bob')
    expect(sent[3]?.channel).toBe('agent:tool-start')

    emitter.sendToolResult(sid, 'search_diaries', { hits: 1 }, 'call-1')
    emitter.sendChunk(sid, 'Done part A ')
    emitter.sendChunk(sid, 'Done part B')
    // 定时器触发后合并发出并推进快照水位
    vi.advanceTimersByTime(16)
    expect(sent[5]).toEqual({
      channel: 'agent:stream-chunk',
      payload: { sessionId: sid, chunk: 'Done part A Done part B' }
    })
    expect(getActiveMainStreamSnapshot(sid)?.text).toBe(
      'Hello Alice and BobDone part A Done part B'
    )

    // sendFinish 前强制冲刷最后残余分片，零丢字
    emitter.sendChunk(sid, '!')
    emitter.sendFinish(sid, { messageId: 'm-final' })
    expect(sent[6]).toEqual({
      channel: 'agent:stream-chunk',
      payload: { sessionId: sid, chunk: '!' }
    })
    expect(sent[7]?.channel).toBe('agent:stream-finish')
    expect(getActiveMainStreamSnapshot(sid)).toBeNull()
  })

  it('keeps activeMainStreamSnapshot watermark aligned with flushed IPC so mid-window hydrate never duplicates text or reasoning', () => {
    vi.useFakeTimers()
    const sent: Array<{ channel: string; payload: { sessionId: string; chunk?: string } }> = []
    const fakeEvent = {
      sender: {
        isDestroyed: () => false,
        send: (channel: string, payload: unknown) => {
          sent.push({
            channel,
            payload: payload as { sessionId: string; chunk?: string }
          })
        }
      }
    } as unknown as Electron.IpcMainInvokeEvent

    const emitter = new ElectronStreamEmitter(fakeEvent, 16)
    const sid = 'sess-hydrate-parity'
    beginMainStreamSnapshot(sid)

    // 首包直发后，紧接写入仍在 16ms 窗口内的缓冲分片
    emitter.sendReasoningChunk(sid, 'Plan A ')
    emitter.sendReasoningChunk(sid, 'Plan B')

    // 模拟渲染进程在 16ms 窗口内水合，之后继续接收后续 IPC 增量
    const hydratedReasoningSnap = getActiveMainStreamSnapshot(sid)
    expect(hydratedReasoningSnap).not.toBeNull()
    let rendererReasoning = hydratedReasoningSnap!.reasoning
    const reasoningCursor = sent.length

    emitter.sendChunk(sid, 'Hello')
    emitter.sendChunk(sid, ' world!')

    // 再次在正文 16ms 窗口内水合（此时思考缓冲已在切换到正文时冲刷，正文仍待 flush）
    const hydratedTextSnap = getActiveMainStreamSnapshot(sid)
    expect(hydratedTextSnap).not.toBeNull()
    let rendererText = hydratedTextSnap!.text
    const textCursor = sent.length

    // 推进定时器完成 flush
    vi.advanceTimersByTime(16)
    expect(getActiveMainStreamSnapshot(sid)?.text).toBe('Hello world!')

    // 模拟纯正文流中：已发部分进入 snapshot 后，新分片处于 16ms 缓冲窗口时再次水合
    emitter.sendChunk(sid, ' Next')
    emitter.sendChunk(sid, ' line.')
    const midTextSnap = getActiveMainStreamSnapshot(sid)
    expect(midTextSnap?.text).toBe('Hello world!')
    const midTimelineText = (midTextSnap?.timeline ?? [])
      .filter((item): item is { kind: 'text'; text: string } => item.kind === 'text')
      .map((item) => item.text)
      .join('')
    expect(midTimelineText).toBe('Hello world!')
    const midTimelineReasoning = (midTextSnap?.timeline ?? [])
      .filter((item): item is { kind: 'reasoning'; text: string } => item.kind === 'reasoning')
      .map((item) => item.text)
      .join('')
    expect(midTimelineReasoning).toBe('Plan A Plan B')
    let rendererTextFromMid = midTextSnap!.text
    const midCursor = sent.length

    vi.advanceTimersByTime(16)
    emitter.sendFinish(sid, { messageId: 'm-hydrate' })

    for (const evt of sent.slice(reasoningCursor)) {
      if (evt.channel === 'agent:reasoning-chunk') {
        rendererReasoning += evt.payload.chunk ?? ''
      }
    }
    for (const evt of sent.slice(textCursor)) {
      if (evt.channel === 'agent:stream-chunk') {
        rendererText += evt.payload.chunk ?? ''
      }
    }
    for (const evt of sent.slice(midCursor)) {
      if (evt.channel === 'agent:stream-chunk') {
        rendererTextFromMid += evt.payload.chunk ?? ''
      }
    }

    expect(rendererReasoning).toBe('Plan A Plan B')
    expect(rendererText).toBe('Hello world! Next line.')
    expect(rendererTextFromMid).toBe('Hello world! Next line.')
  })

  it('cancels pending 16ms timers on clearMainStreamSnapshot and beginMainStreamSnapshot to prevent ghost chunks and steer pollution', () => {
    vi.useFakeTimers()
    const sent: Array<{ channel: string; payload: { sessionId: string; chunk?: string } }> = []
    const fakeEvent = {
      sender: {
        isDestroyed: () => false,
        send: (channel: string, payload: unknown) => {
          sent.push({
            channel,
            payload: payload as { sessionId: string; chunk?: string }
          })
        }
      }
    } as unknown as Electron.IpcMainInvokeEvent

    // 场景 1：单会话 stop/异常 clearMainStreamSnapshot(sid) 必须取消未发出的 16ms 缓冲
    const sid = 'sess-cancel-1'
    const emitter1 = new ElectronStreamEmitter(fakeEvent, 16)
    beginMainStreamSnapshot(sid)
    emitter1.sendChunk(sid, 'First ')
    expect(sent).toHaveLength(1)
    emitter1.sendChunk(sid, 'buffered ghost')
    expect(sent).toHaveLength(1)

    clearMainStreamSnapshot(sid)
    vi.advanceTimersByTime(32)
    expect(sent).toHaveLength(1)

    // 场景 2：Steer 抢占立即开始新一轮，旧 emitter 挂起的定时器不得污染新轮
    sent.length = 0
    const steerSid = 'sess-steer'
    const oldEmitter = new ElectronStreamEmitter(fakeEvent, 16)
    beginMainStreamSnapshot(steerSid)
    oldEmitter.sendChunk(steerSid, 'Old-1 ')
    oldEmitter.sendChunk(steerSid, 'Old-buffered-stale')
    expect(sent).toHaveLength(1)

    // 抢占开启新轮（即便未单独先调 clearMainStreamSnapshot，也应取消旧轮挂起 timer）
    beginMainStreamSnapshot(steerSid)
    const newEmitter = new ElectronStreamEmitter(fakeEvent, 16)
    newEmitter.sendChunk(steerSid, 'New-1 ')
    newEmitter.sendChunk(steerSid, 'New-2')
    vi.advanceTimersByTime(32)

    const textChunks = sent
      .filter((e) => e.channel === 'agent:stream-chunk')
      .map((e) => e.payload.chunk)
    expect(textChunks).toEqual(['Old-1 ', 'New-1 ', 'New-2'])
    expect(getActiveMainStreamSnapshot(steerSid)?.text).toBe('New-1 New-2')

    // 场景 3：无参 clearMainStreamSnapshot() 应清理所有会话挂起定时器
    sent.length = 0
    const emitterA = new ElectronStreamEmitter(fakeEvent, 16)
    emitterA.sendChunk('sess-all-a', 'A0')
    emitterA.sendChunk('sess-all-a', 'A-pending')
    emitterA.sendChunk('sess-all-b', 'B0')
    emitterA.sendChunk('sess-all-b', 'B-pending')
    const sentBeforeClear = sent.length
    clearMainStreamSnapshot()
    vi.advanceTimersByTime(32)
    expect(sent).toHaveLength(sentBeforeClear)
  })

  it('desktop-path-cache validates settings/registry/external_paths by stat(mtimeMs, size) with zero stale reads', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-dpath-cache-'))
    try {
      const settingsFile = path.join(tempDir, 'baishou_settings.json')
      const registryFile = path.join(tempDir, 'vault_registry.json')
      const sysDir = path.join(tempDir, 'Personal', '.baishou')
      await ensureDesktopDirCached(sysDir)

      await writeCachedSettingsJson(settingsFile, { active_vault_id: 'v1' })
      expect(await readCachedSettingsJson(settingsFile)).toEqual({ active_vault_id: 'v1' })

      // 模拟外部进程直接改写磁盘文件（改变大小与 mtime）：立刻感知无脏读
      await fs.writeFile(
        settingsFile,
        JSON.stringify({ active_vault_id: 'v2', custom_storage_root: tempDir }),
        'utf8'
      )
      const updated = await readCachedSettingsJson(settingsFile)
      expect(updated.active_vault_id).toBe('v2')

      // vault_registry.json 缓存与外部更新感知
      await fs.writeFile(registryFile, JSON.stringify([{ id: 'v1', name: 'Personal' }]), 'utf8')
      expect(await readCachedVaultRegistryEntries(registryFile)).toEqual([
        { id: 'v1', name: 'Personal' }
      ])
      await fs.writeFile(
        registryFile,
        JSON.stringify([
          { id: 'v1', name: 'Personal' },
          { id: 'v2', name: 'Work' }
        ]),
        'utf8'
      )
      expect(await readCachedVaultRegistryEntries(registryFile)).toHaveLength(2)

      // external_paths.json 缺失与新建即时感知
      const extPath = path.join(sysDir, VAULT_EXTERNAL_PATHS_FILE)
      let loadCalls = 0
      const loadExt = async () => {
        loadCalls += 1
        return JSON.parse(await fs.readFile(extPath, 'utf8')) as Record<string, unknown>
      }
      expect(await readCachedExternalPaths(sysDir, loadExt)).toEqual({})
      expect(loadCalls).toBe(0)

      await fs.writeFile(extPath, JSON.stringify({ journalsDirectory: '/demo/journals' }), 'utf8')
      expect(await readCachedExternalPaths(sysDir, loadExt)).toEqual({
        journalsDirectory: '/demo/journals'
      })
      expect(loadCalls).toBe(1)
      // 第二次命中 stat 缓存，不重复调用 loader
      expect(await readCachedExternalPaths(sysDir, loadExt)).toEqual({
        journalsDirectory: '/demo/journals'
      })
      expect(loadCalls).toBe(1)

      // 校验根路径缓存
      const fallback = path.join(tempDir, 'FallbackVaults')
      const resolved = await resolveVerifiedDesktopRoot(tempDir, fallback)
      expect(resolved).toBe(tempDir)
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true })
    }
  })

  it('ensureDesktopDirCached recreates externally deleted directory after cache invalidation or TTL expiry', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-dir-ttl-'))
    const nowSpy = vi.spyOn(Date, 'now')
    try {
      let fakeNow = 1_000_000
      nowSpy.mockImplementation(() => fakeNow)

      const sessionsDir = path.join(tempDir, 'Personal', 'Sessions')
      await ensureDesktopDirCached(sessionsDir)
      await expect(fs.stat(sessionsDir)).resolves.toBeDefined()

      // 场景 A：外部删除目录后，经显式 invalidateDesktopPathCaches() 立即重建
      await fs.rm(sessionsDir, { recursive: true, force: true })
      await expect(fs.stat(sessionsDir)).rejects.toThrow()
      invalidateDesktopPathCaches()
      await ensureDesktopDirCached(sessionsDir)
      await expect(fs.stat(sessionsDir)).resolves.toBeDefined()

      // 场景 B：外部删除目录后未显式失效，TTL 到期自动重建，避免永久 ENOENT
      await fs.rm(sessionsDir, { recursive: true, force: true })
      await expect(fs.stat(sessionsDir)).rejects.toThrow()
      fakeNow += ENSURED_DIR_TTL_MS + 10
      await ensureDesktopDirCached(sessionsDir)
      await expect(fs.stat(sessionsDir)).resolves.toBeDefined()
    } finally {
      nowSpy.mockRestore()
      await fs.rm(tempDir, { recursive: true, force: true })
    }
  })
})
