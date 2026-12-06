import { describe, expect, it, vi } from 'vitest'
import {
  SYNC_VIRTUAL_PATH_MAX_LENGTH,
  assertSafeSyncRelPath,
  isValidSyncVirtualRelPath,
  UnsafeSyncRelPathError
} from '../sync-rel-path.util'
import {
  shouldIncludeIncrementalSyncFile,
  shouldScanIncrementalSyncDirectory
} from '../../utils/incremental-sync-scan.util'

describe('assertSafeSyncRelPath', () => {
  it('accepts normal vault-relative paths', () => {
    expect(assertSafeSyncRelPath('Personal/a.md')).toBe('Personal/a.md')
    expect(assertSafeSyncRelPath('工作\\笔记.md')).toBe('工作/笔记.md')
    expect(assertSafeSyncRelPath('/Personal/a.md')).toBe('Personal/a.md')
    expect(isValidSyncVirtualRelPath('Personal/Journals/2026-11-10.md')).toBe(true)
  })

  it('rejects .. and . segments', () => {
    expect(() => assertSafeSyncRelPath('../x.md')).toThrow(UnsafeSyncRelPathError)
    expect(() => assertSafeSyncRelPath('Personal/../x.md')).toThrow(UnsafeSyncRelPathError)
    expect(() => assertSafeSyncRelPath('Personal/./a.md')).toThrow(UnsafeSyncRelPathError)
    expect(() => assertSafeSyncRelPath('..')).toThrow(UnsafeSyncRelPathError)
  })

  it('rejects empty, absolute, trailing slash, and empty segments', () => {
    expect(() => assertSafeSyncRelPath('')).toThrow(UnsafeSyncRelPathError)
    expect(() => assertSafeSyncRelPath('   ')).toThrow(UnsafeSyncRelPathError)
    expect(() => assertSafeSyncRelPath('C:/vault/a.md')).toThrow(UnsafeSyncRelPathError)
    expect(() => assertSafeSyncRelPath('a//b.md')).toThrow(UnsafeSyncRelPathError)
    expect(() => assertSafeSyncRelPath('Personal/a/')).toThrow(UnsafeSyncRelPathError)
  })

  it('rejects control characters (including DEL \\x7f), leading/trailing whitespace, and overlong paths', () => {
    expect(() => assertSafeSyncRelPath('Personal/bad\x00file.md')).toThrow(UnsafeSyncRelPathError)
    expect(() => assertSafeSyncRelPath('Personal/bad\x7ffile.md')).toThrow(UnsafeSyncRelPathError)
    expect(() => assertSafeSyncRelPath('Personal/trailing.md ')).toThrow(UnsafeSyncRelPathError)
    expect(() => assertSafeSyncRelPath(' Personal/leading.md')).toThrow(UnsafeSyncRelPathError)
    expect(() => assertSafeSyncRelPath('Personal /segment-space.md')).toThrow(
      UnsafeSyncRelPathError
    )
    expect(() =>
      assertSafeSyncRelPath(`Personal/${'a'.repeat(SYNC_VIRTUAL_PATH_MAX_LENGTH)}.md`)
    ).toThrow(UnsafeSyncRelPathError)
  })

  it('safely skips and warns during local scan when filenames have leading/trailing spaces, control chars, or exceed 1024 chars', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(shouldIncludeIncrementalSyncFile('note.md ', 'Personal/Journals/note.md ')).toBe(false)
      expect(shouldIncludeIncrementalSyncFile('bad\x7f.md', 'Personal/Journals/bad\x7f.md')).toBe(
        false
      )
      expect(
        shouldIncludeIncrementalSyncFile(
          `${'x'.repeat(1030)}.md`,
          `Personal/Journals/${'x'.repeat(1030)}.md`
        )
      ).toBe(false)
      expect(shouldScanIncrementalSyncDirectory('Folder ', 'Personal/Folder ')).toBe(false)
      expect(warnSpy).toHaveBeenCalledTimes(4)
    } finally {
      warnSpy.mockRestore()
    }
  })
})
