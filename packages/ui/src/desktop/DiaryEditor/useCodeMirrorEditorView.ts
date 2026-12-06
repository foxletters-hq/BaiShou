import { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { countDiaryNetWords } from '@baishou/shared'
import { Compartment, type Text } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import {
  createDiaryCodeMirror,
  editorContextMenuExtension,
  forceImageRefresh,
  type DiaryCmPlatform
} from '../../shared/diary-codemirror'
import { replaceEditorDocumentContent } from '../../shared/diary-codemirror/editorContentSync'
import { resolveDesktopDiaryAttachmentUrl } from '../../shared/diary-codemirror/utils/diary-attachment-url.util'
import {
  buildDiaryShortcutKeymapExtension,
  useDiaryEditorShortcuts
} from './diary-editor-shortcuts'
import type { CodeMirrorEditorProps, TextContextMenuState } from './codeMirrorEditor.types'

function scheduleEditorMount(callback: () => void): () => void {
  if (typeof requestIdleCallback !== 'undefined') {
    const idleId = requestIdleCallback(callback, { timeout: 120 })
    return () => cancelIdleCallback(idleId)
  }

  const rafId = requestAnimationFrame(() => {
    requestAnimationFrame(callback)
  })
  return () => cancelAnimationFrame(rafId)
}

export function useCodeMirrorEditorView(
  props: Pick<
    CodeMirrorEditorProps,
    | 'content'
    | 'placeholder'
    | 'basePath'
    | 'imageRefreshRevision'
    | 'onChange'
    | 'onSelectionCountChange'
    | 'onActiveLineChange'
  >,
  setPreviewSrc: (src: string | null) => void,
  setTextContextMenu: (menu: TextContextMenuState | null) => void
) {
  const containerRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(props.onChange)
  const onSelectionCountChangeRef = useRef(props.onSelectionCountChange)
  const onActiveLineChangeRef = useRef(props.onActiveLineChange)
  const lastSelectedCountRef = useRef(0)
  const lastActiveLineRef = useRef(1)
  const basePathRef = useRef(props.basePath)
  basePathRef.current = props.basePath
  const lastImageRefreshRevisionRef = useRef(props.imageRefreshRevision)
  const contentRef = useRef(props.content)
  /** 记录最近一次由编辑器发出或同步到编辑器的全文及对应不可变 Text，避免用户按键受控回流二次 doc.toString() */
  const lastEmittedContentRef = useRef<string | null>(null)
  const lastEmittedDocRef = useRef<Text | null>(null)
  /** 程序化写入正文时不向上层回传 change，避免误判为「用户已修改」 */
  const suppressChangeEchoRef = useRef(false)
  const shortcuts = useDiaryEditorShortcuts()
  const shortcutsRef = useRef(shortcuts)
  const shortcutsCompartmentRef = useRef(new Compartment())
  const { t } = useTranslation()
  const translateRef = useRef(t)

  useEffect(() => {
    shortcutsRef.current = shortcuts
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: shortcutsCompartmentRef.current.reconfigure(
        buildDiaryShortcutKeymapExtension(shortcuts)
      )
    })
  }, [shortcuts])

  useEffect(() => {
    onChangeRef.current = props.onChange
  }, [props.onChange])

  useEffect(() => {
    onSelectionCountChangeRef.current = props.onSelectionCountChange
  }, [props.onSelectionCountChange])

  useEffect(() => {
    onActiveLineChangeRef.current = props.onActiveLineChange
  }, [props.onActiveLineChange])

  useEffect(() => {
    translateRef.current = t
  }, [t])

  useEffect(() => {
    basePathRef.current = props.basePath
  }, [props.basePath])

  useEffect(() => {
    contentRef.current = props.content
  }, [props.content])

  const resolveUrl = useCallback((fileName: string): string => {
    return resolveDesktopDiaryAttachmentUrl(fileName, basePathRef.current)
  }, [])

  useEffect(() => {
    basePathRef.current = props.basePath
    const view = viewRef.current
    if (!view || !props.basePath) return
    view.dispatch({ effects: forceImageRefresh.of(null) })
  }, [props.basePath])

  useEffect(() => {
    if (props.imageRefreshRevision === lastImageRefreshRevisionRef.current) return
    lastImageRefreshRevisionRef.current = props.imageRefreshRevision
    const view = viewRef.current
    if (!view) return
    view.dispatch({ effects: forceImageRefresh.of(null) })
  }, [props.imageRefreshRevision])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    let cancelled = false
    let view: EditorView | null = null

    const cancelScheduledMount = scheduleEditorMount(() => {
      if (cancelled || !containerRef.current) return

      const platform: DiaryCmPlatform = {
        resolveAttachmentUrl: resolveUrl,
        interactionMode: 'mouse',
        tagLineMode: true,
        onExternalImagePreview: (src) => setPreviewSrc(src),
        onOpenExternalLink: (url) => {
          const shell = (
            window as Window & { api?: { shell?: { openExternal?: (target: string) => void } } }
          ).api?.shell
          void shell?.openExternal?.(url)
        },
        translate: (key, defaultValue) =>
          translateRef.current(key, { defaultValue: defaultValue || key })
      }

      view = createDiaryCodeMirror(containerRef.current, {
        content: contentRef.current,
        placeholder: props.placeholder,
        platform,
        onChange: (content) => {
          if (suppressChangeEchoRef.current) return
          lastEmittedContentRef.current = content
          if (viewRef.current) {
            lastEmittedDocRef.current = viewRef.current.state.doc
          }
          onChangeRef.current(content)
        },
        extraExtensions: [
          shortcutsCompartmentRef.current.of(
            buildDiaryShortcutKeymapExtension(shortcutsRef.current)
          ),
          editorContextMenuExtension({
            onOpen: (payload) => setTextContextMenu(payload)
          }),
          EditorView.updateListener.of((update) => {
            if (!update.selectionSet && !update.docChanged) return
            let selectedCount = 0
            for (const range of update.state.selection.ranges) {
              if (!range.empty) {
                selectedCount += countDiaryNetWords(update.state.sliceDoc(range.from, range.to))
              }
            }
            if (selectedCount !== lastSelectedCountRef.current) {
              lastSelectedCountRef.current = selectedCount
              onSelectionCountChangeRef.current?.(selectedCount)
            }
            const activeLine = update.state.doc.lineAt(update.state.selection.main.head).number
            if (activeLine !== lastActiveLineRef.current) {
              lastActiveLineRef.current = activeLine
              onActiveLineChangeRef.current?.(activeLine)
            }
          })
        ]
      })

      viewRef.current = view
      lastEmittedDocRef.current = view.state.doc
      if (typeof window !== 'undefined') {
        window.__diaryTableDesktopDebug = true
      }

      const latestContent = contentRef.current
      if (latestContent !== view.state.doc.toString()) {
        suppressChangeEchoRef.current = true
        try {
          replaceEditorDocumentContent(view, latestContent)
        } finally {
          suppressChangeEchoRef.current = false
        }
      }
      lastEmittedContentRef.current = latestContent
      lastEmittedDocRef.current = view.state.doc

      const initialLine = view.state.doc.lineAt(view.state.selection.main.head).number
      lastActiveLineRef.current = initialLine
      onActiveLineChangeRef.current?.(initialLine)

      requestAnimationFrame(() => {
        if (cancelled || viewRef.current !== view) return
        view.focus()
      })
    })

    return () => {
      cancelled = true
      cancelScheduledMount()
      view?.destroy()
      viewRef.current = null
      lastEmittedDocRef.current = null
    }
    // 编辑器只在挂载时创建一次，placeholder / resolveUrl 等经 ref 读取
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (
      props.content === lastEmittedContentRef.current &&
      view.state.doc === lastEmittedDocRef.current
    ) {
      return
    }
    if (props.content !== view.state.doc.toString()) {
      suppressChangeEchoRef.current = true
      try {
        replaceEditorDocumentContent(view, props.content)
      } finally {
        suppressChangeEchoRef.current = false
      }
    }
    lastEmittedContentRef.current = props.content
    lastEmittedDocRef.current = view.state.doc
  }, [props.content])

  return { containerRef, viewRef, basePathRef }
}
