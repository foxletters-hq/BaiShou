import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T): T => styles,
    hairlineWidth: 1,
    absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }
  }
}))

import { mobileControlTokens } from '../../../theme/tokens'
import { settingsSelectorStyles } from '../../SettingsSelector/settings-selector.styles'
import { ttsProviderSettingsStyles } from '../../TTSProviderSettings/tts-provider-settings.styles'

describe('native Select and TTS control height parity', () => {
  it('aligns Select trigger and settingsSelectorStyles to standard input height', () => {
    expect(settingsSelectorStyles.trigger.minHeight).toBe(mobileControlTokens.height)
    expect(settingsSelectorStyles.chevron.lineHeight).toBe(20)
    expect(settingsSelectorStyles.chevron.includeFontPadding).toBe(false)

    const selectSrc = readFileSync(resolve(__dirname, '../Select.tsx'), 'utf8')
    expect(selectSrc).not.toMatch(/minHeight:\s*32\b/)
    expect(selectSrc).toContain('minHeight: mobileControlTokens.height')
  })

  it('aligns all TTS inputs, selects, combobox, and action buttons to standard input height and stacks Model ID label above controls', () => {
    expect(ttsProviderSettingsStyles.input.height).toBe(mobileControlTokens.height)
    expect(ttsProviderSettingsStyles.input.minHeight).toBe(mobileControlTokens.height)
    expect(ttsProviderSettingsStyles.input.paddingVertical).toBe(0)
    expect(ttsProviderSettingsStyles.actionButton.height).toBe(mobileControlTokens.height)
    expect(ttsProviderSettingsStyles.fetchModelsBtn.height).toBe(mobileControlTokens.height)
    expect(ttsProviderSettingsStyles.refAudioPreviewBtn.height).toBe(mobileControlTokens.height)
    expect(ttsProviderSettingsStyles.compactSelectTrigger.minHeight).toBe(
      mobileControlTokens.height
    )
    expect(ttsProviderSettingsStyles.formatOptionCard.height).toBe(mobileControlTokens.height)

    const basicSrc = readFileSync(
      resolve(__dirname, '../../TTSProviderSettings/TtsBasicFields.tsx'),
      'utf8'
    )
    const comboboxSrc = readFileSync(
      resolve(__dirname, '../../TTSProviderSettings/TtsModelCombobox.tsx'),
      'utf8'
    )
    const gptSovitsSrc = readFileSync(
      resolve(__dirname, '../../TTSProviderSettings/TtsGptSovitsFields.tsx'),
      'utf8'
    )
    const mimoSrc = readFileSync(
      resolve(__dirname, '../../TTSProviderSettings/TtsMimoFields.tsx'),
      'utf8'
    )

    expect(comboboxSrc).not.toMatch(/minHeight:\s*32\b/)
    expect(comboboxSrc).not.toContain('TextInput')
    expect(comboboxSrc).toContain("from '../Modal'")
    expect(comboboxSrc).toContain("from '../Input/Input'")
    expect(comboboxSrc).toContain("from '../Button'")
    expect(comboboxSrc).toContain('comboboxStyles.optionCard')
    expect(comboboxSrc).toContain('comboboxStyles.customCard')
    expect(basicSrc).not.toContain('compactActionButton')
    expect(basicSrc).not.toContain('modelInlineRow')

    const modelLabelIdx = basicSrc.indexOf("t('tts.settings.model_id_label')")
    const modelRowIdx = basicSrc.indexOf('style={styles.modelRow}')
    const comboboxIdx = basicSrc.indexOf('<TtsModelCombobox')
    const fetchBtnIdx = basicSrc.indexOf('style={styles.fetchModelsBtn}')
    expect(modelLabelIdx).toBeGreaterThan(-1)
    expect(modelRowIdx).toBeGreaterThan(modelLabelIdx)
    expect(comboboxIdx).toBeGreaterThan(modelRowIdx)
    expect(fetchBtnIdx).toBeGreaterThan(comboboxIdx)

    expect(gptSovitsSrc).toContain('size="md"')
    expect(mimoSrc).toContain('size="md"')

    const navIconsSrc = readFileSync(
      resolve(__dirname, '../../icons/settings-nav-icons.tsx'),
      'utf8'
    )
    expect(navIconsSrc).toContain("'official-cloud': Cloud")
    expect(navIconsSrc).toContain("'ai-services': Server")
    expect(navIconsSrc).toContain('memory: Waypoints')
    expect(navIconsSrc).not.toContain('PawPrint')
  })
})
