import { StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

export const contextUsageRingStyles = StyleSheet.create({
  trigger: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center'
  },
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: sharedTokens.spacing.lg
  },
  sheet: {
    width: '100%',
    maxWidth: 340,
    maxHeight: '78%',
    borderRadius: sharedTokens.radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.sm
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  sheetTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600'
  },
  percentBadge: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  scroll: {
    flexGrow: 0
  },
  scrollContent: {
    gap: sharedTokens.spacing.xsPlus,
    paddingBottom: sharedTokens.spacing.xs
  },
  summaryText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontVariant: ['tabular-nums']
  },
  barTrack: {
    height: 6,
    borderRadius: 3,
    flexDirection: 'row',
    overflow: 'hidden',
    marginVertical: 2
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 4
  },
  sectionTitle: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  rowLabel: {
    fontSize: mobileTypography.caption.fontSize
  },
  rowValue: {
    fontSize: mobileTypography.caption.fontSize,
    fontVariant: ['tabular-nums'],
    fontWeight: '500'
  },
  refreshRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  emptyHint: {
    fontSize: mobileTypography.caption.fontSize
  },
  errorText: {
    fontSize: mobileTypography.caption.fontSize
  }
})
