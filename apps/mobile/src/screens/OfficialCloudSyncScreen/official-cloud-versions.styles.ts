import { StyleSheet } from 'react-native'
import { mobileControlTokens, mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

export const officialCloudVersionsStyles = StyleSheet.create({
  flex1: { flex: 1, minWidth: 0 },
  headerActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  },
  headerRefreshBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center'
  },
  scrollContent: {
    padding: sharedTokens.spacing.mdTight,
    gap: sharedTokens.spacing.mdTight
  },
  stack: { gap: sharedTokens.spacing.mdTight },
  centerBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: sharedTokens.spacing.xl,
    gap: sharedTokens.spacing.sm
  },
  bannerCard: {
    borderRadius: sharedTokens.radius.card,
    borderWidth: 1,
    padding: sharedTokens.spacing.smPlus
  },
  emptyCard: {
    borderRadius: sharedTokens.radius.card,
    borderWidth: 1,
    padding: sharedTokens.spacing.lg,
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  emptyTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600'
  },
  emptyDesc: { textAlign: 'center' },
  sectionCard: {
    borderRadius: sharedTokens.radius.card,
    borderWidth: 1,
    padding: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.smPlus
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  sectionTitle: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600'
  },
  caption: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  },
  vaultPickerTrigger: {
    minHeight: mobileControlTokens.height,
    paddingVertical: mobileControlTokens.inputPaddingVertical,
    paddingHorizontal: mobileControlTokens.inputPaddingHorizontal,
    borderRadius: mobileControlTokens.radius,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  vaultTriggerLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  vaultTriggerName: {
    flexShrink: 1,
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '500'
  },
  vaultTriggerMeta: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  vaultChipCount: {
    fontSize: mobileTypography.caption.fontSize,
    fontVariant: ['tabular-nums']
  },
  deletedDotBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: sharedTokens.radius.full
  },
  deletedDotBadgeText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  entryList: { gap: sharedTokens.spacing.xsPlus },
  entryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1
  },
  entryTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xsPlus
  },
  entryDateText: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 1,
    borderRadius: sharedTokens.radius.full
  },
  statusPillText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  entryMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.sm,
    marginTop: 3
  },
  sourceInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3
  },
  metaSmall: {
    fontSize: mobileTypography.caption.fontSize,
    fontVariant: ['tabular-nums']
  }
})
