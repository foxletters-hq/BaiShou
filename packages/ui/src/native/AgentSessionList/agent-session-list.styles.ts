import { StyleSheet } from 'react-native'
import { mobileTypography, settingsIcons, sharedTokens } from '../../theme/tokens'

export const agentSessionListStyles = StyleSheet.create({
  container: { flex: 1, minHeight: 0, position: 'relative' },
  list: { flex: 1 },
  listContent: { paddingBottom: sharedTokens.spacing.lg },
  searchBar: {
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingTop: sharedTokens.spacing.xxs,
    paddingBottom: sharedTokens.spacing.sm
  },
  searchInput: { fontSize: mobileTypography.secondary.fontSize },
  clearIcon: { fontSize: settingsIcons.trailing, paddingHorizontal: sharedTokens.spacing.xsPlus },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    paddingHorizontal: sharedTokens.spacing.md,
    paddingTop: sharedTokens.spacing.smPlus,
    paddingBottom: sharedTokens.spacing.xs
  },
  groupDot: {
    width: 5,
    height: 5,
    borderRadius: sharedTokens.radius.full,
    opacity: 0.7
  },
  groupLabel: { fontSize: mobileTypography.caption.fontSize, fontWeight: '600' },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm,
    marginHorizontal: sharedTokens.spacing.mdTight,
    marginVertical: sharedTokens.spacing.xxs,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1
  },
  activeAccent: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: sharedTokens.radius.full,
    minHeight: 18
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  itemContent: { flex: 1, minWidth: 0, gap: sharedTokens.spacing.xxs },
  itemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  itemTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0
  },
  pinIcon: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20,
    includeFontPadding: false,
    marginRight: sharedTokens.spacing.xs
  },
  itemTitle: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20,
    fontWeight: '500',
    flex: 1
  },
  itemSnippet: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18
  },
  itemMeta: { flexDirection: 'row', justifyContent: 'space-between' },
  itemTime: {
    fontSize: mobileTypography.caption.fontSize,
    fontVariant: ['tabular-nums'],
    flexShrink: 0
  },
  itemCount: { fontSize: mobileTypography.caption.fontSize },
  emptyContainer: { padding: sharedTokens.spacing.xlPlus, alignItems: 'center' },
  emptyText: { fontSize: mobileTypography.body.fontSize },
  footerLoader: { paddingVertical: sharedTokens.spacing.md, alignItems: 'center' },
  footerLoadMore: {
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.sm
  }
})
