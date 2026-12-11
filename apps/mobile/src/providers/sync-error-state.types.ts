/** 最近一次增量同步失败状态，供 Provider 与各同步设置页共享展示 */
export interface MobileSyncErrorInfo {
  message: string
  detail: string
  occurredAt: string
}
