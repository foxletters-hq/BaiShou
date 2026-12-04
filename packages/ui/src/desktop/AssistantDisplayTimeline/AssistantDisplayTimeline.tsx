import React, { useMemo } from 'react'
import type { AssistantDisplayTimelineItem } from '@baishou/shared'
import { parseRedactedThinking } from '../../shared/chat-bubble/redacted-thinking'
import {
  coalesceTimelineItemsForDisplay,
  type CoalescedTimelineItem
} from '../../shared/agent-process'
import { AgentGatePartBubble } from '../AgentGatePartBubble'
import { AgentMarkdownRenderer, AgentThinkSection } from '../AgentMarkdown'
import { AgentProcessSection } from '../AgentProcessSection'
import { AgentToolChainSection } from '../AgentToolChain'

function visibleAnswerText(text: string): string | null {
  const parsed = parseRedactedThinking(text)
  if (parsed.cleanContent) return parsed.cleanContent
  if (!parsed.cleanReasoning) return text
  return null
}

type CoalescedProcessItem = Extract<CoalescedTimelineItem, { kind: 'process' }>

function processStepSignature(step: CoalescedProcessItem['steps'][number]): string {
  if (step.kind === 'reasoning') return `r:${step.key}:${step.text.length}`
  if (step.kind === 'gate') {
    const res = step.data.resolution
    return `g:${step.key}:${step.data.request.id}:${res?.reply ?? ''}:${res?.selectedOptionIds?.join(',') ?? ''}`
  }
  const invLen = step.invocations?.length ?? 0
  const doneLen = step.completedTools?.length ?? 0
  const lastRes = invLen > 0 && step.invocations?.[invLen - 1]?.result !== undefined ? '1' : '0'
  return `t:${step.key}:${invLen}:${doneLen}:${step.activeToolName ?? ''}:${lastRes}`
}

const CoalescedProcessSegment = React.memo(
  function CoalescedProcessSegment(props: {
    coalesced: CoalescedProcessItem
    streamingHere: boolean
  }) {
    const { coalesced, streamingHere } = props
    const reasoningByKey = new Map<string, string>()
    for (const r of coalesced.reasoningItems) {
      reasoningByKey.set(r.key, parseRedactedThinking('', r.text).cleanReasoning || r.text)
    }
    const combinedReasoning = coalesced.reasoningItems
      .map((r) => reasoningByKey.get(r.key) ?? r.text)
      .filter((t) => Boolean(t.trim()))
      .join('\n\n')

    return (
      <AgentProcessSection
        reasoningContent={combinedReasoning}
        toolsItems={coalesced.toolsItems}
        isReasoningLoading={streamingHere}
        isReasoningStreaming={streamingHere}
        isStreaming={streamingHere}
        hasAnswerText={coalesced.hasSubsequentText}
        hasPrecedingText={coalesced.hasPrecedingText}
      >
        {coalesced.steps.map((item, stepIdx) => {
          const stepStreamingHere = streamingHere && stepIdx === coalesced.steps.length - 1

          if (item.kind === 'reasoning') {
            const content =
              reasoningByKey.get(item.key) ??
              (parseRedactedThinking('', item.text).cleanReasoning || item.text)
            if (!content.trim()) return null
            return (
              <AgentThinkSection key={item.key} content={content} isStreaming={stepStreamingHere} />
            )
          }

          if (item.kind === 'gate') {
            return <AgentGatePartBubble key={item.key} data={item.data} />
          }

          return (
            <AgentToolChainSection
              key={item.key}
              invocations={item.invocations}
              completedTools={item.completedTools}
              activeToolName={item.activeToolName}
              activeToolArgs={item.activeToolArgs}
              isStreaming={Boolean(streamingHere && item.activeToolName)}
            />
          )
        })}
      </AgentProcessSection>
    )
  },
  (prev, next) => {
    if (prev.streamingHere || next.streamingHere) return false
    const a = prev.coalesced
    const b = next.coalesced
    if (
      a.key !== b.key ||
      a.hasSubsequentText !== b.hasSubsequentText ||
      a.hasPrecedingText !== b.hasPrecedingText ||
      a.steps.length !== b.steps.length
    ) {
      return false
    }
    for (let i = 0; i < a.steps.length; i++) {
      if (processStepSignature(a.steps[i]!) !== processStepSignature(b.steps[i]!)) {
        return false
      }
    }
    return true
  }
)

function AssistantDisplayTimelineInner(props: {
  items: AssistantDisplayTimelineItem[]
  isStreaming?: boolean
  isTextStreaming?: boolean
  error?: string | null
}) {
  const { items, isStreaming = false, isTextStreaming = false, error = null } = props
  const activeStreaming = Boolean(isStreaming && !error)
  const coalescedItems = useMemo(() => coalesceTimelineItemsForDisplay(items), [items])

  return (
    <>
      {coalescedItems.map((coalesced, index) => {
        // 只有时间线最末尾的一项处于生成中；前面的工作过程段、正文和提问卡片都已经结束
        const streamingHere = activeStreaming && index === coalescedItems.length - 1

        if (coalesced.kind === 'process') {
          return (
            <CoalescedProcessSegment
              key={coalesced.key}
              coalesced={coalesced}
              streamingHere={streamingHere}
            />
          )
        }

        if (coalesced.kind === 'text') {
          const text = visibleAnswerText(coalesced.text)
          if (!text) return null
          return (
            <AgentMarkdownRenderer
              key={coalesced.key}
              content={text}
              isStreaming={isTextStreaming && streamingHere}
            />
          )
        }

        // 伙伴提问：面向用户的交互，按原位置直接展示在正文流中
        return (
          <AgentToolChainSection
            key={coalesced.key}
            invocations={coalesced.invocations}
            completedTools={coalesced.completedTools}
            activeToolName={coalesced.activeToolName}
            activeToolArgs={coalesced.activeToolArgs}
            isStreaming={Boolean(streamingHere && coalesced.activeToolName)}
          />
        )
      })}
    </>
  )
}

export const AssistantDisplayTimeline = React.memo(AssistantDisplayTimelineInner)
