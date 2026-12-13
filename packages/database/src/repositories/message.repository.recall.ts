import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm'
import {
  classifyPromptAttachmentKind,
  isRealLocalCalendarDate,
  normalizePartData,
  resolveSessionAttachmentFileName,
  sanitizeSessionAttachmentFileName,
  sortAgentMessageParts
} from '@baishou/shared'
import type { AppDatabase } from '../types'
import { withExpoAgentDatabaseLockAndBusyRetry } from '../expo-agent-db.lock'
import { agentMessagesTable } from '../schema/agent-messages'
import { agentPartsTable } from '../schema/agent-parts'
import { agentSessionsTable } from '../schema/agent-sessions'
import { searchSessionMessagesForRecallByKeyword } from './message.repository.recall-search'

export const RECALL_MESSAGE_MAX_CHARS = 4000
export const RECALL_DEFAULT_LIMIT = 10
export const RECALL_MAX_LIMIT = 30
export const RECALL_DEFAULT_CONTEXT_TURNS = 3
export const RECALL_MAX_CONTEXT_TURNS = 10

export interface RecalledSessionInfo {
  sessionId: string
  sessionTitle: string
  providerId: string
  modelId: string
}

export interface RecalledImageAttachment {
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
  createdAt: Date
}

export interface RecalledMessageRow {
  messageId: string
  sessionId: string
  sessionTitle: string
  orderIndex: number
  role: 'user' | 'assistant'
  createdAt: Date
  content: string
  truncated: boolean
  originalLength: number
  imageAttachments: RecalledImageAttachment[]
}

export interface RecallSessionMessagesOptions {
  keyword?: string
  aroundMessageId?: string
  aroundOrderIndex?: number
  contextTurns?: number
  startTime?: string
  endTime?: string
  limit?: number
}

export interface RecallSessionMessagesResult {
  session: RecalledSessionInfo | null
  anchorNotFound?: boolean
  messages: RecalledMessageRow[]
}

export interface ResolveSessionImageResult {
  session: RecalledSessionInfo | null
  attachment: RecalledImageAttachment | null
  messageCreatedAt?: Date
}

function toSafeDate(value: unknown): Date {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return new Date(0)
  return new Date(n < 1e12 ? n * 1000 : n)
}

export function parseLocalRecallTimeBound(
  raw: string | undefined,
  bound: 'start' | 'end'
): Date | 'invalid' | null {
  const trimmed = raw?.trim()
  if (!trimmed) return null
  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?$/)
  if (!m) return 'invalid'

  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (!isRealLocalCalendarDate(`${m[1]}-${m[2]}-${m[3]}`)) return 'invalid'
  if (m[4] === undefined) {
    return bound === 'start'
      ? new Date(year, month - 1, day, 0, 0, 0, 0)
      : new Date(year, month - 1, day, 23, 59, 59, 999)
  }

  const [hour, minute] = [Number(m[4]), Number(m[5])]
  const second = m[6] !== undefined ? Number(m[6]) : bound === 'start' ? 0 : 59
  if (hour > 23 || minute > 59 || second > 59) return 'invalid'
  return new Date(year, month - 1, day, hour, minute, second, bound === 'start' ? 0 : 999)
}

function splitStemAndExt(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf('.')
  return dot <= 0
    ? { stem: name.toLowerCase(), ext: '' }
    : { stem: name.slice(0, dot).toLowerCase(), ext: name.slice(dot).toLowerCase() }
}

export function extractImageAttachmentFromPart(
  sessionId: string,
  messageId: string,
  part: { id: string; type: string; data: unknown; createdAt: unknown }
): RecalledImageAttachment | null {
  const partType = String(part.type ?? '').toLowerCase()
  if (partType !== 'attachment' && partType !== 'image') return null

  const att = normalizePartData(part.data)
  const rawDisplay = String(att.fileName || att.name || '').trim()
  const rawFilePath = typeof att.filePath === 'string' ? att.filePath : undefined
  const rawUrl = typeof att.url === 'string' ? att.url : undefined
  const rawRelPath = typeof att.relativePath === 'string' ? att.relativePath : undefined
  const rawMime = typeof att.mimeType === 'string' ? att.mimeType : undefined

  const sessionFileName =
    resolveSessionAttachmentFileName(sessionId, rawFilePath) ??
    resolveSessionAttachmentFileName(sessionId, rawUrl)

  const classified = classifyPromptAttachmentKind(sessionFileName || rawDisplay, rawMime)
  const isImage =
    partType === 'image' || att.type === 'image' || att.isImage === true || classified.isImage
  if (!isImage) return null

  const safeDisplay = sanitizeSessionAttachmentFileName(rawDisplay)
  const fileName = sessionFileName || safeDisplay || rawDisplay || 'image'

  return {
    partId: part.id,
    messageId,
    sessionId,
    fileName,
    displayName: rawDisplay || fileName,
    filePath: rawFilePath,
    url: rawUrl,
    relativePath: rawRelPath,
    mimeType: rawMime,
    data: typeof att.data === 'string' && att.data.length > 0 ? att.data : undefined,
    createdAt: toSafeDate(part.createdAt)
  }
}

function matchesRequestedImageName(
  att: RecalledImageAttachment,
  requestedBaseName: string
): boolean {
  const targetLower = requestedBaseName.toLowerCase()
  if (att.fileName.toLowerCase() === targetLower || att.displayName.toLowerCase() === targetLower) {
    return true
  }
  const req = splitStemAndExt(requestedBaseName)
  const cand = splitStemAndExt(att.fileName)
  return Boolean(req.ext && cand.ext === req.ext && cand.stem.startsWith(`${req.stem}_`))
}

export class MessageRecallOps {
  constructor(private readonly db: AppDatabase) {}

  private run<T>(fn: () => Promise<T>): Promise<T> {
    return withExpoAgentDatabaseLockAndBusyRetry(this.db, fn, 'high', 'MessageRecallOps')
  }

  async getSessionInfo(
    vaultId?: string | null,
    sessionId?: string | null
  ): Promise<RecalledSessionInfo | null> {
    const scopedVault = String(vaultId ?? '').trim()
    const scopedSession = String(sessionId ?? '').trim()
    if (!scopedVault || !scopedSession) return null
    return this.run(() => this.querySessionInfo(scopedVault, scopedSession))
  }

  private async querySessionInfo(
    vaultId: string,
    sessionId: string
  ): Promise<RecalledSessionInfo | null> {
    const rows = await this.db
      .select({
        id: agentSessionsTable.id,
        title: agentSessionsTable.title,
        providerId: agentSessionsTable.providerId,
        modelId: agentSessionsTable.modelId
      })
      .from(agentSessionsTable)
      .where(and(eq(agentSessionsTable.id, sessionId), eq(agentSessionsTable.vaultId, vaultId)))
      .limit(1)

    const row = rows[0]
    if (!row) return null
    return {
      sessionId: row.id,
      sessionTitle: row.title || '未命名对话',
      providerId: row.providerId,
      modelId: row.modelId
    }
  }

  async recallMessages(
    vaultId: string | null | undefined,
    sessionId: string | null | undefined,
    options: RecallSessionMessagesOptions = {}
  ): Promise<RecallSessionMessagesResult> {
    const scopedVault = String(vaultId ?? '').trim()
    const scopedSession = String(sessionId ?? '').trim()
    if (!scopedVault || !scopedSession) return { session: null, messages: [] }

    return this.run(async () => {
      const session = await this.querySessionInfo(scopedVault, scopedSession)
      if (!session) return { session: null, messages: [] }

      const limit = Math.min(
        RECALL_MAX_LIMIT,
        Math.max(1, Math.floor(options.limit ?? RECALL_DEFAULT_LIMIT))
      )
      const aroundId = options.aroundMessageId?.trim()
      const hasAroundOrder =
        typeof options.aroundOrderIndex === 'number' && Number.isFinite(options.aroundOrderIndex)
      const windowRadius = Math.min(
        RECALL_MAX_CONTEXT_TURNS,
        Math.max(1, Math.floor(options.contextTurns ?? RECALL_DEFAULT_CONTEXT_TURNS))
      )
      const baseFilters = [
        eq(agentMessagesTable.sessionId, scopedSession),
        eq(agentMessagesTable.isSummary, false),
        inArray(agentMessagesTable.role, ['user', 'assistant'])
      ]

      if (aroundId || hasAroundOrder) {
        const anchorRows = await this.db
          .select()
          .from(agentMessagesTable)
          .where(
            and(
              eq(agentMessagesTable.sessionId, scopedSession),
              aroundId
                ? eq(agentMessagesTable.id, aroundId)
                : eq(agentMessagesTable.orderIndex, Math.floor(options.aroundOrderIndex!))
            )
          )
          .orderBy(asc(agentMessagesTable.orderIndex))
          .limit(1)

        const anchor = anchorRows[0]
        if (!anchor) return { session, anchorNotFound: true, messages: [] }

        const [beforeRows, afterRows] = await Promise.all([
          this.db
            .select()
            .from(agentMessagesTable)
            .where(and(...baseFilters, lte(agentMessagesTable.orderIndex, anchor.orderIndex)))
            .orderBy(desc(agentMessagesTable.orderIndex), desc(agentMessagesTable.createdAt))
            .limit(windowRadius + 2),
          this.db
            .select()
            .from(agentMessagesTable)
            .where(and(...baseFilters, gte(agentMessagesTable.orderIndex, anchor.orderIndex)))
            .orderBy(asc(agentMessagesTable.orderIndex), asc(agentMessagesTable.createdAt))
            .limit(windowRadius + 2)
        ])

        const combinedMap = new Map<string, (typeof beforeRows)[number]>()
        for (const r of [...beforeRows.reverse(), ...afterRows]) combinedMap.set(r.id, r)
        const ordered = [...combinedMap.values()].sort(
          (a, b) =>
            a.orderIndex - b.orderIndex ||
            toSafeDate(a.createdAt).getTime() - toSafeDate(b.createdAt).getTime()
        )
        const anchorIdx = ordered.findIndex((m) => m.id === anchor.id)
        const sliced =
          anchorIdx >= 0
            ? ordered.slice(Math.max(0, anchorIdx - windowRadius), anchorIdx + windowRadius + 1)
            : ordered.slice(0, windowRadius * 2 + 1)
        return { session, messages: await this.hydrateRecalledMessages(session, sliced) }
      }

      const startBound = parseLocalRecallTimeBound(options.startTime, 'start')
      const endBound = parseLocalRecallTimeBound(options.endTime, 'end')
      const timeFilters = [
        ...(startBound && startBound !== 'invalid'
          ? [gte(agentMessagesTable.createdAt, startBound)]
          : []),
        ...(endBound && endBound !== 'invalid' ? [lte(agentMessagesTable.createdAt, endBound)] : [])
      ]

      const keyword = options.keyword?.trim() ?? ''
      if (keyword) {
        const deduped = await searchSessionMessagesForRecallByKeyword({
          db: this.db,
          sessionId: scopedSession,
          keyword,
          baseFilters,
          timeFilters,
          startBound,
          endBound,
          limit
        })
        return { session, messages: await this.hydrateRecalledMessages(session, deduped) }
      }

      const baseRows = await this.db
        .select()
        .from(agentMessagesTable)
        .where(and(...baseFilters, ...timeFilters))
        .orderBy(asc(agentMessagesTable.orderIndex))
        .limit(limit)

      return { session, messages: await this.hydrateRecalledMessages(session, baseRows) }
    })
  }

  async resolveSessionImageAttachment(
    vaultId: string | null | undefined,
    sessionId: string | null | undefined,
    query: { imageFileName?: string; messageId?: string }
  ): Promise<ResolveSessionImageResult> {
    const scopedVault = String(vaultId ?? '').trim()
    const scopedSession = String(sessionId ?? '').trim()
    if (!scopedVault || !scopedSession) return { session: null, attachment: null }

    return this.run(async () => {
      const session = await this.querySessionInfo(scopedVault, scopedSession)
      if (!session) return { session: null, attachment: null }

      const targetMessageId = query.messageId?.trim()
      const requestedName = query.imageFileName?.trim()
      const rows = await this.db
        .select({ part: agentPartsTable, msgCreatedAt: agentMessagesTable.createdAt })
        .from(agentPartsTable)
        .innerJoin(agentMessagesTable, eq(agentPartsTable.messageId, agentMessagesTable.id))
        .where(
          and(
            eq(agentMessagesTable.sessionId, scopedSession),
            ...(targetMessageId ? [eq(agentMessagesTable.id, targetMessageId)] : []),
            inArray(agentPartsTable.type, ['attachment', 'image'])
          )
        )
        .orderBy(desc(agentMessagesTable.orderIndex), asc(agentPartsTable.createdAt))

      for (const row of rows) {
        const extracted = extractImageAttachmentFromPart(
          scopedSession,
          row.part.messageId,
          row.part
        )
        if (!extracted) continue
        if (!requestedName || matchesRequestedImageName(extracted, requestedName)) {
          return {
            session,
            attachment: extracted,
            messageCreatedAt: toSafeDate(row.msgCreatedAt)
          }
        }
      }
      return { session, attachment: null }
    })
  }

  private async hydrateRecalledMessages(
    session: RecalledSessionInfo,
    rawMessages: Array<{ id: string; role: string; orderIndex: number; createdAt: Date }>
  ): Promise<RecalledMessageRow[]> {
    if (rawMessages.length === 0) return []

    const partRows = await this.db
      .select()
      .from(agentPartsTable)
      .where(
        inArray(
          agentPartsTable.messageId,
          rawMessages.map((m) => m.id)
        )
      )
      .orderBy(asc(agentPartsTable.createdAt))

    const partsByMsg = new Map<string, typeof partRows>()
    for (const part of partRows) {
      const list = partsByMsg.get(part.messageId) ?? []
      list.push(part)
      partsByMsg.set(part.messageId, list)
    }

    const hydrated: RecalledMessageRow[] = []
    for (const msg of rawMessages) {
      const rawParts = sortAgentMessageParts(
        (partsByMsg.get(msg.id) ?? []) as Array<{ id: string; type: string; data: unknown }>
      ) as typeof partRows
      const textBlocks: string[] = []
      const imageAttachments: RecalledImageAttachment[] = []

      for (const part of rawParts) {
        if (part.type === 'text') {
          const data = normalizePartData(part.data)
          if (
            data.isReasoning === true ||
            data.isReasoning === 1 ||
            data.isReasoning === 'true' ||
            data.isReasoning === '1'
          ) {
            continue
          }
          const txt = typeof data.text === 'string' ? data.text.trim() : ''
          if (txt) textBlocks.push(txt)
        } else if (part.type === 'attachment' || part.type === 'image') {
          const img = extractImageAttachmentFromPart(session.sessionId, msg.id, part)
          if (img) imageAttachments.push(img)
        }
      }

      const fullText = textBlocks.join('\n').trim()
      if (!fullText && imageAttachments.length === 0) continue

      const originalLength = fullText.length
      const truncated = originalLength > RECALL_MESSAGE_MAX_CHARS
      const content = truncated
        ? `${fullText.slice(0, RECALL_MESSAGE_MAX_CHARS)}...[原文共 ${originalLength} 字，已截断至 ${RECALL_MESSAGE_MAX_CHARS} 字]`
        : fullText

      hydrated.push({
        messageId: msg.id,
        sessionId: session.sessionId,
        sessionTitle: session.sessionTitle,
        orderIndex: msg.orderIndex,
        role: msg.role === 'assistant' ? 'assistant' : 'user',
        createdAt: toSafeDate(msg.createdAt),
        content,
        truncated,
        originalLength,
        imageAttachments
      })
    }
    return hydrated
  }
}
