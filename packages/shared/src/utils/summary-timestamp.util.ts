const MAX_REASONABLE_EPOCH_MS = 4_102_444_800_000 // 2100-01-01T00:00:00.000Z

function toMillis(value: string | Date | null | undefined): number {
  if (value == null || value === '') return 0
  let ms = 0
  if (value instanceof Date) {
    ms = value.getTime()
  } else {
    ms = Date.parse(String(value))
  }
  if (!Number.isFinite(ms) || ms <= 0) return 0
  // 兼容旧库 SQLite DEFAULT 毫秒值被 Drizzle timestamp (秒) 再次 ×1000 读成 58885 年的异常日期
  if (ms > MAX_REASONABLE_EPOCH_MS) {
    ms = Math.trunc(ms / 1000)
  }
  return ms
}

export type SummaryTimeKind = 'generated' | 'saved'

export type SummaryTimeDisplay = {
  kind: SummaryTimeKind
  /** i18n key：summary.generated_at / summary.saved_at */
  labelKey: 'summary.generated_at' | 'summary.saved_at'
  at: string
}

/**
 * 未二次修改 → 生成于；手动保存过（updatedAt 晚于 generatedAt）→ 保存于。
 */
export function resolveSummaryTimeDisplay(input: {
  generatedAt?: string | Date | null
  updatedAt?: string | Date | null
}): SummaryTimeDisplay | null {
  const generatedMs = toMillis(input.generatedAt)
  const updatedMs = toMillis(input.updatedAt)

  if (updatedMs > 0 && (generatedMs === 0 || updatedMs > generatedMs + 1000)) {
    return {
      kind: 'saved',
      labelKey: 'summary.saved_at',
      at: new Date(updatedMs).toISOString()
    }
  }
  if (generatedMs > 0) {
    return {
      kind: 'generated',
      labelKey: 'summary.generated_at',
      at: new Date(generatedMs).toISOString()
    }
  }
  return null
}
