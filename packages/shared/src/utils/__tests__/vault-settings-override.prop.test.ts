import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { getPbtParams } from '../../__tests__/pbt.helper'
import type { GlobalModelsConfig } from '../../types/settings.types'
import {
  applyVaultChatBackgroundToProfile,
  clearVaultModelSlotOverride,
  mergeVaultSettingsOverrides,
  pruneInvalidVaultModelOverrides,
  resolveEffectiveGlobalModels,
  setVaultModelSlotOverride,
  type VaultModelOverridePatch,
  type VaultOverridableModelSlot,
  type VaultSettingsOverridesMap
} from '../vault-settings-override.util'

const providerIdArb = fc.constantFrom('openai', 'anthropic', 'gemini', 'deepseek', 'siliconflow')
const modelIdArb = fc.constantFrom(
  'gpt-4o',
  'claude-3-7',
  'gemini-2.5-pro',
  'deepseek-r1',
  'qwen-max'
)
const slotArb = fc.constantFrom<VaultOverridableModelSlot>(
  'dialogue',
  'graph',
  'naming',
  'summary',
  'tts'
)
const vaultIdArb = fc.constantFrom('vlt_alpha001', 'vlt_beta0002', 'vlt_gamma003')

const globalModelsArb: fc.Arbitrary<GlobalModelsConfig> = fc.record({
  globalDialogueProviderId: providerIdArb,
  globalDialogueModelId: modelIdArb,
  globalGraphProviderId: providerIdArb,
  globalGraphModelId: modelIdArb,
  globalNamingProviderId: providerIdArb,
  globalNamingModelId: modelIdArb,
  globalSummaryProviderId: providerIdArb,
  globalSummaryModelId: modelIdArb,
  globalEmbeddingProviderId: fc.constantFrom('openai', 'siliconflow'),
  globalEmbeddingModelId: fc.constantFrom('text-embedding-3-small', 'bge-m3'),
  globalEmbeddingDimension: fc.constantFrom(1024, 1536, 3072),
  globalTtsProviderId: fc.constantFrom('openai-tts', 'mimo-tts'),
  globalTtsModelId: fc.constantFrom('tts-1', 'mimo-v1'),
  globalTtsProviderConfigs: fc.constant({
    'openai-tts': { apiKey: 'sk-global-secret', baseUrl: 'https://api.example.com' }
  }),
  monthlySummarySource: fc.constantFrom<'weeklies' | 'diaries'>('weeklies', 'diaries')
})

const modelPatchArb: fc.Arbitrary<VaultModelOverridePatch> = fc.record(
  {
    globalDialogueProviderId: providerIdArb,
    globalDialogueModelId: modelIdArb,
    globalGraphProviderId: providerIdArb,
    globalGraphModelId: modelIdArb,
    globalNamingProviderId: providerIdArb,
    globalNamingModelId: modelIdArb,
    globalSummaryProviderId: providerIdArb,
    globalSummaryModelId: modelIdArb,
    monthlySummarySource: fc.constantFrom<'weeklies' | 'diaries'>('weeklies', 'diaries')
  },
  { requiredKeys: [] }
)

const overridesMapArb: fc.Arbitrary<VaultSettingsOverridesMap> = fc.dictionary(
  vaultIdArb,
  fc.record({
    global_models: modelPatchArb,
    updatedAt: fc
      .integer({ min: 1_700_000_000_000, max: 1_700_005_000_000 })
      .map((ms) => new Date(ms).toISOString())
  }),
  { maxKeys: 3 }
)

describe('vault-settings-override (fast-check property-based)', () => {
  it('resolveEffectiveGlobalModels NEVER lets vault overrides tamper with Embedding or TTS secrets', () => {
    fc.assert(
      fc.property(globalModelsArb, modelPatchArb, (globalModels, patch) => {
        const maliciousPatch = {
          ...patch,
          globalEmbeddingProviderId: 'hacked-provider',
          globalEmbeddingModelId: 'hacked-embedding',
          globalEmbeddingDimension: 9999,
          globalTtsProviderConfigs: { 'openai-tts': { apiKey: 'leaked-key' } }
        } as unknown as VaultModelOverridePatch

        const effective = resolveEffectiveGlobalModels(globalModels, maliciousPatch)

        expect(effective.globalEmbeddingProviderId).toBe(globalModels.globalEmbeddingProviderId)
        expect(effective.globalEmbeddingModelId).toBe(globalModels.globalEmbeddingModelId)
        expect(effective.globalEmbeddingDimension).toBe(globalModels.globalEmbeddingDimension)
        expect(effective.globalTtsProviderConfigs).toEqual(globalModels.globalTtsProviderConfigs)
      }),
      getPbtParams({ numRuns: 120 })
    )
  })

  it('setting then clearing a vault slot override restores global default without disturbing other vaults', () => {
    fc.assert(
      fc.property(
        globalModelsArb,
        slotArb,
        providerIdArb,
        modelIdArb,
        (globalModels, slot, overrideProvider, overrideModel) => {
          let map: VaultSettingsOverridesMap = {}
          map = setVaultModelSlotOverride(map, 'vlt_other', 'dialogue', 'anthropic', 'claude-3-7')
          map = setVaultModelSlotOverride(map, 'vlt_target', slot, overrideProvider, overrideModel)

          const overridden = resolveEffectiveGlobalModels(
            globalModels,
            map['vlt_target']?.global_models
          )
          if (slot === 'dialogue') {
            expect(overridden.globalDialogueProviderId).toBe(overrideProvider)
            expect(overridden.globalDialogueModelId).toBe(overrideModel)
          } else if (slot === 'summary') {
            expect(overridden.globalSummaryProviderId).toBe(overrideProvider)
            expect(overridden.globalSummaryModelId).toBe(overrideModel)
          }

          const cleared = clearVaultModelSlotOverride(map, 'vlt_target', slot)
          const restored = resolveEffectiveGlobalModels(
            globalModels,
            cleared['vlt_target']?.global_models
          )
          expect(restored).toEqual(globalModels)
          expect(cleared['vlt_other']?.global_models?.globalDialogueModelId).toBe('claude-3-7')
        }
      ),
      getPbtParams({ numRuns: 100 })
    )
  })

  it('mergeVaultSettingsOverrides is commutative, idempotent, and preserves independent vault/slot edits', () => {
    fc.assert(
      fc.property(overridesMapArb, overridesMapArb, overridesMapArb, (local, remote, ancestor) => {
        const ab = mergeVaultSettingsOverrides(local, remote, ancestor)
        const ba = mergeVaultSettingsOverrides(remote, local, ancestor)
        expect(ab).toEqual(ba)

        const idem = mergeVaultSettingsOverrides(ab, ab, ancestor)
        expect(idem).toEqual(ab)
      }),
      getPbtParams({ numRuns: 120 })
    )

    // Independent vaults & independent slots within the same vault merge without loss
    const base: VaultSettingsOverridesMap = {}
    const deviceA = setVaultModelSlotOverride(
      setVaultModelSlotOverride(base, 'vlt_shared', 'dialogue', 'anthropic', 'claude-3-7'),
      'vlt_only_a',
      'summary',
      'openai',
      'gpt-4o'
    )
    const deviceB = setVaultModelSlotOverride(
      setVaultModelSlotOverride(base, 'vlt_shared', 'summary', 'gemini', 'gemini-2.5-pro'),
      'vlt_only_b',
      'naming',
      'deepseek',
      'deepseek-r1'
    )

    const merged = mergeVaultSettingsOverrides(deviceA, deviceB, base)
    expect(merged['vlt_shared']?.global_models?.globalDialogueModelId).toBe('claude-3-7')
    expect(merged['vlt_shared']?.global_models?.globalSummaryModelId).toBe('gemini-2.5-pro')
    expect(merged['vlt_only_a']?.global_models?.globalSummaryModelId).toBe('gpt-4o')
    expect(merged['vlt_only_b']?.global_models?.globalNamingModelId).toBe('deepseek-r1')
  })

  it('pruneInvalidVaultModelOverrides removes disabled providers/models while preserving valid ones', () => {
    let map: VaultSettingsOverridesMap = {}
    map = setVaultModelSlotOverride(map, 'vlt_a', 'dialogue', 'openai', 'gpt-4o')
    map = setVaultModelSlotOverride(map, 'vlt_a', 'summary', 'anthropic', 'claude-3-7')

    const { map: pruned, changed } = pruneInvalidVaultModelOverrides(map, [
      { id: 'openai', isEnabled: true, enabledModels: ['gpt-4o'] },
      { id: 'anthropic', isEnabled: false, enabledModels: ['claude-3-7'] }
    ])

    expect(changed).toBe(true)
    expect(pruned['vlt_a']?.global_models?.globalDialogueModelId).toBe('gpt-4o')
    expect(pruned['vlt_a']?.global_models?.globalSummaryModelId).toBeUndefined()
  })

  it('applyVaultChatBackgroundToProfile isolates per-vault background including explicit null clear', () => {
    const globalProfile = {
      nickname: 'Alice',
      chatBackgroundPath: 'backgrounds/legacy.jpg',
      chatBackgroundBlur: 4,
      chatBackgroundOverlayOpacity: 30
    }
    const vaultA = applyVaultChatBackgroundToProfile(globalProfile, {
      chatBackgroundPath: 'backgrounds/vault_a.webp',
      chatBackgroundBlur: 8,
      chatBackgroundOverlayOpacity: 20
    })
    const vaultBCleared = applyVaultChatBackgroundToProfile(globalProfile, {
      chatBackgroundPath: null,
      chatBackgroundBlur: 0,
      chatBackgroundOverlayOpacity: 35
    })
    expect(vaultA.chatBackgroundPath).toBe('backgrounds/vault_a.webp')
    expect(vaultA.chatBackgroundBlur).toBe(8)
    expect(vaultBCleared.chatBackgroundPath).toBeNull()
    expect(globalProfile.chatBackgroundPath).toBe('backgrounds/legacy.jpg')
  })
})
