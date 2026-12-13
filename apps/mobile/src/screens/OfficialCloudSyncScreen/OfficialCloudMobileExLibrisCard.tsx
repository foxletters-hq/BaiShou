import React, { useId } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { Award, BookMarked, Ticket } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  formatKeepsakeFirstMetDotDate,
  resolveKeepsakeLeatherTheme,
  type useNativeTheme
} from '@baishou/ui/native'
import { officialCloudKeepsakeStyles as styles } from './official-cloud-keepsake.styles'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobileExLibrisCardProps {
  accountNickname?: string | null
  createdAt?: string | null
  ticketsCount: number
  titlesCount: number
  isDark: boolean
  colors: ThemeColors
}

export const OfficialCloudMobileExLibrisCard: React.FC<OfficialCloudMobileExLibrisCardProps> = ({
  accountNickname,
  createdAt,
  ticketsCount,
  titlesCount,
  isDark,
  colors
}) => {
  const { t } = useTranslation()
  const rawId = useId()
  const gradId = `exLibrisGrad_${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`
  const leather = resolveKeepsakeLeatherTheme(isDark)
  const [s0, s1, s2] = leather.gradientStops

  const cleanNickname = (accountNickname ?? '').trim()
  const firstMetDotDate = formatKeepsakeFirstMetDotDate(createdAt)
  const mainTitle = cleanNickname
    ? t('official_cloud.keepsake_ex_libris_name_only', '{{name}} 的纪念册', {
        name: cleanNickname
      })
    : t('official_cloud.keepsake_modal_title', '我的纪念册')

  return (
    <View
      testID="mobile-keepsake-ex-libris"
      style={[
        styles.exLibrisOuter,
        {
          backgroundColor: leather.parchmentBg,
          borderColor: leather.borderColor
        }
      ]}
    >
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg width="100%" height="100%" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
              <Stop offset={s0.offset} stopColor={s0.color} stopOpacity={s0.opacity} />
              <Stop offset={s1.offset} stopColor={s1.color} stopOpacity={s1.opacity} />
              <Stop offset={s2.offset} stopColor={s2.color} stopOpacity={s2.opacity} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${gradId})`} />
        </Svg>
      </View>

      <View style={[styles.exLibrisInner, { borderColor: leather.innerFrameColor }]}>
        <View
          pointerEvents="none"
          style={[styles.cornerOrnament, styles.cornerTl, { borderColor: leather.cornerColor }]}
        />
        <View
          pointerEvents="none"
          style={[styles.cornerOrnament, styles.cornerTr, { borderColor: leather.cornerColor }]}
        />
        <View
          pointerEvents="none"
          style={[styles.cornerOrnament, styles.cornerBl, { borderColor: leather.cornerColor }]}
        />
        <View
          pointerEvents="none"
          style={[styles.cornerOrnament, styles.cornerBr, { borderColor: leather.cornerColor }]}
        />

        <View style={styles.crestRow}>
          <View style={[styles.crestLine, { backgroundColor: leather.innerFrameColor }]} />
          <BookMarked size={12} color={leather.accentColor} strokeWidth={2} />
          <Text style={[styles.crestText, { color: leather.titleAccentColor }]}>
            {t('official_cloud.keepsake_ex_libris_crest', 'EX LIBRIS · KEEPSAKE')}
          </Text>
          <View style={[styles.crestLine, { backgroundColor: leather.innerFrameColor }]} />
        </View>

        <View style={styles.exLibrisMainRow}>
          <Text style={[styles.exLibrisTitle, { color: colors.textPrimary }]} numberOfLines={2}>
            {mainTitle}
          </Text>
        </View>

        <View style={styles.colophonRow}>
          {firstMetDotDate ? (
            <>
              <Text style={[styles.colophonText, { color: colors.textSecondary }]}>
                {t('official_cloud.keepsake_ex_libris_first_met', '初见于 {{date}}', {
                  date: firstMetDotDate
                })}
              </Text>
              <View style={[styles.colophonDiamond, { backgroundColor: leather.accentColor }]} />
            </>
          ) : null}
          <Text style={[styles.colophonText, { color: colors.textSecondary }]}>
            {t(
              'official_cloud.keepsake_ex_libris_collection_stats',
              '已珍藏 {{tickets}} 张票根 · {{titles}} 枚称号',
              {
                tickets: ticketsCount,
                titles: titlesCount
              }
            )}
          </Text>
        </View>
      </View>
    </View>
  )
}

export interface OfficialCloudMobileKeepsakeEmptyCardProps {
  kind: 'tickets' | 'titles'
  testID: string
  title: string
  hint: string
  isDark: boolean
  colors: ThemeColors
}

export const OfficialCloudMobileKeepsakeEmptyCard: React.FC<
  OfficialCloudMobileKeepsakeEmptyCardProps
> = ({ kind, testID, title, hint, isDark, colors }) => {
  const leather = resolveKeepsakeLeatherTheme(isDark)
  return (
    <View
      testID={testID}
      style={[
        styles.emptyBox,
        { backgroundColor: leather.parchmentBg, borderColor: leather.borderColor }
      ]}
    >
      <View
        style={[
          styles.emptyTicketArtwork,
          { backgroundColor: colors.bgSurface, borderColor: leather.accentColor }
        ]}
      >
        <View
          style={[
            styles.emptyTicketNotchLeft,
            { backgroundColor: colors.bgSurfacePaper, borderColor: leather.accentColor }
          ]}
        />
        {kind === 'tickets' ? (
          <Ticket size={18} color={leather.accentColor} strokeWidth={2} />
        ) : (
          <Award size={18} color={leather.accentColor} strokeWidth={2} />
        )}
        <View style={[styles.emptyStampRing, { borderColor: leather.accentColor }]}>
          <Text style={[styles.emptyStampGlyph, { color: leather.accentColor }]}>✦</Text>
        </View>
        <View
          style={[
            styles.emptyTicketNotchRight,
            { backgroundColor: colors.bgSurfacePaper, borderColor: leather.accentColor }
          ]}
        />
      </View>
      <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>{title}</Text>
      <Text style={[styles.emptyHint, { color: colors.textSecondary }]}>{hint}</Text>
    </View>
  )
}
