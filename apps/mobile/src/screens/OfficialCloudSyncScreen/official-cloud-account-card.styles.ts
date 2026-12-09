import { StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

export const officialCloudAccountCardStyles = StyleSheet.create({
  card: {
    borderRadius: sharedTokens.radius.lg,
    borderWidth: 1,
    padding: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.smPlus
  },
  flex1: { flex: 1, minWidth: 0 },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.smPlus
  },
  avatarWrap: {
    width: 54,
    height: 54,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative'
  },
  avatarImg: {
    width: 51,
    height: 51,
    borderRadius: sharedTokens.radius.full
  },
  avatarInitial: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: '700'
  },
  cameraBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 20,
    height: 20,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center'
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xs
  },
  nickname: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '700',
    flexShrink: 1
  },
  editNickBtn: {
    width: 24,
    height: 24,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  emailText: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 17
  },
  metaText: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 17,
    marginTop: 1
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: sharedTokens.spacing.xs
  },
  iconActionBtn: {
    width: 32,
    height: 32,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  memberBadgeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    padding: sharedTokens.spacing.smPlus
  },
  memberMainCol: {
    flex: 1,
    minWidth: 0,
    gap: sharedTokens.spacing.xs
  },
  memberHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xsPlus
  },
  memberActionCol: {
    flexShrink: 0,
    justifyContent: 'center',
    alignItems: 'center'
  },
  memberTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    flexShrink: 1
  },
  memberTierTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '700',
    flexShrink: 1
  },
  memberStatePill: {
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: 2,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1
  },
  memberStateText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  memberSubText: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  },
  unsubscribedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    padding: sharedTokens.spacing.smPlus
  },
  unsubTitle: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600'
  },
  quotaSection: {
    gap: sharedTokens.spacing.xsPlus
  },
  quotaRow: {
    gap: 4
  },
  quotaHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  quotaLabelWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs
  },
  quotaLabel: {
    flexShrink: 1,
    minWidth: 0
  },
  downloadHelpWrap: {
    gap: sharedTokens.spacing.xsPlus
  },
  downloadHelpTitle: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600'
  },
  downloadHelpList: {
    gap: sharedTokens.spacing.xs
  },
  downloadHelpItem: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20
  },
  downloadHelpDivider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: sharedTokens.spacing.xxs
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  caption: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  },
  quotaVal: {
    flexShrink: 0,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
    fontWeight: '500'
  },
  track: {
    height: 6,
    borderRadius: sharedTokens.radius.full,
    overflow: 'hidden'
  },
  fill: {
    height: 6,
    borderRadius: sharedTokens.radius.full
  },
  modalStack: {
    gap: sharedTokens.spacing.smPlus
  }
})
