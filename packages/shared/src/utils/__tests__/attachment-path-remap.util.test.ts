import { describe, expect, it } from 'vitest'
import {
  extractVaultAttachmentsRelativePath,
  remapAttachmentPathToStorageRoot
} from '../attachment-path-remap.util'

describe('attachment-path-remap.util', () => {
  it('extracts Vault/Attachments relative paths from Windows, Android, and local:// URIs', () => {
    expect(
      extractVaultAttachmentsRelativePath('D:\\SyncRoot\\Personal\\Attachments\\2026-04\\cat.png')
    ).toBe('Personal/Attachments/2026-04/cat.png')
    expect(
      extractVaultAttachmentsRelativePath(
        'file:///storage/emulated/0/Documents/BaiShou/WorkVault/Attachments/shot.webp'
      )
    ).toBe('WorkVault/Attachments/shot.webp')
    expect(
      extractVaultAttachmentsRelativePath('local:///C:/Data/Personal/Attachments/sub/pic.jpg')
    ).toBe('Personal/Attachments/sub/pic.jpg')
  })

  it('extracts Vault/Journals attachment relative paths across platforms', () => {
    expect(
      extractVaultAttachmentsRelativePath(
        'D:\\SyncRoot\\Personal\\Journals\\2026\\04\\attachment\\diary-img.png'
      )
    ).toBe('Personal/Journals/2026/04/attachment/diary-img.png')
    expect(
      extractVaultAttachmentsRelativePath(
        '/storage/emulated/0/BaiShou/Personal/Journals/2026/11/attachment/meal.jpg'
      )
    ).toBe('Personal/Journals/2026/11/attachment/meal.jpg')
  })

  it('remaps Windows and Android paths to current storageRoot without duplicating vault segment', () => {
    const androidRoot = '/data/user/0/com.baishou.app/files/vaults'
    expect(
      remapAttachmentPathToStorageRoot(
        'D:\\CloudSync\\Personal\\Attachments\\2026-04\\photo.png',
        androidRoot
      )
    ).toBe('/data/user/0/com.baishou.app/files/vaults/Personal/Attachments/2026-04/photo.png')

    expect(
      remapAttachmentPathToStorageRoot(
        'D:\\CloudSync\\Personal\\Journals\\2026\\04\\attachment\\note.png',
        androidRoot
      )
    ).toBe(
      '/data/user/0/com.baishou.app/files/vaults/Personal/Journals/2026/04/attachment/note.png'
    )

    const windowsRoot = 'E:/BaiShouData'
    expect(
      remapAttachmentPathToStorageRoot(
        'file:///storage/emulated/0/BaiShou/Personal/Journals/2026/04/attachment/mobile.jpg',
        windowsRoot
      )
    ).toBe('E:/BaiShouData/Personal/Journals/2026/04/attachment/mobile.jpg')
  })

  it('preserves remote URLs, data URIs, and already-local storageRoot paths', () => {
    const root = '/data/user/0/com.baishou.app/files/vaults'
    expect(remapAttachmentPathToStorageRoot('https://example.com/a.png', root)).toBe(
      'https://example.com/a.png'
    )
    expect(remapAttachmentPathToStorageRoot('data:image/png;base64,AAAA', root)).toBe(
      'data:image/png;base64,AAAA'
    )
    expect(
      remapAttachmentPathToStorageRoot(
        '/data/user/0/com.baishou.app/files/vaults/Personal/Attachments/a.png',
        root
      )
    ).toBe('/data/user/0/com.baishou.app/files/vaults/Personal/Attachments/a.png')
  })
})
