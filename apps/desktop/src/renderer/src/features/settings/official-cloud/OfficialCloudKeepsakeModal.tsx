import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Award, ChevronLeft, ChevronRight, RefreshCw, Ticket } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  applyKeepsakeEquippedTitleUpdate,
  applyKeepsakeTicketNoteUpdate,
  clearCachedKeepsakes,
  DEFAULT_KEEPSAKES_TICKETS_PAGE_SIZE,
  getCachedKeepsakes,
  getKeepsakesCacheMutationEpoch,
  isKeepsakePaymentOrderTicket,
  normalizeBaiShouCloudClientErrorMessage,
  normalizeKeepsakesPagination,
  patchCachedKeepsakes,
  resolveCloudUserTitleLabel,
  setCachedKeepsakes,
  type BaiShouCloudAccountKeepsakesDto,
  type BaiShouCloudEquipTitleResultDto,
  type BaiShouCloudRedeemedTicketDto,
  type BaiShouCloudUpdateTicketNoteResultDto,
  type BaiShouCloudUserTitleDto
} from '@baishou/shared'
import { Button, Modal, SegmentedControl, useToast } from '@baishou/ui'
import { notifyOfficialCloudStatusChanged } from '../../../lib/incremental-sync-config-events'
import {
  getDesktopCloudRestartRequiredMessage,
  invokeBaiShouCloudIpc,
  isBaiShouCloudStaleMainBridgeError
} from './official-cloud-ipc.util'
import { KeepsakeExLibrisCard } from './KeepsakeExLibrisCard'
import { KeepsakeTitleShowcaseCard } from './KeepsakeTitleShowcaseCard'
import {
  MAX_KEEPSAKE_TICKET_NOTE_LENGTH,
  OfficialCloudKeepsakeTicketCard
} from './OfficialCloudKeepsakeTicketCard'
import modalStyles from './OfficialCloudModals.module.css'
import styles from './OfficialCloudSync.module.css'
import keepsakeStyles from './OfficialCloudKeepsakeModal.module.css'

type KeepsakeTab = 'tickets' | 'titles'

interface ScopedKeepsakesState {
  scopeKey: string
  data: BaiShouCloudAccountKeepsakesDto
}

export interface OfficialCloudKeepsakeModalProps {
  isOpen: boolean
  userId?: string | null
  accountNickname?: string | null
  createdAt?: string | null
  equippedTitle?: BaiShouCloudUserTitleDto | null
  onClose: () => void
  onEquippedChanged?: (nextTitle: BaiShouCloudUserTitleDto | null) => void
}

export const OfficialCloudKeepsakeModal: React.FC<OfficialCloudKeepsakeModalProps> = ({
  isOpen,
  userId,
  accountNickname,
  createdAt,
  onClose,
  onEquippedChanged
}) => {
  const { t } = useTranslation()
  const loadFailedFallback = t(
    'official_cloud.keepsake_load_failed',
    '暂时无法读取纪念册数据，请稍后重试'
  )
  const i18nRef = useRef({ t, loadFailedFallback })
  i18nRef.current = { t, loadFailedFallback }
  const toast = useToast()

  const [activeTab, setActiveTab] = useState<KeepsakeTab>('tickets')
  const [ticketPage, setTicketPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [scopedState, setScopedState] = useState<ScopedKeepsakesState | null>(null)

  const [revealedTicketIds, setRevealedTicketIds] = useState<Record<string, boolean>>({})
  const [copiedTicketId, setCopiedTicketId] = useState<string | null>(null)
  const [editingTicketId, setEditingTicketId] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState('')
  const [noteSaveError, setNoteSaveError] = useState<string | null>(null)
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null)
  const [equippingTitleId, setEquippingTitleId] = useState<string | null>(null)

  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)
  const mutationSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const cleanUserId = (userId ?? '').trim() || null
  const currentScopeKey = `${cleanUserId ?? '__anon__'}::p${ticketPage}`
  const keepsakes =
    (scopedState?.scopeKey === currentScopeKey ? scopedState.data : null) ??
    getCachedKeepsakes(cleanUserId, ticketPage)

  const loadKeepsakes = useCallback(
    async (targetPage: number) => {
      const requestUid = cleanUserId
      const reqSeq = ++loadSeqRef.current
      const startMutationSeq = mutationSeqRef.current
      const startCacheEpoch = getKeepsakesCacheMutationEpoch()
      setLoading(true)
      setLoadError(null)
      try {
        const data = await invokeBaiShouCloudIpc<BaiShouCloudAccountKeepsakesDto>(
          'getKeepsakes',
          'baishouCloud:getKeepsakes',
          { page: targetPage, pageSize: DEFAULT_KEEPSAKES_TICKETS_PAGE_SIZE }
        )
        if (
          !mountedRef.current ||
          reqSeq !== loadSeqRef.current ||
          mutationSeqRef.current !== startMutationSeq ||
          getKeepsakesCacheMutationEpoch() !== startCacheEpoch
        ) {
          return
        }
        const ticketsList = Array.isArray(data?.redeemedTickets) ? data.redeemedTickets : []
        const normalized: BaiShouCloudAccountKeepsakesDto = {
          equippedTitleId: data?.equippedTitleId ?? null,
          titles: Array.isArray(data?.titles) ? data.titles : [],
          redeemedTickets: ticketsList,
          ticketsPagination: normalizeKeepsakesPagination(
            data?.ticketsPagination,
            ticketsList.length,
            targetPage,
            DEFAULT_KEEPSAKES_TICKETS_PAGE_SIZE
          )
        }
        const saved = setCachedKeepsakes(requestUid, normalized, targetPage)
        setScopedState({
          scopeKey: `${requestUid ?? '__anon__'}::p${saved.ticketsPagination?.page ?? targetPage}`,
          data: saved
        })
      } catch (err: unknown) {
        if (!mountedRef.current || reqSeq !== loadSeqRef.current) return
        const msg = isBaiShouCloudStaleMainBridgeError(err)
          ? getDesktopCloudRestartRequiredMessage(i18nRef.current.t)
          : normalizeBaiShouCloudClientErrorMessage(err, i18nRef.current.loadFailedFallback)
        setLoadError(msg)
      } finally {
        if (mountedRef.current && reqSeq === loadSeqRef.current) {
          setLoading(false)
        }
      }
    },
    [cleanUserId]
  )

  useEffect(() => {
    if (!cleanUserId) {
      clearCachedKeepsakes()
      setScopedState(null)
    }
    setTicketPage(1)
  }, [cleanUserId])

  useEffect(() => {
    setRevealedTicketIds({})
    setCopiedTicketId(null)
    setEditingTicketId(null)
    setNoteDraft('')
    setNoteSaveError(null)
    if (!isOpen) {
      loadSeqRef.current += 1
      setLoading(false)
      setTicketPage(1)
      return
    }
    void loadKeepsakes(ticketPage)
  }, [isOpen, ticketPage, loadKeepsakes])

  const handleCopyPlainCode = async (ticket: BaiShouCloudRedeemedTicketDto) => {
    if (!ticket.plainCode) return
    try {
      await navigator.clipboard.writeText(ticket.plainCode)
      setCopiedTicketId(ticket.id)
      toast.showSuccess(
        isKeepsakePaymentOrderTicket(ticket)
          ? t('official_cloud.keepsake_ticket_order_copied', '已复制订单号')
          : t('official_cloud.keepsake_ticket_code_copied', '已复制完整兑换码')
      )
      window.setTimeout(() => {
        setCopiedTicketId((cur) => (cur === ticket.id ? null : cur))
      }, 1500)
    } catch {
      // ignore clipboard write error
    }
  }

  const handleSaveTicketNote = async (ticketId: string) => {
    if (savingNoteId) return
    const savePage = ticketPage
    const saveScopeKey = currentScopeKey
    const saveUid = cleanUserId
    setSavingNoteId(ticketId)
    setNoteSaveError(null)
    try {
      const trimmed = noteDraft.trim().slice(0, MAX_KEEPSAKE_TICKET_NOTE_LENGTH)
      const res = await invokeBaiShouCloudIpc<BaiShouCloudUpdateTicketNoteResultDto>(
        'updateKeepsakeTicketNote',
        'baishouCloud:updateKeepsakeTicketNote',
        { ticketId, userNote: trimmed || null }
      )
      mutationSeqRef.current += 1
      const applyPatch = (prev: BaiShouCloudAccountKeepsakesDto) =>
        applyKeepsakeTicketNoteUpdate(prev, ticketId, res.userNote ?? null)
      const patched = patchCachedKeepsakes(saveUid, applyPatch, savePage)
      if (!mountedRef.current) return
      setScopedState((prev) => {
        if (prev && prev.scopeKey !== saveScopeKey) return prev
        if (patched) return { scopeKey: saveScopeKey, data: patched }
        return prev ? { ...prev, data: applyPatch(prev.data) } : prev
      })
      setEditingTicketId(null)
      setNoteSaveError(null)
      toast.showSuccess(t('official_cloud.keepsake_ticket_note_saved', '已保存票根备注'))
    } catch (err: unknown) {
      const msg = isBaiShouCloudStaleMainBridgeError(err)
        ? getDesktopCloudRestartRequiredMessage(t)
        : normalizeBaiShouCloudClientErrorMessage(
            err,
            t('official_cloud.keepsake_ticket_note_save_failed', '保存备注失败，请稍后重试')
          )
      if (mountedRef.current) setNoteSaveError(msg)
      toast.showError(msg)
    } finally {
      if (mountedRef.current) setSavingNoteId(null)
    }
  }

  const handleToggleEquipTitle = async (item: BaiShouCloudUserTitleDto) => {
    const nextTitleId = keepsakes?.equippedTitleId === item.id ? null : item.id
    const savePage = ticketPage
    const saveScopeKey = currentScopeKey
    const saveUid = cleanUserId
    setEquippingTitleId(item.id)
    try {
      const res = await invokeBaiShouCloudIpc<BaiShouCloudEquipTitleResultDto>(
        'equipTitle',
        'baishouCloud:equipTitle',
        { titleId: nextTitleId }
      )
      mutationSeqRef.current += 1
      const applyPatch = (prev: BaiShouCloudAccountKeepsakesDto) =>
        applyKeepsakeEquippedTitleUpdate(prev, res.equippedTitleId ?? null)
      const patched = patchCachedKeepsakes(saveUid, applyPatch, savePage)
      if (!mountedRef.current) return
      setScopedState((prev) => {
        if (prev && prev.scopeKey !== saveScopeKey) return prev
        if (patched) return { scopeKey: saveScopeKey, data: patched }
        return prev ? { ...prev, data: applyPatch(prev.data) } : prev
      })
      notifyOfficialCloudStatusChanged()
      onEquippedChanged?.(res.equippedTitle ?? null)
      toast.showSuccess(
        nextTitleId
          ? t('official_cloud.keepsake_title_equipped_toast', '已佩戴称号「{{label}}」', {
              label: resolveCloudUserTitleLabel(item, t)
            })
          : t('official_cloud.keepsake_title_unequipped_toast', '已卸下当前称号')
      )
    } catch (err: unknown) {
      const msg = isBaiShouCloudStaleMainBridgeError(err)
        ? getDesktopCloudRestartRequiredMessage(t)
        : normalizeBaiShouCloudClientErrorMessage(
            err,
            t('official_cloud.keepsake_title_equip_failed', '切换称号状态失败，请稍后重试')
          )
      toast.showError(msg)
    } finally {
      if (mountedRef.current) setEquippingTitleId(null)
    }
  }

  const tickets = keepsakes?.redeemedTickets ?? []
  const titles = keepsakes?.titles ?? []
  const pagination = normalizeKeepsakesPagination(
    keepsakes?.ticketsPagination,
    tickets.length,
    ticketPage,
    DEFAULT_KEEPSAKES_TICKETS_PAGE_SIZE
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      closeOnOverlayClick={!savingNoteId}
      className={modalStyles.modalShell}
      animation="fade"
    >
      <div className={keepsakeStyles.modalContainer} data-testid="official-cloud-keepsake-modal">
        <KeepsakeExLibrisCard
          accountNickname={accountNickname}
          createdAt={createdAt}
          ticketsCount={pagination.total}
          titlesCount={titles.length}
        />

        <div className={keepsakeStyles.tabRow}>
          <SegmentedControl<KeepsakeTab>
            stretch
            value={activeTab}
            onChange={setActiveTab}
            options={[
              {
                value: 'tickets',
                label: t('official_cloud.keepsake_tab_tickets_count', '纪念票根 ({{count}})', {
                  count: pagination.total
                })
              },
              {
                value: 'titles',
                label: t('official_cloud.keepsake_tab_titles_count', '永久称号 ({{count}})', {
                  count: titles.length
                })
              }
            ]}
          />
        </div>

        {loading && !keepsakes ? (
          <div className={keepsakeStyles.emptyState} data-testid="keepsake-loading-state">
            <span className={styles.metaText}>
              {t('official_cloud.keepsake_loading', '正在翻开纪念册…')}
            </span>
          </div>
        ) : loadError && !keepsakes ? (
          <div className={keepsakeStyles.errorBox}>
            <span className={styles.metaText}>{loadError}</span>
            <Button
              type="button"
              variant="outlined"
              size="small"
              onClick={() => void loadKeepsakes(ticketPage)}
            >
              <RefreshCw size={13} />
              {t('official_cloud.keepsake_retry_btn', '重新加载')}
            </Button>
          </div>
        ) : activeTab === 'tickets' ? (
          tickets.length === 0 ? (
            <div className={keepsakeStyles.emptyState} data-testid="keepsake-tickets-empty">
              <div className={keepsakeStyles.emptyTicketArtwork} aria-hidden>
                <span className={keepsakeStyles.emptyTicketNotchLeft} />
                <Ticket size={20} />
                <span className={keepsakeStyles.emptyTicketStampCircle}>✦</span>
                <span className={keepsakeStyles.emptyTicketNotchRight} />
              </div>
              <p className={keepsakeStyles.emptyTitle}>
                {t(
                  'official_cloud.keepsake_tickets_empty',
                  '使用过的兑换码与订阅订单都将化作永久纪念票根珍藏于此'
                )}
              </p>
              <p className={keepsakeStyles.emptyHint}>
                {t(
                  'official_cloud.keepsake_tickets_empty_hint',
                  '每一张票根都会自动印上日期纪念章，并可随时添加你的私人备注'
                )}
              </p>
            </div>
          ) : (
            <>
              <div className={keepsakeStyles.scrollArea}>
                {tickets.map((ticket) => (
                  <OfficialCloudKeepsakeTicketCard
                    key={ticket.id}
                    ticket={ticket}
                    isRevealed={Boolean(revealedTicketIds[ticket.id] && ticket.plainCode)}
                    isCopied={copiedTicketId === ticket.id}
                    isEditing={editingTicketId === ticket.id}
                    isSaving={savingNoteId === ticket.id}
                    noteDraft={noteDraft}
                    saveError={editingTicketId === ticket.id ? noteSaveError : null}
                    onToggleReveal={(id) =>
                      setRevealedTicketIds((prev) => ({ ...prev, [id]: !prev[id] }))
                    }
                    onCopyPlainCode={(tk) => void handleCopyPlainCode(tk)}
                    onStartEditNote={(tk) => {
                      setEditingTicketId(tk.id)
                      setNoteDraft(tk.userNote ?? '')
                      setNoteSaveError(null)
                    }}
                    onCancelEditNote={() => {
                      setEditingTicketId(null)
                      setNoteSaveError(null)
                    }}
                    onChangeNoteDraft={(next) => {
                      setNoteDraft(next)
                      if (noteSaveError) setNoteSaveError(null)
                    }}
                    onSaveNote={(id) => void handleSaveTicketNote(id)}
                  />
                ))}
              </div>

              {pagination.totalPages > 1 ? (
                <div className={keepsakeStyles.paginationBar} data-testid="keepsake-pagination">
                  <Button
                    type="button"
                    variant="outlined"
                    size="small"
                    disabled={ticketPage <= 1 || loading}
                    onClick={() => setTicketPage((p) => Math.max(1, p - 1))}
                    data-testid="keepsake-page-prev"
                  >
                    <ChevronLeft size={14} />
                    {t('official_cloud.keepsake_pagination_prev', '上一页')}
                  </Button>
                  <span className={keepsakeStyles.paginationInfo}>
                    {t(
                      'official_cloud.keepsake_pagination_info',
                      '第 {{page}} / {{totalPages}} 页（共 {{total}} 张）',
                      {
                        page: pagination.page,
                        totalPages: pagination.totalPages,
                        total: pagination.total
                      }
                    )}
                  </span>
                  <Button
                    type="button"
                    variant="outlined"
                    size="small"
                    disabled={ticketPage >= pagination.totalPages || loading}
                    onClick={() => setTicketPage((p) => Math.min(pagination.totalPages, p + 1))}
                    data-testid="keepsake-page-next"
                  >
                    {t('official_cloud.keepsake_pagination_next', '下一页')}
                    <ChevronRight size={14} />
                  </Button>
                </div>
              ) : null}
            </>
          )
        ) : titles.length === 0 ? (
          <div className={keepsakeStyles.emptyState} data-testid="keepsake-titles-empty">
            <div className={keepsakeStyles.emptyTicketArtwork} aria-hidden>
              <span className={keepsakeStyles.emptyTicketNotchLeft} />
              <Award size={20} />
              <span className={keepsakeStyles.emptyTicketStampCircle}>✦</span>
              <span className={keepsakeStyles.emptyTicketNotchRight} />
            </div>
            <p className={keepsakeStyles.emptyTitle}>
              {t('official_cloud.keepsake_titles_empty', '暂无已获称号')}
            </p>
            <p className={keepsakeStyles.emptyHint}>
              {t(
                'official_cloud.keepsake_titles_empty_hint',
                '获赠或活动解锁的纪念铭牌将永久珍藏于此'
              )}
            </p>
          </div>
        ) : (
          <div className={keepsakeStyles.scrollArea}>
            {titles.map((item) => (
              <KeepsakeTitleShowcaseCard
                key={item.id}
                item={item}
                isEquipped={keepsakes?.equippedTitleId === item.id}
                isBusy={equippingTitleId === item.id}
                onToggleEquip={(target) => void handleToggleEquipTitle(target)}
              />
            ))}
          </div>
        )}

        <div className={modalStyles.modalFooter}>
          <Button type="button" variant="outlined" size="small" onClick={onClose}>
            {t('common.close', '关闭')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
