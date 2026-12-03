import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const currentDir = dirname(fileURLToPath(import.meta.url))
const agentScreenSrc = readFileSync(join(currentDir, '../../AgentScreen.tsx'), 'utf8')
const agentChatListSrc = readFileSync(join(currentDir, '../AgentChatList.tsx'), 'utf8')
const agentOverlaysSrc = readFileSync(join(currentDir, '../AgentScreenOverlays.tsx'), 'utf8')
const mobileModelSwitcherSrc = readFileSync(
  join(currentDir, '../../../../components/ModelSwitcher.tsx'),
  'utf8'
)
const agentAppBarSrc = readFileSync(
  join(currentDir, '../../../../components/AgentChatAppBar.tsx'),
  'utf8'
)
const inputBarSrc = readFileSync(
  join(currentDir, '../../../../../../../packages/ui/src/native/InputBar/index.tsx'),
  'utf8'
)
const inputBarPlusPanelSrc = readFileSync(
  join(currentDir, '../../../../../../../packages/ui/src/native/InputBar/InputBarPlusPanel.tsx'),
  'utf8'
)
const chatBackgroundCardSrc = readFileSync(
  join(
    currentDir,
    '../../../../../../../packages/ui/src/native/ChatBackgroundSettingsCard/ChatBackgroundSettingsCard.tsx'
  ),
  'utf8'
)
const keepAliveSectionSrc = readFileSync(
  join(currentDir, '../../../SettingsScreen/components/BackgroundKeepAliveSection.tsx'),
  'utf8'
)

const chatBubbleSrc = readFileSync(
  join(currentDir, '../../../../../../../packages/ui/src/native/ChatBubble/ChatBubble.tsx'),
  'utf8'
)
const metaStyleSrc = readFileSync(
  join(
    currentDir,
    '../../../../../../../packages/ui/src/shared/chat-over-background-meta.style.ts'
  ),
  'utf8'
)
const agentGateCardSrc = readFileSync(
  join(currentDir, '../../../../../../../packages/ui/src/native/AgentGateCard/AgentGateCard.tsx'),
  'utf8'
)
const agentGateCardStylesSrc = readFileSync(
  join(
    currentDir,
    '../../../../../../../packages/ui/src/native/AgentGateCard/agent-gate-card.styles.ts'
  ),
  'utf8'
)
const tabsLayoutSrc = readFileSync(
  join(currentDir, '../../../../../app/(tabs)/_layout.tsx'),
  'utf8'
)
const agentTabLayoutSrc = readFileSync(
  join(currentDir, '../../../../../app/(tabs)/agent/_layout.tsx'),
  'utf8'
)
const agentControllerSrc = readFileSync(
  join(currentDir, '../../hooks/useAgentScreenController.ts'),
  'utf8'
)
const agentDrawerFocusResetSrc = readFileSync(
  join(currentDir, '../../hooks/useAgentDrawerFocusReset.ts'),
  'utf8'
)
const markdownRendererSrc = readFileSync(
  join(
    currentDir,
    '../../../../../../../packages/ui/src/native/MarkdownRenderer/MarkdownRenderer.tsx'
  ),
  'utf8'
)
const legacyMarkdownRendererSrc = readFileSync(
  join(
    currentDir,
    '../../../../../../../packages/ui/src/native/MarkdownRenderer/LegacyMarkdownRenderer.tsx'
  ),
  'utf8'
)

describe('Agent Chat Background frosted chrome', () => {
  it('makes StatusBar translucent and ScreenSafeArea transparent when hasChatBackground is true', () => {
    expect(agentScreenSrc).toContain(
      "backgroundColor={c.hasChatBackground ? 'transparent' : c.colors.bgApp}"
    )
    expect(agentScreenSrc).toContain('translucent={c.hasChatBackground}')
    expect(agentScreenSrc).toContain("edges={c.hasChatBackground ? ['left', 'right'] : undefined}")
  })

  it('passes hasChatBackground to AgentChatAppBar and InputBar in AgentChatList', () => {
    expect(agentChatListSrc).toContain('hasChatBackground={p.hasChatBackground}')
  })

  it('passes hasChatBackground to AgentMessageRow in AgentChatList', () => {
    expect(agentChatListSrc).toContain('hasChatBackground={p.hasChatBackground}')
  })

  it('applies frosted glass styling and top inset in AgentChatAppBar when hasChatBackground is active', () => {
    expect(agentAppBarSrc).toContain('hasChatBackground?: boolean')
    expect(agentAppBarSrc).toContain('useSafeAreaInsets')
    expect(agentAppBarSrc).toContain('topInset = hasChatBackground ? insets.top : 0')
    expect(agentAppBarSrc).toContain('rgba(255, 255, 255, 0.75)')
  })

  it('renders WeChat-style 100% opaque connected single-row composer bar and opens model switcher when blocked', () => {
    expect(inputBarSrc).toContain('backgroundColor: colors.bgSurface')
    expect(inputBarSrc).toContain('borderTopWidth: StyleSheet.hairlineWidth')
    expect(inputBarSrc).not.toContain("hasChatBackground ? 'transparent' : colors.bgSurface")
    expect(inputBarSrc).not.toContain('rgba(32, 33, 37, 0.85)')
    expect(inputBarSrc).not.toContain('rgba(255, 255, 255, 0.88)')
    expect(inputBarSrc).not.toContain('rgba(32, 33, 37, 0.78)')
    expect(inputBarSrc).not.toContain('rgba(255, 255, 255, 0.78)')
    expect(inputBarPlusPanelSrc).not.toContain('rgba(22, 25, 32, 0.90)')
    expect(inputBarPlusPanelSrc).not.toContain('rgba(247, 248, 250, 0.92)')
    expect(agentChatListSrc).toContain('setShowModelSwitcher(true)')
    expect(agentOverlaysSrc).toContain('showReasoningPanel')
    expect(agentOverlaysSrc).toContain('reasoningEffort={reasoningEffort?.value}')
    expect(agentOverlaysSrc).toContain(
      'resolveModelReasoningEffort={reasoningEffort?.resolveForModel}'
    )
    expect(mobileModelSwitcherSrc).toContain('showReasoningPanel={resolvedShowReasoningPanel}')
    // topSlot 位于 composerChrome 上方，避免内联确认卡被底栏白底包裹；内联卡片不带百分比 maxHeight
    expect(inputBarSrc.indexOf('{props.topSlot}')).toBeGreaterThan(-1)
    expect(inputBarSrc.indexOf('{props.topSlot}')).toBeLessThan(
      inputBarSrc.indexOf('styles.composerChrome')
    )
    expect(agentGateCardSrc).toContain('isInline ? inlineStyles.inlineCard : styles.modalCard')
    expect(agentGateCardStylesSrc).toContain("modalCard: {\n    maxHeight: '86%'")
    // 底部伙伴 Tab 角标使用品牌主色而非黄色 warning，且切入伙伴页关闭透明度淡入与冗余嵌套 Stack
    expect(tabsLayoutSrc).toContain('backgroundColor: colors.primary')
    expect(tabsLayoutSrc).toContain('color: colors.textOnPrimary')
    expect(tabsLayoutSrc).not.toContain('backgroundColor: colors.warning')
    expect(tabsLayoutSrc).toContain("animation: 'none'")
    expect(tabsLayoutSrc).toContain('transitionSpec: undefined')
    expect(agentTabLayoutSrc).toContain('<Slot />')
    expect(agentTabLayoutSrc).not.toContain('buildThemedFadeStackOptions')
    // 切离伙伴页立即收起 + 菜单，展开 + 菜单按微信方式同步上抬列表而不扩大滚动空白，滑动/触摸列表立即收起
    expect(agentControllerSrc).toContain('useAgentDrawerFocusReset')
    expect(agentDrawerFocusResetSrc).toContain('inputBarRef.current?.closePlusPanelImmediate?.()')
    expect(agentChatListSrc).toContain('plusPanelLiftSv={p.plusPanelLiftSv}')
    expect(agentChatListSrc).toContain('onTouchStart={handleDismissPlusPanel}')
    expect(agentChatListSrc).toContain('onScrollBeginDrag={handleListBeginDrag}')
    expect(inputBarSrc).toContain('plusPanelLiftSv.value = nextLift')
    // 流式 Markdown 渲染器开启 React.memo 与块级增量缓存，列表滚动使用原生 UI 线程 Animated.ScrollView
    expect(markdownRendererSrc).toContain('React.memo((props)')
    expect(legacyMarkdownRendererSrc).toContain('splitStreamingMarkdownBlocks')
    expect(legacyMarkdownRendererSrc).toContain('const LegacyMarkdownBlock = React.memo(')
    expect(agentControllerSrc).toContain('useAnimatedRef<Animated.ScrollView>()')
    expect(agentChatListSrc).toContain('<Animated.ScrollView')
  })

  it('removes top-right cost badge from AgentChatAppBar, splits chat wallpaper vault hint onto its own line, and removes Honor/Huawei wording in BackgroundKeepAliveSection', () => {
    expect(agentAppBarSrc).not.toContain('costBadge')
    expect(agentAppBarSrc).not.toContain('costMicros')
    expect(chatBackgroundCardSrc).toContain('chat_background_vault_scoped_hint')
    expect(chatBackgroundCardSrc).toContain('entryScopeHint')
    expect(keepAliveSectionSrc).not.toContain('荣耀')
    expect(keepAliveSectionSrc).not.toContain('华为')
    expect(keepAliveSectionSrc).not.toContain('oem_desc_honor')
    expect(keepAliveSectionSrc).not.toContain('oem_desc_huawei')
    expect(keepAliveSectionSrc).not.toContain('oem_action_honor')
  })

  it('applies frosted glass opacity styling to ChatBubble matching composerShell when hasChatBackground is active', () => {
    expect(chatBubbleSrc).toContain(
      'getChatBubbleOverBackgroundStyle(hasBackground, isDark, colors)'
    )
    expect(metaStyleSrc).toContain('rgba(32, 33, 37, 0.85)')
    expect(metaStyleSrc).toContain('rgba(255, 255, 255, 0.88)')
    expect(metaStyleSrc).toContain('rgba(255, 255, 255, 0.16)')
    expect(metaStyleSrc).toContain('rgba(0, 0, 0, 0.10)')
  })

  it('uses clean black and white meta colors without textShadow, dropShadow, or difference blend mode', () => {
    expect(metaStyleSrc).toContain("CHAT_OVER_BG_BLACK = '#000000'")
    expect(metaStyleSrc).not.toContain('textShadowColor')
    expect(metaStyleSrc).not.toContain('shadowColor')
    expect(metaStyleSrc).not.toContain("mixBlendMode: 'difference'")
  })

  it('calculates overall background luminance once and resolves unified pure black (#000000) or pure white (#ffffff)', async () => {
    const { deflateSync } = await import('node:zlib')
    const { decodePngBase64ToLuminance, resolveChatBackgroundMetaTone } =
      await import('../../../../lib/chat-background-luminance.util')
    const { getChatOverBackgroundMetaIconColor, getChatOverBackgroundMetaTextStyle } =
      await import('../../../../../../../packages/ui/src/shared/chat-over-background-meta.style')

    const makeSolidPngBase64 = (val: number) => {
      const width = 2
      const height = 2
      const raw = Buffer.alloc(height * (1 + width * 4))
      for (let y = 0; y < height; y++) {
        const rowOffset = y * (1 + width * 4)
        raw[rowOffset] = 0 // filter: None
        for (let x = 0; x < width; x++) {
          const px = rowOffset + 1 + x * 4
          raw[px] = val
          raw[px + 1] = val
          raw[px + 2] = val
          raw[px + 3] = 255
        }
      }
      const idatData = deflateSync(raw)
      const makeChunk = (type: string, data: Buffer) => {
        const len = Buffer.alloc(4)
        len.writeUInt32BE(data.length, 0)
        const typeBuf = Buffer.from(type, 'ascii')
        const crc = Buffer.alloc(4)
        return Buffer.concat([len, typeBuf, data, crc])
      }
      const ihdr = Buffer.alloc(13)
      ihdr.writeUInt32BE(width, 0)
      ihdr.writeUInt32BE(height, 4)
      ihdr[8] = 8 // bitDepth
      ihdr[9] = 6 // RGBA
      return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        makeChunk('IHDR', ihdr),
        makeChunk('IDAT', idatData),
        makeChunk('IEND', Buffer.alloc(0))
      ]).toString('base64')
    }

    const whiteLuminance = decodePngBase64ToLuminance(makeSolidPngBase64(255))
    const blackLuminance = decodePngBase64ToLuminance(makeSolidPngBase64(0))
    expect(whiteLuminance).toBe(1)
    expect(blackLuminance).toBe(0)

    const lightBgTone = resolveChatBackgroundMetaTone({
      luminance: whiteLuminance,
      overlayOpacity: 0
    })
    const darkBgTone = resolveChatBackgroundMetaTone({
      luminance: blackLuminance,
      overlayOpacity: 0
    })

    expect(lightBgTone).toBe('light')
    expect(darkBgTone).toBe('dark')
    expect(getChatOverBackgroundMetaTextStyle(lightBgTone)).toEqual({ color: '#000000' })
    expect(getChatOverBackgroundMetaIconColor(lightBgTone)).toBe('#000000')
    expect(getChatOverBackgroundMetaTextStyle(darkBgTone)).toEqual({ color: '#FFFFFF' })
    expect(getChatOverBackgroundMetaIconColor(darkBgTone)).toBe('#FFFFFF')
  })
})
