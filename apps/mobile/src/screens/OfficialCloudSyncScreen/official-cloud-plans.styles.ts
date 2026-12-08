import { StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

export const officialCloudPlansStyles = StyleSheet.create({
  flex1: {
    flex: 1,
    minWidth: 0
  },
  scrollContent: {
    padding: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.md
  },
  introGroup: {
    gap: sharedTokens.spacing.smPlus
  },
  cardsStack: {
    gap: sharedTokens.spacing.md
  },
  planCard: {
    borderRadius: sharedTokens.radius.card,
    borderWidth: 1,
    padding: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.mdTight
  },
  planTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  planTitleWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xsPlus
  },
  addonTitleWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  planName: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600',
    flexShrink: 1
  },
  currentPill: {
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.full
  },
  currentPillText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  yearlyBonusPill: {
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.full,
    borderWidth: StyleSheet.hairlineWidth
  },
  yearlyBonusPillText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  priceWrap: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: sharedTokens.spacing.xxs
  },
  priceValue: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  priceUnit: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  },
  storagePairText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500',
    lineHeight: 18
  },
  humanHint: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  },
  metricsStrip: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  metricCol: {
    flex: 1,
    minWidth: 0,
    gap: sharedTokens.spacing.xxs
  },
  metricLabel: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  },
  metricValue: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  planBenefitsWrap: {
    gap: sharedTokens.spacing.xs
  },
  planBenefitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  planBenefitText: {
    flex: 1,
    minWidth: 0,
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  },
  addonDesc: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20
  },
  cardFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end'
  },
  redeemCard: {
    borderRadius: sharedTokens.radius.card,
    borderWidth: 1,
    padding: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.smPlus
  },
  redeemHeader: {
    gap: sharedTokens.spacing.xs
  },
  redeemTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600'
  },
  redeemDesc: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20
  },
  redeemFormRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  },
  faqFooterWrap: {
    alignItems: 'center',
    paddingTop: sharedTokens.spacing.xs
  },
  faqFooterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1
  },
  faqFooterText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '500'
  }
})
