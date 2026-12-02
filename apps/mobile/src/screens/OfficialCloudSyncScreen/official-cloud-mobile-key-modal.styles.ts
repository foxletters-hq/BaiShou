import { StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

export const officialCloudMobileKeyModalStyles = StyleSheet.create({
  caption: { fontSize: mobileTypography.caption.fontSize, lineHeight: 18 },
  modalScroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  modalScrollContent: {
    gap: sharedTokens.spacing.smPlus,
    paddingRight: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.xs
  },
  rightActionRow: { flexDirection: 'row', justifyContent: 'flex-end' },
  clarifyBox: {
    padding: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1
  },
  codeText: {
    fontSize: mobileTypography.caption.fontSize,
    fontFamily: 'monospace',
    padding: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1
  },
  eyeBtn: {
    paddingHorizontal: sharedTokens.spacing.xs,
    paddingVertical: sharedTokens.spacing.xxs
  },
  pwdWithForgotGroup: {
    gap: sharedTokens.spacing.xxs
  },
  forgotLinkBtn: {
    alignSelf: 'flex-end',
    paddingVertical: 2
  },
  forgotLinkText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  },
  busyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: sharedTokens.spacing.lg,
    paddingHorizontal: sharedTokens.spacing.sm,
    gap: sharedTokens.spacing.mdTight
  },
  busySpinnerRing: {
    width: 64,
    height: 64,
    borderRadius: sharedTokens.radius.full,
    alignItems: 'center',
    justifyContent: 'center'
  },
  busyTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600',
    textAlign: 'center'
  },
  busyDesc: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20,
    textAlign: 'center'
  }
})
