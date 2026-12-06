/** 压缩相关统一常量 */

/** 拉取会话消息单页上限（压缩 / 窗口 / 调用链共用；长会话配合快照锚点分页对齐） */
export const COMPRESSION_MESSAGE_FETCH_LIMIT = 10_000

/** 超长会话为对齐压缩快照锚点允许回溯拉取的消息总上限 */
export const COMPRESSION_MAX_PAGED_MESSAGES = 50_000

/** 空闲期静默预压缩触发水位：达到压缩触发阈值的 80% 时后台提前准备记忆手札 */
export const IDLE_PRECOMPUTE_TRIGGER_RATIO = 0.8

/** 会话流正常落盘后触发后台静默预压缩的空闲等待延迟（ms） */
export const IDLE_PRECOMPUTE_DELAY_MS = 1_500

/** Stage-1 / 压缩后 prune：保护最近 tool 输出估算 token 预算（约 210KB 免剪保护池） */
export const PRUNE_PROTECT_TOKENS = 60_000

/** Stage-1 预剪枝至少节省这么多估算 token 才写库 */
export const PRUNE_MINIMUM_TOKENS = 20_000

/** 历史 tool payload 保护窗口：最近 N 个用户回合保留完整内容 */
export const PRUNE_PROTECT_USER_TURNS = 5

/** 免于自动剪枝的核心指令类工具 */
export const PRUNE_PROTECTED_TOOLS = ['skill_read', 'skill'] as const

/** 单个 tool payload 超过此字节数时，即使在保护窗口内也提前修剪 */
export const TOOL_PAYLOAD_MAX_BYTES = 1024 * 1024

/** 修剪后保留的正文预览长度（字符数） */
export const TOOL_PAYLOAD_PREVIEW_CHARS = 800

/** 保护窗口外 prune 时：单字段超过此字节数才裁剪 result/大参数 */
export const TOOL_PAYLOAD_PRUNE_FIELD_MAX_BYTES = 64 * 1024

/** 入库兜底：整段 tool payload 超过此字节数才立即瘦身 */
export const TOOL_PAYLOAD_STORE_MAX_BYTES = 512 * 1024

/** 送入摘要模型的单条 tool 文本上限 */
export const TOOL_OUTPUT_MAX_CHARS = 8_000

/** 送入摘要模型的单条普通消息字符上限（超长粘贴文本采用头尾保留截断，防止单条撑爆摘要请求） */
export const SINGLE_MESSAGE_COMPRESS_MAX_CHARS = 32_000

/** 摘要请求自身预留的输出与系统提示词余量 token（防止 compactAfterOverflow 二次溢出） */
export const SUMMARY_OUTPUT_RESERVE_TOKENS = 8_192

/** 压缩任务最短间隔（ms），避免双触发连打 */
export const COMPRESSION_DEBOUNCE_MS = 3_000

/** 自动压缩连续失败熔断阈值 */
export const COMPRESSION_CIRCUIT_BREAKER_FAILURE_THRESHOLD = 2

/** 自动压缩熔断冷却时间（ms）：冷却期内除非新增足够消息或手动强制压缩，否则跳过重试风暴 */
export const COMPRESSION_CIRCUIT_BREAKER_COOLDOWN_MS = 3 * 60 * 1000

/** 熔断期内若会话新增消息数达到该跨度，允许提前探测恢复 */
export const COMPRESSION_CIRCUIT_BREAKER_MESSAGE_DELTA = 6
