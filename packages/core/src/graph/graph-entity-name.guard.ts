import { normalizeGraphName } from '@baishou/shared'

/**
 * 禁止直接作为图谱实体名或别名入图的裸人称代词与泛指占位称呼（归一化后全词精确匹配）。
 * 仅拦截纯代词/泛指占位词，避免误伤包含单个代词字的真实专名（如「我爱我家」「TA咖啡」「YouTube」）。
 */
const DISALLOWED_GRAPH_ENTITY_NAMES: ReadonlySet<string> = new Set([
  // 中文第一/第二/第三人称单复数及反身代词
  '我',
  '本人',
  '自己',
  '俺',
  '咱',
  '咱们',
  '我们',
  '吾',
  '在下',
  '你',
  '您',
  '你们',
  '您们',
  '汝',
  '他',
  '她',
  '它',
  '牠',
  '祂',
  'ta',
  'tā',
  '他们',
  '她们',
  '它们',
  'ta们',
  '大家',
  '大伙',
  '众人',
  '别人',
  '他人',
  '旁人',
  '外人',

  // 中文泛指/模糊指代与日记占位称呼
  '对方',
  '那个人',
  '那人',
  '这个人',
  '这人',
  '某人',
  '某某',
  '某某某',
  '某位',
  '那位',
  '这位',
  '该人',
  '此人',
  '当事者',
  '当事人',
  '匿名',
  '未知',
  '无名氏',
  '路人',
  '陌生人',
  '日记的主人',
  '日记主人',
  '日记作者',
  '作者',
  '作者本人',
  '用户',
  '用户本人',
  '主人',

  // 英文裸人称/物主/反身代词与泛指占位词
  'i',
  'me',
  'my',
  'mine',
  'myself',
  'you',
  'your',
  'yours',
  'yourself',
  'yourselves',
  'he',
  'him',
  'his',
  'himself',
  'she',
  'her',
  'hers',
  'herself',
  'it',
  'its',
  'itself',
  'we',
  'us',
  'our',
  'ours',
  'ourselves',
  'they',
  'them',
  'their',
  'theirs',
  'themselves',
  'someone',
  'somebody',
  'anyone',
  'anybody',
  'everyone',
  'everybody',
  'nobody',
  'no one',
  'this person',
  'that person',
  'the other person',
  'author',
  'user',
  'diary owner',
  'owner',
  'self',
  'unknown',

  // 日文常见裸人称代词
  'わたし',
  'ワタシ',
  'ぼく',
  'ボク',
  '僕',
  'おれ',
  'オレ',
  '自分',
  'あなた',
  'アナタ',
  'きみ',
  '彼女',
  '彼ら',
  '彼女ら',
  '相手',
  '誰か',

  // 核心相对时间词（禁止作为独立实体或别名入图）
  '今天',
  '昨天',
  '前天',
  '明天',
  '今日',
  '昨日',
  '明日',
  '上周',
  '本周',
  '这周',
  '下周',
  '上个月',
  '这个月',
  '本月',
  '下个月',
  '今年',
  '去年',
  '明年',
  'today',
  'yesterday',
  'tomorrow'
])

/** 标准纯日期格式（仅全词匹配纯日历日期，避免误伤含日期词的真实事件/作品专名） */
const PURE_DATE_PATTERNS: readonly RegExp[] = [
  /^\d{4}([-/.])(?:0?[1-9]|1[0-2])\1(?:0?[1-9]|[12]\d|3[01])$/,
  /^\d{4}\s*年\s*(?:0?[1-9]|1[0-2])\s*月\s*(?:0?[1-9]|[12]\d|3[01])\s*[日号]$/,
  /^(?:0?[1-9]|1[0-2])\s*月\s*(?:0?[1-9]|[12]\d|3[01])\s*[日号]$/
]

const PAIRED_WRAPPERS: ReadonlyArray<readonly [string, string]> = [
  ['「', '」'],
  ['『', '』'],
  ['“', '”'],
  ['‘', '’'],
  ['"', '"'],
  ["'", "'"],
  ['（', '）'],
  ['(', ')'],
  ['【', '】'],
  ['[', ']'],
  ['《', '》'],
  ['<', '>']
]

function unwrapPairedQuotes(input: string): string {
  let current = input.trim()
  let changed = true
  while (changed && current.length >= 2) {
    changed = false
    for (const [open, close] of PAIRED_WRAPPERS) {
      if (current.startsWith(open) && current.endsWith(close)) {
        current = current.slice(open.length, current.length - close.length).trim()
        changed = true
        break
      }
    }
  }
  return current
}

export interface GraphEntityNameGuardOptions {
  /** 用户身份卡显式配置的自称；与自称完全一致时放行，避免误拦截 */
  selfName?: string | null
  /** 解析边端点时允许放行的当前日记 entry 锚点名（如 dateStr / entryName / 'entry' / '日记'） */
  allowedEntryNames?: ReadonlyArray<string | null | undefined>
}

/**
 * 判断候选图谱实体名（或别名）是否为应拦截的空串、裸人称代词、纯日期或泛指占位称呼。
 */
export function isDisallowedGraphEntityName(
  rawName: string | null | undefined,
  opts?: GraphEntityNameGuardOptions
): boolean {
  const unwrapped = unwrapPairedQuotes(String(rawName ?? ''))
  const normalized = normalizeGraphName(unwrapped)
  if (!normalized) return true

  const normalizedSelf = opts?.selfName ? normalizeGraphName(unwrapPairedQuotes(opts.selfName)) : ''
  if (normalizedSelf && normalized === normalizedSelf) {
    return false
  }

  if (opts?.allowedEntryNames) {
    for (const candidate of opts.allowedEntryNames) {
      if (!candidate) continue
      if (normalized === normalizeGraphName(unwrapPairedQuotes(candidate))) {
        return false
      }
    }
  }

  if (DISALLOWED_GRAPH_ENTITY_NAMES.has(normalized)) return true
  return PURE_DATE_PATTERNS.some((pattern) => pattern.test(normalized))
}

/**
 * 过滤掉别名列表中的空串、裸人称代词与泛指占位称呼，并按大小写无关去重。
 */
export function sanitizeGraphEntityAliases(
  aliases: readonly unknown[] | undefined,
  opts?: GraphEntityNameGuardOptions
): string[] {
  if (!Array.isArray(aliases) || aliases.length === 0) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of aliases) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!trimmed) continue
    if (isDisallowedGraphEntityName(trimmed, opts)) continue
    const key = normalizeGraphName(trimmed)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(trimmed)
  }
  return out
}
