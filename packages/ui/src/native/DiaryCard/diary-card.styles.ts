import { StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '../../theme/tokens'
import { DIARY_CARD_TRUNCATE_CHAR_THRESHOLD } from './diary-card-cache.util'

export const MAX_CONTENT_HEIGHT = 120
export const MAX_MEDIA_CONTENT_HEIGHT = 184
export const FADE_HEIGHT = 40
export const TRUNCATE_CHAR_THRESHOLD = DIARY_CARD_TRUNCATE_CHAR_THRESHOLD
export const TRUNCATE_HEIGHT_THRESHOLD = 95
export const MEDIA_TRUNCATE_HEIGHT_THRESHOLD = 158

export const diaryCardStyles = StyleSheet.create({
  card: {
    borderRadius: sharedTokens.radius.lg,
    padding: sharedTokens.spacing.md,
    borderWidth: 1,
    borderStyle: 'solid'
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: sharedTokens.spacing.mdPlus
  },
  dateGroup: { flexDirection: 'row', alignItems: 'center' },
  day: {
    fontSize: mobileTypography.display.fontSize,
    fontWeight: mobileTypography.display.fontWeight,
    lineHeight: mobileTypography.display.lineHeight
  },
  dateMeta: { marginLeft: sharedTokens.spacing.mdTight, justifyContent: 'center' },
  weekday: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: mobileTypography.secondary.fontWeight,
    letterSpacing: 0.5
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    marginTop: sharedTokens.spacing.xs,
    gap: sharedTokens.spacing.sm
  },
  badge: {
    paddingHorizontal: sharedTokens.spacing.xsPlus,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.xs,
    borderWidth: 0.5
  },
  badgeText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: mobileTypography.caption.fontWeight,
    letterSpacing: 0.5
  },
  iconOutlineBadge: {
    paddingHorizontal: sharedTokens.spacing.xs,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.xs,
    borderWidth: 0.5,
    alignItems: 'center',
    justifyContent: 'center'
  },
  similarityBadge: {
    paddingHorizontal: sharedTokens.spacing.xsPlus,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.xs
  },
  similarityText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: mobileTypography.caption.fontWeight
  },
  headerSpacer: { width: 22 },
  titleBox: {
    marginBottom: sharedTokens.spacing.xs
  },
  titleText: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: '700',
    letterSpacing: 0.2,
    lineHeight: 23
  },
  titleSep: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    marginTop: sharedTokens.spacing.sm,
    marginBottom: sharedTokens.spacing.xsPlus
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
  contentContainer: {
    maxHeight: MAX_CONTENT_HEIGHT,
    overflow: 'hidden',
    position: 'relative'
  },
  contentContainerWithMedia: {
    maxHeight: MAX_MEDIA_CONTENT_HEIGHT
  },
  gradientFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: FADE_HEIGHT
  },
  snippet: {
    fontSize: mobileTypography.body.fontSize,
    lineHeight: mobileTypography.body.lineHeight,
    opacity: 0.9
  },
  tagsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: sharedTokens.spacing.mdPlus,
    gap: sharedTokens.spacing.sm,
    maxHeight: 52,
    overflow: 'hidden'
  },
  tag: {
    flexDirection: 'row',
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.xsPlus,
    borderWidth: 1,
    minHeight: 20,
    alignItems: 'center',
    justifyContent: 'center'
  },
  tagText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: mobileTypography.caption.fontWeight,
    lineHeight: mobileTypography.caption.fontSize
  },
  actionsDivider: {
    height: 1,
    marginTop: sharedTokens.spacing.mdPlus,
    marginBottom: sharedTokens.spacing.mdTight
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  metaStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.xsPlus
  },
  metaStatPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: sharedTokens.spacing.xsPlus,
    paddingVertical: 2,
    borderRadius: sharedTokens.radius.xs
  },
  metaStatText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: mobileTypography.caption.fontWeight
  },
  wordCountText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: mobileTypography.caption.fontWeight
  },
  actionsBox: { flexDirection: 'row', justifyContent: 'flex-end', gap: sharedTokens.spacing.md },
  actionBtn: { flexDirection: 'row', alignItems: 'center', padding: sharedTokens.spacing.sm },
  editText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: mobileTypography.secondary.fontWeight
  },
  deleteText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: mobileTypography.secondary.fontWeight
  }
})
