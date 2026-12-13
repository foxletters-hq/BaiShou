import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { allocateMobileAssistantId } from '../../assistant-edit-format.util'

const here = dirname(fileURLToPath(import.meta.url))
const hooksDir = join(here, '..')
const screenDir = join(hooksDir, '..')

describe('useAssistantEditForm 系统拿铁保护与贴纸共享 Hook 契约', () => {
  it('allocateMobileAssistantId 生成互不冲突的非纯时间戳主键', () => {
    const first = allocateMobileAssistantId()
    const second = allocateMobileAssistantId()
    expect(first.length).toBeGreaterThan(8)
    expect(first).not.toBe(second)
    expect(/^\d+$/.test(first)).toBe(false)
  })

  it('系统内置伙伴 latte 锁定为 companion 且禁止删除，并在表单中隐藏角色类型切换栏', () => {
    const formHookSrc = readFileSync(join(hooksDir, 'useAssistantEditForm.ts'), 'utf8')
    const formBodySrc = readFileSync(
      join(screenDir, 'components', 'AssistantEditFormBody.tsx'),
      'utf8'
    )
    const screenSrc = readFileSync(join(screenDir, 'AssistantEditScreen.tsx'), 'utf8')

    expect(formHookSrc).toContain('isSystemLatteAssistantId')
    expect(formHookSrc).not.toContain('Date.now().toString()')
    expect(formHookSrc).toContain('canDelete: !isNew && !isSystemLatte')
    expect(formHookSrc).toContain('if (isNew || isSystemLatte || !resolvedRouteId) return')
    expect(formHookSrc).toContain("assistantKind: isSystemLatte ? 'companion' : assistantKind")

    expect(formBodySrc).toContain('!isSystemLatte')
    expect(formBodySrc).toContain('<AssistantKindTabBar')
    expect(screenSrc).toContain('isSystemLatte={form.isSystemLatte}')
  })

  it('EmojiGroupDetailScreen 与伙伴编辑贴纸逻辑统一复用 useMobileStickerFileActions', () => {
    const emojiBindingsSrc = readFileSync(
      join(hooksDir, 'useAssistantEditEmojiBindings.ts'),
      'utf8'
    )
    const groupDetailScreenSrc = readFileSync(
      join(screenDir, '..', 'EmojiGroupDetailScreen.tsx'),
      'utf8'
    )

    expect(emojiBindingsSrc).toContain('useMobileStickerFileActions')
    expect(groupDetailScreenSrc).toContain('useMobileStickerFileActions')
    expect(groupDetailScreenSrc).not.toContain('MobileAttachmentManagerService')
  })
})
