/**
 * 总结生成 Prompt 模板
 *
 * 统一使用中文提示词
 * 支持用户自定义完整模板（使用 {year}, {month} 等占位符）
 *
 * 原始实现：lib/agent/prompts/prompt_templates.dart (243 行)
 */

import {
  DEFAULT_SUMMARY_TEMPLATES,
  SummaryType,
  getDefaultSummaryTemplate,
  type SummaryPromptLocale,
  type SummaryTemplateKey
} from '@baishou/shared'

export const DEFAULT_WEEKLY_PROMPT = DEFAULT_SUMMARY_TEMPLATES.weekly
export const DEFAULT_MONTHLY_PROMPT = DEFAULT_SUMMARY_TEMPLATES.monthly
export const DEFAULT_QUARTERLY_PROMPT = DEFAULT_SUMMARY_TEMPLATES.quarterly
export const DEFAULT_YEARLY_PROMPT = DEFAULT_SUMMARY_TEMPLATES.yearly

const TYPE_TO_KEY: Record<SummaryType, SummaryTemplateKey> = {
  [SummaryType.weekly]: 'weekly',
  [SummaryType.monthly]: 'monthly',
  [SummaryType.quarterly]: 'quarterly',
  [SummaryType.yearly]: 'yearly'
}

const SUMMARY_PRONOUN_GUIDANCE: Record<SummaryPromptLocale, string> = {
  zh: '人称与视角归属原则：阅读每篇日记或片段前，先根据行文口吻、称呼关系（如谁在称呼用户名字/昵称、日常行为主体、书信抬头落款、引号对话）自适应判别该段属于「用户本人第一人称自述」、「AI 伙伴第一人称观察手记」还是「书信 / 对话引语」，准确锚定「我 / 你 / 他 / 她 / 对方」各自对应的真实人物后再归纳事实；严禁机械假定「我」必为用户本人，也严禁把用户与伙伴的行为情绪对调；遇到指代不明确的人物代词时宁缺毋滥，保留中性原述或略过，严禁张冠李戴。',
  'zh-TW':
    '人稱與視角歸屬原則：閱讀每篇日記或片段前，先根據行文口吻、稱呼關係（如誰在稱呼使用者名字/暱稱、日常行為主體、書信抬頭落款、引號對話）自適應判別該段屬於「使用者本人第一人稱自述」、「AI 夥伴第一人稱觀察手記」還是「書信 / 對話引語」，準確錨定「我 / 你 / 他 / 她 / 對方」各自對應的真實人物後再歸納事實；嚴禁機械假定「我」必為使用者本人，也嚴禁把使用者與夥伴的行為情緒對調；遇到指代不明確的人物代詞時寧缺毋濫，保留中性原述或略過，嚴禁張冠李戴。',
  en: 'Pronoun & perspective attribution rule: Before summarizing each diary entry or excerpt, determine from its tone, forms of address (such as who calls the user by name or nickname), acting subjects, letter salutations/signatures, and quoted dialogue whether the passage is a first-person entry by the user, a first-person observation note by the AI companion, or a letter/quoted dialogue. Anchor the true referent of "I / you / he / she / they" before summarizing; never mechanically assume "I" is always the user or swap the user and companion\'s actions or feelings. If a pronoun referent remains ambiguous, keep it neutral or omit the attribution rather than guessing or misattributing it.',
  ja: '人称と視点の帰属ルール：各日記や抜粋を要約する前に、文体や呼称関係（誰がユーザーの名前・ニックネームを呼んでいるか、日常の行動主体、手紙の宛名・署名、引用会話）から、その段落が「ユーザー本人の一人称自述」「AI パートナーの一人称観察手記」「手紙・会話引用」のいずれかを適応的に判別し、「私 / あなた / 彼 / 彼女 / 相手」が指す実在の主体を正確に特定してから事実を整理してください。「私」を機械的に常にユーザー本人とみなしたり、ユーザーとパートナーの行動・感情を入れ替えたりしてはいけません。指す人物が特定できない代名詞は推測で別人に紐づけず、中立的に扱うか省略してください。'
}

/** 获取对应语种的总结人称与视角归属约束 */
export function getSummaryPronounGuidance(locale?: SummaryPromptLocale): string {
  return SUMMARY_PRONOUN_GUIDANCE[locale ?? 'zh'] ?? SUMMARY_PRONOUN_GUIDANCE.zh
}

/** 将人称与视角归属约束稳妥拼接到总结生成的 system prompt 末尾 */
export function appendSummaryPronounGuidance(
  systemPrompt?: string,
  locale?: SummaryPromptLocale
): string {
  const guidance = getSummaryPronounGuidance(locale)
  const base = systemPrompt?.trim()
  if (!base) return guidance
  if (base.includes(guidance)) return base
  return `${base}\n\n${guidance}`
}

// ─── 模板构建函数 ──────────────────────────────────────────

/** 按类型与语言获取默认模板 */
export function getDefaultTemplate(type: SummaryType, locale?: SummaryPromptLocale): string {
  return getDefaultSummaryTemplate(TYPE_TO_KEY[type], locale ?? 'zh')
}

/** 构建周报 prompt */
export function buildWeeklyPrompt(options: {
  year: number
  month: number
  week: number
  start: string
  end: string
  customTemplate?: string
  locale?: SummaryPromptLocale
}): string {
  const template = options.customTemplate ?? getDefaultTemplate(SummaryType.weekly, options.locale)
  return template
    .replaceAll('{year}', String(options.year))
    .replaceAll('{month}', String(options.month))
    .replaceAll('{week}', String(options.week))
    .replaceAll('{start}', options.start)
    .replaceAll('{end}', options.end)
}

/** 构建月报 prompt */
export function buildMonthlyPrompt(options: {
  year: number
  month: number
  start: string
  end: string
  customTemplate?: string
  locale?: SummaryPromptLocale
}): string {
  const template = options.customTemplate ?? getDefaultTemplate(SummaryType.monthly, options.locale)
  return template
    .replaceAll('{year}', String(options.year))
    .replaceAll('{month}', String(options.month))
    .replaceAll('{start}', options.start)
    .replaceAll('{end}', options.end)
}

/** 构建季报 prompt */
export function buildQuarterlyPrompt(options: {
  year: number
  quarter: number
  start: string
  end: string
  customTemplate?: string
  locale?: SummaryPromptLocale
}): string {
  const template =
    options.customTemplate ?? getDefaultTemplate(SummaryType.quarterly, options.locale)
  return template
    .replaceAll('{year}', String(options.year))
    .replaceAll('{quarter}', String(options.quarter))
    .replaceAll('{start}', options.start)
    .replaceAll('{end}', options.end)
}

/** 构建年鉴 prompt */
export function buildYearlyPrompt(options: {
  year: number
  start: string
  end: string
  customTemplate?: string
  locale?: SummaryPromptLocale
}): string {
  const template = options.customTemplate ?? getDefaultTemplate(SummaryType.yearly, options.locale)
  return template
    .replaceAll('{year}', String(options.year))
    .replaceAll('{start}', options.start)
    .replaceAll('{end}', options.end)
}
