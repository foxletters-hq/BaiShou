import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createClient, type Client } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { UserProfileRepository, DEFAULT_PROFILE } from '../user-profile.repository'

describe('UserProfileRepository', () => {
  let client: Client
  let db: any
  let repo: UserProfileRepository

  beforeEach(async () => {
    client = createClient({ url: ':memory:' })
    db = drizzle(client)

    await client.execute(`
      CREATE TABLE IF NOT EXISTS system_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)

    repo = new UserProfileRepository(db)
  })

  afterEach(() => {
    client.close()
  })

  it('should return default profile when db has no records', async () => {
    const profile = await repo.getProfile()
    expect(profile).toEqual(DEFAULT_PROFILE)
  })

  it('should isolate personal identity per vault while sharing global fields across vaults', async () => {
    let activeVaultId = 'vlt_1'
    const vaultRepo = new UserProfileRepository(db, () => activeVaultId)

    await vaultRepo.saveProfile({
      ...DEFAULT_PROFILE,
      nickname: '小窝一主人',
      birthday: '1998-03-15',
      gender: 'female',
      avatarPath: 'builtin-user:user-preset-1'
    })

    activeVaultId = 'vlt_2'
    const unawakenedVault2 = await vaultRepo.getProfile()
    expect(unawakenedVault2.nickname).toBe('用户')
    expect(unawakenedVault2.birthday).toBeNull()
    expect(unawakenedVault2.gender).toBeNull()
    expect(unawakenedVault2.avatarPath).toBe('builtin-user:user-preset-1')

    await vaultRepo.saveProfile({
      ...unawakenedVault2,
      nickname: '小窝二主人',
      birthday: '2001-08-08',
      gender: 'male',
      avatarPath: 'builtin-user:user-preset-2'
    })

    const vault2Profile = await vaultRepo.getProfile()
    expect(vault2Profile.nickname).toBe('小窝二主人')
    expect(vault2Profile.birthday).toBe('2001-08-08')
    expect(vault2Profile.gender).toBe('male')
    expect(vault2Profile.avatarPath).toBe('builtin-user:user-preset-2')

    activeVaultId = 'vlt_1'
    const vault1Profile = await vaultRepo.getProfile()
    expect(vault1Profile.nickname).toBe('小窝一主人')
    expect(vault1Profile.birthday).toBe('1998-03-15')
    expect(vault1Profile.gender).toBe('female')
    expect(vault1Profile.avatarPath).toBe('builtin-user:user-preset-2')
  })

  it('should migrate legacy pre-vaultProfiles record to all existing vaults and allow independent modification while keeping newly created vaults unawakened', async () => {
    await repo.saveProfile({
      ...DEFAULT_PROFILE,
      nickname: '历史昵称',
      birthday: '1995-10-10',
      gender: 'male'
    })

    let activeVaultId = 'vlt_primary'
    const existingVaultIds = ['vlt_primary', 'vlt_other_existing']
    const vaultRepo = new UserProfileRepository(
      db,
      () => activeVaultId,
      undefined,
      () => existingVaultIds
    )

    const primaryProfile = await vaultRepo.getProfile()
    expect(primaryProfile.nickname).toBe('历史昵称')
    expect(primaryProfile.birthday).toBe('1995-10-10')
    expect(primaryProfile.gender).toBe('male')

    activeVaultId = 'vlt_other_existing'
    const otherExistingProfile = await vaultRepo.getProfile()
    expect(otherExistingProfile.nickname).toBe('历史昵称')
    expect(otherExistingProfile.birthday).toBe('1995-10-10')
    expect(otherExistingProfile.gender).toBe('male')

    await vaultRepo.saveProfile({
      ...otherExistingProfile,
      nickname: '改后昵称'
    })
    expect((await vaultRepo.getProfile()).nickname).toBe('改后昵称')

    activeVaultId = 'vlt_primary'
    expect((await vaultRepo.getProfile()).nickname).toBe('历史昵称')

    existingVaultIds.push('vlt_newly_created')
    activeVaultId = 'vlt_newly_created'
    const newVaultProfile = await vaultRepo.getProfile()
    expect(newVaultProfile.nickname).toBe('用户')
    expect(newVaultProfile.birthday).toBeNull()
    expect(newVaultProfile.gender).toBeNull()
  })
})
