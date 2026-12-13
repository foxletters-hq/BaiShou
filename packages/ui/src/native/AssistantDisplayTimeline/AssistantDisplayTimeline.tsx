import React, { useMemo } from 'react'
import { View } from 'react-native'
import type { AssistantDisplayTimelineItem } from '@baishou/shared'
import { parseRedactedThinking } from '../../shared/chat-bubble/redacted-thinking'
import { coalesceTimelineItemsForDisplay } from '../../shared/agent-process'
import { AgentGatePartCard } from '../AgentGatePartCard'
import { AgentMarkdownRenderer } from '../AgentMarkdown'
import { AgentProcessSection } from '../AgentProcessSection'
import { AgentThinkSection } from '../AgentThinkSection'
import { AgentToolChainSection } from '../AgentToolChain'
import { useNativeTheme } from '../theme'

function visibleAnswerText(text: string): string | null {
  const parsed = parseRedactedThinking(text)
  if (parsed.cleanContent) return parsed.cleanContent
  if (!parsed.cleanReasoning) return text
  return null
}

function AssistantDisplayTimelineInner(props: {
  items: AssistantDisplayTimelineItem[]
  isStreaming?: boolean
  /** 思考标题左侧转圈：仅当前仍在生成 reasoning 时为 true */
  isThinkLoading?: boolean
  isThinkStreaming?: boolean
  isTextStreaming?: boolean
  error?: string | null
  onImagePress?: (src: string, resolvedUri: string) => void
}) {
  const {
    items,
    isStreaming = false,
    isThinkLoading = false,
    isThinkStreaming = false,
    isTextStreaming = false,
    error = null,
    onImagePress
  } = props
  const { tokens } = useNativeTheme()
  const activeStreaming = Boolean(isStreaming && !error)
  const coalescedItems = useMemo(() => coalesceTimelineItemsForDisplay(items), [items])

  let answerTextOrdinal = 0

  return (
    <View style={{ gap: tokens.spacing.sm, alignSelf: 'stretch', width: '100%' }}>
      {coalescedItems.map((coalesced, index) => {
        // 只有时间线最末尾的一项处于生成中；前面的工作过程段、正文和提问卡片都已经结束
        const streamingHere = activeStreaming && index === coalescedItems.length - 1

        if (coalesced.kind === 'process') {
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
              key={coalesced.key}
              reasoningContent={combinedReasoning}
              toolsItems={coalesced.toolsItems}
              isReasoningLoading={isThinkLoading && streamingHere}
              isReasoningStreaming={isThinkStreaming && streamingHere}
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
                    <AgentThinkSection
                      key={item.key}
                      content={content}
                      isLoading={isThinkLoading && stepStreamingHere}
                      isMarkdownStreaming={isThinkStreaming && stepStreamingHere}
                    />
                  )
                }

                if (item.kind === 'gate') {
                  return <AgentGatePartCard key={item.key} data={item.data} />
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
        }

        if (coalesced.kind === 'text') {
          const text = visibleAnswerText(coalesced.text)
          if (!text) return null
          const stableAnswerKey = `answer-text:${answerTextOrdinal++}`
          return (
            <View key={stableAnswerKey} style={{ alignSelf: 'stretch', width: '100%' }}>
              <AgentMarkdownRenderer
                content={text}
                isStreaming={isTextStreaming && streamingHere}
                variant="chat"
                onImagePress={onImagePress}
              />
            </View>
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
    </View>
  )
}

export const AssistantDisplayTimeline = React.memo(AssistantDisplayTimelineInner)
