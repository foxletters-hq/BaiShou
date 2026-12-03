import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GRAPH_APPEARANCE_DEFAULTS, GRAPH_FORCE_DEFAULTS } from '@baishou/shared'
import { buildGraphForceHtml, resolveGraphWebViewTheme } from '../graph-force-webview-html'
import {
  GRAPH_MOBILE_LABEL_ZOOM_HUB,
  GRAPH_MOBILE_LABEL_ZOOM_ISOLATED,
  graphMetaFingerprint,
  graphMobileHitRadius,
  graphMobileNodeRadius,
  graphMobileSettleSteps,
  setToArray,
  shouldShowMobileGraphLabel,
  topologyFingerprint
} from '../graph-force-webview.util'

describe('topologyFingerprint', () => {
  it('should stay stable when node and edge order changes', () => {
    const a = topologyFingerprint(
      [
        { id: 'b', name: 'B', nodeType: 'person' },
        { id: 'a', name: 'A', nodeType: 'person' }
      ],
      [
        { id: 'e2', fromId: 'a', toId: 'b', edgeType: 'relates_to' },
        { id: 'e1', fromId: 'b', toId: 'a', edgeType: 'relates_to' }
      ]
    )
    const b = topologyFingerprint(
      [
        { id: 'a', name: 'A', nodeType: 'person' },
        { id: 'b', name: 'B', nodeType: 'person' }
      ],
      [
        { id: 'e1', fromId: 'b', toId: 'a', edgeType: 'relates_to' },
        { id: 'e2', fromId: 'a', toId: 'b', edgeType: 'relates_to' }
      ]
    )
    expect(a).toBe(b)
  })
})

describe('setToArray', () => {
  it('should return an empty list when the set is missing or empty', () => {
    expect(setToArray(null)).toEqual([])
    expect(setToArray(new Set())).toEqual([])
  })

  it('should copy the ids when the set has values', () => {
    expect(setToArray(new Set(['a', 'b']))).toEqual(['a', 'b'])
  })
})

describe('graphMobileNodeRadius', () => {
  it('should keep the default mobile dot smaller than the previous 7px floor', () => {
    expect(graphMobileNodeRadius(1, 1)).toBeLessThan(6)
    expect(graphMobileNodeRadius(1, 1)).toBeGreaterThan(2)
    expect(graphMobileNodeRadius(80, 1)).toBeLessThan(10)
  })
})

describe('graphMobileHitRadius', () => {
  it('should keep a finger-sized target when the drawn dot is tiny', () => {
    expect(graphMobileHitRadius(1, 1, 1)).toBeGreaterThanOrEqual(14)
    expect(graphMobileHitRadius(1, 1, 2)).toBeLessThan(graphMobileHitRadius(1, 1, 0.5))
  })
})

describe('graphMobileSettleSteps', () => {
  it('should use fewer ticks when the graph is large', () => {
    expect(graphMobileSettleSteps(80)).toBe(200)
    expect(graphMobileSettleSteps(500)).toBe(120)
    expect(graphMobileSettleSteps(2000)).toBe(60)
  })
})

describe('shouldShowMobileGraphLabel', () => {
  const base = {
    textAlpha: 1,
    dim: false,
    nodeId: 'n',
    selectedId: null as string | null,
    highlighted: false,
    focusing: false,
    inFocus: false,
    isHub: false
  }

  it('should hide names when zoomed out except for the selected node', () => {
    expect(
      shouldShowMobileGraphLabel({
        ...base,
        isHub: true,
        zoomK: GRAPH_MOBILE_LABEL_ZOOM_HUB - 0.2
      })
    ).toBe(false)
    expect(
      shouldShowMobileGraphLabel({
        ...base,
        isHub: true,
        isolated: true,
        zoomK: GRAPH_MOBILE_LABEL_ZOOM_ISOLATED - 0.1
      })
    ).toBe(false)
    expect(shouldShowMobileGraphLabel({ ...base, selectedId: 'n', zoomK: 0.3 })).toBe(true)
  })

  it('should show hub names after zooming in', () => {
    expect(
      shouldShowMobileGraphLabel({
        ...base,
        isHub: true,
        isolated: false,
        zoomK: GRAPH_MOBILE_LABEL_ZOOM_HUB
      })
    ).toBe(true)
  })
})

describe('graphMetaFingerprint', () => {
  it('should change when a node name changes even if ids stay the same', () => {
    const edges = [{ id: 'e', fromId: 'a', toId: 'b', edgeType: 'relates_to' }]
    const before = graphMetaFingerprint([{ id: 'a', name: '甲', nodeType: 'person' }], edges)
    const after = graphMetaFingerprint([{ id: 'a', name: '乙', nodeType: 'person' }], edges)
    expect(before).not.toBe(after)
  })
})

describe('buildGraphForceHtml & anti-flicker label runtime', () => {
  it('injects semantic theme tokens, localized hint text, and anti-flicker collision controller', () => {
    const theme = resolveGraphWebViewTheme('dark', {
      background: 'var(--bg-app)',
      label: 'var(--text-primary)',
      labelSecondary: 'var(--text-secondary)',
      textHalo: 'var(--bg-app)',
      pillBg: 'var(--bg-surface-raised)',
      pillBorder: 'var(--border-strong)',
      hint: 'var(--text-tertiary)',
      edge: 'var(--border-strong)',
      edgePending: 'var(--border-control)',
      edgeHighlight: 'var(--primary)',
      highlight: 'var(--text-primary)',
      nodeFallback: 'var(--secondary)'
    })
    const html = buildGraphForceHtml(
      [{ id: 'n1', name: 'Alice <script>', nodeType: 'person', discriminator: 'Colleague' }],
      [],
      GRAPH_FORCE_DEFAULTS,
      GRAPH_APPEARANCE_DEFAULTS,
      'dark',
      { theme, hintText: 'Drag & pinch <hint>' }
    )
    expect(html).toContain('background:var(--bg-app)')
    expect(html).toContain('<div id="hint">Drag &amp; pinch &lt;hint&gt;</div>')
    expect(html).toContain('Alice \\u003cscript>')
    expect(html).toContain('function planLabelsForFrame(')
    expect(html).toContain('function drawPillRect(')
    expect(html).toContain('LABEL_DRAG_OUT_MS')
    expect(html).toContain('window.__setGraphTheme')
  })

  it('keeps runtime modules free of hardcoded hex or rgba colors', () => {
    const files = [
      '../graph-force-webview-html.ts',
      '../graph-force-webview-runtime-setup.ts',
      '../graph-force-webview-runtime-draw.ts',
      '../graph-force-webview-runtime-gl.ts',
      '../graph-force-webview-runtime-labels.ts',
      '../GraphForceWebView.tsx'
    ]
    for (const rel of files) {
      const content = readFileSync(resolve(__dirname, rel), 'utf-8')
      expect(content, `${rel} should not hardcode hex colors`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
      expect(content, `${rel} should not hardcode rgba colors`).not.toMatch(/rgba?\s*\(/)
    }
  })
})
