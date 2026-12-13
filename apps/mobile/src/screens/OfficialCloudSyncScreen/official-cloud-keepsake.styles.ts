import { StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

export const officialCloudKeepsakeStyles = StyleSheet.create({
  stack: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0,
    gap: sharedTokens.spacing.smPlus
  },
  exLibrisOuter: {
    position: 'relative',
    padding: sharedTokens.spacing.xsPlus,
    borderRadius: sharedTokens.radius.card,
    borderWidth: 1,
    overflow: 'hidden'
  },
  exLibrisInner: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    gap: sharedTokens.spacing.xsPlus,
    paddingHorizontal: sharedTokens.spacing.mdSnug,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: 1
  },
  cornerOrnament: {
    position: 'absolute',
    width: 8,
    height: 8,
    opacity: 0.85
  },
  cornerTl: {
    top: 4,
    left: 4,
    borderTopWidth: 1.5,
    borderLeftWidth: 1.5
  },
  cornerTr: {
    top: 4,
    right: 4,
    borderTopWidth: 1.5,
    borderRightWidth: 1.5
  },
  cornerBl: {
    bottom: 4,
    left: 4,
    borderBottomWidth: 1.5,
    borderLeftWidth: 1.5
  },
  cornerBr: {
    bottom: 4,
    right: 4,
    borderBottomWidth: 1.5,
    borderRightWidth: 1.5
  },
  crestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  crestLine: {
    width: 16,
    height: 1
  },
  crestText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    letterSpacing: 1.2
  },
  exLibrisMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.sm
  },
  exLibrisTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600',
    textAlign: 'center'
  },
  colophonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xsPlus
  },
  colophonText: {
    fontSize: mobileTypography.caption.fontSize,
    fontVariant: ['tabular-nums'],
    textAlign: 'center'
  },
  colophonDiamond: {
    width: 3.5,
    height: 3.5,
    transform: [{ rotate: '45deg' }],
    opacity: 0.65
  },
  contentWrap: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0,
    gap: sharedTokens.spacing.sm
  },
  listScroll: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0
  },
  listStack: {
    gap: sharedTokens.spacing.smPlus,
    paddingRight: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.xs
  },
  emptyBox: {
    paddingVertical: sharedTokens.spacing.lg,
    paddingHorizontal: sharedTokens.spacing.md,
    borderRadius: sharedTokens.radius.card,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: sharedTokens.spacing.sm
  },
  emptyTicketArtwork: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: 128,
    height: 50,
    paddingHorizontal: sharedTokens.spacing.mdSnug,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: 1,
    borderStyle: 'dashed'
  },
  emptyTicketNotchLeft: {
    position: 'absolute',
    left: -5,
    top: 19,
    width: 10,
    height: 10,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1
  },
  emptyTicketNotchRight: {
    position: 'absolute',
    right: -5,
    top: 19,
    width: 10,
    height: 10,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1
  },
  emptyStampRing: {
    width: 24,
    height: 24,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    transform: [{ rotate: '-12deg' }]
  },
  emptyStampGlyph: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  emptyTitle: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '500',
    textAlign: 'center',
    lineHeight: 20
  },
  emptyHint: {
    fontSize: mobileTypography.caption.fontSize,
    textAlign: 'center',
    lineHeight: 18
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm,
    padding: sharedTokens.spacing.mdTight,
    borderRadius: sharedTokens.radius.card,
    borderWidth: 1
  },
  errorText: {
    flex: 1,
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  },
  paginationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm,
    paddingTop: sharedTokens.spacing.xs,
    borderTopWidth: 1
  },
  paginationInfo: {
    flex: 1,
    fontSize: mobileTypography.caption.fontSize,
    fontVariant: ['tabular-nums'],
    textAlign: 'center'
  }
})
