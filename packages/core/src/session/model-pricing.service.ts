import { ModelPricingService as AiModelPricingService } from '@baishou/ai'
import { applyDeepSeekPeakCost } from '@baishou/shared'

/**
 * 模型定价服务（委托 @baishou/ai ModelPricingService，共享内置离线快照保底与本地缓存）
 */

export interface TokenUsage {
  inputTokens: number
  outputTokens: number
  cachedInputTokens?: number
  cacheWriteInputTokens?: number
}

export interface ModelPrice {
  /** 美元 / 百万 token */
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** 200K+ 上下文的阶梯价格 */
  over200K?: ModelPrice
}

/**
 * 根据 token 用量计算费用（美元），自动判断是否使用 200K+ 阶梯价
 */
export function calculateTokenCost(price: ModelPrice, usage: TokenUsage): number {
  const cacheRead = usage.cachedInputTokens ?? 0
  const cacheWrite = usage.cacheWriteInputTokens ?? 0
  const totalInput = usage.inputTokens + cacheRead + cacheWrite

  const effectivePrice = price.over200K && totalInput > 200_000 ? price.over200K : price

  const inputCost = (usage.inputTokens * effectivePrice.input) / 1_000_000
  const outputCost = (usage.outputTokens * effectivePrice.output) / 1_000_000
  const cacheCost = (cacheRead * effectivePrice.cacheRead) / 1_000_000
  const cacheWriteCost = (cacheWrite * effectivePrice.cacheWrite) / 1_000_000

  return inputCost + outputCost + cacheCost + cacheWriteCost
}

function toPlainModelPrice(price: {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  over200K?: {
    input: number
    output: number
    cacheRead: number
    cacheWrite: number
  }
}): ModelPrice {
  return {
    input: price.input,
    output: price.output,
    cacheRead: price.cacheRead,
    cacheWrite: price.cacheWrite,
    ...(price.over200K
      ? {
          over200K: {
            input: price.over200K.input,
            output: price.over200K.output,
            cacheRead: price.over200K.cacheRead,
            cacheWrite: price.over200K.cacheWrite
          }
        }
      : {})
  }
}

export class ModelPricingService {
  /**
   * 获取模型价格（优先使用本地持久化缓存与内置离线快照保底，后台静默更新）
   */
  async getPrice(providerId: string, modelId: string): Promise<ModelPrice | null> {
    const found = await AiModelPricingService.getInstance().getPrice(providerId, modelId)
    return found ? toPlainModelPrice(found) : null
  }

  /**
   * 快速计算费用（返回美元，未收录模型返回 null）
   */
  async calculateCost(
    providerId: string,
    modelId: string,
    usage: TokenUsage
  ): Promise<number | null> {
    const price = await this.getPrice(providerId, modelId)
    if (!price) return null
    return applyDeepSeekPeakCost(providerId, calculateTokenCost(price, usage))
  }
}

/** 全局单例 */
export const modelPricingService = new ModelPricingService()
