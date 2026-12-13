import { StyleSheet } from 'react-native'
import { mobileControlTokens, mobileTypography, sharedTokens } from '../../theme/tokens'

export const diaryEditorStyles = StyleSheet.create({
  container: { flex: 1 },
  appBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingTop: sharedTokens.spacing.sm,
    paddingBottom: sharedTokens.spacing.mdTight,
    borderBottomWidth: 1
  },
  iconBtn: {
    width: 40,
    height: 40,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0
  },
  appBarCenter: { flex: 1, alignItems: 'center', minWidth: 0 },
  saveStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    marginTop: 2,
    maxWidth: '100%'
  },
  saveStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3
  },
  saveStatusText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500',
    fontVariant: ['tabular-nums']
  },
  saveBtn: {
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.lgPlus,
    flexShrink: 0
  },
  saveBtnText: { fontWeight: '600', fontSize: mobileTypography.secondary.fontSize },
  metaBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'nowrap',
    gap: sharedTokens.spacing.xsPlus,
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderBottomWidth: 1
  },
  metaPickers: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    flex: 1,
    minWidth: 0,
    flexWrap: 'nowrap'
  },
  metaTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    flexShrink: 0
  },
  wordCountPill: {
    height: mobileControlTokens.compactHeight,
    justifyContent: 'center',
    paddingHorizontal: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.full,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 1,
    minWidth: 0
  },
  wordCountText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500',
    fontVariant: ['tabular-nums']
  },
  historyBtn: {
    width: mobileControlTokens.compactHeight,
    height: mobileControlTokens.compactHeight,
    borderRadius: mobileControlTokens.radius,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  favBtn: {
    width: mobileControlTokens.compactHeight,
    height: mobileControlTokens.compactHeight,
    borderRadius: mobileControlTokens.radius,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  ttsBtn: {
    width: mobileControlTokens.compactHeight,
    height: mobileControlTokens.compactHeight,
    borderRadius: mobileControlTokens.radius,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  titleBarWrap: {
    paddingHorizontal: sharedTokens.spacing.md,
    paddingTop: sharedTokens.spacing.md,
    paddingBottom: sharedTokens.spacing.xxs
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  },
  titleSep: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    marginTop: sharedTokens.spacing.sm
  },
  titleSepLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth * 2
  },
  titleSepDot: {
    width: 4,
    height: 4,
    borderRadius: 2
  },
  titleInput: {
    flex: 1,
    minWidth: 0,
    fontSize: mobileTypography.display.fontSize,
    fontWeight: '400',
    letterSpacing: 0.2,
    paddingVertical: sharedTokens.spacing.xxs
  },
  aiTitleBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  editorBody: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden'
  },
  editorPane: {
    flex: 1,
    paddingHorizontal: sharedTokens.spacing.md,
    paddingTop: sharedTokens.spacing.sm,
    paddingBottom: sharedTokens.spacing.sm
  },
  editorFill: {
    flex: 1
  },
  toolbarDock: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 10
  }
})
