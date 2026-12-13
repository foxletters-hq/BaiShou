import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES,
  exceedsMobileExternalTextReadLimit,
  formatOversizedFileError,
  isOversizedReadFailure,
  normalizeExternalFileByteSize
} from '../mobile-file-read-limits'

describe('mobile-file-read-limits', () => {
  it('uses 64MB text read cap aligned with Kotlin MobileExternalReadLimits.kt', () => {
    expect(MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES).toBe(64 * 1024 * 1024)

    const here = dirname(fileURLToPath(import.meta.url))
    const ktPath = join(
      here,
      '../../../modules/expo-baishou-server/android/src/main/java/expo/modules/baishouserver/MobileExternalReadLimits.kt'
    )
    const ktSource = readFileSync(ktPath, 'utf8')
    expect(ktSource).toContain('const val MAX_UTF8_READ_BYTES: Long = 64L * 1024L * 1024L')
  })

  it('formats EFBIG error with size details', () => {
    const err = formatOversizedFileError('/tmp/huge.json', 118_000_000)
    expect(err.code).toBe('EFBIG')
    expect(err.message).toContain('118000000')
    expect(err.message).toContain('/tmp/huge.json')
  })

  it('normalizes numeric and string byte sizes', () => {
    expect(normalizeExternalFileByteSize(1024)).toBe(1024)
    expect(normalizeExternalFileByteSize('118000000')).toBe(118000000)
    expect(normalizeExternalFileByteSize(undefined)).toBeUndefined()
  })

  it('detects oversized limits, EFBIG, and OutOfMemoryError read failures', () => {
    expect(exceedsMobileExternalTextReadLimit(MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES)).toBe(false)
    expect(exceedsMobileExternalTextReadLimit(MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES + 1)).toBe(true)
    expect(exceedsMobileExternalTextReadLimit(undefined)).toBe(false)
    expect(
      isOversizedReadFailure(
        new Error('Failed to allocate a 268501000 byte allocation with 100663296 free bytes')
      )
    ).toBe(true)
    expect(
      isOversizedReadFailure(
        Object.assign(
          new Error('OutOfMemoryError: file too large to read into memory (externalReadString)'),
          { code: 'EFBIG' }
        )
      )
    ).toBe(true)
    expect(isOversizedReadFailure(formatOversizedFileError('/tmp/huge.json', 118000000))).toBe(true)
    expect(
      isOversizedReadFailure(
        new Error(
          'File too large to read into memory (118000000 bytes, limit 67108864): /tmp/huge.json'
        )
      )
    ).toBe(true)
  })
})
