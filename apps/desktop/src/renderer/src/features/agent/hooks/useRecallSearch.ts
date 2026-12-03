import { useState, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { formatRecallDiaryDate, formatRecallTimestamp } from '@baishou/shared'
import type { RecallItem } from '@baishou/ui'

export interface UseRecallSearchResult {
  recallItems: RecallItem[]
  isSearchingRecall: boolean
  handleRecallSearch: (
    query: string,
    tab: 'diary' | 'memory',
    mode?: 'semantic' | 'text'
  ) => Promise<void>
  recallSearchMode: 'semantic' | 'text'
  toggleRecallSearchMode: () => void
}

export function useRecallSearch(): UseRecallSearchResult {
  const { t } = useTranslation()
  const [recallItems, setRecallItems] = useState<RecallItem[]>([])
  const [isSearchingRecall, setIsSearchingRecall] = useState(false)
  const [recallSearchMode, setRecallSearchMode] = useState<'semantic' | 'text'>('semantic')

  const toggleRecallSearchMode = useCallback(() => {
    setRecallSearchMode((prev) => (prev === 'semantic' ? 'text' : 'semantic'))
  }, [])

  const handleRecallSearch = useCallback(
    async (query: string, tab: 'diary' | 'memory', mode?: 'semantic' | 'text') => {
      setIsSearchingRecall(true)
      try {
        if (tab === 'diary') {
          const dbEntries = await (
            window as unknown as {
              api?: { diary?: { search: (q: string) => Promise<Array<Record<string, unknown>>> } }
            }
          ).api?.diary?.search(query)
          if (dbEntries) {
            setRecallItems(
              dbEntries.map((d) => {
                const formattedDate = formatRecallDiaryDate(
                  (d.date ?? d.updatedAt) as Date | string | number | undefined
                )
                const rawPreview =
                  typeof d.preview === 'string' && d.preview.trim()
                    ? d.preview
                    : typeof d.snippet === 'string' && d.snippet.trim()
                      ? d.snippet
                      : typeof d.content === 'string'
                        ? d.content.substring(0, 120)
                        : ''
                const rawTitle = typeof d.title === 'string' && d.title.trim() ? d.title : ''
                return {
                  id: String(d.id),
                  type: 'diary' as const,
                  title: rawTitle || formattedDate || t('common.untitled', '无标题'),
                  snippet: rawPreview,
                  date: formattedDate
                }
              })
            )
          } else {
            setRecallItems([])
          }
        } else {
          const searchMode = mode || recallSearchMode
          const trimmed = query.trim()
          if (!trimmed) {
            setRecallItems([])
            return
          }
          const dbEntries = await (window as any).api?.rag?.queryEntries({
            keyword: trimmed,
            limit: 50, // 语义检索召回更多以备分页，50条
            mode: searchMode
          })
          if (dbEntries) {
            setRecallItems(
              dbEntries.map((r: any) => ({
                id: r.embeddingId,
                type: 'memory',
                title: `[${r.modelId || t('common.system', '系统')}]`,
                snippet: r.text,
                date: formatRecallTimestamp(r.createdAt),
                similarity: r.similarity
              }))
            )
          } else {
            setRecallItems([])
          }
        }
      } catch (err) {
        console.error('[useRecallSearch] Search fail:', err)
        setRecallItems([])
      } finally {
        setIsSearchingRecall(false)
      }
    },
    [t, recallSearchMode]
  )

  return useMemo(
    () => ({
      recallItems,
      isSearchingRecall,
      handleRecallSearch,
      recallSearchMode,
      toggleRecallSearchMode
    }),
    [recallItems, isSearchingRecall, handleRecallSearch, recallSearchMode, toggleRecallSearchMode]
  )
}
