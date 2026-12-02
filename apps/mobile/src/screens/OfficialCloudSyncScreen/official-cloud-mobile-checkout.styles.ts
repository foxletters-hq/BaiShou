import { StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

export const styles = StyleSheet.create({
  caption: { fontSize: mobileTypography.caption.fontSize, lineHeight: 18 },
  scanHint: { fontSize: mobileTypography.caption.fontSize, lineHeight: 18, textAlign: 'center' },
  launchNotice: {
    width: '100%',
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xsPlus,
    borderRadius: sharedTokens.radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    textAlign: 'center'
  },
  modalRoot: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0
  },
  modalScroll: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0
  },
  modalScrollContent: {
    gap: sharedTokens.spacing.smPlus,
    paddingRight: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.sm
  },
  orderHeaderCard: {
    padding: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    gap: 4
  },
  orderHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  planTitle: { flex: 1, fontSize: mobileTypography.body.fontSize, fontWeight: '600' },
  priceText: { fontSize: mobileTypography.primary.fontSize, fontWeight: '700' },
  tradeNoText: { fontSize: mobileTypography.caption.fontSize, fontFamily: 'monospace' },
  qrCenter: {
    alignItems: 'center',
    gap: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.sm
  },
  qrFrame: {
    borderRadius: sharedTokens.radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden'
  },
  desktopWechatHint: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18,
    textAlign: 'center',
    paddingTop: sharedTokens.spacing.xsPlus,
    borderTopWidth: StyleSheet.hairlineWidth
  },
  refundPolicyHint: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 17,
    textAlign: 'left'
  }
})
