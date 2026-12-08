import { StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

export const officialCloudKeepsakeCardStyles = StyleSheet.create({
  ticketCard: {
    borderRadius: sharedTokens.radius.card,
    borderWidth: 1,
    overflow: 'hidden'
  },
  ticketUpper: {
    position: 'relative',
    paddingHorizontal: sharedTokens.spacing.mdSnug,
    paddingVertical: sharedTokens.spacing.mdTight,
    gap: sharedTokens.spacing.sm,
    overflow: 'hidden'
  },
  ticketHeadRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.smPlus
  },
  ticketMetaCol: {
    flex: 1,
    minWidth: 0,
    gap: sharedTokens.spacing.xs
  },
  ribbonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xsPlus
  },
  seasonSealPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs,
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1
  },
  seasonSealGem: {
    width: 4.5,
    height: 4.5,
    borderRadius: 1,
    transform: [{ rotate: '45deg' }]
  },
  seasonSealText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  kindPill: {
    paddingHorizontal: sharedTokens.spacing.xsPlus,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.xsPlus,
    borderWidth: 1
  },
  kindPillText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  },
  ticketPlanTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600',
    flexShrink: 1
  },
  ticketDate: {
    fontSize: mobileTypography.caption.fontSize,
    fontVariant: ['tabular-nums']
  },
  postmarkOuter: {
    width: 58,
    height: 58,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    transform: [{ rotate: '-12deg' }],
    flexShrink: 0
  },
  postmarkInner: {
    width: 50,
    height: 50,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center'
  },
  postmarkScaleWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    transform: [{ scale: 0.72 }]
  },
  postmarkBrand: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    letterSpacing: 0.8
  },
  postmarkAction: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  postmarkDate: {
    fontSize: mobileTypography.caption.fontSize,
    fontFamily: 'monospace',
    fontWeight: '500',
    fontVariant: ['tabular-nums']
  },
  serialBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.xsPlus,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xsPlus,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: 1
  },
  serialLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  serialLabel: {
    fontSize: mobileTypography.caption.fontSize
  },
  serialCode: {
    flex: 1,
    fontSize: mobileTypography.caption.fontSize,
    fontFamily: 'monospace',
    fontWeight: '500'
  },
  serialActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs
  },
  iconBtn: {
    width: 28,
    height: 28,
    borderRadius: sharedTokens.radius.xsPlus,
    alignItems: 'center',
    justifyContent: 'center'
  },
  tearRow: {
    position: 'relative',
    height: 16,
    justifyContent: 'center'
  },
  tearDash: {
    marginHorizontal: sharedTokens.spacing.mdTight,
    borderTopWidth: 1,
    borderStyle: 'dashed'
  },
  notchLeft: {
    position: 'absolute',
    left: -7,
    top: 1,
    width: 14,
    height: 14,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1
  },
  notchRight: {
    position: 'absolute',
    right: -7,
    top: 1,
    width: 14,
    height: 14,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1
  },
  ticketLower: {
    paddingHorizontal: sharedTokens.spacing.mdSnug,
    paddingTop: sharedTokens.spacing.xsPlus,
    paddingBottom: sharedTokens.spacing.mdTight,
    gap: sharedTokens.spacing.sm
  },
  adminQuote: {
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.sm,
    borderLeftWidth: 3,
    gap: sharedTokens.spacing.xxs
  },
  adminQuoteHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.xs
  },
  adminQuoteLabel: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  adminQuoteMark: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: '600',
    opacity: 0.45
  },
  adminQuoteText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontStyle: 'italic',
    lineHeight: 19
  },
  noteBlock: {
    gap: sharedTokens.spacing.xs
  },
  noteSavedPaper: {
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: 1,
    borderStyle: 'dashed',
    gap: sharedTokens.spacing.xs
  },
  noteHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.xs
  },
  noteLabel: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  },
  noteBodyText: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 19
  },
  addNoteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: 1,
    borderStyle: 'dashed'
  },
  addNoteBtnText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  },
  noteInput: {
    minHeight: 72,
    borderWidth: 1,
    borderRadius: sharedTokens.radius.control,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.sm,
    fontSize: mobileTypography.body.fontSize,
    lineHeight: 20,
    textAlignVertical: 'top'
  },
  noteErrorText: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  },
  noteFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.sm
  },
  charCounter: {
    fontSize: mobileTypography.caption.fontSize,
    fontVariant: ['tabular-nums']
  },
  noteBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  },
  titleShowcaseCard: {
    padding: sharedTokens.spacing.mdTight,
    borderRadius: sharedTokens.radius.card,
    borderWidth: 1,
    gap: sharedTokens.spacing.sm
  },
  titleTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xsPlus
  },
  titleSeriesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  titleSeriesLabel: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  },
  equippedStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs,
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1
  },
  equippedDot: {
    width: 5,
    height: 5,
    borderRadius: sharedTokens.radius.full
  },
  equippedStatusText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  permanentPill: {
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.xsPlus,
    borderWidth: 1
  },
  permanentPillText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  titlePedestal: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: sharedTokens.spacing.mdSnug,
    paddingHorizontal: sharedTokens.spacing.md,
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1,
    overflow: 'hidden'
  },
  titleDesc: {
    fontSize: mobileTypography.secondary.fontSize,
    fontStyle: 'italic',
    lineHeight: 19
  },
  titleFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.sm,
    paddingTop: sharedTokens.spacing.xs,
    borderTopWidth: 1
  },
  titleMeta: {
    fontSize: mobileTypography.caption.fontSize,
    fontVariant: ['tabular-nums']
  },
  globeStage: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.smPlus,
    paddingHorizontal: sharedTokens.spacing.md,
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1,
    gap: sharedTokens.spacing.xsPlus,
    overflow: 'hidden'
  },
  globeHint: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  },
  globeMetaBlock: {
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  globeTitleText: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: mobileTypography.title.fontWeight,
    textAlign: 'center'
  },
  globePlaquePill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xsPlus,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1
  },
  globePlaqueLabel: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  },
  globePlaqueValue: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  }
})
