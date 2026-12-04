import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildMemoryReadinessRows,
  EMPTY_PENDING_EMBED_COUNTS,
  type PendingEmbedCounts
} from '@baishou/shared'
import { MemoryCenterOrganizeSlot } from '../MemoryCenterOrganizeSlot'
import type { MemoryOrganizePipeline } from '../useMemoryReadiness'

type MockReadiness = {
  rows: ReturnType<typeof buildMemoryReadinessRows>
  embeddingConfigured: boolean
  unindexedDiaryCount: number
  pendingEmbedCount: number
  pendingEmbedParts: PendingEmbedCounts
  pendingGraphCount: number
  suspectCount: number
  graphExtracting: { current: number; total: number; percent: number; statusText?: string } | null
  organizePipeline: MemoryOrganizePipeline
  loading: boolean
  refresh: () => Promise<void>
  indexing: null
}

let mockReadiness: MockReadiness
let mockRagRuntimeSnapshot = {
  activeRagState: {
    isRunning: false,
    type: 'idle' as const,
    progress: 0,
    total: 0,
    statusText: '',
    error: undefined as string | undefined
  }
}

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string, options?: Record<string, unknown>) => {
        const text = typeof fallback === 'string' ? fallback : _key
        if (!options) return text
        return Object.entries(options).reduce(
          (acc, [k, v]) => acc.replaceAll(`{{${k}}}`, String(v)),
          text
        )
      }
    })
  }
})

vi.mock('@baishou/ui', () => ({
  AnchoredContextMenu: () => null
}))

vi.mock('../useMemoryReadiness', () => ({
  useMemoryReadiness: () => mockReadiness
}))

vi.mock('../MemoryOrganizePanelHost', () => ({
  MemoryOrganizePanelHost: ({ open }: { open: boolean }) =>
    open ? <div data-testid="organize-panel" /> : null
}))

vi.mock('../../settings/rag-runtime-cache', () => ({
  subscribeRagRuntime: () => () => {},
  getRagRuntimeSnapshot: () => mockRagRuntimeSnapshot
}))

function createReadiness(options: {
  embeddingConfigured: boolean
  ragEnabled?: boolean
  diaries?: number
  memories?: number
  graphNodes?: number
  pendingGraphCount?: number
  loading?: boolean
}): MockReadiness {
  const diaries = options.diaries ?? 0
  const memories = options.memories ?? 0
  const graphNodes = options.graphNodes ?? 0
  const pendingEmbedCount = diaries + memories + graphNodes
  const pendingGraphCount = options.pendingGraphCount ?? 0
  const globalModels = options.embeddingConfigured
    ? {
        globalEmbeddingProviderId: 'openai',
        globalEmbeddingModelId: 'text-embedding-3-small'
      }
    : null

  return {
    rows: buildMemoryReadinessRows({
      globalModels,
      ragConfig: { ragEnabled: options.ragEnabled ?? true },
      pendingEmbedCount,
      pendingGraphCount
    }),
    embeddingConfigured: options.embeddingConfigured,
    unindexedDiaryCount: diaries,
    pendingEmbedCount,
    pendingEmbedParts: {
      ...EMPTY_PENDING_EMBED_COUNTS,
      diaries,
      memories,
      graphNodes,
      total: pendingEmbedCount
    },
    pendingGraphCount,
    suspectCount: 0,
    graphExtracting: null,
    organizePipeline: 'idle',
    loading: options.loading ?? false,
    refresh: async () => {},
    indexing: null
  }
}

describe('MemoryCenterOrganizeSlot', () => {
  beforeEach(() => {
    mockRagRuntimeSnapshot = {
      activeRagState: {
        isRunning: false,
        type: 'idle',
        progress: 0,
        total: 0,
        statusText: '',
        error: undefined
      }
    }
    mockReadiness = createReadiness({ embeddingConfigured: true })
  })

  it('does not render a duplicate configure pill on vectors tab when backlog exists and embedding is unset', () => {
    mockReadiness = createReadiness({
      embeddingConfigured: false,
      diaries: 271,
      pendingGraphCount: 271
    })

    render(
      <MemoryCenterOrganizeSlot
        activeTab="vectors"
        onConfigureEmbedding={vi.fn()}
        onStartOrganize={vi.fn()}
      />
    )

    expect(screen.queryByText('去配置')).toBeNull()
    expect(screen.queryByText('未配置')).toBeNull()
    expect(screen.getByText('未整理 271 篇 · 图谱 271 篇')).toBeTruthy()
    expect(screen.getByText('查看详情')).toBeTruthy()
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('keeps showing pending embed backlog without duplicate configure pill when only embeddings are pending', () => {
    mockReadiness = createReadiness({
      embeddingConfigured: false,
      memories: 3,
      pendingGraphCount: 0
    })

    render(
      <MemoryCenterOrganizeSlot
        activeTab="vectors"
        onConfigureEmbedding={vi.fn()}
        onStartOrganize={vi.fn()}
      />
    )

    expect(screen.queryByText('去配置')).toBeNull()
    expect(screen.getByText('伙伴记忆 3 条')).toBeTruthy()
    expect(screen.getByText('查看详情')).toBeTruthy()
  })

  it('hides the redundant configure pill on vectors tab when empty and embedding is unset', () => {
    mockReadiness = createReadiness({
      embeddingConfigured: false,
      diaries: 0,
      pendingGraphCount: 0
    })

    const { container } = render(
      <MemoryCenterOrganizeSlot
        activeTab="vectors"
        onConfigureEmbedding={vi.fn()}
        onStartOrganize={vi.fn()}
      />
    )

    expect(screen.queryByText('去配置')).toBeNull()
    expect(screen.queryByText('需要先配置嵌入模型')).toBeNull()
    expect(container.firstChild).toBeNull()
  })

  it('shows a single configure pill on graph tab when empty and embedding is unset', async () => {
    const user = userEvent.setup()
    const onConfigureEmbedding = vi.fn()
    mockReadiness = createReadiness({
      embeddingConfigured: false,
      diaries: 0,
      pendingGraphCount: 0
    })

    render(
      <MemoryCenterOrganizeSlot
        activeTab="graph"
        onConfigureEmbedding={onConfigureEmbedding}
        onStartOrganize={vi.fn()}
      />
    )

    expect(screen.queryByText('未配置')).toBeNull()
    expect(screen.getByText('需要先配置嵌入模型')).toBeTruthy()
    expect(screen.getAllByRole('button')).toHaveLength(1)

    await user.click(screen.getByRole('button'))
    expect(onConfigureEmbedding).toHaveBeenCalledTimes(1)
  })

  it('does not show a configure prompt while readiness is still loading on graph tab', () => {
    mockReadiness = createReadiness({
      embeddingConfigured: false,
      diaries: 0,
      pendingGraphCount: 0,
      loading: true
    })

    render(
      <MemoryCenterOrganizeSlot
        activeTab="graph"
        onConfigureEmbedding={vi.fn()}
        onStartOrganize={vi.fn()}
      />
    )

    expect(screen.queryByText('需要先配置嵌入模型')).toBeNull()
  })

  it('does not falsely ask to configure embedding when embedding is set and only rag toggle is off', () => {
    mockReadiness = createReadiness({
      embeddingConfigured: true,
      ragEnabled: false,
      diaries: 0,
      pendingGraphCount: 0
    })

    render(
      <MemoryCenterOrganizeSlot
        activeTab="graph"
        onConfigureEmbedding={vi.fn()}
        onStartOrganize={vi.fn()}
      />
    )

    expect(screen.queryByText('需要先配置嵌入模型')).toBeNull()
    expect(screen.queryByText('去配置')).toBeNull()
  })

  it('renders the done status chip when configured with no backlog', () => {
    mockReadiness = createReadiness({
      embeddingConfigured: true,
      diaries: 0,
      pendingGraphCount: 0
    })

    render(
      <MemoryCenterOrganizeSlot
        activeTab="vectors"
        onConfigureEmbedding={vi.fn()}
        onStartOrganize={vi.fn()}
      />
    )

    expect(screen.getByText('已全部整理')).toBeTruthy()
  })
})
