import React from 'react'
import { BookMarked } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatKeepsakeFirstMetDotDate } from '@baishou/shared'
import keepsakeStyles from './OfficialCloudKeepsakeModal.module.css'

export interface KeepsakeExLibrisCardProps {
  accountNickname?: string | null
  createdAt?: string | null
  ticketsCount: number
  titlesCount: number
}

export const KeepsakeExLibrisCard: React.FC<KeepsakeExLibrisCardProps> = ({
  accountNickname,
  createdAt,
  ticketsCount,
  titlesCount
}) => {
  const { t } = useTranslation()
  const cleanNickname = (accountNickname ?? '').trim()
  const firstMetDotDate = formatKeepsakeFirstMetDotDate(createdAt)
  const mainTitle = cleanNickname
    ? t('official_cloud.keepsake_ex_libris_name_only', '{{name}} 的纪念册', {
        name: cleanNickname
      })
    : t('official_cloud.keepsake_modal_title', '我的纪念册')

  return (
    <section className={keepsakeStyles.exLibrisCard} data-testid="keepsake-ex-libris">
      <div className={keepsakeStyles.exLibrisInnerFrame}>
        <span
          className={`${keepsakeStyles.cornerOrnament} ${keepsakeStyles.cornerTl}`}
          aria-hidden
        />
        <span
          className={`${keepsakeStyles.cornerOrnament} ${keepsakeStyles.cornerTr}`}
          aria-hidden
        />
        <span
          className={`${keepsakeStyles.cornerOrnament} ${keepsakeStyles.cornerBl}`}
          aria-hidden
        />
        <span
          className={`${keepsakeStyles.cornerOrnament} ${keepsakeStyles.cornerBr}`}
          aria-hidden
        />

        <div className={keepsakeStyles.exLibrisCrestRow}>
          <span className={keepsakeStyles.exLibrisCrestLine} aria-hidden />
          <BookMarked size={12} aria-hidden />
          <span className={keepsakeStyles.exLibrisCrestText}>
            {t('official_cloud.keepsake_ex_libris_crest', 'EX LIBRIS · KEEPSAKE')}
          </span>
          <span className={keepsakeStyles.exLibrisCrestLine} aria-hidden />
        </div>

        <div className={keepsakeStyles.exLibrisMainRow}>
          <h4 className={keepsakeStyles.exLibrisTitle}>{mainTitle}</h4>
        </div>

        <div className={keepsakeStyles.exLibrisColophonRow}>
          {firstMetDotDate ? (
            <>
              <span>
                {t('official_cloud.keepsake_ex_libris_first_met', '初见于 {{date}}', {
                  date: firstMetDotDate
                })}
              </span>
              <span className={keepsakeStyles.exLibrisDotSep} aria-hidden />
            </>
          ) : null}
          <span>
            {t(
              'official_cloud.keepsake_ex_libris_collection_stats',
              '已珍藏 {{tickets}} 张票根 · {{titles}} 枚称号',
              {
                tickets: ticketsCount,
                titles: titlesCount
              }
            )}
          </span>
        </div>
      </div>
    </section>
  )
}
