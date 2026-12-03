import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { MemoryReadinessRowId } from '@baishou/shared'
import { getRagRuntimeSnapshot, subscribeRagRuntime } from '../settings/rag-runtime-cache'
import { MemoryOrganizePanelHost } from './MemoryOrganizePanelHost'
import { MemoryReadinessBar } from './MemoryReadinessBar'
import type { MemoryCenterTab } from './memory-center-tab.util'
import { consumeMemoryOrganizePanel, subscribeMemoryOrganizePanel } from './memory-graph-tab-focus'
import { useMemoryReadiness } from './useMemoryReadiness'
import styles from './MemoryCenterPage.module.css'

export function MemoryCenterOrganizeSlot(props: {
  activeTab: MemoryCenterTab
  onConfigureEmbedding: () => void
  onStartOrganize: () => void
}) {
  const readiness = useMemoryReadiness()
  const ragState = useSyncExternalStore(
    subscribeRagRuntime,
    () => getRagRuntimeSnapshot().activeRagState
  )
  const [organizeOpen, setOrganizeOpen] = useState(false)
  const prevErrorRef = useRef(ragState.error)

  useEffect(() => {
    if (ragState.error && ragState.error !== prevErrorRef.current) {
      setOrganizeOpen(true)
    }
    prevErrorRef.current = ragState.error
  }, [ragState.error])

  useEffect(() => {
    const applyOpen = () => {
      if (consumeMemoryOrganizePanel()) setOrganizeOpen(true)
    }
    applyOpen()
    return subscribeMemoryOrganizePanel(applyOpen)
  }, [])

  const vectorRow = readiness.rows.find((row) => row.id === 'vector')
  const hasActiveOrganize =
    Boolean(readiness.indexing) ||
    Boolean(readiness.graphExtracting && readiness.graphExtracting.total > 0) ||
    readiness.organizePipeline === 'embed' ||
    readiness.organizePipeline === 'graph'
  const hasPendingOrError =
    readiness.pendingEmbedCount > 0 || readiness.pendingGraphCount > 0 || Boolean(ragState.error)

  const topBarOmit = useMemo<MemoryReadinessRowId[]>(() => {
    const omit: MemoryReadinessRowId[] = ['embedding', 'extract', 'graph']
    if (
      vectorRow?.state === 'blocked' &&
      !hasActiveOrganize &&
      !hasPendingOrError &&
      (props.activeTab === 'vectors' || readiness.embeddingConfigured || readiness.loading)
    ) {
      omit.push('vector')
    }
    return omit
  }, [
    hasActiveOrganize,
    hasPendingOrError,
    props.activeTab,
    readiness.embeddingConfigured,
    readiness.loading,
    vectorRow?.state
  ])

  const hasVisibleChip = readiness.rows.some((row) => !topBarOmit.includes(row.id))

  return (
    <>
      {hasVisibleChip ? (
        <div className={styles.readinessSlot}>
          <MemoryReadinessBar
            wrap
            showLabel={false}
            omit={topBarOmit}
            rows={readiness.rows}
            onConfigureEmbedding={props.onConfigureEmbedding}
            onStartIndex={() => {
              setOrganizeOpen(true)
              props.onStartOrganize()
            }}
            onStartOrganize={() => {
              setOrganizeOpen(true)
              props.onStartOrganize()
            }}
            onOpenOrganize={() => setOrganizeOpen(true)}
            pendingEmbedParts={readiness.pendingEmbedParts}
            pendingGraphCount={readiness.pendingGraphCount}
            indexing={readiness.indexing}
            extracting={readiness.graphExtracting}
            organizePipeline={readiness.organizePipeline}
            hasError={Boolean(ragState.error)}
          />
        </div>
      ) : null}
      <MemoryOrganizePanelHost
        open={organizeOpen}
        onClose={() => setOrganizeOpen(false)}
        onContinue={() => {
          props.onStartOrganize()
        }}
      />
    </>
  )
}
