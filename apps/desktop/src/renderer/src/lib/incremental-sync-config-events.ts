export const INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT = 'baishou:incremental-sync-config-changed'
export const BAISHOU_CLOUD_STATUS_CHANGED_EVENT = 'baishou:official-cloud-status-changed'

export function notifyIncrementalSyncConfigChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT))
  }
}

export function notifyOfficialCloudStatusChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(BAISHOU_CLOUD_STATUS_CHANGED_EVENT))
  }
}
