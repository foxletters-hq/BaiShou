import React from 'react'
import { Check, Copy, Eye, EyeOff, Pencil } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  formatKeepsakeFirstMetDotDate,
  formatKeepsakeTicketPlanSummary,
  isKeepsakePaymentOrderTicket,
  resolveBaiShouCloudTicketSeasonPreset,
  resolveKeepsakeSeasonName,
  type BaiShouCloudRedeemedTicketDto,
  type BaiShouCloudTitleStylePreset
} from '@baishou/shared'
import { Button } from '@baishou/ui'
import { formatCloudDate } from './official-cloud-format.util'
import styles from './OfficialCloudSync.module.css'
import cardStyles from './OfficialCloudKeepsakeCards.module.css'

export const MAX_KEEPSAKE_TICKET_NOTE_LENGTH = 200

function resolveTicketSeasonClass(preset: BaiShouCloudTitleStylePreset): string {
  switch (preset) {
    case 'sakura':
      return cardStyles.ticketSakura
    case 'breeze':
      return cardStyles.ticketBreeze
    case 'serene':
      return cardStyles.ticketSerene
    case 'amber':
    default:
      return cardStyles.ticketAmber
  }
}

export interface OfficialCloudKeepsakeTicketCardProps {
  ticket: BaiShouCloudRedeemedTicketDto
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

export const OfficialCloudKeepsakeTicketCard: React.FC<OfficialCloudKeepsakeTicketCardProps> = ({
  ticket,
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
  const seasonPreset = resolveBaiShouCloudTicketSeasonPreset(ticket.planId)
  const seasonName = resolveKeepsakeSeasonName(seasonPreset, t)
  const isPaymentOrder = isKeepsakePaymentOrderTicket(ticket)
  const displayedCode = isRevealed && ticket.plainCode ? ticket.plainCode : ticket.codeMasked
  const stampDotDate = formatKeepsakeFirstMetDotDate(ticket.redeemedAt) ?? '----.--.--'

  const revealTitle = isPaymentOrder
    ? isRevealed
      ? t('official_cloud.keepsake_ticket_hide_order_no', '隐藏完整订单号')
      : t('official_cloud.keepsake_ticket_show_order_no', '显示完整订单号')
    : isRevealed
      ? t('official_cloud.keepsake_ticket_hide_code', '隐藏完整兑换码')
      : t('official_cloud.keepsake_ticket_show_code', '显示完整兑换码')

  const copyTitle = isPaymentOrder
    ? t('official_cloud.keepsake_ticket_copy_order_no', '复制订单号')
    : t('official_cloud.keepsake_ticket_copy_code', '复制兑换码')

  return (
    <article
      className={`${cardStyles.ticketCard} ${resolveTicketSeasonClass(seasonPreset)}`}
      data-testid={`keepsake-ticket-${ticket.id}`}
      data-season-preset={seasonPreset}
      data-ticket-kind={isPaymentOrder ? 'payment_order' : 'redeem_code'}
    >
      <div className={cardStyles.ticketUpper}>
        <div className={cardStyles.ticketHeadRow}>
          <div className={cardStyles.ticketMetaCol}>
            <div className={cardStyles.ticketRibbonRow}>
              <span className={cardStyles.seasonSealPill}>
                <span className={cardStyles.seasonSealGem} aria-hidden />
                {t('official_cloud.keepsake_ticket_season_tag', '{{season}}纪念券', {
                  season: seasonName
                })}
              </span>
              <span className={cardStyles.ticketKindPill}>
                {isPaymentOrder
                  ? t('official_cloud.keepsake_ticket_kind_order', '订阅订单')
                  : t('official_cloud.keepsake_ticket_kind_redeem', '礼赠兑换')}
              </span>
            </div>

            <span className={cardStyles.ticketPlanTitle}>
              {formatKeepsakeTicketPlanSummary(ticket, t)}
            </span>

            <span className={cardStyles.ticketDateText}>
              {isPaymentOrder
                ? t('official_cloud.keepsake_ticket_paid_at', '支付于 {{date}}', {
                    date: formatCloudDate(ticket.redeemedAt, t)
                  })
                : t('official_cloud.keepsake_ticket_redeemed_at', '核销于 {{date}}', {
                    date: formatCloudDate(ticket.redeemedAt, t)
                  })}
            </span>
          </div>

          <div
            className={cardStyles.postmarkStamp}
            aria-hidden
            data-testid={`keepsake-ticket-stamp-${ticket.id}`}
          >
            <div className={cardStyles.postmarkInnerRing}>
              <span className={cardStyles.postmarkBrand}>
                {t('official_cloud.keepsake_ticket_stamp_brand', 'BAISHOU')}
              </span>
              <span className={cardStyles.postmarkAction}>
                {isPaymentOrder
                  ? t('official_cloud.keepsake_ticket_stamp_order', '订阅纪念')
                  : t('official_cloud.keepsake_ticket_stamp_verified', '纪念核销')}
              </span>
              <span className={cardStyles.postmarkDate}>{stampDotDate}</span>
            </div>
          </div>
        </div>

        <div className={cardStyles.serialRow}>
          <div className={cardStyles.serialCodeGroup}>
            <span className={cardStyles.serialLabel}>
              {isPaymentOrder
                ? t('official_cloud.keepsake_ticket_order_no_label', '订单号')
                : t('official_cloud.keepsake_ticket_code_label', '兑换码')}
            </span>
            <span
              className={cardStyles.serialCode}
              data-testid={`keepsake-ticket-code-${ticket.id}`}
            >
              {displayedCode}
            </span>
          </div>

          {ticket.plainCode ? (
            <div className={cardStyles.serialActions}>
              <Button
                type="button"
                variant="outlined"
                size="small"
                className={cardStyles.iconActionBtn}
                onClick={() => onToggleReveal(ticket.id)}
                title={revealTitle}
                aria-label={revealTitle}
                data-testid={`keepsake-ticket-toggle-${ticket.id}`}
              >
                {isRevealed ? <EyeOff size={14} /> : <Eye size={14} />}
              </Button>
              <Button
                type="button"
                variant="outlined"
                size="small"
                className={cardStyles.iconActionBtn}
                onClick={() => onCopyPlainCode(ticket)}
                title={copyTitle}
                aria-label={copyTitle}
                data-testid={`keepsake-ticket-copy-${ticket.id}`}
              >
                {isCopied ? <Check size={14} /> : <Copy size={14} />}
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      <div className={cardStyles.ticketTearDivider} aria-hidden>
        <span className={cardStyles.notchLeft} />
        <div className={cardStyles.ticketTearLine} />
        <span className={cardStyles.notchRight} />
      </div>

      <div className={cardStyles.ticketLower}>
        {ticket.adminMessage?.trim() ? (
          <blockquote className={cardStyles.adminQuote}>
            <div className={cardStyles.adminQuoteHead}>
              <span className={cardStyles.adminQuoteLabel}>
                {t('official_cloud.keepsake_ticket_admin_message_label', '官方寄语')}
              </span>
              <span className={cardStyles.adminQuoteMark} aria-hidden>
                “
              </span>
            </div>
            <p className={cardStyles.adminQuoteText}>{ticket.adminMessage.trim()}</p>
          </blockquote>
        ) : null}

        <div className={cardStyles.noteSection}>
          {isEditing ? (
            <>
              <div className={cardStyles.noteHeaderRow}>
                <span className={cardStyles.noteLabel}>
                  {t('official_cloud.keepsake_ticket_note_label', '我的手账批注')}
                </span>
              </div>
              <textarea
                className={cardStyles.noteTextarea}
                value={noteDraft}
                maxLength={MAX_KEEPSAKE_TICKET_NOTE_LENGTH}
                readOnly={isSaving}
                onChange={(e) => onChangeNoteDraft(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !isSaving) {
                    e.preventDefault()
                    onSaveNote(ticket.id)
                  }
                }}
                placeholder={t(
                  'official_cloud.keepsake_ticket_note_placeholder',
                  '写下此刻的心情或纪念小记（最多 200 字）…'
                )}
                data-testid={`keepsake-ticket-note-input-${ticket.id}`}
              />
              {saveError ? (
                <p
                  className={cardStyles.noteErrorText}
                  role="alert"
                  data-testid={`keepsake-ticket-note-error-${ticket.id}`}
                >
                  {saveError}
                </p>
              ) : null}
              <div className={cardStyles.noteEditFooter}>
                <span className={cardStyles.charCount}>
                  {t('official_cloud.keepsake_ticket_note_char_count', '{{count}} / {{max}}', {
                    count: noteDraft.length,
                    max: MAX_KEEPSAKE_TICKET_NOTE_LENGTH
                  })}
                </span>
                <div className={cardStyles.noteBtnGroup}>
                  <Button
                    type="button"
                    variant="outlined"
                    size="small"
                    disabled={isSaving}
                    onClick={onCancelEditNote}
                  >
                    {t('common.cancel', '取消')}
                  </Button>
                  <Button
                    type="button"
                    variant="elevated"
                    size="small"
                    className={styles.primaryBtn}
                    isLoading={isSaving}
                    onClick={() => onSaveNote(ticket.id)}
                    data-testid={`keepsake-ticket-note-save-${ticket.id}`}
                  >
                    {t('official_cloud.keepsake_ticket_note_save', '保存备注')}
                  </Button>
                </div>
              </div>
            </>
          ) : ticket.userNote?.trim() ? (
            <div className={cardStyles.noteSavedPaper}>
              <div className={cardStyles.noteHeaderRow}>
                <span className={cardStyles.noteLabel}>
                  {t('official_cloud.keepsake_ticket_note_label', '我的手账批注')}
                </span>
                <Button
                  type="button"
                  variant="outlined"
                  size="small"
                  className={cardStyles.iconActionBtn}
                  onClick={() => onStartEditNote(ticket)}
                  title={t('official_cloud.keepsake_ticket_note_edit', '编辑备注')}
                  aria-label={t('official_cloud.keepsake_ticket_note_edit', '编辑备注')}
                  data-testid={`keepsake-ticket-note-edit-${ticket.id}`}
                >
                  <Pencil size={13} />
                </Button>
              </div>
              <p className={cardStyles.noteTextDisplay}>{ticket.userNote.trim()}</p>
            </div>
          ) : (
            <Button
              type="button"
              variant="outlined"
              size="small"
              className={cardStyles.dashedNoteBtn}
              onClick={() => onStartEditNote(ticket)}
              data-testid={`keepsake-ticket-note-add-${ticket.id}`}
            >
              <Pencil size={12} />
              <span>{t('official_cloud.keepsake_ticket_note_add', '添一笔私人纪念批注…')}</span>
            </Button>
          )}
        </div>
      </div>
    </article>
  )
}
