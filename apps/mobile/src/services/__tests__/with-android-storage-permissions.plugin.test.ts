import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const req = createRequire(import.meta.url)
const withAndroidStoragePermissions = req('../../../plugins/withAndroidStoragePermissions.js') as {
  STORAGE_PERMISSIONS: string[]
  STORAGE_SETTINGS_QUERIES: string[]
  ensureStoragePermissionsManifest: (manifest: { manifest: Record<string, unknown> }) => {
    manifest: Record<string, unknown>
  }
}

const appJsonPath = join(dirname(fileURLToPath(import.meta.url)), '../../../app.json')

describe('withAndroidStoragePermissions config plugin', () => {
  it('is registered in apps/mobile/app.json plugins', () => {
    const parsed = JSON.parse(readFileSync(appJsonPath, 'utf8')) as {
      expo: { plugins: unknown[] }
    }
    expect(parsed.expo.plugins).toContain('./plugins/withAndroidStoragePermissions.js')
  })

  it('injects largeHeap, requestLegacyExternalStorage, storage permissions and settings queries idempotently', () => {
    const manifestDoc: { manifest: Record<string, unknown> } = {
      manifest: {
        $: {},
        'uses-permission': [],
        application: [
          {
            $: {
              'android:name': '.MainApplication'
            }
          }
        ],
        queries: []
      }
    }

    withAndroidStoragePermissions.ensureStoragePermissionsManifest(manifestDoc)
    withAndroidStoragePermissions.ensureStoragePermissionsManifest(manifestDoc)

    const applications = manifestDoc.manifest.application as Array<{ $: Record<string, string> }>
    expect(applications[0]?.$['android:largeHeap']).toBe('true')
    expect(applications[0]?.$['android:requestLegacyExternalStorage']).toBe('true')

    const permissions = manifestDoc.manifest['uses-permission'] as Array<{
      $: Record<string, string>
    }>
    const permissionNames = permissions.map((p) => p.$['android:name'])
    for (const perm of withAndroidStoragePermissions.STORAGE_PERMISSIONS) {
      expect(permissionNames.filter((name) => name === perm)).toHaveLength(1)
    }

    const manageEntry = permissions.find(
      (entry) => entry.$['android:name'] === 'android.permission.MANAGE_EXTERNAL_STORAGE'
    )
    expect(manageEntry?.$['tools:ignore']).toBe('ScopedStorage')

    const queries = manifestDoc.manifest.queries as Array<{
      intent?: Array<{ action?: Array<{ $: { 'android:name': string } }> }>
    }>
    const queriedActions = queries.flatMap((q) =>
      (q.intent ?? []).flatMap((i) => (i.action ?? []).map((a) => a.$['android:name']))
    )
    for (const action of withAndroidStoragePermissions.STORAGE_SETTINGS_QUERIES) {
      expect(queriedActions.filter((a) => a === action)).toHaveLength(1)
    }
  })
})
