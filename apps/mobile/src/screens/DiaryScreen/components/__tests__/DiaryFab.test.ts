import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const diaryFabSrc = readFileSync(join(here, '..', 'DiaryFab.tsx'), 'utf8')
const diaryScreenSrc = readFileSync(join(here, '..', '..', 'DiaryScreen.tsx'), 'utf8')
const mobileSettingsSectionSrc = readFileSync(
  join(here, '..', '..', '..', 'SettingsScreen', 'components', 'DiaryEditorSettingsSection.tsx'),
  'utf8'
)

describe('Mobile DiaryFab single elevated + button & direct focus fragment flow', () => {
  it('renders only a single elevated 58x58 Pressable + button using semantic theme tokens', () => {
    expect(diaryFabSrc).toContain('Pressable')
    expect(diaryFabSrc).toContain('FAB_SIZE = 58')
    expect(diaryFabSrc).toContain('FAB_PRESSED_SCALE = 0.93')
    expect(diaryFabSrc).toContain('elevation: 6')
    expect(diaryFabSrc).toContain('shadowColor: colors.primary')
    expect(diaryFabSrc).toContain('strokeWidth={2.4}')
    expect(diaryFabSrc).toContain('colors.bgGlassSurface')
    expect(diaryFabSrc).toContain('colors.borderStrong')

    // Must not regress to dual FAB or flat Android elevation: 0 or hardcoded hex/rgba
    expect(diaryFabSrc).not.toContain('fabSmall')
    expect(diaryFabSrc).not.toContain('onEditToday')
    expect(diaryFabSrc).not.toContain('CalendarCheck')
    expect(diaryFabSrc).not.toContain('Edit3')
    expect(diaryFabSrc).not.toContain('elevation: 0')
    expect(diaryFabSrc).not.toMatch(/#[0-9a-fA-F]{3,8}|rgba?\(/i)
  })

  it('launches blank focus fragment directly on + press in DiaryScreen without redundant mobile toggle', () => {
    expect(diaryScreenSrc).toContain(
      "openDiaryEditor({ new: '1', focus: '1', date: formatDiaryDateStr() })"
    )
    expect(diaryScreenSrc).not.toContain('handleEditToday')
    expect(diaryScreenSrc).not.toContain('onEditToday')

    expect(mobileSettingsSectionSrc).not.toContain('diary_editor_focus_fragment_title')
    expect(mobileSettingsSectionSrc).not.toContain('newDiaryFocusFragment')
  })
})
