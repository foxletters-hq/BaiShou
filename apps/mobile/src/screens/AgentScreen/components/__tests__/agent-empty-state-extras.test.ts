import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@baishou/ui/native', () => ({
  AssistantAvatar: () => null,
  CompressionActivityBar: () => null,
  CompressionDivider: () => null,
  ShimmerLoadingText: () => null,
  getChatOverBackgroundMetaTextStyle: () => null,
  useNativeTheme: () => ({
    colors: {
      primary: '#5BA8F5',
      primaryRgb: '91, 168, 245',
      bgSurface: '#FFFFFF',
      bgSurfaceHigh: '#F1F2F4',
      borderCard: 'rgba(15, 23, 42, 0.075)',
      borderSubtle: 'rgba(15, 23, 42, 0.045)',
      textPrimary: '#1A1C23',
      textSecondary: '#4A5568',
      textTertiary: '#A0AEC0'
    },
    isDark: false
  })
}))

vi.mock('lucide-react-native', () => ({
  Sparkles: () => null
}))

import {
  AGENT_STARTER_DISPLAY_COUNT,
  buildAgentStarterPrompts,
  chunkStarterRows,
  pickStarterPromptIndices
} from '../AgentEmptyStateExtras'

const STARTER_KEYS = [
  'starter_today_weather',
  'starter_weekly_diary',
  'starter_mood_review',
  'starter_focus_summary',
  'starter_daily_chat',
  'starter_diary_inspiration',
  'starter_meal_idea',
  'starter_past_today',
  'starter_relax_topic',
  'starter_plan_tomorrow'
] as const

describe('AgentEmptyStateExtras starter prompts & empty state', () => {
  it('provides a starter pool with strictly more than 4 prompts including today weather', () => {
    const prompts = buildAgentStarterPrompts((_key, fallback) => fallback ?? _key)
    expect(prompts.length).toBeGreaterThan(4)
    expect(prompts).toHaveLength(10)
    expect(prompts.some((p) => p.includes('天气'))).toBe(true)
  })

  it('samples 4 distinct valid indices from the starter pool', () => {
    const pool = buildAgentStarterPrompts((_key, fallback) => fallback ?? _key)
    const pickedA = pickStarterPromptIndices(pool.length, AGENT_STARTER_DISPLAY_COUNT, () => 0.15)
    expect(pickedA).toHaveLength(4)
    expect(new Set(pickedA).size).toBe(4)
    for (const idx of pickedA) {
      expect(idx).toBeGreaterThanOrEqual(0)
      expect(idx).toBeLessThan(pool.length)
    }

    const pickedB = pickStarterPromptIndices(pool.length, 4, () => 0.9999)
    expect(pickedB).toHaveLength(4)
    expect(new Set(pickedB).size).toBe(4)
    for (const idx of pickedB) {
      expect(idx).toBeGreaterThanOrEqual(0)
      expect(idx).toBeLessThan(pool.length)
    }

    expect(pickStarterPromptIndices(0, 4)).toEqual([])
    expect(pickStarterPromptIndices(2, 4)).toHaveLength(2)
  })

  it('splits 4 starter prompts into strictly 2 rows with 2 items per row', () => {
    const rows = chunkStarterRows(['a', 'b', 'c', 'd'], 2)
    expect(rows).toEqual([
      ['a', 'b'],
      ['c', 'd']
    ])
  })

  it('does not render recent_chats or recentCard on the partner empty state', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const emptyExtrasSrc = readFileSync(join(here, '../AgentEmptyStateExtras.tsx'), 'utf8')
    expect(emptyExtrasSrc).not.toContain('recent_chats')
    expect(emptyExtrasSrc).not.toContain('recentCard')
    expect(emptyExtrasSrc).not.toContain('recentRow')
  })

  it('uses ShimmerLoadingText instead of ActivityIndicator for storage indexing state', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const emptyExtrasSrc = readFileSync(join(here, '../AgentEmptyStateExtras.tsx'), 'utf8')
    expect(emptyExtrasSrc).toContain('<ShimmerLoadingText')
    expect(emptyExtrasSrc).toContain("label={t('storage.indexing_title'")
    expect(emptyExtrasSrc).not.toContain('ActivityIndicator')
  })

  it('defines all 10 starter_* keys across zh, zh-TW, en, and ja locales', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const localesDir = join(here, '../../../../../../../packages/shared/src/i18n/locales')
    for (const locale of ['zh', 'zh-TW', 'en', 'ja'] as const) {
      const catalog = JSON.parse(
        readFileSync(join(localesDir, locale, 'agent-chat.json'), 'utf8')
      ) as {
        agent: { chat: Record<string, string> }
      }
      for (const key of STARTER_KEYS) {
        expect(typeof catalog.agent.chat[key], `${locale}:${key}`).toBe('string')
        expect(catalog.agent.chat[key]!.trim().length, `${locale}:${key}`).toBeGreaterThan(0)
      }
    }
  })
})
