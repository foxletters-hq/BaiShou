import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const req = createRequire(import.meta.url)
const withAndroidLanPermissions = req('../../../plugins/withAndroidLanPermissions.js') as {
  LAN_PERMISSIONS: string[]
  NETWORK_SECURITY_CONFIG_XML: string
  ensureLanPermissionsManifest: (manifest: { manifest: Record<string, unknown> }) => {
    manifest: Record<string, unknown>
  }
}

const appJsonPath = join(dirname(fileURLToPath(import.meta.url)), '../../../app.json')

describe('withAndroidLanPermissions & app.json permission hardening', () => {
  it('disables expo-audio microphone permission in app.json', () => {
    const parsed = JSON.parse(readFileSync(appJsonPath, 'utf8')) as {
      expo: { plugins: unknown[]; android?: { permissions?: string[] } }
    }
    const audioPlugin = parsed.expo.plugins.find(
      (entry) => Array.isArray(entry) && entry[0] === 'expo-audio'
    ) as [string, Record<string, unknown>] | undefined

    expect(audioPlugin).toBeDefined()
    expect(audioPlugin?.[1]).toEqual({
      microphonePermission: false,
      recordAudioAndroid: false
    })
    expect(parsed.expo.android?.permissions ?? []).not.toContain('android.permission.RECORD_AUDIO')
  })

  it('caps ACCESS_FINE_LOCATION at API 32, sets neverForLocation on NEARBY_WIFI_DEVICES, and strips RECORD_AUDIO idempotently', () => {
    const manifestDoc: { manifest: Record<string, unknown> } = {
      manifest: {
        $: {},
        'uses-permission': [
          {
            $: {
              'android:name': 'android.permission.RECORD_AUDIO'
            }
          }
        ],
        application: [
          {
            $: {
              'android:name': '.MainApplication'
            }
          }
        ]
      }
    }

    withAndroidLanPermissions.ensureLanPermissionsManifest(manifestDoc)
    withAndroidLanPermissions.ensureLanPermissionsManifest(manifestDoc)

    const list = manifestDoc.manifest['uses-permission'] as Array<{
      $: Record<string, string>
    }>

    const fineEntries = list.filter(
      (item) => item.$['android:name'] === 'android.permission.ACCESS_FINE_LOCATION'
    )
    expect(fineEntries).toHaveLength(1)
    expect(fineEntries[0]?.$['android:maxSdkVersion']).toBe('32')

    const nearbyEntries = list.filter(
      (item) => item.$['android:name'] === 'android.permission.NEARBY_WIFI_DEVICES'
    )
    expect(nearbyEntries).toHaveLength(1)
    expect(nearbyEntries[0]?.$['android:usesPermissionFlags']).toBe('neverForLocation')
    expect(nearbyEntries[0]?.$['tools:targetApi']).toBe('33')

    const recordAudioEntries = list.filter(
      (item) => item.$['android:name'] === 'android.permission.RECORD_AUDIO'
    )
    expect(recordAudioEntries).toHaveLength(1)
    expect(recordAudioEntries[0]?.$).toEqual({
      'android:name': 'android.permission.RECORD_AUDIO',
      'tools:node': 'remove'
    })
  })

  it('enforces HTTPS and system-only CA for foxletters.com (includeSubdomains) while preserving base-config for LAN NAS', () => {
    const xml = withAndroidLanPermissions.NETWORK_SECURITY_CONFIG_XML
    const domainBlockMatch =
      /<domain-config\s+cleartextTrafficPermitted="false">([\s\S]*?)<\/domain-config>/.exec(xml)
    expect(domainBlockMatch).not.toBeNull()
    const domainBlock = domainBlockMatch?.[1] ?? ''

    expect(domainBlock).toContain('<domain includeSubdomains="true">foxletters.com</domain>')
    expect(domainBlock).toContain('<certificates src="system" />')
    expect(domainBlock).not.toContain('<certificates src="user" />')

    const baseBlockMatch =
      /<base-config\s+cleartextTrafficPermitted="true">([\s\S]*?)<\/base-config>/.exec(xml)
    expect(baseBlockMatch).not.toBeNull()
    expect(baseBlockMatch?.[1]).toContain('<certificates src="system" />')
    expect(baseBlockMatch?.[1]).toContain('<certificates src="user" />')
  })
})
