import type { ToolSet } from 'ai'
import {
  AgentGateEffect,
  AgentGateProfileId,
  resolveAgentGateProfileId,
  type BaishouAgentGateConfig
} from '@baishou/shared'
import { AgentTool, ToolContext } from './agent.tool'
import { WebSearchTool } from './web-search.tool'
import { UrlReadTool } from './url-read.tool'
import { DiaryListTool } from './diary-list.tool'
import { DiarySearchTool } from './diary-search.tool'
import { DiaryReadTool } from './diary-read.tool'
import { DiaryEditTool } from './diary-edit.tool'
import { DiaryDeleteTool } from './diary-delete.tool'
import { DiaryWriteTool } from './diary-write.tool'
import { DiarySaveChatImageTool } from './diary-save-chat-image.tool'
import { SummaryReadTool } from './summary-read.tool'
import { SummaryWriteTool } from './summary-write.tool'
import { MemoryStoreTool } from './memory-store.tool'
import { MemoryDeleteTool } from './memory-delete.tool'
import { MessageSearchTool } from './message-search.tool'
import { SessionListTool } from './session-list.tool'
import { SessionRecallTool } from './session-recall.tool'
import { VectorSearchTool } from './vector-search.tool'
import { CurrentTimeTool } from './current-time.tool'
import { ContextCompressUpstreamTool, ContextCompressDownstreamTool } from './context-compress.tool'
import { EmojiSendTool } from './emoji-send.tool'
import { hasEmbeddingCapability } from './tool-context.util'
import { CompanionAskTool } from './companion-ask.tool'
import { GraphUpsertTool } from './graph-upsert.tool'
import { RecallRelationsTool } from './recall-relations.tool'
import { SkillWriteTool } from './skill-write.tool'
import { SkillReadTool } from './skill-read.tool'

const INTERNAL_ONLY_TOOL_IDS = new Set(['compress_context_upstream', 'compress_context_downstream'])

function resolveGateProfile(context: ToolContext): AgentGateProfileId {
  if (context.gateProfile) {
    return resolveAgentGateProfileId(context.gateProfile)
  }
  return AgentGateProfileId.Companion
}

function shouldHideDeniedTool(name: string, context: ToolContext): boolean {
  const gate = context.agentGate
  if (!gate?.probeEffect) return false

  const rawConfig = context.userConfig?.['baishou_agent_gate_config'] as
    | BaishouAgentGateConfig
    | undefined
  const hideDenied = rawConfig?.hideDeniedTools !== false
  if (!hideDenied) return false

  return (
    gate.probeEffect({
      action: name,
      profileId: resolveGateProfile(context)
    }) === AgentGateEffect.Deny
  )
}

function isToolEnabledForContext(name: string, tool: AgentTool, context: ToolContext): boolean {
  const disabledIds = new Set(
    Array.isArray(context.userConfig?.['disabledToolIds'])
      ? (context.userConfig!['disabledToolIds'] as string[])
      : []
  )

  const ragEnabled = context.userConfig?.['ragEnabled'] !== false
  const hasEmbedding = hasEmbeddingCapability(context)
  const webSearchEnabled = context.userConfig?.['web_search_enabled'] === true

  if (name === 'emoji_send') {
    const stickerCfg = context.userConfig?.['emojiConfig'] as
      | { enabled?: boolean; emojis?: readonly unknown[] }
      | undefined
    const hasActiveStickers =
      stickerCfg?.enabled === true &&
      Array.isArray(stickerCfg.emojis) &&
      stickerCfg.emojis.length > 0
    if (!hasActiveStickers) return false
  }

  if (INTERNAL_ONLY_TOOL_IDS.has(name)) return false
  if (tool.canBeDisabled && disabledIds.has(name)) return false
  if ((!ragEnabled || !hasEmbedding) && (name === 'vector_search' || name === 'memory_store')) {
    return false
  }
  if (name === 'web_search' && !webSearchEnabled) return false
  if (shouldHideDeniedTool(name, context)) return false
  return true
}

export class ToolRegistry {
  private readonly tools = new Map<string, AgentTool>()

  constructor() {
    this.registerAll([
      new UrlReadTool(),
      new DiaryListTool(),
      new DiarySearchTool(),
      new DiaryReadTool(),
      new DiaryEditTool(),
      new DiaryDeleteTool(),
      new DiaryWriteTool(),
      new DiarySaveChatImageTool(),
      new SummaryReadTool(),
      new SummaryWriteTool(),
      new MemoryStoreTool(),
      new MemoryDeleteTool(),
      new MessageSearchTool(),
      new SessionListTool(),
      new SessionRecallTool(),
      new VectorSearchTool(),
      new CurrentTimeTool(),
      new ContextCompressUpstreamTool(),
      new ContextCompressDownstreamTool(),
      new CompanionAskTool(),
      new GraphUpsertTool(),
      new RecallRelationsTool(),
      new SkillWriteTool(),
      new SkillReadTool(),
      // 高频动态开关工具固定置尾，避免开关表情包或联网搜索击穿前面稳定工具的 Prompt Cache 前缀
      new EmojiSendTool(),
      new WebSearchTool()
    ])
  }

  /**
   * 注册单个工具
   */
  register(tool: AgentTool) {
    this.tools.set(tool.name, tool)
  }

  /**
   * 批量注册工具
   */
  registerAll(tools: AgentTool[]) {
    tools.forEach(this.register.bind(this))
  }

  /**
   * 获取指定的工具实例
   */
  get(name: string): AgentTool | undefined {
    return this.tools.get(name)
  }

  /**
   * 以原生态的对象列表交付（包含 UI Metadata 等用于展示层）
   */
  getAllRaw(): AgentTool[] {
    return Array.from(this.tools.values())
  }

  /** 与应用内 Agent 相同过滤规则，供 MCP tools/list 与 call 共用 */
  getEnabledToolsRaw(context: ToolContext): AgentTool[] {
    const enabled: AgentTool[] = []
    for (const [name, tool] of this.tools.entries()) {
      if (isToolEnabledForContext(name, tool, context)) {
        enabled.push(tool)
      }
    }
    return enabled
  }

  isToolEnabled(name: string, context: ToolContext): boolean {
    const tool = this.tools.get(name)
    if (!tool) return false
    return isToolEnabledForContext(name, tool, context)
  }

  /**
   * 将可供模型调用的工具转换为 Vercel 映射字典并排除用户被禁用的项。
   */
  getEnabledToolsAsVercel(context: ToolContext): ToolSet {
    const configuredTools: ToolSet = {}

    for (const tool of this.getEnabledToolsRaw(context)) {
      configuredTools[tool.name] = tool.toVercelTool(context)
    }
    return configuredTools
  }
}
