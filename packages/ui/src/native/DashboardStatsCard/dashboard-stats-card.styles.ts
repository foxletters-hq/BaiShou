import { StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

export const styles = StyleSheet.create({
  card: {
    flexGrow: 1,
    justifyContent: 'space-between',
    borderRadius: sharedTokens.radius.lg,
    borderWidth: 1,
    borderStyle: 'solid',
    padding: sharedTokens.spacing.mdPlus,
    gap: sharedTokens.spacing.mdTight
  },
  body: {
    flexGrow: 1,
    justifyContent: 'center',
    gap: sharedTokens.spacing.mdTight
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  headerTitleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0
  },
  headerIcon: {
    marginRight: sharedTokens.spacing.sm
  },
  headerTitle: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: mobileTypography.title.fontWeight,
    flexShrink: 1
  },
  headerTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    flexShrink: 0
  },
  archivePill: {
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.full,
    borderWidth: StyleSheet.hairlineWidth
  },
  archivePillText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: mobileTypography.caption.fontWeight,
    fontVariant: ['tabular-nums']
  },
  rescanButton: {
    width: 32,
    height: 32,
    borderRadius: sharedTokens.radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  primaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: sharedTokens.spacing.mdTight,
    paddingHorizontal: sharedTokens.spacing.mdSnug,
    borderRadius: sharedTokens.radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: sharedTokens.spacing.mdTight
  },
  primaryLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.smPlus,
    minWidth: 0
  },
  primaryIconWrap: {
    width: 36,
    height: 36,
    borderRadius: sharedTokens.radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  primaryCopy: {
    flex: 1,
    minWidth: 0,
    gap: sharedTokens.spacing.xxs
  },
  primaryLabel: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600'
  },
  primarySublabel: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '400'
  },
  primaryMetric: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: sharedTokens.spacing.xs,
    flexShrink: 0
  },
  primaryCount: {
    fontSize: mobileTypography.display.fontSize,
    fontWeight: mobileTypography.display.fontWeight,
    fontVariant: ['tabular-nums']
  },
  primaryUnit: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  },
  periodGrid: {
    gap: sharedTokens.spacing.sm
  },
  periodRow: {
    flexDirection: 'row',
    gap: sharedTokens.spacing.sm
  },
  periodTile: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: sharedTokens.spacing.smPlus,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    borderRadius: sharedTokens.radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    gap: sharedTokens.spacing.xsPlus,
    minWidth: 0
  },
  periodLeading: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm,
    minWidth: 0
  },
  periodIconWrap: {
    width: 24,
    height: 24,
    borderRadius: sharedTokens.radius.xsPlus,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  periodLabel: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: mobileTypography.secondary.fontWeight,
    flexShrink: 1
  },
  periodCount: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 0
  },
  compositionSection: {
    paddingTop: sharedTokens.spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: sharedTokens.spacing.xsPlus
  },
  compositionMeta: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.xsPlus
  },
  compositionTotal: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    flexShrink: 0
  },
  compositionLegend: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexShrink: 1,
    minWidth: 0,
    gap: sharedTokens.spacing.smPlus
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    minWidth: 0,
    gap: sharedTokens.spacing.xs
  },
  legendDot: {
    width: 6,
    height: 6,
    borderRadius: sharedTokens.radius.full,
    flexShrink: 0
  },
  legendText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '400',
    fontVariant: ['tabular-nums'],
    flexShrink: 1
  },
  compositionTrack: {
    flexDirection: 'row',
    height: 6,
    borderRadius: sharedTokens.radius.full,
    overflow: 'hidden',
    gap: sharedTokens.spacing.xxs
  },
  compositionSegment: {
    minWidth: 4,
    borderRadius: sharedTokens.radius.full
  }
})
