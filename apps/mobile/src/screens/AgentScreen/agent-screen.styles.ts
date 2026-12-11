import { StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

export const agentScreenStyles = StyleSheet.create({
  safeArea: { flex: 1 },
  container: { flex: 1, overflow: 'hidden' },
  backgroundImage: { flex: 1 },
  backgroundImageInner: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover'
  },
  loadMore: {
    marginHorizontal: sharedTokens.spacing.md,
    marginBottom: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus,
    paddingHorizontal: sharedTokens.spacing.md,
    alignItems: 'center',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: sharedTokens.radius.control
  },
  loadMoreText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600'
  },
  list: { flex: 1 },
  /** 有消息时不用 flexGrow，避免流式 Footer 移除后 offset 被钳到 0 */
  listContent: { paddingTop: sharedTokens.spacing.lg, paddingBottom: 0, paddingHorizontal: 0 },
  bubble: { marginBottom: sharedTokens.spacing.xsPlus },
  toolStatusContainer: {
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.control,
    marginBottom: sharedTokens.spacing.mdTight,
    gap: sharedTokens.spacing.xsPlus
  },
  toolItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  },
  toolCheckmark: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600'
  },
  toolSpinner: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600'
  },
  toolName: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '500'
  },
  toolNameActive: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600'
  },
  empty: {
    minHeight: 280,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: sharedTokens.spacing.md,
    paddingBottom: sharedTokens.spacing.lg
  },
  emptyAvatar: {
    marginBottom: sharedTokens.spacing.mdTight
  },
  emptyGreeting: {
    alignItems: 'center',
    gap: sharedTokens.spacing.sm,
    marginBottom: sharedTokens.spacing.smPlus
  },
  emptyText: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: '600',
    textAlign: 'center'
  },
  emptySub: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '500',
    textAlign: 'center',
    lineHeight: 20,
    opacity: 0.7
  },
  scrollBtnWrap: {
    position: 'absolute',
    right: sharedTokens.spacing.lg,
    bottom: 0,
    zIndex: 15
  },
  scrollBtn: {
    width: 40,
    height: 40,
    borderRadius: sharedTokens.radius.lgPlus,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1
  },
  inputDock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'visible',
    /* 高于 scrollBtnWrap(15)，确保输入区上方的 `/` Skill 面板不被回底按钮遮挡 */
    zIndex: 20
  },
  composerHiddenForGateInput: {
    height: 0,
    opacity: 0,
    overflow: 'hidden'
  }
})
