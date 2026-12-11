import { Platform, StyleSheet } from 'react-native'
import { INPUT_MIN_HEIGHT } from './input-bar-height.util'
import { iconSizes, mobileTypography, sharedTokens } from '../../theme/tokens'

export const nativeInputBarStyles = StyleSheet.create({
  container: {
    // 分割线与底栏背景放在 composerChrome，避免快捷面板撑开时整条顶边被抬起
  },
  composerBlock: {
    position: 'relative',
    overflow: 'visible',
    zIndex: 20
  },
  composerChrome: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingBottom: sharedTokens.spacing.sm
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: sharedTokens.spacing.sm
  },
  plusButtonWrap: {
    width: 36,
    height: 36,
    marginBottom: 2,
    position: 'relative',
    flexShrink: 0
  },
  plusButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  composerCapsule: {
    flex: 1,
    minWidth: 0,
    minHeight: INPUT_MIN_HEIGHT,
    borderWidth: 1,
    borderRadius: sharedTokens.radius.md,
    overflow: 'hidden',
    justifyContent: 'center'
  },
  inputCard: {
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: 0
  },
  skillCiteRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm,
    paddingTop: sharedTokens.spacing.xsPlus,
    marginBottom: sharedTokens.spacing.xxs
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start'
  },
  topRowSingleLine: {
    alignItems: 'center'
  },
  inputWrapper: {
    flex: 1,
    minWidth: 0
  },
  expandToggle: {
    width: 26,
    height: 26,
    marginLeft: sharedTokens.spacing.xxs,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  expandToggleMultiline: {
    marginTop: sharedTokens.spacing.xsPlus
  },
  input: {
    minHeight: INPUT_MIN_HEIGHT,
    fontSize: mobileTypography.body.fontSize,
    lineHeight: 20,
    paddingLeft: sharedTokens.spacing.xxs,
    paddingRight: sharedTokens.spacing.xxs,
    paddingTop: Platform.OS === 'ios' ? 9 : 8,
    paddingBottom: Platform.OS === 'ios' ? 9 : 8,
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : null)
  },
  actionButtonWrap: {
    marginBottom: 2,
    flexShrink: 0
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center'
  },
  stopBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center'
  },
  plusPanelWrap: {
    overflow: 'hidden',
    position: 'relative'
  },
  plusPanelInner: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0
  },
  plusPanelInnerSheet: {
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingBottom: sharedTokens.spacing.sm
  },
  attachmentList: {
    flexDirection: 'row',
    marginBottom: sharedTokens.spacing.sm,
    maxHeight: 60
  },
  attachmentChip: {
    marginRight: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1,
    width: 60,
    height: 60,
    overflow: 'hidden',
    position: 'relative'
  },
  attImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover'
  },
  attDoc: {
    flex: 1,
    padding: sharedTokens.spacing.xs,
    alignItems: 'center',
    justifyContent: 'center'
  },
  attDocIcon: {
    fontSize: iconSizes.md,
    marginBottom: sharedTokens.spacing.xxs
  },
  attDocName: {
    fontSize: mobileTypography.caption.fontSize,
    textAlign: 'center'
  },
  attRemoveBtn: {
    position: 'absolute',
    top: 2,
    right: 2,
    borderRadius: sharedTokens.radius.sm,
    width: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center'
  },
  attRemoveLabel: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  }
})
