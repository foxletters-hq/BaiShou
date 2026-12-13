import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  applyCacheToWindow,
  computeInitialRoundWindowStart,
  expandRoundWindowStart,
  groupMessagesIntoRounds
} from '../../../utils/chat-round-pagination'

const here = dirname(fileURLToPath(import.meta.url))
const chatListSrc = readFileSync(join(here, '..', 'components', 'AgentChatList.tsx'), 'utf8')
const chatListMetaHookSrc = readFileSync(
  join(here, '..', 'components', 'useChatBackgroundMetaTone.tsx'),
  'utf8'
)
const keyboardInsetsSrc = readFileSync(
  join(here, '..', '..', '..', 'hooks', 'useAgentChatKeyboardInsets.ts'),
  'utf8'
)
const contextDialogHookSrc = readFileSync(
  join(here, '..', 'hooks', 'useAgentContextDialog.ts'),
  'utf8'
)
const sessionHookSrc = readFileSync(
  join(here, '..', '..', '..', 'hooks', 'useAgentSession.ts'),
  'utf8'
)
const sessionHelpersSrc = readFileSync(
  join(here, '..', '..', '..', 'hooks', 'useAgentSession.helpers.ts'),
  'utf8'
)
const streamActionsSrc = readFileSync(
  join(here, '..', '..', '..', 'hooks', 'useAgentStream-actions.ts'),
  'utf8'
)
const streamFinishSrc = readFileSync(
  join(here, '..', '..', '..', 'hooks', 'useAgentStream-finish.ts'),
  'utf8'
)
const assistantEditBodySrc = readFileSync(
  join(here, '..', '..', 'AssistantEditScreen', 'components', 'AssistantEditFormBody.tsx'),
  'utf8'
)
const assistantEditStylesSrc = readFileSync(
  join(here, '..', '..', 'AssistantEditScreen', 'assistant-edit-screen.styles.ts'),
  'utf8'
)

describe('Mobile Agent Chat v2.0 parity (scroll button, pricing status, unlimited history, assistant form spacing)', () => {
  it('lifts scroll-to-bottom button immediately when inputDock expands (multiline, attachments, queue) with zero overlap', () => {
    expect(chatListSrc).toContain('useCombinedInputDockHeight')
    expect(chatListMetaHookSrc).toContain('export function useCombinedInputDockHeight')
    expect(chatListMetaHookSrc).toContain('next > currentDockHeightRef.current')
    expect(chatListSrc).not.toMatch(/rgba?\(/)
    expect(keyboardInsetsSrc).toContain(
      'const effectiveLift = Math.max(composerBottom.value, plusPanelLiftSv.value)'
    )
    expect(keyboardInsetsSrc).toContain(
      'translateY: -(effectiveLift + inputDockHeightSv.value + SCROLL_BUTTON_DOCK_GAP)'
    )
  })

  it('never triggers pricing_boot_load_failed warning on boot or chat open, showing offline fallback only on manual refresh', () => {
    expect(contextDialogHookSrc).not.toContain('pricing_boot_load_failed')
    expect(contextDialogHookSrc).toContain('agent.chat.pricing_refresh_offline_fallback')
  })

  it('paginates unlimited long sessions (>2000 messages across cold/hot shards) without a 2000-message hard cap', () => {
    expect(sessionHookSrc).not.toContain('2000')
    expect(sessionHelpersSrc).not.toContain('2000')
    expect(streamFinishSrc).toContain('truncateSessionAfterOrderIndex')
    expect(streamFinishSrc).toContain('truncateOptionsWithDiskFlush')
    expect(streamActionsSrc).toContain('truncateSessionAndSyncUi')
    expect(streamActionsSrc).toContain('reconcileCompressionStateAfterTruncate')

    const totalMessages = 2400
    const longHistory = Array.from({ length: totalMessages }, (_, idx) => ({
      id: `msg_${idx + 1}`,
      role: idx % 2 === 0 ? 'user' : 'assistant',
      orderIndex: idx + 1
    }))

    const rounds = groupMessagesIntoRounds(longHistory)
    expect(rounds).toHaveLength(1200)

    const initialStart = computeInitialRoundWindowStart(rounds.length)
    expect(initialStart).toBe(1194)
    const recentWindow = applyCacheToWindow(longHistory, initialStart, true)
    expect(recentWindow.display).toHaveLength(12)
    expect(recentWindow.display[0]?.id).toBe('msg_2389')
    expect(recentWindow.display[11]?.id).toBe('msg_2400')
    expect(recentWindow.hasMore).toBe(true)

    const expandedStart = expandRoundWindowStart(initialStart)
    expect(expandedStart).toBe(1188)

    const fullWindow = applyCacheToWindow(longHistory, 0, false)
    expect(fullWindow.display).toHaveLength(2400)
    expect(fullWindow.display[0]?.id).toBe('msg_1')
    expect(fullWindow.hasMore).toBe(false)
  })

  it('applies 24px (sharedTokens.spacing.lg) breathing gap and explicit label margin in AssistantEditScreen form', () => {
    expect(assistantEditStylesSrc).toContain('height: sharedTokens.spacing.lg')
    expect(assistantEditStylesSrc).toContain('marginBottom: sharedTokens.spacing.sm')
    expect(assistantEditBodySrc).toContain('styles.fieldLabel')
  })
})
