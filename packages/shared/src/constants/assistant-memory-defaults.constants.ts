/** 伙伴上下文轮数历史兼容字段：固定为 -1（不按轮数滑窗截断，统一走自动上下文压缩） */
export const DEFAULT_ASSISTANT_CONTEXT_WINDOW = -1

/** 伙伴默认会话自动压缩阈值（token，始终启用；<= 0 的历史记录回退至此默认值）：默认 20w */
export const DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD = 200_000

/** 压缩后默认保留的最近互动轮数：默认 6 轮 */
export const DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS = 6

/** 自动压缩 Token 阈值滑块区间与步进（2w ~ 100w，步进 1w；默认 20w，保留 6 轮） */
export const ASSISTANT_COMPRESS_THRESHOLD_MIN = 20_000
export const ASSISTANT_COMPRESS_THRESHOLD_MAX = 1_000_000
export const ASSISTANT_COMPRESS_THRESHOLD_STEP = 10_000

/** 压缩后保留互动轮数滑块区间与步进（1 ~ 20 轮，步进 1） */
export const ASSISTANT_COMPRESS_KEEP_TURNS_MIN = 1
export const ASSISTANT_COMPRESS_KEEP_TURNS_MAX = 20
export const ASSISTANT_COMPRESS_KEEP_TURNS_STEP = 1
