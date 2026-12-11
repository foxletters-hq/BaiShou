import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Cloud } from 'lucide-react'
import { useToast } from '@baishou/ui'
import {
  createCoalescedSseTrigger,
  SSE_REMOTE_HEAD_DEBOUNCE_MS,
  type BaiShouCloudRealtimeConnectionStatus
} from '@baishou/shared'
import {
  BAISHOU_CLOUD_AUTO_SYNC_TRIGGER_EVENT,
  BAISHOU_CLOUD_PENDING_CHANGES_EVENT,
  BAISHOU_CLOUD_SERVER_UNREACHABLE_EVENT,
  clearDesktopAutoSyncPromptSuppression,
  consumePendingDesktopCloudAutoSyncTrigger,
  shouldNotifyDesktopAuthRevokedToast
} from '../../hooks/official-cloud-sync-guard.helper'
import {
  BAISHOU_CLOUD_AUTO_SYNC_UPDATED_EVENT,
  queueOfficialCloudFollowUpSync,
  type OfficialCloudAutoSyncReason
} from '../../hooks/useOrchestratedSync'
import { useActiveDiaryEditorDirty } from '../../lib/active-diary-editor-sync-bridge'
import { OfficialCloudPillWave, useOfficialCloudPillWave } from './OfficialCloudPillWave'
import styles from './TitleBar.module.css'

interface SyncProgressLike {
  phase?: string
  current?: number
  total?: number
}

interface OfficialCloudTitleBarPillProps {
  isSyncing: boolean
  syncCompleted?: boolean
  progress?: SyncProgressLike | null
  progressPercent?: number | null
  onManualSync: () => void
  onAutoSyncTick: (reason?: OfficialCloudAutoSyncReason) => Promise<unknown>
}

const INITIAL_AUTO_SYNC_DELAY_MS = 1200
const MUTATION_DEBOUNCE_MS = 800
const POST_SYNC_ECHO_GUARD_MS = 1500
const PERIODIC_AUTO_SYNC_INTERVAL_MS = 90_000
const FOREGROUND_WAKE_COOLDOWN_MS = 3_000
const JUST_SYNCED_BADGE_DURATION_MS = 2_500

const AUTO_SYNC_MUTATION_DOMAINS = new Set([
  'diary',
  'summary',
  'settings',
  'vault',
  'assistant',
  'session'
])
const SYNC_ECHO_MUTATION_REASONS = new Set(['diary-watcher-sync-echo', 'summary-watcher-sync-echo'])

function formatShortSyncTime(iso: string | null): string | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  const date = new Date(ms)
  const now = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  const hm = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  ) {
    return hm
  }
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${hm}`
}

export const OfficialCloudTitleBarPill: React.FC<OfficialCloudTitleBarPillProps> = ({
  isSyncing,
  syncCompleted = false,
  progress,
  progressPercent,
  onManualSync,
  onAutoSyncTick
}) => {
  const { t } = useTranslation()
  const toast = useToast()
  const editorDirty = useActiveDiaryEditorDirty()
  const authRevokedText = t(
    'official_cloud.toast_auth_revoked',
    '登录凭证已失效或设备已被移除，请重新登录'
  )
  const authRevokedTextRef = useRef(authRevokedText)
  const toastRef = useRef(toast)
  authRevokedTextRef.current = authRevokedText
  toastRef.current = toast
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null)
  const [hasPendingLocalUpload, setHasPendingLocalUpload] = useState(false)
  const [justSynced, setJustSynced] = useState(false)
  const [realtimeStatus, setRealtimeStatus] = useState<BaiShouCloudRealtimeConnectionStatus>('idle')
  const [isBrowserOnline, setIsBrowserOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  )
  const [syncNetworkFailed, setSyncNetworkFailed] = useState(false)
  const isSyncingRef = useRef(isSyncing)
  const lastSyncEndedAtRef = useRef(0)
  const lastWakeCheckAtRef = useRef(0)
  const highWaterPctRef = useRef(0)
  const pendingMutationSeqRef = useRef(0)
  const syncStartMutationSeqRef = useRef(0)
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sseHeadTriggerRef = useRef<ReturnType<typeof createCoalescedSseTrigger> | null>(null)
  const justSyncedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onAutoSyncTickRef = useRef(onAutoSyncTick)

  useEffect(() => {
    const unsubRevoked = window.api?.baishouCloud?.onAuthRevoked?.(() => {
      if (shouldNotifyDesktopAuthRevokedToast()) {
        toastRef.current.showError(authRevokedTextRef.current)
      }
    })
    return () => {
      unsubRevoked?.()
    }
  }, [])

  useEffect(() => {
    onAutoSyncTickRef.current = onAutoSyncTick
  }, [onAutoSyncTick])

  useEffect(() => {
    if (isSyncing && !isSyncingRef.current) {
      syncStartMutationSeqRef.current = pendingMutationSeqRef.current
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
        debounceTimerRef.current = null
      }
      sseHeadTriggerRef.current?.cancel()
      setJustSynced(false)
      if (justSyncedTimerRef.current) {
        clearTimeout(justSyncedTimerRef.current)
        justSyncedTimerRef.current = null
      }
    } else if (isSyncingRef.current && !isSyncing) {
      lastSyncEndedAtRef.current = Date.now()
      highWaterPctRef.current = 0
    }
    isSyncingRef.current = isSyncing
  }, [isSyncing])

  useEffect(() => {
    let cancelled = false
    const loadInitialLastSynced = async (): Promise<void> => {
      try {
        const state = await window.api?.baishouCloud?.getSessionState?.()
        if (!cancelled && state?.lastSyncedAt) {
          setLastSyncedAt(state.lastSyncedAt)
        }
      } catch {
        // ignore read error
      }
    }
    void loadInitialLastSynced()

    const handleSyncedEvent = (event: Event): void => {
      const detail = (event as CustomEvent<{ lastSyncedAt?: string }>).detail
      setLastSyncedAt(detail?.lastSyncedAt || new Date().toISOString())
      setSyncNetworkFailed(false)
      setRealtimeStatus((prev) => (prev === 'disconnected' ? 'connected' : prev))
      if (pendingMutationSeqRef.current === syncStartMutationSeqRef.current) {
        setHasPendingLocalUpload(false)
      }
      setJustSynced(true)
      if (justSyncedTimerRef.current) {
        clearTimeout(justSyncedTimerRef.current)
      }
      justSyncedTimerRef.current = setTimeout(() => {
        justSyncedTimerRef.current = null
        setJustSynced(false)
      }, JUST_SYNCED_BADGE_DURATION_MS)
    }

    const handleServerUnreachable = (): void => {
      setSyncNetworkFailed(true)
    }

    const handlePendingChanges = (): void => {
      pendingMutationSeqRef.current += 1
      setHasPendingLocalUpload(true)
      setJustSynced(false)
    }

    window.addEventListener(BAISHOU_CLOUD_AUTO_SYNC_UPDATED_EVENT, handleSyncedEvent)
    window.addEventListener(BAISHOU_CLOUD_SERVER_UNREACHABLE_EVENT, handleServerUnreachable)
    window.addEventListener(BAISHOU_CLOUD_PENDING_CHANGES_EVENT, handlePendingChanges)
    return () => {
      cancelled = true
      if (justSyncedTimerRef.current) {
        clearTimeout(justSyncedTimerRef.current)
        justSyncedTimerRef.current = null
      }
      window.removeEventListener(BAISHOU_CLOUD_AUTO_SYNC_UPDATED_EVENT, handleSyncedEvent)
      window.removeEventListener(BAISHOU_CLOUD_SERVER_UNREACHABLE_EVENT, handleServerUnreachable)
      window.removeEventListener(BAISHOU_CLOUD_PENDING_CHANGES_EVENT, handlePendingChanges)
    }
  }, [])

  // 无感后台自动同步守护协程：前台 SSE 实时游标流 + 窗口聚焦秒检 + 本地保存 800ms 速传 + 90s 轻巡检兜底
  useEffect(() => {
    const setRealtimeActive = (active: boolean, options?: { forceRetry?: boolean }): void => {
      void window.api?.baishouCloud
        ?.setRealtimeActive?.(active, options)
        ?.then?.((res) => {
          if (res?.status) {
            setRealtimeStatus(res.status)
            if (res.status === 'connected') {
              setSyncNetworkFailed(false)
            }
          }
        })
        ?.catch?.(() => {})
    }

    const scheduleDebouncedSync = (options?: { bypassEchoGuard?: boolean }): void => {
      if (
        !options?.bypassEchoGuard &&
        Date.now() - lastSyncEndedAtRef.current < POST_SYNC_ECHO_GUARD_MS
      ) {
        return
      }
      pendingMutationSeqRef.current += 1
      setHasPendingLocalUpload(true)
      setJustSynced(false)
      if (isSyncingRef.current) {
        queueOfficialCloudFollowUpSync('full')
        return
      }
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null
        if (
          !options?.bypassEchoGuard &&
          Date.now() - lastSyncEndedAtRef.current < POST_SYNC_ECHO_GUARD_MS
        ) {
          return
        }
        if (isSyncingRef.current) {
          queueOfficialCloudFollowUpSync('full')
          return
        }
        void onAutoSyncTickRef.current('local-mutation')
      }, MUTATION_DEBOUNCE_MS)
    }

    const triggerWakeCheck = (): void => {
      const now = Date.now()
      if (now - lastWakeCheckAtRef.current < FOREGROUND_WAKE_COOLDOWN_MS) return
      lastWakeCheckAtRef.current = now
      if (!isSyncingRef.current) {
        void onAutoSyncTickRef.current('patrol')
      }
    }

    const handleVisibilityChange = (): void => {
      const visible = document.visibilityState === 'visible'
      setRealtimeActive(visible)
      if (visible) {
        triggerWakeCheck()
      }
    }

    const handleWindowFocus = (): void => {
      setRealtimeActive(true)
      triggerWakeCheck()
    }

    const handleOnline = (): void => {
      setIsBrowserOnline(true)
      setSyncNetworkFailed(false)
      if (document.visibilityState === 'visible') {
        setRealtimeActive(true, { forceRetry: true })
        triggerWakeCheck()
      }
    }

    const handleOffline = (): void => {
      setIsBrowserOnline(false)
    }

    setRealtimeActive(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('focus', handleWindowFocus)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    const unsubRealtimeStatus = window.api?.baishouCloud?.onRealtimeStatus?.((ev) => {
      setRealtimeStatus(ev.status)
      if (ev.status === 'connected') {
        setSyncNetworkFailed(false)
      }
    })

    let initialTimer: ReturnType<typeof setTimeout> | null = null
    const clearPendingTimers = (): void => {
      if (initialTimer) {
        clearTimeout(initialTimer)
        initialTimer = null
      }
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
        debounceTimerRef.current = null
      }
    }

    const triggerImmediateAutoSync = (): void => {
      clearDesktopAutoSyncPromptSuppression()
      consumePendingDesktopCloudAutoSyncTrigger()
      clearPendingTimers()
      if (isSyncingRef.current) {
        queueOfficialCloudFollowUpSync('full', 'local-mutation')
      } else {
        void onAutoSyncTickRef.current('local-mutation')
      }
    }

    window.addEventListener(BAISHOU_CLOUD_AUTO_SYNC_TRIGGER_EVENT, triggerImmediateAutoSync)
    if (consumePendingDesktopCloudAutoSyncTrigger()) {
      triggerImmediateAutoSync()
    } else {
      initialTimer = setTimeout(() => {
        initialTimer = null
        if (!isSyncingRef.current) void onAutoSyncTickRef.current('patrol')
      }, INITIAL_AUTO_SYNC_DELAY_MS)
    }

    const triggerRemoteHeadSync = (): void => {
      if (isSyncingRef.current) {
        queueOfficialCloudFollowUpSync('full')
        return
      }
      void onAutoSyncTickRef.current('remote-head')
    }

    const sseHeadTrigger = createCoalescedSseTrigger(
      triggerRemoteHeadSync,
      SSE_REMOTE_HEAD_DEBOUNCE_MS
    )
    sseHeadTriggerRef.current = sseHeadTrigger

    const unsubRealtimeHead = window.api?.baishouCloud?.onRealtimeHead?.((ev) => {
      setRealtimeStatus('connected')
      setSyncNetworkFailed(false)
      if (ev.type === 'head') {
        if (ev.hasRemoteChanges === false) return
        pendingMutationSeqRef.current += 1
        setHasPendingLocalUpload(true)
        setJustSynced(false)
        sseHeadTrigger.schedule()
        return
      }
      if (ev.type === 'connected' && ev.hasRemoteChanges && !isSyncingRef.current) {
        pendingMutationSeqRef.current += 1
        setHasPendingLocalUpload(true)
        setJustSynced(false)
        sseHeadTrigger.cancel()
        triggerRemoteHeadSync()
      }
    })

    const unsubMutation = (window as any).api?.cache?.onDomainMutation?.(
      (event: { domain?: string; action?: string; reason?: string }) => {
        if (!event?.domain) return
        if (event.action === 'switch') return
        if (event.reason && SYNC_ECHO_MUTATION_REASONS.has(event.reason)) return
        if (!AUTO_SYNC_MUTATION_DOMAINS.has(event.domain)) {
          return
        }
        scheduleDebouncedSync()
      }
    )

    const unsubDiarySaved = (window as any).api?.diary?.onSyncEvent?.(
      (event: { type?: string }) => {
        if (event?.type === 'saved') {
          scheduleDebouncedSync({ bypassEchoGuard: true })
        }
      }
    )

    const patrolTimer = setInterval(() => {
      if (document.visibilityState === 'hidden') return
      if (!isSyncingRef.current) {
        void onAutoSyncTickRef.current('patrol')
      }
    }, PERIODIC_AUTO_SYNC_INTERVAL_MS)

    return () => {
      clearPendingTimers()
      sseHeadTrigger.cancel()
      if (sseHeadTriggerRef.current === sseHeadTrigger) {
        sseHeadTriggerRef.current = null
      }
      clearInterval(patrolTimer)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('focus', handleWindowFocus)
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener(BAISHOU_CLOUD_AUTO_SYNC_TRIGGER_EVENT, triggerImmediateAutoSync)
      unsubRealtimeStatus?.()
      unsubRealtimeHead?.()
      unsubMutation?.()
      unsubDiarySaved?.()
      setRealtimeActive(false)
    }
  }, [])

  const formattedTime = useMemo(() => formatShortSyncTime(lastSyncedAt), [lastSyncedAt])

  const progressRatioPct = useMemo<number | null>(() => {
    if (!isSyncing) return null
    if (typeof progressPercent === 'number' && Number.isFinite(progressPercent)) {
      const clamped = Math.min(99, Math.max(1, Math.round(progressPercent)))
      highWaterPctRef.current = Math.max(highWaterPctRef.current, clamped)
      return highWaterPctRef.current
    }
    if (!progress?.total || progress.total <= 0) {
      return highWaterPctRef.current > 0 ? highWaterPctRef.current : null
    }
    const rawPct = Math.min(
      99,
      Math.max(1, Math.round(((progress.current ?? 0) / progress.total) * 99))
    )
    highWaterPctRef.current = Math.max(highWaterPctRef.current, rawPct)
    return highWaterPctRef.current
  }, [isSyncing, progress, progressPercent])

  const progressRatioLabel = progressRatioPct !== null ? `${progressRatioPct}%` : null

  const isServerDisconnected =
    !isSyncing && (!isBrowserOnline || realtimeStatus === 'disconnected' || syncNetworkFailed)
  const hasPendingChanges =
    !isSyncing && !isServerDisconnected && (editorDirty || hasPendingLocalUpload)
  const showJustSynced = !isSyncing && !isServerDisconnected && !hasPendingChanges && justSynced
  const waveState = useOfficialCloudPillWave({
    isSyncing,
    syncCompleted: syncCompleted || showJustSynced,
    progressRatioPct
  })

  const tooltip = isServerDisconnected
    ? t(
        'titlebar.official_auto_sync_tooltip_disconnected',
        '当前无法连接官方云服务器（点击立即重试）'
      )
    : hasPendingChanges
      ? t(
          'titlebar.official_auto_sync_tooltip_pending',
          '当前有未保存或待上传变更（点击自动保存并立即同步）'
        )
      : formattedTime
        ? t('titlebar.official_auto_sync_tooltip_last', {
            time: formattedTime,
            defaultValue: `白守官方无感自动同步守护中 · 最近同步：${formattedTime}（点击立即同步）`
          })
        : t(
            'titlebar.official_auto_sync_tooltip_ready',
            '白守官方无感自动同步守护中（点击立即同步）'
          )

  const label = isSyncing
    ? t('titlebar.official_auto_syncing', '官方自动同步中…')
    : isServerDisconnected
      ? t('titlebar.official_auto_sync_disconnected', '未连接')
      : hasPendingChanges
        ? t('titlebar.official_auto_sync_pending', '待同步')
        : showJustSynced
          ? t('titlebar.official_auto_sync_done', '已同步')
          : t('titlebar.official_auto_sync', '官方自动同步')

  return (
    <button
      type="button"
      className={`${styles.officialAutoSyncPill} ${
        isSyncing ? styles.officialAutoSyncPillBusy : ''
      }`}
      onClick={() => {
        setSyncNetworkFailed(false)
        if (isServerDisconnected || realtimeStatus !== 'connected') {
          void window.api?.baishouCloud
            ?.setRealtimeActive?.(true, { forceRetry: true })
            ?.then?.((res) => {
              if (res?.status) {
                setRealtimeStatus(res.status)
              }
            })
            ?.catch?.(() => {})
        }
        onManualSync()
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      disabled={isSyncing}
      title={tooltip}
      aria-label={tooltip}
    >
      {waveState.showWave ? (
        <OfficialCloudPillWave
          wavePct={waveState.wavePct}
          isCompleting={waveState.isCompleting}
          isFadingOut={waveState.isFadingOut}
        />
      ) : null}
      {isSyncing ? (
        <Cloud className={styles.officialAutoSyncIcon} />
      ) : showJustSynced ? (
        <Check className={`${styles.officialAutoSyncIcon} ${styles.officialAutoSyncCheckIcon}`} />
      ) : (
        <span className={styles.officialAutoSyncStatusWrap}>
          <Cloud className={styles.officialAutoSyncIcon} />
          <span
            className={`${styles.officialAutoSyncDot} ${
              isServerDisconnected
                ? styles.officialAutoSyncDotDisconnected
                : hasPendingChanges
                  ? styles.officialAutoSyncDotPending
                  : ''
            }`}
            aria-hidden="true"
          />
        </span>
      )}
      <span className={styles.officialAutoSyncLabel}>{label}</span>
      {progressRatioLabel ? (
        <span className={styles.officialAutoSyncPct}>{progressRatioLabel}</span>
      ) : null}
    </button>
  )
}
