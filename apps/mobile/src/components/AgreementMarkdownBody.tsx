import React from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import type { AgreementInlineRun, AgreementMarkdownBlock } from '@baishou/shared'
import { scrollIndicatorStyle, useNativeTheme } from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

function splitLeadingMetaBlocks(blocks: AgreementMarkdownBlock[]): {
  metaBlocks: Extract<AgreementMarkdownBlock, { type: 'paragraph' }>[]
  bodyBlocks: AgreementMarkdownBlock[]
} {
  const dividerIndex = blocks.findIndex((block) => block.type === 'divider')
  if (dividerIndex <= 0) {
    return { metaBlocks: [], bodyBlocks: blocks }
  }
  const leading = blocks.slice(0, dividerIndex)
  if (!leading.every((block) => block.type === 'paragraph')) {
    return { metaBlocks: [], bodyBlocks: blocks }
  }
  return {
    metaBlocks: leading,
    bodyBlocks: blocks.slice(dividerIndex + 1)
  }
}

function renderInlineRuns(
  runs: AgreementInlineRun[],
  colors: ThemeColors,
  isDark: boolean,
  variant: 'body' | 'meta'
) {
  const codeColor = isDark ? colors.primary : colors.primaryDark

  return runs.map((run, idx) => {
    if (run.type === 'code') {
      return (
        <Text key={idx} style={[styles.inlineHighlight, { color: codeColor }]}>
          {run.text}
        </Text>
      )
    }

    if (variant === 'meta') {
      if (idx === 0) {
        const colonIdx = run.text.search(/[：:]/)
        if (colonIdx > 0) {
          const label = run.text.slice(0, colonIdx + 1)
          const rest = run.text.slice(colonIdx + 1)
          return (
            <Text key={idx}>
              <Text style={[styles.metaLabel, { color: colors.textPrimary }]}>{label}</Text>
              <Text>{rest}</Text>
            </Text>
          )
        }
      }
      return <Text key={idx}>{run.text}</Text>
    }

    if (run.type === 'strong') {
      return (
        <Text key={idx} style={[styles.strongText, { color: colors.textPrimary }]}>
          {run.text}
        </Text>
      )
    }

    return <Text key={idx}>{run.text}</Text>
  })
}

export interface AgreementMarkdownBodyProps {
  blocks: AgreementMarkdownBlock[]
  maxHeight?: number
}

export const AgreementMarkdownBody: React.FC<AgreementMarkdownBodyProps> = ({
  blocks,
  maxHeight = 380
}) => {
  const { colors, isDark } = useNativeTheme()
  const { metaBlocks, bodyBlocks } = splitLeadingMetaBlocks(blocks)

  return (
    <ScrollView
      style={[styles.scroll, { maxHeight }]}
      contentContainerStyle={styles.scrollContent}
      indicatorStyle={scrollIndicatorStyle(isDark)}
      keyboardShouldPersistTaps="handled"
    >
      {metaBlocks.length > 0 ? (
        <View
          style={[
            styles.metaCard,
            { backgroundColor: colors.bgApp, borderColor: colors.borderMuted }
          ]}
        >
          {metaBlocks.map((block, idx) => (
            <Text key={`meta-${idx}`} style={[styles.metaText, { color: colors.textSecondary }]}>
              {renderInlineRuns(block.runs, colors, isDark, 'meta')}
            </Text>
          ))}
        </View>
      ) : null}

      {bodyBlocks.map((block, idx) => {
        if (block.type === 'divider') {
          return (
            <View key={idx} style={[styles.divider, { borderBottomColor: colors.borderMuted }]} />
          )
        }
        if (block.type === 'heading') {
          return (
            <Text
              key={idx}
              style={[
                block.level === 1 ? styles.h1 : block.level === 2 ? styles.h2 : styles.h3,
                { color: colors.textPrimary }
              ]}
            >
              {renderInlineRuns(block.runs, colors, isDark, 'body')}
            </Text>
          )
        }
        if (block.type === 'list-item') {
          return (
            <View key={idx} style={[styles.listRow, block.indent === 1 && styles.listRowNested]}>
              <Text
                style={[
                  styles.marker,
                  block.ordered && styles.orderedMarker,
                  { color: colors.textPrimary }
                ]}
              >
                {block.marker}
              </Text>
              <Text style={[styles.bodyText, styles.flex1, { color: colors.textSecondary }]}>
                {renderInlineRuns(block.runs, colors, isDark, 'body')}
              </Text>
            </View>
          )
        }
        return (
          <Text key={idx} style={[styles.bodyText, { color: colors.textSecondary }]}>
            {renderInlineRuns(block.runs, colors, isDark, 'body')}
          </Text>
        )
      })}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  flex1: {
    flex: 1,
    minWidth: 0
  },
  scroll: {
    marginBottom: sharedTokens.spacing.sm
  },
  scrollContent: {
    paddingRight: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.xs,
    gap: sharedTokens.spacing.sm
  },
  metaCard: {
    borderWidth: 1,
    borderRadius: sharedTokens.radius.sm,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus,
    gap: sharedTokens.spacing.xsPlus
  },
  metaText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '400',
    lineHeight: 19
  },
  metaLabel: {
    fontWeight: '500'
  },
  h1: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: mobileTypography.title.fontWeight,
    lineHeight: 22,
    marginTop: sharedTokens.spacing.xs
  },
  h2: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: mobileTypography.title.fontWeight,
    lineHeight: 21,
    marginTop: sharedTokens.spacing.xs
  },
  h3: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600',
    lineHeight: 20,
    marginTop: sharedTokens.spacing.xxs
  },
  bodyText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '400',
    lineHeight: 22
  },
  divider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    marginVertical: sharedTokens.spacing.xs
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: sharedTokens.spacing.xsPlus
  },
  listRowNested: {
    paddingLeft: sharedTokens.spacing.mdTight
  },
  marker: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600',
    lineHeight: 22
  },
  orderedMarker: {
    minWidth: 16
  },
  strongText: {
    fontWeight: '600'
  },
  inlineHighlight: {
    fontWeight: '500'
  }
})
