import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { ChevronLeft, ChevronRight } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  clearCachedKeepsakes,
  DEFAULT_KEEPSAKES_TICKETS_PAGE_SIZE,
  getCachedKeepsakes,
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
import { OfficialCloudMobileTitleShowcaseCard } from './OfficialCloudMobileTitleShowcaseCard'
import { officialCloudKeepsakeStyles as styles } from './official-cloud-keepsake.styles'
import { useOfficialCloudModalMaxHeight } from './official-cloud-modal-layout.util'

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
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null)
  const [equippingTitleId, setEquippingTitleId] = useState<string | null>(null)

  const cleanUserId = (userId ?? '').trim() || null
  const currentScopeKey = `${cleanUserId ?? '__anon__'}::p${ticketPage}`
  const keepsakes =
    (scopedState?.scopeKey === currentScopeKey ? scopedState.data : null) ??
    getCachedKeepsakes(cleanUserId, ticketPage)

  const loadKeepsakes = useCallback(
    async (targetPage: number) => {
      const requestUid = cleanUserId
      setLoading(true)
      setLoadError(null)
      try {
        const data = await fetchMobileCloudKeepsakes(apiBaseUrl, {
          page: targetPage,
          pageSize: DEFAULT_KEEPSAKES_TICKETS_PAGE_SIZE
        })
        setScopedState({
          scopeKey: `${requestUid ?? '__anon__'}::p${data.ticketsPagination?.page ?? targetPage}`,
          data
        })
      } catch (err: unknown) {
        setLoadError(normalizeBaiShouCloudClientErrorMessage(err, loadFailedRef.current))
      } finally {
        setLoading(false)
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
    if (!visible) {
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
    setSavingNoteId(ticketId)
    try {
      const trimmed = noteDraft.trim().slice(0, MAX_MOBILE_KEEPSAKE_NOTE_LENGTH)
      const res = await updateMobileCloudTicketNote(ticketId, trimmed || null, apiBaseUrl)
      const applyPatch = (
        prev: BaiShouCloudAccountKeepsakesDto
      ): BaiShouCloudAccountKeepsakesDto => ({
        ...prev,
        redeemedTickets: prev.redeemedTickets.map((item) =>
          item.id === ticketId ? { ...item, userNote: res.userNote ?? null } : item
        )
      })
      const patched = patchCachedKeepsakes(cleanUserId, applyPatch, ticketPage)
      setScopedState((prev) =>
        patched
          ? { scopeKey: currentScopeKey, data: patched }
          : prev
            ? { ...prev, data: applyPatch(prev.data) }
            : prev
      )
      setEditingTicketId(null)
      toast.showSuccess(t('official_cloud.keepsake_ticket_note_saved', '已保存票根备注'))
    } catch (err: unknown) {
      toast.showError(
        normalizeBaiShouCloudClientErrorMessage(
          err,
          t('official_cloud.keepsake_ticket_note_save_failed', '保存备注失败，请稍后重试')
        )
      )
    } finally {
      setSavingNoteId(null)
    }
  }

  const handleToggleEquipTitle = async (item: BaiShouCloudUserTitleDto) => {
    const currentlyEquipped = keepsakes?.equippedTitleId === item.id
    const nextTitleId = currentlyEquipped ? null : item.id
    setEquippingTitleId(item.id)
    try {
      const res = await equipMobileCloudTitle(nextTitleId, apiBaseUrl)
      const applyPatch = (
        prev: BaiShouCloudAccountKeepsakesDto
      ): BaiShouCloudAccountKeepsakesDto => ({
        ...prev,
        equippedTitleId: res.equippedTitleId ?? null
      })
      const patched = patchCachedKeepsakes(cleanUserId, applyPatch, ticketPage)
      setScopedState((prev) =>
        patched
          ? { scopeKey: currentScopeKey, data: patched }
          : prev
            ? { ...prev, data: applyPatch(prev.data) }
            : prev
      )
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
      setEquippingTitleId(null)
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
    <Modal visible={visible} contentMaxHeight={modalMaxHeight} onClose={onClose}>
      <View style={styles.stack} testID="official-cloud-mobile-keepsake-modal">
        <OfficialCloudMobileExLibrisCard
          accountNickname={accountNickname}
          createdAt={createdAt}
          ticketsCount={pagination.total}
          titlesCount={titles.length}
          isDark={isDark}
          colors={colors}
        />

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
                        onToggleReveal={(id) =>
                          setRevealedTicketIds((prev) => ({ ...prev, [id]: !prev[id] }))
                        }
                        onCopyPlainCode={(tk) => void handleCopyPlainCode(tk)}
                        onStartEditNote={(tk) => {
                          setEditingTicketId(tk.id)
                          setNoteDraft(tk.userNote ?? '')
                        }}
                        onCancelEditNote={() => setEditingTicketId(null)}
                        onChangeNoteDraft={setNoteDraft}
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
            ) : titles.length === 0 ? (
              <OfficialCloudMobileKeepsakeEmptyCard
                kind="titles"
                testID="mobile-keepsake-titles-empty"
                title={t('official_cloud.keepsake_titles_empty', '暂无已获称号')}
                hint={t(
                  'official_cloud.keepsake_titles_empty_hint',
                  '获赠或活动解锁的纪念铭牌将永久珍藏于此'
                )}
                isDark={isDark}
                colors={colors}
              />
            ) : (
              <ScrollView
                style={styles.listScroll}
                contentContainerStyle={styles.listStack}
                showsVerticalScrollIndicator
                indicatorStyle={scrollIndicatorStyle(isDark)}
                keyboardShouldPersistTaps="handled"
                nestedScrollEnabled
              >
                {titles.map((item) => (
                  <OfficialCloudMobileTitleShowcaseCard
                    key={item.id}
                    item={item}
                    isEquipped={keepsakes?.equippedTitleId === item.id}
                    isBusy={equippingTitleId === item.id}
                    isDark={isDark}
                    colors={colors}
                    onToggleEquip={(target) => void handleToggleEquipTitle(target)}
                  />
                ))}
              </ScrollView>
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
