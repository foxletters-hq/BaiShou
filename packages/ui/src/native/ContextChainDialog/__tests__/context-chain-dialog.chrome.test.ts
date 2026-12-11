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

  it('enables text selection and copy actions across mobile and desktop call-chain & tool-result panels', () => {
    const msgDetailSrc = readFileSync(join(here, '..', 'ContextChainMessageDetail.tsx'), 'utf8')
    const listSrc = readFileSync(join(here, '..', 'ContextChainList.tsx'), 'utf8')
    const agentMdSrc = readFileSync(
      join(here, '..', '..', 'AgentMarkdown', 'AgentMarkdownRenderer.tsx'),
      'utf8'
    )
    const legacyMdSrc = readFileSync(
      join(here, '..', '..', 'MarkdownRenderer', 'LegacyMarkdownRenderer.tsx'),
      'utf8'
    )
    const nativeToolResultSrc = readFileSync(
      join(here, '..', '..', 'AgentToolChain', 'ToolResultContent.tsx'),
      'utf8'
    )
    const nativeAskCardSrc = readFileSync(
      join(here, '..', '..', 'AgentToolChain', 'CompanionAskResultCard.tsx'),
      'utf8'
    )
    const desktopDetailPaneSrc = readFileSync(
      join(here, '..', '..', '..', 'desktop', 'ContextChainPanel', 'ContextChainDetailPane.tsx'),
      'utf8'
    )
    const desktopPanelCss = readFileSync(
      join(here, '..', '..', '..', 'desktop', 'ContextChainPanel', 'ContextChainPanel.module.css'),
      'utf8'
    )
    const desktopDialogSrc = readFileSync(
      join(here, '..', '..', '..', 'desktop', 'ContextChainDialog', 'index.tsx'),
      'utf8'
    )
    const desktopDialogCss = readFileSync(
      join(
        here,
        '..',
        '..',
        '..',
        'desktop',
        'ContextChainDialog',
        'ContextChainDialog.module.css'
      ),
      'utf8'
    )
    const desktopToolResultCss = readFileSync(
      join(here, '..', '..', '..', 'desktop', 'AgentToolChain', 'ToolResultContent.module.css'),
      'utf8'
    )
    const desktopToolChainCss = readFileSync(
      join(here, '..', '..', '..', 'desktop', 'AgentToolChain', 'AgentToolChainSection.module.css'),
      'utf8'
    )

    // 移动端：调用链正文、思考块、纯文本与工具结果均支持原生 selectable 与一键复制
    expect(detailSrc).toContain('copyNativeClipboardText')
    expect(detailSrc).toContain('selectable')
    expect(dialogSrc).toContain('selectable')
    expect(listSrc).toContain('selectable')
    expect(msgDetailSrc).toContain('selectable')
    expect(msgDetailSrc).toContain('copyNativeClipboardText')
    expect(agentMdSrc).toContain('selectable={selectable}')
    expect(legacyMdSrc).toContain('selectable,')
    expect(nativeToolResultSrc).toContain('variant="ancillary" selectable')
    expect(nativeAskCardSrc).toContain('selectable style={[styles.question')

    // 桌面端：调用链正文与工具结果显式开启 user-select: text，并提供复制按钮
    expect(desktopPanelCss).toMatch(/\.detailContent\s*\{[^}]*user-select:\s*text;/s)
    expect(desktopPanelCss).toMatch(/\.contentArea\s*\{[^}]*user-select:\s*text;/s)
    expect(desktopDetailPaneSrc).toContain('navigator?.clipboard?.writeText')
    expect(desktopDetailPaneSrc).toContain('panelStyles.copyBtn')
    expect(desktopDialogCss).toMatch(/\.detailContent\s*\{[^}]*user-select:\s*text;/s)
    expect(desktopDialogCss).toMatch(/\.contentPre\s*\{[^}]*user-select:\s*text;/s)
    expect(desktopDialogSrc).toContain('navigator?.clipboard?.writeText')
    expect(desktopToolResultCss).toMatch(/\.resultViewport\s*\{[^}]*user-select:\s*text;/s)
    expect(desktopToolChainCss).toMatch(/\.contentInner\s*\{[^}]*user-select:\s*text;/s)
  })
})
