import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { graphExtractOverallProgress } from '@baishou/shared'
import {
  mobileGraphExtractQueue,
  type GraphExtractQueueSnapshot
} from '@/src/services/mobile-graph-extract-queue.service'
import {
  getCachedMobileRagState,
  subscribeMobileRagRuntime
} from '@/src/services/mobile-rag-runtime-cache'

export interface GraphLiveOrganizingState {
  isOrganizing: boolean
  extractActive: boolean
  ragOrganizing: boolean
  stageText: string
}

/**
 * 订阅移动端记忆整理（向量补齐 batchEmbed + 图谱后台抽取队列）实时状态，
 * 用于在关系图谱尚无节点时提供动态整理反馈并阻断重复点击。
 */
export function useGraphLiveOrganizing(): GraphLiveOrganizingState {
  const { t } = useTranslation()
  const [ragState, setRagState] = useState(() => getCachedMobileRagState())
  const [extractState, setExtractState] = useState<GraphExtractQueueSnapshot>(() =>
    mobileGraphExtractQueue.getQueueState()
  )

  useEffect(() => {
    setRagState(getCachedMobileRagState())
    return subscribeMobileRagRuntime(() => {
      setRagState(getCachedMobileRagState())
    })
  }, [])

  useEffect(() => {
    return mobileGraphExtractQueue.subscribe((snapshot) => {
      setExtractState(snapshot)
    })
  }, [])

  return useMemo(() => {
    const extractActive =
      extractState.pendingCount > 0 ||
      extractState.runningCount > 0 ||
      (extractState.aligningCount ?? 0) > 0
    const ragOrganizing = Boolean(ragState.isRunning && ragState.type === 'batchEmbed')
    const isOrganizing = ragOrganizing || extractActive

    let stageText = ''
    if (extractActive) {
      const total = Math.max(extractState.items.length, 1)
      const current = Math.min(
        extractState.completedCount + extractState.runningCount + (extractState.aligningCount ?? 0),
        total
      )
      const percent =
        extractState.overallProgress ?? graphExtractOverallProgress(extractState.items)
      stageText = t(
        'graph.extract_queue_progress',
        '后台整理中 {{current}}/{{total}} · {{percent}}%（可离开本页）',
        { current, total, percent }
      )
    } else if (ragOrganizing) {
      if (ragState.total > 0) {
        stageText = t(
          'graph.empty_organizing_embed_stage',
          '正在补齐日记向量（{{current}}/{{total}}）',
          {
            current: Math.min(ragState.progress, ragState.total),
            total: ragState.total
          }
        )
      } else {
        stageText = ragState.statusText || t('memory.readiness_organizing', '正在整理记忆…')
      }
    }

    return {
      isOrganizing,
      extractActive,
      ragOrganizing,
      stageText
    }
  }, [extractState, ragState, t])
}
