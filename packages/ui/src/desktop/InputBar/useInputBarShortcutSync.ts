import { useEffect } from 'react'
import {
  CREATE_SKILL_SLASH_COMMAND,
  getShortcutCommand,
  type PromptShortcut
} from '@baishou/shared'
import {
  SKILL_CHIP_ATTR,
  SKILL_COMMAND_ATTR,
  SKILL_CONTENT_ATTR,
  type FileRefChip,
  type SkillRefChip
} from './skill-composer.util'
import { syncEditorState } from './input-bar-composer-sync.util'

export function useInputBarShortcutSync(params: {
  localizedShortcuts?: PromptShortcut[]
  editorRef: React.RefObject<HTMLDivElement | null>
  setText: (value: string) => void
  setSkillRefs: React.Dispatch<React.SetStateAction<SkillRefChip[]>>
  setFileRefs: (value: FileRefChip[]) => void
  setSendTextCache: (value: string) => void
  htmlSnapshotRef: React.MutableRefObject<string>
}): void {
  const {
    localizedShortcuts,
    editorRef,
    setText,
    setSkillRefs,
    setFileRefs,
    setSendTextCache,
    htmlSnapshotRef
  } = params

  useEffect(() => {
    if (!localizedShortcuts?.length) return
    const contentByCommand = new Map<string, string>()
    for (const item of localizedShortcuts) {
      const cmd = getShortcutCommand(item).trim().replace(/^\/+/, '').toLowerCase()
      if (cmd) contentByCommand.set(cmd, item.content ?? '')
    }
    const root = editorRef.current
    if (root) {
      let domChanged = false
      const chipElements = Array.from(root.querySelectorAll<HTMLElement>(`[${SKILL_CHIP_ATTR}]`))
      for (const chipEl of chipElements) {
        const cmd = (chipEl.getAttribute(SKILL_COMMAND_ATTR) || '')
          .trim()
          .replace(/^\/+/, '')
          .toLowerCase()
        if (!cmd || cmd === CREATE_SKILL_SLASH_COMMAND) continue
        const latestContent = contentByCommand.get(cmd)
        if (
          typeof latestContent === 'string' &&
          chipEl.getAttribute(SKILL_CONTENT_ATTR) !== latestContent
        ) {
          chipEl.setAttribute(SKILL_CONTENT_ATTR, latestContent)
          domChanged = true
        }
      }
      if (domChanged) {
        syncEditorState(root, {
          setText,
          setSkillRefs,
          setFileRefs,
          setSendTextCache,
          htmlSnapshotRef
        })
        return
      }
    }
    setSkillRefs((prev) => {
      if (!prev.length) return prev
      let changed = false
      const next = prev.map((item) => {
        const cmd = item.command.trim().replace(/^\/+/, '').toLowerCase()
        if (!cmd || cmd === CREATE_SKILL_SLASH_COMMAND) return item
        const latestContent = contentByCommand.get(cmd)
        if (typeof latestContent === 'string' && latestContent !== item.content) {
          changed = true
          return { ...item, content: latestContent }
        }
        return item
      })
      return changed ? next : prev
    })
  }, [
    editorRef,
    htmlSnapshotRef,
    localizedShortcuts,
    setFileRefs,
    setSendTextCache,
    setSkillRefs,
    setText
  ])
}
