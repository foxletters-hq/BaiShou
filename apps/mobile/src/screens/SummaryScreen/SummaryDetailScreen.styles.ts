import { StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

export const summaryDetailStyles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: sharedTokens.spacing.mdTight
  },
  loadingText: {
    fontSize: mobileTypography.primary.fontSize
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderBottomWidth: 1,
    gap: sharedTokens.spacing.sm
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    paddingVertical: sharedTokens.spacing.xs,
    paddingRight: sharedTokens.spacing.sm
  },
  backButtonText: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600'
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.sm
  },
  actionButtonText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600'
  },
  content: {
    flex: 1
  },
  contentScroll: {
    padding: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.xl
  },
  metaCard: {
    borderRadius: sharedTokens.radius.lg,
    borderWidth: 1,
    borderStyle: 'solid',
    padding: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.sm
  },
  contentCard: {
    borderRadius: sharedTokens.radius.lg,
    borderWidth: 1,
    borderStyle: 'solid',
    padding: sharedTokens.spacing.md
  },
  typeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: sharedTokens.spacing.xs,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.xsPlus,
    borderRadius: sharedTokens.radius.md
  },
  typeBadgeText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600'
  },
  metaInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  generatedAtPlaceholder: {
    height: 20
  },
  dateLabel: {
    fontSize: mobileTypography.secondary.fontSize,
    flexShrink: 1
  },
  dateText: {
    fontSize: mobileTypography.primary.fontSize,
    flexShrink: 1
  },
  contentText: {
    fontSize: mobileTypography.primary.fontSize,
    lineHeight: 24
  }
})
