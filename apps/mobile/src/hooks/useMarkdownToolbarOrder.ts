import { useCallback, useEffect, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  DEFAULT_MARKDOWN_TOOLBAR_ORDER,
  normalizeMarkdownToolbarOrder,
  type MarkdownToolbarToolId
} from '@baishou/ui/native'

export const MARKDOWN_TOOLBAR_ORDER_STORAGE_KEY = 'diary_markdown_toolbar_order_v2'
export const LEGACY_MARKDOWN_TOOLBAR_ORDER_STORAGE_KEY = 'diary_markdown_toolbar_order_v1'

/** 旧版默认顺序（'image' 位于最末尾），用于识别未自定义排序的老用户并无感迁移至新默认顺序 */
export const LEGACY_DEFAULT_MARKDOWN_TOOLBAR_ORDER: readonly MarkdownToolbarToolId[] = [
  'timestamp',
  'hash',
  'undo',
  'redo',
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

function isSameToolOrder(
  a: readonly MarkdownToolbarToolId[],
  b: readonly MarkdownToolbarToolId[]
): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

/**
 * 归一化已持久化的工具栏顺序；若归一化结果严格等于旧版默认顺序（'image' 在末尾），
 * 说明用户未做过自定义排序，自动升级为新版默认顺序（'image' 紧随 'timestamp'）。
 */
export function resolvePersistedMarkdownToolbarOrder(
  saved: string[] | null | undefined
): MarkdownToolbarToolId[] {
  const normalized = normalizeMarkdownToolbarOrder(saved)
  if (isSameToolOrder(normalized, LEGACY_DEFAULT_MARKDOWN_TOOLBAR_ORDER)) {
    return [...DEFAULT_MARKDOWN_TOOLBAR_ORDER]
  }
  return normalized
}

export function useMarkdownToolbarOrder() {
  const [toolOrder, setToolOrder] = useState<MarkdownToolbarToolId[]>([
    ...DEFAULT_MARKDOWN_TOOLBAR_ORDER
  ])
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        let raw = await AsyncStorage.getItem(MARKDOWN_TOOLBAR_ORDER_STORAGE_KEY)
        if (!raw) {
          raw = await AsyncStorage.getItem(LEGACY_MARKDOWN_TOOLBAR_ORDER_STORAGE_KEY)
        }
        if (cancelled) return
        if (raw) {
          const parsed: unknown = JSON.parse(raw)
          const savedIds = Array.isArray(parsed)
            ? parsed.filter((item): item is string => typeof item === 'string')
            : undefined
          const resolved = resolvePersistedMarkdownToolbarOrder(savedIds)
          setToolOrder(resolved)
          await AsyncStorage.setItem(MARKDOWN_TOOLBAR_ORDER_STORAGE_KEY, JSON.stringify(resolved))
        }
      } catch {
        // 读取失败时使用默认顺序
      } finally {
        if (!cancelled) setReady(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const saveToolOrder = useCallback((next: MarkdownToolbarToolId[]) => {
    const normalized = normalizeMarkdownToolbarOrder(next)
    setToolOrder(normalized)
    void AsyncStorage.setItem(MARKDOWN_TOOLBAR_ORDER_STORAGE_KEY, JSON.stringify(normalized)).catch(
      () => {
        // 持久化失败时仍保留内存中的顺序
      }
    )
  }, [])

  return { toolOrder, saveToolOrder, ready }
}
