import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform, Share } from 'react-native'
import * as Sharing from 'expo-sharing'
import type { Router } from 'expo-router'
import type { DiaryCmPastedImageItem, useDialog } from '@baishou/ui/native'
import type { TFunction } from 'i18next'
import {
  getDiaryInsertMarkdown,
  pickDiaryImagesFromLibrary,
  uploadDiaryAttachments,
  uploadPastedDiaryImages
} from '../../services/mobile-diary-attachment.service'
import { resolveDiaryAttachmentUrlForWebView } from '../../services/diary-cm-attachment-url.service'
import { extractDiaryAttachmentRefs } from '../../utils/diary-attachment-prefetch.util'
import {
  clearDiaryAttachmentAbsPathCache,
  isDiaryAttachmentSrc
} from '../../utils/mobile-diary-attachment-resolver'
import type { AttachmentImagePurpose } from '../../utils/mobile-attachment-image-cache'
import type { useBaishou } from '../../providers/BaishouProvider'

export {
  createMobileDiarySaveExecutor,
  useDiaryEditorSaveAction,
  type MobileDiarySaveActionOptions,
  type MobileDiarySaveLockState,
  type MobileSavedDiaryEntity
} from './useDiaryEditorSaveAction'

type BaishouServices = NonNullable<ReturnType<typeof useBaishou>['services']>

const ATTACHMENT_PREFETCH_DEBOUNCE_MS = 320

export async function shareMobileImageUri(uri: string): Promise<void> {
  if (uri.startsWith('file://') && (await Sharing.isAvailableAsync())) {
    await Sharing.shareAsync(uri)
    return
  }
  await Share.share(Platform.OS === 'ios' ? { url: uri } : { message: uri, url: uri })
}

export function useDiaryEditorAttachments(options: {
  services: BaishouServices | null | undefined
  selectedDate: Date
  content: string
  attachmentRefreshRevision?: number
  loadImageUri: (absPath: string, purpose?: AttachmentImagePurpose) => Promise<string | null>
  setIsDirty: (v: boolean) => void
}) {
  const { services, selectedDate, content, attachmentRefreshRevision, loadImageUri, setIsDirty } =
    options
  const [pickingImages, setPickingImages] = useState(false)
  const initialPrefetchDoneRef = useRef(false)
  const lastPrefetchedRefsKeyRef = useRef('')

  useEffect(() => {
    initialPrefetchDoneRef.current = false
    lastPrefetchedRefsKeyRef.current = ''
    clearDiaryAttachmentAbsPathCache()
  }, [selectedDate, attachmentRefreshRevision])

  const resolveAttachmentUrl = useCallback(
    async (src: string): Promise<string | null> => {
      if (!isDiaryAttachmentSrc(src)) return src
      if (!services?.pathService || !services?.fileSystem) return null
      return resolveDiaryAttachmentUrlForWebView(
        services.pathService,
        services.fileSystem,
        selectedDate,
        src,
        (absPath) => loadImageUri(absPath, 'editor')
      )
    },
    [loadImageUri, selectedDate, services?.pathService, services?.fileSystem]
  )

  useEffect(() => {
    if (!content || !services?.pathService || !services?.fileSystem) return
    if (!/attachment\//i.test(content)) {
      initialPrefetchDoneRef.current = true
      lastPrefetchedRefsKeyRef.current = ''
      return
    }

    let cancelled = false
    const runPrefetch = () => {
      initialPrefetchDoneRef.current = true
      const refs = extractDiaryAttachmentRefs(content)
      const refsKey = refs.join('\n')
      if (!refs.length || refsKey === lastPrefetchedRefsKeyRef.current) return
      lastPrefetchedRefsKeyRef.current = refsKey
      void Promise.all(
        refs.map(async (src) => {
          if (cancelled) return
          await resolveAttachmentUrl(src)
        })
      )
    }

    if (!initialPrefetchDoneRef.current) {
      runPrefetch()
      return () => {
        cancelled = true
      }
    }

    const timer = setTimeout(runPrefetch, ATTACHMENT_PREFETCH_DEBOUNCE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [
    attachmentRefreshRevision,
    content,
    resolveAttachmentUrl,
    services?.fileSystem,
    services?.pathService
  ])

  const handlePickImages = useCallback(async (): Promise<string[]> => {
    if (!services?.pathService) return []
    setPickingImages(true)
    try {
      const assets = await pickDiaryImagesFromLibrary()
      if (!assets?.length) return []

      const results = await uploadDiaryAttachments(
        services.pathService,
        services.fileSystem,
        selectedDate,
        assets,
        { settingsManager: services.settingsManager }
      )
      const markdowns = results
        .filter((r) => r.success && r.fileName)
        .map((r) => getDiaryInsertMarkdown(r.fileName!))

      if (markdowns.length) setIsDirty(true)
      return markdowns
    } catch (e) {
      console.error('Failed to upload diary images:', e)
      return []
    } finally {
      setPickingImages(false)
    }
  }, [
    services?.pathService,
    services?.fileSystem,
    services?.settingsManager,
    selectedDate,
    setIsDirty
  ])

  const handleShareImage = useCallback(shareMobileImageUri, [])

  return {
    pickingImages,
    resolveAttachmentUrl,
    handlePickImages,
    handleShareImage,
    handlePasteImages: useCallback(
      async (images: DiaryCmPastedImageItem[]): Promise<string[]> => {
        if (!services?.pathService || !images.length) return []
        setPickingImages(true)
        try {
          const results = await uploadPastedDiaryImages(
            services.pathService,
            services.fileSystem,
            selectedDate,
            images,
            { settingsManager: services.settingsManager }
          )
          const markdowns = results
            .filter((r) => r.success && r.fileName)
            .map((r) => getDiaryInsertMarkdown(r.fileName!))
          if (markdowns.length) setIsDirty(true)
          return markdowns
        } catch (e) {
          console.error('Failed to paste diary images:', e)
          return []
        } finally {
          setPickingImages(false)
        }
      },
      [
        services?.pathService,
        services?.fileSystem,
        services?.settingsManager,
        selectedDate,
        setIsDirty
      ]
    )
  }
}

export async function promptMobileDiaryLeaveDecision(
  dialog: Pick<ReturnType<typeof useDialog>, 'choose' | 'confirm'>,
  t: TFunction
): Promise<'save-and-leave' | 'discard-and-leave' | 'stay'> {
  if (typeof dialog.choose === 'function') {
    const choice = await dialog.choose(
      t('common.confirm_leave', '确认离开'),
      [
        {
          value: 'save',
          label: t('diary.save_and_leave', '保存并离开')
        },
        {
          value: 'discard',
          label: t('diary.discard_and_leave', '放弃修改'),
          destructive: true
        }
      ],
      t('diary.editor_leave_choose_message', '当前日记有尚未保存的更改，离开前要如何处理？')
    )
    if (!choice) return 'stay'
    return choice === 'save' ? 'save-and-leave' : 'discard-and-leave'
  }

  const confirmed = await dialog.confirm(t('diary.exit_confirmation_hint'), {
    confirmText: t('diary.exit_without_saving_confirm'),
    destructive: true
  })
  return confirmed ? 'discard-and-leave' : 'stay'
}

export function useDiaryEditorExitGuard(options: {
  navigation: {
    addListener: (
      type: 'beforeRemove',
      callback: (e: { preventDefault: () => void }) => void
    ) => () => void
  }
  dialog: ReturnType<typeof useDialog>
  router: Router
  t: TFunction
  isDirty: boolean
  isDirtyRef: React.MutableRefObject<boolean>
  setIsDirty: (v: boolean) => void
  dismissEditorKeyboard: () => void
  onSaveAndLeave: () => Promise<void>
}) {
  const {
    navigation,
    dialog,
    router,
    t,
    isDirty,
    isDirtyRef,
    setIsDirty,
    dismissEditorKeyboard,
    onSaveAndLeave
  } = options
  const onSaveAndLeaveRef = useRef(onSaveAndLeave)
  onSaveAndLeaveRef.current = onSaveAndLeave
  const promptPendingRef = useRef(false)

  const runLeavePrompt = useCallback(async () => {
    if (promptPendingRef.current) return
    promptPendingRef.current = true
    try {
      const decision = await promptMobileDiaryLeaveDecision(dialog, t)
      if (decision === 'save-and-leave') {
        await onSaveAndLeaveRef.current()
        return
      }
      if (decision === 'discard-and-leave') {
        setIsDirty(false)
        isDirtyRef.current = false
        dismissEditorKeyboard()
        router.back()
      }
    } finally {
      promptPendingRef.current = false
    }
  }, [dialog, dismissEditorKeyboard, isDirtyRef, router, setIsDirty, t])

  const handleBack = useCallback(async () => {
    if (isDirty || isDirtyRef.current) {
      await runLeavePrompt()
    } else {
      dismissEditorKeyboard()
      router.back()
    }
  }, [dismissEditorKeyboard, isDirty, isDirtyRef, router, runLeavePrompt])

  useEffect(() => {
    const unsub = navigation.addListener('beforeRemove', (e) => {
      dismissEditorKeyboard()
      if (!isDirtyRef.current) return

      e.preventDefault()
      void runLeavePrompt()
    })
    return unsub
  }, [navigation, dismissEditorKeyboard, isDirtyRef, runLeavePrompt])

  return { handleBack }
}
