import { z } from 'zod'
import { tool } from 'ai'
import { isAgentGateRejectedError, TOOL_EXECUTION_FAILED_PREFIX } from '@baishou/shared'
import { resolveAgentGateToolMetadata } from '../baishou-agent-gate/agent-gate-tool-metadata'
import { wrapVercelToolExecuteWithAgentGate } from '../baishou-agent-gate/baishou-agent-gate-tool.interceptor'
import type {
  AgentGateToolMetadata,
  AgentToolModelOutput,
  AgentVercelTool,
  ToolConfigParam,
  ToolContext,
  ToolExecutionOptions
} from './agent.tool.types'

export * from './agent.tool.types'

/**
 * 抽象工具基类，1:1 复刻白守的面向对象工具抽象。
 * 通过 toVercelTool 方法将其桥接到 Vercel AI SDK。
 */
export abstract class AgentTool<TArgs extends z.ZodType = z.ZodTypeAny> {
  /** 工具的唯一标识名称（只允许字母、数字和下划线） */
  abstract readonly name: string

  /** 给大模型看的工具描述，解释工具的作用和何时使用 */
  abstract readonly description: string

  /** 工具接受的参数 Schema (基于 Zod) */
  abstract readonly parameters: TArgs

  // ─── 工具管理 UI 元数据 ───

  get displayName(): string {
    return this.name
  }

  get category(): string {
    return 'general'
  }

  get icon(): string {
    // 桌面端用 Lucide 或者老白守中的 Material Icons，此处以统一规范字符占位提供
    return 'tool'
  }

  get canBeDisabled(): boolean {
    return true // 默认允许被用户从设置页面关闭
  }

  get showInSettings(): boolean {
    return true // 是否在工具配置清单页显露
  }

  get configurableParams(): ToolConfigParam[] {
    return []
  }

  /** Optional gate metadata; override per tool or rely on registry defaults */
  get agentGateMetadata(): AgentGateToolMetadata | undefined {
    return resolveAgentGateToolMetadata(this.name)
  }

  /** 工具执行逻辑：返回字符串（如需 JSON 请返回 stringified JSON） */
  abstract execute(
    args: z.infer<TArgs>,
    context: ToolContext,
    options?: ToolExecutionOptions
  ): Promise<string>

  /** 可选：自定义当轮送入大模型的 ToolResultOutput（如多模态图片，不写入数据库或同步 JSON） */
  toModelOutput?(
    options: { toolCallId: string; input: z.infer<TArgs>; output: string },
    context: ToolContext
  ): AgentToolModelOutput | Promise<AgentToolModelOutput>

  /** 将面向对象的 AgentTool 转化为 Vercel AI SDK 的 CoreTool 格式 */
  toVercelTool(context: ToolContext): AgentVercelTool {
    const runExecute = async (args: z.infer<TArgs>, execOptions?: ToolExecutionOptions) => {
      try {
        console.log(
          `[AgentTool] Executing tool "${this.name}" with args:`,
          JSON.stringify(args).slice(0, 200)
        )
        const result =
          execOptions !== undefined
            ? await this.execute(args, context, execOptions)
            : await this.execute(args, context)
        console.log(`[AgentTool] Tool "${this.name}" completed successfully`)
        return result
      } catch (e: unknown) {
        if (isAgentGateRejectedError(e)) throw e
        console.error(`[AgentTool] Tool "${this.name}" threw an unhandled error:`, e)
        const msg = e instanceof Error ? e.message : String(e)
        return `${TOOL_EXECUTION_FAILED_PREFIX} (${this.name}): ${msg}`
      }
    }

    const execute = wrapVercelToolExecuteWithAgentGate(
      this.name,
      this.agentGateMetadata,
      context,
      runExecute
    )

    if (this.toModelOutput) {
      const hook = this.toModelOutput.bind(this)
      return tool({
        description: this.description,
        inputSchema: this.parameters,
        execute,
        toModelOutput: (options) =>
          hook(options as { toolCallId: string; input: z.infer<TArgs>; output: string }, context)
      })
    }

    return tool({
      description: this.description,
      inputSchema: this.parameters,
      execute
    })
  }
}
