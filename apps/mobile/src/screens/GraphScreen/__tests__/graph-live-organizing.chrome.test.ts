import { describe, expect, it } from 'vitest'
import {
  canvasPaneSrc,
  emptyGuideSrc,
  extractSrc,
  readSrc
} from './graph-screen-chrome.test-helpers'

describe('GraphScreen live organizing empty state & anti-double-click (#3 & #4)', () => {
  it('subscribes to both mobile RAG batchEmbed runtime and graph extract queue in useGraphLiveOrganizing', () => {
    const liveHookSrc = readSrc('useGraphLiveOrganizing.ts')
    expect(liveHookSrc).toContain('subscribeMobileRagRuntime')
    expect(liveHookSrc).toContain('mobileGraphExtractQueue.subscribe')
    expect(liveHookSrc).toContain("ragState.type === 'batchEmbed'")
    expect(liveHookSrc).toContain("'graph.extract_queue_progress'")
    expect(liveHookSrc).toContain("'graph.empty_organizing_embed_stage'")
  })

  it('renders live organizing feedback and blocks duplicate taps in GraphScreenEmptyGuide', () => {
    expect(emptyGuideSrc).toContain('useGraphLiveOrganizing')
    expect(emptyGuideSrc).toContain('ActivityIndicator')
    expect(emptyGuideSrc).toContain("t('graph.empty_organizing_title'")
    expect(emptyGuideSrc).toContain("'graph.empty_organizing_body'")
    expect(emptyGuideSrc).toContain('disabled={live.isOrganizing}')
    expect(emptyGuideSrc).toContain('pressLockRef.current')
  })

  it('renders live organizing feedback in GraphScreenNodeList and GraphScreenCanvasPane when 0 nodes exist', () => {
    const nodeListSrc = readSrc('GraphScreenNodeList.tsx')
    expect(nodeListSrc).toContain('useGraphLiveOrganizing')
    expect(nodeListSrc).toContain('!props.query.trim() && live.isOrganizing')
    expect(nodeListSrc).toContain("t('graph.empty_organizing_title'")

    expect(canvasPaneSrc).toContain('useGraphLiveOrganizing')
    expect(canvasPaneSrc).toContain('props.nodes.length === 0 && live.isOrganizing')
    expect(canvasPaneSrc).toContain("t('graph.empty_organizing_title'")
  })

  it('refreshes graph data incrementally when extract queue commits a draft batch while still running', () => {
    expect(extractSrc).toContain('lastCompletedCountRef')
    expect(extractSrc).toContain('state.completedCount > lastCompletedCountRef.current')
  })

  it('caps WebView canvas DPR at 2x to prevent high-DPR frame drops during drag/pan', () => {
    const setupSrc = readSrc('graph-force-webview-runtime-setup.ts')
    expect(setupSrc).toContain('Math.min(window.devicePixelRatio || 1, 2)')
  })
})
