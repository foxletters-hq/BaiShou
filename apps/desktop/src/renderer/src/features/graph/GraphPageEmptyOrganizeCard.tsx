import React from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@baishou/ui'
import type { GraphEmptyOrganizeProgress } from './graph-page-derive.util'
import styles from './GraphPageEmptyOrganizeCard.module.css'

export function GraphPageEmptyOrganizeCard(props: {
  progress: GraphEmptyOrganizeProgress
  onViewDetails: () => void
}): React.ReactElement {
  const { t } = useTranslation()
  const { progress } = props

  return (
    <div className={styles.backdrop} role="status" aria-live="polite">
      <div className={styles.card}>
        <div className={styles.headerRow}>
          <span className={styles.spinner} aria-hidden="true" />
          <div className={styles.title}>
            {t('graph.empty_organizing_title', '正在整理关系图谱…')}
          </div>
        </div>

        <div className={styles.progressSection}>
          <div className={styles.progressMeta}>
            <span className={styles.detailText}>{progress.detailText}</span>
            {!progress.indeterminate ? (
              <span className={styles.percentText}>{progress.percent}%</span>
            ) : null}
          </div>
          <div
            className={styles.track}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.indeterminate ? undefined : progress.percent}
          >
            {progress.indeterminate ? (
              <div className={styles.fillIndeterminate} />
            ) : (
              <div className={styles.fill} style={{ width: `${Math.max(4, progress.percent)}%` }} />
            )}
          </div>
        </div>

        <div className={styles.body}>
          {t(
            'graph.empty_organizing_body',
            '首篇整理完成后节点将自动浮现，整理期间可随时离开本页。'
          )}
        </div>

        <div className={styles.actions}>
          <Button type="button" disabled>
            {t('graph.empty_organizing_btn', '整理进行中…')}
          </Button>
          <Button type="button" variant="outlined" onClick={props.onViewDetails}>
            {t('graph.empty_organizing_view_details', '查看整理详情')}
          </Button>
        </div>
      </div>
    </div>
  )
}
