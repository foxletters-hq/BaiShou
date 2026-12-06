import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const drawerSrc = readFileSync(join(here, '..', 'AgentDrawer.tsx'), 'utf8')
const drawerMotionHookSrc = readFileSync(join(here, '..', 'useAgentDrawerMotion.ts'), 'utf8')
const chatListSrc = readFileSync(
  join(here, '..', '..', 'screens', 'AgentScreen', 'components', 'AgentChatList.tsx'),
  'utf8'
)
const scrollEffectsSrc = readFileSync(
  join(here, '..', '..', 'hooks', 'useAgentChatScrollSessionEffects.ts'),
  'utf8'
)
const revealHookSrc = readFileSync(
  join(here, '..', '..', 'screens', 'AgentScreen', 'components', 'useSessionSwitchReveal.ts'),
  'utf8'
)

describe('Mobile session switch smoothness safeguards', () => {
  it('prefetches cold sessions during drawer close, switches cached sessions immediately, and cancels pending action on quick reopen', () => {
    expect(drawerSrc).toContain('onPrepareSessionSwitch?.(id)')
    expect(drawerSrc).toContain('onPrefetchSession?.(id)')
    expect(drawerSrc).toContain('pendingSelectRef.current = id')
    expect(drawerSrc).toContain('isSessionCached?.(id)')
    expect(drawerSrc).toContain('onClearPendingSessionSwitch?.(pendingSessionId)')
    expect(drawerSrc).toContain('flushPendingCloseAction()')
    expect(drawerMotionHookSrc).toContain('Easing.out(Easing.cubic)')
    expect(drawerSrc).toContain("pointerEvents={interactive ? 'auto' : 'none'}")
    expect(drawerSrc).toContain('requestAnimationFrame')
    expect(drawerMotionHookSrc).toContain('InteractionManager.runAfterInteractions')

    // 重开抽屉的 useLayoutEffect 必须取消而非触发旧待切动作
    const reopenStart = drawerSrc.indexOf('useLayoutEffect(() => {')
    const reopenEnd = drawerSrc.indexOf(
      '}, [visible, prewarmRequested, onClearPendingSessionSwitch])'
    )
    const reopenBlock = drawerSrc.slice(reopenStart, reopenEnd)
    expect(reopenBlock).not.toContain('flushPendingCloseAction()')
    expect(reopenBlock).toContain('pendingSelectRef.current = null')
  })

  it('prevents empty-state flicker during loading, isolates live assistant key and reveal scope by session, and removes premature 600ms reveal fallback', () => {
    expect(chatListSrc).toMatch(/!p\.isSessionLoading\s*&&\s*p\.messages\.length === 0/)
    expect(chatListSrc).toContain('`${LIVE_ASSISTANT_STREAM_KEY}:${p.currentSessionId}`')
    expect(chatListSrc).toContain('useSessionSwitchReveal')
    expect(chatListSrc).toContain('AgentStreamingRevealScopeProvider')
    expect(chatListSrc).toContain('ShimmerLoadingText')
    expect(chatListSrc).toContain('agent.chat.loading_session')
    expect(chatListSrc).toContain('React.memo(function AgentChatList')
    expect(revealHookSrc).not.toContain('SESSION_LOADING_SAFETY_FALLBACK_MS')
    expect(revealHookSrc).toContain('scrollSettledSessionId')
  })

  it('distinguishes atomic cached session messages from stale previous session references during scroll pinning and signals scroll settle', () => {
    expect(scrollEffectsSrc).toContain('lastCommittedMessagesRef')
    expect(scrollEffectsSrc).toContain('messages === lastCommittedMessagesRef.current')
    expect(scrollEffectsSrc).toContain('setScrollSettledSessionId')
  })

  it('keeps pinned session scrolling smooth by failing horizontal close pan early, refreshing pin silently, and gating stale loadMore', () => {
    const sessionsHookSrc = readFileSync(
      join(here, '..', '..', 'hooks', 'useAgentSessions.ts'),
      'utf8'
    )
    expect(drawerMotionHookSrc).toContain('.failOffsetY([-12, 12])')
    expect(drawerSrc).toContain('onSilentRefreshSessions')
    expect(drawerSrc).toContain('silentRefreshSessions()')
    expect(sessionsHookSrc).toContain('hasMoreSessionsRef')
    expect(sessionsHookSrc).toContain('!hasMoreSessionsRef.current')
  })
})
