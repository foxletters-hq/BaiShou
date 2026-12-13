import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const req = createRequire(import.meta.url)
const {
  ensureKeepAliveManifest,
  patchMainApplicationOkHttpKeepAlive,
  KEEP_ALIVE_PERMISSIONS,
  KEEP_ALIVE_QUERY_PACKAGES,
  KEEP_ALIVE_QUERY_ACTIONS
} = req('../../../plugins/withAndroidKeepAlive.js') as {
  ensureKeepAliveManifest: (manifest: { manifest: Record<string, unknown> }) => void
  patchMainApplicationOkHttpKeepAlive: (source: string) => string
  KEEP_ALIVE_PERMISSIONS: string[]
  KEEP_ALIVE_QUERY_PACKAGES: string[]
  KEEP_ALIVE_QUERY_ACTIONS: string[]
}

describe('withAndroidKeepAlive config plugin', () => {
  it('injects battery whitelist permission and Honor/OEM queries idempotently', () => {
    const manifestDoc: { manifest: Record<string, unknown> } = {
      manifest: {
        'uses-permission': [],
        queries: []
      }
    }

    ensureKeepAliveManifest(manifestDoc)
    ensureKeepAliveManifest(manifestDoc)

    const permissions = (
      manifestDoc.manifest['uses-permission'] as Array<{ $: { 'android:name': string } }>
    ).map((p) => p.$['android:name'])
    for (const perm of KEEP_ALIVE_PERMISSIONS) {
      expect(permissions.filter((p) => p === perm)).toHaveLength(1)
    }

    const queries = manifestDoc.manifest.queries as Array<{
      package?: Array<{ $: { 'android:name': string } }>
      intent?: Array<{ action?: Array<{ $: { 'android:name': string } }> }>
    }>
    const queriedPkgs = queries.flatMap((q) => (q.package ?? []).map((p) => p.$['android:name']))
    for (const pkg of KEEP_ALIVE_QUERY_PACKAGES) {
      expect(queriedPkgs.filter((p) => p === pkg)).toHaveLength(1)
    }

    const queriedActions = queries.flatMap((q) =>
      (q.intent ?? []).flatMap((i) => (i.action ?? []).map((a) => a.$['android:name']))
    )
    for (const action of KEEP_ALIVE_QUERY_ACTIONS) {
      expect(queriedActions.filter((a) => a === action)).toHaveLength(1)
    }
  })

  it('patches MainApplication.kt with 25s OkHttp HTTP/2 pingInterval idempotently', () => {
    const sample = [
      'package com.baishou.baishou',
      '',
      'import android.app.Application',
      'import android.content.res.Configuration',
      '',
      'class MainApplication : Application() {',
      '  override fun onCreate() {',
      '    super.onCreate()',
      '    loadReactNative(this)',
      '  }',
      '}'
    ].join('\n')

    const once = patchMainApplicationOkHttpKeepAlive(sample)
    const twice = patchMainApplicationOkHttpKeepAlive(once)

    expect(once).toContain('import com.facebook.react.modules.network.OkHttpClientFactory')
    expect(once).toContain('import com.facebook.react.modules.network.OkHttpClientProvider')
    expect(once).toContain('import java.net.Inet4Address')
    expect(once).toContain('import java.net.InetAddress')
    expect(once).toContain('import okhttp3.Dns')
    expect(once).toContain('import okhttp3.OkHttpClient')
    expect(once).toContain('import java.util.concurrent.TimeUnit')
    expect(once).toContain('.connectTimeout(10, TimeUnit.SECONDS)')
    expect(once).toContain('.sortedBy { if (it is Inet4Address) 0 else 1 }')
    expect(once).toContain('.pingInterval(25, TimeUnit.SECONDS)')
    expect(once).toContain('.retryOnConnectionFailure(true)')
    expect(twice).toBe(once)
  })
})
