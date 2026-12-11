/**
 * recall_relations — read-only GraphRAG for companion narrative.
 */

import { z } from 'zod'
import { formatLocalDate, truncateTextSafe } from '@baishou/shared'
import { AgentTool } from './agent.tool'
import type { ToolContext } from './agent.tool'

const GRAPH_RECALL_ENTITY_TYPES = [
  'person',
  'place',
  'organization',
  'event',
  'emotion',
  'topic',
  'work',
  'activity',
  'product',
  'food'
] as const

const params = z.object({
  entity: z
    .string()
    .describe('Person, place, event, topic, or multi-entity query to look up in the memory graph.'),
  mode: z
    .enum(['network', 'timeline', 'neighbors', 'search'])
    .optional()
    .describe(
      'search = find matching entities by name; neighbors = nearby nodes around the first match; ' +
        'network = shortest relation paths (default, 2–3 hops) with diary excerpts; ' +
        'timeline = most recent relations ordered chronologically by validFrom.'
    ),
  node_type: z
    .enum(GRAPH_RECALL_ENTITY_TYPES)
    .optional()
    .describe('Optional entity type filter when searching or resolving the entity.'),
  depth: z
    .number()
    .int()
    .min(1)
    .max(3)
    .optional()
    .describe('Hop cap for neighbors (default 1) or network paths (default 3).'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(20)
    .optional()
    .describe('Max nodes or paths to return (default 12).'),
  include_historical: z
    .boolean()
    .optional()
    .describe(
      'Optional. When true, include superseded/historical edges in network or neighbors mode.'
    ),
  as_of_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
    .optional()
    .describe(
      'Optional point-in-time local date (YYYY-MM-DD) to inspect relations valid on that date (automatically includes historical edges).'
    )
})

type RecallEdge = {
  id: string
  fromId: string
  toId: string
  edgeType: string
  sourceRef?: string | null
  sourceExcerpt?: string
  validFrom?: number | null
  validTo?: number | null
  isCurrent?: boolean
}

function formatDateMs(ms?: number | null): string | null {
  if (ms == null || !Number.isFinite(ms)) return null
  return formatLocalDate(new Date(ms))
}

function formatValidityWindow(edge: Pick<RecallEdge, 'validFrom' | 'validTo'>): string {
  const fromStr = formatDateMs(edge.validFrom)
  const toStr = formatDateMs(edge.validTo)
  if (fromStr && toStr) return ` [${fromStr}~${toStr}]`
  if (fromStr) return ` [validFrom:${fromStr}]`
  if (toStr) return ` [~${toStr}]`
  return ''
}

function resolveNodeName(nodes: Array<{ id: string; name: string }>, id: string): string {
  return nodes.find((n) => n.id === id)?.name || '(未知实体)'
}

function formatRelationEdge(
  edge: RecallEdge,
  nodes: Array<{ id: string; name: string }>,
  opts?: { includeExcerpt?: boolean }
): string {
  const from = resolveNodeName(nodes, edge.fromId)
  const to = resolveNodeName(nodes, edge.toId)
  const id = edge.id ? ` id=${edge.id}` : ''
  const src = edge.sourceRef ? ` [来源:${edge.sourceRef}]` : ''
  const validity = formatValidityWindow(edge)
  const excerpt =
    opts?.includeExcerpt !== false && edge.sourceExcerpt
      ? ` 「${truncateTextSafe(edge.sourceExcerpt, 80)}」`
      : ''
  const stale = edge.isCurrent === false ? ' （已失效）' : ''
  return `- ${from} —${edge.edgeType}→ ${to}${id}${src}${validity}${excerpt}${stale}`
}

export class RecallRelationsTool extends AgentTool<typeof params> {
  readonly name = 'recall_relations'

  readonly description =
    "Look up people, places, events and how they connect in the user's life graph (diary relations).\n\n" +
    'Modes:\n' +
    '- search: list matching entities when you only have a name or type\n' +
    '- neighbors: inbound and outbound edges around an entity (1 hop by default; set include_historical or as_of_date to inspect past edges)\n' +
    '- network: shortest relation paths with diary excerpts (default; set include_historical or as_of_date to trace past connections)\n' +
    "- timeline: the same entity's most recent relation evolutions ordered chronologically, including superseded edges with [validFrom~validTo] and 已失效\n\n" +
    'Returns node and edge ids so graph_upsert can update or delete a specific edge. ' +
    'Call this when the user refers to someone or somewhere as if you already know them, ' +
    'asks how two things relate, or you need to check who is already in the graph before writing. ' +
    'Read-only; approved relations only. Do not invent connections that are not returned.'

  readonly parameters = params

  get category(): string {
    return 'memory'
  }

  get icon(): string {
    return 'share-2'
  }

  get displayName(): string {
    return '回忆人生关系图'
  }

  async execute(args: z.infer<typeof params>, context: ToolContext): Promise<string> {
    const entity = args.entity.trim()
    if (!entity) return '请提供 entity（实体名）。'
    const reader = context.graphReader
    if (!reader) {
      return (
        'The memory graph is not available yet. Do not call this tool again in this conversation. ' +
        'Continue without graph context; the user can organize diary relations from the diary list later.'
      )
    }

    const mode = args.mode ?? 'network'
    const rawDepth = args.depth
    const depth =
      typeof rawDepth === 'number' && Number.isFinite(rawDepth)
        ? (Math.min(3, Math.max(1, Math.floor(rawDepth))) as 1 | 2 | 3)
        : undefined
    const asOfDate = args.as_of_date?.trim() || undefined
    try {
      const result = await reader.recallRelations({
        entity,
        mode,
        depth,
        nodeType: args.node_type,
        limit: args.limit,
        ...(args.include_historical !== undefined
          ? { includeHistorical: args.include_historical }
          : {}),
        ...(asOfDate ? { asOfDate } : {})
      })
      if (!result.anchors.length) {
        return (
          `未找到「${entity}」。本次不要用同一名字空转；用户刚写入或再次追问后可以再查。` +
          '需要关系时，用户可以从日记条目整理人物与事件。'
        )
      }

      const anchorLines = result.anchors
        .slice(0, 8)
        .map((a) => `- ${a.name} (${a.nodeType}) id=${a.id}${a.summary ? `: ${a.summary}` : ''}`)
        .join('\n')

      if (mode === 'search') {
        const nodeLines = result.nodes
          .slice(0, args.limit ?? 12)
          .map((n) => `- ${n.name} (${n.nodeType}) id=${n.id}${n.summary ? `: ${n.summary}` : ''}`)
          .join('\n')
        return [`## 匹配实体`, nodeLines || anchorLines, `共 ${result.nodes.length} 个`].join('\n')
      }

      if (mode === 'neighbors') {
        const center = result.anchors[0]
        const limit = args.limit ?? 12
        const edgeLines = result.subgraph
          .slice(0, limit)
          .map((e) => formatRelationEdge(e, result.nodes))
          .join('\n')
        return [
          `## 中心`,
          center ? `- ${center.name} (${center.nodeType}) id=${center.id}` : anchorLines,
          `## 邻居关系`,
          edgeLines || '(无邻居)',
          `节点 ${result.nodes.length} · 边 ${result.subgraph.length}`
        ].join('\n')
      }

      if (mode === 'timeline') {
        const edgeSource = result.timeline || result.subgraph
        const maxEdges = args.limit ?? 12
        const edgeLines = edgeSource
          .slice(-maxEdges)
          .map((e) => formatRelationEdge(e, result.nodes))
          .join('\n')

        return [
          `## 锚点`,
          anchorLines,
          `## 关系时间线`,
          edgeLines || '(无边)',
          `节点 ${result.nodes.length} · 边 ${edgeSource.length}`
        ].join('\n')
      }

      const paths = result.paths ?? []
      const historicalMode = args.include_historical === true || Boolean(asOfDate)
      const pathLines =
        paths.length > 0
          ? paths
              .slice(0, 12)
              .map((p, i) => {
                const chain = p.nodeNames.join(' → ')
                const excerpts = p.edges
                  .map((e, ei) => {
                    const dir = p.edgeDirections?.[ei] ?? 'forward'
                    const fromName = resolveNodeName(result.nodes, e.fromId)
                    const toName = resolveNodeName(result.nodes, e.toId)
                    const label =
                      dir === 'reverse'
                        ? `${toName} ←${e.edgeType}— ${fromName}`
                        : `${fromName} —${e.edgeType}→ ${toName}`
                    const id = e.id ? ` id=${e.id}` : ''
                    const src = e.sourceRef ? ` [来源:${e.sourceRef}]` : ''
                    const validity = formatValidityWindow(e)
                    const stale = e.isCurrent === false ? ' （已失效）' : ''
                    const ex = e.sourceExcerpt
                      ? `「${truncateTextSafe(e.sourceExcerpt, 80)}」`
                      : e.sourceRef
                        ? `[${e.sourceRef}]`
                        : ''
                    return `  · ${label}${id}${src}${validity}${ex ? ` ${ex}` : ''}${stale}`
                  })
                  .join('\n')
                return `${i + 1}. ${chain}\n${excerpts || '  · (无摘录)'}`
              })
              .join('\n')
          : [
              '(未找到连接路径)',
              historicalMode
                ? `锚点${result.anchors.map((a) => `「${a.name}」`).join('')}之间在所选时间范围内未连通。`
                : `锚点${result.anchors.map((a) => `「${a.name}」`).join('')}之间当前边未连通（可设 include_historical=true 或 as_of_date 回溯历史边）。`
            ].join('\n')

      return [
        `## 锚点`,
        anchorLines,
        `## 关系路径（最短，≤3 跳）`,
        pathLines,
        `路径 ${paths.length} · 节点 ${result.nodes.length}`
      ].join('\n')
    } catch {
      return (
        'The memory graph could not be read right now. Do not call this tool again in this conversation. ' +
        'Continue without graph context.'
      )
    }
  }
}
