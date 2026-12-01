import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { sanitizePartnerSessionMemoryDisplay } from '../context-chain-dialog.utils'

const here = dirname(fileURLToPath(import.meta.url))
const dialogSrc = readFileSync(join(here, '..', 'ContextChainDialog.tsx'), 'utf8')
const flatListSrc = readFileSync(join(here, '..', 'ContextChainFlatList.tsx'), 'utf8')
const footerSrc = readFileSync(join(here, '..', 'ContextChainFooter.tsx'), 'utf8')
const detailSrc = readFileSync(join(here, '..', 'ContextChainDetailPage.tsx'), 'utf8')
const viewHookSrc = readFileSync(join(here, '..', 'useContextChainView.ts'), 'utf8')
const stylesSrc = readFileSync(join(here, '..', 'context-chain-flat-list.styles.ts'), 'utf8')
const activityBarSrc = readFileSync(
  join(here, '..', '..', 'CompressionActivityBar', 'CompressionActivityBar.tsx'),
  'utf8'
)

describe('ContextChainDialog typography, theme tokens, and partner-session-memory hygiene', () => {
  it('uses mobileTypography tokens and avoids hardcoded font sizes in flat list styles', () => {
    expect(stylesSrc).toContain('mobileTypography.caption.fontSize')
    expect(stylesSrc).toContain('mobileTypography.secondary.fontSize')
    expect(stylesSrc).not.toMatch(/fontSize:\s*\d+/)
  })

  it('uses semantic theme colors in ContextChainFlatList without hardcoded hex or rgba', () => {
    expect(flatListSrc).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(flatListSrc).not.toMatch(/rgba?\(/)
    expect(flatListSrc).toContain('colors.primaryContainer')
    expect(flatListSrc).toContain('colors.tertiary')
    expect(flatListSrc).toContain('colors.secondaryContainer')
  })

  it('uses lucide icons instead of raw glyphs for navigation and toggles', () => {
    expect(flatListSrc).toContain('ChevronRight')
    expect(flatListSrc).not.toContain("'>'")
    expect(flatListSrc).not.toContain("'›'")
    expect(flatListSrc).not.toContain("'▶'")

    expect(dialogSrc).toContain('<X')
    expect(dialogSrc).not.toContain("'>'")
    expect(dialogSrc).not.toContain("'×'")

    expect(detailSrc).toContain('ChevronLeft')
    expect(detailSrc).toContain('<X')
    expect(detailSrc).not.toContain("'‹'")
    expect(detailSrc).not.toContain("'×'")
  })

  it('renders footer stat chips with theme styling', () => {
    expect(footerSrc).toContain('statChip')
    expect(footerSrc).toContain('statRow')
    expect(footerSrc).toContain('StyleSheet.hairlineWidth')
  })

  it('strips <partner-session-memory> envelope and guidance line in ContextChainDialog and CompressionActivityBar', () => {
    const wrapped =
      '[往期对话摘要压缩]：\n' +
      '<partner-session-memory covered_up_to_msg="msg_108">\n' +
      '以下是你自己亲手写下的本会话早期记忆手札，请自然延续情感与默契；当用户问及早期某句精确原话或某张发过的照片细节时，请主动调用 session_recall 工具查阅原文或重看原图，不要凭空猜测。\n\n' +
      '### 共同记忆手札\n我们聊了近期读书笔记和周末整理计划。\n' +
      '</partner-session-memory>'
    const cleaned = sanitizePartnerSessionMemoryDisplay(wrapped)
    expect(cleaned).toBe('### 共同记忆手札\n我们聊了近期读书笔记和周末整理计划。')
    expect(cleaned).not.toContain('partner-session-memory')
    expect(cleaned).not.toContain('[往期对话摘要压缩]')

    const streamingPartial =
      '<partner-session-memory covered_up_to_msg="msg_200">\n正在记录第一人称手札……'
    expect(sanitizePartnerSessionMemoryDisplay(streamingPartial)).toBe('正在记录第一人称手札……')

    expect(viewHookSrc).toContain('sanitizePartnerSessionMemoryDisplay')
    expect(viewHookSrc).toContain('liveCompressionSummary')
    expect(activityBarSrc).toContain('sanitizePartnerSessionMemoryDisplay')
  })
})
