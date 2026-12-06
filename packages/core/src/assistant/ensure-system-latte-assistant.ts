import {
  DEFAULT_LATTE_ASSISTANT_ID,
  LATTE_MEMORY_DEFAULTS_VERSION,
  SYSTEM_LATTE_ASSISTANT_ID,
  getSystemLatteAssistantSeed,
  isFactoryLatteAssistantName,
  isFactoryLatteAssistantSystemPrompt,
  isLegacyFactoryLatteMemoryConfig,
  logger
} from '@baishou/shared'
import type { AssistantManagerService } from './assistant-manager.service'

function shouldUpgradeToFactoryLattePrompt(input: {
  name?: string | null
  systemPrompt?: string | null
}): boolean {
  const prompt = input.systemPrompt?.trim() ?? ''
  if (!isFactoryLatteAssistantSystemPrompt(prompt)) {
    return false
  }
  // 用户已改名（如自定义昵称）：视为用户自定义伙伴，不再用出厂模板覆盖其提示词
  if (!isFactoryLatteAssistantName(input.name)) {
    return false
  }
  return true
}

export type EnsureSystemLatteResult = {
  created: boolean
  assistantId: typeof SYSTEM_LATTE_ASSISTANT_ID
}

/**
 * 幂等修复：把本仓仍指向老 default 的会话迁到官方 Latte，并同步写回会话 JSON。
 * 失败返回 null，调用方据此避免在绑定未修好时删除旧伙伴。
 */
async function rebindLegacyDefaultSessions(
  assistantManager: AssistantManagerService,
  vaultId?: string | null
): Promise<string[] | null> {
  try {
    const ids = await assistantManager.rebindSessionsAssistantId(
      DEFAULT_LATTE_ASSISTANT_ID,
      SYSTEM_LATTE_ASSISTANT_ID,
      vaultId
    )
    return Array.isArray(ids) ? ids : []
  } catch (e) {
    logger.warn('[Assistant] 历史会话从 default 迁移到 latte 失败（下次启动重试）:', {
      vaultId: vaultId ?? null,
      error: e instanceof Error ? e.message : String(e)
    })
    return null
  }
}

/**
 * 幂等升级系统 Latte 的记忆默认参数（旧版 20/6w/3轮 或 -1/15w/3轮 → v2 -1/20w/6轮）：
 * - 若磁盘已标记 memoryDefaultsVersion >= 2，则说明已完成评估，绝不覆盖用户手动回调；
 * - 若尚未标记且伙伴名称仍为出厂默认、记忆三元组严格命中旧版出厂值，则平滑升级至新默认值；
 * - 若尚未标记但用户已自行改过记忆参数，则保留原值并写入 v2 版本标记。
 */
async function upgradeLegacyFactoryLatteMemoryIfNeeded(
  assistantManager: AssistantManagerService,
  existing: {
    name?: string | null
    contextWindow?: number | null
    compressTokenThreshold?: number | null
    compressKeepTurns?: number | null
  },
  seed: ReturnType<typeof getSystemLatteAssistantSeed>,
  vaultId?: string | null
): Promise<void> {
  const currentVersion =
    typeof assistantManager.getMemoryDefaultsVersion === 'function'
      ? await assistantManager.getMemoryDefaultsVersion(SYSTEM_LATTE_ASSISTANT_ID)
      : 0

  if (currentVersion >= LATTE_MEMORY_DEFAULTS_VERSION) {
    return
  }

  const hasExplicitMemoryFields =
    existing.contextWindow !== undefined ||
    existing.compressTokenThreshold !== undefined ||
    existing.compressKeepTurns !== undefined

  if (isFactoryLatteAssistantName(existing.name) && isLegacyFactoryLatteMemoryConfig(existing)) {
    await assistantManager.update(SYSTEM_LATTE_ASSISTANT_ID, {
      contextWindow: seed.contextWindow,
      compressTokenThreshold: seed.compressTokenThreshold,
      compressKeepTurns: seed.compressKeepTurns
    })
  }

  if (hasExplicitMemoryFields && typeof assistantManager.markMemoryDefaultsVersion === 'function') {
    try {
      await assistantManager.markMemoryDefaultsVersion(
        SYSTEM_LATTE_ASSISTANT_ID,
        LATTE_MEMORY_DEFAULTS_VERSION,
        vaultId
      )
    } catch (e) {
      logger.warn('[Assistant] Latte 记忆默认参数版本标记写盘失败（非阻塞）:', {
        vaultId: vaultId ?? null,
        error: e instanceof Error ? e.message : String(e)
      })
    }
  }
}

/**
 * 确保当前工作区存在系统官方伙伴 Latte（id=latte）：
 * - 已存在则幂等返回；用户自定义人设与自定义记忆参数一律保留，仅把可识别的出厂人设与旧出厂记忆参数升级到当前版本；
 * - 若存在老版本出厂默认伙伴（id=default），将其平滑升级为官方伙伴（id=latte）；
 * - 缺失且无旧出厂伙伴（新仓）则新建；仅当仓内尚无任何 isDefault 时设为默认。
 */
export async function ensureSystemLatteAssistant(
  assistantManager: AssistantManagerService,
  locale?: string,
  vaultId?: string | null
): Promise<EnsureSystemLatteResult> {
  const existing = await assistantManager.findById(SYSTEM_LATTE_ASSISTANT_ID, vaultId)
  if (existing) {
    const seed = getSystemLatteAssistantSeed(locale)
    if (shouldUpgradeToFactoryLattePrompt(existing)) {
      if ((existing.systemPrompt ?? '') !== seed.systemPrompt) {
        await assistantManager.update(SYSTEM_LATTE_ASSISTANT_ID, {
          systemPrompt: seed.systemPrompt
        })
      }
    }

    await upgradeLegacyFactoryLatteMemoryIfNeeded(assistantManager, existing, seed, vaultId)

    if (typeof assistantManager.syncToDisk === 'function') {
      try {
        await assistantManager.syncToDisk(SYSTEM_LATTE_ASSISTANT_ID)
      } catch (e) {
        logger.warn('[Assistant] Latte 伙伴 JSON 落盘自愈失败（非阻塞）:', {
          vaultId: vaultId ?? null,
          error: e instanceof Error ? e.message : String(e)
        })
      }
    }
    await rebindLegacyDefaultSessions(assistantManager, vaultId)
    return { created: false, assistantId: SYSTEM_LATTE_ASSISTANT_ID }
  }

  // 平滑升级：若存在老版本的 default 伙伴，升级合并为官方 latte 助手
  const legacyDefault = await assistantManager.findById(DEFAULT_LATTE_ASSISTANT_ID, vaultId)
  if (legacyDefault) {
    const seed = getSystemLatteAssistantSeed(locale)
    const legacyNameIsFactory = isFactoryLatteAssistantName(legacyDefault.name)
    const legacyPromptIsFactory = shouldUpgradeToFactoryLattePrompt(legacyDefault)
    const upgradeLegacyMemory =
      legacyNameIsFactory && isLegacyFactoryLatteMemoryConfig(legacyDefault)

    await assistantManager.create({
      id: SYSTEM_LATTE_ASSISTANT_ID,
      name: legacyNameIsFactory ? seed.name : legacyDefault.name || seed.name,
      description: legacyDefault.description || (legacyNameIsFactory ? seed.description : ''),
      avatarPath: legacyDefault.avatarPath || seed.avatarPath,
      systemPrompt: legacyPromptIsFactory
        ? seed.systemPrompt
        : legacyDefault.systemPrompt || seed.systemPrompt,
      customSystemPrompt: legacyDefault.customSystemPrompt ?? '',
      isDefault: legacyDefault.isDefault ?? true,
      isPinned: legacyDefault.isPinned ?? false,
      contextWindow: upgradeLegacyMemory
        ? seed.contextWindow
        : (legacyDefault.contextWindow ?? seed.contextWindow),
      compressTokenThreshold: upgradeLegacyMemory
        ? seed.compressTokenThreshold
        : (legacyDefault.compressTokenThreshold ?? seed.compressTokenThreshold),
      compressKeepTurns: upgradeLegacyMemory
        ? seed.compressKeepTurns
        : (legacyDefault.compressKeepTurns ?? seed.compressKeepTurns),
      compressModelContextWindow: legacyDefault.compressModelContextWindow,
      compressPreserveRecentTokens: legacyDefault.compressPreserveRecentTokens,
      compressSystemPrompt: legacyDefault.compressSystemPrompt,
      providerId: legacyDefault.providerId,
      modelId: legacyDefault.modelId,
      emoji: legacyDefault.emoji ?? undefined,
      emojiGroupId: legacyDefault.emojiGroupId,
      emojiEnabled: legacyDefault.emojiEnabled,
      emojiGroupIds: legacyDefault.emojiGroupIds,
      sortOrder: legacyDefault.sortOrder ?? 0,
      assistantKind: 'companion',
      ...(vaultId ? { vaultId } : {})
    })

    const rebound = await rebindLegacyDefaultSessions(assistantManager, vaultId)

    if (rebound !== null) {
      try {
        await assistantManager.delete(DEFAULT_LATTE_ASSISTANT_ID, vaultId)
      } catch (e) {
        logger.warn('[Assistant] 清理旧 default 伙伴失败（非阻塞，下次启动重试）:', {
          vaultId: vaultId ?? null,
          error: e instanceof Error ? e.message : String(e)
        })
      }
    } else {
      logger.warn('[Assistant] 会话绑定迁移失败，暂不删除旧 default 伙伴，避免历史会话失联', {
        vaultId: vaultId ?? null
      })
    }

    return { created: true, assistantId: SYSTEM_LATTE_ASSISTANT_ID }
  }

  const assistants = await assistantManager.findAll()
  const hasDefault = assistants.some((a) => a.isDefault)
  const seed = getSystemLatteAssistantSeed(locale)

  await assistantManager.create({
    id: SYSTEM_LATTE_ASSISTANT_ID,
    ...seed,
    isDefault: !hasDefault,
    ...(vaultId ? { vaultId } : {})
  })

  await rebindLegacyDefaultSessions(assistantManager, vaultId)

  return { created: true, assistantId: SYSTEM_LATTE_ASSISTANT_ID }
}
