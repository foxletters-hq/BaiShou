import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { AttachmentAvatarOps } from '../attachment-manager.avatar'

describe('AttachmentAvatarOps cross-vault user avatar persistence', () => {
  let tempDir: string
  let activeVaultName: string

  const createProvider = () => ({
    getRootDirectory: async () => tempDir,
    getAvatarsDirectory: async () => {
      const dir = path.join(tempDir, activeVaultName, 'Attachments', 'avatars')
      await fs.mkdir(dir, { recursive: true })
      return dir
    },
    getUserAvatarsDirectory: async () => {
      const dir = path.join(tempDir, activeVaultName, 'Attachments', 'avatars', 'UserAvatars')
      await fs.mkdir(dir, { recursive: true })
      return dir
    }
  })

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-avatar-cross-vault-'))
    activeVaultName = 'VaultA'
    await fs.writeFile(
      path.join(tempDir, 'vault_registry.json'),
      JSON.stringify([
        { id: 'vlt_a', name: 'VaultA' },
        { id: 'vlt_b', name: 'VaultB' }
      ]),
      'utf8'
    )
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => null)
  })

  it('keeps custom user avatar when switching from VaultA to VaultB and even after VaultA is deleted', async () => {
    const sourceFile = path.join(tempDir, 'source_avatar.png')
    await fs.writeFile(sourceFile, Buffer.from('fake-png-bytes'))

    const ops = new AttachmentAvatarOps(createProvider() as any)
    const relKey = await ops.importAvatar(sourceFile, 'user_avatar')
    expect(relKey.startsWith('avatars/user_avatar_')).toBe(true)

    const filename = path.basename(relKey)
    // Root cross-vault mirror exists
    await expect(
      fs.stat(path.join(tempDir, '.baishou', 'user_avatars', filename))
    ).resolves.toBeDefined()

    // Switch to VaultB (which does not yet have the file in its own UserAvatars folder)
    activeVaultName = 'VaultB'
    const resolvedInB = await ops.resolveAvatarPath(relKey)
    expect(resolvedInB).toContain('VaultB')
    expect(resolvedInB).toContain(filename)
    // Self-healed copy now lives inside VaultB's UserAvatars
    await expect(
      fs.stat(path.join(tempDir, 'VaultB', 'Attachments', 'avatars', 'UserAvatars', filename))
    ).resolves.toBeDefined()

    // Even if VaultA is deleted and we switch to a brand-new VaultC, root mirror restores it
    await fs.rm(path.join(tempDir, 'VaultA'), { recursive: true, force: true })
    activeVaultName = 'VaultC'
    const resolvedInC = await ops.resolveAvatarPath(relKey)
    expect(resolvedInC).toContain('VaultC')
    expect(resolvedInC).toContain(filename)
  })

  it('discovers and self-heals a synced user avatar stored only in another vault folder', async () => {
    const filename = 'user_avatar_synced_12345.webp'
    const vaultAUserDir = path.join(tempDir, 'VaultA', 'Attachments', 'avatars', 'UserAvatars')
    await fs.mkdir(vaultAUserDir, { recursive: true })
    await fs.writeFile(path.join(vaultAUserDir, filename), Buffer.from('synced-avatar'))

    // Active vault is VaultB and no root cache exists yet (freshly synced from another device)
    activeVaultName = 'VaultB'
    const ops = new AttachmentAvatarOps(createProvider() as any)
    const resolved = await ops.resolveAvatarPath(`avatars/${filename}`)

    expect(resolved).toContain('VaultB')
    expect(resolved).toContain(filename)
    await expect(
      fs.stat(path.join(tempDir, 'VaultB', 'Attachments', 'avatars', 'UserAvatars', filename))
    ).resolves.toBeDefined()
    await expect(
      fs.stat(path.join(tempDir, '.baishou', 'user_avatars', filename))
    ).resolves.toBeDefined()
  })
})
