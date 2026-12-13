import { Platform, StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

export const modelReasoningControlStyles = StyleSheet.create({
  fullWidthHost: { width: '100%' },
  trigger: {
    height: 28,
    paddingHorizontal: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.xsPlus,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs
  },
  triggerFullWidth: {
    height: 36,
    width: '100%',
    paddingHorizontal: sharedTokens.spacing.mdTight,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  triggerGrouped: {
    height: 36,
    width: '100%',
    paddingHorizontal: sharedTokens.spacing.mdTight,
    borderRadius: 0,
    borderWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  triggerLead: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  triggerTrail: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    flexShrink: 0
  },
  triggerText: {
    fontSize: mobileTypography.secondary.fontSize,
    flexShrink: 1
  },
  triggerEffortText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '400'
  },
  effortPill: {
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: 2,
    borderRadius: sharedTokens.radius.full
  },
  effortPillText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  backdrop: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.25)' },
  panel: {
    position: 'absolute',
    borderWidth: 1,
    borderRadius: sharedTokens.radius.md,
    paddingVertical: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.xsPlus,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.16,
        shadowRadius: 12
      },
      default: {}
    })
  },
  sectionWrap: { paddingHorizontal: sharedTokens.spacing.sm },
  sectionTitle: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    letterSpacing: 0.3,
    paddingTop: sharedTokens.spacing.xxs,
    paddingBottom: sharedTokens.spacing.xsPlus
  },
  effortRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xsPlus,
    paddingBottom: sharedTokens.spacing.xs
  },
  effortChip: {
    minWidth: 52,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    height: 28,
    borderRadius: sharedTokens.radius.xsPlus,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  effortChipLabel: { fontSize: mobileTypography.caption.fontSize },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: sharedTokens.spacing.xsPlus,
    marginHorizontal: sharedTokens.spacing.xs
  },
  modelListScroll: { maxHeight: 220 },
  modelListContent: {
    paddingHorizontal: sharedTokens.spacing.xs,
    paddingBottom: sharedTokens.spacing.xxs
  },
  providerGroup: { marginBottom: sharedTokens.spacing.xsPlus },
  providerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    paddingHorizontal: sharedTokens.spacing.xsPlus,
    paddingVertical: sharedTokens.spacing.xs
  },
  providerName: { fontSize: mobileTypography.caption.fontSize, fontWeight: '600' },
  modelRow: {
    minHeight: 32,
    paddingVertical: sharedTokens.spacing.xs,
    paddingLeft: sharedTokens.spacing.md,
    paddingRight: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.xsPlus,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.xsPlus
  },
  modelInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  modelName: { fontSize: mobileTypography.secondary.fontSize, lineHeight: 18, flexShrink: 1 },
  emptyWrap: { paddingVertical: sharedTokens.spacing.md, alignItems: 'center' },
  emptyText: { fontSize: mobileTypography.caption.fontSize },
  manageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: sharedTokens.spacing.xsPlus,
    paddingVertical: sharedTokens.spacing.xsPlus
  },
  manageBtnText: { fontSize: mobileTypography.caption.fontSize, fontWeight: '500' }
})
