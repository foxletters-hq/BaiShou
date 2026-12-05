import { StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

export const officialCloudVersionDetailStyles = StyleSheet.create({
  container: { flex: 1, minHeight: 0 },
  headerIconBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center'
  },
  metaBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  metaBarLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xsPlus
  },
  vaultBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: 3,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1,
    maxWidth: 180
  },
  stateBadge: {
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: 3,
    borderRadius: sharedTokens.radius.full
  },
  badgeText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  countText: {
    fontSize: mobileTypography.caption.fontSize,
    fontVariant: ['tabular-nums']
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: sharedTokens.spacing.lg,
    gap: sharedTokens.spacing.sm
  },
  emptyTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600'
  },
  emptyDesc: { textAlign: 'center' },
  caption: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  },
  timelineStrip: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: sharedTokens.spacing.sm
  },
  timelineRow: {
    paddingHorizontal: sharedTokens.spacing.mdTight,
    gap: sharedTokens.spacing.xsPlus
  },
  versionChip: {
    width: 176,
    padding: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    gap: 4
  },
  versionTime: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  chipBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4
  },
  miniPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: sharedTokens.radius.full
  },
  miniPillText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  },
  chipMeta: {
    fontSize: mobileTypography.caption.fontSize
  },
  previewWrap: {
    flex: 1,
    minHeight: 0,
    padding: sharedTokens.spacing.mdTight,
    gap: sharedTokens.spacing.sm
  },
  previewHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  previewTitle: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600'
  },
  previewBox: {
    flex: 1,
    minHeight: 0,
    borderRadius: sharedTokens.radius.card,
    borderWidth: 1
  },
  previewContent: {
    padding: sharedTokens.spacing.md,
    paddingRight: sharedTokens.spacing.mdTight
  },
  bodyText: {
    fontSize: mobileTypography.body.fontSize,
    lineHeight: mobileTypography.body.lineHeight
  },
  diffRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: sharedTokens.spacing.xs,
    paddingVertical: 2,
    borderRadius: sharedTokens.radius.xs
  },
  diffPrefix: {
    width: 14,
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600'
  },
  diffText: {
    flex: 1,
    fontSize: mobileTypography.body.fontSize,
    lineHeight: mobileTypography.body.lineHeight
  },
  footerBar: {
    gap: sharedTokens.spacing.xsPlus,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingTop: sharedTokens.spacing.smPlus,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexShrink: 0
  },
  protectedHintText: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  },
  footerActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  footerLeft: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  }
})
