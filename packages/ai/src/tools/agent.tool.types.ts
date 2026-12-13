import type { Tool, ToolSet } from 'ai'
import type {
  AgentGateProfileId,
  AgentGateToolMetadata,
  ToolRawDataSourceManager
} from '@baishou/shared'
import type { IBaishouAgentGate } from '../baishou-agent-gate/baishou-agent-gate.service'

/** 嵌入服务接口——工具不关心具体实现（DIP） */
export interface ToolEmbeddingService {
  isConfigured: boolean
  /** 当前配置的嵌入模型 ID（用于按模型隔离向量检索） */
  embeddingModelId?: string
  embedQuery(text: string): Promise<number[] | null>
  /** 可选批量嵌入多条文本（优先走单次 embedMany 请求） */
  embedBatch?(texts: string[]): Promise<Array<number[] | null>>
  embedText(options: {
    text: string
    sourceType: string
    sourceId: string
    groupId: string
    vaultId: string
    metadataJson?: string
    sourceCreatedAt?: number
    chunkPrefix?: string
    /** 写入嵌入账本的内容哈希；不传时由实现按正文补算 */
    contentHash?: string
  }): Promise<void>
}

/** 向量搜索结果 */
export interface VectorSearchResult {
  /** 切片唯一 embedding_id（用于多切片 RRF 防碰撞） */
  embeddingId?: string
  sourceType: string
  sourceId: string
  groupId: string
  chunkText: string
  distance: number
  createdAt?: number
}

/** 向量数据库接口——用于搜索和删除嵌入 */
export interface VectorSearchTimeFilter {
  startMs?: number
  endMs?: number
  vaultId?: string
  /** 限定来源类型列表（如记忆去重仅查 ['memory', 'manual']） */
  sourceTypes?: string[]
  /** 限定嵌入模型 ID，避免同维异构模型混排 */
  modelId?: string
}

export interface VectorSourceLookup {
  sourceType: string
  sourceId: string
  chunkText: string
  /** 向量表未记录来源时间时为 null */
  createdAt?: number | null
}

export interface ToolVectorStore {
  searchSimilar(
    queryEmbedding: number[],
    topK: number,
    timeFilter?: VectorSearchTimeFilter
  ): Promise<VectorSearchResult[]>
  deleteBySource(sourceType: string, sourceId: string): Promise<void>
  /** 按来源类型 + 唯一键读取一条嵌入，供精确删除核对。未传 vaultId 时应 fail-closed。 */
  getBySource?(
    sourceType: string,
    sourceId: string,
    vaultId?: string
  ): Promise<VectorSourceLookup | null>
  /** 将指定的日记文件从向量库中抹去 */
  deleteFile?(filePath: string): Promise<void>
  /** 将指定的日记文件载入并在向量库创建碎钻索引 */
  indexFile?(filePath: string): Promise<void>
  /** 仅同步长期记忆全文索引（`memories_fts`），用于未配置 Embedding API 时仍可被关键字检索召回 */
  upsertMemoryFts?(params: {
    id: string
    vaultId: string
    sourceType?: string
    text: string
    createdAt?: number
  }): Promise<void>
  searchFts?(
    query: string,
    limit: number,
    timeFilter?: VectorSearchTimeFilter
  ): Promise<
    Array<{
      embeddingId?: string
      messageId: string
      sessionId: string
      snippet: string
      createdAt?: number
      sourceType?: string
      sourceId?: string
    }>
  >
}

export type AgentToolModelOutput = Awaited<
  ReturnType<NonNullable<Tool<unknown, string>['toModelOutput']>>
>

/**
 * `AgentTool.toVercelTool` 的上游 SDK 桥接返回类型：
 * 沿用 Vercel AI SDK `ToolSet` 槽位契约，兼容未改动子类覆写（`EmojiSendTool`/`CompanionAskTool`）与既有工具单测直调。
 */
export type AgentVercelTool = Parameters<NonNullable<ToolSet[string]['execute']>>[0]

export interface ToolMessageSearchHit {
  role: string
  snippet: string
  sessionTitle: string
  date: string
  messageId?: string
  sessionId?: string
  orderIndex?: number
  imageFileNames?: string[]
}

export interface ToolRecalledImageAttachment {
  partId: string
  messageId: string
  sessionId: string
  fileName: string
  displayName: string
  filePath?: string
  url?: string
  relativePath?: string
  mimeType?: string
  data?: string
}

export interface ToolRecalledSessionHeader {
  sessionId: string
  sessionTitle: string
  providerId: string
  modelId: string
}

/** 消息搜索与会话精确回溯接口 */
export interface ToolMessageSearcher {
  searchMessages(
    query: string,
    limit: number,
    vaultId?: string,
    options?: { startDate?: string; endDate?: string; sessionId?: string }
  ): Promise<ToolMessageSearchHit[]>
  listSessionsInDateRange?(
    vaultId: string,
    startDate: string,
    endDate: string,
    limit: number
  ): Promise<
    Array<{
      sessionId: string
      sessionTitle: string
      firstDate: string
      lastDate: string
      messageCount: number
      preview: string
    }>
  >
  listMessagesInDateRange?(
    vaultId: string,
    limit: number,
    options?: { startDate?: string; endDate?: string; sessionId?: string }
  ): Promise<ToolMessageSearchHit[]>
  recallSessionMessages?(
    vaultId: string,
    sessionId: string,
    options?: {
      keyword?: string
      aroundMessageId?: string
      aroundOrderIndex?: number
      contextTurns?: number
      startTime?: string
      endTime?: string
      limit?: number
    }
  ): Promise<{
    session: ToolRecalledSessionHeader | null
    anchorNotFound?: boolean
    messages: Array<{
      messageId: string
      sessionId: string
      sessionTitle: string
      orderIndex: number
      role: 'user' | 'assistant'
      date: string
      content: string
      truncated: boolean
      originalLength: number
      imageAttachments: ToolRecalledImageAttachment[]
    }>
  }>
  resolveSessionImageAttachment?(
    vaultId: string,
    sessionId: string,
    query: { imageFileName?: string; messageId?: string }
  ): Promise<{
    session: ToolRecalledSessionHeader | null
    attachment: ToolRecalledImageAttachment | null
    sentDate?: string
  }>
  getSessionModelInfo?(
    vaultId: string,
    sessionId: string
  ): Promise<{ providerId: string; modelId: string } | null>
}

/** 结构化总结阅读器接口 */
export interface ToolSummaryReader {
  readSummary(
    type: string,
    startDateIso: string
  ): Promise<{ content: string; generatedAt: string; endDateIso: string } | null>
  getAvailableSummaries(type: string, limit?: number): Promise<string[]>
  listAllSummaries?(): Promise<Array<{ type: string; startDate: Date; endDate: Date }>>
  writeSummary?(input: {
    type: string
    startDate: Date
    endDate: Date
    content: string
  }): Promise<ToolDiaryMutationResult>
}

/** 去重服务接口——用于记忆去重合并 */
export interface ToolDeduplicationService {
  checkAndMerge(options: {
    newMemoryContent: string
    sessionId: string
    /** 稳定 vault id（写入/检索）；勿再用 name 派生 */
    vaultId: string
    /** 显示名快照（可选，仅日志/展示） */
    vaultName?: string
    sourceType?: string
    sourceId?: string
  }): Promise<{
    action: 'stored' | 'skipped' | 'merged'
    mergedContent?: string
    removedIds: string[]
    highestSimilarity: number
  }>
}

/** 日记全文搜索接口 (FTS5) */
export type ToolDiaryMutationResult = { ok: true } | { ok: false; message: string }

export type ToolDiarySaveChatImageResult =
  | { ok: true; fileName: string; markdown: string; relativeMediaPath: string }
  | { ok: false; message: string }

export interface ToolDiaryFtsSearchOptions {
  startDate?: string
  endDate?: string
  operator?: 'OR' | 'AND'
  sortBy?: 'relevance' | 'date'
}

export interface ToolDiarySearcher {
  searchFTS(
    query: string,
    limit?: number,
    options?: ToolDiaryFtsSearchOptions
  ): Promise<
    Array<{
      date: string
      contentSnippet: string
      tags: string
      rankScore: number
    }>
  >
  /** 按日期范围列出日记（移动端/桌面影子索引） */
  listInDateRange?(
    startDate: string,
    endDate: string
  ): Promise<Array<{ date: string; title?: string; preview: string }>>
  /** 按日期读取日记全文（移动端经 DiaryService） */
  readByDates?(
    dates: string[]
  ): Promise<Array<{ date: string; title?: string; content: string | null }>>
  writeEntry?(
    date: string,
    content: string,
    options?: { title?: string }
  ): Promise<ToolDiaryMutationResult>
  editEntry?(args: {
    date: string
    content: string
    mode?: 'append' | 'overwrite'
    title?: string
  }): Promise<ToolDiaryMutationResult>
  saveChatImageToDiary?(params: {
    sessionId?: string
    date: string
    imageFileName: string
    alt?: string
  }): Promise<ToolDiarySaveChatImageResult>
  deleteEntry?(date: string): Promise<ToolDiaryMutationResult>
}

/**
 * 传递给工具执行的上下文
 */
export interface ToolContext {
  sessionId: string
  /** 稳定仓库身份（vlt_…）；embedding / graph / memory 写入与检索一律用此字段 */
  vaultId: string
  /** 显示名：仅供 system prompt / MCP / Gate UI；不得用于 DB 键或派生 id */
  vaultName: string
  /** 可选：当前对话模型与供应商标识（未传时可从会话记录解析） */
  modelId?: string
  providerId?: string
  embeddingService?: ToolEmbeddingService
  vectorStore?: ToolVectorStore
  messageSearcher?: ToolMessageSearcher
  summaryReader?: ToolSummaryReader
  deduplicationService?: ToolDeduplicationService
  diarySearcher?: ToolDiarySearcher
  userConfig?: Record<string, unknown>
  /** 允许外部注入基于宿主系统（如 Electron / Web）的真正搜索页面执行器，如果没有则降级走 Native Fetch */
  webSearchResultFetcher?: (url: string) => Promise<string>
  /** 允许外部注入搜索页面获取函数（用于本地搜索引擎），如果没有则降级走 IPC */
  fetchSearchPage?: (url: string) => Promise<string>
  /** 会话上下文压缩（上行/下行），供 compress_context_* 工具调用 */
  contextCompressionRunner?: {
    run(phase: 'upstream' | 'downstream', options?: { force?: boolean }): Promise<string>
  }
  /** Per-session BaishouAgentGate instance for mutating tool confirmation */
  agentGate?: IBaishouAgentGate
  /** Scene profile for Gate default rules */
  gateProfile?: AgentGateProfileId
  /** Raw data source facade (Memory/Graph JSONL writes) */
  rawDataSourceManager?: ToolRawDataSourceManager
  /** After Graph JSONL write: pending-index → SQLite (optional host hook) */
  syncGraphPendingIndex?: () => Promise<void>
  /** Remove a life-graph node or edge from JSONL and SQLite together */
  deleteGraphRecord?: (input: { kind: 'node' | 'edge'; id: string }) => Promise<void>
  /** Read-only GraphRAG for recall_relations */
  graphReader?: import('@baishou/shared').ToolGraphReader
  /** Exact name / id lookup for graph_upsert — not part of graphReader */
  graphNodeLookup?: import('@baishou/shared').ToolGraphNodeLookup
  /** Existing-edge lookup for graph_upsert updates */
  graphEdgeLookup?: import('@baishou/shared').ToolGraphEdgeLookup
  /** Skill 落盘（当前范围的 `.agents/skills`） */
  skillsWriter?: {
    writeSkill(input: {
      name: string
      description: string
      content: string
      previousName?: string
    }): Promise<{ name: string; description: string; location: string }>
  }
  /** 按名读取 SKILL.md 正文，或列出所有可用 Skill */
  skillsReader?: {
    readSkill(name: string): Promise<{
      name: string
      description: string
      content: string
      location: string
    } | null>
    listSkills?(): Promise<
      Array<{
        name: string
        description?: string
      }>
    >
    /** 列出全部技能（含 autoinvoke:false），供用户显式选择 / MCP prompts 使用 */
    listAllSkills?(): Promise<
      Array<{
        name: string
        description?: string
      }>
    >
    /** 列出技能目录下的资源文件（相对技能目录，最多约 10 个） */
    listResources?(name: string): Promise<string[]>
  }
  /** Gate 拒绝时中断本轮 Drain（不伪装 tool error 续跑） */
  interruptOnGateReject?: boolean
}

/**
 * 对应老白守的工具参数交互配置定义
 */
export interface ToolConfigParam {
  key: string
  label: string
  type: 'string' | 'boolean' | 'number' | 'enum'
  defaultValue: unknown
  description?: string
  placeholder?: string
  enumOptions?: { label: string; value: string | number }[]
  isSecret?: boolean // 如果为 true，密码框呈现
}

/**
 * Vercel AI SDK 执行工具时透传的调用元信息
 */
export interface ToolExecutionOptions {
  toolCallId?: string
}

export type { AgentGateProfileId, AgentGateToolMetadata }
