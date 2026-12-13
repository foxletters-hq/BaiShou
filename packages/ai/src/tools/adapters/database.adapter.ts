import {
  ToolVectorStore,
  ToolMessageSearcher,
  VectorSearchResult,
  VectorSearchTimeFilter
} from '../agent.tool'
import {
  SqliteHybridSearchRepository,
  MessageRepository,
  MessageRecallOps,
  summariesTable,
  type AppDatabase
} from '@baishou/database'
import { eq, and, desc } from 'drizzle-orm'
import { formatLocalDate, formatRecallTimestamp, parseDateStr } from '@baishou/shared'

type SummaryRowType = (typeof summariesTable.$inferSelect)['type']

export class DatabaseAdapter implements ToolVectorStore, ToolMessageSearcher {
  private readonly recallOps: MessageRecallOps

  constructor(
    private hybridRepo: SqliteHybridSearchRepository,
    private messageRepo: MessageRepository,
    private db: AppDatabase,
    /** 活跃仓库 ID；总结查询 fail-closed */
    private resolveVaultId?: () => string | null | undefined
  ) {
    this.recallOps = new MessageRecallOps(db)
  }

  private tryVaultId(): string | null {
    const id = String(this.resolveVaultId?.() ?? '').trim()
    return id || null
  }

  // --- ToolVectorStore 实现 ---

  async searchSimilar(
    queryEmbedding: number[],
    topK: number,
    timeFilter?: VectorSearchTimeFilter
  ): Promise<VectorSearchResult[]> {
    const rows = await this.hybridRepo.queryNativeVector(queryEmbedding, topK, {
      startMs: timeFilter?.startMs,
      endMs: timeFilter?.endMs,
      vaultId: timeFilter?.vaultId,
      ...(timeFilter?.sourceTypes ? { sourceTypes: timeFilter.sourceTypes } : {}),
      ...(timeFilter?.modelId ? { modelId: timeFilter.modelId } : {})
    })
    return rows.map((r) => ({
      embeddingId: r.embeddingId || r.messageId,
      sourceType: r.sourceType || r.source || 'chat',
      sourceId: r.sourceId || r.messageId,
      groupId: r.sessionId,
      chunkText: r.chunkText,
      distance: 1.0 - r.score,
      createdAt: r.createdAt
    }))
  }

  async deleteBySource(sourceType: string, sourceId: string): Promise<void> {
    await this.hybridRepo.deleteEmbeddingsBySource(sourceType, sourceId)
  }

  async upsertMemoryFts(params: {
    id: string
    vaultId: string
    sourceType?: string
    text: string
    createdAt?: number
  }): Promise<void> {
    const repo = this.hybridRepo as SqliteHybridSearchRepository & {
      upsertMemoryFts?: (input: {
        id: string
        vaultId: string
        sourceType?: string
        text: string
        createdAt?: number
      }) => Promise<void>
    }
    await repo.upsertMemoryFts?.(params)
  }

  async getBySource(sourceType: string, sourceId: string, vaultId?: string) {
    const scoped = String(vaultId ?? this.tryVaultId() ?? '').trim()
    if (!scoped) return null
    return this.hybridRepo.getBySource(sourceType, sourceId, { vaultId: scoped })
  }

  async deleteFile(filePath: string): Promise<void> {
    await this.hybridRepo.deleteEmbeddingsBySource('diary', filePath)
  }

  async indexFile(_filePath: string): Promise<void> {
    // 日记文件的向量索引由 ShadowIndexSyncService 的文件监听自动处理，此处为 no-op
  }

  async searchFts(query: string, limit: number, timeFilter?: VectorSearchTimeFilter) {
    const rows = await this.hybridRepo.queryFTS(query, limit, {
      startMs: timeFilter?.startMs,
      endMs: timeFilter?.endMs,
      vaultId: timeFilter?.vaultId,
      ...(timeFilter?.sourceTypes ? { sourceTypes: timeFilter.sourceTypes } : {}),
      ...(timeFilter?.modelId ? { modelId: timeFilter.modelId } : {})
    })
    return rows.map((r) => ({
      embeddingId: r.embeddingId || r.messageId,
      messageId: r.sourceId || r.messageId,
      sessionId: r.sessionId,
      snippet: r.chunkText,
      createdAt: r.createdAt,
      sourceType: r.sourceType,
      sourceId: r.sourceId != null ? String(r.sourceId) : undefined
    }))
  }

  // --- ToolMessageSearcher 实现 ---

  async searchMessages(
    query: string,
    limit: number,
    vaultId?: string,
    options?: { startDate?: string; endDate?: string; sessionId?: string }
  ) {
    const scoped = String(vaultId ?? this.tryVaultId() ?? '').trim()
    // 缺 vaultId → fail-closed，避免跨仓泄漏
    if (!scoped) return []

    const rows = await this.messageRepo.searchMessagesByKeyword(query, limit, scoped, options)

    return rows.map((r) => ({
      role: r.role,
      snippet: r.content,
      sessionTitle: r.sessionTitle || '未命名对话',
      date: formatRecallTimestamp(r.createdAt),
      ...(typeof r.messageId === 'string' ? { messageId: r.messageId } : {}),
      ...(typeof r.sessionId === 'string' ? { sessionId: r.sessionId } : {}),
      ...(typeof r.orderIndex === 'number' ? { orderIndex: r.orderIndex } : {}),
      ...(Array.isArray(r.imageFileNames) && r.imageFileNames.length > 0
        ? { imageFileNames: r.imageFileNames }
        : {})
    }))
  }

  async listSessionsInDateRange(
    vaultId: string,
    startDate: string,
    endDate: string,
    limit: number
  ) {
    const scoped = String(vaultId ?? this.tryVaultId() ?? '').trim()
    if (!scoped) return []

    const rows = await this.messageRepo.listSessionsInDateRange(scoped, startDate, endDate, limit)
    return rows.map((r) => ({
      sessionId: r.sessionId,
      sessionTitle: r.sessionTitle || '未命名对话',
      firstDate: formatRecallTimestamp(r.firstCreatedAt),
      lastDate: formatRecallTimestamp(r.lastCreatedAt),
      messageCount: r.messageCount,
      preview: r.preview
    }))
  }

  async listMessagesInDateRange(
    vaultId: string,
    limit: number,
    options?: { startDate?: string; endDate?: string; sessionId?: string }
  ) {
    const scoped = String(vaultId ?? this.tryVaultId() ?? '').trim()
    if (!scoped) return []

    const rows = await this.messageRepo.listMessagesInDateRange(scoped, limit, options)
    return rows.map((r) => ({
      role: r.role,
      snippet: r.content,
      sessionTitle: r.sessionTitle || '未命名对话',
      date: formatRecallTimestamp(r.createdAt),
      sessionId: r.sessionId
    }))
  }

  async recallSessionMessages(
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
  ) {
    const scoped = String(vaultId ?? this.tryVaultId() ?? '').trim()
    if (!scoped) return { session: null, messages: [] }

    const res = await this.recallOps.recallMessages(scoped, sessionId, options)
    return {
      session: res.session,
      anchorNotFound: res.anchorNotFound,
      messages: res.messages.map((m) => ({
        messageId: m.messageId,
        sessionId: m.sessionId,
        sessionTitle: m.sessionTitle,
        orderIndex: m.orderIndex,
        role: m.role,
        date: formatRecallTimestamp(m.createdAt),
        content: m.content,
        truncated: m.truncated,
        originalLength: m.originalLength,
        imageAttachments: m.imageAttachments.map((att) => ({
          partId: att.partId,
          messageId: att.messageId,
          sessionId: att.sessionId,
          fileName: att.fileName,
          displayName: att.displayName,
          filePath: att.filePath,
          url: att.url,
          relativePath: att.relativePath,
          mimeType: att.mimeType,
          data: att.data
        }))
      }))
    }
  }

  async resolveSessionImageAttachment(
    vaultId: string,
    sessionId: string,
    query: { imageFileName?: string; messageId?: string }
  ) {
    const scoped = String(vaultId ?? this.tryVaultId() ?? '').trim()
    if (!scoped) return { session: null, attachment: null }

    const res = await this.recallOps.resolveSessionImageAttachment(scoped, sessionId, query)
    return {
      session: res.session,
      attachment: res.attachment
        ? {
            partId: res.attachment.partId,
            messageId: res.attachment.messageId,
            sessionId: res.attachment.sessionId,
            fileName: res.attachment.fileName,
            displayName: res.attachment.displayName,
            filePath: res.attachment.filePath,
            url: res.attachment.url,
            relativePath: res.attachment.relativePath,
            mimeType: res.attachment.mimeType,
            data: res.attachment.data
          }
        : null,
      sentDate: res.messageCreatedAt ? formatRecallTimestamp(res.messageCreatedAt) : undefined
    }
  }

  async getSessionModelInfo(vaultId: string, sessionId: string) {
    const scoped = String(vaultId ?? this.tryVaultId() ?? '').trim()
    if (!scoped) return null
    const info = await this.recallOps.getSessionInfo(scoped, sessionId)
    if (!info) return null
    return { providerId: info.providerId, modelId: info.modelId }
  }

  // --- ToolSummaryReader 实现 ---

  async readSummary(
    type: string,
    startDateIso: string
  ): Promise<{
    content: string
    generatedAt: string
    endDateIso: string
  } | null> {
    const vaultId = this.tryVaultId()
    if (!vaultId) return null

    const summaryType = type as SummaryRowType
    const datePart = startDateIso.match(/^(\d{4}-\d{2}-\d{2})/)?.[1]
    const targetDate = datePart ? parseDateStr(datePart) : new Date(startDateIso)
    const dayKey = datePart ?? formatLocalDate(targetDate)
    const rows = await this.db
      .select()
      .from(summariesTable)
      .where(
        and(
          eq(summariesTable.vaultId, vaultId),
          eq(summariesTable.type, summaryType),
          eq(summariesTable.startDate, targetDate)
        )
      )
      .limit(1)

    let matched: (typeof rows)[number] | undefined = rows[0]
    if (!matched) {
      const candidates = await this.db
        .select()
        .from(summariesTable)
        .where(and(eq(summariesTable.vaultId, vaultId), eq(summariesTable.type, summaryType)))
      matched = candidates.find((row) => {
        const start = row.startDate instanceof Date ? row.startDate : new Date(row.startDate)
        return formatLocalDate(start) === dayKey
      })
    }

    if (!matched) return null
    return {
      content: matched.content,
      generatedAt: formatLocalDate(matched.generatedAt),
      endDateIso: formatLocalDate(matched.endDate)
    }
  }

  async getAvailableSummaries(type: string, limit: number = 5): Promise<string[]> {
    const vaultId = this.tryVaultId()
    if (!vaultId) return []

    const summaryType = type as SummaryRowType
    const rows = await this.db
      .select({ start: summariesTable.startDate, end: summariesTable.endDate })
      .from(summariesTable)
      .where(and(eq(summariesTable.vaultId, vaultId), eq(summariesTable.type, summaryType)))
      .orderBy(desc(summariesTable.startDate))
      .limit(limit)

    return rows.map((r) => `- ${formatLocalDate(r.start)} ~ ${formatLocalDate(r.end)}`)
  }

  async listAllSummaries(): Promise<
    Array<{
      type: string
      startDate: Date
      endDate: Date
    }>
  > {
    const vaultId = this.tryVaultId()
    if (!vaultId) return []

    const rows = await this.db
      .select()
      .from(summariesTable)
      .where(eq(summariesTable.vaultId, vaultId))

    return rows.map((row) => ({
      type: String(row.type),
      startDate: row.startDate instanceof Date ? row.startDate : new Date(row.startDate),
      endDate: row.endDate instanceof Date ? row.endDate : new Date(row.endDate)
    }))
  }

  async writeSummary(input: {
    type: string
    startDate: Date
    endDate: Date
    content: string
  }): Promise<{ ok: true } | { ok: false; message: string }> {
    const vaultId = this.tryVaultId()
    if (!vaultId) {
      return { ok: false, message: 'No active vault ID available for writing summary.' }
    }

    const summaryType = input.type as SummaryRowType
    try {
      const dayKey = formatLocalDate(input.startDate)
      const existingRows = await this.db
        .select()
        .from(summariesTable)
        .where(and(eq(summariesTable.vaultId, vaultId), eq(summariesTable.type, summaryType)))
      const sameDay = existingRows.find((row) => {
        const start = row.startDate instanceof Date ? row.startDate : new Date(row.startDate)
        return formatLocalDate(start) === dayKey
      })

      const now = new Date()
      if (sameDay?.id != null) {
        await this.db
          .update(summariesTable)
          .set({
            startDate: input.startDate,
            endDate: input.endDate,
            content: input.content,
            generatedAt: now,
            updatedAt: now
          })
          .where(eq(summariesTable.id, sameDay.id))
      } else {
        await this.db
          .insert(summariesTable)
          .values({
            vaultId,
            type: summaryType,
            startDate: input.startDate,
            endDate: input.endDate,
            content: input.content,
            generatedAt: now
          })
          .onConflictDoUpdate({
            target: [
              summariesTable.vaultId,
              summariesTable.type,
              summariesTable.startDate,
              summariesTable.endDate
            ],
            set: {
              content: input.content,
              generatedAt: now,
              updatedAt: now
            }
          })
      }
      return { ok: true }
    } catch (e) {
      return {
        ok: false,
        message: e instanceof Error ? e.message : String(e)
      }
    }
  }
}
