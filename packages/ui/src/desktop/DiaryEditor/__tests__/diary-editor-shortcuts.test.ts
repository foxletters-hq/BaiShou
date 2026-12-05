import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DIARY_EDITOR_SHORTCUTS,
  eventToShortcutChord,
  findShortcutConflicts,
  formatShortcutChordKeys,
  formatShortcutChordText,
  matchesShortcutChord,
  normalizeDiaryEditorShortcuts,
  normalizeShortcutChord
} from '../diary-editor-shortcuts'

describe('diary-editor-shortcuts', () => {
  it('normalizes valid chords and rejects bare typing keys', () => {
    expect(normalizeShortcutChord('mod-shift-x')).toBe('Mod-Shift-x')
    expect(normalizeShortcutChord('Ctrl-Alt-K')).toBe('Ctrl-Alt-k')
    expect(normalizeShortcutChord('F5')).toBe('F5')
    expect(normalizeShortcutChord('a')).toBeNull()
    expect(normalizeShortcutChord('Enter')).toBeNull()
  })

  it('converts KeyboardEvent to normalized chords across Win/Linux and macOS', () => {
    expect(
      eventToShortcutChord(
        {
          key: 's',
          code: 'KeyS',
          ctrlKey: true,
          metaKey: false,
          altKey: false,
          shiftKey: false
        },
        false
      )
    ).toBe('Mod-s')

    expect(
      eventToShortcutChord(
        {
          key: 'X',
          code: 'KeyX',
          ctrlKey: false,
          metaKey: true,
          altKey: false,
          shiftKey: true
        },
        true
      )
    ).toBe('Mod-Shift-x')

    expect(
      eventToShortcutChord(
        {
          key: 'Control',
          code: 'ControlLeft',
          ctrlKey: true,
          metaKey: false,
          altKey: false,
          shiftKey: false
        },
        false
      )
    ).toBeNull()
  })

  it('matches shortcut chords and formats display pills', () => {
    expect(
      matchesShortcutChord(
        {
          key: 's',
          code: 'KeyS',
          ctrlKey: true,
          metaKey: true,
          altKey: false,
          shiftKey: false
        },
        'Mod-s',
        false
      )
    ).toBe(true)

    expect(formatShortcutChordKeys('Mod-Shift-t', false, 'insertTable')).toEqual([
      'Ctrl',
      'Shift',
      'T'
    ])
    expect(formatShortcutChordKeys('Mod-y', true, 'redo')).toEqual(['⌘', 'Shift', 'Z'])
    expect(formatShortcutChordText('Mod-q', false, 'inlineCode')).toBe('Ctrl+Q')
  })

  it('detects conflicting shortcut assignments', () => {
    const clean = normalizeDiaryEditorShortcuts(DEFAULT_DIARY_EDITOR_SHORTCUTS)
    expect(findShortcutConflicts(clean)).toEqual({})

    const withDup = normalizeDiaryEditorShortcuts({
      ...DEFAULT_DIARY_EDITOR_SHORTCUTS,
      italic: 'Mod-b'
    })
    const conflicts = findShortcutConflicts(withDup)
    expect(conflicts.bold).toEqual(['italic'])
    expect(conflicts.italic).toEqual(['bold'])
  })
})
