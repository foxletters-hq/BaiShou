import { StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

export const workspaceManagementStyles = StyleSheet.create({
  layoutContent: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: {
    padding: sharedTokens.spacing.md,
    paddingBottom: sharedTokens.spacing.xl,
    gap: sharedTokens.spacing.mdTight
  },
  flatCard: {
    borderRadius: sharedTokens.radius.lg,
    borderWidth: 1,
    borderStyle: 'solid',
    paddingHorizontal: sharedTokens.spacing.mdSnug,
    paddingVertical: sharedTokens.spacing.mdTight
  },
  emptyRow: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: sharedTokens.spacing.mdPlus
  },
  vaultCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.mdTight
  },
  vaultMainArea: {
    flex: 1,
    gap: sharedTokens.spacing.xxs,
    paddingVertical: sharedTokens.spacing.xxs
  },
  vaultMainAreaPressed: {
    opacity: 0.72
  },
  actionBtn: {
    paddingVertical: sharedTokens.spacing.xxs,
    paddingHorizontal: sharedTokens.spacing.xs
  },
  createCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.mdTight
  },
  rowTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '500'
  },
  sub: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 18
  },
  badge: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600'
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.mdTight,
    alignItems: 'center',
    justifyContent: 'flex-end'
  },
  action: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600'
  },
  paginationWrap: {
    paddingVertical: sharedTokens.spacing.xs,
    gap: sharedTokens.spacing.sm
  },
  paginationScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: sharedTokens.spacing.xs
  },
  pageInfo: {
    fontSize: mobileTypography.caption.fontSize
  }
})
