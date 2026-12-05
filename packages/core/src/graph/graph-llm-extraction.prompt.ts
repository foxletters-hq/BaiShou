import { streamText } from 'ai'
import { GRAPH_EDGE_TYPES, GRAPH_NODE_TYPES } from '@baishou/database/shared'
import {
  buildDefaultReasoningOptions,
  encodeOpenAiThinkingInjectHeaders,
  runWithOpenAiThinkingInjectAsync,
  wrapLanguageModelWithMiddlewares
} from '@baishou/ai'
import {
  AI_FIRST_OUTPUT_TIMEOUT_MS,
  normalizeReasoningEffortSetting,
  resolveTemperatureForModel
} from '@baishou/shared'
import type {
  ExtractionCostEstimate,
  GraphExtractLlmDeps,
  GraphExtractLlmFn
} from './graph-llm-extraction.types'
import {
  resolveGraphExtractLlmText,
  throwIfGraphExtractAborted
} from './graph-llm-extraction.stream'

const NODE_TYPE_SET = new Set<string>(GRAPH_NODE_TYPES)
const EDGE_TYPE_SET = new Set<string>(GRAPH_EDGE_TYPES)

/** Floor tokens/entry when char length unknown. */
const ESTIMATE_TOKENS_FLOOR = 600
/** Upper-bound multiplier so UI prefers overestimate. */
const ESTIMATE_OVERESTIMATE = 1.25
const ESTIMATE_SECONDS_PER_ENTRY_LOW = 2
const ESTIMATE_SECONDS_PER_ENTRY_HIGH = 4

export function clampNodeType(raw: string): string {
  const t = raw.trim().toLowerCase()
  return NODE_TYPE_SET.has(t) ? t : 'topic'
}

export function clampEdgeType(raw: string): string {
  const t = raw.trim().toLowerCase()
  return EDGE_TYPE_SET.has(t) ? t : 'relates_to'
}

/** Test helper: clamp enums without LLM */
export function clampGraphExtractEnumsForTest(input: { nodeType: string; edgeType: string }): {
  nodeType: string
  edgeType: string
} {
  return {
    nodeType: clampNodeType(input.nodeType),
    edgeType: clampEdgeType(input.edgeType)
  }
}

/** Per-diary token estimate from character count (prefer overestimate). */
export function estimateTokensForDiaryChars(chars: number): number {
  const n = Math.max(0, Math.floor(chars))
  return Math.max(ESTIMATE_TOKENS_FLOOR, Math.ceil(n / 2))
}

/**
 * Estimate LLM time for extracting diaries.
 * Prefer passing `charCounts` (per pending file); without them falls back to floor × entryCount.
 */
export function estimateExtractionCost(
  entryCount: number,
  opts?: { charCounts?: number[] }
): ExtractionCostEstimate {
  const n = Math.max(0, Math.floor(entryCount))
  const counts = opts?.charCounts
  let rawTokens = 0
  if (counts && counts.length > 0) {
    const limited = counts.slice(0, n || counts.length)
    for (const c of limited) rawTokens += estimateTokensForDiaryChars(c)
    if (n > limited.length) {
      rawTokens += (n - limited.length) * ESTIMATE_TOKENS_FLOOR
    }
  } else {
    rawTokens = n * ESTIMATE_TOKENS_FLOOR
  }
  const estimatedTokens = Math.ceil(rawTokens * ESTIMATE_OVERESTIMATE)
  return {
    entryCount: n,
    estimatedTokens,
    estimatedMinutesLow:
      n === 0 ? 0 : Math.max(1, Math.ceil((n * ESTIMATE_SECONDS_PER_ENTRY_LOW) / 60)),
    estimatedMinutesHigh:
      n === 0 ? 0 : Math.max(1, Math.ceil((n * ESTIMATE_SECONDS_PER_ENTRY_HIGH) / 60))
  }
}

/** Extract the first balanced JSON object from LLM text (handles markdown fences). */
export function extractFirstJsonObject(text: string): string | null {
  const stripped = text
    .replace(/```(?:json)?\s*/gi, '')
    .replace(/```/g, '')
    .trim()
  const start = stripped.indexOf('{')
  if (start < 0) return null
  let depth = 0
  let inString = false
  let escape = false
  for (let i = start; i < stripped.length; i++) {
    const ch = stripped[i]!
    if (inString) {
      if (escape) {
        escape = false
      } else if (ch === '\\') {
        escape = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return stripped.slice(start, i + 1)
    }
  }
  return null
}

export interface LlmEntity {
  name: string
  type: string
  aliases?: string[]
  summary?: string
  confidence?: number
}

export interface LlmEdge {
  from: string
  to: string
  type: string
  excerpt?: string
  confidence?: number
}

export interface LlmExtractPayload {
  entities: LlmEntity[]
  edges: LlmEdge[]
}

export function parseJsonObject(raw?: string | null): Record<string, unknown> {
  if (!raw?.trim()) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

export function parseExtractJson(text: string): LlmExtractPayload | null {
  const json = extractFirstJsonObject(text)
  if (!json) return null
  try {
    const parsed = JSON.parse(json) as Partial<LlmExtractPayload>
    return {
      entities: Array.isArray(parsed.entities) ? (parsed.entities as LlmEntity[]) : [],
      edges: Array.isArray(parsed.edges) ? (parsed.edges as LlmEdge[]) : []
    }
  } catch {
    return null
  }
}

export function buildExtractPrompt(
  diaryText: string,
  dateStr: string | null,
  selfName: string
): {
  system: string
  user: string
} {
  const nodeTypes = GRAPH_NODE_TYPES.join(', ')
  const edgeTypes = GRAPH_EDGE_TYPES.join(', ')
  const author = selfName.trim()
  return {
    system: '你是日记关系图谱抽取器。只输出严格 JSON，不要 markdown 代码块，不要额外解释。',
    user: `从以下日记中抽取实体与关系。

## 约束
1. node type 只能是: ${nodeTypes}
2. edge type 只能是: ${edgeTypes}
3. 不要编造日记未出现的事实；不确定的实体/边给较低 confidence（0-100）
4. 实体 name 用日记中的具体称呼；可填 aliases（aliases 同样严禁填入裸代词或占位称呼）
5. edges.from / edges.to 使用实体 name（或 entry 锚点名）
6. 每篇日记的结构性锚点 entry 由系统自动创建，无需放入 entities；实体应尽量通过 edges 连到当天日期或「entry」（mentions / participates_in / evokes 等），但严禁在 entities 数组中输出具体日期（如 YYYY-MM-DD、X月X日）或相对时间词（如今天、昨天、前天、明天、上周、本周、上个月、今年等）作为独立实体或 aliases
7. 用户本人的标准 person 实体名统一为「${author}」；禁止使用「日记的主人」「作者」「用户」「本人」等占位称呼。切勿机械假定每篇日记的第一人称「我」必为「${author}」：须先结合行文口吻、称呼关系与行为主体判断当前叙述者——当确属「${author}」本人第一人称自述时，「我」映射为「${author}」；若整篇或某段明显以 AI 伙伴或他人第一人称口吻记录（例如在文中将「${author}」称为「他 / 她 / 你」或直呼昵称），则须按真实说话人还原主客体关系
8. 严格识别叙述视角与视角切换：无论整篇为伙伴第一人称观察手记，还是正文局部包含书信（如「给某某的信」「致某某」）、直接引语/对话（引号「…」、“…”或聊天摘录）、或伙伴/他人视角的留言与手记，都必须先根据抬头、落款、说话人与上下文确认该段中「我」「你」「他」「她」「对方」及亲密称呼各自对应的真实主体，严禁将非本人叙述或书信/引语中的「我」「你」直接等同于「${author}」，也严禁颠倒双方主客体归属
9. 严禁将任何裸人称代词或泛指代称（如「我」「你」「您」「他」「她」「它」「TA」「我们」「你们」「他们」「她们」「咱们」「对方」「那个人」「某人」「I」「you」「he」「she」「they」等）作为独立实体 name 或 aliases 入图；若某句中的代词在当前正文片段内存在指代歧义或无法 100% 确定唯一具体人物，宁缺毋滥直接跳过该条实体或关系，严禁强行猜测安插到前文其他人物身上

## 日记日期
${dateStr || '未知'}

## 日记正文
${diaryText.slice(0, 12000)}

## 输出格式（严格 JSON）
{"entities":[{"name":"","type":"person","aliases":[],"summary":"","confidence":80}],"edges":[{"from":"","to":"","type":"mentions","excerpt":"","confidence":80}]}`
  }
}

export function createDefaultGraphExtractLlm(deps: GraphExtractLlmDeps): GraphExtractLlmFn {
  return async ({ system, user, signal, onDelta, onReasoning }) => {
    throwIfGraphExtractAborted(signal)
    const baseModel = deps.provider.getLanguageModel(deps.modelId)
    const model = wrapLanguageModelWithMiddlewares(baseModel, {
      providerType: deps.provider.config?.type || 'openai',
      providerId: deps.provider.config?.id,
      modelId: deps.modelId
    })
    const normalizedEffort = normalizeReasoningEffortSetting(deps.reasoningEffort)
    const builtReasoning = buildDefaultReasoningOptions({
      modelId: deps.modelId,
      providerType: deps.provider.config?.type || 'openai',
      baseUrl: deps.provider.config?.baseUrl,
      effort: normalizedEffort,
      small: normalizedEffort === 'auto'
    })
    const injectHeaders = encodeOpenAiThinkingInjectHeaders(builtReasoning.openAiThinkingInject)
    return runWithOpenAiThinkingInjectAsync(builtReasoning.openAiThinkingInject, async () => {
      const abortController = new AbortController()
      const onUserAbort = () => abortController.abort()
      signal?.addEventListener('abort', onUserAbort)
      let firstOutputSeen = false
      let timedOut = false
      const timeoutId = setTimeout(() => {
        if (firstOutputSeen) return
        timedOut = true
        abortController.abort()
      }, AI_FIRST_OUTPUT_TIMEOUT_MS)
      const markFirstOutput = () => {
        if (firstOutputSeen) return
        firstOutputSeen = true
        clearTimeout(timeoutId)
      }
      const streamResult = streamText({
        model,
        system,
        messages: [{ role: 'user', content: user }],
        temperature: resolveTemperatureForModel(deps.modelId, 0.1),
        abortSignal: abortController.signal,
        experimental_telemetry: { isEnabled: false },
        onError: () => {},
        ...(injectHeaders ? { headers: injectHeaders } : {}),
        ...(builtReasoning.providerOptions
          ? { providerOptions: builtReasoning.providerOptions as never }
          : {})
      })
      const textPromise = Promise.resolve(streamResult.text)
      void textPromise.catch(() => undefined)
      void Promise.resolve(streamResult.usage).catch(() => undefined)
      void Promise.resolve(streamResult.response).catch(() => undefined)
      try {
        const text = await resolveGraphExtractLlmText({
          fullStream: streamResult.fullStream,
          textPromise,
          signal: abortController.signal,
          onDelta: (chars) => {
            markFirstOutput()
            onDelta?.(chars)
          },
          onReasoning: (chars) => {
            markFirstOutput()
            onReasoning?.(chars)
          }
        })
        if (timedOut) {
          throw new Error(
            `AI generation timeout: timed out after ${AI_FIRST_OUTPUT_TIMEOUT_MS / 1000} seconds waiting for first output.`
          )
        }
        return text?.trim() || null
      } catch (error) {
        if (timedOut) {
          throw new Error(
            `AI generation timeout: timed out after ${AI_FIRST_OUTPUT_TIMEOUT_MS / 1000} seconds waiting for first output.`
          )
        }
        throw error
      } finally {
        clearTimeout(timeoutId)
        signal?.removeEventListener('abort', onUserAbort)
      }
    })
  }
}
