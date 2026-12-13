import React from 'react'
import { ScrollView, View } from 'react-native'
import { Pagination } from '../Pagination'
import { PageSizeSelector } from '../PageSizeSelector'
import { attachmentManagementStyles as styles } from './attachment-management.styles'

export const ATTACHMENT_PAGE_SIZE_OPTIONS = [10, 20, 30, 50, 80, 100]

interface AttachmentPaginationBarProps {
  current: number
  total: number
  pageSize: number
  onPageChange: (page: number) => void
  onPageSizeChange: (size: number) => void
  placement?: 'top' | 'bottom'
}

export const AttachmentPaginationBar: React.FC<AttachmentPaginationBarProps> = ({
  current,
  total,
  pageSize,
  onPageChange,
  onPageSizeChange,
  placement = 'top'
}) => {
  const safeTotal = Math.max(1, total)

  return (
    <View
      style={[
        styles.paginationRow,
        placement === 'top' ? styles.paginationRowTop : styles.paginationRowBottom
      ]}
    >
      <PageSizeSelector
        value={pageSize}
        options={ATTACHMENT_PAGE_SIZE_OPTIONS}
        onChange={onPageSizeChange}
        style={styles.pageSizeCompact}
      />
      <View style={styles.paginationNavWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          bounces={false}
          contentContainerStyle={styles.paginationNavContent}
        >
          <Pagination current={current} total={safeTotal} onChange={onPageChange} showJumper />
        </ScrollView>
      </View>
    </View>
  )
}
