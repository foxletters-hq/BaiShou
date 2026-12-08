import { Platform, StyleSheet } from 'react-native'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

export const YEAR_PANE_ITEM_HEIGHT = 40
export const TWO_PANE_HEIGHT = 248
/** 触发器与日记页筛选按钮对齐的统一高度（36px）；弹窗圆角由 FloatingModal (sharedTokens.radius.modal) 统一控制 */
export const YEAR_MONTH_TRIGGER_HEIGHT = 36

export const yearMonthPickerStyles = StyleSheet.create({
  triggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: YEAR_MONTH_TRIGGER_HEIGHT,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    borderRadius: sharedTokens.radius.sm,
    gap: sharedTokens.spacing.xsPlus,
    minWidth: 112
  },
  triggerText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '500',
    lineHeight: 18,
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : null)
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.mdSnug,
    borderBottomWidth: 1
  },
  headerTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600'
  },
  twoPaneContainer: {
    flexDirection: 'row',
    height: TWO_PANE_HEIGHT,
    width: '100%',
    overflow: 'hidden'
  },
  yearPane: {
    width: 88,
    flexGrow: 0,
    flexShrink: 0,
    borderRightWidth: StyleSheet.hairlineWidth
  },
  yearPaneContent: {
    paddingVertical: sharedTokens.spacing.xs,
    paddingHorizontal: sharedTokens.spacing.xs
  },
  yearItem: {
    height: YEAR_PANE_ITEM_HEIGHT,
    borderRadius: sharedTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2
  },
  yearItemText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '500'
  },
  yearItemTextActive: {
    fontWeight: '600'
  },
  monthPane: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.sm,
    gap: sharedTokens.spacing.sm
  },
  monthRow: {
    flexDirection: 'row',
    gap: sharedTokens.spacing.sm
  },
  monthCellWrap: {
    flex: 1,
    minWidth: 0
  },
  monthBtn: {
    height: 44,
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: sharedTokens.spacing.xs
  },
  monthBtnText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '500'
  },
  monthBtnTextSelected: {
    fontWeight: '600'
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: sharedTokens.spacing.mdTight,
    borderTopWidth: 1,
    gap: sharedTokens.spacing.smPlus
  },
  footerBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 38,
    paddingVertical: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  footerBtnText: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600'
  }
})
