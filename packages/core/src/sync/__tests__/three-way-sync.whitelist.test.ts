import * as crypto from 'crypto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  SYNC_MANIFEST_VERSION,
  VAULT_REGISTRY_FILENAME,
  VAULT_SETTINGS_OVERRIDES_KEY,
  VAULT_SETTINGS_OVERRIDES_SYNC_REL_PATH
} from '@baishou/shared'
import { SharedCloudStore } from './helpers/shared-cloud-store'
import {
  SimulatedSyncDevice,
  type SimulatedSyncDeviceOptions
} from './helpers/simulated-sync-device'

function md5(content: string): string {
  return crypto.createHash('md5').update(content).digest('hex')
}

function makeRegistryJson(
  entries: Array<{ id: string; name: string; path?: string; isDefault?: boolean }>
): string {
  return JSON.stringify(
    entries.map((entry, idx) => ({
      id: entry.id,
      name: entry.name,
      path: entry.path ?? `/mock/root/${entry.name}`,
      createdAt: 1700000000000 + idx * 1000,
      lastOpenedAt: 1700000000000 + idx * 1000,
      isDefault: entry.isDefault ?? idx === 0
    })),
    null,
    2
  )
}

describe(
  'ThreeWaySyncService vault whitelist and structured JSON merge',
  { timeout: 30_000 },
  () => {
    let cloud: SharedCloudStore
    let devices: SimulatedSyncDevice[]

    afterEach(() => {
      for (const device of devices) {
        device.destroy()
      }
      devices = []
      cloud?.clear()
    })

    function createDevice(deviceId: string, config?: SimulatedSyncDeviceOptions['config']) {
      const device = new SimulatedSyncDevice({ deviceId, cloudStore: cloud, config })
      devices.push(device)
      return device
    }

    it('ignores unregistered root folders and loose root files when vault_registry.json exists', async () => {
      cloud = new SharedCloudStore()
      devices = []

      const deviceA = createDevice('device-a')
      await deviceA.writeFile(
        VAULT_REGISTRY_FILENAME,
        makeRegistryJson([{ id: 'vault-personal', name: 'Personal', isDefault: true }])
      )
      await deviceA.writeFile('Personal/Journals/2026-05-01.md', '# Allowed diary')
      await deviceA.writeFile('.baishou/settings/ai.json', '{"global_models":{}}')
      await deviceA.writeFile('.agents/skills/demo/SKILL.md', '# Allowed skill')
      // 未注册文件夹与根目录散落文件：不应被扫描也不应上传
      await deviceA.writeFile('MyPhotos/holiday.jpg', 'not-a-vault-photo')
      await deviceA.writeFile('NotesOutside/todo.md', 'outside-note')
      await deviceA.writeFile('loose-readme.txt', 'stray root file')

      const result = await deviceA.sync()

      expect(result.uploaded).toContain(VAULT_REGISTRY_FILENAME)
      expect(result.uploaded).toContain('Personal/Journals/2026-05-01.md')
      expect(result.uploaded).toContain('.baishou/settings/ai.json')
      expect(result.uploaded).toContain('.agents/skills/demo/SKILL.md')
      expect(result.uploaded).not.toContain('MyPhotos/holiday.jpg')
      expect(result.uploaded).not.toContain('NotesOutside/todo.md')
      expect(result.uploaded).not.toContain('loose-readme.txt')
      expect(cloud.has('MyPhotos/holiday.jpg')).toBe(false)
      expect(cloud.has('NotesOutside/todo.md')).toBe(false)
      expect(cloud.has('loose-readme.txt')).toBe(false)
    })

    it('skips legacy non-registered remote entries without deleting them from cloud', async () => {
      cloud = new SharedCloudStore()
      devices = []

      const now = Date.now()
      const registryRaw = makeRegistryJson([
        { id: 'vault-personal', name: 'Personal', isDefault: true }
      ])
      const personalNote = '# Personal note'
      const legacyExternal = 'legacy-external-file-on-cloud'

      cloud.put(VAULT_REGISTRY_FILENAME, Buffer.from(registryRaw), new Date(now))
      cloud.put('Personal/Journals/p.md', Buffer.from(personalNote), new Date(now))
      cloud.put('LegacyOutside/archive.md', Buffer.from(legacyExternal), new Date(now))
      cloud.put(
        '.baishou/manifest.json',
        Buffer.from(
          JSON.stringify({
            version: SYNC_MANIFEST_VERSION,
            updatedAt: now,
            deviceId: 'legacy-1.5',
            files: {
              [VAULT_REGISTRY_FILENAME]: {
                hash: md5(registryRaw),
                size: Buffer.byteLength(registryRaw),
                lastModified: now
              },
              'Personal/Journals/p.md': {
                hash: md5(personalNote),
                size: Buffer.byteLength(personalNote),
                lastModified: now
              },
              'LegacyOutside/archive.md': {
                hash: md5(legacyExternal),
                size: Buffer.byteLength(legacyExternal),
                lastModified: now
              }
            }
          })
        ),
        new Date(now)
      )

      const deviceB = createDevice('device-b')
      await deviceB.writeFile(VAULT_REGISTRY_FILENAME, registryRaw)
      const result = await deviceB.sync()

      expect(result.downloaded).toContain('Personal/Journals/p.md')
      expect(result.downloaded).not.toContain('LegacyOutside/archive.md')
      expect(result.deletedRemote).not.toContain('LegacyOutside/archive.md')
      // 云端历史非白名单文件及 manifest 条目应保留，不被误删
      expect(cloud.has('LegacyOutside/archive.md')).toBe(true)
      expect(deviceB.fileExists('LegacyOutside/archive.md')).toBe(false)
      const updatedManifest = await deviceB.getRemoteManifest()
      expect(updatedManifest?.files['LegacyOutside/archive.md']).toBeDefined()
    })

    it('pulls a newly created remote vault when present in remote vault_registry.json', async () => {
      cloud = new SharedCloudStore()
      devices = []

      const deviceA = createDevice('device-a')
      const deviceB = createDevice('device-b')

      // 初始共同拥有 Personal
      const initialRegistry = makeRegistryJson([
        { id: 'vault-personal', name: 'Personal', isDefault: true }
      ])
      await deviceA.writeFile(VAULT_REGISTRY_FILENAME, initialRegistry)
      await deviceA.writeFile('Personal/Journals/a.md', '# A')
      await deviceA.sync()
      await deviceB.sync()

      // 设备 A 新建 Study 小窝并同步
      const updatedRegistry = makeRegistryJson([
        { id: 'vault-personal', name: 'Personal', isDefault: true },
        { id: 'vault-study', name: 'Study', isDefault: false }
      ])
      await deviceA.writeFile(VAULT_REGISTRY_FILENAME, updatedRegistry, Date.now() + 2000)
      await deviceA.writeFile('Study/Journals/math.md', '# Linear Algebra', Date.now() + 2000)
      await deviceA.sync()

      // 设备 B 同步：本地此时尚未注册 Study，但远端注册表包含 Study，应能顺利拉取
      const resultB = await deviceB.sync()
      expect(resultB.downloaded).toContain(VAULT_REGISTRY_FILENAME)
      expect(resultB.downloaded).toContain('Study/Journals/math.md')
      expect(await deviceB.readFile('Study/Journals/math.md')).toBe('# Linear Algebra')
    })

    it('structurally merges conflicting vault_registry.json changes from two offline devices', async () => {
      cloud = new SharedCloudStore()
      devices = []

      const deviceA = createDevice('device-a')
      const deviceB = createDevice('device-b')
      const baseTime = Date.now()

      const baseRegistry = makeRegistryJson([
        { id: 'vault-personal', name: 'Personal', isDefault: true }
      ])
      await deviceA.writeFile(VAULT_REGISTRY_FILENAME, baseRegistry, baseTime)
      await deviceA.sync()
      await deviceB.sync()

      // 离线并发：设备 A 新建 Study，设备 B 新建 Work
      const registryA = makeRegistryJson([
        { id: 'vault-personal', name: 'Personal', isDefault: true },
        { id: 'vault-study', name: 'Study', isDefault: false }
      ])
      const registryB = makeRegistryJson([
        { id: 'vault-personal', name: 'Personal', isDefault: true },
        { id: 'vault-work', name: 'Work', isDefault: false }
      ])

      await deviceA.writeFile(VAULT_REGISTRY_FILENAME, registryA, baseTime + 2000)
      await deviceA.writeFile('Study/Journals/s.md', '# Study', baseTime + 2000)
      await deviceB.writeFile(VAULT_REGISTRY_FILENAME, registryB, baseTime + 5000)
      await deviceB.writeFile('Work/Journals/w.md', '# Work', baseTime + 5000)

      await deviceA.sync()
      const resultB = await deviceB.sync()

      expect(resultB.conflicted).toContain(VAULT_REGISTRY_FILENAME)
      const mergedRawB = await deviceB.readFile(VAULT_REGISTRY_FILENAME)
      const mergedB = JSON.parse(mergedRawB) as Array<{ id: string; name: string }>
      const mergedIdsB = mergedB.map((item) => item.id)
      expect(mergedIdsB).toEqual(
        expect.arrayContaining(['vault-personal', 'vault-study', 'vault-work'])
      )

      // 设备 A 再次同步后也得到三小窝合集，且 Study/Work 文件互通
      await deviceA.sync()
      const mergedA = JSON.parse(await deviceA.readFile(VAULT_REGISTRY_FILENAME)) as Array<{
        id: string
      }>
      expect(mergedA.map((item) => item.id)).toEqual(
        expect.arrayContaining(['vault-personal', 'vault-study', 'vault-work'])
      )
      expect(await deviceA.readFile('Work/Journals/w.md')).toBe('# Work')
      expect(await deviceB.readFile('Study/Journals/s.md')).toBe('# Study')
    })

    it('structurally merges conflicting .baishou/settings/vault_overrides.json across two devices', async () => {
      cloud = new SharedCloudStore()
      devices = []

      const deviceA = createDevice('device-a')
      const deviceB = createDevice('device-b')
      const baseTime = Date.now()

      const baseRegistry = makeRegistryJson([
        { id: 'vault-personal', name: 'Personal', isDefault: true },
        { id: 'vault-work', name: 'Work', isDefault: false }
      ])
      const baseOverrides = JSON.stringify(
        {
          [VAULT_SETTINGS_OVERRIDES_KEY]: {
            'vault-personal': {
              global_models: {
                globalDialogueProviderId: 'provider-base',
                globalDialogueModelId: 'model-base'
              },
              updatedAt: new Date(baseTime).toISOString()
            }
          }
        },
        null,
        2
      )

      await deviceA.writeFile(VAULT_REGISTRY_FILENAME, baseRegistry, baseTime)
      await deviceA.writeFile(VAULT_SETTINGS_OVERRIDES_SYNC_REL_PATH, baseOverrides, baseTime)
      await deviceA.sync()
      await deviceB.sync()

      // 离线并发：A 修改 vault-personal 对话模型，B 新增 vault-work 总结模型
      const overridesA = JSON.stringify(
        {
          [VAULT_SETTINGS_OVERRIDES_KEY]: {
            'vault-personal': {
              global_models: {
                globalDialogueProviderId: 'provider-a',
                globalDialogueModelId: 'model-a'
              },
              updatedAt: new Date(baseTime + 2000).toISOString()
            }
          }
        },
        null,
        2
      )
      const overridesB = JSON.stringify(
        {
          [VAULT_SETTINGS_OVERRIDES_KEY]: {
            'vault-personal': {
              global_models: {
                globalDialogueProviderId: 'provider-base',
                globalDialogueModelId: 'model-base'
              },
              updatedAt: new Date(baseTime).toISOString()
            },
            'vault-work': {
              global_models: {
                globalSummaryProviderId: 'provider-b',
                globalSummaryModelId: 'summary-b'
              },
              updatedAt: new Date(baseTime + 5000).toISOString()
            }
          }
        },
        null,
        2
      )

      await deviceA.writeFile(VAULT_SETTINGS_OVERRIDES_SYNC_REL_PATH, overridesA, baseTime + 2000)
      await deviceB.writeFile(VAULT_SETTINGS_OVERRIDES_SYNC_REL_PATH, overridesB, baseTime + 5000)

      await deviceA.sync()
      const resultB = await deviceB.sync()

      expect(resultB.conflicted).toContain(VAULT_SETTINGS_OVERRIDES_SYNC_REL_PATH)
      const mergedB = JSON.parse(
        await deviceB.readFile(VAULT_SETTINGS_OVERRIDES_SYNC_REL_PATH)
      ) as {
        [VAULT_SETTINGS_OVERRIDES_KEY]: Record<
          string,
          { global_models?: Record<string, unknown>; updatedAt?: string }
        >
      }

      // 两个小窝的离线覆写都应保留，不会互相覆盖丢失
      expect(
        mergedB[VAULT_SETTINGS_OVERRIDES_KEY]['vault-personal']?.global_models
          ?.globalDialogueModelId
      ).toBe('model-a')
      expect(
        mergedB[VAULT_SETTINGS_OVERRIDES_KEY]['vault-work']?.global_models?.globalSummaryModelId
      ).toBe('summary-b')

      await deviceA.sync()
      const mergedA = JSON.parse(
        await deviceA.readFile(VAULT_SETTINGS_OVERRIDES_SYNC_REL_PATH)
      ) as typeof mergedB
      expect(
        mergedA[VAULT_SETTINGS_OVERRIDES_KEY]['vault-personal']?.global_models
          ?.globalDialogueModelId
      ).toBe('model-a')
      expect(
        mergedA[VAULT_SETTINGS_OVERRIDES_KEY]['vault-work']?.global_models?.globalSummaryModelId
      ).toBe('summary-b')
    })
  }
)
