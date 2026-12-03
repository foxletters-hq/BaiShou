import type { AssistantRepository, InsertAssistantInput } from '@baishou/database'
import {
  deriveLegacyVaultId,
  isSessionColdShardFileName,
  logger,
  normalizeAssistantKind,
  type AssistantKind
} from '@baishou/shared'
import * as path from '../fs/path.util'
import { emitDomainMutation } from '../events'
import type { AssistantFileService } from './assistant-file.service'
import { cloneAndPersistSessionCopy } from './assistant-session-copy.helper'
import {
  normalizeDiskAssistantRecord,
  toPersistedAssistantAvatarPath
} from './assistant-persist.util'

export interface ImportableAssistantItem {
  id: string
  name: string
  emoji: string
  avatarPath: string | null
  description: string | null
  systemPrompt: string | null
  customSystemPrompt: string | null
  isDefault: boolean
  assistantKind?: AssistantKind | null
  sortOrder?: number
  sourceVaultId: string
  sourceVaultName: string
  sessionCount: number
}

export interface ImportAssistantsOptions {
  targetVaultId?: string | null
  targetVaultName?: string | null
  selected: Array<{
    assistantId: string
    sourceVaultId: string
    sourceVaultName: string
  }>
  includeSessions?: boolean
  sessionRepo?: {
    upsertSession(input: any): Promise<void>
    upsertAggregate?(aggregate: any): Promise<void>
  }
}

export interface ImportAssistantsResult {
  importedAssistantsCount: number
  importedSessionsCount: number
  createdAssistantIds: string[]
}

export async function listImportableAssistantsAcrossVaultsImpl(
  deps: {
    repo: AssistantRepository
    fileService: AssistantFileService
    currentVaultId: string | null
  },
  options?: {
    currentVaultId?: string | null
    allVaults?: Array<{ id: string; name: string }>
  }
): Promise<ImportableAssistantItem[]> {
  const { repo, fileService, currentVaultId } = deps
  const vaultNameById = new Map<string, string>()
  const vaultIdByName = new Map<string, string>()

  if (options?.allVaults) {
    for (const v of options.allVaults) {
      if (v.id) vaultNameById.set(v.id, v.name)
      if (v.name) vaultIdByName.set(v.name, v.id)
    }
  }

  const allDbAssistants = await repo.findAllAcrossVaults()
  const candidates = new Map<string, any>()

  for (const item of allDbAssistants) {
    if (currentVaultId && item.vaultId === currentVaultId) continue
    const key = `${item.vaultId}_${item.id}`
    candidates.set(key, item)
  }

  if (options?.allVaults) {
    const otherVaultNames = options.allVaults
      .filter((v) => !currentVaultId || v.id !== currentVaultId)
      .map((v) => v.name)
    const diskFiles =
      (await fileService.listAssistantsAcrossVaults(otherVaultNames).catch(() => [])) || []

    for (const diskItem of diskFiles) {
      const vaultId =
        vaultIdByName.get(diskItem.vaultName) || deriveLegacyVaultId(diskItem.vaultName)
      if (currentVaultId && vaultId === currentVaultId) continue
      const key = `${vaultId}_${diskItem.id}`
      if (!candidates.has(key)) {
        const raw = await fileService.readAssistant(diskItem.id, diskItem.vaultName)
        const normalized = normalizeDiskAssistantRecord(raw)
        if (normalized?.id && normalized.name) {
          candidates.set(key, { ...normalized, vaultId })
        }
      }
    }
  }

  const results: ImportableAssistantItem[] = []
  for (const item of candidates.values()) {
    const sourceVaultId = item.vaultId
    const sourceVaultName =
      vaultNameById.get(sourceVaultId) ||
      (sourceVaultId.startsWith('vlt_') ? 'Personal' : sourceVaultId)
    const sessionCount = await repo.countSessionsByAssistant(item.id, sourceVaultId)

    results.push({
      id: item.id,
      name: item.name,
      emoji: item.emoji || '✨',
      avatarPath: item.avatarPath
        ? (toPersistedAssistantAvatarPath(item.avatarPath) ?? null)
        : null,
      description: item.description || null,
      systemPrompt: item.systemPrompt || null,
      customSystemPrompt: item.customSystemPrompt || null,
      isDefault: Boolean(item.isDefault),
      assistantKind: normalizeAssistantKind(item.assistantKind),
      sortOrder: item.sortOrder ?? 0,
      sourceVaultId,
      sourceVaultName,
      sessionCount
    })
  }

  return results
}

export async function importAssistantsFromOtherVaultsImpl(
  deps: {
    repo: AssistantRepository
    fileService: AssistantFileService
    targetVaultId: string
  },
  options: ImportAssistantsOptions
): Promise<ImportAssistantsResult> {
  const { repo, fileService, targetVaultId } = deps
  const targetVaultName = options.targetVaultName?.trim() || 'Personal'
  const fileSystem = fileService.getFileSystem()
  const pathProvider = fileService.getPathProvider()

  const targetVaultDir = await pathProvider.getVaultDirectory(targetVaultName)
  const targetAssistantsDir = path.join(targetVaultDir, 'Assistants')
  const targetAttachmentsDir = path.join(targetVaultDir, 'Attachments')
  const targetSessionsDir = path.join(targetVaultDir, 'Sessions')

  await fileSystem.mkdir(targetAssistantsDir, { recursive: true })
  await fileSystem.mkdir(targetAttachmentsDir, { recursive: true })
  if (options.includeSessions) {
    await fileSystem.mkdir(targetSessionsDir, { recursive: true })
  }

  const targetLatte = await repo.findById('latte', targetVaultId)
  const result: ImportAssistantsResult = {
    importedAssistantsCount: 0,
    importedSessionsCount: 0,
    createdAssistantIds: []
  }

  for (const selectedItem of options.selected) {
    const { assistantId, sourceVaultId, sourceVaultName } = selectedItem
    let sourceAssistant = await repo.findById(assistantId, sourceVaultId)
    if (!sourceAssistant) {
      const raw = await fileService.readAssistant(assistantId, sourceVaultName)
      sourceAssistant = normalizeDiskAssistantRecord(raw) as any
    }

    if (!sourceAssistant) {
      logger.warn('[AssistantManager] 迁入跳过：源伙伴不存在', selectedItem)
      continue
    }

    let targetId = assistantId
    let finalIsDefault = false
    const finalKind: AssistantKind = normalizeAssistantKind(sourceAssistant.assistantKind)

    if (assistantId === 'latte') {
      if (targetLatte) {
        targetId = `ast_migrated_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        finalIsDefault = false
      } else {
        targetId = 'latte'
        finalIsDefault = true
      }
    } else {
      const existing = await repo.findById(assistantId, targetVaultId)
      if (existing) {
        targetId = `ast_migrated_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      } else {
        targetId = assistantId
      }
      finalIsDefault = false
    }

    const finalAvatarPath = sourceAssistant.avatarPath ?? null
    if (
      finalAvatarPath &&
      typeof finalAvatarPath === 'string' &&
      finalAvatarPath.startsWith('avatars/')
    ) {
      try {
        const srcVaultDir = await pathProvider.getVaultDirectory(sourceVaultName)
        const srcAvatarFile = path.join(srcVaultDir, 'Attachments', finalAvatarPath)
        const destAvatarFile = path.join(targetAttachmentsDir, finalAvatarPath)

        if (await fileSystem.exists(srcAvatarFile)) {
          await fileSystem.mkdir(path.dirname(destAvatarFile), { recursive: true })
          if (!(await fileSystem.exists(destAvatarFile))) {
            await fileSystem.copyFile(srcAvatarFile, destAvatarFile)
          }
        }
      } catch (copyErr) {
        logger.warn('[AssistantManager] 迁入伙伴头像复制失败，保留路径引用:', copyErr as Error)
      }
    }

    const persistedAvatar = finalAvatarPath
      ? toPersistedAssistantAvatarPath(finalAvatarPath)
      : undefined

    const insertData: InsertAssistantInput = {
      id: targetId,
      vaultId: targetVaultId,
      name: sourceAssistant.name,
      emoji: sourceAssistant.emoji || '✨',
      description: sourceAssistant.description ?? undefined,
      avatarPath: persistedAvatar ?? undefined,
      systemPrompt: sourceAssistant.systemPrompt ?? undefined,
      customSystemPrompt: sourceAssistant.customSystemPrompt ?? undefined,
      isDefault: finalIsDefault,
      isPinned: Boolean(sourceAssistant.isPinned),
      contextWindow: sourceAssistant.contextWindow ?? undefined,
      providerId: sourceAssistant.providerId ?? undefined,
      modelId: sourceAssistant.modelId ?? undefined,
      compressTokenThreshold: sourceAssistant.compressTokenThreshold ?? undefined,
      compressKeepTurns: sourceAssistant.compressKeepTurns ?? undefined,
      assistantKind: finalKind,
      sortOrder: sourceAssistant.sortOrder ?? 0
    }

    await repo.create(insertData)
    await fileService.writeAssistant(
      targetId,
      {
        ...insertData,
        isDefault: finalIsDefault,
        assistantKind: finalKind
      },
      targetVaultName
    )

    result.importedAssistantsCount++
    result.createdAssistantIds.push(targetId)

    if (options.includeSessions) {
      try {
        const srcVaultDir = await pathProvider.getVaultDirectory(sourceVaultName)
        const srcSessionsDir = path.join(srcVaultDir, 'Sessions')
        const srcAttachmentsDir = path.join(srcVaultDir, 'Attachments')

        if (await fileSystem.exists(srcSessionsDir)) {
          const sessionFiles = await fileSystem.readdir(srcSessionsDir).catch(() => [])
          let copySequence = 0

          for (const file of sessionFiles) {
            if (!file.endsWith('.json') || isSessionColdShardFileName(file)) continue
            const srcSessionPath = path.join(srcSessionsDir, file)
            try {
              const rawContent = await fileSystem.readFile(srcSessionPath, 'utf8')
              const parsed = JSON.parse(rawContent)
              const sess = parsed?.session ?? parsed
              const currentSessionAssistantId = sess?.assistantId

              const isMatch =
                currentSessionAssistantId === assistantId ||
                (assistantId === 'latte' &&
                  (currentSessionAssistantId === 'default' || !currentSessionAssistantId))

              if (!isMatch) continue

              const originalSessionId = (sess?.id || file.replace(/\.json$/i, '')).trim()
              const cloned = await cloneAndPersistSessionCopy({
                fileSystem,
                srcSessionsDir,
                srcAttachmentsDir,
                targetSessionsDir,
                targetAttachmentsDir,
                targetVaultId,
                targetVaultName,
                targetAssistantId: targetId,
                originalSessionId,
                parsedMainJson: parsed,
                sequence: ++copySequence
              })

              if (options.sessionRepo) {
                if (typeof options.sessionRepo.upsertAggregate === 'function') {
                  await options.sessionRepo.upsertAggregate(cloned.aggregate)
                } else {
                  await options.sessionRepo.upsertSession({
                    id: cloned.newSessionId,
                    title: sess?.title || '新对话',
                    vaultId: targetVaultId,
                    assistantId: targetId,
                    systemPrompt: sess?.systemPrompt,
                    providerId: sess?.providerId || 'default',
                    modelId: sess?.modelId || 'default'
                  })
                }
              }

              result.importedSessionsCount++
            } catch (sessionErr) {
              logger.warn(`[AssistantManager] 复制会话 ${file} 失败:`, sessionErr as Error)
            }
          }
        }
      } catch (sessMigrateErr) {
        logger.warn('[AssistantManager] 扫描源会话目录失败:', sessMigrateErr as Error)
      }
    }
  }

  emitDomainMutation({
    domain: 'settings',
    action: 'update',
    meta: { key: 'assistants_imported' },
    reason: 'assistant-import'
  })

  return result
}
