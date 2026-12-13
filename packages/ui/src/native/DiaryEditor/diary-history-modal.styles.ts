import { StyleSheet } from 'react-native'
import { mobileControlTokens, mobileTypography, sharedTokens } from '../../theme/tokens'

export const diaryHistoryModalStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.lg
  },
  card: {
    width: '100%',
    borderRadius: sharedTokens.radius.modal,
    borderWidth: 1,
    overflow: 'hidden'
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.mdTight,
    borderBottomWidth: 1,
    gap: sharedTokens.spacing.sm
  },
  headerTitleGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm,
    minWidth: 0
  },
  headerTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600',
    flexShrink: 1
  },
  headerDateChip: {
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.full,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0
  },
  headerDateText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: mobileTypography.caption.fontWeight,
    fontVariant: ['tabular-nums']
  },
  closeBtn: {
    width: mobileControlTokens.compactHeight,
    height: mobileControlTokens.compactHeight,
    borderRadius: sharedTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  retentionBar: {
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.sm,
    borderBottomWidth: 1,
    gap: sharedTokens.spacing.xsPlus
  },
  retentionTopRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  retentionLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    flexShrink: 1
  },
  retentionLabel: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  retentionTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xxs,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1
  },
  retentionTriggerText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  retentionOptionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs
  },
  retentionOptionChip: {
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1
  },
  retentionOptionText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  batchActionsGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs
  },
  batchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xxs,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1
  },
  batchPillText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  stateBox: {
    paddingHorizontal: sharedTokens.spacing.lg,
    paddingVertical: sharedTokens.spacing.xxl,
    alignItems: 'center',
    justifyContent: 'center',
    gap: sharedTokens.spacing.smPlus
  },
  stateTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600',
    textAlign: 'center'
  },
  stateDesc: {
    fontSize: mobileTypography.secondary.fontSize,
    textAlign: 'center',
    lineHeight: 20
  },
  workspaceWide: {
    flexDirection: 'row',
    flex: 1,
    minHeight: 0
  },
  workspaceCompact: {
    flexDirection: 'column',
    flex: 1,
    minHeight: 0
  },
  timelineWide: {
    width: 236,
    borderRightWidth: 1,
    paddingVertical: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    gap: sharedTokens.spacing.xsPlus
  },
  timelineCompact: {
    borderBottomWidth: 1,
    paddingVertical: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.xsPlus
  },
  timelineHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.xs
  },
  timelineHeaderText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  timelineCountText: {
    fontSize: mobileTypography.caption.fontSize,
    fontVariant: ['tabular-nums']
  },
  versionHorizontalScroll: {
    gap: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xxs
  },
  versionVerticalScroll: {
    gap: sharedTokens.spacing.xsPlus,
    paddingBottom: sharedTokens.spacing.sm
  },
  versionCardCompact: {
    width: 214,
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.sm,
    gap: sharedTokens.spacing.xs
  },
  versionCardWide: {
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.sm,
    gap: sharedTokens.spacing.xs
  },
  versionTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.xs
  },
  versionTopLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs,
    flex: 1,
    minWidth: 0
  },
  protectedBatchHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xxs
  },
  protectedBatchHintText: {
    fontSize: mobileTypography.caption.fontSize
  },
  versionBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs
  },
  versionTime: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 1
  },
  sourceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xxs,
    paddingHorizontal: sharedTokens.spacing.xsPlus,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.full,
    flexShrink: 0
  },
  sourceBadgeText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  versionMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  versionMetaText: {
    fontSize: mobileTypography.caption.fontSize,
    fontVariant: ['tabular-nums']
  },
  previewPane: {
    flex: 1,
    minHeight: 0,
    paddingHorizontal: sharedTokens.spacing.md,
    paddingTop: sharedTokens.spacing.smPlus,
    paddingBottom: sharedTokens.spacing.sm,
    gap: sharedTokens.spacing.sm
  },
  previewToolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  previewMetaRight: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs
  },
  protectedHeadBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xxs,
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.full,
    borderWidth: StyleSheet.hairlineWidth
  },
  protectedHeadBadgeText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  protectedHintBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.control,
    borderWidth: StyleSheet.hairlineWidth
  },
  protectedHintText: {
    flex: 1,
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 16
  },
  deltaPill: {
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.full,
    borderWidth: StyleSheet.hairlineWidth
  },
  deltaPillText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  diffLegendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: sharedTokens.spacing.smPlus
  },
  diffLegendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs
  },
  diffLegendDot: {
    width: 8,
    height: 8,
    borderRadius: sharedTokens.radius.xxs
  },
  diffLegendText: {
    fontSize: mobileTypography.caption.fontSize
  },
  contentScroll: {
    flex: 1,
    minHeight: 120,
    borderRadius: sharedTokens.radius.control,
    borderWidth: StyleSheet.hairlineWidth
  },
  contentScrollInner: {
    padding: sharedTokens.spacing.mdTight,
    gap: sharedTokens.spacing.xxs
  },
  previewBodyText: {
    fontSize: mobileTypography.body.fontSize,
    lineHeight: mobileTypography.body.lineHeight
  },
  diffLineRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: sharedTokens.spacing.xsPlus,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.xs,
    gap: sharedTokens.spacing.xsPlus
  },
  diffLineRowSame: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: sharedTokens.spacing.xxs
  },
  diffPrefix: {
    width: 12,
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  diffLineText: {
    flex: 1,
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20
  },
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.mdTight,
    borderTopWidth: 1
  },
  footerGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  }
})
