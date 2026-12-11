import { useState, useEffect } from 'react'
import {
  ASSISTANT_COMPRESS_THRESHOLD_MIN,
  DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS,
  DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD,
  DEFAULT_ASSISTANT_CONTEXT_WINDOW,
  DEFAULT_ASSISTANT_KIND,
  DEFAULT_BUILTIN_ASSISTANT_AVATAR_PATH,
  isAssistantCustomAvatar,
  isSystemLatteAssistantId,
  normalizeAssistantAvatarPath,
  normalizeAssistantKind,
  normalizeEmojiToolConfig,
  parseAssistantEmojiGroupIds,
  serializeAssistantEmojiGroupIds,
  type AssistantKind,
  type EmojiToolConfig,
  type NormalizedEmojiToolConfig,
  logger
} from '@baishou/shared'
import type { AssistantFormData } from './assistant-edit.types'
import { persistDesktopEmojiToolConfig } from './persist-desktop-emoji-tool-config'

/**
 * 为新建伙伴分配全局唯一主键；优先使用 Web Crypto 标准 UUID，在受限环境下回退至随机十六进制标识。
 */
function allocateNewAssistantId(): string {
  const nativeUuid = globalThis.crypto?.randomUUID?.()
  if (nativeUuid) {
    return nativeUuid
  }
  const randomPart = Math.random().toString(16).slice(2, 10)
  const secondPart = Math.random().toString(16).slice(2, 10)
  return `ast-${Date.now().toString(36)}-${randomPart}${secondPart}`
}

function resolveFormEmojiGroupIds(assistant: AssistantFormData | null): string[] {
  if (!assistant) return []
  if (Array.isArray(assistant.emojiGroupIds)) {
    return assistant.emojiGroupIds
  }
  const raw = assistant.emojiGroupIds as unknown
  if (typeof raw === 'string') {
    return parseAssistantEmojiGroupIds(raw, assistant.emojiGroupId)
  }
  return parseAssistantEmojiGroupIds(null, assistant.emojiGroupId)
}

function buildEmojiPersistFields(ids: string[], enabled: boolean) {
  const serialized = serializeAssistantEmojiGroupIds(ids)
  return {
    emojiEnabled: enabled,
    emojiGroupIds: serialized,
    emojiGroupId: ids[0] ?? null
  } as Partial<AssistantFormData>
}

function normalizeCompressThreshold(raw: number | null | undefined): number {
  if (raw == null || !Number.isFinite(raw) || raw <= 0) {
    return DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD
  }
  return Math.max(ASSISTANT_COMPRESS_THRESHOLD_MIN, Math.round(raw))
}

interface BuildAssistantSubmissionParams {
  existingAssistant: AssistantFormData | null
  name: string
  description: string
  systemPrompt: string
  providerId: string | undefined
  modelId: string | undefined
  compressThreshold: number
  compressKeepTurns: number
  avatarPath: string
  assistantKind: AssistantKind
  selectedEmojiGroupIds: string[]
  emojiEnabled: boolean
}

/**
 * 组装伙伴新建或编辑保存载荷，明确区分已有伙伴更新与新伙伴创建的主键及内置角色锁定规则。
 */
function buildAssistantSubmissionPayload(
  params: BuildAssistantSubmissionParams
): AssistantFormData {
  const existingId = params.existingAssistant?.id?.trim()
  const targetId = existingId || allocateNewAssistantId()
  const lockedKind: AssistantKind = isSystemLatteAssistantId(existingId)
    ? 'companion'
    : params.assistantKind

  return {
    id: targetId,
    name: params.name.trim(),
    emoji: '',
    description: params.description.trim(),
    systemPrompt: params.systemPrompt.trim(),
    contextWindow: DEFAULT_ASSISTANT_CONTEXT_WINDOW,
    providerId: params.providerId ?? undefined,
    modelId: params.modelId ?? undefined,
    compressTokenThreshold: normalizeCompressThreshold(params.compressThreshold),
    compressKeepTurns: Math.max(1, Math.round(params.compressKeepTurns)),
    avatarPath: normalizeAssistantAvatarPath(params.avatarPath),
    assistantKind: lockedKind,
    ...buildEmojiPersistFields(params.selectedEmojiGroupIds, params.emojiEnabled)
  }
}

interface UseAssistantEditPageOptions {
  assistant: AssistantFormData | null
  onSave: (data: AssistantFormData) => void
  /** 编辑已有伙伴时，滑动条等字段松手后立即落库（不关闭页面） */
  onPatchSave?: (id: string, patch: Partial<AssistantFormData>) => void | Promise<void>
}

export function useAssistantEditPage({
  assistant,
  onSave,
  onPatchSave
}: UseAssistantEditPageOptions) {
  const isEditing = assistant !== null

  const [name, setName] = useState(assistant?.name ?? '')
  const [description, setDescription] = useState(assistant?.description ?? '')
  const [systemPrompt, setSystemPrompt] = useState(assistant?.systemPrompt ?? '')
  const [assistantKind, setAssistantKind] = useState<AssistantKind>(() =>
    isSystemLatteAssistantId(assistant?.id)
      ? 'companion'
      : normalizeAssistantKind(assistant?.assistantKind ?? DEFAULT_ASSISTANT_KIND)
  )
  const [providerId, setProviderId] = useState(assistant?.providerId)
  const [modelId, setModelId] = useState(assistant?.modelId)
  const [compressThreshold, setCompressThreshold] = useState(() =>
    normalizeCompressThreshold(assistant?.compressTokenThreshold)
  )
  const [compressKeepTurns, setCompressKeepTurns] = useState(
    assistant?.compressKeepTurns ?? DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS
  )
  const [avatarPath, setAvatarPath] = useState(
    normalizeAssistantAvatarPath(assistant?.avatarPath) || DEFAULT_BUILTIN_ASSISTANT_AVATAR_PATH
  )
  const [saving, setSaving] = useState(false)
  const [providerPickerOpen, setProviderPickerOpen] = useState(false)
  const [pickerProviders, setPickerProviders] = useState<any[]>([])
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [emojiConfig, setEmojiConfig] = useState<NormalizedEmojiToolConfig>(() =>
    normalizeEmojiToolConfig(null)
  )
  const [emojiEnabled, setEmojiEnabled] = useState(assistant?.emojiEnabled === true)
  const [selectedEmojiGroupIds, setSelectedEmojiGroupIds] = useState<string[]>(() =>
    resolveFormEmojiGroupIds(assistant)
  )

  const showResetBuiltin = isAssistantCustomAvatar(avatarPath)

  // 仅在切换伙伴（id 变化）时灌入表单；patch 合并后的新引用不得把未保存的系统提示词打回旧值
  const assistantId = assistant?.id ?? null
  useEffect(() => {
    if (!assistant) return
    setName(assistant.name ?? '')
    setDescription(assistant.description ?? '')
    setSystemPrompt(assistant.systemPrompt ?? '')
    setProviderId(assistant.providerId)
    setModelId(assistant.modelId)
    setCompressThreshold(normalizeCompressThreshold(assistant.compressTokenThreshold))
    setCompressKeepTurns(assistant.compressKeepTurns ?? DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS)
    setAvatarPath(
      normalizeAssistantAvatarPath(assistant.avatarPath) || DEFAULT_BUILTIN_ASSISTANT_AVATAR_PATH
    )
    setAssistantKind(
      isSystemLatteAssistantId(assistant.id)
        ? 'companion'
        : normalizeAssistantKind(assistant.assistantKind)
    )
    setEmojiEnabled(assistant.emojiEnabled === true)
    setSelectedEmojiGroupIds(resolveFormEmojiGroupIds(assistant))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally hydrate only on id change
  }, [assistantId])

  useEffect(() => {
    const loadEmojiConfig = () => {
      const api = (window as any).api
      if (!api?.settings?.getToolManagementConfig) return
      void api.settings
        .getToolManagementConfig()
        .then((config: { emojiConfig?: EmojiToolConfig | null }) => {
          const normalized = normalizeEmojiToolConfig(config?.emojiConfig)
          setEmojiConfig(normalized)
        })
        .catch(() => setEmojiConfig(normalizeEmojiToolConfig(null)))
    }

    loadEmojiConfig()
    window.addEventListener('focus', loadEmojiConfig)
    return () => window.removeEventListener('focus', loadEmojiConfig)
  }, [])

  const handleKindChange = (kind: AssistantKind) => {
    if (isSystemLatteAssistantId(assistant?.id)) return
    setAssistantKind(kind)
  }

  const patchAssistantField = (patch: Partial<AssistantFormData>) => {
    if (!isEditing || !assistant?.id || !onPatchSave) return
    void onPatchSave(assistant.id, patch)
  }

  const commitCompressThreshold = (value: number) => {
    const normalized = normalizeCompressThreshold(value)
    setCompressThreshold(normalized)
    patchAssistantField({ compressTokenThreshold: normalized })
  }

  const commitCompressKeepTurns = (value: number) => {
    const normalized = Math.max(1, Math.round(value))
    setCompressKeepTurns(normalized)
    patchAssistantField({ compressKeepTurns: normalized })
  }

  useEffect(() => {
    let cancelled = false
    if (typeof window !== 'undefined' && (window as any).electron) {
      ;(window as any).electron.ipcRenderer
        .invoke('agent:get-providers')
        .then((list: any) => {
          if (!cancelled) {
            setPickerProviders((list || []).filter((p: any) => p.isEnabled))
          }
        })
        .catch(console.error)
    }
    return () => {
      cancelled = true
    }
  }, [providerPickerOpen])

  const handleSave = () => {
    const trimmedName = name.trim()
    if (!trimmedName || saving) return

    setSaving(true)
    let resetTimerScheduled = false
    try {
      const submission = buildAssistantSubmissionPayload({
        existingAssistant: assistant,
        name: trimmedName,
        description,
        systemPrompt,
        providerId,
        modelId,
        compressThreshold,
        compressKeepTurns,
        avatarPath,
        assistantKind,
        selectedEmojiGroupIds,
        emojiEnabled
      })
      onSave(submission)
      resetTimerScheduled = true
      setTimeout(() => setSaving(false), 450)
    } catch (err) {
      logger.error('[AssistantEditPage] 保存伙伴表单失败:', {
        error: err instanceof Error ? err.message : String(err)
      })
      if (!resetTimerScheduled) {
        setSaving(false)
      }
    }
  }

  const clearModelBinding = () => {
    setProviderId(undefined)
    setModelId(undefined)
  }

  return {
    isEditing,
    name,
    setName,
    description,
    setDescription,
    systemPrompt,
    setSystemPrompt,
    providerId,
    modelId,
    compressThreshold,
    setCompressThreshold,
    compressKeepTurns,
    setCompressKeepTurns,
    avatarPath,
    setAvatarPath,
    saving,
    providerPickerOpen,
    setProviderPickerOpen,
    pickerProviders,
    showDeleteConfirm,
    setShowDeleteConfirm,
    showResetBuiltin,
    handleSave,
    clearModelBinding,
    setProviderId,
    setModelId,
    assistantKind,
    handleKindChange,
    commitCompressThreshold,
    commitCompressKeepTurns,
    emojiConfig,
    emojiEnabled,
    selectedEmojiGroupIds,
    globalEmojiEnabled: emojiConfig.enabled === true,
    setEmojiEnabled: (value: boolean) => {
      setEmojiEnabled(value)
      patchAssistantField(buildEmojiPersistFields(selectedEmojiGroupIds, value))
    },
    toggleEmojiGroup: (groupId: string) => {
      setSelectedEmojiGroupIds((prev) => {
        const next = prev.includes(groupId)
          ? prev.filter((id) => id !== groupId)
          : [...prev, groupId]
        patchAssistantField(buildEmojiPersistFields(next, emojiEnabled))
        return next
      })
    },
    handleEmojiConfigChange: (next: EmojiToolConfig) => {
      const normalized = normalizeEmojiToolConfig(next)
      setEmojiConfig(normalized)
      const validIds = new Set(normalized.groups.map((group) => group.id))
      setSelectedEmojiGroupIds((prev) => {
        const pruned = prev.filter((id) => validIds.has(id))
        if (pruned.length !== prev.length) {
          patchAssistantField(buildEmojiPersistFields(pruned, emojiEnabled))
        }
        return pruned
      })
      void persistDesktopEmojiToolConfig(normalized)
    }
  }
}
