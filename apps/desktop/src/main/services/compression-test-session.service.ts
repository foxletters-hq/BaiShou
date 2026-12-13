import * as crypto from 'crypto'
import {
  DEFAULT_LATTE_ASSISTANT_ID,
  SYSTEM_LATTE_ASSISTANT_ID,
  logger,
  type GlobalModelsConfig
} from '@baishou/shared'
import type { InsertPartInput, SessionRepository } from '@baishou/database-desktop'
import { AssistantRepository } from '@baishou/database-desktop'
import type { SessionManagerService } from '@baishou/core-desktop'
import { resolveActiveVaultId } from '../ipc/vault.ipc'
import { settingsManager } from '../ipc/settings.ipc'
import {
  getCompressionTestPaddingSentences,
  getCompressionTestTurnSpecs,
  type ToolSimSpec,
  type TurnSpec
} from './compression-test-session.fixtures'

export const COMPRESSION_TEST_ROUND_COUNT = 15

/** 测试数据 token 规模：略高于伙伴 compressTokenThreshold，确保超过触发线 */
export function resolveCompressionTestTargetTokens(threshold: number): number {
  if (threshold <= 0) {
    return 15_000
  }
  return Math.max(threshold + 2_000, Math.ceil(threshold * 1.15))
}

export interface CompressionTestSessionResult {
  sessionId: string
  title: string
  roundCount: number
  messageCount: number
  estimatedContextTokens: number
  /** 注入时绑定的伙伴压缩阈值（0 表示未启用） */
  compressTokenThreshold: number
}

function charsForTokens(tokens: number): number {
  return tokens * 3
}

function padToChars(seed: string, targetChars: number, paddingSentences: string[]): string {
  if (targetChars <= 0) return ''
  let body = seed.trim()
  let i = 0
  while (body.length < targetChars) {
    body += `\n\n${paddingSentences[i % paddingSentences.length]}`
    body += `（测试填充 ${Math.floor(body.length / 3)} tokens 规模的长上下文压测文本。）`
    i++
  }
  return body.slice(0, targetChars)
}

function makeToolResult(tool: ToolSimSpec, paddingSentences: string[]): string {
  const header = `[模拟工具结果: ${tool.name}]\n${JSON.stringify(tool.arguments, null, 2)}\n---\n`
  const filler = paddingSentences.map((s, idx) => `${idx + 1}. ${s}`).join('\n')
  return padToChars(`${header}${filler}`, tool.resultChars, paddingSentences)
}

function distributeCharBudget(turnSpecs: TurnSpec[], totalChars: number): number[] {
  const base = Math.floor(totalChars / turnSpecs.length)
  return turnSpecs.map((spec, index) => {
    let budget = base
    for (const tool of spec.tools ?? []) {
      budget -= tool.resultChars
    }
    if (index === turnSpecs.length - 1) {
      budget += totalChars - base * turnSpecs.length
    }
    return Math.max(800, budget)
  })
}

function generateUUID(): string {
  return crypto.randomUUID()
}

function buildPartsForTurn(
  spec: TurnSpec,
  assistantBody: string,
  sessionId: string,
  messageId: string,
  paddingSentences: string[]
): InsertPartInput[] {
  const parts: InsertPartInput[] = [
    {
      id: generateUUID(),
      messageId,
      sessionId,
      type: 'text',
      data: { text: assistantBody }
    }
  ]

  for (const tool of spec.tools ?? []) {
    parts.push({
      id: generateUUID(),
      messageId,
      sessionId,
      type: 'tool',
      data: {
        callId: generateUUID(),
        name: tool.name,
        arguments: tool.arguments,
        result: makeToolResult(tool, paddingSentences),
        status: 'completed'
      }
    })
  }

  if (spec.assistantTail?.trim()) {
    parts.push({
      id: generateUUID(),
      messageId,
      sessionId,
      type: 'text',
      data: { text: spec.assistantTail.trim() }
    })
  }

  return parts
}

async function readAssistantCompressThreshold(
  sessionRepo: SessionRepository,
  assistantId?: string,
  vaultId?: string | null
): Promise<number> {
  const scoped = String(vaultId ?? '').trim() || null
  const astRepo = new AssistantRepository(sessionRepo.db, () => scoped)
  const linked = assistantId?.trim()
  let ast = linked ? await astRepo.findById(linked, scoped) : undefined
  if (!ast) {
    ast =
      (await astRepo.findById(SYSTEM_LATTE_ASSISTANT_ID, scoped)) ??
      (await astRepo.findById(DEFAULT_LATTE_ASSISTANT_ID, scoped))
  }
  if (!ast) {
    const allInVault = await astRepo.findAll(scoped)
    ast = allInVault.find((row) => row.isDefault) ?? allInVault[0]
  }
  return ast?.compressTokenThreshold ?? 0
}

export async function insertCompressionTestSession(deps: {
  sessionManager: SessionManagerService
  sessionRepo: SessionRepository
  assistantId?: string
  providerId: string
  modelId: string
}): Promise<CompressionTestSessionResult> {
  const { sessionManager, sessionRepo, assistantId, providerId, modelId } = deps

  const vaultId = resolveActiveVaultId()
  const turnSpecs = getCompressionTestTurnSpecs()
  const paddingSentences = getCompressionTestPaddingSentences()

  const sessionId = generateUUID()
  const title = `压缩测试 ${new Date().toLocaleString('zh-CN', { hour12: false })}`

  await sessionManager.upsertSession({
    id: sessionId,
    vaultId,
    providerId,
    modelId,
    assistantId,
    title
  })

  const compressTokenThreshold = await readAssistantCompressThreshold(
    sessionRepo,
    assistantId,
    vaultId
  )
  const targetTokens = resolveCompressionTestTargetTokens(compressTokenThreshold)

  const totalContentChars = charsForTokens(targetTokens)
  const charBudgets = distributeCharBudget(turnSpecs, totalContentChars)

  let orderIndex = 0
  let cumulativeInputTokens = 0

  for (let round = 0; round < turnSpecs.length; round++) {
    const spec = turnSpecs[round]!
    const isLastRound = round === turnSpecs.length - 1

    orderIndex++
    const userMsgId = generateUUID()
    await sessionRepo.insertMessageWithParts(
      {
        id: userMsgId,
        sessionId,
        role: 'user',
        orderIndex
      },
      [
        {
          id: generateUUID(),
          messageId: userMsgId,
          sessionId,
          type: 'text',
          data: { text: spec.user }
        }
      ]
    )

    orderIndex++
    const assistantMsgId = generateUUID()
    const assistantBody = padToChars(spec.assistantIntro, charBudgets[round]!, paddingSentences)

    const inputTokens = isLastRound ? targetTokens - 800 : Math.min(2400 + round * 180, 8000)
    const outputTokens = isLastRound ? 800 : 280 + round * 12
    cumulativeInputTokens += inputTokens
    cumulativeInputTokens += outputTokens

    await sessionRepo.insertMessageWithParts(
      {
        id: assistantMsgId,
        sessionId,
        role: 'assistant',
        orderIndex,
        inputTokens,
        outputTokens,
        costMicros: 0,
        providerId,
        modelId
      },
      buildPartsForTurn(spec, assistantBody, sessionId, assistantMsgId, paddingSentences)
    )
  }

  await sessionRepo.updateTokenUsage(
    sessionId,
    cumulativeInputTokens,
    Math.floor(cumulativeInputTokens * 0.15),
    0
  )

  await sessionManager.flushSessionToDisk(sessionId)

  logger.info(
    `[Developer] Inserted compression test session ${sessionId} (${turnSpecs.length} rounds, ~${targetTokens} trigger tokens, assistant threshold=${compressTokenThreshold})`
  )

  return {
    sessionId,
    title,
    roundCount: turnSpecs.length,
    messageCount: orderIndex,
    estimatedContextTokens: targetTokens,
    compressTokenThreshold
  }
}

export async function resolveDefaultAgentIdentity(): Promise<{
  providerId: string
  modelId: string
  assistantId?: string
}> {
  const globalModels =
    (await settingsManager.get<GlobalModelsConfig>('global_models')) ?? ({} as GlobalModelsConfig)

  return {
    providerId: globalModels.globalDialogueProviderId || 'default',
    modelId: globalModels.globalDialogueModelId || 'default',
    assistantId: undefined
  }
}
