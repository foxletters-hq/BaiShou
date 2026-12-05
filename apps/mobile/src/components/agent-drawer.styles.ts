import { StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { DRAWER_WIDTH } from './agent-drawer.motion'

export { DRAWER_WIDTH }

export const agentDrawerStyles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.45)'
  },
  drawerWrap: {
    position: 'absolute',
    left: 0
  },
  drawer: {
    flex: 1,
    borderRightWidth: 1
  },
  currentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: sharedTokens.spacing.mdTight,
    marginTop: sharedTokens.spacing.xsPlus,
    marginBottom: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    gap: sharedTokens.spacing.smPlus
  },
  currentMeta: {
    flex: 1,
    minWidth: 0
  },
  currentNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    flexWrap: 'wrap'
  },
  currentName: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600'
  },
  currentDesc: {
    fontSize: mobileTypography.caption.fontSize,
    marginTop: sharedTokens.spacing.xxs
  },
  avatarSkeleton: {
    width: 36,
    height: 36,
    borderRadius: sharedTokens.radius.lg
  },
  lineSkeleton: {
    height: 10,
    borderRadius: sharedTokens.radius.xs,
    width: 80
  },
  lineSkeletonShort: {
    width: 56,
    marginTop: sharedTokens.spacing.xsPlus
  },
  pinnedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xsPlus,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    marginBottom: sharedTokens.spacing.sm
  },
  pinnedAvatar: {
    padding: sharedTokens.spacing.xxs,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: 'transparent'
  },
  newChatBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: sharedTokens.spacing.xsPlus,
    height: 40,
    marginHorizontal: sharedTokens.spacing.mdTight,
    marginBottom: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1
  },
  newChatText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600'
  },
  sectionDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: sharedTokens.spacing.mdTight,
    marginBottom: sharedTokens.spacing.xsPlus
  },
  historyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.xsPlus
  },
  historyTitle: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    letterSpacing: 0.2
  },
  batchToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs,
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1
  },
  batchToggleText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  listWrap: {
    flex: 1,
    minHeight: 0
  },
  listPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: sharedTokens.spacing.lg
  },
  batchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.sm,
    borderTopWidth: 1,
    gap: sharedTokens.spacing.sm
  },
  batchActionBtn: {
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xsPlus,
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1
  },
  batchDeleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.xsPlus,
    borderRadius: sharedTokens.radius.control
  },
  batchBtnText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600'
  }
})
