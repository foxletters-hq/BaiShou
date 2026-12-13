import { afterEach, describe, expect, it } from 'vitest'
import {
  loadHiddenNavItems,
  loadSidebarNavOrder,
  migrateSidebarNavIdsToMemory
} from '../sidebar-preferences'

afterEach(() => {
  localStorage.clear()
})

describe('migrateSidebarNavIdsToMemory', () => {
  it('keeps memory visible when the old graph item was visible', () => {
    const result = migrateSidebarNavIdsToMemory({
      order: ['diary', 'companion', 'summary', 'graph', 'incremental-sync'],
      hidden: []
    })
    expect(result.order).toContain('memory')
    expect(result.order).not.toContain('graph')
    expect(result.order).not.toContain('rag')
    expect(result.hidden).not.toContain('memory')
  })

  it('keeps memory visible when only the old rag item was visible', () => {
    const result = migrateSidebarNavIdsToMemory({
      order: ['diary', 'rag', 'summary'],
      hidden: ['graph']
    })
    expect(result.order).toContain('memory')
    expect(result.hidden).not.toContain('memory')
    expect(result.hidden).not.toContain('graph')
    expect(result.hidden).not.toContain('rag')
  })

  it('hides memory when both old graph and rag were hidden', () => {
    const result = migrateSidebarNavIdsToMemory({
      order: ['diary', 'graph', 'rag', 'summary'],
      hidden: ['graph', 'rag']
    })
    expect(result.order).toContain('memory')
    expect(result.hidden).toContain('memory')
  })
})

describe('sidebar memory nav migration', () => {
  it('upgrades a configured preference that still lists graph into a visible memory item', () => {
    localStorage.setItem('desktop_sidebar_visibility_configured', '1')
    localStorage.setItem('desktop_sidebar_mv', '4')
    localStorage.setItem(
      'desktop_sidebar_nav_order',
      JSON.stringify(['diary', 'companion', 'summary', 'graph', 'incremental-sync'])
    )
    localStorage.setItem('desktop_sidebar_hidden_items', JSON.stringify([]))

    const order = loadSidebarNavOrder()
    const hidden = loadHiddenNavItems()

    expect(order).toContain('memory')
    expect(order).not.toContain('graph')
    expect(hidden).not.toContain('memory')
    expect(hidden).toContain('official-cloud')
    expect(hidden).toContain('diary-editor')
    expect(localStorage.getItem('desktop_sidebar_mv')).toBe('7')
  })

  it('v6 migration appends official-cloud to hidden for existing v5 users even when loadHiddenNavItems runs first', () => {
    localStorage.setItem('desktop_sidebar_visibility_configured', '1')
    localStorage.setItem('desktop_sidebar_mv', '5')
    localStorage.setItem(
      'desktop_sidebar_nav_order',
      JSON.stringify([
        'diary',
        'companion',
        'summary',
        'memory',
        'official-cloud',
        'incremental-sync'
      ])
    )
    localStorage.setItem('desktop_sidebar_hidden_items', JSON.stringify(['mcp', 'git']))

    const hidden = loadHiddenNavItems()
    const order = loadSidebarNavOrder()

    expect(hidden).toContain('official-cloud')
    expect(hidden).toContain('diary-editor')
    expect(hidden).toContain('mcp')
    expect(hidden).toContain('git')
    expect(order).toContain('official-cloud')
    expect(order).toContain('diary-editor')
    expect(localStorage.getItem('desktop_sidebar_mv')).toBe('7')
  })

  it('preserves user-enabled official-cloud once already on migration v6 while hiding new diary-editor', () => {
    localStorage.setItem('desktop_sidebar_visibility_configured', '1')
    localStorage.setItem('desktop_sidebar_mv', '6')
    localStorage.setItem(
      'desktop_sidebar_nav_order',
      JSON.stringify([
        'diary',
        'companion',
        'summary',
        'memory',
        'incremental-sync',
        'official-cloud'
      ])
    )
    localStorage.setItem('desktop_sidebar_hidden_items', JSON.stringify(['mcp']))

    const hidden = loadHiddenNavItems()
    expect(hidden).not.toContain('official-cloud')
    expect(hidden).toContain('diary-editor')
    expect(localStorage.getItem('desktop_sidebar_mv')).toBe('7')
  })
})
