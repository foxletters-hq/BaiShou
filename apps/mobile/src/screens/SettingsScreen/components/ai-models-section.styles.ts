import { StyleSheet } from 'react-native'
import type { LucideIcon } from 'lucide-react-native'
import { Database, MessageCircle, Pencil, ScrollText, Waypoints } from 'lucide-react-native'
import {
  filterProvidersForModelSwitcher,
  type AIProviderConfig,
  type ModelSwitcherProvider
} from '@baishou/shared'
import { iconSizes, mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

export type ModelSelectorKey =
  | 'globalDialogue'
  | 'globalGraph'
  | 'globalNaming'
  | 'globalSummary'
  | 'globalEmbedding'

export type MobileOverridableSlot = 'dialogue' | 'graph' | 'naming' | 'summary'

export const MODEL_FIELD_META: Array<{
  key: ModelSelectorKey
  labelKey: string
  tooltipKey: string
  icon: LucideIcon
  forEmbedding: boolean
}> = [
  {
    key: 'globalSummary',
    labelKey: 'ai_config.summary_model_title',
    tooltipKey: 'settings.tooltip_summary_model',
    icon: ScrollText,
    forEmbedding: false
  },
  {
    key: 'globalDialogue',
    labelKey: 'ai_config.dialogue_model_title',
    tooltipKey: 'settings.tooltip_chat_model',
    icon: MessageCircle,
    forEmbedding: false
  },
  {
    key: 'globalGraph',
    labelKey: 'ai_config.graph_model_title',
    tooltipKey: 'settings.tooltip_graph_model',
    icon: Waypoints,
    forEmbedding: false
  },
  {
    key: 'globalNaming',
    labelKey: 'ai_config.naming_model_title',
    tooltipKey: 'settings.tooltip_naming_model',
    icon: Pencil,
    forEmbedding: false
  },
  {
    key: 'globalEmbedding',
    labelKey: 'ai_config.embedding_model_title',
    tooltipKey: 'settings.tooltip_embedding_model',
    icon: Database,
    forEmbedding: true
  }
]

export function buildFilteredProviders(
  providers: AIProviderConfig[],
  forEmbedding: boolean
): ModelSwitcherProvider[] {
  return filterProvidersForModelSwitcher(providers, forEmbedding ? 'embedding' : 'dialogue')
}

export function selectorReasoningSlot(key: ModelSelectorKey): MobileOverridableSlot | null {
  switch (key) {
    case 'globalDialogue':
      return 'dialogue'
    case 'globalGraph':
      return 'graph'
    case 'globalNaming':
      return 'naming'
    case 'globalSummary':
      return 'summary'
    default:
      return null
  }
}

export const aiModelsSectionStyles = StyleSheet.create({
  section: {
    gap: sharedTokens.spacing.mdTight
  },
  scopeCard: {
    padding: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.sm
  },
  scopeHint: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  },
  scopeResetRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end'
  },
  routingCard: {
    padding: sharedTokens.spacing.md
  },
  routeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.smPlus,
    marginBottom: sharedTokens.spacing.mdTight
  },
  routeIcon: {
    width: 36,
    height: 36,
    borderRadius: sharedTokens.radius.control,
    alignItems: 'center',
    justifyContent: 'center'
  },
  titleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  routeName: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600'
  },
  selectorBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: sharedTokens.radius.md,
    paddingHorizontal: sharedTokens.spacing.mdSnug,
    paddingVertical: sharedTokens.spacing.mdTight,
    gap: sharedTokens.spacing.sm
  },
  selectorValueWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm,
    flex: 1,
    minWidth: 0
  },
  selectorValue: {
    flex: 1,
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20
  },
  selectorTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    flexShrink: 0
  },
  selectorFollowingBadge: {
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.sm
  },
  selectorFollowingBadgeText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  },
  chevron: {
    fontSize: iconSizes.md,
    fontWeight: '300'
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: sharedTokens.spacing.sm,
    gap: sharedTokens.spacing.sm
  },
  statusBadge: {
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: 3,
    borderRadius: sharedTokens.radius.sm
  },
  statusBadgeText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  }
})
