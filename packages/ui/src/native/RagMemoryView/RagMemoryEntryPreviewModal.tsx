import React, { useEffect, useMemo, useState } from 'react'
import { View, Text, Pressable, StyleSheet } from 'react-native'
import { useTranslation } from 'react-i18next'
import {
  asGraphTranslateFn,
  parseGraphNodeEmbeddingId,
  ragVectorKindLabelKey,
  splitTextByKeyword,
  translateGraphNodeType,
  type RagVectorKind
} from '@baishou/shared'
import {
  deriveRagEntryPreviewMeta,
  parseGraphPreviewAliases
} from '../../shared/rag-entry-preview.util'
import { mobileTypography, sharedTokens } from '../../theme/tokens'
import { useNativeTheme } from '../theme'
import type { RagEntry } from './rag-memory.types'

export interface LiveGraphNodePreviewDetail {
  nodeType?: string
  mentionCount?: number
  aliases: string[]
}

export function useLiveGraphNodePreviewDetail(
  visible: boolean,
  entry: RagEntry,
  onGetGraphNode?: (nodeId: string) => Promise<{
    nodeType?: string
    mentionCount?: number
    aliases?: unknown
  } | null>
): LiveGraphNodePreviewDetail | null {
  const [liveNode, setLiveNode] = useState<LiveGraphNodePreviewDetail | null>(null)
  const meta = useMemo(() => deriveRagEntryPreviewMeta(entry, entry.text), [entry])

  useEffect(() => {
    if (!visible || !meta.isGraphNode || !onGetGraphNode) {
      setLiveNode(null)
      return undefined
    }
    const rawId =
      entry.sourceId ||
      (entry.embeddingId
        ? (parseGraphNodeEmbeddingId(entry.embeddingId) ??
          entry.embeddingId.replace(/^graph-node:/, ''))
        : undefined)
    if (!rawId) {
      setLiveNode(null)
      return undefined
    }
    let cancelled = false
    void onGetGraphNode(rawId)
      .then((res) => {
        if (cancelled || !res || typeof res !== 'object') return
        setLiveNode({
          nodeType: typeof res.nodeType === 'string' ? res.nodeType : undefined,
          mentionCount:
            typeof res.mentionCount === 'number' && res.mentionCount > 0
              ? res.mentionCount
              : undefined,
          aliases: parseGraphPreviewAliases(res.aliases)
        })
      })
      .catch(() => {
        if (!cancelled) setLiveNode(null)
      })
    return () => {
      cancelled = true
    }
  }, [visible, meta.isGraphNode, entry.sourceId, entry.embeddingId, onGetGraphNode])

  return liveNode
}

function resolveNativeKindBadgeColors(
  kind: RagVectorKind,
  colors: ReturnType<typeof useNativeTheme>['colors']
): { color: string; backgroundColor: string } {
  if (kind === 'diary') {
    return { color: colors.primary, backgroundColor: colors.primaryLight }
  }
  if (kind === 'partner') {
    return { color: colors.success, backgroundColor: colors.secondaryContainer }
  }
  if (kind === 'manual') {
    return { color: colors.warning, backgroundColor: colors.warningContainer }
  }
  return { color: colors.tertiary, backgroundColor: colors.secondaryContainer }
}

export const RagMemoryEntryPreviewHeader: React.FC<{
  entry: RagEntry
  liveNode?: LiveGraphNodePreviewDetail | null
  onClose: () => void
}> = ({ entry, liveNode, onClose }) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const meta = useMemo(() => deriveRagEntryPreviewMeta(entry, entry.text), [entry])

  const kindLabel = useMemo(() => {
    if (!meta.kind) return null
    const fallbacks: Record<RagVectorKind, string> = {
      diary: t('settings.rag_kind_diary', '日记'),
      partner: t('settings.rag_kind_partner', '伙伴'),
      manual: t('settings.rag_kind_manual', '手动'),
      graph_node: t('settings.rag_kind_graph_node', '节点')
    }
    return t(ragVectorKindLabelKey(meta.kind), fallbacks[meta.kind])
  }, [meta.kind, t])

  const nodeCategoryLabel = liveNode?.nodeType
    ? translateGraphNodeType(asGraphTranslateFn(t), liveNode.nodeType)
    : null

  const badgeColors = meta.kind ? resolveNativeKindBadgeColors(meta.kind, colors) : null
  const chipStyle = [
    localStyles.metaChip,
    { backgroundColor: colors.bgApp, borderColor: colors.borderSubtle }
  ]

  return (
    <>
      <View style={localStyles.headerRow}>
        <View style={localStyles.headerLead}>
          {meta.kind && kindLabel && badgeColors ? (
            <View style={[localStyles.kindBadge, { backgroundColor: badgeColors.backgroundColor }]}>
              <Text style={[localStyles.kindBadgeText, { color: badgeColors.color }]}>
                {kindLabel}
              </Text>
            </View>
          ) : null}
          <Text style={[localStyles.headerTitle, { color: colors.textPrimary }]} numberOfLines={2}>
            {meta.headline
              ? `${meta.headline} · ${t('settings.rag_view_entry_title', '记忆片段')}`
              : t('settings.rag_view_entry_title', '记忆片段')}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.close', '关闭')}
          hitSlop={8}
          onPress={onClose}
          style={localStyles.closeBtn}
        >
          <Text style={[localStyles.closeBtnText, { color: colors.textTertiary }]}>×</Text>
        </Pressable>
      </View>

      <View style={[localStyles.metaSection, { borderBottomColor: colors.borderMuted }]}>
        <View style={localStyles.metaChips}>
          {meta.diaryDate ? (
            <View style={chipStyle}>
              <Text style={[localStyles.metaLabel, { color: colors.textTertiary }]}>
                {t('memory.entry_source_date', '来源日期')}
              </Text>
              <Text style={[localStyles.metaValue, { color: colors.textPrimary }]}>
                {meta.diaryDate}
              </Text>
            </View>
          ) : null}
          {meta.recordedAtText ? (
            <View style={chipStyle}>
              <Text style={[localStyles.metaLabel, { color: colors.textTertiary }]}>
                {t('memory.entry_embedded_at', '记录时间')}
              </Text>
              <Text style={[localStyles.metaValue, { color: colors.textPrimary }]}>
                {meta.recordedAtText}
              </Text>
            </View>
          ) : null}
          {meta.updatedAtText ? (
            <View style={chipStyle}>
              <Text style={[localStyles.metaLabel, { color: colors.textTertiary }]}>
                {t('memory.entry_updated_at', '更新时间')}
              </Text>
              <Text style={[localStyles.metaValue, { color: colors.textPrimary }]}>
                {meta.updatedAtText}
              </Text>
            </View>
          ) : null}
          {nodeCategoryLabel ? (
            <View style={chipStyle}>
              <Text style={[localStyles.metaLabel, { color: colors.textTertiary }]}>
                {t('memory.entry_node_category', '节点分类')}
              </Text>
              <Text style={[localStyles.metaValue, { color: colors.textPrimary }]}>
                {nodeCategoryLabel}
              </Text>
            </View>
          ) : null}
          {liveNode?.mentionCount ? (
            <View style={chipStyle}>
              <Text style={[localStyles.metaLabel, { color: colors.textTertiary }]}>
                {t('memory.entry_node_weight', '提及权重')}
              </Text>
              <Text style={[localStyles.metaValue, { color: colors.textPrimary }]}>
                {t('memory.entry_node_mentions_value', '{{count}} 次', {
                  count: liveNode.mentionCount
                })}
              </Text>
            </View>
          ) : null}
          {meta.modelId ? (
            <View style={chipStyle}>
              <Text
                style={[localStyles.metaValue, { color: colors.textSecondary }]}
                numberOfLines={1}
              >
                {meta.modelId}
              </Text>
            </View>
          ) : null}
          {meta.sourceRefText ? (
            <View style={chipStyle}>
              <Text style={[localStyles.metaLabel, { color: colors.textTertiary }]}>
                {t('memory.entry_source_ref', '关联标识')}
              </Text>
              <Text style={[localStyles.metaValue, { color: colors.textPrimary }]}>
                {meta.sourceRefText}
              </Text>
            </View>
          ) : null}
          <View style={chipStyle}>
            <Text style={[localStyles.metaValue, { color: colors.textSecondary }]}>
              {t('memory.entry_char_count', '{{count}} 字符', { count: meta.charCount })}
            </Text>
          </View>
          {meta.similarityPct != null ? (
            <View style={[localStyles.metaChip, { backgroundColor: colors.primaryLight }]}>
              <Text style={[localStyles.metaValue, { color: colors.primary }]}>
                {t('recall.similarity', '相似度')} {meta.similarityPct}%
              </Text>
            </View>
          ) : null}
        </View>
        {meta.tags.length > 0 || (liveNode && liveNode.aliases.length > 0) ? (
          <View style={localStyles.metaChips}>
            {liveNode?.aliases.map((alias) => (
              <View
                key={`alias-${alias}`}
                style={[localStyles.tagPill, { backgroundColor: colors.bgSurfaceNormal }]}
              >
                <Text style={[localStyles.metaLabel, { color: colors.textSecondary }]}>
                  {t('memory.entry_node_aliases', '别名')} · {alias}
                </Text>
              </View>
            ))}
            {meta.tags.map((tag) => (
              <View
                key={`tag-${tag}`}
                style={[localStyles.tagPill, { backgroundColor: colors.bgSurfaceNormal }]}
              >
                <Text style={[localStyles.metaLabel, { color: colors.textSecondary }]}>#{tag}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    </>
  )
}

export const RagMemoryEntryPreviewBodyContent: React.FC<{
  visible: boolean
  entry: RagEntry
  keyword?: string
}> = ({ visible, entry, keyword }) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const meta = useMemo(() => deriveRagEntryPreviewMeta(entry, entry.text), [entry])

  return (
    <View style={localStyles.bodyInner}>
      {meta.nodeCard ? (
        <View style={[localStyles.nodeBox, { borderBottomColor: colors.borderSubtle }]}>
          <Text selectable style={[localStyles.nodeLine, { color: colors.textPrimary }]}>
            <Text style={{ color: colors.textSecondary }}>
              {t('settings.rag_node_name', '节点名称')}{' '}
            </Text>
            {meta.nodeCard.name}
          </Text>
          <Text selectable style={[localStyles.nodeLine, { color: colors.textPrimary }]}>
            <Text style={{ color: colors.textSecondary }}>
              {t('settings.rag_node_summary', '摘要')}{' '}
            </Text>
            <Text style={meta.nodeCard.summary ? undefined : { color: colors.textTertiary }}>
              {meta.nodeCard.summary || t('settings.rag_node_summary_empty', '无')}
            </Text>
          </Text>
        </View>
      ) : null}
      <Text selectable style={[localStyles.previewText, { color: colors.textPrimary }]}>
        {visible
          ? splitTextByKeyword(meta.fullText, keyword || undefined).map((part, index) => (
              <Text
                key={`${part.kind}-${index}`}
                style={
                  part.kind === 'mark'
                    ? { backgroundColor: colors.primaryLight, color: colors.textPrimary }
                    : undefined
                }
              >
                {part.value}
              </Text>
            ))
          : null}
      </Text>
    </View>
  )
}

export const nativePreviewScrollSurfaceStyle = {
  maxHeight: 320,
  borderRadius: sharedTokens.radius.control,
  borderWidth: StyleSheet.hairlineWidth
} as const

const localStyles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm,
    marginBottom: sharedTokens.spacing.smPlus
  },
  headerLead: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  kindBadge: {
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.full
  },
  kindBadgeText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: mobileTypography.caption.fontWeight
  },
  headerTitle: {
    flexShrink: 1,
    fontSize: mobileTypography.title.fontSize,
    fontWeight: mobileTypography.title.fontWeight
  },
  closeBtn: {
    paddingHorizontal: sharedTokens.spacing.xs,
    paddingVertical: sharedTokens.spacing.xxs
  },
  closeBtnText: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: mobileTypography.title.fontWeight,
    lineHeight: 20
  },
  metaSection: {
    gap: sharedTokens.spacing.xsPlus,
    paddingBottom: sharedTokens.spacing.smPlus,
    marginBottom: sharedTokens.spacing.smPlus,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  metaChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs,
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.xsPlus,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: '100%'
  },
  metaLabel: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: mobileTypography.secondary.fontWeight
  },
  metaValue: {
    flexShrink: 1,
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: mobileTypography.caption.fontWeight
  },
  tagPill: {
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.full
  },
  bodyInner: {
    paddingLeft: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus
  },
  nodeBox: {
    gap: sharedTokens.spacing.xxs,
    paddingBottom: sharedTokens.spacing.sm,
    marginBottom: sharedTokens.spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  nodeLine: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: mobileTypography.secondary.fontWeight,
    lineHeight: 20
  },
  previewText: {
    fontSize: mobileTypography.body.fontSize,
    lineHeight: mobileTypography.body.lineHeight
  }
})
