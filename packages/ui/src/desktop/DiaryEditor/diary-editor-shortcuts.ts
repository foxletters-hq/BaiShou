import { useEffect, useState } from 'react'
import { Prec, type Extension } from '@codemirror/state'
import { keymap, type KeyBinding } from '@codemirror/view'
import { undo, redo } from '@codemirror/commands'
import { openSearchPanel } from '@codemirror/search'
import {
  insertFencedCodeBlock,
  insertMarkdownLink,
  insertTimestampHeading,
  toggleMarkdownMark
} from '../../shared/diary-codemirror/extensions/keymap'
import { insertEmptyMarkdownTable } from '../../shared/diary-codemirror/table/desktop/markdownTablesCkant'

export const DIARY_EDITOR_SHORTCUTS_STORAGE_KEY = 'baishou_diary_editor_shortcuts_v1'
export const DIARY_EDITOR_SHORTCUTS_UPDATED_EVENT = 'baishou:diary-editor-shortcuts-updated'
export const INSERT_TIMESTAMP_SHORTCUT_CHORD = 'Mod-Alt-t'

export const DIARY_SHORTCUT_ACTION_IDS = [
  'save',
  'undo',
  'redo',
  'search',
  'bold',
  'italic',
  'strikethrough',
  'inlineCode',
  'codeBlock',
  'insertLink',
  'insertTable'
] as const

export type DiaryEditorShortcutActionId = (typeof DIARY_SHORTCUT_ACTION_IDS)[number]

export type DiaryEditorShortcutsMap = Record<DiaryEditorShortcutActionId, string>

export const DEFAULT_DIARY_EDITOR_SHORTCUTS: Readonly<DiaryEditorShortcutsMap> = {
  save: 'Mod-s',
  undo: 'Mod-z',
  redo: 'Mod-y',
  search: 'Mod-f',
  bold: 'Mod-b',
  italic: 'Mod-i',
  strikethrough: 'Mod-Shift-x',
  inlineCode: 'Mod-q',
  codeBlock: 'Mod-w',
  insertLink: 'Mod-k',
  insertTable: 'Mod-Shift-t'
}

const MODIFIER_ORDER = ['Mod', 'Ctrl', 'Alt', 'Shift'] as const

const SPECIAL_KEY_ALIASES: Record<string, string> = {
  ' ': 'Space',
  spacebar: 'Space',
  space: 'Space',
  enter: 'Enter',
  return: 'Enter',
  backspace: 'Backspace',
  delete: 'Delete',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight'
}

export function isMacPlatform(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform)
}

export function normalizeShortcutChord(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const parts = trimmed.split('-').filter(Boolean)
  if (parts.length === 0) return null

  const mods = new Set<string>()
  let keyToken = ''

  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i]!
    const lower = p.toLowerCase()
    if (i < parts.length - 1) {
      if (lower === 'mod' || lower === 'cmd' || lower === 'meta') {
        mods.add('Mod')
        continue
      }
      if (lower === 'ctrl' || lower === 'control') {
        mods.add('Ctrl')
        continue
      }
      if (lower === 'alt' || lower === 'option') {
        mods.add('Alt')
        continue
      }
      if (lower === 'shift') {
        mods.add('Shift')
        continue
      }
    }
    keyToken = p
  }

  if (!keyToken) return null
  const fnMatch = /^f([1-9]|1[0-2])$/i.exec(keyToken)
  let normalizedKey = ''
  if (fnMatch) {
    normalizedKey = `F${fnMatch[1]}`
  } else if (SPECIAL_KEY_ALIASES[keyToken.toLowerCase()]) {
    normalizedKey = SPECIAL_KEY_ALIASES[keyToken.toLowerCase()]!
  } else if (keyToken.length === 1) {
    normalizedKey = keyToken.toLowerCase()
  } else {
    return null
  }

  const orderedMods = MODIFIER_ORDER.filter((m) => mods.has(m))
  const isFunctionKey = /^F([1-9]|1[0-2])$/.test(normalizedKey)
  const hasPrimaryModifier = mods.has('Mod') || mods.has('Ctrl') || mods.has('Alt')
  if (!hasPrimaryModifier && !isFunctionKey) return null

  return [...orderedMods, normalizedKey].join('-')
}

export function normalizeDiaryEditorShortcuts(raw: unknown): DiaryEditorShortcutsMap {
  const result: DiaryEditorShortcutsMap = { ...DEFAULT_DIARY_EDITOR_SHORTCUTS }
  if (!raw || typeof raw !== 'object') return result
  const source = raw as Record<string, unknown>
  for (const id of DIARY_SHORTCUT_ACTION_IDS) {
    const normalized = normalizeShortcutChord(source[id])
    if (normalized) {
      result[id] = normalized
    }
  }
  return result
}

export function eventToShortcutChord(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
  isMac = isMacPlatform()
): string | null {
  const rawKey = event.key
  if (!rawKey || ['Control', 'Meta', 'Alt', 'Shift', 'CapsLock', 'OS'].includes(rawKey)) {
    return null
  }

  const mods: string[] = []
  if (isMac) {
    if (event.metaKey) mods.push('Mod')
    if (event.ctrlKey) mods.push('Ctrl')
  } else if (event.ctrlKey || event.metaKey) {
    mods.push('Mod')
  }
  if (event.altKey) mods.push('Alt')
  if (event.shiftKey) mods.push('Shift')

  let mainKey = ''
  const codeLetter = /^Key([A-Z])$/.exec(event.code || '')
  const codeDigit = /^Digit([0-9])$/.exec(event.code || '')
  const fnMatch = /^F([1-9]|1[0-2])$/i.exec(rawKey)

  if (codeLetter) {
    mainKey = codeLetter[1]!.toLowerCase()
  } else if (codeDigit) {
    mainKey = codeDigit[1]!
  } else if (fnMatch) {
    mainKey = `F${fnMatch[1]}`
  } else if (SPECIAL_KEY_ALIASES[rawKey.toLowerCase()]) {
    mainKey = SPECIAL_KEY_ALIASES[rawKey.toLowerCase()]!
  } else if (rawKey.length === 1) {
    mainKey = rawKey.toLowerCase()
  } else {
    return null
  }

  return normalizeShortcutChord([...mods, mainKey].join('-'))
}

export function matchesShortcutChord(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
  chord: string,
  isMac = isMacPlatform()
): boolean {
  const pressed = eventToShortcutChord(event, isMac)
  if (!pressed) return false
  const target = normalizeShortcutChord(chord)
  return Boolean(target && pressed === target)
}

export function formatShortcutChordKeys(
  chord: string,
  isMac = isMacPlatform(),
  actionId?: DiaryEditorShortcutActionId
): string[] {
  const normalized = normalizeShortcutChord(chord) || chord
  if (isMac && actionId === 'redo' && normalized === DEFAULT_DIARY_EDITOR_SHORTCUTS.redo) {
    return ['⌘', 'Shift', 'Z']
  }
  const parts = normalized.split('-').filter(Boolean)
  return parts.map((part) => {
    if (part === 'Mod') return isMac ? '⌘' : 'Ctrl'
    if (part === 'Ctrl') return isMac ? '⌃' : 'Ctrl'
    if (part === 'Alt') return isMac ? '⌥' : 'Alt'
    if (part === 'Shift') return 'Shift'
    if (part.length === 1) return part.toUpperCase()
    return part
  })
}

export function formatShortcutChordText(
  chord: string,
  isMac = isMacPlatform(),
  actionId?: DiaryEditorShortcutActionId
): string {
  return formatShortcutChordKeys(chord, isMac, actionId).join('+')
}

export function findShortcutConflicts(
  shortcuts: DiaryEditorShortcutsMap
): Partial<Record<DiaryEditorShortcutActionId, DiaryEditorShortcutActionId[]>> {
  const byChord = new Map<string, DiaryEditorShortcutActionId[]>()
  for (const id of DIARY_SHORTCUT_ACTION_IDS) {
    const chord = normalizeShortcutChord(shortcuts[id]) || DEFAULT_DIARY_EDITOR_SHORTCUTS[id]
    const list = byChord.get(chord) || []
    list.push(id)
    byChord.set(chord, list)
  }

  const conflicts: Partial<Record<DiaryEditorShortcutActionId, DiaryEditorShortcutActionId[]>> = {}
  for (const ids of byChord.values()) {
    if (ids.length > 1) {
      for (const id of ids) {
        conflicts[id] = ids.filter((other) => other !== id)
      }
    }
  }
  return conflicts
}

export function readStoredDiaryEditorShortcuts(): DiaryEditorShortcutsMap {
  if (typeof window === 'undefined') return { ...DEFAULT_DIARY_EDITOR_SHORTCUTS }
  try {
    const raw = window.localStorage.getItem(DIARY_EDITOR_SHORTCUTS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_DIARY_EDITOR_SHORTCUTS }
    return normalizeDiaryEditorShortcuts(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_DIARY_EDITOR_SHORTCUTS }
  }
}

export function publishDiaryEditorShortcuts(raw: unknown): DiaryEditorShortcutsMap {
  const normalized = normalizeDiaryEditorShortcuts(raw)
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DIARY_EDITOR_SHORTCUTS_STORAGE_KEY, JSON.stringify(normalized))
      window.dispatchEvent(
        new CustomEvent<DiaryEditorShortcutsMap>(DIARY_EDITOR_SHORTCUTS_UPDATED_EVENT, {
          detail: normalized
        })
      )
    } catch {
      /* ignore storage errors */
    }
  }
  return normalized
}

export function useDiaryEditorShortcuts(): DiaryEditorShortcutsMap {
  const [shortcuts, setShortcuts] = useState<DiaryEditorShortcutsMap>(() =>
    readStoredDiaryEditorShortcuts()
  )

  useEffect(() => {
    const handleCustom = (event: Event) => {
      const detail = (event as CustomEvent<DiaryEditorShortcutsMap>).detail
      setShortcuts(
        detail ? normalizeDiaryEditorShortcuts(detail) : readStoredDiaryEditorShortcuts()
      )
    }
    const handleStorage = (event: StorageEvent) => {
      if (event.key === DIARY_EDITOR_SHORTCUTS_STORAGE_KEY) {
        setShortcuts(readStoredDiaryEditorShortcuts())
      }
    }
    window.addEventListener(DIARY_EDITOR_SHORTCUTS_UPDATED_EVENT, handleCustom)
    window.addEventListener('storage', handleStorage)
    return () => {
      window.removeEventListener(DIARY_EDITOR_SHORTCUTS_UPDATED_EVENT, handleCustom)
      window.removeEventListener('storage', handleStorage)
    }
  }, [])

  return shortcuts
}

const BUILTIN_DEFAULT_EDITOR_CHORDS = [
  'Mod-z',
  'Mod-y',
  'Mod-Shift-z',
  'Mod-f',
  'Mod-b',
  'Mod-i',
  'Mod-Shift-x',
  'Mod-q',
  'Mod-w',
  'Mod-k',
  'Mod-Shift-t'
]

export function buildDiaryShortcutKeymapExtension(shortcuts: DiaryEditorShortcutsMap): Extension {
  const normalized = normalizeDiaryEditorShortcuts(shortcuts)
  const activeChords = new Set<string>()
  const bindings: KeyBinding[] = []

  const addBinding = (chord: string, run: KeyBinding['run'], macChord?: string) => {
    activeChords.add(chord)
    if (macChord) {
      activeChords.add(macChord)
      bindings.push({ key: chord, mac: macChord, run, preventDefault: true })
    } else {
      bindings.push({ key: chord, run, preventDefault: true })
    }
  }

  addBinding(normalized.undo, undo)
  if (normalized.redo === DEFAULT_DIARY_EDITOR_SHORTCUTS.redo) {
    addBinding(normalized.redo, redo, 'Mod-Shift-z')
  } else {
    addBinding(normalized.redo, redo)
  }
  addBinding(normalized.search, openSearchPanel)
  addBinding(normalized.bold, (v) => toggleMarkdownMark(v, '**'))
  addBinding(normalized.italic, (v) => toggleMarkdownMark(v, '*'))
  addBinding(normalized.strikethrough, (v) => toggleMarkdownMark(v, '~~'))
  addBinding(normalized.inlineCode, (v) => toggleMarkdownMark(v, '`'))
  addBinding(normalized.codeBlock, (v) => insertFencedCodeBlock(v))
  addBinding(normalized.insertLink, (v) => insertMarkdownLink(v))
  addBinding(normalized.insertTable, insertEmptyMarkdownTable())

  if (!activeChords.has(INSERT_TIMESTAMP_SHORTCUT_CHORD)) {
    addBinding(INSERT_TIMESTAMP_SHORTCUT_CHORD, (v) => insertTimestampHeading(v))
  }

  for (const oldChord of BUILTIN_DEFAULT_EDITOR_CHORDS) {
    if (!activeChords.has(oldChord)) {
      bindings.push({ key: oldChord, run: () => true })
    }
  }

  return Prec.highest(keymap.of(bindings))
}
