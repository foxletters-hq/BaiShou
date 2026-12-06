import React from 'react'
import { View } from 'react-native'
import { AgentThinkSection } from '../AgentThinkSection'
import { ToolResultGroupCard } from '../ToolResultGroupCard/ToolResultGroupCard'
import { AgentProcessSection } from '../AgentProcessSection'

type ToolInvocationsList = NonNullable<
  React.ComponentProps<typeof ToolResultGroupCard>['invocations']
>
type StreamingCompletedToolsList = NonNullable<
  React.ComponentProps<typeof ToolResultGroupCard>['completedTools']
>

interface NativeAssistantProcessBlockProps {
  showThinkSection: boolean
  cleanReasoning: string
  thinkLoading: boolean
  isThinkStreaming: boolean
  showStreamingTools: boolean
  streamingCompletedTools: StreamingCompletedToolsList
  streamingActiveToolName: string | null
  showPersistedTools: boolean
  visibleToolInvocations: ToolInvocationsList
  isStreaming: boolean
  hasVisibleAssistantText: boolean
  spacingSm: number
}

export const NativeAssistantProcessBlock: React.FC<NativeAssistantProcessBlockProps> = ({
  showThinkSection,
  cleanReasoning,
  thinkLoading,
  isThinkStreaming,
  showStreamingTools,
  streamingCompletedTools,
  streamingActiveToolName,
  showPersistedTools,
  visibleToolInvocations,
  isStreaming,
  hasVisibleAssistantText,
  spacingSm
}) => (
  <View
    style={{
      marginBottom: hasVisibleAssistantText ? spacingSm : 0,
      alignSelf: 'stretch',
      width: '100%'
    }}
  >
    <AgentProcessSection
      reasoningContent={showThinkSection ? cleanReasoning : undefined}
      isReasoningLoading={thinkLoading}
      isReasoningStreaming={isThinkStreaming}
      invocations={visibleToolInvocations}
      streamingCompletedTools={streamingCompletedTools}
      activeToolName={streamingActiveToolName}
      isStreaming={isStreaming}
      hasAnswerText={hasVisibleAssistantText}
    >
      {showThinkSection ? (
        <View
          style={{
            marginBottom: showStreamingTools || showPersistedTools ? spacingSm : 0,
            alignSelf: 'stretch',
            width: '100%'
          }}
        >
          <AgentThinkSection
            content={cleanReasoning}
            isLoading={thinkLoading}
            isMarkdownStreaming={isThinkStreaming}
          />
        </View>
      ) : null}
      {showStreamingTools ? (
        <View
          style={{
            marginBottom: showPersistedTools ? spacingSm : 0,
            alignSelf: 'stretch',
            width: '100%'
          }}
        >
          <ToolResultGroupCard
            completedTools={streamingCompletedTools}
            activeToolName={streamingActiveToolName}
          />
        </View>
      ) : null}
      {showPersistedTools ? (
        <View style={{ alignSelf: 'stretch', width: '100%' }}>
          <ToolResultGroupCard invocations={visibleToolInvocations} />
        </View>
      ) : null}
    </AgentProcessSection>
  </View>
)
