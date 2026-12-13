export const DIARY_EDITOR_SHORTCUTS_STORAGE_KEY = 'baishou_diary_editor_shortcuts_v1'
export const DIARY_EDITOR_SHORTCUTS_UPDATED_EVENT = 'baishou:diary-editor-shortcuts-updated'

export const DIARY_SHORTCUT_IDS = [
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

export type StoreDiaryShortcutActionId = (typeof DIARY_SHORTCUT_IDS)[number]

export type StoreDiaryEditorShortcutsMap = Record<StoreDiaryShortcutActionId, string>

export const DEFAULT_STORE_DIARY_EDITOR_SHORTCUTS: Readonly<StoreDiaryEditorShortcutsMap> = {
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

export function normalizeStoreShortcutChord(raw: unknown): string | null {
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

export function normalizeStoreDiaryEditorShortcuts(raw: unknown): StoreDiaryEditorShortcutsMap {
  const result: StoreDiaryEditorShortcutsMap = { ...DEFAULT_STORE_DIARY_EDITOR_SHORTCUTS }
  if (!raw || typeof raw !== 'object') return result
  const source = raw as Record<string, unknown>
  for (const id of DIARY_SHORTCUT_IDS) {
    const normalized = normalizeStoreShortcutChord(source[id])
    if (normalized) result[id] = normalized
  }
  return result
}

export function syncDiaryEditorShortcutsBridge(
  shortcuts: StoreDiaryEditorShortcutsMap,
  persistToMain = true
): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage?.setItem(DIARY_EDITOR_SHORTCUTS_STORAGE_KEY, JSON.stringify(shortcuts))
    window.dispatchEvent?.(
      new CustomEvent(DIARY_EDITOR_SHORTCUTS_UPDATED_EVENT, { detail: shortcuts })
    )
  } catch {
    /* ignore storage / event errors in non-DOM test envs */
  }
  if (!persistToMain) return
  const api = (window as any).api
  if (api?.settings?.getFeatures && api?.settings?.setFeatures) {
    void api.settings
      .getFeatures()
      .then((features: Record<string, unknown> | null) =>
        api.settings.setFeatures({
          ...(features || {}),
          diaryEditorShortcuts: shortcuts
        })
      )
      .catch((e: unknown) =>
        console.warn('Failed to persist diaryEditorShortcuts to main settings', e)
      )
  }
}
