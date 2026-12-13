import { Platform, StyleSheet } from 'react-native'
import { mobileControlTokens, mobileTypography, sharedTokens } from '../../theme/tokens'

export const pageSizeSelectorStyles = StyleSheet.create({
  wrapper: {
    position: 'relative',
    alignSelf: 'flex-start',
    flexShrink: 0
  },
  triggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    minHeight: mobileControlTokens.compactHeight,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: 1
  },
  pageSizeValue: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600'
  },
  pageSizeUnit: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '400'
  },
  dropdownPanel: {
    borderRadius: sharedTokens.radius.modal,
    padding: sharedTokens.spacing.smPlus,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.14,
        shadowRadius: 20
      },
      android: {
        elevation: 6
      },
      default: {}
    })
  },
  optionsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xsPlus
  },
  optionBtn: {
    width: '30%',
    minWidth: 56,
    flexGrow: 1,
    minHeight: 36,
    paddingVertical: sharedTokens.spacing.xs,
    paddingHorizontal: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  optionBtnText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '500'
  },
  optionBtnTextSelected: {
    fontWeight: '600'
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: sharedTokens.spacing.xsPlus
  },
  footer: {
    alignItems: 'center',
    paddingVertical: sharedTokens.spacing.xxs
  },
  footerText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  }
})
