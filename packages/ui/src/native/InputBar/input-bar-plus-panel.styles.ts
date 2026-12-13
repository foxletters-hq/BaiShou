import { StyleSheet } from 'react-native'
import { mobileTypography, settingsTypography, sharedTokens } from '../../theme/tokens'

export const BAISHOU_PAPER_MIST_LIGHT = '#F7F8FA'
export const BAISHOU_PAPER_MIST_DARK = '#161920'

export const inputBarPlusPanelStyles = StyleSheet.create({
  trayCard: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: sharedTokens.spacing.smPlus,
    paddingBottom: sharedTokens.spacing.xs,
    gap: sharedTokens.spacing.smPlus
  },
  modelContextCard: {
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    overflow: 'hidden'
  },
  modelContextDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: sharedTokens.spacing.mdTight
  },
  reasoningFallbackStrip: {
    height: 36,
    paddingHorizontal: sharedTokens.spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end'
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.sm
  },
  tile: {
    minHeight: 78,
    borderRadius: sharedTokens.radius.md + 2,
    borderWidth: 1,
    paddingTop: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
    gap: sharedTokens.spacing.xsPlus,
    position: 'relative'
  },
  iconHalo: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center'
  },
  tileLabel: {
    fontSize: mobileTypography.caption.fontSize,
    textAlign: 'center'
  },
  enabledBadge: {
    position: 'absolute',
    top: 3,
    right: 3,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: sharedTokens.radius.full,
    zIndex: 1
  },
  enabledBadgeText: {
    ...settingsTypography.micro,
    lineHeight: 13
  }
})
