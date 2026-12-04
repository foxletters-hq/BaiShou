import { Platform, StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

export const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center'
  },
  dialogWrap: {
    width: '100%',
    alignItems: 'center',
    zIndex: 2
  },
  dialog: {
    borderRadius: sharedTokens.radius.modal,
    borderWidth: 1,
    overflow: 'hidden',
    flexDirection: 'column'
  },
  header: {
    paddingHorizontal: sharedTokens.spacing.md,
    paddingTop: sharedTokens.spacing.mdSnug,
    paddingBottom: sharedTokens.spacing.mdTight,
    gap: sharedTokens.spacing.smPlus,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  headerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm,
    flex: 1,
    minWidth: 0
  },
  headerBadge: {
    width: 28,
    height: 28,
    borderRadius: sharedTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  headerTitle: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: '600'
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: sharedTokens.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  searchSection: {
    paddingHorizontal: sharedTokens.spacing.md,
    paddingTop: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.smPlus,
    gap: sharedTokens.spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  searchBox: {
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1,
    minHeight: 40,
    justifyContent: 'center'
  },
  searchInputInner: {
    position: 'relative',
    minHeight: 40,
    justifyContent: 'center'
  },
  searchIconInside: {
    position: 'absolute',
    left: sharedTokens.spacing.mdTight,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 1
  },
  searchInput: {
    flex: 1,
    fontSize: mobileTypography.secondary.fontSize,
    paddingVertical: Platform.OS === 'ios' ? 9 : 8,
    paddingLeft: 36,
    paddingRight: sharedTokens.spacing.xlPlus,
    minHeight: 40,
    ...(Platform.OS === 'android'
      ? { includeFontPadding: false, textAlignVertical: 'center' }
      : null)
  },
  searchClearBtn: {
    position: 'absolute',
    right: sharedTokens.spacing.smPlus,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
    zIndex: 1
  },
  listArea: {
    flexGrow: 0,
    flexShrink: 1
  },
  listContent: {
    paddingHorizontal: sharedTokens.spacing.md,
    paddingTop: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.smPlus
  },
  diaryWrap: {
    gap: sharedTokens.spacing.smPlus
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: sharedTokens.spacing.xl,
    paddingHorizontal: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.sm
  },
  emptyStateCompact: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.sm
  },
  emptyIconBadge: {
    width: 40,
    height: 40,
    borderRadius: sharedTokens.radius.full,
    alignItems: 'center',
    justifyContent: 'center'
  },
  emptyText: {
    fontSize: mobileTypography.secondary.fontSize,
    textAlign: 'center',
    lineHeight: 20
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: sharedTokens.spacing.sm
  },
  selectionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xsPlus,
    borderRadius: sharedTokens.radius.full,
    borderWidth: StyleSheet.hairlineWidth
  },
  selectionCount: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  },
  selectionNumber: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  paginationArea: {
    paddingHorizontal: sharedTokens.spacing.md,
    paddingTop: sharedTokens.spacing.sm,
    paddingBottom: sharedTokens.spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth
  }
})
