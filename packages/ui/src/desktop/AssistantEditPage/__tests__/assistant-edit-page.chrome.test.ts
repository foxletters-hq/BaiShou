import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const moduleDir = join(here, '..')

function read(rel: string): string {
  return readFileSync(join(here, rel), 'utf8')
}

describe('AssistantEditPage chrome', () => {
  it('renders settings card expanded by default without a "更多设置" toggle button', () => {
    const pageTsx = read('../AssistantEditPage.tsx')
    expect(pageTsx).not.toContain('moreOpen')
    expect(pageTsx).not.toContain('more_settings_label')
    expect(pageTsx).toContain("t('agent.assistant.voice_section_title', '伙伴的性格设定')")
    expect(pageTsx).toContain('<section className={stack.cardSection}>')
  })

  it('uses a bounded selector button for model binding and emoji group trigger', () => {
    const bindingTsx = read('../AssistantEditModelBinding.tsx')
    const css = read('../AssistantEditPage.module.css')

    expect(bindingTsx).toContain('styles.modelBindingRow')
    expect(bindingTsx).toContain('styles.modelSelectBtn')
    expect(bindingTsx).toContain('<button')
    expect(bindingTsx).not.toContain('styles.modelCard')

    const modelBtnBlock = css.match(/\.modelSelectBtn\s*\{[^}]*\}/)?.[0] ?? ''
    expect(modelBtnBlock).toContain('border: 1px solid var(--border-control)')
    expect(modelBtnBlock).toContain('background: var(--bg-surface)')

    const emojiTriggerBlock = css.match(/\.emojiGroupPickerTrigger\s*\{[^}]*\}/)?.[0] ?? ''
    expect(emojiTriggerBlock).toContain('border: 1px solid var(--border-control)')
    expect(emojiTriggerBlock).toContain('background: var(--bg-surface)')
  })

  it('always renders auto-compression sliders without fixed context-turn truncation or disable switch', () => {
    const pageTsx = read('../AssistantEditPage.tsx')
    const compressionTsx = read('../AssistantEditCompressionSection.tsx')

    expect(pageTsx).not.toContain('AssistantEditContextSection')
    expect(pageTsx).not.toContain('isUnlimitedContext')
    expect(pageTsx).not.toContain('isCompressDisabled')
    expect(compressionTsx).not.toContain('<Switch')
    expect(compressionTsx).not.toContain('isCompressDisabled')
    expect(compressionTsx).toContain('ASSISTANT_COMPRESS_THRESHOLD_MIN')
    expect(compressionTsx).toContain('ASSISTANT_COMPRESS_THRESHOLD_MAX')
  })

  it('keeps every file in AssistantEditPage strictly under 500 lines', () => {
    const oversized = readdirSync(moduleDir)
      .filter((name: string) => statSync(join(moduleDir, name)).isFile())
      .filter(
        (name: string) => readFileSync(join(moduleDir, name), 'utf8').split(/\r?\n/).length >= 500
      )
    expect(oversized).toEqual([])
  })
})
