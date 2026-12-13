import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../../../')

const CSS_ROOTS = [join(repoRoot, 'packages/ui/src'), join(repoRoot, 'apps/desktop/src/renderer')]

const THEME_SSOT = new Set(['packages/ui/src/theme/css-variables.css'])

function walk(dir, predicate, out = []) {
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return out
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'dist', 'out', '__tests__', '.git'].includes(name)) continue
    const full = join(dir, name)
    const stat = statSync(full)
    if (stat.isDirectory()) walk(full, predicate, out)
    else if (predicate(name)) out.push(full)
  }
  return out
}

function rel(file) {
  return file.slice(repoRoot.length).replace(/\\/g, '/').replace(/^\//, '')
}

const DATA_THEME_RE = /\[data-theme=['"]dark['"]\]/
const HARD_BASE_COLOR_RE =
  /(?:^|[;{\s])(?:color|background(?:-color)?|border(?:-color)?)\s*:\s*(?:#fff(?:fff)?\b|#000(?:000)?\b|\bwhite\b|\bblack\b)/i
const HEX_FALLBACK_RE = /var\(--[^,)]+,\s*#[0-9a-fA-F]{3,8}\)/
const HARD_OVERLAY_TOP_RE = /top:\s*52px|top:\s*48px/

describe('UI theme guard', () => {
  const cssFiles = CSS_ROOTS.flatMap((root) => walk(root, (name) => name.endsWith('.css')))

  it('keeps [data-theme=dark] only in theme SSOT', () => {
    const unexpected = []
    for (const file of cssFiles) {
      const path = rel(file)
      if (THEME_SSOT.has(path)) continue
      if (DATA_THEME_RE.test(readFileSync(file, 'utf8'))) unexpected.push(path)
    }
    expect(unexpected).toEqual([])
  })

  it('does not hard-code overlay clip as 48px / 52px outside the chrome helper', () => {
    const allowed = new Set([
      'packages/ui/src/theme/app-chrome.css',
      'packages/ui/src/theme/css-variables.css',
      'packages/ui/src/desktop/Modal/Modal.module.css'
    ])
    const unexpected = []
    for (const file of cssFiles) {
      const path = rel(file)
      if (allowed.has(path)) continue
      const src = readFileSync(file, 'utf8')
      if (HARD_OVERLAY_TOP_RE.test(src) && /position:\s*fixed/.test(src)) unexpected.push(path)
    }
    expect(unexpected).toEqual([])
  })

  it('does not use white/black/#fff/#000 as surface or text color', () => {
    const unexpected = []
    for (const file of cssFiles) {
      const path = rel(file)
      if (THEME_SSOT.has(path)) continue
      const src = readFileSync(file, 'utf8')
      if (HARD_BASE_COLOR_RE.test(src)) unexpected.push(path)
    }
    expect(unexpected).toEqual([])
  })

  it('does not put hex fallbacks inside var()', () => {
    const unexpected = []
    for (const file of cssFiles) {
      const path = rel(file)
      if (THEME_SSOT.has(path)) continue
      if (HEX_FALLBACK_RE.test(readFileSync(file, 'utf8'))) unexpected.push(path)
    }
    expect(unexpected).toEqual([])
  })

  it('does not hard-code font-size pixels outside the theme SSOT', () => {
    const fontPx = /font-size:\s*(?!0(?:px)?\b)\d+(?:\.\d+)?px/
    const unexpected = []
    for (const file of cssFiles) {
      const path = rel(file)
      if (THEME_SSOT.has(path)) continue
      if (fontPx.test(readFileSync(file, 'utf8'))) unexpected.push(path)
    }
    expect(unexpected).toEqual([])
  })

  it('does not hard-code common spacing, radius, or duration pixels outside the theme SSOT', () => {
    const spaceProps =
      /(?:padding(?:-(?:top|right|bottom|left|inline|block))?|margin(?:-(?:top|right|bottom|left|inline|block))?|gap|row-gap|column-gap|border(?:-top|-bottom|-left|-right)?-radius)\s*:\s*([^;{}]+);/gi
    const durationProps = /(?:transition(?:-duration)?|animation(?:-duration)?)\s*:\s*([^;{}]+);/gi
    const commonPx = /(?<!-)\b(?:2|3|4|5|6|7|8|9|10|11|12|13|14|16|18|20|22|24|36|40|64)px\b/
    const commonRadius = /(?<!-)\b(?:2|3|4|5|6|7|8|9|10|12|14|16|18|20|22|24|26|28|30|999|9999)px\b/
    const commonTime =
      /\b(?:80|100|120|140|150|160|180|200|220|250|280|300|340|350|400)ms\b|\b0\.(?:1|12|14|15|16|18|2|22|25|28|3|34|35|4)s\b/
    const stripVar = (value) => value.replace(/var\([^)]*\)/g, '')
    const unexpected = []
    for (const file of cssFiles) {
      const path = rel(file)
      if (THEME_SSOT.has(path)) continue
      const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      for (const match of src.matchAll(spaceProps)) {
        const decl = match[0]
        const value = stripVar(match[1])
        const isRadius = /radius/i.test(decl)
        if ((isRadius ? commonRadius : commonPx).test(value)) {
          unexpected.push(`${path} ${decl.trim()}`)
        }
      }
      for (const match of src.matchAll(durationProps)) {
        if (commonTime.test(stripVar(match[1]))) unexpected.push(`${path} ${match[0].trim()}`)
      }
    }
    expect(unexpected).toEqual([])
  })

  it('keeps expanded spacing, radius, and duration tokens in the theme SSOT', () => {
    const tokens = readFileSync(join(repoRoot, 'packages/ui/src/theme/css-variables.css'), 'utf8')
    expect(tokens).toContain('--spacing-md-tight:')
    expect(tokens).toContain('--spacing-sm-plus:')
    expect(tokens).toContain('--radius-control:')
    expect(tokens).toContain('--duration-swift:')
    expect(tokens).toContain('--duration-moderate:')
  })

  it('uses theme tokens for text selection instead of the system highlight', () => {
    const tokens = readFileSync(join(repoRoot, 'packages/ui/src/theme/css-variables.css'), 'utf8')
    const fields = readFileSync(join(repoRoot, 'packages/ui/src/theme/form-field.css'), 'utf8')
    expect(tokens).toContain('--text-selection-bg:')
    expect(tokens).toContain('--text-selection-fg:')
    expect(fields).toContain('::selection')
    expect(fields).toContain('var(--text-selection-bg)')
    expect(fields).toContain('var(--text-selection-fg)')
    expect(fields).toMatch(/:where\(\s*input,\s*textarea\s*\)::selection/)
    expect(fields).toMatch(
      /\.baishou-form-field\.baishou-form-field--embed[\s\S]*border-radius:\s*0/
    )
  })

  it('codifies three-tier surface hierarchy (mist-blue sidebar vs neutral-gray canvas vs pure-paper cards)', () => {
    const tokens = readFileSync(join(repoRoot, 'packages/ui/src/theme/css-variables.css'), 'utf8')
    const lightTs = readFileSync(join(repoRoot, 'packages/ui/src/theme/light.ts'), 'utf8')
    const darkTs = readFileSync(join(repoRoot, 'packages/ui/src/theme/dark.ts'), 'utf8')
    const chrome = readFileSync(
      join(repoRoot, 'packages/ui/src/desktop/shared/SettingsPageChrome.module.css'),
      'utf8'
    )
    const uiSidebar = readFileSync(
      join(repoRoot, 'packages/ui/src/desktop/Sidebar/Sidebar.module.css'),
      'utf8'
    )
    const appSidebar = readFileSync(
      join(repoRoot, 'apps/desktop/src/renderer/src/components/Sidebar/Sidebar.module.css'),
      'utf8'
    )
    const settingsCss = readFileSync(
      join(repoRoot, 'apps/desktop/src/renderer/src/features/settings/SettingsPage.css'),
      'utf8'
    )
    const settingsHubCss = readFileSync(
      join(repoRoot, 'apps/desktop/src/renderer/src/features/settings/SettingsHubPage.module.css'),
      'utf8'
    )
    const agentSidebarCss = readFileSync(
      join(
        repoRoot,
        'apps/desktop/src/renderer/src/features/agent/components/AgentSidebar.module.css'
      ),
      'utf8'
    )
    const agentSessionListCss = readFileSync(
      join(
        repoRoot,
        'apps/desktop/src/renderer/src/features/agent/components/AgentSessionList.module.css'
      ),
      'utf8'
    )
    const agentLayoutCss = readFileSync(
      join(repoRoot, 'apps/desktop/src/renderer/src/features/agent/AgentLayout.module.css'),
      'utf8'
    )
    const stack = readFileSync(
      join(repoRoot, 'packages/ui/src/desktop/shared/SettingsStack.module.css'),
      'utf8'
    )
    const modal = readFileSync(
      join(repoRoot, 'packages/ui/src/desktop/Modal/Modal.module.css'),
      'utf8'
    )
    const ruleDoc = readFileSync(join(repoRoot, 'docs/1-AI-Code/2-UI-Theme-Rule.md'), 'utf8')

    // Progressive 3-tier luminance hierarchy: recessed sidebar (--bg-canvas-mist) < bright stage (--bg-app) < elevated paper (--bg-surface-paper)
    const avgRgb = (hex: string) => {
      const r = Number.parseInt(hex.slice(1, 3), 16)
      const g = Number.parseInt(hex.slice(3, 5), 16)
      const b = Number.parseInt(hex.slice(5, 7), 16)
      return (r + g + b) / 3
    }
    const lightMist = tokens.match(/:root[\s\S]*?--bg-canvas-mist:\s*(#[0-9a-fA-F]{6});/)?.[1]
    const lightApp = tokens.match(/:root[\s\S]*?--bg-app:\s*(#[0-9a-fA-F]{6});/)?.[1]
    const lightPaper = tokens.match(/:root[\s\S]*?--bg-surface-paper:\s*(#[0-9a-fA-F]{6});/)?.[1]
    const darkMist = tokens.match(
      /\[data-theme='dark'\][\s\S]*?--bg-canvas-mist:\s*(#[0-9a-fA-F]{6});/
    )?.[1]
    const darkApp = tokens.match(/\[data-theme='dark'\][\s\S]*?--bg-app:\s*(#[0-9a-fA-F]{6});/)?.[1]
    const darkPaper = tokens.match(
      /\[data-theme='dark'\][\s\S]*?--bg-surface-paper:\s*(#[0-9a-fA-F]{6});/
    )?.[1]

    expect(lightMist?.toLowerCase()).toBe('#f4f4f6')
    expect(lightApp?.toLowerCase()).toBe('#fafafa')
    expect(lightPaper?.toLowerCase()).toBe('#ffffff')
    // Iron rule: main page canvas must NEVER be darker than the left sidebar (no left-bright / right-dark inversion)
    expect(avgRgb(lightApp!)).toBeGreaterThan(avgRgb(lightMist!))
    expect(avgRgb(lightPaper!)).toBeGreaterThan(avgRgb(lightApp!))
    // Strict low-chroma stone-paper guard: prevent glaring blue blocks (#eef4fc / #f2f5f9) at high lightness
    const mistR = Number.parseInt(lightMist!.slice(1, 3), 16)
    const mistG = Number.parseInt(lightMist!.slice(3, 5), 16)
    const mistB = Number.parseInt(lightMist!.slice(5, 7), 16)
    expect(mistB - mistR).toBeGreaterThanOrEqual(0)
    expect(mistB - mistR).toBeLessThanOrEqual(3)
    expect(Math.abs(mistG - mistR)).toBeLessThanOrEqual(1)

    expect(darkMist?.toLowerCase()).toBe('#111215')
    expect(darkApp?.toLowerCase()).toBe('#15171c')
    expect(darkPaper?.toLowerCase()).toBe('#1c1f26')
    const darkMistR = Number.parseInt(darkMist!.slice(1, 3), 16)
    const darkMistB = Number.parseInt(darkMist!.slice(5, 7), 16)
    expect(darkMistB - darkMistR).toBeLessThanOrEqual(4)
    expect(avgRgb(darkApp!)).toBeGreaterThan(avgRgb(darkMist!))
    expect(avgRgb(darkPaper!)).toBeGreaterThan(avgRgb(darkApp!))

    expect(tokens).toContain('--bg-sidebar-hover: rgba(24, 24, 27, 0.045);')
    expect(tokens).toContain('--bg-sidebar-hover: rgba(255, 255, 255, 0.065);')
    expect(tokens).toContain(
      '--bg-window-shell: color-mix(in srgb, var(--bg-canvas-mist) 66%, transparent);'
    )
    expect(tokens).toContain(
      '--bg-window-shell: color-mix(in srgb, var(--bg-canvas-mist) 72%, transparent);'
    )
    expect(tokens).toContain('--border-paper-hairline: rgba(15, 23, 42, 0.075);')
    expect(tokens).toContain('--border-paper-hairline: rgba(255, 255, 255, 0.08);')
    expect(tokens).toContain('--shadow-paper-card:')

    expect(lightTs).toContain("bgCanvasMist: '#F4F4F6'")
    expect(lightTs).toContain("bgApp: '#FAFAFA'")
    expect(darkTs).toContain("bgCanvasMist: '#111215'")
    expect(darkTs).toContain("bgApp: '#15171C'")
    expect(darkTs).toContain("bgSurfacePaper: '#1C1F26'")

    // All left navigation rails use --bg-canvas-mist + neutral --bg-sidebar-hover + seamless transparent footer + unified 240px width
    expect(tokens).toContain('--app-sidebar-width: 240px;')
    expect(appSidebar).toContain('--sidebar-bg: var(--bg-canvas-mist);')
    expect(appSidebar).toMatch(/\.sidebar\s*\{[^}]*width:\s*var\(--app-sidebar-width\);/s)
    expect(appSidebar).toContain('--sidebar-hover-bg: var(--bg-sidebar-hover);')
    expect(appSidebar).toContain('--sidebar-footer-bg: transparent;')
    expect(appSidebar).not.toContain('color-mix(in srgb, var(--color-primary) 9%')
    expect(appSidebar).not.toContain('color-mix(in srgb, var(--bg-surface-paper)')
    const userCardBlock = appSidebar.match(/\.userCard\s*\{[^}]*\}/s)?.[0] ?? ''
    expect(userCardBlock).toContain('background-color: transparent;')
    expect(userCardBlock).not.toContain('border-top:')
    expect(uiSidebar).toMatch(/\.sidebar\s*\{[^}]*background:\s*var\(--bg-canvas-mist\);/s)
    expect(uiSidebar).toMatch(/\.sidebar\s*\{[^}]*width:\s*var\(--app-sidebar-width\);/s)
    expect(uiSidebar).toContain('var(--bg-sidebar-hover)')
    expect(settingsCss).toMatch(
      /\.settings-sidebar\s*\{[^}]*background-color:\s*var\(--bg-canvas-mist\);/s
    )
    expect(settingsCss).toMatch(/\.settings-sidebar\s*\{[^}]*width:\s*var\(--app-sidebar-width\);/s)
    expect(settingsCss).toMatch(/\.settings-sidebar\s*\{[^}]*box-sizing:\s*border-box;/s)
    expect(settingsCss).toContain('var(--bg-sidebar-hover)')
    expect(agentSidebarCss).toMatch(
      /\.sidebar\s*\{[^}]*background-color:\s*var\(--bg-canvas-mist\);/s
    )
    expect(agentSessionListCss).toContain('var(--bg-canvas-mist)')
    expect(agentLayoutCss).toMatch(
      /\.collapsedRail\s*\{[^}]*background-color:\s*var\(--bg-canvas-mist\);/s
    )

    // Right / main page content canvases use bright neutral --bg-app instead of --bg-canvas-mist
    expect(chrome).toContain('var(--bg-app)')
    expect(chrome).not.toContain('var(--bg-canvas-mist)')
    expect(chrome).toContain('var(--bg-surface-paper)')
    expect(settingsCss).toMatch(/\.settings-content-area\s*\{[^}]*background:\s*var\(--bg-app\);/s)
    expect(settingsHubCss).toMatch(/\.hubPage\s*\{[^}]*background:\s*var\(--bg-app\);/s)

    expect(stack).toContain('var(--bg-surface-paper)')
    expect(stack).toContain('var(--shadow-paper-card)')
    expect(modal).toContain('var(--bg-surface-paper)')
    expect(modal).toContain('var(--border-paper-hairline)')

    expect(ruleDoc).toContain('三层表面分层规范')
    expect(ruleDoc).toContain('#f4f4f6')
    expect(ruleDoc).toContain('#fafafa')
    expect(ruleDoc).toContain('0 <= mistB - mistR <= 3')
    expect(ruleDoc).toContain('--bg-canvas-mist')
    expect(ruleDoc).toContain('--bg-surface-paper')
  })

  it('aligns all modal outer shells to --radius-modal / tokens.radius.modal (12px) and bans oversized >= 18px corners', () => {
    const cssVars = readFileSync(join(repoRoot, 'packages/ui/src/theme/css-variables.css'), 'utf8')
    const tsTokens = readFileSync(join(repoRoot, 'packages/ui/src/theme/tokens.ts'), 'utf8')
    const ruleDoc = readFileSync(join(repoRoot, 'docs/1-AI-Code/2-UI-Theme-Rule.md'), 'utf8')

    expect(cssVars).toContain('--radius-card: var(--radius-md);')
    expect(cssVars).toContain('--radius-modal: var(--radius-card);')
    expect(tsTokens).toMatch(/\bcard:\s*12\b/)
    expect(tsTokens).toMatch(/\bmodal:\s*12\b/)

    const modalCssSpecs: Array<[string, RegExp]> = [
      ['packages/ui/src/desktop/Modal/Modal.module.css', /\.modal\s*\{[^}]*\}/s],
      [
        'packages/ui/src/desktop/AvatarCropModal/AvatarCropModal.module.css',
        /\.modalContent\s*\{[^}]*\}/s
      ],
      [
        'packages/ui/src/desktop/ContextChainDialog/ContextChainDialog.module.css',
        /\.dialog\s*\{[^}]*\}/s
      ],
      [
        'packages/ui/src/desktop/ContextChainDialog/ContextChainDialog.module.css',
        /\.detailDialog\s*\{[^}]*\}/s
      ],
      [
        'packages/ui/src/desktop/AssistantEditPage/AssistantEditOverlays.module.css',
        /\.dialogBox\s*\{[^}]*\}/s
      ],
      [
        'packages/ui/src/desktop/AssistantPicker/AssistantPicker.module.css',
        /\.dialog\s*\{[^}]*\}/s
      ],
      ['packages/ui/src/desktop/ChatCostDialog/ChatCostDialog.module.css', /\.dialog\s*\{[^}]*\}/s],
      [
        'packages/ui/src/desktop/ModelSwitcherPopup/ModelSwitcherPopup.module.css',
        /\.dialog\s*\{[^}]*\}/s
      ],
      ['packages/ui/src/desktop/ModelSwitcher/ModelSwitcher.module.css', /\.dialog\s*\{[^}]*\}/s],
      [
        'packages/ui/src/desktop/RestoreBlockingOverlay/RestoreBlockingOverlay.module.css',
        /\.panel\s*\{[^}]*\}/s
      ],
      ['packages/ui/src/desktop/EmojiPicker/EmojiPicker.module.css', /\.container\s*\{[^}]*\}/s],
      ['packages/ui/src/desktop/RecallDialog/RecallDialog.module.css', /\.dialog\s*\{[^}]*\}/s],
      [
        'packages/ui/src/desktop/PromptShortcutSheet/ShortcutManagerDialog.module.css',
        /\.modal\s*\{[^}]*\}/s
      ],
      [
        'packages/ui/src/desktop/SessionManagementPage/SessionManagementPage.module.css',
        /\.dialogBox\s*\{[^}]*\}/s
      ],
      [
        'packages/ui/src/desktop/DatePicker/YearMonthPicker.module.css',
        /\.modalContent\s*\{[^}]*\}/s
      ],
      [
        'packages/ui/src/desktop/ActivityHeatmap/ActivityHeatmap.module.css',
        /\.yearModal\s*\{[^}]*\}/s
      ],
      [
        'packages/ui/src/desktop/McpSettingsCard/McpSettingsCard.module.css',
        /\.confirmBox\s*\{[^}]*\}/s
      ],
      [
        'packages/ui/src/desktop/AIModelServicesView/AIModelServicesModals.module.css',
        /\.addModalContent\s*\{[^}]*\}/s
      ],
      [
        'packages/ui/src/desktop/AIModelServicesView/AIModelServicesModals.module.css',
        /\.testModalContent\s*\{[^}]*\}/s
      ],
      [
        'packages/ui/src/desktop/GalleryPanel/GalleryYearPickerModal.css',
        /\.gallery-year-modal-content\s*\{[^}]*\}/s
      ],
      [
        'packages/ui/src/desktop/AssistantManagementPage/AssistantManagementDialog.module.css',
        /\.dialogBox\s*\{[^}]*\}/s
      ],
      [
        'apps/desktop/src/renderer/src/components/Sidebar/SidebarManageModal.module.css',
        /\.modal\s*\{[^}]*\}/s
      ],
      [
        'apps/desktop/src/renderer/src/features/agent/components/AgentSessionsModal.module.css',
        /\.modal\s*\{[^}]*\}/s
      ],
      [
        'apps/desktop/src/renderer/src/features/graph/GraphAwakenBirthdayField.module.css',
        /\.modal\s*\{[^}]*\}/s
      ],
      [
        'apps/desktop/src/renderer/src/features/graph/GraphMonthRangePicker.module.css',
        /\.modal\s*\{[^}]*\}/s
      ]
    ]

    for (const [relPath, selectorRe] of modalCssSpecs) {
      const src = readFileSync(join(repoRoot, relPath), 'utf8')
      const block = src.match(selectorRe)?.[0] ?? ''
      const radiusDecl = block.match(/border-radius:\s*([^;]+);/)?.[1]?.trim() ?? ''
      expect(radiusDecl, `${relPath} outer modal border-radius`).toMatch(
        /^var\(--radius-modal\)(?:\s*!important)?$/
      )
      expect(radiusDecl, `${relPath} must not use oversized modal radius`).not.toMatch(
        /--radius-(?:lg|lg-plus|xl|2xl)|\b(?:16|18|20|22|24|26|28|30|32)px\b/
      )
    }

    const deleteModalTsx = readFileSync(
      join(repoRoot, 'packages/ui/src/desktop/AssistantPickerSheet/AssistantPickerDeleteModal.tsx'),
      'utf8'
    )
    expect(deleteModalTsx).toContain("borderRadius: 'var(--radius-modal)'")

    const nativeModalFiles = [
      'packages/ui/src/native/Modal/Modal.tsx',
      'packages/ui/src/native/FloatingModal/FloatingModal.tsx',
      'packages/ui/src/native/ChatCostDialog/ChatCostDialog.tsx',
      'packages/ui/src/native/RestoreBlockingOverlay/RestoreBlockingOverlay.tsx',
      'packages/ui/src/native/ContextChainDialog/ContextChainDialog.tsx',
      'packages/ui/src/native/ContextChainDialog/ContextChainMessageDetail.tsx',
      'packages/ui/src/native/RecallDialog/recall-dialog.styles.ts',
      'packages/ui/src/native/ModelSwitcherPopup/ModelSwitcherPopup.tsx',
      'packages/ui/src/native/PromptShortcutSheet/PromptShortcutSheet.tsx',
      'packages/ui/src/native/ColorPicker/ColorPicker.tsx',
      'packages/ui/src/native/YearMonthPicker/year-month-picker.styles.ts',
      'packages/ui/src/native/MoodPicker/MoodPicker.tsx',
      'packages/ui/src/native/WeatherPicker/WeatherPicker.tsx',
      'packages/ui/src/native/Tooltip/Tooltip.tsx',
      'packages/ui/src/native/Select/Select.tsx',
      'packages/ui/src/native/MarkdownToolbar/MarkdownToolbarSettingsSheet.tsx'
    ]
    for (const relPath of nativeModalFiles) {
      const src = readFileSync(join(repoRoot, relPath), 'utf8')
      expect(src, `${relPath} uses radius.modal`).toMatch(/(?:tokens|sharedTokens)\.radius\.modal/)
    }

    expect(ruleDoc).toContain('--radius-modal')
    expect(ruleDoc).toContain('tokens.radius.modal')
  })
})
