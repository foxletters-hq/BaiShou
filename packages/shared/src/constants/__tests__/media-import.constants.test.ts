import { describe, expect, it } from 'vitest'
import { isAttachmentPoolFolderName } from '../attachment-pool.constants'
import { AVATAR_IMPORT_MAX_BYTES, shouldCompressAvatarFileSize } from '../avatar-import.constants'

describe('isAttachmentPoolFolderName', () => {
  it('should treat emojis as a shared pool instead of a session folder', () => {
    expect(isAttachmentPoolFolderName('emojis')).toBe(true)
    expect(isAttachmentPoolFolderName('avatars')).toBe(true)
    expect(isAttachmentPoolFolderName('backgrounds')).toBe(true)
    expect(isAttachmentPoolFolderName('sess-123')).toBe(false)
  })
})

describe('avatar-import.constants', () => {
  it('compresses only above 3 MiB', () => {
    expect(AVATAR_IMPORT_MAX_BYTES).toBe(3 * 1024 * 1024)
    expect(shouldCompressAvatarFileSize(AVATAR_IMPORT_MAX_BYTES)).toBe(false)
    expect(shouldCompressAvatarFileSize(AVATAR_IMPORT_MAX_BYTES + 1)).toBe(true)
  })
})
