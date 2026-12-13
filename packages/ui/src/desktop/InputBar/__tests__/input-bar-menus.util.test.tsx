import { describe, expect, it, vi } from 'vitest'
import { buildInputBarPlusMenuItems } from '../input-bar-menus.util'

describe('buildInputBarPlusMenuItems web search toggle label', () => {
  const dict: Record<string, string> = {
    'agent.chat.web_search_on': '联网搜索：开',
    'agent.chat.web_search_off': '联网搜索：关',
    'settings.web_search_mode_off': '关闭搜索',
    'settings.web_search_mode_tool': '外部工具搜索'
  }
  const t = (key: string, fallback?: string) => dict[key] ?? fallback ?? key

  it('uses unambiguous web_search_off label when searchMode is disabled', () => {
    const toggleSearchMode = vi.fn()
    const items = buildInputBarPlusMenuItems({
      t,
      handlePickFiles: vi.fn(),
      skillSubmenuItems: [],
      searchMode: false,
      toggleSearchMode
    })

    const searchItem = items.find((item) => item.onClick === toggleSearchMode)
    expect(searchItem).toBeDefined()
    expect(searchItem?.label).toBe('联网搜索：关')
    expect(searchItem?.label).not.toBe('关闭搜索')
    expect(searchItem?.keepOpen).toBe(true)
  })

  it('uses unambiguous web_search_on label when searchMode is enabled', () => {
    const toggleSearchMode = vi.fn()
    const items = buildInputBarPlusMenuItems({
      t,
      handlePickFiles: vi.fn(),
      skillSubmenuItems: [],
      searchMode: true,
      toggleSearchMode
    })

    const searchItem = items.find((item) => item.onClick === toggleSearchMode)
    expect(searchItem).toBeDefined()
    expect(searchItem?.label).toBe('联网搜索：开')
    expect(searchItem?.label).not.toBe('外部工具搜索')
    expect(searchItem?.keepOpen).toBe(true)
  })
})
