import React, { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import type { TFunction } from 'i18next'
import { RefreshCw } from 'lucide-react-native'
import { Button, useNativeTheme } from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import {
  composeDiaryEditorContent,
  formatLocalDate,
  parseDateStr,
  parseDiaryEditorContent
} from '@baishou/shared'

interface DiaryDiskEntryLike {
  id?: number | null
  content: string
  tags?: string | string[] | null
  tagColors?: string | Record<string, number> | null
  date: Date
  weather?: string | null
  mood?: string | null
  isFavorite?: boolean
}

function normalizeTagsList(raw: string | string[] | null | undefined): string[] {
  if (!raw) return []
  if (Array.isArray(raw)) return raw
  return raw
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean)
}

export interface UseMobileDiaryRemoteUpdateBannerParams {
  ecosystemResyncEpoch: number
  dbReady: boolean
  loading: boolean
  disabled?: boolean
  savePhase: 'idle' | 'saving' | 'leaving'
  lastSavedAt: Date | null
  selectedDateRef: MutableRefObject<Date>
  isDirtyRef: MutableRefObject<boolean>
  savedEditorSnapshotRef: MutableRefObject<{ body: string; tags: string }>
  findByDate?: ((date: Date) => Promise<DiaryDiskEntryLike | null>) | null
  onApplyLoadedDiary: (diary: DiaryDiskEntryLike) => void
}

/**
 * 监听移动端后台云同步触发的 `ecosystemResyncEpoch`：
 * - 先按当前日期读取磁盘真值并与已保存基线比对，过滤掉其他日期同步引发的无关刷新；
 * - 当前编辑器无未保存改动时静默刷新为远端最新版本；
 * - 存在未保存改动且磁盘真值确实变化时，展示顶部非阻塞提醒条。
 */
export function useMobileDiaryRemoteUpdateBanner(params: UseMobileDiaryRemoteUpdateBannerParams) {
  const {
    ecosystemResyncEpoch,
    dbReady,
    loading,
    disabled = false,
    savePhase,
    lastSavedAt,
    selectedDateRef,
    isDirtyRef,
    savedEditorSnapshotRef,
    findByDate,
    onApplyLoadedDiary
  } = params

  const [hasRemoteUpdate, setHasRemoteUpdate] = useState(false)
  const lastObservedEpochRef = useRef(ecosystemResyncEpoch)
  const findByDateRef = useRef(findByDate)
  const applyRef = useRef(onApplyLoadedDiary)
  findByDateRef.current = findByDate
  applyRef.current = onApplyLoadedDiary

  useEffect(() => {
    if (lastSavedAt) {
      setHasRemoteUpdate(false)
    }
  }, [lastSavedAt])

  useEffect(() => {
    if (disabled || !dbReady || loading || savePhase !== 'idle') {
      lastObservedEpochRef.current = ecosystemResyncEpoch
      if (disabled) setHasRemoteUpdate(false)
      return
    }
    if (ecosystemResyncEpoch === lastObservedEpochRef.current) return
    lastObservedEpochRef.current = ecosystemResyncEpoch

    const lookup = findByDateRef.current
    if (!lookup) return

    let cancelled = false
    const dateKey = formatLocalDate(selectedDateRef.current)
    void lookup(parseDateStr(dateKey))
      .then((disk) => {
        if (cancelled || !disk) return
        const composed = composeDiaryEditorContent(disk.content || '', normalizeTagsList(disk.tags))
        const parsed = parseDiaryEditorContent(composed)
        const saved = savedEditorSnapshotRef.current
        const diskChanged = parsed.body !== saved.body || parsed.tags.join(',') !== saved.tags
        if (!diskChanged) return

        if (isDirtyRef.current) {
          setHasRemoteUpdate(true)
          return
        }
        setHasRemoteUpdate(false)
        applyRef.current(disk)
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [
    dbReady,
    disabled,
    ecosystemResyncEpoch,
    isDirtyRef,
    loading,
    savePhase,
    savedEditorSnapshotRef,
    selectedDateRef
  ])

  const reloadRemoteUpdate = useCallback(async () => {
    const lookup = findByDateRef.current
    if (!lookup) {
      setHasRemoteUpdate(false)
      return
    }
    try {
      const dateKey = formatLocalDate(selectedDateRef.current)
      const latest = await lookup(parseDateStr(dateKey))
      if (latest) {
        applyRef.current(latest)
      }
    } finally {
      setHasRemoteUpdate(false)
    }
  }, [selectedDateRef])

  const dismissRemoteUpdate = useCallback(() => {
    setHasRemoteUpdate(false)
  }, [])

  return {
    hasRemoteUpdate,
    reloadRemoteUpdate,
    dismissRemoteUpdate
  }
}

export interface DiaryRemoteUpdateBannerProps {
  visible: boolean
  t: TFunction
  onReload: () => void
  onDismiss: () => void
}

export const DiaryRemoteUpdateBanner: React.FC<DiaryRemoteUpdateBannerProps> = ({
  visible,
  t,
  onReload,
  onDismiss
}) => {
  const { colors } = useNativeTheme()
  if (!visible) return null

  return (
    <View
      style={[
        styles.banner,
        {
          backgroundColor: colors.bgSurface,
          borderBottomColor: colors.borderMuted
        }
      ]}
    >
      <View style={styles.textRow}>
        <RefreshCw size={14} color={colors.warning} />
        <Text style={[styles.message, { color: colors.textPrimary }]} numberOfLines={2}>
          {t('diary.remote_updated_notice', '另一台设备刚刚更新了这篇日记')}
        </Text>
      </View>
      <View style={styles.actionsRow}>
        <Button size="sm" variant="outlined" onPress={onReload}>
          {t('diary.remote_updated_reload', '加载最新版本')}
        </Button>
        <Button size="sm" variant="outlined" onPress={onDismiss}>
          {t('diary.remote_updated_keep_local', '保留当前编辑')}
        </Button>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  banner: {
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: sharedTokens.spacing.sm
  },
  textRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs
  },
  message: {
    flex: 1,
    fontSize: mobileTypography.secondary.fontSize
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: sharedTokens.spacing.sm
  }
})
