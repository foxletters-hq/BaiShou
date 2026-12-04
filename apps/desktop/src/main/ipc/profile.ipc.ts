import { ipcMain } from 'electron'
import type { GraphNodeRawRecord } from '@baishou/core-desktop'
import { UserProfileRepository } from '@baishou/database-desktop'
import {
  applyVaultChatBackgroundToProfile,
  buildGraphSelfPersonAliases,
  deriveLegacyVaultId,
  findGraphSelfPersonHit,
  GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY,
  graphDiaryInstant,
  normalizeGraphAwakenNickname,
  type VaultChatBackgroundConfig
} from '@baishou/shared'
import { getAppDb } from '../db'
import { profileService } from '../services/profile.service'
import { getGraphRawManager, syncGraphPendingIndex } from '../services/raw-data-source.runtime'
import {
  parseProps,
  requireGraphRepo,
  requireVaultId,
  requireVaultName,
  writeVaultId
} from './graph-ipc.context'
import { settingsManager } from './settings.ipc'
import {
  resolveActiveVault,
  resolveActiveVaultId,
  resolveVaultNameById,
  vaultService
} from './vault.ipc'

function createDesktopUserProfileRepo(): UserProfileRepository {
  return new UserProfileRepository(
    getAppDb(),
    () => resolveActiveVaultId(),
    () => deriveLegacyVaultId(resolveActiveVault().name),
    () => vaultService.getAllVaults().map((v) => v.id)
  )
}

export async function syncDesktopSelfPersonNodeOnRename(
  oldNickname: string | null | undefined,
  newNickname: string | null | undefined
): Promise<boolean> {
  const prev = normalizeGraphAwakenNickname(oldNickname)
  const next = normalizeGraphAwakenNickname(newNickname)
  if (!prev || !next || prev === next) return false
  try {
    const repo = requireGraphRepo()
    const vaultId = requireVaultId()
    const vaultName = requireVaultName()
    const hits = await repo.findNodesByNameOrAlias(vaultId, prev, 'person')
    const match = findGraphSelfPersonHit(hits, prev)
    if (!match) return false
    const existing = await repo.getNodeById(match.id, vaultId)
    if (!existing) return false
    const sameNameHits = await repo.findNodesByNameOrAlias(vaultId, next, 'person')
    const hasConflict = sameNameHits.some(
      (row) =>
        row.id !== existing.id && (row.discriminator ?? '') === (existing.discriminator ?? '')
    )
    if (hasConflict) return false
    const now = Date.now()
    const resolvedVaultId = writeVaultId(existing.vaultId)
    const record: GraphNodeRawRecord = {
      id: existing.id,
      schemaVersion: 1,
      vaultId: resolvedVaultId,
      vaultName: resolveVaultNameById(resolvedVaultId) || vaultName,
      nodeType: existing.nodeType || 'person',
      name: next,
      discriminator: existing.discriminator ?? '',
      aliases: buildGraphSelfPersonAliases(existing.aliases, prev, next),
      summary: existing.summary ?? '',
      props: parseProps(existing.propsJson),
      mentionCount: existing.mentionCount ?? 0,
      firstSeenAt: existing.firstSeenAt ?? now,
      lastSeenAt: now,
      origin: 'user',
      shardMonth: existing.shardMonth || graphDiaryInstant(null, now).shardMonth,
      createdAt: existing.createdAt ?? now,
      updatedAt: now,
      deletedAt: null,
      reviewStatus: 'approved'
    }
    await getGraphRawManager().writeRecord(record, { collection: 'nodes' })
    await syncGraphPendingIndex()
    return true
  } catch (e) {
    console.warn('[ProfileIPC] syncDesktopSelfPersonNodeOnRename failed', e)
    return false
  }
}

async function applyProfileSaveAndSync(diff: any) {
  const repo = createDesktopUserProfileRepo()
  const current = await repo.getProfile()
  const oldNickname = current?.nickname

  const hasChatBgMutation =
    diff &&
    typeof diff === 'object' &&
    ('chatBackgroundPath' in diff ||
      'chatBackgroundBlur' in diff ||
      'chatBackgroundOverlayOpacity' in diff)

  const profileDiff = diff && typeof diff === 'object' ? { ...diff } : {}
  const chatBgDraft: Record<string, any> = {}
  if (hasChatBgMutation) {
    if ('chatBackgroundPath' in profileDiff) {
      chatBgDraft.chatBackgroundPath = profileDiff.chatBackgroundPath
      delete profileDiff.chatBackgroundPath
    }
    if ('chatBackgroundBlur' in profileDiff) {
      chatBgDraft.chatBackgroundBlur = profileDiff.chatBackgroundBlur
      delete profileDiff.chatBackgroundBlur
    }
    if ('chatBackgroundOverlayOpacity' in profileDiff) {
      chatBgDraft.chatBackgroundOverlayOpacity = profileDiff.chatBackgroundOverlayOpacity
      delete profileDiff.chatBackgroundOverlayOpacity
    }
    await profileService.processProfileInput(chatBgDraft)
    const existingVaultBg = await settingsManager.getVaultChatBackground()
    const baseBg: VaultChatBackgroundConfig = existingVaultBg ?? {
      chatBackgroundPath: current?.chatBackgroundPath ?? null,
      chatBackgroundBlur: current?.chatBackgroundBlur,
      chatBackgroundOverlayOpacity: current?.chatBackgroundOverlayOpacity
    }
    await settingsManager.setVaultChatBackground({
      ...baseBg,
      ...chatBgDraft
    })
  }

  const hasNonChatBgFields = Object.keys(profileDiff).length > 0
  let savedProfile = current
  if (hasNonChatBgFields || !hasChatBgMutation) {
    const merged = { ...current, ...profileDiff }
    const normalizedGender = merged.gender ?? null
    const updated = {
      ...merged,
      birthday: typeof merged.birthday === 'string' ? merged.birthday.trim() || null : null,
      gender: normalizedGender,
      customGender:
        normalizedGender === 'other' && typeof merged.customGender === 'string'
          ? merged.customGender.trim() || null
          : null,
      showIdentityInProfile: merged.showIdentityInProfile !== false,
      shareIdentityWithCompanion: merged.shareIdentityWithCompanion !== false
    }
    await profileService.processProfileInput(updated)
    await repo.saveProfile(updated)
    if (normalizeGraphAwakenNickname(updated?.nickname)) {
      await settingsManager.set(GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY, true)
    }
    await settingsManager.flushToDisk()
    await syncDesktopSelfPersonNodeOnRename(oldNickname, updated?.nickname)
    savedProfile = await repo.getProfile()
  }

  const activeVaultBg = await settingsManager.getVaultChatBackground()
  const effectiveProfile = savedProfile
    ? applyVaultChatBackgroundToProfile(savedProfile, activeVaultBg)
    : savedProfile
  return await profileService.mapProfileOutput(effectiveProfile)
}

export function registerProfileIPC() {
  ipcMain.handle('profile:get-all', async () => {
    const repo = createDesktopUserProfileRepo()
    const raw = await repo.getProfile()
    const activeVaultBg = await settingsManager.getVaultChatBackground()
    const effective = raw ? applyVaultChatBackgroundToProfile(raw, activeVaultBg) : raw
    return await profileService.mapProfileOutput(effective)
  })

  ipcMain.handle('profile:save', async (_, diff: any) => {
    return await applyProfileSaveAndSync(diff)
  })

  ipcMain.handle('profile:update', async (_, diff: any) => {
    return await applyProfileSaveAndSync(diff)
  })

  ipcMain.handle('profile:pick-avatar', () => profileService.pickAndSaveAvatar())
  ipcMain.handle('profile:pick-background', () => profileService.pickAndSaveBackground())
}
