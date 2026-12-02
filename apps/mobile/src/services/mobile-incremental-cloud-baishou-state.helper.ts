import i18n from 'i18next'
import {
  resolveContiguousBaiShouCloudHeadRevision,
  type S3SyncConfig,
  type SyncManifest
} from '@baishou/shared'
import type { IncrementalCloudOpsHost } from './mobile-incremental-cloud-ops.types'
import { mobileBaiShouCloudSessionStore } from './mobile-baishou-cloud-session.store'

export function tryResolveBaiShouCloudMobileDekHex(config: S3SyncConfig): string | null {
  const session = mobileBaiShouCloudSessionStore.peekCached()
  const dekHex = (config.cloudDekHex || session.dekHex || config.secretKey || '')
    .trim()
    .toLowerCase()
  return /^[0-9a-f]{64}$/.test(dekHex) ? dekHex : null
}

export function resolveBaiShouCloudMobileDekHex(config: S3SyncConfig): string {
  const dekHex = tryResolveBaiShouCloudMobileDekHex(config)
  if (!dekHex) {
    throw new Error(
      i18n.t(
        'official_cloud.err_mobile_dek_locked',
        '白守云端到端加密主密钥尚未解锁，请先输入同步主密码或恢复密钥解锁'
      )
    )
  }
  return dekHex
}

const fallbackRevisionsByHost = new WeakMap<object, Map<string, number>>()
const fallbackCommittedHeadsByHost = new WeakMap<object, Set<number>>()

export function getCloudFileRevisions(host: IncrementalCloudOpsHost): Map<string, number> {
  if (host.cloudFileRevisions) return host.cloudFileRevisions
  let map = fallbackRevisionsByHost.get(host)
  if (!map) {
    map = new Map<string, number>()
    fallbackRevisionsByHost.set(host, map)
  }
  return map
}

export function getCommittedHeadRevisions(host: IncrementalCloudOpsHost): Set<number> {
  if (host.cloudCommittedHeadRevisions) return host.cloudCommittedHeadRevisions
  let set = fallbackCommittedHeadsByHost.get(host)
  if (!set) {
    set = new Set<number>()
    fallbackCommittedHeadsByHost.set(host, set)
  }
  return set
}

export function seedCloudFileRevisionsFromManifest(
  host: IncrementalCloudOpsHost,
  manifest?: SyncManifest | null
): Map<string, number> {
  const revisions = getCloudFileRevisions(host)
  revisions.clear()
  if (!manifest?.files) return revisions
  for (const [relPath, entry] of Object.entries(manifest.files)) {
    if (typeof entry?.revision === 'number' && Number.isFinite(entry.revision)) {
      revisions.set(relPath, entry.revision)
    }
  }
  return revisions
}

export function resetBaiShouCloudHeadTracker(
  host: IncrementalCloudOpsHost,
  baseHeadRevision: number | undefined
): void {
  host.cloudSessionBaseHeadRevision = baseHeadRevision
  getCommittedHeadRevisions(host).clear()
  host.cloudLatestHeadRevision = baseHeadRevision
}

export function recordBaiShouCloudCommittedHeadRevision(
  host: IncrementalCloudOpsHost,
  headRevision: number | undefined
): void {
  const committed = getCommittedHeadRevisions(host)
  if (typeof headRevision === 'number' && Number.isFinite(headRevision) && headRevision > 0) {
    committed.add(Math.trunc(headRevision))
  }
  const resolved = resolveContiguousBaiShouCloudHeadRevision({
    baselineHeadRevision: host.cloudSessionBaseHeadRevision,
    committedHeadRevisions: committed
  })
  if (resolved.headRevision !== undefined) {
    host.cloudLatestHeadRevision = resolved.headRevision
  }
  if (resolved.hasRemoteGap) {
    console.warn(
      `[BaiShouCloud] Mobile concurrent remote headRevision gap detected (contiguous=${resolved.headRevision}, committed=${headRevision}); keeping contiguous cursor so next sync pulls interleaved remote changes.`
    )
  }
}

export function seedBaiShouCloudStateFromManifest(
  host: IncrementalCloudOpsHost,
  manifest?: SyncManifest | null
): void {
  seedCloudFileRevisionsFromManifest(host, manifest)
  resetBaiShouCloudHeadTracker(
    host,
    typeof manifest?.headRevision === 'number' && Number.isFinite(manifest.headRevision)
      ? Math.trunc(manifest.headRevision)
      : undefined
  )
}
