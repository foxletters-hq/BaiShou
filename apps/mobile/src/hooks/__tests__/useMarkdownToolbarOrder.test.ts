import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { storageMap, mockAsyncStorage, hookState, pendingEffects, cleanups } = vi.hoisted(() => {
  const store = new Map<string, string>()
  const asyncStorage = {
    getItem: vi.fn(async (key: string) => store.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      store.set(key, value)
    })
  }
  return {
    storageMap: store,
    mockAsyncStorage: asyncStorage,
    hookState: { slots: [] as unknown[], cursor: 0 },
    pendingEffects: [] as Array<() => void | (() => void)>,
    cleanups: [] as Array<() => void>
  }
})

vi.mock('react', () => ({
  useState: <T>(initial: T | (() => T)) => {
    const idx = hookState.cursor++
    if (!(idx in hookState.slots)) {
      hookState.slots[idx] = typeof initial === 'function' ? (initial as () => T)() : initial
    }
    const setState = (next: T | ((prev: T) => T)) => {
      const prev = hookState.slots[idx] as T
      hookState.slots[idx] = typeof next === 'function' ? (next as (p: T) => T)(prev) : next
    }
    return [hookState.slots[idx] as T, setState] as const
  },
  useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  useEffect: (fn: () => void | (() => void)) => {
    pendingEffects.push(fn)
  }
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: mockAsyncStorage
}))

vi.mock('@baishou/ui/native', async () => {
  const actual = await vi.importActual<
    typeof import('../../../../../packages/ui/src/native/MarkdownToolbar/markdown-toolbar.types')
  >('../../../../../packages/ui/src/native/MarkdownToolbar/markdown-toolbar.types')
  return {
    DEFAULT_MARKDOWN_TOOLBAR_ORDER: actual.DEFAULT_MARKDOWN_TOOLBAR_ORDER,
    normalizeMarkdownToolbarOrder: actual.normalizeMarkdownToolbarOrder
  }
})

import { DEFAULT_MARKDOWN_TOOLBAR_ORDER, type MarkdownToolbarToolId } from '@baishou/ui/native'
import {
  LEGACY_DEFAULT_MARKDOWN_TOOLBAR_ORDER,
  LEGACY_MARKDOWN_TOOLBAR_ORDER_STORAGE_KEY,
  MARKDOWN_TOOLBAR_ORDER_STORAGE_KEY,
  resolvePersistedMarkdownToolbarOrder,
  useMarkdownToolbarOrder
} from '../useMarkdownToolbarOrder'

function resetHarness() {
  for (const fn of cleanups.splice(0)) fn()
  pendingEffects.splice(0)
  hookState.slots = []
  hookState.cursor = 0
}

function RunToolbarOrderHook() {
  hookState.cursor = 0
  return useMarkdownToolbarOrder()
}

async function flushEffects() {
  const effects = pendingEffects.splice(0)
  for (const effect of effects) {
    const cleanup = effect()
    if (typeof cleanup === 'function') cleanups.push(cleanup)
  }
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe('useMarkdownToolbarOrder', () => {
  beforeEach(() => {
    storageMap.clear()
    mockAsyncStorage.getItem.mockClear()
    mockAsyncStorage.setItem.mockClear()
    resetHarness()
  })

  afterEach(() => {
    resetHarness()
  })

  it('uses the new default order with image at index 1 right after timestamp', () => {
    expect(DEFAULT_MARKDOWN_TOOLBAR_ORDER[0]).toBe('timestamp')
    expect(DEFAULT_MARKDOWN_TOOLBAR_ORDER[1]).toBe('image')
    expect(DEFAULT_MARKDOWN_TOOLBAR_ORDER[2]).toBe('hash')
    expect(resolvePersistedMarkdownToolbarOrder(null)).toEqual(DEFAULT_MARKDOWN_TOOLBAR_ORDER)
    expect(resolvePersistedMarkdownToolbarOrder([])).toEqual(DEFAULT_MARKDOWN_TOOLBAR_ORDER)
  })

  it('auto-upgrades legacy default order (image at the end) to the new default order', () => {
    expect(LEGACY_DEFAULT_MARKDOWN_TOOLBAR_ORDER.at(-1)).toBe('image')
    expect(
      resolvePersistedMarkdownToolbarOrder([...LEGACY_DEFAULT_MARKDOWN_TOOLBAR_ORDER])
    ).toEqual(DEFAULT_MARKDOWN_TOOLBAR_ORDER)

    // Legacy v1 payload containing ignored divider/readAloud entries that normalizes to legacy default
    const v1WithLegacyIgnored = [
      'timestamp',
      'divider_1',
      'hash',
      'readAloud',
      ...LEGACY_DEFAULT_MARKDOWN_TOOLBAR_ORDER.slice(2)
    ]
    expect(resolvePersistedMarkdownToolbarOrder(v1WithLegacyIgnored)).toEqual(
      DEFAULT_MARKDOWN_TOOLBAR_ORDER
    )
  })

  it('does not overwrite user-customized tool orders', () => {
    const customOrder: MarkdownToolbarToolId[] = [
      'bold',
      'italic',
      'timestamp',
      'hash',
      'undo',
      'redo',
      'h1',
      'h2',
      'h3',
      'h5',
      'h6',
      'strikethrough',
      'code',
      'link',
      'list',
      'orderedList',
      'todoList',
      'quote',
      'codeBlock',
      'table',
      'hr',
      'image'
    ]
    expect(resolvePersistedMarkdownToolbarOrder(customOrder)).toEqual(customOrder)
  })

  it('migrates persisted legacy default in AsyncStorage v2 to new default and writes back', async () => {
    storageMap.set(
      MARKDOWN_TOOLBAR_ORDER_STORAGE_KEY,
      JSON.stringify(LEGACY_DEFAULT_MARKDOWN_TOOLBAR_ORDER)
    )

    RunToolbarOrderHook()
    await flushEffects()
    const result = RunToolbarOrderHook()

    expect(result.ready).toBe(true)
    expect(result.toolOrder).toEqual(DEFAULT_MARKDOWN_TOOLBAR_ORDER)
    expect(mockAsyncStorage.setItem).toHaveBeenCalledWith(
      MARKDOWN_TOOLBAR_ORDER_STORAGE_KEY,
      JSON.stringify(DEFAULT_MARKDOWN_TOOLBAR_ORDER)
    )
  })

  it('migrates persisted legacy default from AsyncStorage v1 fallback to v2 with new default', async () => {
    storageMap.set(
      LEGACY_MARKDOWN_TOOLBAR_ORDER_STORAGE_KEY,
      JSON.stringify(LEGACY_DEFAULT_MARKDOWN_TOOLBAR_ORDER)
    )

    RunToolbarOrderHook()
    await flushEffects()
    const result = RunToolbarOrderHook()

    expect(result.ready).toBe(true)
    expect(result.toolOrder).toEqual(DEFAULT_MARKDOWN_TOOLBAR_ORDER)
    expect(storageMap.get(MARKDOWN_TOOLBAR_ORDER_STORAGE_KEY)).toBe(
      JSON.stringify(DEFAULT_MARKDOWN_TOOLBAR_ORDER)
    )
  })

  it('preserves persisted custom order in AsyncStorage without moving image and supports saveToolOrder', async () => {
    const customOrder: MarkdownToolbarToolId[] = [
      'undo',
      'redo',
      'timestamp',
      'hash',
      'h1',
      'h2',
      'h3',
      'h5',
      'h6',
      'bold',
      'italic',
      'strikethrough',
      'code',
      'link',
      'list',
      'orderedList',
      'todoList',
      'quote',
      'codeBlock',
      'table',
      'hr',
      'image'
    ]
    storageMap.set(MARKDOWN_TOOLBAR_ORDER_STORAGE_KEY, JSON.stringify(customOrder))

    RunToolbarOrderHook()
    await flushEffects()
    const loaded = RunToolbarOrderHook()

    expect(loaded.ready).toBe(true)
    expect(loaded.toolOrder).toEqual(customOrder)

    const updatedOrder: MarkdownToolbarToolId[] = [
      'image',
      ...customOrder.filter((id) => id !== 'image')
    ]
    loaded.saveToolOrder(updatedOrder)
    const afterSave = RunToolbarOrderHook()
    expect(afterSave.toolOrder).toEqual(updatedOrder)
    expect(storageMap.get(MARKDOWN_TOOLBAR_ORDER_STORAGE_KEY)).toBe(JSON.stringify(updatedOrder))
  })
})
