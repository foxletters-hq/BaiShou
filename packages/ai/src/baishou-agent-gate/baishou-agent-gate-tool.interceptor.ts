import {
  AgentGateKind,
  AgentGateProfileId,
  AgentGateCancelledError,
  AgentGateCorrectedError,
  AgentGateDeniedError,
  AgentGateRejectedError,
  extractAgentGateResourcesFromMetadata,
  mergeAgentGateResources,
  resolveAgentGateProfileId,
  type AgentGatePrepareResult,
  type AgentGateToolMetadata
} from '@baishou/shared'
import type { ToolContext } from '../tools/agent.tool'

function isAgentGateControlError(error: unknown): error is Error {
  return (
    error instanceof AgentGateDeniedError ||
    error instanceof AgentGateRejectedError ||
    error instanceof AgentGateCorrectedError ||
    error instanceof AgentGateCancelledError
  )
}

function defaultGateTitle(toolName: string): string {
  return `执行工具 ${toolName}`
}

function resolveProfileFromContext(context: ToolContext): AgentGateProfileId {
  if (context.gateProfile) {
    return resolveAgentGateProfileId(context.gateProfile)
  }
  return AgentGateProfileId.Companion
}

function resolveScopeFromContext() {
  return { kind: 'companion' as const }
}

/**
 * Wraps a Vercel tool execute handler with BaishouAgentGate.assert() when metadata and gate are present.
 * Optional prepare() runs before assert; verifyBeforeExecute runs after approval, before execute.
 */
export function wrapVercelToolExecuteWithAgentGate<TArgs, TOptions = unknown>(
  toolName: string,
  metadata: AgentGateToolMetadata | undefined,
  context: ToolContext,
  execute: (args: TArgs, options?: TOptions) => Promise<string>
): (args: TArgs, options?: TOptions) => Promise<string> {
  return async (args: TArgs, options?: TOptions) => {
    const invokeExecute = () => (options !== undefined ? execute(args, options) : execute(args))
    const gate = context.agentGate
    if (!gate || !metadata) {
      return invokeExecute()
    }

    const action = metadata.action ?? toolName
    const title = metadata.buildTitle?.(args, context) ?? defaultGateTitle(toolName)
    const builtMetadata = metadata.buildMetadata?.(args, context) ?? {}
    const resources = mergeAgentGateResources(
      metadata.buildResources?.(args, context),
      extractAgentGateResourcesFromMetadata(builtMetadata)
    )
    const alwaysPatterns = metadata.buildAlwaysPatterns?.(args, context)
    const profileId = resolveProfileFromContext(context)
    const scope = resolveScopeFromContext()

    let prepared: AgentGatePrepareResult | null | undefined
    if (metadata.prepare) {
      prepared = await metadata.prepare(args, context)
      if (prepared === null) {
        return `Error: 无法生成预执行预览（内容不匹配或条件不满足），未请求授权。`
      }
    }

    const gateMetadata = {
      toolName,
      riskLevel: metadata.riskLevel,
      ...(metadata.forceExclusion ? { forceExclusion: true } : {}),
      ...builtMetadata,
      ...(prepared?.metadataPatch ?? {}),
      ...(resources.length > 0 ? { resources } : {}),
      ...(alwaysPatterns ? { alwaysPatterns } : {})
    }

    try {
      await gate.assert({
        sessionId: context.sessionId,
        vaultName: context.vaultName,
        kind: AgentGateKind.Tool,
        action,
        title,
        description: prepared?.description,
        allowCustomInput: true,
        profileId,
        scope,
        preview: prepared?.preview,
        metadata: gateMetadata,
        resources: resources.length > 0 ? resources : undefined
      })
    } catch (error) {
      if (isAgentGateControlError(error)) {
        // 用户拒绝：可选中断整轮；策略 Deny 仍回传字符串给模型（不过激中断）
        if (context.interruptOnGateReject && error instanceof AgentGateRejectedError) {
          throw error
        }
        return error.message
      }
      throw error
    }

    if (prepared?.verifyBeforeExecute) {
      await prepared.verifyBeforeExecute()
    }

    return invokeExecute()
  }
}
