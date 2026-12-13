import React, { useId } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import Svg, { Defs, Line, LinearGradient, Rect, Stop } from 'react-native-svg'
import { Check, Copy, Eye, EyeOff, Pencil } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  resolveBaiShouCloudTicketSeasonPreset,
  type BaiShouCloudRedeemedTicketDto
} from '@baishou/shared'
import {
  Button,
  formatKeepsakeFirstMetDotDate,
  formatKeepsakeTicketPlanSummary,
  isKeepsakePaymentOrderTicket,
  resolveKeepsakeSeasonName,
  resolveKeepsakeSeasonPalette,
  type useNativeTheme
} from '@baishou/ui/native'
import { officialCloudKeepsakeCardStyles as cardStyles } from './official-cloud-keepsake-cards.styles'
import { formatOfficialCloudLocalDateTime } from './official-cloud-mobile.utils'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export const MAX_MOBILE_KEEPSAKE_NOTE_LENGTH = 200

const SLASH_X_OFFSETS = [140, 162, 184, 206, 228, 250, 272] as const

export interface OfficialCloudMobileKeepsakeTicketCardProps {
  ticket: BaiShouCloudRedeemedTicketDto
  colors: ThemeColors
  isDark: boolean
  isRevealed: boolean
  isCopied: boolean
  isEditing: boolean
  isSaving: boolean
  noteDraft: string
  saveError?: string | null
  onToggleReveal: (ticketId: string) => void
  onCopyPlainCode: (ticket: BaiShouCloudRedeemedTicketDto) => void
  onStartEditNote: (ticket: BaiShouCloudRedeemedTicketDto) => void
  onCancelEditNote: () => void
  onChangeNoteDraft: (next: string) => void
  onSaveNote: (ticketId: string) => void
}

export const OfficialCloudMobileKeepsakeTicketCard: React.FC<
  OfficialCloudMobileKeepsakeTicketCardProps
> = ({
  ticket,
  colors,
  isDark,
  isRevealed,
  isCopied,
  isEditing,
  isSaving,
  noteDraft,
  saveError,
  onToggleReveal,
  onCopyPlainCode,
  onStartEditNote,
  onCancelEditNote,
  onChangeNoteDraft,
  onSaveNote
}) => {
  const { t } = useTranslation()
  const rawId = useId()
  const gradId = `ticketUpper_${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`

  const seasonPreset = resolveBaiShouCloudTicketSeasonPreset(ticket.planId)
  const seasonName = resolveKeepsakeSeasonName(seasonPreset, t)
  const palette = resolveKeepsakeSeasonPalette(seasonPreset, isDark)
  const [s0, s1, s2] = palette.gradientStops
  const isPaymentOrder = isKeepsakePaymentOrderTicket(ticket)
  const displayedCode = isRevealed && ticket.plainCode ? ticket.plainCode : ticket.codeMasked
  const stampDotDate = formatKeepsakeFirstMetDotDate(ticket.redeemedAt) ?? '----.--.--'

  const revealAria = isPaymentOrder
    ? isRevealed
      ? t('official_cloud.keepsake_ticket_hide_order_no', '隐藏完整订单号')
      : t('official_cloud.keepsake_ticket_show_order_no', '显示完整订单号')
    : isRevealed
      ? t('official_cloud.keepsake_ticket_hide_code', '隐藏完整兑换码')
      : t('official_cloud.keepsake_ticket_show_code', '显示完整兑换码')

  const copyAria = isPaymentOrder
    ? t('official_cloud.keepsake_ticket_copy_order_no', '复制订单号')
    : t('official_cloud.keepsake_ticket_copy_code', '复制兑换码')

  return (
    <View
      testID={`mobile-keepsake-ticket-${ticket.id}`}
      style={[
        cardStyles.ticketCard,
        {
          backgroundColor: colors.bgSurface,
          borderColor: palette.borderColor
        }
      ]}
    >
      <View style={[cardStyles.ticketUpper, { backgroundColor: palette.surfaceTint }]}>
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Svg width="100%" height="100%" viewBox="0 0 300 120" preserveAspectRatio="none">
            <Defs>
              <LinearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
                <Stop offset={s0.offset} stopColor={s0.color} stopOpacity={s0.opacity} />
                <Stop offset={s1.offset} stopColor={s1.color} stopOpacity={s1.opacity} />
                <Stop offset={s2.offset} stopColor={s2.color} stopOpacity={s2.opacity} />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="300" height="120" fill={`url(#${gradId})`} />
            {SLASH_X_OFFSETS.map((x) => (
              <Line
                key={x}
                x1={x}
                y1={0}
                x2={x - 52}
                y2={120}
                stroke={palette.slashPatternColor}
                strokeOpacity={palette.slashPatternOpacity}
                strokeWidth={1.2}
              />
            ))}
          </Svg>
        </View>

        <View style={cardStyles.ticketHeadRow}>
          <View style={cardStyles.ticketMetaCol}>
            <View style={cardStyles.ribbonRow}>
              <View
                style={[
                  cardStyles.seasonSealPill,
                  {
                    backgroundColor: colors.bgSurface,
                    borderColor: palette.borderColor
                  }
                ]}
              >
                <View style={[cardStyles.seasonSealGem, { backgroundColor: palette.iconColor }]} />
                <Text style={[cardStyles.seasonSealText, { color: palette.textColor }]}>
                  {t('official_cloud.keepsake_ticket_season_tag', '{{season}}纪念券', {
                    season: seasonName
                  })}
                </Text>
              </View>

              <View
                style={[
                  cardStyles.kindPill,
                  {
                    backgroundColor: colors.bgSurface,
                    borderColor: colors.borderMuted
                  }
                ]}
              >
                <Text style={[cardStyles.kindPillText, { color: colors.textSecondary }]}>
                  {isPaymentOrder
                    ? t('official_cloud.keepsake_ticket_kind_order', '订阅订单')
                    : t('official_cloud.keepsake_ticket_kind_redeem', '礼赠兑换')}
                </Text>
              </View>
            </View>

            <Text
              style={[cardStyles.ticketPlanTitle, { color: palette.textColor }]}
              numberOfLines={1}
            >
              {formatKeepsakeTicketPlanSummary(ticket, t)}
            </Text>

            <Text style={[cardStyles.ticketDate, { color: colors.textSecondary }]}>
              {isPaymentOrder
                ? t('official_cloud.keepsake_ticket_paid_at', '支付于 {{date}}', {
                    date: formatOfficialCloudLocalDateTime(ticket.redeemedAt)
                  })
                : t('official_cloud.keepsake_ticket_redeemed_at', '核销于 {{date}}', {
                    date: formatOfficialCloudLocalDateTime(ticket.redeemedAt)
                  })}
            </Text>
          </View>

          <View
            pointerEvents="none"
            testID={`mobile-keepsake-ticket-stamp-${ticket.id}`}
            style={[cardStyles.postmarkOuter, { borderColor: palette.stampColor }]}
          >
            <View style={[cardStyles.postmarkInner, { borderColor: palette.stampColor }]}>
              <View style={cardStyles.postmarkScaleWrap}>
                <Text style={[cardStyles.postmarkBrand, { color: palette.stampColor }]}>
                  {t('official_cloud.keepsake_ticket_stamp_brand', 'BAISHOU')}
                </Text>
                <Text style={[cardStyles.postmarkAction, { color: palette.stampColor }]}>
                  {isPaymentOrder
                    ? t('official_cloud.keepsake_ticket_stamp_order', '订阅纪念')
                    : t('official_cloud.keepsake_ticket_stamp_verified', '纪念核销')}
                </Text>
                <Text style={[cardStyles.postmarkDate, { color: palette.stampColor }]}>
                  {stampDotDate}
                </Text>
              </View>
            </View>
          </View>
        </View>

        <View
          style={[
            cardStyles.serialBar,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderMuted
            }
          ]}
        >
          <View style={cardStyles.serialLeft}>
            <Text style={[cardStyles.serialLabel, { color: colors.textTertiary }]}>
              {isPaymentOrder
                ? t('official_cloud.keepsake_ticket_order_no_label', '订单号')
                : t('official_cloud.keepsake_ticket_code_label', '兑换码')}
            </Text>
            <Text
              testID={`mobile-keepsake-ticket-code-${ticket.id}`}
              style={[cardStyles.serialCode, { color: colors.textPrimary }]}
              numberOfLines={1}
              selectable
            >
              {displayedCode}
            </Text>
          </View>

          {ticket.plainCode ? (
            <View style={cardStyles.serialActions}>
              <Pressable
                testID={`mobile-keepsake-ticket-toggle-${ticket.id}`}
                onPress={() => onToggleReveal(ticket.id)}
                accessibilityRole="button"
                accessibilityLabel={revealAria}
                style={({ pressed }) => [
                  cardStyles.iconBtn,
                  pressed && { backgroundColor: colors.bgSurfaceHigh }
                ]}
              >
                {isRevealed ? (
                  <EyeOff size={15} color={colors.textSecondary} />
                ) : (
                  <Eye size={15} color={colors.textSecondary} />
                )}
              </Pressable>

              <Pressable
                testID={`mobile-keepsake-ticket-copy-${ticket.id}`}
                onPress={() => onCopyPlainCode(ticket)}
                accessibilityRole="button"
                accessibilityLabel={copyAria}
                style={({ pressed }) => [
                  cardStyles.iconBtn,
                  pressed && { backgroundColor: colors.bgSurfaceHigh }
                ]}
              >
                {isCopied ? (
                  <Check size={15} color={colors.success} />
                ) : (
                  <Copy size={15} color={colors.textSecondary} />
                )}
              </Pressable>
            </View>
          ) : null}
        </View>
      </View>

      <View style={[cardStyles.tearRow, { backgroundColor: colors.bgSurface }]}>
        <View style={[cardStyles.tearDash, { borderTopColor: palette.borderColor }]} />
        <View
          style={[
            cardStyles.notchLeft,
            {
              backgroundColor: colors.bgSurfacePaper,
              borderColor: palette.borderColor
            }
          ]}
        />
        <View
          style={[
            cardStyles.notchRight,
            {
              backgroundColor: colors.bgSurfacePaper,
              borderColor: palette.borderColor
            }
          ]}
        />
      </View>

      <View style={[cardStyles.ticketLower, { backgroundColor: colors.bgSurface }]}>
        {ticket.adminMessage?.trim() ? (
          <View
            style={[
              cardStyles.adminQuote,
              {
                backgroundColor: palette.surfaceTint,
                borderLeftColor: palette.iconColor
              }
            ]}
          >
            <View style={cardStyles.adminQuoteHead}>
              <Text style={[cardStyles.adminQuoteLabel, { color: palette.textColor }]}>
                {t('official_cloud.keepsake_ticket_admin_message_label', '官方寄语')}
              </Text>
              <Text style={[cardStyles.adminQuoteMark, { color: palette.iconColor }]}>“</Text>
            </View>
            <Text style={[cardStyles.adminQuoteText, { color: colors.textSecondary }]}>
              {ticket.adminMessage.trim()}
            </Text>
          </View>
        ) : null}

        <View style={cardStyles.noteBlock}>
          {isEditing ? (
            <>
              <Text style={[cardStyles.noteLabel, { color: colors.textSecondary }]}>
                {t('official_cloud.keepsake_ticket_note_label', '我的手账批注')}
              </Text>
              <TextInput
                testID={`mobile-keepsake-note-input-${ticket.id}`}
                value={noteDraft}
                onChangeText={onChangeNoteDraft}
                maxLength={MAX_MOBILE_KEEPSAKE_NOTE_LENGTH}
                editable={!isSaving}
                multiline
                placeholder={t(
                  'official_cloud.keepsake_ticket_note_placeholder',
                  '写下此刻的心情或纪念小记（最多 200 字）…'
                )}
                placeholderTextColor={colors.textTertiary}
                style={[
                  cardStyles.noteInput,
                  {
                    backgroundColor: colors.bgSurface,
                    borderColor: colors.borderControl,
                    color: colors.textPrimary
                  }
                ]}
              />
              {saveError ? (
                <Text
                  testID={`mobile-keepsake-note-error-${ticket.id}`}
                  style={[cardStyles.noteErrorText, { color: colors.error }]}
                >
                  {saveError}
                </Text>
              ) : null}
              <View style={cardStyles.noteFooterRow}>
                <Text style={[cardStyles.charCounter, { color: colors.textTertiary }]}>
                  {t('official_cloud.keepsake_ticket_note_char_count', '{{count}} / {{max}}', {
                    count: noteDraft.length,
                    max: MAX_MOBILE_KEEPSAKE_NOTE_LENGTH
                  })}
                </Text>
                <View style={cardStyles.noteBtnRow}>
                  <Button
                    testID={`mobile-keepsake-note-cancel-${ticket.id}`}
                    variant="outline"
                    size="sm"
                    isDisabled={isSaving}
                    onPress={onCancelEditNote}
                  >
                    {t('common.cancel', '取消')}
                  </Button>
                  <Button
                    testID={`mobile-keepsake-note-save-${ticket.id}`}
                    variant="brand"
                    size="sm"
                    isLoading={isSaving}
                    isDisabled={isSaving}
                    onPress={() => onSaveNote(ticket.id)}
                  >
                    {t('official_cloud.keepsake_ticket_note_save', '保存备注')}
                  </Button>
                </View>
              </View>
            </>
          ) : ticket.userNote?.trim() ? (
            <View
              style={[
                cardStyles.noteSavedPaper,
                {
                  backgroundColor: colors.bgApp,
                  borderColor: colors.borderControl
                }
              ]}
            >
              <View style={cardStyles.noteHeaderRow}>
                <Text style={[cardStyles.noteLabel, { color: colors.textSecondary }]}>
                  {t('official_cloud.keepsake_ticket_note_label', '我的手账批注')}
                </Text>
                <Pressable
                  testID={`mobile-keepsake-note-edit-${ticket.id}`}
                  onPress={() => onStartEditNote(ticket)}
                  accessibilityRole="button"
                  accessibilityLabel={t('official_cloud.keepsake_ticket_note_edit', '编辑备注')}
                  style={({ pressed }) => [
                    cardStyles.iconBtn,
                    pressed && { backgroundColor: colors.bgSurfaceHigh }
                  ]}
                >
                  <Pencil size={14} color={colors.textSecondary} />
                </Pressable>
              </View>
              <Text style={[cardStyles.noteBodyText, { color: colors.textPrimary }]}>
                {ticket.userNote.trim()}
              </Text>
            </View>
          ) : (
            <Pressable
              testID={`mobile-keepsake-note-add-${ticket.id}`}
              onPress={() => onStartEditNote(ticket)}
              accessibilityRole="button"
              style={({ pressed }) => [
                cardStyles.addNoteBtn,
                {
                  backgroundColor: colors.bgApp,
                  borderColor: colors.borderControl,
                  opacity: pressed ? 0.72 : 1
                }
              ]}
            >
              <Pencil size={12} color={colors.textSecondary} />
              <Text style={[cardStyles.addNoteBtnText, { color: colors.textSecondary }]}>
                {t('official_cloud.keepsake_ticket_note_add', '添一笔私人纪念批注…')}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    </View>
  )
}
