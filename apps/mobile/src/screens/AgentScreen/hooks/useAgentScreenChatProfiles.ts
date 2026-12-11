import { useMemo } from 'react'
import { LATTE_ASSISTANT_NAME } from '@baishou/shared'
import type { TFunction } from 'i18next'
import type { useAgentUserProfile } from '../../../hooks/useAgentUserProfile'
import type { useAgentSession } from '../../../hooks/useAgentSession'
import type { useAgentModel } from '../../../hooks/useAgentModel'

type UserProfile = ReturnType<typeof useAgentUserProfile>
type Session = ReturnType<typeof useAgentSession>
type Model = ReturnType<typeof useAgentModel>

export function useAgentScreenChatProfiles(deps: {
  currentAssistant: Model['currentAssistant']
  resolvedCurrentAvatarUri: string | null | undefined
  resolvedUserAvatarUri: string | null | undefined
  userProfile: UserProfile
  messages: Session['messages']
  t: TFunction
}) {
  const {
    currentAssistant,
    resolvedCurrentAvatarUri,
    resolvedUserAvatarUri,
    userProfile,
    messages
  } = deps

  const assistantDisplayName = currentAssistant?.name || LATTE_ASSISTANT_NAME
  const assistantEmoji = currentAssistant?.emoji
  const assistantAvatarPath = currentAssistant?.avatarPath || null
  const chatAiProfile = useMemo(
    () => ({
      name: assistantDisplayName,
      emoji: assistantEmoji,
      avatarPath: assistantAvatarPath,
      resolvedAvatarUri: resolvedCurrentAvatarUri || null
    }),
    [assistantDisplayName, assistantEmoji, assistantAvatarPath, resolvedCurrentAvatarUri]
  )
  const chatUserProfile = useMemo(
    () => ({
      nickname: userProfile.nickname || '',
      avatarPath: userProfile.avatarPath,
      resolvedAvatarUri: resolvedUserAvatarUri || null
    }),
    [userProfile.nickname, userProfile.avatarPath, resolvedUserAvatarUri]
  )
  const lastMessage = messages[messages.length - 1]

  return { assistantDisplayName, chatAiProfile, chatUserProfile, lastMessage }
}
