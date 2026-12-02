import {
  formatSessionColdShardFileName,
  normalizeSessionColdShards,
  resolveSessionAttachmentFileName,
  type SessionColdShardMeta
} from '@baishou/shared'
import { mergeColdShardsWithHotMessages } from '../session/session-cold-shard.helper'
import type { IFileSystem } from '../fs/file-system.types'
import { md5Hex } from '../fs/md5'
import * as path from '../fs/path.util'

export interface CloneSessionCopyParams {
  fileSystem: IFileSystem
  srcSessionsDir: string
  srcAttachmentsDir: string
  targetSessionsDir: string
  targetAttachmentsDir: string
  targetVaultId: string
  targetVaultName: string
  targetAssistantId: string
  originalSessionId: string
  parsedMainJson: Record<string, any>
  sequence: number
}

export interface CloneSessionCopyResult {
  newSessionId: string
  /** 合并冷分片后的完整聚合数据，可直接交给 sessionRepo.upsertAggregate 入库 */
  aggregate: {
    session: Record<string, any>
    messages: any[]
    snapshots: any[]
  }
}

function generateUniqueCopyId(prefix: string, sequence: number): string {
  const rand = Math.random().toString(36).slice(2, 8)
  return `${prefix}_${Date.now()}_${sequence}_${rand}`
}

async function allocateUniqueSessionId(
  fileSystem: IFileSystem,
  targetSessionsDir: string,
  sequence: number
): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = generateUniqueCopyId('sess_copy', sequence + attempt)
    const destPath = path.join(targetSessionsDir, `${candidate}.json`)
    if (!(await fileSystem.exists(destPath))) {
      return candidate
    }
  }
  return `${generateUniqueCopyId('sess_copy', sequence)}_${Math.random().toString(36).slice(2, 6)}`
}

function rewriteAttachmentPathForCopiedSession(
  rawPath: string,
  originalSessionId: string,
  newSessionId: string,
  targetAttachmentsDir: string,
  copiedFileNames: Set<string>
): string {
  const fileName = resolveSessionAttachmentFileName(originalSessionId, rawPath)
  if (!fileName) return rawPath
  copiedFileNames.add(fileName)

  const trimmed = rawPath.trim()
  const targetAbs = path.join(targetAttachmentsDir, newSessionId, fileName)
  if (trimmed.startsWith('local-file://')) {
    return `local-file://${targetAbs}`
  }
  if (trimmed.startsWith('file://')) {
    return `file://${targetAbs}`
  }
  if (trimmed.startsWith('/') || /^[A-Za-z]:[\\/]/.test(trimmed)) {
    return targetAbs
  }
  return trimmed.replace(`/${originalSessionId}/`, `/${newSessionId}/`)
}

function clonePartForCopiedSession(
  part: any,
  newMessageId: string,
  originalSessionId: string,
  newSessionId: string,
  targetAttachmentsDir: string,
  copiedFileNames: Set<string>,
  partCounter: { value: number }
): any {
  if (!part || typeof part !== 'object') return part
  const newPartId = generateUniqueCopyId('part_copy', ++partCounter.value)
  const cloned: Record<string, any> = {
    ...part,
    id: newPartId,
    messageId: newMessageId,
    sessionId: newSessionId
  }
  if ('message_id' in cloned) cloned.message_id = newMessageId
  if ('session_id' in cloned) cloned.session_id = newSessionId

  const partType = String(part.type ?? '').toLowerCase()
  if (partType === 'image' || partType === 'attachment') {
    const rawData = part.data
    const isStringData = typeof rawData === 'string'
    let parsedData: Record<string, any> | null = null
    if (isStringData) {
      try {
        const obj = JSON.parse(rawData)
        if (obj && typeof obj === 'object') parsedData = { ...obj }
      } catch {
        parsedData = null
      }
    } else if (rawData && typeof rawData === 'object') {
      parsedData = { ...rawData }
    }

    if (parsedData) {
      let mutated = false
      for (const field of ['filePath', 'url', 'localPath'] as const) {
        if (typeof parsedData[field] === 'string') {
          const rewritten = rewriteAttachmentPathForCopiedSession(
            parsedData[field],
            originalSessionId,
            newSessionId,
            targetAttachmentsDir,
            copiedFileNames
          )
          if (rewritten !== parsedData[field]) {
            parsedData[field] = rewritten
            mutated = true
          }
        }
      }
      if (mutated) {
        cloned.data = isStringData ? JSON.stringify(parsedData) : parsedData
      }
    }
  }

  return cloned
}

function cloneMessagesBatch(
  messages: any[],
  originalSessionId: string,
  newSessionId: string,
  targetAttachmentsDir: string,
  messageIdMap: Map<string, string>,
  copiedFileNames: Set<string>,
  counters: { message: number; part: number }
): any[] {
  return messages.map((msg) => {
    if (!msg || typeof msg !== 'object') return msg
    const oldMsgId = typeof msg.id === 'string' && msg.id.trim() ? msg.id.trim() : null
    const newMsgId = generateUniqueCopyId('msg_copy', ++counters.message)
    if (oldMsgId) {
      messageIdMap.set(oldMsgId, newMsgId)
    }

    const clonedMsg: Record<string, any> = {
      ...msg,
      id: newMsgId,
      sessionId: newSessionId
    }
    if ('session_id' in clonedMsg) clonedMsg.session_id = newSessionId

    if (Array.isArray(msg.parts)) {
      clonedMsg.parts = msg.parts.map((part: any) =>
        clonePartForCopiedSession(
          part,
          newMsgId,
          originalSessionId,
          newSessionId,
          targetAttachmentsDir,
          copiedFileNames,
          {
            get value() {
              return counters.part
            },
            set value(v: number) {
              counters.part = v
            }
          }
        )
      )
    }
    return clonedMsg
  })
}

function remapSnapshots(snapshots: unknown, messageIdMap: Map<string, string>): any[] {
  if (!Array.isArray(snapshots)) return []
  return snapshots.map((snap) => {
    if (!snap || typeof snap !== 'object') return snap
    const rec = snap as Record<string, any>
    const covered =
      typeof rec.coveredUpToMessageId === 'string'
        ? (messageIdMap.get(rec.coveredUpToMessageId) ?? rec.coveredUpToMessageId)
        : rec.coveredUpToMessageId
    const tailStart =
      typeof rec.tailStartMessageId === 'string'
        ? (messageIdMap.get(rec.tailStartMessageId) ?? rec.tailStartMessageId)
        : rec.tailStartMessageId
    return {
      ...rec,
      coveredUpToMessageId: covered,
      tailStartMessageId: tailStart
    }
  })
}

/**
 * 跨小窝安全复制单条历史会话：
 * 1) 始终生成全新的 sessionId / messageId / partId，避免与源小窝在全局主键 SQLite 中碰撞导致“剪切/夺走原会话”；
 * 2) 同步深拷贝冷分片（.part-XXXX.json）、压缩快照消息引用及会话附件，源文件完全不动；
 * 3) 返回合并后的完整聚合数据，供调用方直接 upsertAggregate 写入 SQLite。
 */
export async function cloneAndPersistSessionCopy(
  params: CloneSessionCopyParams
): Promise<CloneSessionCopyResult> {
  const {
    fileSystem,
    srcSessionsDir,
    srcAttachmentsDir,
    targetSessionsDir,
    targetAttachmentsDir,
    targetVaultId,
    targetVaultName,
    targetAssistantId,
    originalSessionId,
    parsedMainJson,
    sequence
  } = params

  const newSessionId = await allocateUniqueSessionId(fileSystem, targetSessionsDir, sequence)
  const messageIdMap = new Map<string, string>()
  const copiedAttachmentFiles = new Set<string>()
  const counters = { message: 0, part: 0 }

  const coldShards = normalizeSessionColdShards(parsedMainJson)
  const remappedShards: SessionColdShardMeta[] = []
  const clonedColdBatches: any[][] = []

  if (coldShards.length > 0) {
    for (const shard of coldShards) {
      const srcShardPath = path.join(srcSessionsDir, shard.fileName)
      const destShardName = formatSessionColdShardFileName(newSessionId, shard.part)
      const destShardPath = path.join(targetSessionsDir, destShardName)
      try {
        const rawShard = await fileSystem.readFile(srcShardPath, 'utf8')
        const shardObj = JSON.parse(rawShard)
        const rawMessages = Array.isArray(shardObj?.messages)
          ? shardObj.messages
          : Array.isArray(shardObj)
            ? shardObj
            : []
        const clonedShardMessages = cloneMessagesBatch(
          rawMessages,
          originalSessionId,
          newSessionId,
          targetAttachmentsDir,
          messageIdMap,
          copiedAttachmentFiles,
          counters
        )
        clonedColdBatches.push(clonedShardMessages)

        const nextShardObj = Array.isArray(shardObj)
          ? clonedShardMessages
          : {
              ...(shardObj && typeof shardObj === 'object' ? shardObj : {}),
              sessionId: newSessionId,
              messages: clonedShardMessages
            }
        const nextShardText = JSON.stringify(nextShardObj)
        await fileSystem.writeFile(destShardPath, nextShardText, 'utf8')
        remappedShards.push({
          ...shard,
          fileName: destShardName,
          md5: md5Hex(nextShardText)
        })
      } catch {
        // 源冷分片缺失时不阻断主会话复制
      }
    }
  }

  const rawHotMessages = Array.isArray(parsedMainJson.messages) ? parsedMainJson.messages : []
  const clonedHotMessages = cloneMessagesBatch(
    rawHotMessages,
    originalSessionId,
    newSessionId,
    targetAttachmentsDir,
    messageIdMap,
    copiedAttachmentFiles,
    counters
  )

  const clonedSnapshots = remapSnapshots(
    parsedMainJson.snapshots ?? parsedMainJson.session?.snapshots,
    messageIdMap
  )

  // 安全拷贝本会话引用的本地附件文件到目标小窝（源附件保留不动）
  if (copiedAttachmentFiles.size > 0) {
    const destSessionAttachDir = path.join(targetAttachmentsDir, newSessionId)
    await fileSystem.mkdir(destSessionAttachDir, { recursive: true }).catch(() => {})
    for (const fileName of copiedAttachmentFiles) {
      const srcFile = path.join(srcAttachmentsDir, originalSessionId, fileName)
      const destFile = path.join(destSessionAttachDir, fileName)
      try {
        if ((await fileSystem.exists(srcFile)) && !(await fileSystem.exists(destFile))) {
          await fileSystem.copyFile(srcFile, destFile)
        }
      } catch {
        // 单附件复制失败不阻断会话复制
      }
    }
  }

  const rawSessionMeta =
    parsedMainJson.session && typeof parsedMainJson.session === 'object'
      ? parsedMainJson.session
      : parsedMainJson
  const clonedSessionMeta: Record<string, any> = {
    ...rawSessionMeta,
    id: newSessionId,
    vaultId: targetVaultId,
    vaultName: targetVaultName,
    assistantId: targetAssistantId
  }

  const nextMainPayload: Record<string, any> = {
    ...parsedMainJson,
    id: newSessionId,
    vaultId: targetVaultId,
    vaultName: targetVaultName,
    assistantId: targetAssistantId,
    session: clonedSessionMeta,
    messages: clonedHotMessages,
    ...(clonedSnapshots.length > 0 ? { snapshots: clonedSnapshots } : {}),
    ...(remappedShards.length > 0 ? { coldShards: remappedShards } : {})
  }
  if (remappedShards.length === 0) {
    delete nextMainPayload.coldShards
  }

  const destMainPath = path.join(targetSessionsDir, `${newSessionId}.json`)
  await fileSystem.writeFile(destMainPath, JSON.stringify(nextMainPayload, null, 2), 'utf8')

  const mergedMessages =
    clonedColdBatches.length > 0
      ? mergeColdShardsWithHotMessages(clonedColdBatches, clonedHotMessages)
      : clonedHotMessages

  return {
    newSessionId,
    aggregate: {
      session: clonedSessionMeta,
      messages: mergedMessages,
      snapshots: clonedSnapshots
    }
  }
}
