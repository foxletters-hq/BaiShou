import { beforeEach, describe, expect, it, vi } from 'vitest'

const hookSlots: unknown[] = []
let slotCursor = 0

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useRef: (initial: unknown) => {
      const idx = slotCursor++
      if (!(idx in hookSlots)) {
        hookSlots[idx] = { current: initial }
      }
      return hookSlots[idx]
    },
    useState: (initial: unknown) => {
      const idx = slotCursor++
      if (!(idx in hookSlots)) {
        hookSlots[idx] = typeof initial === 'function' ? (initial as () => unknown)() : initial
      }
      const setState = (next: unknown) => {
        hookSlots[idx] =
          typeof next === 'function' ? (next as (prev: unknown) => unknown)(hookSlots[idx]) : next
      }
      return [hookSlots[idx], setState]
    },
    useMemo: <T>(factory: () => T) => factory()
  }
})

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key
  })
}))

vi.mock('@baishou/ui/native', () => ({
  Input: 'MockInput'
}))

import { OfficialCloudMobileEmailField } from '../OfficialCloudMobileEmailField'

interface ReactEl {
  type: unknown
  props: Record<string, unknown>
}

function isReactEl(node: unknown): node is ReactEl {
  return typeof node === 'object' && node !== null && 'type' in node && 'props' in node
}

function findElements(root: unknown, predicate: (el: ReactEl) => boolean): ReactEl[] {
  const out: ReactEl[] = []
  const walk = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child)
      return
    }
    if (!isReactEl(node)) return
    if (predicate(node)) out.push(node)
    walk(node.props.children)
  }
  walk(root)
  return out
}

function collectText(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(collectText).join('')
  if (isReactEl(node)) return collectText(node.props.children)
  return ''
}

const mockColors = {
  bgSurface: '#FFFFFF',
  borderControl: '#E2E8F0',
  borderSubtle: '#F1F5F9',
  textSecondary: '#475569',
  primary: '#5BA8F5'
} as Parameters<typeof OfficialCloudMobileEmailField>[0]['colors']

describe('OfficialCloudMobileEmailField', () => {
  beforeEach(() => {
    hookSlots.length = 0
    slotCursor = 0
  })

  function mountHarness(initialValue = '') {
    let currentValue = initialValue
    const onChangeText = vi.fn((next: string) => {
      currentValue = next
    })

    const render = () => {
      slotCursor = 0
      return OfficialCloudMobileEmailField({
        value: currentValue,
        onChangeText,
        placeholder: '邮箱地址',
        colors: mockColors
      })
    }

    const getInput = (tree: unknown) => {
      const inputs = findElements(tree, (el) => el.type === 'MockInput')
      expect(inputs).toHaveLength(1)
      return inputs[0]!
    }

    const getOptions = (tree: unknown) => findElements(tree, (el) => el.type === 'TouchableOpacity')

    return {
      getValue: () => currentValue,
      onChangeText,
      render,
      getInput,
      getOptions
    }
  }

  it('shows all suffix candidates immediately on typing @ even without a prior onFocus event', () => {
    const h = mountHarness('')
    let tree = h.render()
    expect(h.getOptions(tree)).toHaveLength(0)

    // Simulate Android IME / autofill focus desync where onChangeText fires while focused was false
    ;(h.getInput(tree).props.onChangeText as (next: string) => void)('alice@')
    tree = h.render()

    const options = h.getOptions(tree)
    expect(options.map((opt) => collectText(opt))).toEqual([
      'alice@qq.com',
      'alice@gmail.com',
      'alice@163.com',
      'alice@126.com',
      'alice@outlook.com',
      'alice@icloud.com',
      'alice@foxmail.com',
      'alice@yeah.net'
    ])
  })

  it('shows ASCII candidates for Chinese IME full-width ＠ and IME-inserted spaces around @', () => {
    const h = mountHarness('')
    let tree = h.render()

    ;(h.getInput(tree).props.onChangeText as (next: string) => void)('alice＠')
    tree = h.render()
    expect(h.getOptions(tree).map((opt) => collectText(opt))).toContain('alice@qq.com')
    expect(h.getOptions(tree).map((opt) => collectText(opt))).toContain('alice@gmail.com')
    ;(h.getInput(tree).props.onChangeText as (next: string) => void)('alice @')
    tree = h.render()
    expect(h.getOptions(tree)).toHaveLength(8)
    ;(h.getInput(tree).props.onChangeText as (next: string) => void)('alice＠qq。')
    tree = h.render()
    expect(h.getOptions(tree).map((opt) => collectText(opt))).toEqual(['alice@qq.com'])
  })

  it('preserves selection when onBlur fires between onPressIn and onPress, and closes if press is canceled', async () => {
    const h = mountHarness('')
    let tree = h.render()
    ;(h.getInput(tree).props.onFocus as () => void)()
    ;(h.getInput(tree).props.onChangeText as (next: string) => void)('alice@')
    tree = h.render()

    const gmailOption = h.getOptions(tree).find((opt) => collectText(opt) === 'alice@gmail.com')
    expect(gmailOption).toBeTruthy()

    // Touch down -> native blur races before press -> dropdown must stay open until onPress commits
    ;(gmailOption!.props.onPressIn as () => void)()
    ;(h.getInput(tree).props.onBlur as () => void)()
    tree = h.render()
    expect(h.getOptions(tree)).toHaveLength(8)
    ;(gmailOption!.props.onPressOut as () => void)()
    ;(gmailOption!.props.onPress as () => void)()
    tree = h.render()
    expect(h.getValue()).toBe('alice@gmail.com')
    expect(h.getOptions(tree)).toHaveLength(0)

    // Re-open by typing @ again, then start pressing a candidate, blur, and drag away (cancel without onPress)
    ;(h.getInput(tree).props.onChangeText as (next: string) => void)('alice@')
    tree = h.render()
    const qqOption = h.getOptions(tree)[0]!
    ;(qqOption.props.onPressIn as () => void)()
    ;(h.getInput(tree).props.onBlur as () => void)()
    ;(qqOption.props.onPressOut as () => void)()
    await Promise.resolve()
    tree = h.render()
    expect(h.getOptions(tree)).toHaveLength(0)
  })

  it('keeps domain suffix non-shrinking inside a flex row so long email prefixes never clip @domain', () => {
    const h = mountHarness('')
    let tree = h.render()
    ;(h.getInput(tree).props.onChangeText as (next: string) => void)('very_long_account_name_2026@')
    tree = h.render()

    const firstOption = h.getOptions(tree)[0]!
    const texts = findElements(firstOption, (el) => el.type === 'Text')
    expect(texts).toHaveLength(2)
    expect(collectText(texts[0])).toBe('very_long_account_name_2026')
    expect(collectText(texts[1])).toBe('@qq.com')

    const localStyle = Array.isArray(texts[0]!.props.style)
      ? Object.assign({}, ...(texts[0]!.props.style as object[]))
      : texts[0]!.props.style
    const domainStyle = Array.isArray(texts[1]!.props.style)
      ? Object.assign({}, ...(texts[1]!.props.style as object[]))
      : texts[1]!.props.style
    expect((localStyle as Record<string, unknown>).flexShrink).toBe(1)
    expect((domainStyle as Record<string, unknown>).flexShrink).toBe(0)
  })
})
