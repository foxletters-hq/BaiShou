import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Keyboard, ScrollView, Text, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { ChevronLeft, ChevronRight } from 'lucide-react-native'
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
  type BaiShouCloudAccountKeepsakesDto,
  type BaiShouCloudRedeemedTicketDto,
  type BaiShouCloudUserTitleDto
} from '@baishou/shared'
import {
  Button,
  Modal,
  SegmentedContent,
  SegmentedControl,
  modalActionsStyle,
  resolveCloudUserTitleLabel,
  resolveKeepsakeLeatherTheme,
  scrollIndicatorStyle,
  useNativeTheme,
  useNativeToast
} from '@baishou/ui/native'
import {
  equipMobileCloudTitle,
  fetchMobileCloudKeepsakes,
  updateMobileCloudTicketNote
} from '../../services/mobile-baishou-cloud-keepsakes.service'
import {
  OfficialCloudMobileExLibrisCard,
  OfficialCloudMobileKeepsakeEmptyCard
} from './OfficialCloudMobileExLibrisCard'
import {
  MAX_MOBILE_KEEPSAKE_NOTE_LENGTH,
  OfficialCloudMobileKeepsakeTicketCard
} from './OfficialCloudMobileKeepsakeTicketCard'
import { OfficialCloudMobileKeepsakeTitlesTab } from './OfficialCloudMobileKeepsakeTitlesTab'
import { officialCloudKeepsakeStyles as styles } from './official-cloud-keepsake.styles'
import {
  useOfficialCloudModalKeyboardVisible,
  useOfficialCloudModalMaxHeight
} from './official-cloud-modal-layout.util'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']
type KeepsakeTab = 'tickets' | 'titles'

interface ScopedMobileKeepsakesState {
  scopeKey: string
  data: BaiShouCloudAccountKeepsakesDto
}

export interface OfficialCloudMobileKeepsakeModalProps {
  visible: boolean
  userId?: string | null
  accountNickname?: string | null
  createdAt?: string | null
  equippedTitle?: BaiShouCloudUserTitleDto | null
  apiBaseUrl?: string
  colors: ThemeColors
  onClose: () => void
  onEquippedChanged?: (nextTitle: BaiShouCloudUserTitleDto | null) => void
}

export const OfficialCloudMobileKeepsakeModal: React.FC<OfficialCloudMobileKeepsakeModalProps> = ({
  visible,
  userId,
  accountNickname,
  createdAt,
  apiBaseUrl,
  colors,
  onClose,
  onEquippedChanged
}) => {
  const { t } = useTranslation()
  const loadFailedFallback = t(
    'official_cloud.keepsake_load_failed',
    '暂时无法读取纪念册数据，请稍后重试'
  )
  const loadFailedRef = useRef(loadFailedFallback)
  loadFailedRef.current = loadFailedFallback
  const { isDark } = useNativeTheme()
  const leather = resolveKeepsakeLeatherTheme(isDark)
  const toast = useNativeToast()
  const modalMaxHeight = useOfficialCloudModalMaxHeight()

  const [activeTab, setActiveTab] = useState<KeepsakeTab>('tickets')
  const [ticketPage, setTicketPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [scopedState, setScopedState] = useState<ScopedMobileKeepsakesState | null>(null)

  const [revealedTicketIds, setRevealedTicketIds] = useState<Record<string, boolean>>({})
  const [copiedTicketId, setCopiedTicketId] = useState<string | null>(null)
  const [editingTicketId, setEditingTicketId] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState('')
  const [noteSaveError, setNoteSaveError] = useState<string | null>(null)
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null)
  const [equippingTitleId, setEquippingTitleId] = useState<string | null>(null)
  const keyboardVisible = useOfficialCloudModalKeyboardVisible(visible)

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
        const data = await fetchMobileCloudKeepsakes(apiBaseUrl, {
          page: targetPage,
          pageSize: DEFAULT_KEEPSAKES_TICKETS_PAGE_SIZE
        })
        if (
          !mountedRef.current ||
          reqSeq !== loadSeqRef.current ||
          mutationSeqRef.current !== startMutationSeq ||
          getKeepsakesCacheMutationEpoch() !== startCacheEpoch
        ) {
          return
        }
        setScopedState({
          scopeKey: `${requestUid ?? '__anon__'}::p${data.ticketsPagination?.page ?? targetPage}`,
          data
        })
      } catch (err: unknown) {
        if (!mountedRef.current || reqSeq !== loadSeqRef.current) return
        setLoadError(normalizeBaiShouCloudClientErrorMessage(err, loadFailedRef.current))
      } finally {
        if (mountedRef.current && reqSeq === loadSeqRef.current) {
          setLoading(false)
        }
      }
    },
    [apiBaseUrl, cleanUserId]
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
    if (!visible) {
      loadSeqRef.current += 1
      setLoading(false)
      setTicketPage(1)
      return
    }
    void loadKeepsakes(ticketPage)
  }, [visible, ticketPage, loadKeepsakes])

  const handleCopyPlainCode = async (ticket: BaiShouCloudRedeemedTicketDto) => {
    if (!ticket.plainCode) return
    try {
      await Clipboard.setStringAsync(ticket.plainCode)
      setCopiedTicketId(ticket.id)
      toast.showSuccess(
        isKeepsakePaymentOrderTicket(ticket)
          ? t('official_cloud.keepsake_ticket_order_copied', '已复制订单号')
          : t('official_cloud.keepsake_ticket_code_copied', '已复制完整兑换码')
      )
      setTimeout(() => {
        setCopiedTicketId((cur) => (cur === ticket.id ? null : cur))
      }, 1500)
    } catch {
      // ignore clipboard error
    }
  }

  const handleSaveTicketNote = async (ticketId: string) => {
    if (savingNoteId) return
    Keyboard.dismiss()
    const savePage = ticketPage
    const saveScopeKey = currentScopeKey
    const saveUid = cleanUserId
    setSavingNoteId(ticketId)
    setNoteSaveError(null)
    try {
      const trimmed = noteDraft.trim().slice(0, MAX_MOBILE_KEEPSAKE_NOTE_LENGTH)
      const res = await updateMobileCloudTicketNote(ticketId, trimmed || null, apiBaseUrl, savePage)
      mutationSeqRef.current += 1
      const nextNote = res.userNote ?? null
      const applyPatch = (prev: BaiShouCloudAccountKeepsakesDto) =>
        applyKeepsakeTicketNoteUpdate(prev, ticketId, nextNote)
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
      const msg = normalizeBaiShouCloudClientErrorMessage(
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
      const res = await equipMobileCloudTitle(nextTitleId, apiBaseUrl)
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
      onEquippedChanged?.(res.equippedTitle ?? null)
      toast.showSuccess(
        nextTitleId
          ? t('official_cloud.keepsake_title_equipped_toast', '已佩戴称号「{{label}}」', {
              label: resolveCloudUserTitleLabel(item, t)
            })
          : t('official_cloud.keepsake_title_unequipped_toast', '已卸下当前称号')
      )
    } catch (err: unknown) {
      toast.showError(
        normalizeBaiShouCloudClientErrorMessage(
          err,
          t('official_cloud.keepsake_title_equip_failed', '切换称号状态失败，请稍后重试')
        )
      )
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

  const compactForKeyboardEdit = Boolean(editingTicketId && keyboardVisible)

  return (
    <Modal
      visible={visible}
      contentMaxHeight={modalMaxHeight}
      closeOnBackdropPress={!editingTicketId && !savingNoteId}
      onClose={onClose}
    >
      <View style={styles.stack} testID="official-cloud-mobile-keepsake-modal">
        {!compactForKeyboardEdit ? (
          <OfficialCloudMobileExLibrisCard
            accountNickname={accountNickname}
            createdAt={createdAt}
            ticketsCount={pagination.total}
            titlesCount={titles.length}
            isDark={isDark}
            colors={colors}
          />
        ) : null}

        <SegmentedControl<KeepsakeTab>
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

        {loading && !keepsakes ? (
          <View
            testID="mobile-keepsake-loading"
            style={[
              styles.emptyBox,
              { backgroundColor: leather.parchmentBg, borderColor: leather.borderColor }
            ]}
          >
            <Text style={[styles.emptyHint, { color: colors.textSecondary }]}>
              {t('official_cloud.keepsake_loading', '正在翻开纪念册…')}
            </Text>
          </View>
        ) : loadError && !keepsakes ? (
          <View
            style={[
              styles.errorBox,
              { backgroundColor: colors.bgApp, borderColor: colors.borderControl }
            ]}
          >
            <Text style={[styles.errorText, { color: colors.textSecondary }]}>{loadError}</Text>
            <Button variant="outline" size="sm" onPress={() => void loadKeepsakes(ticketPage)}>
              {t('official_cloud.keepsake_retry_btn', '重新加载')}
            </Button>
          </View>
        ) : (
          <SegmentedContent value={activeTab} style={styles.contentWrap}>
            {activeTab === 'tickets' ? (
              tickets.length === 0 ? (
                <OfficialCloudMobileKeepsakeEmptyCard
                  kind="tickets"
                  testID="mobile-keepsake-tickets-empty"
                  title={t(
                    'official_cloud.keepsake_tickets_empty',
                    '使用过的兑换码与订阅订单都将化作永久纪念票根珍藏于此'
                  )}
                  hint={t(
                    'official_cloud.keepsake_tickets_empty_hint',
                    '每一张票根都会自动印上日期纪念章，并可随时添加你的私人备注'
                  )}
                  isDark={isDark}
                  colors={colors}
                />
              ) : (
                <>
                  <ScrollView
                    style={styles.listScroll}
                    contentContainerStyle={styles.listStack}
                    showsVerticalScrollIndicator
                    indicatorStyle={scrollIndicatorStyle(isDark)}
                    keyboardShouldPersistTaps="handled"
                    nestedScrollEnabled
                  >
                    {tickets.map((ticket) => (
                      <OfficialCloudMobileKeepsakeTicketCard
                        key={ticket.id}
                        ticket={ticket}
                        colors={colors}
                        isDark={isDark}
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
                          Keyboard.dismiss()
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
                  </ScrollView>

                  {pagination.totalPages > 1 ? (
                    <View
                      testID="mobile-keepsake-pagination"
                      style={[styles.paginationRow, { borderTopColor: colors.borderMuted }]}
                    >
                      <Button
                        testID="mobile-keepsake-page-prev"
                        variant="outline"
                        size="sm"
                        isDisabled={ticketPage <= 1 || loading}
                        onPress={() => setTicketPage((p) => Math.max(1, p - 1))}
                      >
                        <ChevronLeft size={14} color={colors.textPrimary} />
                        {t('official_cloud.keepsake_pagination_prev', '上一页')}
                      </Button>
                      <Text style={[styles.paginationInfo, { color: colors.textSecondary }]}>
                        {t(
                          'official_cloud.keepsake_pagination_info',
                          '第 {{page}} / {{totalPages}} 页（共 {{total}} 张）',
                          {
                            page: pagination.page,
                            totalPages: pagination.totalPages,
                            total: pagination.total
                          }
                        )}
                      </Text>
                      <Button
                        testID="mobile-keepsake-page-next"
                        variant="outline"
                        size="sm"
                        isDisabled={ticketPage >= pagination.totalPages || loading}
                        onPress={() => setTicketPage((p) => Math.min(pagination.totalPages, p + 1))}
                      >
                        {t('official_cloud.keepsake_pagination_next', '下一页')}
                        <ChevronRight size={14} color={colors.textPrimary} />
                      </Button>
                    </View>
                  ) : null}
                </>
              )
            ) : (
              <OfficialCloudMobileKeepsakeTitlesTab
                titles={titles}
                equippedTitleId={keepsakes?.equippedTitleId}
                equippingTitleId={equippingTitleId}
                isDark={isDark}
                colors={colors}
                animationsPaused={!visible || activeTab !== 'titles'}
                onToggleEquip={(target) => void handleToggleEquipTitle(target)}
              />
            )}
          </SegmentedContent>
        )}

        <View style={modalActionsStyle}>
          <Button variant="primary" onPress={onClose}>
            {t('common.close', '关闭')}
          </Button>
        </View>
      </View>
    </Modal>
  )
}
