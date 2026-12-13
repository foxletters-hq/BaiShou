import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  USER_PROFILE_SETTINGS_KEY,
  VAULT_CHAT_BACKGROUNDS_KEY,
  VAULT_SETTINGS_OVERRIDES_FILENAME,
  type GlobalModelsConfig
} from '@baishou/shared'
import { createNodeFileSystem } from '../../fs/create-node-file-system'
import { SettingsFileService } from '../settings-file.service'
import { SettingsManagerService } from '../settings-manager.service'

function createInMemorySettingsRepo() {
  const store = new Map<string, { value: unknown; updatedAt: Date }>()
  return {
    async get<T>(key: string): Promise<T | null> {
      const hit = store.get(key)
      return hit ? (structuredClone(hit.value) as T) : null
    },
    async set<T>(key: string, value: T): Promise<void> {
      store.set(key, { value: structuredClone(value), updatedAt: new Date() })
    },
    async delete(key: string): Promise<void> {
      store.delete(key)
    },
    async getAll(): Promise<Record<string, unknown>> {
      const out: Record<string, unknown> = {}
      for (const [k, v] of store.entries()) out[k] = structuredClone(v.value)
      return out
    },
    async getAllEntriesMeta(): Promise<Record<string, { updatedAt: Date }>> {
      const out: Record<string, { updatedAt: Date }> = {}
      for (const [k, v] of store.entries()) out[k] = { updatedAt: v.updatedAt }
      return out
    }
  }
}

describe('SettingsManagerService unified vault_overrides & per-vault chat background', () => {
  let tempDir: string
  let activeVaultId: string
  let manager: SettingsManagerService

  const baseGlobalModels: GlobalModelsConfig = {
    globalDialogueProviderId: 'openai',
    globalDialogueModelId: 'gpt-4o',
    globalGraphProviderId: 'openai',
    globalGraphModelId: 'gpt-4o-mini',
    globalNamingProviderId: 'openai',
    globalNamingModelId: 'gpt-4o-mini',
    globalSummaryProviderId: 'openai',
    globalSummaryModelId: 'gpt-4o',
    globalEmbeddingProviderId: 'openai',
    globalEmbeddingModelId: 'text-embedding-3-small',
    globalEmbeddingDimension: 1536,
    globalTtsProviderId: 'openai-tts',
    globalTtsModelId: 'tts-1',
    globalTtsProviderConfigs: { 'openai-tts': { apiKey: 'sk-demo-key' } },
    monthlySummarySource: 'weeklies'
  }

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-settings-overrides-'))
    activeVaultId = 'vlt_personal'
    const nodeFs = createNodeFileSystem()
    const pathService = {
      getRootDirectory: async () => tempDir,
      getGlobalSettingsDirectory: async () => path.join(tempDir, '.baishou', 'settings'),
      getActiveVaultPath: async () => path.join(tempDir, 'Personal')
    }
    const fileService = new SettingsFileService(pathService as any, nodeFs)
    manager = new SettingsManagerService(
      createInMemorySettingsRepo() as any,
      fileService,
      () => activeVaultId
    )
    await manager.set('global_models', baseGlobalModels)
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => null)
  })

  it('resolves distinct models per vault via single .baishou/settings/vault_overrides.json while keeping Embedding global', async () => {
    await manager.setVaultModelSlotOverride('dialogue', 'anthropic', 'claude-3-7', {
      reasoningEffort: 'high'
    })

    // Vault A sees overridden dialogue model, global embedding unchanged
    const vaultAModels = await manager.get<GlobalModelsConfig>('global_models')
    expect(vaultAModels?.globalDialogueProviderId).toBe('anthropic')
    expect(vaultAModels?.globalDialogueModelId).toBe('claude-3-7')
    expect(vaultAModels?.reasoningEffortBySlot?.dialogue).toBe('high')
    expect(vaultAModels?.globalEmbeddingModelId).toBe('text-embedding-3-small')

    // Patching global embedding dimension does NOT leak Vault A's Claude override into global
    await manager.patchGlobalModels({ globalEmbeddingDimension: 3072 })
    const rawGlobal = await manager.getGlobal<GlobalModelsConfig>('global_models')
    expect(rawGlobal?.globalDialogueModelId).toBe('gpt-4o')
    expect(rawGlobal?.globalEmbeddingDimension).toBe(3072)

    // Switch to Vault B: automatically falls back to global default with updated dimension
    activeVaultId = 'vlt_work'
    const vaultBModels = await manager.get<GlobalModelsConfig>('global_models')
    expect(vaultBModels?.globalDialogueModelId).toBe('gpt-4o')
    expect(vaultBModels?.globalEmbeddingDimension).toBe(3072)

    // Unified single file on disk contains only Vault A's override
    const overridesFile = path.join(
      tempDir,
      '.baishou',
      'settings',
      VAULT_SETTINGS_OVERRIDES_FILENAME
    )
    const diskJson = JSON.parse(await fs.readFile(overridesFile, 'utf8'))
    expect(diskJson.vault_overrides.vlt_personal.global_models.globalDialogueModelId).toBe(
      'claude-3-7'
    )
    expect(diskJson.vault_overrides.vlt_work).toBeUndefined()

    // Deleting Vault A removes its override and deletes empty vault_overrides.json
    await manager.deleteVaultOverrides('vlt_personal')
    await expect(fs.stat(overridesFile)).rejects.toThrow()
  })

  it('keeps chat backgrounds isolated per vault and excluded from synced disk settings', async () => {
    await manager.set(USER_PROFILE_SETTINGS_KEY, {
      nickname: 'Alice',
      avatarPath: 'avatars/user_avatar_1.webp',
      chatBackgroundPath: null,
      activePersonaId: 'p1',
      personas: { p1: { id: 'p1', facts: {} } }
    })

    activeVaultId = 'vlt_personal'
    await manager.setVaultChatBackground({
      chatBackgroundPath: 'backgrounds/personal_bg.webp',
      chatBackgroundBlur: 6,
      chatBackgroundOverlayOpacity: 25
    })

    activeVaultId = 'vlt_work'
    await manager.setVaultChatBackground({
      chatBackgroundPath: 'backgrounds/work_bg.webp',
      chatBackgroundBlur: 0,
      chatBackgroundOverlayOpacity: 40
    })

    const workProfile = await manager.get<any>(USER_PROFILE_SETTINGS_KEY)
    expect(workProfile.chatBackgroundPath).toBe('backgrounds/work_bg.webp')
    expect(workProfile.chatBackgroundOverlayOpacity).toBe(40)

    activeVaultId = 'vlt_personal'
    const personalProfile = await manager.get<any>(USER_PROFILE_SETTINGS_KEY)
    expect(personalProfile.chatBackgroundPath).toBe('backgrounds/personal_bg.webp')
    expect(personalProfile.chatBackgroundBlur).toBe(6)

    // Ensure device-local chat backgrounds are NOT written into synced .baishou/settings/*.json
    const settingsDir = path.join(tempDir, '.baishou', 'settings')
    const files = await fs.readdir(settingsDir)
    for (const file of files) {
      const content = await fs.readFile(path.join(settingsDir, file), 'utf8')
      expect(content).not.toContain(VAULT_CHAT_BACKGROUNDS_KEY)
      expect(content).not.toContain('personal_bg.webp')
    }
  })
})
