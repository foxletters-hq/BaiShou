import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const drawerSrc = readFileSync(join(here, '..', 'AgentDrawer.tsx'), 'utf8')
const headerSrc = readFileSync(join(here, '..', 'AgentDrawerHeader.tsx'), 'utf8')
const stylesSrc = readFileSync(join(here, '..', 'agent-drawer.styles.ts'), 'utf8')

const currentCardStyle = stylesSrc.slice(
  stylesSrc.indexOf('currentCard: {'),
  stylesSrc.indexOf('currentMeta: {')
)

describe('AgentDrawer current partner card & drawer chrome', () => {
  it('should use a muted border without elevation when the sidebar shows the current partner', () => {
    expect(headerSrc).toContain('borderColor: colors.borderMuted')
    expect(currentCardStyle).toContain('borderWidth: 1')
    expect(currentCardStyle).not.toContain('shadowColor')
    expect(currentCardStyle).not.toContain('shadowOpacity')
    expect(currentCardStyle).not.toContain('elevation')
  })

  it('should extend drawer to screen top inside TabOverlayPortal with safe area inset and BackHandler instead of cold-mounting native Modal', () => {
    expect(drawerSrc).toContain('top: 0')
    expect(drawerSrc).not.toContain('top: insets.top')
    expect(drawerSrc).toContain('paddingTop: Math.max(insets.top, 0) + sharedTokens.spacing.smPlus')
    expect(drawerSrc).toContain('<TabOverlayPortal id="agent-drawer">')
    expect(drawerSrc).toContain("BackHandler.addEventListener('hardwareBackPress'")
    expect(drawerSrc).not.toContain('<Modal')
    expect(drawerSrc).not.toContain('<StatusBar')
  })

  it('uses unified Dialog instead of native Alert.alert for batch deletion and avoids redundant single pinned avatar', () => {
    expect(drawerSrc).not.toContain('Alert.alert')
    expect(drawerSrc).toContain('useDialog')
    expect(drawerSrc).toContain('dialog.confirm')
    expect(drawerSrc).toContain('colors.bgCanvasMist')
    expect(headerSrc).toContain('showPinnedRow')
  })

  it('does not render a redundant system settings button in the partner drawer', () => {
    expect(headerSrc).not.toContain('onOpenSettings')
    expect(headerSrc).not.toContain("t('settings.title'")
    expect(drawerSrc).not.toContain('/(tabs)/settings')
    expect(stylesSrc).not.toContain('settingsRow')
  })
})
