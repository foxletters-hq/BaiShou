import { StyleSheet } from 'react-native'
import type { useNativeTheme } from '../theme'
import { markdownSpacingTokens, mobileTypography, sharedTokens } from '../../theme/tokens'
import type { DiaryHeadingColorsMap } from '../../shared/diary-heading-colors.util'
import type { MarkdownRendererProps } from './MarkdownRenderer'

export function buildLegacyMarkdownStyles(
  colors: ReturnType<typeof useNativeTheme>['colors'],
  variant: NonNullable<MarkdownRendererProps['variant']>,
  headingColors?: DiaryHeadingColorsMap
) {
  const isPreview = variant === 'preview'
  const isAncillary = variant === 'ancillary'
  const isChat = variant === 'chat' || isAncillary
  const bodyFontSize = isAncillary
    ? mobileTypography.secondary.fontSize
    : mobileTypography.body.fontSize
  const bodyLineHeight = isAncillary ? 20 : mobileTypography.body.lineHeight
  const bodyColor = isAncillary ? colors.textSecondary : colors.textPrimary
  const paragraphMargin = isPreview
    ? markdownSpacingTokens.paragraphPreview
    : markdownSpacingTokens.paragraph
  const listMargin = isChat ? markdownSpacingTokens.listCompact : markdownSpacingTokens.list
  const headingWeight = mobileTypography.title.fontWeight
  const codeFontSize = isPreview
    ? bodyFontSize
    : isAncillary
      ? mobileTypography.caption.fontSize
      : mobileTypography.secondary.fontSize
  const h = markdownSpacingTokens.headings

  return StyleSheet.create({
    body: {
      color: bodyColor,
      fontSize: bodyFontSize,
      lineHeight: bodyLineHeight
    },
    heading1: {
      color: headingColors?.h1 ?? colors.textPrimary,
      fontSize: mobileTypography.title.fontSize,
      fontWeight: headingWeight,
      marginTop: isChat ? h.h1.topCompact : h.h1.top,
      marginBottom: isChat ? h.h1.bottomCompact : h.h1.bottom
    },
    heading2: {
      color: headingColors?.h2 ?? colors.textPrimary,
      fontSize: mobileTypography.title.fontSize,
      fontWeight: headingWeight,
      marginTop: isChat ? h.h2.topCompact : h.h2.top,
      marginBottom: isChat ? h.h2.bottomCompact : h.h2.bottom
    },
    heading3: {
      color: headingColors?.h3 ?? colors.textPrimary,
      fontSize: mobileTypography.primary.fontSize,
      fontWeight: headingWeight,
      marginTop: isChat ? h.h3.topCompact : h.h3.top,
      marginBottom: h.h3.bottom
    },
    heading4: {
      color: headingColors?.h4 ?? colors.textPrimary,
      fontSize: mobileTypography.primary.fontSize,
      fontWeight: headingWeight,
      marginTop: isChat ? h.h4.topCompact : h.h4.top,
      marginBottom: h.h4.bottom
    },
    heading5: {
      color: headingColors?.h5 ?? colors.textPrimary,
      fontSize: mobileTypography.body.fontSize,
      fontWeight: headingWeight,
      marginTop: isChat ? h.h5.topCompact : h.h5.top,
      marginBottom: h.h5.bottom
    },
    heading6: {
      color: headingColors?.h6 ?? (isPreview ? colors.primary : colors.textSecondary),
      fontSize: mobileTypography.body.fontSize,
      fontWeight: headingWeight,
      marginTop: isPreview ? 0 : isChat ? h.h6.topCompact : h.h6.top,
      marginBottom: isPreview ? h.h6.bottomCompact : h.h6.bottom
    },
    paragraph: {
      color: bodyColor,
      marginTop: 0,
      marginBottom: paragraphMargin
    },
    link: {
      color: colors.primary,
      textDecorationLine: 'none'
    },
    blockquote: {
      backgroundColor: isPreview
        ? colors.bgSurface
        : (colors.bgSurfaceLow ?? colors.bgSurfaceNormal),
      borderLeftWidth: 3,
      borderLeftColor: colors.primary,
      borderTopRightRadius: sharedTokens.radius.sm,
      borderBottomRightRadius: sharedTokens.radius.sm,
      paddingHorizontal: sharedTokens.spacing.mdTight,
      paddingVertical: isPreview ? sharedTokens.spacing.xxs : sharedTokens.spacing.sm,
      marginBottom: paragraphMargin,
      color: colors.textSecondary
    },
    code_inline: {
      backgroundColor: colors.bgSurfaceNormal,
      color: colors.textPrimary,
      paddingHorizontal: sharedTokens.spacing.xs,
      paddingVertical: 1,
      borderRadius: sharedTokens.radius.xs,
      fontSize: codeFontSize
    },
    code_block: {
      backgroundColor: colors.bgSurfaceNormal,
      color: colors.textPrimary,
      padding: sharedTokens.spacing.smPlus,
      borderRadius: sharedTokens.radius.sm,
      fontFamily: 'monospace',
      marginBottom: paragraphMargin,
      fontSize: codeFontSize
    },
    fence: {
      backgroundColor: colors.bgSurfaceNormal,
      color: colors.textPrimary,
      padding: sharedTokens.spacing.smPlus,
      borderRadius: sharedTokens.radius.sm,
      fontFamily: 'monospace',
      marginBottom: paragraphMargin,
      fontSize: codeFontSize
    },
    list_item: {
      color: bodyColor,
      marginBottom: isChat ? markdownSpacingTokens.listItemCompact : markdownSpacingTokens.listItem
    },
    bullet_list: {
      marginTop: 0,
      marginBottom: listMargin
    },
    ordered_list: {
      marginTop: 0,
      marginBottom: listMargin
    },
    hr: {
      backgroundColor: isPreview ? colors.borderSubtle : colors.borderMuted,
      height: 1,
      marginVertical: isPreview
        ? markdownSpacingTokens.dividerPreview
        : isChat
          ? markdownSpacingTokens.dividerCompact
          : markdownSpacingTokens.divider
    },
    table: {
      borderWidth: 1,
      borderColor: colors.borderSubtle,
      marginBottom: paragraphMargin
    },
    thead: {
      backgroundColor: colors.bgSurfaceNormal
    },
    tbody: {
      backgroundColor: colors.bgSurface
    },
    th: {
      padding: sharedTokens.spacing.xsPlus,
      borderWidth: 1,
      borderColor: colors.borderSubtle,
      color: colors.textPrimary,
      fontWeight: 'bold'
    },
    td: {
      padding: sharedTokens.spacing.xsPlus,
      borderWidth: 1,
      borderColor: colors.borderSubtle,
      color: colors.textPrimary
    },
    tr: {
      borderBottomWidth: 1,
      borderColor: colors.borderSubtle
    },
    image: {
      flex: 0,
      flexGrow: 0,
      flexShrink: 0,
      marginVertical: sharedTokens.spacing.xsPlus,
      borderRadius: sharedTokens.radius.sm,
      overflow: 'hidden'
    }
  })
}
