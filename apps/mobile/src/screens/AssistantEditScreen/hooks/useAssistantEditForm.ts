import { useCallback, useEffect, useState } from 'react'
import { Keyboard } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTranslation } from 'react-i18next'
import {
  launchAvatarImageLibraryAsync,
  requestAvatarLibraryPermission,
  useDialog,
  useNativeTheme,
  useNativeToast
} from '@baishou/ui/native'
import {
  AIProviderConfig,
  ASSISTANT_COMPRESS_THRESHOLD_MIN,
  DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS,
  DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD,
  DEFAULT_ASSISTANT_CONTEXT_WINDOW,
  DEFAULT_ASSISTANT_KIND,
  DEFAULT_BUILTIN_ASSISTANT_AVATAR_PATH,
  filterProvidersForModelSwitcher,
  getDefaultCompressionSystemPrompt,
  isAssistantAvatarRelativePath,
  isDefaultAssistantAvatarPath,
  isSystemLatteAssistantId,
  normalizeAssistantKind,
  normalizePersistedAvatarPath,
  serializeAssistantEmojiGroupIds,
  type AssistantKind,
  type ModelSwitcherProvider
} from '@baishou/shared'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { useBaishou } from '../../../providers/BaishouProvider'
import {
  buildAssistantRepoInput,
  findAssistantForUi,
  listAssistantsForUi
} from '../../../lib/mobile-assistant.util'
import {
  isResolvableAssistantAvatarDirectUri,
  normalizeAssistantAvatarDisplayUri
} from '../../../lib/assistant-avatar-uri'
import { resolveAssistantAvatarForMobileUi } from '../../../lib/assistant-avatar-display.util'
import { markAssistantsNeedRefresh } from '../../../lib/assistant-ui-refresh-signal'
import { allocateMobileAssistantId, type Assistant } from '../assistant-edit-format.util'
import { useAssistantEditEmojiBindings } from './useAssistantEditEmojiBindings'

export function useAssistantEditForm() {
  const { t, i18n } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const toast = useNativeToast()
  const dialog = useDialog()
  const { services, dbReady } = useBaishou()
  const router = useRouter()
  const { id } = useLocalSearchParams<{ id?: string | string[] }>()
  const insets = useSafeAreaInsets()

  const resolvedRouteId = Array.isArray(id) ? id[0] : id
  const isNew = !resolvedRouteId || resolvedRouteId === 'new'
  const isSystemLatte = !isNew && isSystemLatteAssistantId(resolvedRouteId)

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [assistantKind, setAssistantKind] = useState<AssistantKind>(() =>
    isSystemLatte ? 'companion' : DEFAULT_ASSISTANT_KIND
  )
  const [systemPrompt, setSystemPrompt] = useState('')
  const [providerId, setProviderId] = useState<string | undefined>()
  const [modelId, setModelId] = useState<string | undefined>()
  const [storedAvatarPath, setStoredAvatarPath] = useState<string>(
    DEFAULT_BUILTIN_ASSISTANT_AVATAR_PATH
  )
  const [previewAvatarUri, setPreviewAvatarUri] = useState<string | null>(null)
  const [pendingImportUri, setPendingImportUri] = useState<string | null>(null)
  const [compressTokenThreshold, setCompressTokenThreshold] = useState(
    DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD
  )
  const [compressKeepTurns, setCompressKeepTurns] = useState(DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS)
  const [compressSystemPrompt, setCompressSystemPrompt] = useState(() =>
    getDefaultCompressionSystemPrompt()
  )
  const [existingAssistant, setExistingAssistant] = useState<Assistant | null>(null)
  const [chatProviders, setChatProviders] = useState<ModelSwitcherProvider[]>([])
  const [loading, setLoading] = useState(!isNew)
  const [saving, setSaving] = useState(false)
  const [showModelSwitcher, setShowModelSwitcher] = useState(false)
  const [outerScrollEnabled, setOuterScrollEnabled] = useState(true)

  const persistMemoryConfig = useCallback(
    async (updates: {
      contextWindow?: number
      compressTokenThreshold?: number
      compressKeepTurns?: number
      compressSystemPrompt?: string | null
      emojiEnabled?: boolean
      emojiGroupIds?: string[]
    }) => {
      if (isNew || !services || !resolvedRouteId) return
      try {
        const patch: Record<string, unknown> = { ...updates }
        if (updates.emojiGroupIds !== undefined) {
          patch.emojiGroupIds = serializeAssistantEmojiGroupIds(updates.emojiGroupIds)
        }
        await services.assistantManager.update(resolvedRouteId, patch)
        markAssistantsNeedRefresh()
      } catch (err) {
        console.error('[AssistantEdit] 持久化伙伴记忆与贴纸配置失败:', err)
      }
    },
    [resolvedRouteId, isNew, services]
  )

  const emojiBindings = useAssistantEditEmojiBindings({
    isNew,
    services,
    persistMemoryConfig
  })
  const { setEmojiEnabled, setSelectedEmojiGroupIds } = emojiBindings

  const handleKindChange = useCallback(
    (kind: AssistantKind) => {
      if (isSystemLatte) return
      setAssistantKind(kind)
    },
    [isSystemLatte]
  )

  const resolveAvatarPreview = useCallback(
    async (path?: string) => {
      if (!path || isDefaultAssistantAvatarPath(path)) {
        setPreviewAvatarUri(null)
        return
      }
      if (isResolvableAssistantAvatarDirectUri(path)) {
        setPreviewAvatarUri(normalizeAssistantAvatarDisplayUri(path))
        return
      }
      if (isAssistantAvatarRelativePath(path) && services) {
        try {
          const displayUri = await resolveAssistantAvatarForMobileUi(
            path,
            services.attachmentManager,
            services.fileSystem,
            { preferFileUri: false }
          )
          setPreviewAvatarUri(displayUri ?? null)
        } catch {
          setPreviewAvatarUri(null)
        }
        return
      }
      setPreviewAvatarUri(null)
    },
    [services]
  )

  const reloadChatProviders = useCallback(async (): Promise<ModelSwitcherProvider[]> => {
    if (!dbReady || !services) return []
    try {
      const list = (await services.settingsManager.get<AIProviderConfig[]>('ai_providers')) || []
      const filtered = filterProvidersForModelSwitcher(list, 'dialogue')
      setChatProviders(filtered)
      return filtered
    } catch {
      setChatProviders([])
      return []
    }
  }, [dbReady, services])

  useEffect(() => {
    void reloadChatProviders()
  }, [reloadChatProviders])

  useFocusEffect(
    useCallback(() => {
      void reloadChatProviders()
    }, [reloadChatProviders])
  )

  useEffect(() => {
    if (isNew || !dbReady || !services || !resolvedRouteId) return

    const loadAssistant = async () => {
      try {
        const assistant = await findAssistantForUi(
          services.assistantManager,
          services.attachmentManager,
          services.fileSystem,
          resolvedRouteId,
          { preferFileUri: false }
        )
        if (!assistant) {
          toast.showError(t('agent.assistant.not_found'))
          router.back()
          return
        }
        setExistingAssistant(assistant as Assistant)
        setName(assistant.name)
        setDescription(assistant.description || '')
        setSystemPrompt(assistant.systemPrompt || '')
        setProviderId(assistant.providerId)
        setModelId(assistant.modelId)
        setStoredAvatarPath(
          normalizePersistedAvatarPath(assistant.avatarPath) ||
            DEFAULT_BUILTIN_ASSISTANT_AVATAR_PATH
        )
        setPendingImportUri(null)
        if (assistant.displayAvatarUri) {
          setPreviewAvatarUri(assistant.displayAvatarUri)
        } else {
          await resolveAvatarPreview(assistant.avatarPath ?? undefined)
        }
        const rawThreshold = assistant.compressTokenThreshold
        setCompressTokenThreshold(
          rawThreshold != null && rawThreshold > 0
            ? Math.max(ASSISTANT_COMPRESS_THRESHOLD_MIN, rawThreshold)
            : DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD
        )
        setCompressKeepTurns(assistant.compressKeepTurns ?? DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS)
        setCompressSystemPrompt(
          assistant.compressSystemPrompt?.trim() || getDefaultCompressionSystemPrompt(i18n.language)
        )
        setAssistantKind(
          isSystemLatteAssistantId(assistant.id)
            ? 'companion'
            : normalizeAssistantKind(assistant.assistantKind)
        )
        setEmojiEnabled(assistant.emojiEnabled === true)
        setSelectedEmojiGroupIds(assistant.emojiGroupIds ?? [])
      } catch (err) {
        console.error('[AssistantEdit] 加载伙伴数据失败:', err)
      } finally {
        setLoading(false)
      }
    }

    void loadAssistant()
  }, [
    resolvedRouteId,
    isNew,
    dbReady,
    services,
    router,
    t,
    toast,
    resolveAvatarPreview,
    i18n.language,
    setEmojiEnabled,
    setSelectedEmojiGroupIds
  ])

  const handlePickImage = useCallback(async () => {
    try {
      if (!(await requestAvatarLibraryPermission())) {
        toast.showError(t('profile.image_pick_permission', '需要相册权限才能选择图片'))
        return
      }
      const result = await launchAvatarImageLibraryAsync()
      if (!result.canceled && result.assets[0]) {
        const uri = result.assets[0].uri
        setPendingImportUri(uri)
        setPreviewAvatarUri(uri)
        setStoredAvatarPath(uri)
      }
    } catch {
      toast.showError(t('profile.image_pick_error', '选择图片失败'))
    }
  }, [t, toast])

  const handleSelectBuiltin = useCallback((path: string) => {
    setPendingImportUri(null)
    setPreviewAvatarUri(null)
    setStoredAvatarPath(path)
  }, [])

  const clearModelBinding = useCallback(() => {
    setProviderId(undefined)
    setModelId(undefined)
  }, [])

  const openModelSwitcher = useCallback(async () => {
    const fresh = await reloadChatProviders()
    if (fresh.length === 0) {
      toast.showError(t('settings.no_models_available', '暂无可用模型，请先在 AI 服务中配置'))
      return
    }
    setShowModelSwitcher(true)
  }, [reloadChatProviders, t, toast])

  const handleSave = async () => {
    if (!name.trim()) {
      toast.showError(t('agent.assistant.name_required', '请输入伙伴名称'))
      return
    }
    if (!dbReady || !services) return
    setSaving(true)

    try {
      const targetId = isNew ? allocateMobileAssistantId() : (resolvedRouteId as string)
      const existingList = isNew
        ? []
        : await listAssistantsForUi(
            services.assistantManager,
            services.attachmentManager,
            services.fileSystem,
            { preferFileUri: false }
          )

      let finalAvatarPath =
        normalizePersistedAvatarPath(storedAvatarPath) || DEFAULT_BUILTIN_ASSISTANT_AVATAR_PATH
      if (pendingImportUri) {
        finalAvatarPath = await services.attachmentManager.importAvatar(pendingImportUri, 'agent')
      }

      const repoInput = buildAssistantRepoInput({
        name: name.trim(),
        description: description.trim(),
        systemPrompt: systemPrompt.trim(),
        isDefault: existingAssistant?.isDefault ?? existingList.length === 0,
        isPinned: existingAssistant?.isPinned ?? false,
        providerId: providerId || null,
        modelId: modelId || null,
        avatarPath: finalAvatarPath,
        contextWindow: DEFAULT_ASSISTANT_CONTEXT_WINDOW,
        compressTokenThreshold: Math.max(
          ASSISTANT_COMPRESS_THRESHOLD_MIN,
          Math.round(compressTokenThreshold || DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD)
        ),
        compressKeepTurns: Math.max(1, Math.round(compressKeepTurns)),
        compressSystemPrompt: compressSystemPrompt.trim() || null,
        assistantKind: isSystemLatte ? 'companion' : assistantKind,
        emojiEnabled: emojiBindings.emojiEnabled,
        emojiGroupIds: emojiBindings.selectedEmojiGroupIds
      })

      if (isNew) {
        await services.assistantManager.create({ id: targetId, ...repoInput })
      } else {
        await services.assistantManager.update(targetId, repoInput)
      }

      toast.showSuccess(isNew ? t('agent.assistant.created') : t('agent.assistant.updated'))
      markAssistantsNeedRefresh()
      router.back()
    } catch (err) {
      console.error('[AssistantEdit] 保存伙伴失败:', err)
      toast.showError(t('common.errors.save_failed', '保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (isNew || isSystemLatte || !resolvedRouteId) return

    Keyboard.dismiss()
    const confirmed = await dialog.confirm(t('agent.assistant.delete_confirm_content'), {
      title: t('agent.assistant.delete_confirm_title'),
      confirmText: t('common.delete'),
      destructive: true
    })
    if (!confirmed) return
    try {
      await services?.assistantManager.delete(resolvedRouteId)
      toast.showSuccess(t('agent.assistant.deleted'))
      markAssistantsNeedRefresh()
      router.back()
    } catch (err) {
      console.error('[AssistantEdit] 删除伙伴失败:', err)
      toast.showError(t('common.delete_failed', '删除失败'))
    }
  }

  const screenTitle = isNew
    ? t('agent.assistant.create_title', '创建伙伴')
    : t('agent.assistant.edit_title', '编辑伙伴')

  return {
    t,
    i18n,
    colors,
    isDark,
    toast,
    router,
    insets,
    isNew,
    isSystemLatte,
    name,
    setName,
    description,
    setDescription,
    assistantKind,
    handleKindChange,
    systemPrompt,
    setSystemPrompt,
    providerId,
    setProviderId,
    modelId,
    setModelId,
    storedAvatarPath,
    previewAvatarUri,
    compressTokenThreshold,
    compressKeepTurns,
    compressSystemPrompt,
    setCompressSystemPrompt,
    setCompressTokenThreshold,
    setCompressKeepTurns,
    persistMemoryConfig,
    chatProviders,
    loading,
    saving,
    showModelSwitcher,
    setShowModelSwitcher,
    outerScrollEnabled,
    setOuterScrollEnabled,
    emojiConfig: emojiBindings.emojiConfig,
    globalEmojiEnabled: emojiBindings.globalEmojiEnabled,
    emojiEnabled: emojiBindings.emojiEnabled,
    selectedEmojiGroupIds: emojiBindings.selectedEmojiGroupIds,
    handlePickImage,
    handleSelectBuiltin,
    clearModelBinding,
    openModelSwitcher,
    handleToggleEmojiGroup: emojiBindings.handleToggleEmojiGroup,
    handleEmojiEnabledChange: emojiBindings.handleEmojiEnabledChange,
    handleEmojiConfigChange: emojiBindings.handleEmojiConfigChange,
    handlePickAndImportEmojis: emojiBindings.handlePickAndImportEmojis,
    handleResolveEmojiPath: emojiBindings.handleResolveEmojiPath,
    handleDeleteEmoji: emojiBindings.handleDeleteEmoji,
    handleSave,
    handleDelete,
    canDelete: !isNew && !isSystemLatte,
    screenTitle
  }
}
