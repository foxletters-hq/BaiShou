import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

vi.mock('lucide-react-native', () => ({
  Cloud: () => null,
  Folder: () => null,
  Globe: () => null
}))

import { getTargetBadgeBg, getTargetColor } from '../../DataSyncScreen/data-sync-cloud.utils'

const here = dirname(fileURLToPath(import.meta.url))
const settingsScreenDir = join(here, '..')
const screensDir = join(settingsScreenDir, '..')
const repoRoot = join(screensDir, '..', '..', '..', '..')

describe('Round 4 mobile general settings & native UI (#13, #15, #17, #18)', () => {
  it('#13 MCP Settings prioritizes MCP (推荐) and supports dynamic Local vs LAN IP endpoint switching', () => {
    const mcpCardSrc = readFileSync(
      join(repoRoot, 'packages', 'ui', 'src', 'native', 'McpSettingsCard', 'McpSettingsCard.tsx'),
      'utf8'
    )
    const modeBarSrc = readFileSync(
      join(
        repoRoot,
        'packages',
        'ui',
        'src',
        'native',
        'McpSettingsCard',
        'McpConnectionModeBar.tsx'
      ),
      'utf8'
    )

    expect(mcpCardSrc).toContain('<McpConnectionModeBar')
    expect(mcpCardSrc).toContain('MCP（推荐）')
    const mcpBtnIdx = mcpCardSrc.indexOf('onCopyEndpoint(itemMcpUrl)')
    const sseBtnIdx = mcpCardSrc.indexOf('onCopySseEndpoint(itemSseUrl)')
    expect(sseBtnIdx).toBeGreaterThan(-1)
    expect(mcpBtnIdx).toBeGreaterThan(sseBtnIdx)
    expect(mcpCardSrc).not.toContain('bgSurfaceNormal')
    expect(mcpCardSrc).toContain(
      'activePort != null && activePort > 0 ? activePort : config.mcpPort'
    )
    expect(modeBarSrc).toContain("value: 'local'")
    expect(modeBarSrc).toContain("value: 'lan'")
  })

  it('#15 moves compressImagesOnInsert into dedicated DiaryEditorSettingsSection and removes it from sync sheets', () => {
    const hubSrc = readFileSync(join(settingsScreenDir, 'settingsHubItems.ts'), 'utf8')
    const diaryEditorSrc = readFileSync(
      join(settingsScreenDir, 'components', 'DiaryEditorSettingsSection.tsx'),
      'utf8'
    )
    const detailSrc = readFileSync(join(settingsScreenDir, 'SettingsDetailScreen.tsx'), 'utf8')
    const syncSheetSrc = readFileSync(join(screensDir, 'IncrementalSyncConfigSheet.tsx'), 'utf8')

    expect(hubSrc).toContain("id: 'diary-editor'")
    expect(diaryEditorSrc).toContain('setMobileCompressImagesOnInsert')
    expect(detailSrc).toContain("case 'diary-editor':")
    expect(syncSheetSrc).not.toContain('compressImagesOnInsert')
  })

  it('#17 uses distinct coordinated Blue / Green / Purple palette for the 3 backup stat cards', () => {
    expect(getTargetColor('local')).toBe('#3b82f6')
    expect(getTargetColor('')).toBe('#3b82f6')
    expect(getTargetBadgeBg('local')).toBe('rgba(59,130,246,0.12)')

    const statCardsSrc = readFileSync(
      join(screensDir, 'DataSyncScreen', 'components', 'DataSyncCloudStatCards.tsx'),
      'utf8'
    )
    expect(statCardsSrc).toContain('#10b981')
    expect(statCardsSrc).toContain('#a855f7')
  })

  it('#18 expands assistant memory compression sliders to 20k-1000k tokens and 1-20 turns with unified defaults and always-on auto-compression', () => {
    const memSrc = readFileSync(
      join(screensDir, 'AssistantEditScreen', 'components', 'AssistantEditMemorySection.tsx'),
      'utf8'
    )
    expect(memSrc).toContain('DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS')
    expect(memSrc).toContain('DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD')
    expect(memSrc).toContain('Math.max(ASSISTANT_COMPRESS_THRESHOLD_MAX, compressTokenThreshold)')
    expect(memSrc).toContain('Math.max(ASSISTANT_COMPRESS_KEEP_TURNS_MAX, compressKeepTurns)')
    expect(memSrc).not.toContain('isUnlimitedContext')
    expect(memSrc).not.toContain('isCompressDisabled')
    expect(memSrc).not.toContain('<Switch')
  })
})
