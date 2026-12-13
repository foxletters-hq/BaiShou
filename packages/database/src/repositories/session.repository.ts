import type { PortableCompressionSnapshot, SessionColdShardMeta } from '@baishou/shared'
import type { AppDatabase } from '../types'
import { SessionAggregateSync } from './session.repository.aggregate'
import { SessionMessageOps } from './session.repository.messages'
import {
  bumpSessionColdPrefixEpoch,
  getMessagesWithPartsByOrderRange,
  getSessionColdPrefixEpoch,
  recordSessionMessageMutationOrderIndex,
  verifyColdShardsAgainstDb,
  type SessionMessageOrderRangeOptions
} from './session.repository.range'
import { SessionCrudOps } from './session.repository.sessions'
import { withExpoAgentDatabaseLockAndBusyRetry } from './session.repository.utils'
import type { ExpoDbLockPriority } from '../expo-agent-db.lock'

export type {
  InsertSessionInput,
  InsertMessageInput,
  InsertPartInput
} from './session.repository.types'
export type { SessionMessageOrderRangeOptions }

export class SessionRepository {
  private readonly crudOps: SessionCrudOps
  private readonly messageOps: SessionMessageOps
  private readonly aggregateSync: SessionAggregateSync
  private readonly lockPriority: ExpoDbLockPriority

  constructor(
    public readonly db: AppDatabase,
    options?: { lockPriority?: ExpoDbLockPriority }
  ) {
    this.crudOps = new SessionCrudOps(db)
    this.messageOps = new SessionMessageOps(db)
    this.aggregateSync = new SessionAggregateSync(db)
    this.lockPriority = options?.lockPriority ?? 'high'
  }

  /**
   * 派生一个共享底层 db 但指定锁优先级的轻量视图（如后台批量同步使用 `'low'`），
   * 让前台 UI 读写在锁竞争时无条件插队。
   */
  withLockPriority(priority: ExpoDbLockPriority): SessionRepository {
    if (priority === this.lockPriority) return this
    return new SessionRepository(this.db, { lockPriority: priority })
  }

  private run<T>(fn: () => Promise<T>, label?: string): Promise<T> {
    return withExpoAgentDatabaseLockAndBusyRetry(this.db, fn, this.lockPriority, label)
  }

  upsertSession(...args: Parameters<SessionCrudOps['upsertSession']>) {
    return this.run(() => this.crudOps.upsertSession(...args), 'SessionRepo.upsertSession')
  }

  insertMessageWithParts(...args: Parameters<SessionMessageOps['insertMessageWithParts']>) {
    return this.run(
      () => this.messageOps.insertMessageWithParts(...args),
      'SessionRepo.insertMessageWithParts'
    )
  }

  replaceMessageParts(...args: Parameters<SessionMessageOps['replaceMessageParts']>) {
    return this.run(async () => {
      const [messageId, sessionId, , billing] = args
      await this.messageOps.replaceMessageParts(...args)
      let targetOrderIndex = billing?.orderIndex
      if (typeof targetOrderIndex !== 'number') {
        const existing = await this.messageOps.getMessageById(messageId)
        targetOrderIndex = existing?.orderIndex
      }
      recordSessionMessageMutationOrderIndex(this.db, sessionId, targetOrderIndex)
    }, 'SessionRepo.replaceMessageParts')
  }

  updateTokenUsage(...args: Parameters<SessionCrudOps['updateTokenUsage']>) {
    return this.run(() => this.crudOps.updateTokenUsage(...args), 'SessionRepo.updateTokenUsage')
  }

  getMessagesBySession(...args: Parameters<SessionMessageOps['getMessagesBySession']>) {
    return this.run(
      () => this.messageOps.getMessagesBySession(...args),
      'SessionRepo.getMessagesBySession'
    )
  }

  /**
   * 按 orderIndex 下界与可选上界精确拉取会话消息（无 2000 条截断），支持单会话数万条消息毫秒级分段读写。
   */
  getMessagesFromOrderIndex(sessionId: string, minOrderIndex: number, maxOrderIndex?: number) {
    return this.run(
      () => getMessagesWithPartsByOrderRange(this.db, sessionId, { minOrderIndex, maxOrderIndex }),
      'SessionRepo.getMessagesFromOrderIndex'
    )
  }

  getMessagesByOrderRange(sessionId: string, options?: SessionMessageOrderRangeOptions) {
    return this.run(
      () => getMessagesWithPartsByOrderRange(this.db, sessionId, options),
      'SessionRepo.getMessagesByOrderRange'
    )
  }

  findAllSessions(...args: Parameters<SessionCrudOps['findAllSessions']>) {
    return this.run(() => this.crudOps.findAllSessions(...args), 'SessionRepo.findAllSessions')
  }

  findAllSessionsAcrossVaults(...args: Parameters<SessionCrudOps['findAllSessionsAcrossVaults']>) {
    return this.run(() => this.crudOps.findAllSessionsAcrossVaults(...args))
  }

  listSessionSyncMetadata() {
    return this.run(
      () => this.crudOps.listSessionSyncMetadata(),
      'SessionRepo.listSessionSyncMetadata'
    )
  }

  updateSessionTitle(...args: Parameters<SessionCrudOps['updateSessionTitle']>) {
    return this.run(() => this.crudOps.updateSessionTitle(...args))
  }

  updateSessionVaultId(...args: Parameters<SessionCrudOps['updateSessionVaultId']>) {
    return this.run(() => this.crudOps.updateSessionVaultId(...args))
  }

  updateSessionDialogueModel(...args: Parameters<SessionCrudOps['updateSessionDialogueModel']>) {
    return this.run(() => this.crudOps.updateSessionDialogueModel(...args))
  }

  getSessionInstructionState(...args: Parameters<SessionCrudOps['getSessionInstructionState']>) {
    return this.run(() => this.crudOps.getSessionInstructionState(...args))
  }

  updateSessionInstructionState(
    ...args: Parameters<SessionCrudOps['updateSessionInstructionState']>
  ) {
    return this.run(() => this.crudOps.updateSessionInstructionState(...args))
  }

  deleteSessions(...args: Parameters<SessionCrudOps['deleteSessions']>) {
    return this.run(async () => {
      await this.crudOps.deleteSessions(...args)
      for (const id of args[0]) {
        bumpSessionColdPrefixEpoch(this.db, id)
      }
    })
  }

  deleteMessage(...args: Parameters<SessionMessageOps['deleteMessage']>) {
    return this.run(async () => {
      await this.messageOps.deleteMessage(...args)
      bumpSessionColdPrefixEpoch(this.db, args[0])
    })
  }

  deleteMessageAndFollowing(...args: Parameters<SessionMessageOps['deleteMessageAndFollowing']>) {
    return this.run(async () => {
      await this.messageOps.deleteMessageAndFollowing(...args)
      bumpSessionColdPrefixEpoch(this.db, args[0])
    })
  }

  listMessageIdsFromMessageAndFollowing(
    ...args: Parameters<SessionMessageOps['listMessageIdsFromMessageAndFollowing']>
  ) {
    return this.run(() => this.messageOps.listMessageIdsFromMessageAndFollowing(...args))
  }

  listMessageIdsAfterOrderIndex(
    ...args: Parameters<SessionMessageOps['listMessageIdsAfterOrderIndex']>
  ) {
    return this.run(() => this.messageOps.listMessageIdsAfterOrderIndex(...args))
  }

  getPartsByMessageIds(...args: Parameters<SessionMessageOps['getPartsByMessageIds']>) {
    return this.run(() => this.messageOps.getPartsByMessageIds(...args))
  }

  getMessageById(...args: Parameters<SessionMessageOps['getMessageById']>) {
    return this.run(() => this.messageOps.getMessageById(...args))
  }

  deleteMessagesAfter(...args: Parameters<SessionMessageOps['deleteMessagesAfter']>) {
    return this.run(async () => {
      await this.messageOps.deleteMessagesAfter(...args)
      bumpSessionColdPrefixEpoch(this.db, args[0])
    })
  }

  updateMessageTextPart(...args: Parameters<SessionMessageOps['updateMessageTextPart']>) {
    return this.run(async () => {
      await this.messageOps.updateMessageTextPart(...args)
      bumpSessionColdPrefixEpoch(this.db)
    })
  }

  upsertCompactionMarker(...args: Parameters<SessionMessageOps['upsertCompactionMarker']>) {
    return this.run(async () => {
      await this.messageOps.upsertCompactionMarker(...args)
      bumpSessionColdPrefixEpoch(this.db, args[0])
    })
  }

  messageHasCompactionMarker(...args: Parameters<SessionMessageOps['messageHasCompactionMarker']>) {
    return this.run(() => this.messageOps.messageHasCompactionMarker(...args))
  }

  clearCompactionMarkersFromOrderIndex(
    ...args: Parameters<SessionMessageOps['clearCompactionMarkersFromOrderIndex']>
  ) {
    return this.run(async () => {
      await this.messageOps.clearCompactionMarkersFromOrderIndex(...args)
      bumpSessionColdPrefixEpoch(this.db, args[0])
    })
  }

  getSessionById(...args: Parameters<SessionCrudOps['getSessionById']>) {
    return this.run(() => this.crudOps.getSessionById(...args))
  }

  togglePin(...args: Parameters<SessionCrudOps['togglePin']>) {
    return this.run(() => this.crudOps.togglePin(...args))
  }

  updatePartsDataFallback(...args: Parameters<SessionCrudOps['updatePartsDataFallback']>) {
    return this.run(async () => {
      await this.crudOps.updatePartsDataFallback(...args)
      bumpSessionColdPrefixEpoch(this.db)
    })
  }

  updatePartsDataById(...args: Parameters<SessionCrudOps['updatePartsDataById']>) {
    return this.run(async () => {
      await this.crudOps.updatePartsDataById(...args)
      bumpSessionColdPrefixEpoch(this.db)
    })
  }

  getSessionAggregate(...args: Parameters<SessionAggregateSync['getSessionAggregate']>) {
    return this.run(
      () => this.aggregateSync.getSessionAggregate(...args),
      'SessionRepo.getSessionAggregate'
    )
  }

  getSessionAggregateFromOrderIndex(
    ...args: Parameters<SessionAggregateSync['getSessionAggregateFromOrderIndex']>
  ) {
    return this.run(
      () => this.aggregateSync.getSessionAggregateFromOrderIndex(...args),
      'SessionRepo.getSessionAggregateFromOrderIndex'
    )
  }

  verifyColdShardsAgainstDb(sessionId: string, shards: readonly SessionColdShardMeta[]) {
    return this.run(() => verifyColdShardsAgainstDb(this.db, sessionId, shards))
  }

  getColdPrefixEpoch(sessionId: string): number {
    return getSessionColdPrefixEpoch(this.db, sessionId)
  }

  upsertAggregate(aggregate: Parameters<SessionAggregateSync['upsertAggregate']>[0]) {
    return this.run(
      () => this.aggregateSync.upsertAggregate(aggregate, { skipInnerBusyRetry: true }),
      'SessionRepo.upsertAggregate'
    )
  }

  beginStreamingAggregateUpsert(
    session: Record<string, unknown>,
    options?: { preserveCreatedAt?: boolean }
  ) {
    return this.run(
      () =>
        this.aggregateSync.beginStreamingAggregateUpsert(session, {
          ...options,
          skipInnerBusyRetry: true
        }),
      'SessionRepo.beginStreamingAggregateUpsert'
    )
  }

  appendStreamingAggregateMessages(
    sessionId: string,
    messages: readonly Record<string, unknown>[]
  ) {
    return this.run(
      () =>
        this.aggregateSync.appendStreamingAggregateMessages(sessionId, messages, {
          skipInnerBusyRetry: true
        }),
      'SessionRepo.appendStreamingAggregateMessages'
    )
  }

  finishStreamingAggregateUpsert(
    sessionId: string,
    snapshots: readonly PortableCompressionSnapshot[]
  ) {
    return this.run(
      () =>
        this.aggregateSync.finishStreamingAggregateUpsert(sessionId, snapshots, {
          skipInnerBusyRetry: true
        }),
      'SessionRepo.finishStreamingAggregateUpsert'
    )
  }
}
